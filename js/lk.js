/* Импорт ЛК 100балльного.
   Источники: HTML буфера (с сохранением переносов), TSV от команды,
   сырой текст (Ctrl+A Ctrl+C на странице ЛК).
   Команда для консоли ЛК собирается из EXPORT_FN через toString(),
   поэтому обратные кавычки и ${...} внутри неё не требуют экранирования. */
(function () {
  const CM = (window.CM = window.CM || {});

  const VK_RE = /VK\s*ID:\s*(\d{3,})/i;
  const VK_LINE = /^\s*VK\s*ID:/i;
  const DATE_RE = /(\d{2})\.(\d{2})\.(\d{4})(?:\s*\/\s*(\d{2}):(\d{2}))?/;
  const PCT_RE = /(\d+(?:[.,]\d+)?)\s*%/;
  const BARE_PCT = /^\d+(?:[.,]\d+)?\s*%$/;
  const PHONE_LINE = /^\+?7[\d\s()\-]{9,}$/;
  const PHONE_ANY = /\+?7[\d\s()\-]{9,}/g;
  const PHONE_TAIL = /\b\d{3}\s\d{3}\s\d{2}\s\d{2}\b/g; // остаток телефона без 7
  const HEADER_WORD = /^(ученик|результ|сдав|бронза|серебро|золото|высшая|не указан)/i;
  // Заголовком колонки может быть как обычный урок, так и отдельный пробник.
  const JOURNAL_HEADER_RE = /^\s*(?:Урок\s*№\s*(\d+)(?:\s+.*|\s*[·—–-].*)?|Урок\s+(\d+)\s*|Пробник\s*(?:№\s*)?(\d+)(?:\s+.*|\s*[·—–-].*)?)\s*$/i;

  function parseJournalHeader(value, idx) {
    const title = String(value || '').replace(/\s+/g, ' ').trim();
    const m = title.match(JOURNAL_HEADER_RE);
    if (!m) return null;
    const isProbe = !!m[3];
    const number = isProbe ? m[3] : (m[1] || m[2]);
    return {
      n: Number(number),
      idx,
      type: isProbe ? 'probe' : 'lesson',
      title: title || (isProbe ? `Пробник ${number}` : `Урок ${number}`)
    };
  }

  function parseDeadline(s) {
    const m = String(s).match(DATE_RE);
    if (!m) return null;
    return new Date(+m[3], +m[2] - 1, +m[1], m[4] ? +m[4] : 23, m[5] ? +m[5] : 59).getTime();
  }

  function parseCellText(s) {
    s = String(s == null ? "" : s).replace(/\s+/g, " ").trim();
    if (!s || s === "-/-") return { pct: null, deadline: null, status: '' };
    const p = s.match(PCT_RE);
    const status = (s.match(/^(сдано(?:\s+после\s+дедлайна)?|не\s+сдано|на\s+проверке|к\s+выполнению|не\s+указан)/i) || [])[1] || '';
    return {
      pct: p ? parseFloat(p[1].replace(",", ".")) : null,
      deadline: parseDeadline(s),
      status,
    };
  }

  function cleanName(t) {
    return String(t || "")
      .replace(/VK\s*ID:\s*\d{3,}/gi, "")
      .replace(PHONE_ANY, "")
      .replace(PHONE_TAIL, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function isDateName(n) {
    return /^\d{2}\.\d{2}\.\d{4}/.test(String(n || "").trim());
  }

  function cellText(el) {
    const clone = el.cloneNode(true);
    clone.querySelectorAll("br").forEach((b) => b.replaceWith("\n"));
    clone
      .querySelectorAll("div,p,li,tr,h1,h2,h3,h4,h5,h6,section,article,td,th")
      .forEach((b) => b.append("\n"));
    return clone.textContent
      .replace(/[ \t]+/g, " ")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .join("\n");
  }

  function splitStudentCell(text) {
    const lines = String(text).split("\n");
    const vi = lines.findIndex((l) => VK_LINE.test(l));
    if (vi < 0) {
      const m = String(text).match(VK_RE);
      return { name: cleanName(text), vk: m ? m[1] : null };
    }
    const vk = (lines[vi].match(VK_RE) || [])[1] || null;
    const name = cleanName(lines.slice(0, vi).join(" "));
    return { name, vk };
  }

  /* ---------- HTML из буфера ---------- */
  function fromHtml(html) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const table = [...doc.querySelectorAll("table")].find((t) => VK_RE.test(t.textContent));
    if (!table) return null;
    const trs = [...table.querySelectorAll("tr")];
    let headers = [];
    for (const tr of trs) {
      const cells = [...tr.children].map(cellText);
      const found = cells.map((c, i) => parseJournalHeader(c, i)).filter(Boolean);
      if (found.length) { headers = found; break; }
    }
    const students = [];
    for (const tr of trs) {
      if (!VK_RE.test(tr.textContent)) continue;
      const cells = [...tr.children].map(cellText);
      const st = splitStudentCell(cells[0]);
      if (!st.vk) continue;
      students.push({
        name: st.name || "id " + st.vk,
        vk: st.vk,
        result: cells[1] || "",
        submitted: cells[2] || "",
        cells: headers.map((h) => parseCellText(cells[h.idx] || "")),
      });
    }
    if (!students.length) return null;
    if (!headers.length) headers = fallbackLessons(students);
    headers.forEach((l, i) => (l.idx = i));
    const mismatch = align(students, headers.length);
    return { lessons: headers, students, source: "html", mismatch };
  }

  /* ---------- TSV от команды ---------- */
  function fromTsv(rows) {
    if (!rows || rows.length < 2) return null;
    const h = rows[0].map((c) => String(c).trim());
    const vi = h.findIndex((c) => /vk\s*id/i.test(c));
    if (vi < 0) return null;
    const headerCells = h.map((c, i) => parseJournalHeader(c, i)).filter(Boolean);
    if (!headerCells.length) return null;
    const ri = h.findIndex((c) => /результ/i.test(c));
    const si = h.findIndex((c) => /сдав/i.test(c));
    const lessons = headerCells.map((x, i) => ({ ...x, idx: i }));
    const students = [];
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      const vk = String(r[vi] || "").match(/\d{3,}/);
      if (!vk) continue;
      students.push({
        name: cleanName(r[0]) || "id " + vk[0],
        vk: vk[0],
        result: (ri >= 0 ? r[ri] : r[3]) || "",
        submitted: (si >= 0 ? r[si] : r[4]) || "",
        cells: headerCells.map((col) => parseCellText(r[col.idx] || "")),
      });
    }
    if (!students.length) return null;
    const mismatch = align(students, lessons.length);
    return { lessons, students, source: "tsv", mismatch };
  }

  /* ---------- Сырой текст (Ctrl+A Ctrl+C со страницы ЛК) ---------- */
  function fromRaw(text) {
    const lines = String(text).replace(/\r\n?/g, "\n").split("\n");
    const anchors = [];
    lines.forEach((l, i) => {
      const m = l.match(VK_RE);
      if (m && VK_LINE.test(l)) anchors.push({ i, vk: m[1] });
    });
    if (anchors.length < 1) return null;

    // Сохраняем исходный порядок колонок: номер пробника не равен его позиции.
    const lessons = [];
    for (let i = 0; i < anchors[0].i; i++) {
      const header = parseJournalHeader(lines[i], lessons.length);
      if (!header) continue;
      header.title = lines[i].trim().replace(/\s+/g, " ");
      lessons.push(header);
    }

    const students = [];
    for (let a = 0; a < anchors.length; a++) {
      const { i, vk } = anchors[a];
      let ni = i - 1;
      while (ni >= 0 && !lines[ni].trim()) ni--;
      let name = (lines[ni] || "").trim();
      if (HEADER_WORD.test(name) || PHONE_LINE.test(name) || BARE_PCT.test(name) || DATE_RE.test(name)) name = "";
      const end = a + 1 < anchors.length ? anchors[a + 1].i - 1 : lines.length;
      let j = i + 1;
      while (j < end && !lines[j].trim()) j++;
      if (j < end && PHONE_LINE.test(lines[j].trim())) j++;

      // В выгрузке первые два процента — агрегаты «Результ.» и «Сдав.».
      // Третий процент уже может быть результатом первого урока.
      let result = "", submitted = "", taken = 0;
      while (j < end && taken < 2) {
        const t = lines[j].trim();
        if (!t) { j++; continue; }
        if (BARE_PCT.test(t)) {
          if (taken === 0) result = t; else submitted = t;
          taken++; j++;
        } else break;
      }

      // В обычном текстовом копировании статусы («сдано», «не сдано»,
      // «на проверке») идут отдельными строками и раньше обрывали разбор
      // уже на первой ячейке. Теперь статус, процент и дедлайн собираются
      // в одну логическую ячейку независимо от порядка строк.
      const cells = [];
      let pending = null;
      const flush = () => { if (pending) cells.push({ pct: pending.pct, deadline: pending.deadline, status: pending.status || '' }); pending = null; };
      const statusRe = /^(?:сдано(?:\s+после\s+дедлайна)?|не\s+сдано|на\s+проверке|к\s+выполнению|не\s+указан)(?:\s|$)/i;
      while (j < end) {
        const t = lines[j].trim();
        if (!t) { j++; continue; }
        if (/^(?:-\/-|[—–-])$/.test(t)) {
          flush();
          cells.push({ pct: null, deadline: null, status: '' });
          j++;
          continue;
        }
        const isStatus = statusRe.test(t);
        const pctMatch = t.match(PCT_RE);
        const deadline = parseDeadline(t);
        if (isStatus || pctMatch || deadline) {
          if (pending && ((isStatus && pending.status) || (pctMatch && pending.pct != null) || (deadline && pending.deadline != null))) flush();
          if (!pending) pending = { pct: null, deadline: null, status: '' };
          if (isStatus) pending.status = t;
          if (pctMatch) pending.pct = parseFloat(pctMatch[1].replace(',', '.'));
          if (deadline) pending.deadline = deadline;
          j++;
          continue;
        }
        break;
      }
      flush();
      students.push({ name: cleanName(name) || "id" + vk, vk, result, submitted, cells });
    }
    if (!lessons.length) {
      const fallback = fallbackLessons(students);
      fallback.forEach((l, i) => (l.idx = i));
      return { lessons: fallback, students, source: "raw", mismatch: 0 };
    }
    lessons.forEach((l, i) => (l.idx = i));
    const mismatch = align(students, lessons.length);
    return { lessons, students, source: "raw", mismatch };
  }

  function fallbackLessons(students) {
    const n = Math.max(...students.map((s) => s.cells.length));
    return Array.from({ length: n }, (_, i) => ({ n: i + 1, idx: i, title: "Урок " + (i + 1) }));
  }

  function align(students, L) {
    let bad = 0;
    students.forEach((s) => {
      if (s.cells.length !== L) bad++;
      while (s.cells.length < L) s.cells.push({ pct: null, deadline: null, status: '' });
      if (s.cells.length > L) s.cells.length = L;
    });
    return bad;
  }

  function detect(text, html, rows) {
    if (html && VK_RE.test(html)) {
      const r = fromHtml(html);
      if (r) return r;
    }
    const t = fromTsv(rows);
    if (t) return t;
    if (text && VK_RE.test(text)) return fromRaw(text);
    return null;
  }

  function defaultLesson(lk, slotKey) {
    // В сыром Ctrl+A/Ctrl+C текст теряет границы пустых/вложенных ячеек.
    // При несовпадении числа ячеек нельзя автоматически назначать балл пробника.
    if (lk.source === "raw" && lk.mismatch > 0) return -1;
    const probs = lk.lessons.filter((l) => /пробник/i.test(l.title));
    const entry = lk.lessons.find((l) => /входн/i.test(l.title));
    if (slotKey === "entry") return entry ? entry.idx : probs[0] ? probs[0].idx : -1;
    if (slotKey === "prev") return probs.length > 1 ? probs[probs.length - 2].idx : -1;
    return probs.length ? probs[probs.length - 1].idx : -1;
  }

  /* ---------- Команда для консоли ЛК: API-фетч вместо скролла ----------
     Не выполняется на мотивационном сайте — только сериализуется в COMMAND.
     Выбор модуля: аргумент → активная вкладка журнала → is_current.
     После первой вставки доступны вызовы __exportJournal(3), __exportJournal(4). */
  const EXPORT_FN = async function exportJournal(MODULE) {
    window.__exportJournal = exportJournal;

    const API = "https://api.100points.ru/api";
    const token = localStorage.getItem("token");
    const streamId = Number((location.pathname.split("/stream/")[1] || "").split("/")[0]) || 0;
    if (!token || !streamId) {
      console.error("Открой страницу группы /stream/<id>/students под своим аккаунтом и запусти снова");
      return;
    }

    const H = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
    const req = async (path, body) => {
      const r = await fetch(API + path, body
        ? { method: "POST", headers: H, body: JSON.stringify(body) }
        : { headers: H });
      if (!r.ok) throw new Error(`${r.status} ${path}`);
      return (await r.json()).data;
    };

    // 1. Все ученики, пагинация до total
    const students = [];
    let offset = 0, total = Infinity, course;
    while (offset < total) {
      const p = await req(`/v1/curator/streams/${streamId}/students?offset=${offset}&limit=20`);
      total = p.total;
      course = p.course;
      students.push(...p.students);
      offset += p.limit || 20;
      if (!p.students.length) break;
    }
    if (!students.length || !course) { console.error("В группе нет учеников или курс не вернулся"); return; }

    // 2. Модуль: аргумент → активная вкладка журнала → is_current
    const mods = (await req(`/v1/curator/courses/${course.id}/modules`)).modules
      .filter(m => m.homeworks_count === undefined || m.homeworks_count > 0)
      .sort((a, b) => String(a.order_id).localeCompare(String(b.order_id), undefined, { numeric: true }));
    if (!mods.length) { console.error("В курсе нет модулей с домашними заданиями"); return; }

    let mod = null, modVia = "";
    if (MODULE != null) {
      mod = mods.find(m => Number(m.order_id) === Number(MODULE));
      if (!mod) {
        console.error(`Модуль М${MODULE} не найден или без ДЗ. Доступные: ${mods.map(m => "М" + m.order_id).join(", ")}`);
        return;
      }
      modVia = "аргумент";
    }
    if (!mod) {
      const tabOrder = [...document.querySelectorAll('button[role="tab"][aria-selected="true"]')]
        .map(b => ((b.textContent || "").match(/[МM]\s*(\d+)/) || [])[1])
        .find(Boolean);
      if (tabOrder) {
        mod = mods.find(m => Number(m.order_id) === Number(tabOrder));
        if (mod) modVia = "активная вкладка";
      }
    }
    if (!mod) {
      mod = mods.find(m => m.is_current) ?? mods[0];
      modVia = "текущий модуль сервера";
    }

    // 3. Журнал пачками по 20
    const ids = students.map(s => s.id);
    const batches = [];
    for (let i = 0; i < ids.length; i += 20) {
      batches.push(await req(`/v1/curator/streams/${streamId}/modules/${mod.id}/journal`, { user_ids: ids.slice(i, i + 20) }));
    }

    // 4. Колонки из всех пачек, ключ lesson_id:homework_id, заголовок с title урока
    const colMap = new Map(), cells = new Map(), metrics = new Map();
    for (const b of batches) {
      for (const s of b.students ?? []) metrics.set(s.user_id, s);
      for (const c of b.columns ?? []) for (const sub of c.subcolumns ?? []) {
        const key = `${c.lesson_id}:${sub.homework_id}`;
        if (!colMap.has(key)) colMap.set(key, {
          order: Number(c.order_id),
          lessonId: c.lesson_id,
          hwId: sub.homework_id,
          title: (c.title ?? "").trim(),
          name: (sub.name ?? "").trim()
        });
        for (const h of sub.students_homeworks ?? []) {
          if (!cells.has(h.user_id)) cells.set(h.user_id, new Map());
          cells.get(h.user_id).set(key, h);
        }
      }
    }
    const cols = [...colMap.values()].sort((a, b) => a.order - b.order || a.lessonId - b.lessonId || a.hwId - b.hwId);

    // 5. Сборка TSV
    const ST = { passed: "сдано", turned_after_deadline: "сдано после дедлайна", failed: "не сдано", on_review: "на проверке", to_do: "к выполнению" };
    const p2 = n => String(n).padStart(2, "0");
    const dl = d => {
      if (!d) return "-/-";
      const t = new Date(d);
      return isNaN(t) ? d : `${p2(t.getDate())}.${p2(t.getMonth() + 1)}.${t.getFullYear()} / ${p2(t.getHours())}:${p2(t.getMinutes())}`;
    };
    const phone = v => {
      const d = (v ?? "").replace(/\D/g, "");
      return d.length === 11 ? [d.slice(0,1), d.slice(1,4), d.slice(4,7), d.slice(7,9), d.slice(9,11)].join(" ") : (v ?? "");
    };

    const head = ["Имя", "VK ID", "Телефон", "Результ.", "Сдав."];
    const probeNumber = value => {
      const m = String(value || "").match(/пробник\s*(?:№\s*)?(\d+)/i);
      return m ? Number(m[1]) : null;
    };
    for (const c of cols) {
      const probe = probeNumber(c.title) ?? probeNumber(c.name);
      const label = probe != null ? `Пробник ${probe}` : `Урок №${c.order}`;
      const detail = [c.title, c.name].filter(Boolean).join(" · ");
      head.push(`${label}${detail ? " · " + detail : ""}`);
    }

    const lines = [head.join("\t")];
    for (const s of students) {
      const m = metrics.get(s.id);
      const row = [
        s.name || "Ученик",
        s.vk_id ?? "",
        phone(s.phone),
        m?.performance_rate != null ? m.performance_rate + "%" : "–",
        m?.hw_pass_rate != null ? m.hw_pass_rate + "%" : "–"
      ];
      for (const c of cols) {
        const h = cells.get(s.id)?.get(`${c.lessonId}:${c.hwId}`);
        if (!h) { row.push("–"); continue; }
        // performance_rate — источник результата. Не отбрасываем его из-за
        // статуса: API может вернуть процент и для статусов вне CHECKED.
        const pct = h.performance_rate != null ? " " + h.performance_rate + "%" : "";
        row.push(`${ST[h.status] ?? h.status ?? "без статуса"}${pct} ${dl(h.deadline)}`);
      }
      lines.push(row.join("\t"));
    }
    const tsv = lines.join("\n");

    // 6. Копирование: clipboard → copy() → execCommand → файл
    window.__tsv = tsv;
    const saveFile = () => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob(["\uFEFF" + tsv], { type: "text/tab-separated-values;charset=utf-8" }));
      a.download = `journal_stream${streamId}_M${mod.order_id}.tsv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    };
    window.__tsvFile = saveFile;

    // На телефонах нет удобной консоли разработчика, а Clipboard API может
    // отклонить запись после сетевых await. Поэтому показываем панель с
    // отдельной кнопкой копирования (прямое действие пользователя), полем
    // для ручного копирования и скачиванием TSV.
    const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || "") ||
      (window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
    if (isMobile) {
      document.getElementById("__cm_export_panel")?.remove();
      const panel = document.createElement("div");
      panel.id = "__cm_export_panel";
      panel.style.cssText = "position:fixed;inset:0;z-index:2147483647;background:rgba(3,8,20,.82);display:flex;align-items:flex-end;justify-content:center;padding:12px;box-sizing:border-box;font:14px system-ui,-apple-system,sans-serif;color:#eef3ff";
      const card = document.createElement("div");
      card.style.cssText = "width:100%;max-width:560px;max-height:88dvh;overflow:auto;background:#101a36;border:1px solid #40527d;border-radius:18px;padding:16px;box-sizing:border-box;box-shadow:0 16px 48px #0008";
      const title = document.createElement("div");
      title.textContent = `Экспорт готов · ${students.length} учеников · М${mod.order_id}`;
      title.style.cssText = "font-size:17px;font-weight:800;margin-bottom:8px";
      const status = document.createElement("p");
      status.textContent = "Нажми «Скопировать таблицу», затем вернись в Куратор и вставь её в слот.";
      status.style.cssText = "line-height:1.45;color:#c5d0ed;margin:0 0 12px";
      const area = document.createElement("textarea");
      area.readOnly = true;
      area.value = tsv;
      area.setAttribute("aria-label", "Экспортированная таблица TSV");
      area.style.cssText = "display:block;width:100%;height:112px;resize:vertical;box-sizing:border-box;background:#070b18;color:#b9f4ff;border:1px solid #40527d;border-radius:10px;padding:10px;font:11px ui-monospace,monospace;margin-bottom:12px";
      const actions = document.createElement("div");
      actions.style.cssText = "display:grid;grid-template-columns:1fr 1fr;gap:8px";
      const makeButton = (label, primary) => {
        const b = document.createElement("button");
        b.type = "button"; b.textContent = label;
        b.style.cssText = `min-height:46px;border:1px solid ${primary ? "#56b6ef" : "#40527d"};border-radius:11px;padding:10px;background:${primary ? "#2875d8" : "#17244a"};color:#fff;font:700 14px system-ui;`;
        return b;
      };
      const copyButton = makeButton("📋 Скопировать таблицу", true);
      copyButton.style.gridColumn = "1 / -1";
      copyButton.addEventListener("click", async () => {
        try {
          if (!navigator.clipboard?.writeText) throw new Error("Clipboard API недоступен");
          await navigator.clipboard.writeText(tsv);
          status.textContent = "Таблица скопирована. Вернись в Куратор и вставь её в слот.";
        } catch {
          area.focus(); area.select();
          status.textContent = "Автокопирование запрещено браузером. Текст выделен: удерживай его и выбери «Копировать».";
        }
      });
      const fileButton = document.createElement("a");
      fileButton.textContent = "⬇ Открыть / сохранить TSV";
      fileButton.href = URL.createObjectURL(new Blob(["\uFEFF" + tsv], { type: "text/tab-separated-values;charset=utf-8" }));
      fileButton.target = "_blank";
      fileButton.rel = "noopener";
      fileButton.download = `journal_stream${streamId}_M${mod.order_id}.tsv`;
      setTimeout(() => URL.revokeObjectURL(fileButton.href), 60000);
      fileButton.style.cssText = "display:flex;align-items:center;justify-content:center;min-height:46px;grid-column:1 / -1;border:1px solid #40527d;border-radius:11px;padding:10px;background:#17244a;color:#fff;text-decoration:none;font:700 14px system-ui;";
      const closeButton = makeButton("Закрыть", false);
      closeButton.addEventListener("click", () => panel.remove());
      actions.append(copyButton, fileButton, closeButton);
      status.textContent = "Скопируй таблицу или открой TSV отдельной вкладкой. На iPhone файл можно сохранить через меню «Поделиться».";
      card.append(title, status, area, actions);
      panel.append(card);
      document.body.append(panel);
      console.log(`Готово: ${students.length}/${total} учеников, модуль М${mod.order_id}, ${cols.length} колонок. Таблица доступна в window.__tsv.`);
      return;
    }

    let copyVia = null;
    try { await navigator.clipboard.writeText(tsv); copyVia = "navigator.clipboard"; } catch {}
    if (!copyVia) try { if (typeof copy === "function") { copy(tsv); copyVia = "copy()"; } } catch {}
    if (!copyVia) try {
      const ta = document.createElement("textarea");
      ta.value = tsv;
      ta.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
      document.body.appendChild(ta);
      ta.focus({ preventScroll: true });
      ta.select();
      if (document.execCommand("copy")) copyVia = "execCommand";
      ta.remove();
    } catch {}
    if (!copyVia) { saveFile(); copyVia = "скачан .tsv файл"; }

    console.log(tsv);
    console.table(cols.map(c => ({ order: c.order, lesson_id: c.lessonId, homework_id: c.hwId, title: c.title, hw: c.name })));
    console.log(`Готово: ${students.length}/${total} учеников, модуль М${mod.order_id} (${modVia}), колонок ДЗ: ${cols.length}. Копирование: ${copyVia}. Другой модуль: __exportJournal(номер). Страховка: copy(__tsv), файл: __tsvFile()`);
  };

  const COMMAND = "(" + EXPORT_FN.toString() + ")();";
  const BOOKMARKLET = "javascript:" + encodeURIComponent(COMMAND);

  CM.lk = {
    detect,
    defaultLesson,
    parseCellText,
    parseDeadline,
    isDateName,
    cleanName,
    COMMAND,
    BOOKMARKLET,
  };
})();
