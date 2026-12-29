/* Импорт таблиц ЛК 100балльного репетитора.
   Три источника: HTML из буфера (Ctrl+V с сайта), TSV от команды/букмарклета,
   сырой многострочный текст (best-effort, с предупреждением о выравнивании).
   Ячейка ученика в ЛК многострочная: Имя \n VK ID: N \n телефон.
   Баллы уроков — проценты; первичные = round(pct * maxPrim / 100). */
(function () {
  const CM = (window.CM = window.CM || {});

  const VK_RE = /VK\s*ID:\s*(\d{3,})/i;
  const DATE_RE = /(\d{2})\.(\d{2})\.(\d{4})(?:\s*\/\s*(\d{2}):(\d{2}))?/;
  const PCT_RE = /(\d+(?:[.,]\d+)?)\s*%/;
  const BARE_PCT = /^\d+(?:[.,]\d+)?\s*%$/;
  const PHONE_RE = /^\+?7[\d\s()-]{9,}$/;
  const HEADER_NAME =
    /^(ученик|результ|сдав|бронза|серебро|золото|высшая|не указан)/i;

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
      .replace(VK_RE, "")
      .replace(/\+?7[\d\s()-]{9,}/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }
  function isDateName(n) {
    return /^\d{2}\.\d{2}\.\d{4}/.test(String(n || "").trim());
  }

  /* ---------- HTML из буфера ---------- */
  function fromHtml(html) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const tables = [...doc.querySelectorAll("table")];
    const table = tables.find((t) => VK_RE.test(t.textContent));
    if (!table) return null;
    const trs = [...table.querySelectorAll("tr")];
    let lessons = [],
      lessonStart = 3;
    for (const tr of trs) {
      const cells = [...tr.children].map((c) =>
        c.textContent.replace(/\s+/g, " ").trim(),
      );
      const idx = cells.findIndex((c) => /Урок\s*№\s*\d+/i.test(c));
      if (idx >= 0) {
        lessonStart = idx;
        lessons = cells
          .slice(idx)
          .filter((c) => /Урок\s*№/i.test(c))
          .map((c, i) => ({ n: i, title: c }));
        break;
      }
    }
    const students = [];
    for (const tr of trs) {
      if (!VK_RE.test(tr.textContent)) continue;
      const cells = [...tr.children].map((c) =>
        c.textContent.replace(/\s+/g, " ").trim(),
      );
      const vk = (tr.textContent.match(VK_RE) || [])[1];
      students.push({
        name: cleanName(cells[0]),
        vk,
        result: cells[1] || "",
        submitted: cells[2] || "",
        cells: cells.slice(lessonStart).map(parseCellText),
      });
    }
    if (!students.length) return null;
    if (!lessons.length) lessons = fallbackLessons(students);
    return { lessons, students, source: "html", mismatch: 0 };
  }

  /* ---------- TSV от команды ---------- */
  function fromTsv(rows) {
    if (!rows || rows.length < 2) return null;
    const h = rows[0].map((c) => String(c).trim());
    const vi = h.findIndex((c) => /vk\s*id/i.test(c));
    if (vi < 0) return null;
    const li = h.findIndex((c) => /Урок\s*№/i.test(c));
    const start = li >= 0 ? li : 4;
    const lessons = h
      .slice(start)
      .map((c, i) => ({ n: i, title: c || "Урок " + (i + 1) }));
    const students = [];
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      const vk = String(r[vi] || "").match(/\d{3,}/);
      if (!vk) continue;
      students.push({
        name: String(r[0] || "").trim(),
        vk: vk[0],
        result: r[2] || "",
        submitted: r[3] || "",
        cells: r.slice(start).map(parseCellText),
      });
    }
    if (!students.length) return null;
    const mismatch = students.filter(
      (s) => s.cells.length !== lessons.length,
    ).length;
    return { lessons, students, source: "tsv", mismatch };
  }

  /* ---------- Сырой текст с сайта (best-effort) ---------- */
  function fromRaw(text) {
    const lines = String(text).replace(/\r\n?/g, "\n").split("\n");
    const anchors = [];
    lines.forEach((l, i) => {
      const m = l.match(/^\s*VK\s*ID:\s*(\d{3,})/i);
      if (m) anchors.push({ i, vk: m[1] });
    });
    if (anchors.length < 2) return null;

    const lessons = [];
    for (let i = 0; i < anchors[0].i; i++) {
      if (/^\s*Урок\s*№\s*\d+/i.test(lines[i])) {
        let title = lines[i].trim();
        const nxt = (lines[i + 1] || "").trim();
        if (
          nxt &&
          !/^(Урок\s*№|VK\s*ID|Бронза|Серебро|Золото|Высшая|Не указан)/i.test(
            nxt,
          ) &&
          !PCT_RE.test(nxt) &&
          !DATE_RE.test(nxt)
        )
          title += " " + nxt;
        lessons.push({ n: lessons.length, title });
      }
    }

    const students = [];
    for (let a = 0; a < anchors.length; a++) {
      const { i, vk } = anchors[a];
      let ni = i - 1;
      while (ni >= 0 && !lines[ni].trim()) ni--;
      let name = (lines[ni] || "").trim();
      if (HEADER_NAME.test(name)) name = "";
      const end = a + 1 < anchors.length ? anchors[a + 1].i - 1 : lines.length;
      let j = i + 1;
      if (j < end && PHONE_RE.test(lines[j].trim())) j++;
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
          cells.push({ pct: null, deadline: null });
          j++;
          continue;
        }
        if (BARE_PCT.test(t)) {
          const pct = parseFloat(t);
          j++;
          let dl = null;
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
        j++;
      }
      students.push({ name, vk, result, submitted, cells });
    }
    if (!lessons.length) lessons.push(...fallbackLessons(students));
    // нормализация длины: пустые хвосты/начала — артефакты пустых строк буфера
    students.forEach((s) => {
      const L = lessons.length;
      while (s.cells.length > L && !s.cells[0].pct && !s.cells[0].deadline)
        s.cells.shift();
      while (
        s.cells.length > L &&
        !s.cells[s.cells.length - 1].pct &&
        !s.cells[s.cells.length - 1].deadline
      )
        s.cells.pop();
    });
    const mismatch = students.filter(
      (s) => s.cells.length !== lessons.length,
    ).length;
    return { lessons, students, source: "raw", mismatch };
  }

  function fallbackLessons(students) {
    const n = Math.max(...students.map((s) => s.cells.length));
    return Array.from({ length: n }, (_, i) => ({
      n: i,
      title: "Урок " + (i + 1),
    }));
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

  /* ---------- Выбор урока по умолчанию для слота ---------- */
  function defaultLesson(lk, slotKey) {
    const probs = lk.lessons.filter((l) => /пробник/i.test(l.title));
    const entry = lk.lessons.find((l) => /входн/i.test(l.title));
    if (slotKey === "entry")
      return entry ? entry.n : probs[0] ? probs[0].n : -1;
    if (slotKey === "prev")
      return probs.length > 1 ? probs[probs.length - 2].n : -1;
    return probs.length ? probs[probs.length - 1].n : entry ? entry.n : -1;
  }

  /* ---------- Команда для консоли ЛК ---------- */
  const COMMAND = [
    "(function(){",
    "  var VK=/VK\\s*ID:\\s*(\\d{3,})/i;",
    '  var trs=[].slice.call(document.querySelectorAll("tr")).filter(function(tr){return VK.test(tr.innerText);});',
    '  if(!trs.length){alert("Строки с VK ID не найдены. Открой ЛК → Список учеников и прокрути таблицу до конца.");return;}',
    "  var lessons=[],start=3;",
    '  var all=[].slice.call(document.querySelectorAll("tr"));',
    "  for(var k=0;k<all.length;k++){",
    '    var cs=[].slice.call(all[k].children).map(function(c){return c.innerText.replace(/\\s+/g," ").trim();});',
    "    var ix=cs.findIndex(function(c){return /Урок\\s*№\\s*\\d+/i.test(c);});",
    "    if(ix>=0){start=ix;lessons=cs.slice(ix).filter(function(c){return /Урок\\s*№/i.test(c);});break;}",
    "  }",
    '  var out=[["Имя","VK ID","Результ.","Сдав."].concat(lessons).join("\\t")];',
    "  trs.forEach(function(tr){",
    '    var cells=[].slice.call(tr.children).map(function(c){return c.innerText.replace(/\\s+/g," ").trim();});',
    "    var m=tr.innerText.match(VK);if(!m)return;",
    '    var name=cells[0].replace(VK,"").replace(/\\+?7[\\d\\s()-]{9,}/g,"").replace(/\\s+/g," ").trim();',
    '    var lc=cells.slice(start).map(function(c){return c==="-/-"?"":c;});',
    '    out.push([name,m[1],cells[1]||"",cells[2]||""].concat(lc).join("\\t"));',
    "  });",
    '  var tsv=out.join("\\n");',
    '  function ok(){console.log("✓ Скопировано учеников: "+(out.length-1)+". Вставь в слот инструмента (Ctrl+V).");}',
    '  if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(tsv).then(ok,function(){window.prompt("Скопируй вручную (Ctrl+C):",tsv);});}',
    '  else{window.prompt("Скопируй вручную (Ctrl+C):",tsv);}',
    "})();",
  ].join("\n");

  const BOOKMARKLET = "javascript:" + encodeURIComponent(COMMAND);

  CM.lk = {
    detect,
    defaultLesson,
    parseCellText,
    parseDeadline,
    isDateName,
    COMMAND,
    BOOKMARKLET,
  };
})();
