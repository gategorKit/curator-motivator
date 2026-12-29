/* Импорт ЛК 100балльного.
   Источники: HTML буфера (с сохранением переносов), TSV от команды,
   сырой текст (Ctrl+A Ctrl+C на странице ЛК). Команда сама скроллит
   ленивую таблицу и собирает все строки по VK ID. */
(function () {
  const CM = (window.CM = window.CM || {});

  const VK_RE = /VK\s*ID:\s*(\d{3,})/i;
  const VK_LINE = /^\s*VK\s*ID:/i;
  const DATE_RE = /(\d{2})\.(\d{2})\.(\d{4})(?:\s*\/\s*(\d{2}):(\d{2}))?/;
  const PCT_RE = /(\d+(?:[.,]\d+)?)\s*%/;
  const BARE_PCT = /^\d+(?:[.,]\d+)?\s*%$/;
  const PHONE_LINE = /^\+?7[\d\s()-]{9,}$/;
  const PHONE_ANY = /\+?7[\d\s()-]{9,}/g;
  const PHONE_TAIL = /\b\d{3}\s\d{3}\s\d{2}\s\d{2}\b/g; // остаток телефона без 7
  const HEADER_WORD =
    /^(ученик|результ|сдав|бронза|серебро|золото|высшая|не указан)/i;
  const LESSON_RE = /Урок\s*(?:№\s*)?(\d+)/i;

  function parseDeadline(s) {
    const m = String(s).match(DATE_RE);
    if (!m) return null;
    return new Date(
      +m[3],
      +m[2] - 1,
      +m[1],
      m[4] ? +m[4] : 23,
      m[5] ? +m[5] : 59,
    ).getTime();
  }
  function parseCellText(s) {
    s = String(s == null ? "" : s)
      .replace(/\s+/g, " ")
      .trim();
    if (!s || s === "-/-") return { pct: null, deadline: null };
    const p = s.match(PCT_RE);
    return {
      pct: p ? parseFloat(p[1].replace(",", ".")) : null,
      deadline: parseDeadline(s),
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
    const table = [...doc.querySelectorAll("table")].find((t) =>
      VK_RE.test(t.textContent),
    );
    if (!table) return null;
    const trs = [...table.querySelectorAll("tr")];
    let lessons = [],
      lessonStart = 3;
    for (const tr of trs) {
      const cells = [...tr.children].map(cellText);
      const idx = cells.findIndex((c) => LESSON_RE.test(c));
      if (idx >= 0) {
        lessonStart = idx;
        lessons = cells
          .slice(idx)
          .filter((c) => LESSON_RE.test(c))
          .map((c) => ({
            n: +c.match(LESSON_RE)[1],
            title: c.replace(/\n/g, " ").trim(),
          }));
        break;
      }
    }
    const students = [];
    for (const tr of trs) {
      if (!VK_RE.test(tr.textContent)) continue;
      const cells = [...tr.children].map(cellText);
      const st = splitStudentCell(cells[0]);
      if (!st.vk) continue;
      const lessonCells = cells.slice(lessonStart).map(parseCellText);
      students.push({
        name: st.name || "id" + st.vk,
        vk: st.vk,
        result: cells[1] || "",
        submitted: cells[2] || "",
        cells: lessonCells,
      });
    }
    if (!students.length) return null;
    if (!lessons.length) lessons = fallbackLessons(students);
    lessons.sort((a, b) => a.n - b.n);
    lessons.forEach((l, i) => (l.idx = i));
    const mismatch = align(students, lessons.length);
    return { lessons, students, source: "html", mismatch };
  }

  /* ---------- TSV от команды (поддержка старого и нового формата) ---------- */
  function fromTsv(rows) {
    if (!rows || rows.length < 2) return null;
    const h = rows[0].map((c) => String(c).trim());
    const vi = h.findIndex((c) => /vk\s*id/i.test(c));
    if (vi < 0) return null;
    const li = h.findIndex((c) => LESSON_RE.test(c));
    const start = li >= 0 ? li : 4;
    const ri = h.findIndex((c) => /результ/i.test(c));
    const si = h.findIndex((c) => /сдав/i.test(c));
    const lessons = h.slice(start).map((c, i) => {
      const m = c.match(LESSON_RE);
      return { n: m ? +m[1] : i + 1, idx: i, title: c || "Урок " + (i + 1) };
    });
    const students = [];
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      const vk = String(r[vi] || "").match(/\d{3,}/);
      if (!vk) continue;
      students.push({
        name: cleanName(r[0]) || "id" + vk[0],
        vk: vk[0],
        result: (ri >= 0 ? r[ri] : r[2]) || "",
        submitted: (si >= 0 ? r[si] : r[3]) || "",
        cells: r.slice(start).map(parseCellText),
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
    if (anchors.length < 2) return null;

    const lessonMap = new Map();
    for (let i = 0; i < anchors[0].i; i++) {
      const m = lines[i].match(/^\s*Урок\s*(?:№\s*)?(\d+)/i);
      if (!m) continue;
      let title = lines[i].trim();
      const nxt = (lines[i + 1] || "").trim();
      if (
        nxt &&
        !LESSON_RE.test(nxt) &&
        !VK_LINE.test(nxt) &&
        !BARE_PCT.test(nxt) &&
        !DATE_RE.test(nxt) &&
        !/^(Бронза|Серебро|Золото|Высшая|Не указан)/i.test(nxt)
      )
        title += " " + nxt;
      const n = +m[1];
      if (!lessonMap.has(n) || lessonMap.get(n).title.length < title.length)
        lessonMap.set(n, { n, title });
    }
    let lessons = [...lessonMap.values()].sort((a, b) => a.n - b.n);

    const students = [];
    for (let a = 0; a < anchors.length; a++) {
      const { i, vk } = anchors[a];
      let ni = i - 1;
      while (ni >= 0 && !lines[ni].trim()) ni--;
      let name = (lines[ni] || "").trim();
      if (
        HEADER_WORD.test(name) ||
        PHONE_LINE.test(name) ||
        BARE_PCT.test(name) ||
        DATE_RE.test(name)
      )
        name = "";
      const end = a + 1 < anchors.length ? anchors[a + 1].i - 1 : lines.length;
      let j = i + 1;
      while (j < end && !lines[j].trim()) j++;
      if (j < end && PHONE_LINE.test(lines[j].trim())) j++;
      let result = "",
        submitted = "",
        taken = 0;
      while (j < end && taken < 2) {
        const t = lines[j].trim();
        if (!t) {
          j++;
          continue;
        }
        if (BARE_PCT.test(t)) {
          if (!taken) result = t;
          else submitted = t;
          taken++;
          j++;
        } else break;
      }
      const cells = [];
      while (j < end) {
        const t = lines[j].trim();
        if (!t) {
          j++;
          continue;
        }
        if (BARE_PCT.test(t)) {
          const pct = parseFloat(t);
          j++;
          let dl = null;
          while (j < end && !lines[j].trim()) j++;
          if (j < end) {
            const t2 = lines[j].trim();
            if (t2 === "-/-") j++;
            else if (DATE_RE.test(t2)) {
              dl = parseDeadline(t2);
              j++;
            }
          }
          cells.push({ pct, deadline: dl });
          continue;
        }
        if (t === "-/-") {
          cells.push({ pct: null, deadline: null });
          j++;
          continue;
        }
        if (DATE_RE.test(t)) {
          cells.push({ pct: null, deadline: parseDeadline(t) });
          j++;
          continue;
        }
        break;
      }
      students.push({
        name: cleanName(name) || "id" + vk,
        vk,
        result,
        submitted,
        cells,
      });
    }
    if (!lessons.length) lessons = fallbackLessons(students);
    lessons.forEach((l, i) => (l.idx = i));
    const mismatch = align(students, lessons.length);
    return { lessons, students, source: "raw", mismatch };
  }

  function fallbackLessons(students) {
    const n = Math.max(...students.map((s) => s.cells.length));
    return Array.from({ length: n }, (_, i) => ({
      n: i + 1,
      idx: i,
      title: "Урок " + (i + 1),
    }));
  }
  function align(students, L) {
    let bad = 0;
    students.forEach((s) => {
      if (s.cells.length !== L) bad++;
      while (s.cells.length < L) s.cells.push({ pct: null, deadline: null });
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
    const probs = lk.lessons.filter((l) => /пробник/i.test(l.title));
    const entry = lk.lessons.find((l) => /входн/i.test(l.title));
    if (slotKey === "entry")
      return entry ? entry.idx : probs[0] ? probs[0].idx : -1;
    if (slotKey === "prev")
      return probs.length > 1 ? probs[probs.length - 2].idx : -1;
    return probs.length ? probs[probs.length - 1].idx : -1;
  }

  /* ---------- Команда для консоли ЛК: API-фетч вместо скролла ---------- */
  const COMMAND = [
    "(async () => {",
    '  const API = "https://api.100points.ru/api";',
    '  const token = localStorage.getItem("token");',
    "  const streamId = Number(location.pathname.match(/\\/stream\\/(\\d+)\\/)?.[1]);",
    "  if (!token || !streamId) {",
    '    console.error("Открой страницу группы /stream/<id>/students под своим аккаунтом и запусти снова");',
    "    return;",
    "  }",
    "",
    '  const H = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };',
    "  const req = async (path, body) => {",
    "    const r = await fetch(API + path, body",
    '      ? { method: "POST", headers: H, body: JSON.stringify(body) }',
    "      : { headers: H });",
    "    if (!r.ok) throw new Error(`${r.status} ${path}`);",
    "    return (await r.json()).data;",
    "  };",
    "",
    "  // 1. Все ученики, пагинация до total",
    "  const students = [];",
    "  let offset = 0, total = Infinity, course;",
    "  while (offset < total) {",
    "    const p = await req(`/v1/curator/streams/${streamId}/students?offset=${offset}&limit=20`);",
    "    total = p.total;",
    "    course = p.course;",
    "    students.push(...p.students);",
    "    offset += p.limit || 20;",
    "    if (!p.students.length) break;",
    "  }",
    '  if (!students.length || !course) { console.error("В группе нет учеников или курс не вернулся"); return; }',
    "",
    "  // 2. Текущий модуль (логика как на сайте)",
    "  const mods = (await req(`/v1/curator/courses/${course.id}/modules`)).modules",
    "    .filter(m => m.homeworks_count === undefined || m.homeworks_count > 0)",
    "    .sort((a, b) => String(a.order_id).localeCompare(String(b.order_id), undefined, { numeric: true }));",
    "  const mod = mods.find(m => m.is_current) ?? mods[0];",
    '  if (!mod) { console.error("В курсе нет модулей с домашними заданиями"); return; }',
    "",
    "  // 3. Журнал пачками по 20",
    "  const ids = students.map(s => s.id);",
    "  const batches = [];",
    "  for (let i = 0; i < ids.length; i += 20) {",
    "    batches.push(await req(`/v1/curator/streams/${streamId}/modules/${mod.id}/journal`, { user_ids: ids.slice(i, i + 20) }));",
    "  }",
    "",
    "  // 4. Колонки из всех пачек, ключ lesson_id:homework_id, заголовок с title урока",
    "  const colMap = new Map(), cells = new Map(), metrics = new Map();",
    "  for (const b of batches) {",
    "    for (const s of b.students ?? []) metrics.set(s.user_id, s);",
    "    for (const c of b.columns ?? []) for (const sub of c.subcolumns ?? []) {",
    "      const key = `${c.lesson_id}:${sub.homework_id}`;",
    "      if (!colMap.has(key)) colMap.set(key, {",
    "        order: Number(c.order_id),",
    "        lessonId: c.lesson_id,",
    "        hwId: sub.homework_id,",
    '        title: (c.title ?? "").trim(),',
    '        name: (sub.name ?? "").trim()',
    "      });",
    "      for (const h of sub.students_homeworks ?? []) {",
    "        if (!cells.has(h.user_id)) cells.set(h.user_id, new Map());",
    "        cells.get(h.user_id).set(String(sub.homework_id), h);",
    "      }",
    "    }",
    "  }",
    "  const cols = [...colMap.values()].sort((a, b) => a.order - b.order || a.lessonId - b.lessonId || a.hwId - b.hwId);",
    "",
    "  // 5. Сборка TSV",
    '  const ST = { passed: "сдано", turned_after_deadline: "сдано после дедлайна", failed: "не сдано", on_review: "на проверке", to_do: "к выполнению" };',
    '  const CHECKED = ["passed", "turned_after_deadline", "failed"];',
    '  const p2 = n => String(n).padStart(2, "0");',
    "  const dl = d => {",
    '    if (!d) return "-/-";',
    "    const t = new Date(d);",
    "    return isNaN(t) ? d : `${p2(t.getDate())}.${p2(t.getMonth() + 1)}.${t.getFullYear()} / ${p2(t.getHours())}:${p2(t.getMinutes())}`;",
    "  };",
    "  const phone = v => {",
    '    const d = (v ?? "").replace(/\\D/g, "");',
    '    return d.length === 11 ? [d.slice(0,1), d.slice(1,4), d.slice(4,7), d.slice(7,9), d.slice(9,11)].join(" ") : (v ?? "");',
    "  };",
    "",
    '  const head = ["Имя", "VK ID", "Телефон", "Результ.", "Сдав."];',
    '  for (const c of cols) head.push(`Урок ${c.order} · ${c.title || "lesson " + c.lessonId} · ${c.name}`);',
    "",
    '  const lines = [head.join("\\t")];',
    "  for (const s of students) {",
    "    const m = metrics.get(s.id);",
    "    const row = [",
    '      s.name || "Ученик",',
    '      s.vk_id ?? "",',
    "      phone(s.phone),",
    '      m?.performance_rate != null ? m.performance_rate + "%" : "–",',
    '      m?.hw_pass_rate != null ? m.hw_pass_rate + "%" : "–"',
    "    ];",
    "    for (const c of cols) {",
    "      const h = cells.get(s.id)?.get(String(c.hwId));",
    '      if (!h) { row.push("–"); continue; }',
    '      const pct = CHECKED.includes(h.status) && h.performance_rate != null ? " " + h.performance_rate + "%" : "";',
    "      row.push(`${ST[h.status] ?? h.status}${pct} ${dl(h.deadline)}`);",
    "    }",
    '    lines.push(row.join("\\t"));',
    "  }",
    '  const tsv = lines.join("\\n");',
    "",
    "  // ================================================================",
    "  // ===== БЛОК КОПИРОВАНИЯ (ИСПРАВЛЕН). Находится здесь, в конце =====",
    "  // ===== консольного скрипта. В repet.js его нет и не нужно.    =====",
    "  // ================================================================",
    "  window.__tsv = tsv; // данные всегда доступны для ручного copy(__tsv)",
    "",
    "  const saveFile = () => {",
    '    const a = document.createElement("a");',
    '    a.href = URL.createObjectURL(new Blob(["\\uFEFF" + tsv], { type: "text/tab-separated-values;charset=utf-8" }));',
    "    a.download = `journal_stream${streamId}_M${mod.order_id}.tsv`;",
    "    document.body.appendChild(a);",
    "    a.click();",
    "    a.remove();",
    "    setTimeout(() => URL.revokeObjectURL(a.href), 5000);",
    "  };",
    "  window.__tsvFile = saveFile; // скачать файлом в любой момент: __tsvFile()",
    "",
    "  let via = null;",
    '  if (!via) try { await navigator.clipboard.writeText(tsv); via = "navigator.clipboard"; } catch {}',
    '  if (!via) try { if (typeof copy === "function") { copy(tsv); via = "copy()"; } } catch {}',
    "  if (!via) try {",
    '    const ta = document.createElement("textarea");',
    "    ta.value = tsv;",
    '    ta.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";',
    "    document.body.appendChild(ta);",
    "    ta.focus({ preventScroll: true });",
    "    ta.select();",
    '    if (document.execCommand("copy")) via = "execCommand";',
    "    ta.remove();",
    "  } catch {}",
    '  if (!via) { saveFile(); via = "скачан .tsv файл"; }',
    "  // ================================================================",
    "",
    "  console.log(tsv); // запасной вариант: правый клик по строке → Copy string contents",
    "  console.table(cols.map(c => ({ order: c.order, lesson_id: c.lessonId, homework_id: c.hwId, title: c.title, hw: c.name })));",
    "  console.log(`Готово: ${students.length}/${total} учеников, модуль М${mod.order_id}, колонок ДЗ: ${cols.length}. Копирование: ${via}. Страховка: copy(__tsv), файл: __tsvFile()`);",
    "})();",
  ].join("\n");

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
