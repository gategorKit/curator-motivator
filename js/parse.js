/* Разбор вставленных таблиц и файлов, определение столбцов, склейка учеников между блоками. */
(function () {
  const CM = (window.CM = window.CM || {});

  function splitTable(text) {
    const lines = String(text)
      .replace(/\r\n?/g, "\n")
      .split("\n")
      .filter((l) => l.trim() !== "");
    if (!lines.length) return [];
    const first = lines[0];
    const delim = first.includes("\t")
      ? "\t"
      : first.split(";").length > first.split(",").length
        ? ";"
        : ",";
    return lines.map((line) => {
      if (delim === "\t") return line.split("\t").map((c) => c.trim());
      const cells = [];
      let cur = "",
        q = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
          if (q && line[i + 1] === '"') {
            cur += '"';
            i++;
          } else q = !q;
        } else if (ch === delim && !q) {
          cells.push(cur.trim());
          cur = "";
        } else cur += ch;
      }
      cells.push(cur.trim());
      return cells;
    });
  }

  async function fromFile(file) {
    const name = file.name.toLowerCase();
    if (name.endsWith(".csv")) return splitTable(await file.text());
    if (!window.XLSX)
      throw new Error(
        "Библиотека Excel не загрузилась (CDN). Используй вставку Ctrl+V.",
      );
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: "array" });
    const ws = wb.Sheets[wb.SheetNames[0]];
    return XLSX.utils
      .sheet_to_json(ws, { header: 1, raw: false, defval: "" })
      .map((r) => r.map((c) => String(c).trim()));
  }

  const NAME_RE = /фио|имя|ученик|фамил|student|name/i;
  const SCORE_RE = /балл|результ|пробник|тест|перв|score|итог/i;

  function detectColumns(rows) {
    let headerRow = -1;
    for (let i = 0; i < Math.min(4, rows.length); i++) {
      const r = rows[i];
      if (r.some((c) => NAME_RE.test(c)) && r.some((c) => SCORE_RE.test(c))) {
        headerRow = i;
        break;
      }
    }
    const width = Math.max(...rows.map((r) => r.length));
    let nameIdx = 0,
      scoreIdx = Math.min(1, width - 1);
    if (headerRow >= 0) {
      const h = rows[headerRow];
      const ni = h.findIndex((c) => NAME_RE.test(c));
      const si = h.findIndex((c) => SCORE_RE.test(c));
      if (ni >= 0) nameIdx = ni;
      if (si >= 0) scoreIdx = si;
    } else {
      // эвристика: имя — столбец с кириллическими словами, балл — с числами
      let bestName = -1,
        bestNameScore = 0,
        bestScore = -1,
        bestScoreScore = 0;
      for (let c = 0; c < width; c++) {
        let words = 0,
          nums = 0;
        rows.slice(0, 40).forEach((r) => {
          const v = (r[c] || "").trim();
          if (/[а-яё]{2,}/i.test(v) && !/\d/.test(v)) words++;
          if (CM.scale.parseCell(v)) nums++;
        });
        if (words > bestNameScore) {
          bestNameScore = words;
          bestName = c;
        }
        if (nums > bestScoreScore) {
          bestScoreScore = nums;
          bestScore = c;
        }
      }
      if (bestName >= 0) nameIdx = bestName;
      if (bestScore >= 0 && bestScore !== nameIdx) scoreIdx = bestScore;
    }
    return { headerRow, nameIdx, scoreIdx, width };
  }

  /* Извлечение списка {name, raw, hint} из слота с учётом выбранных столбцов и режима. */
  function extract(slot) {
    if (!slot.rows) {
      slot.list = [];
      slot.secondary = false;
      return;
    }
    const start = slot.hasHeader ? slot.headerRow + 1 : 0;
    const list = [];
    for (let i = start; i < slot.rows.length; i++) {
      const r = slot.rows[i];
      const name = (r[slot.nameIdx] || "").trim();
      if (!name || (NAME_RE.test(name) && slot.hasHeader === false && i === 0))
        continue;
      const parsed = CM.scale.parseCell(r[slot.scoreIdx]);
      list.push({
        name,
        raw: parsed ? parsed.v : null,
        hint: parsed ? parsed.hint : null,
      });
    }
    slot.list = list;
    slot.secondary =
      slot.mode === "test"
        ? true
        : slot.mode === "prim"
          ? false
          : CM.scale.detectSecondary(list);
  }

  function normKey(name) {
    return String(name)
      .toLowerCase()
      .replace(/ё/g, "е")
      .replace(/[^а-яa-z0-9\s]/gi, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  /* Склейка слотов в учеников. Ручные правки (VK, пол, долги, категория) сохраняются по ключу имени. */
  function merge(slots, block, existing) {
    const old = new Map();
    (existing || []).forEach((s) => old.set(normKey(s.name), s));
    const map = new Map();
    const order = ["entry", "prev", "cur"];
    order.forEach((key) => {
      const slot = slots[key];
      if (!slot) return;
      slot.list.forEach((item) => {
        const k = normKey(item.name);
        if (!k) return;
        if (!map.has(k)) {
          const prev = old.get(k);
          map.set(k, {
            id: prev ? prev.id : CM.store.nextId(),
            name: item.name,
            vk: prev ? prev.vk : "",
            vkId: prev ? prev.vkId : null,
            sex: prev ? prev.sex : CM.tpl.detectSex(item.name),
            debts: prev ? prev.debts : 0,
            isNew: prev ? prev.isNew : false,
            catOverride: prev ? prev.catOverride : "auto",
            include: prev ? prev.include : true,
            raw: { entry: null, prev: null, cur: null },
            hint: { entry: null, prev: null, cur: null },
          });
        }
        const s = map.get(k);
        s.raw[key] = item.raw;
        s.hint[key] = item.hint;
      });
    });
    const students = [...map.values()];
    const hasEntry = !!slots.entry,
      hasPrev = !!slots.prev;
    students.forEach((s) => {
      s.lost = s.raw.cur == null && (s.raw.entry != null || s.raw.prev != null);
      if (s.lost) s.include = false;
      if (
        block > 1 &&
        hasEntry &&
        s.raw.cur != null &&
        s.raw.entry == null &&
        (!hasPrev || s.raw.prev == null)
      ) {
        if (!old.has(normKey(s.name))) s.isNew = true; // новенький: нет в прошлых таблицах
      }
    });
    return students;
  }

  /* Пересчёт баллов и категорий. Вызывается после любого изменения данных/шкалы/порогов. */
  function recalc() {
    const S = CM.state;
    const slots = CM.blocks.slotsFor(S.block);
    S.students.forEach((s) => {
      ["entry", "prev", "cur"].forEach((key) => {
        const slot = S.slots[key];
        const sec = slot ? slot.secondary : false;
        const c = CM.scale.convert(s.raw[key], s.hint[key], sec);
        s[key + "Prim"] = c.prim;
        s[key + "Test"] = c.test;
        s[key + "Exact"] = c.exact;
      });
      const base =
        s.prevTest != null
          ? s.prevTest
          : slots.find((x) => x.key === "prev")
            ? null
            : s.entryTest;
      s.delta = s.curTest != null && base != null ? s.curTest - base : null;
      s.cat = categorize(s);
    });
  }

  function categorize(s) {
    if (s.catOverride && s.catOverride !== "auto") return s.catOverride;
    const S = CM.state;
    if (s.lost || s.curTest == null) return "lost";
    if (s.isNew) return "new";
    if (s.curTest >= S.strong) return "strong";
    if (s.curTest < S.weak || (s.debts || 0) >= 3) return "weak";
    if (s.delta == null) return "first";
    if (s.delta > 0) return "up";
    if (s.delta < 0) return "down";
    return "flat";
  }

  /* VK: числовой ID или короткое имя из любой формы записи. */
  function parseVk(raw) {
    const s = String(raw || "").trim();
    if (!s) return { id: null, screen: null };
    const num =
      s.match(/(?:^|\/|id|club)(\d{3,})(?:\D|$)/i) || s.match(/^(\d{3,})$/);
    if (num) return { id: parseInt(num[1], 10), screen: null };
    const m =
      s.match(/vk\.com\/([a-zA-Z0-9_.]+)/) ||
      s.match(/^@?([a-zA-Z][a-zA-Z0-9_.]{2,})$/);
    if (m && !/^(id|club|public)\d+$/i.test(m[1]))
      return { id: null, screen: m[1] };
    return { id: null, screen: null };
  }

  CM.parse = {
    splitTable,
    fromFile,
    detectColumns,
    extract,
    merge,
    recalc,
    categorize,
    normKey,
    parseVk,
  };
})();
