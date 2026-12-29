/* Разбор таблиц, склейка учеников (приоритет — VK ID), пересчёт баллов и категорий.
   SheetJS грузится лениво только при первом .xlsx. */
(function () {
  const CM = (window.CM = window.CM || {});
  let xlsxPromise = null;

  function loadXLSX() {
    if (window.XLSX) return Promise.resolve();
    if (xlsxPromise) return xlsxPromise;
    xlsxPromise = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src =
        "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js";
      s.onload = () => resolve();
      s.onerror = () => {
        xlsxPromise = null;
        reject(
          new Error(
            "Библиотека Excel не загрузилась. Вставь таблицу через Ctrl+V.",
          ),
        );
      };
      document.head.appendChild(s);
    });
    return xlsxPromise;
  }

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
    await loadXLSX();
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
      let bn = -1,
        bns = 0,
        bs = -1,
        bss = 0;
      for (let c = 0; c < width; c++) {
        let words = 0,
          nums = 0;
        rows.slice(0, 40).forEach((r) => {
          const v = (r[c] || "").trim();
          if (/[а-яё]{2,}/i.test(v) && !/\d/.test(v)) words++;
          if (CM.scale.parseCell(v)) nums++;
        });
        if (words > bns) {
          bns = words;
          bn = c;
        }
        if (nums > bss) {
          bss = nums;
          bs = c;
        }
      }
      if (bn >= 0) nameIdx = bn;
      if (bs >= 0 && bs !== nameIdx) scoreIdx = bs;
    }
    return { headerRow, nameIdx, scoreIdx, width };
  }

  /* Список учеников слота: ЛК-режим или обычная таблица. */
  function extract(slot) {
    if (slot.lk) {
      if (slot.lessonIdx == null || slot.lessonIdx < 0) {
        slot.list = [];
        slot.secondary = false;
        return;
      }
      const max = slot.maxPrim || 32;
      const lesson = slot.lk.lessons[slot.lessonIdx];
      slot.list = slot.lk.students.map((s) => {
        const cell = s.cells[slot.lessonIdx] || { pct: null, deadline: null };
        const raw =
          cell.pct == null ? null : Math.round((cell.pct * max) / 100);
        return {
          name: s.name || "id" + s.vk,
          vk: s.vk,
          raw,
          pct: cell.pct,
          hint: "prim",
          cells: s.cells,
          lessonTitle: lesson ? lesson.title : "",
        };
      });
      slot.secondary = false;
      return;
    }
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
      if (!name || CM.lk.isDateName(name) || /^-?\/?-?$/.test(name)) continue;
      if (NAME_RE.test(name) && !slot.hasHeader && i === 0) continue;
      const parsed = CM.scale.parseCell(r[slot.scoreIdx]);
      list.push({
        name,
        vk: null,
        raw: parsed ? parsed.v : null,
        pct: null,
        hint: parsed ? parsed.hint : null,
        cells: null,
        lessonTitle: "",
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
  function keyOf(item) {
    return item.vk ? "vk" + item.vk : "n:" + normKey(item.name);
  }

  function usable(slots, key) {
    const s = slots[key];
    return !!(s && s.list && s.list.length);
  }

  function merge(slots, block, existing) {
    const old = new Map();
    (existing || []).forEach((s) =>
      old.set(s.vkId ? "vk" + s.vkId : "n:" + normKey(s.name), s),
    );
    const map = new Map();
    ["entry", "prev", "cur"].forEach((key) => {
      if (!usable(slots, key)) return;
      slots[key].list.forEach((item) => {
        const k = keyOf(item);
        if (k === "n:") return;
        if (!map.has(k)) {
          const prev = old.get(k);
          map.set(k, {
            id: prev ? prev.id : CM.store.nextId(),
            name: item.name,
            vk: item.vk ? "id" + item.vk : prev ? prev.vk : "",
            vkId: item.vk ? +item.vk : prev ? prev.vkId : null,
            sex: prev ? prev.sex : CM.tpl.detectSex(item.name),
            debts: prev ? prev.debts : 0,
            isNew: prev ? prev.isNew : false,
            catOverride: prev ? prev.catOverride : "auto",
            include: prev ? prev.include : true,
            raw: { entry: null, prev: null, cur: null },
            hint: { entry: null, prev: null, cur: null },
            pct: { entry: null, prev: null, cur: null },
            cellsCur: null,
            lessonTitle: "",
          });
        }
        const s = map.get(k);
        s.raw[key] = item.raw;
        s.hint[key] = item.hint;
        s.pct[key] = item.pct;
        if (item.vk) {
          s.vk = "id" + item.vk;
          s.vkId = +item.vk;
        }
        if (key === "cur") {
          s.cellsCur = item.cells;
          s.lessonTitle = item.lessonTitle;
        }
      });
    });
    const students = [...map.values()];
    const hasEntry = usable(slots, "entry"),
      hasPrev = usable(slots, "prev");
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
        const k = s.vkId ? "vk" + s.vkId : "n:" + normKey(s.name);
        if (!old.has(k)) s.isNew = true;
      }
    });
    return students;
  }

  function recalc() {
    const S = CM.state;
    S.students.forEach((s) => {
      ["entry", "prev", "cur"].forEach((key) => {
        const slot = S.slots[key];
        const sec = slot ? slot.secondary : false;
        const c = CM.scale.convert(s.raw[key], s.hint[key], sec);
        s[key + "Prim"] = c.prim;
        s[key + "Test"] = c.test;
        s[key + "Exact"] = c.exact;
      });
      const base = s.prevTest != null ? s.prevTest : s.entryTest;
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

  /* Доля «имён», похожих на даты — защита от кривого plain-text. */
  function dateNameRatio(rows, nameIdx, start) {
    const sample = rows
      .slice(start, start + 60)
      .map((r) => (r[nameIdx] || "").trim())
      .filter(Boolean);
    if (!sample.length) return 0;
    return sample.filter(CM.lk.isDateName).length / sample.length;
  }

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
    dateNameRatio,
    usable,
  };
})();
