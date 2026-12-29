/* Разбор таблиц, склейка по VK ID, пересчёт.
   Фикс: «потеряшка» только если текущий слот реально загружен. */
(function () {
  const CM = (window.CM = window.CM || {});
  let xlsxPromise = null;

  function loadXLSX() {
    if (window.XLSX) return Promise.resolve();
    if (xlsxPromise) return xlsxPromise;
    xlsxPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
      s.onload = () => resolve();
      s.onerror = () => { xlsxPromise = null; reject(new Error('Библиотека Excel не загрузилась. Вставь через Ctrl+V.')); };
      document.head.appendChild(s);
    });
    return xlsxPromise;
  }

  function splitTable(text) {
    const lines = String(text).replace(/\r\n?/g, '\n').split('\n').filter(l => l.trim() !== '');
    if (!lines.length) return [];
    const first = lines[0];
    const delim = first.includes('\t') ? '\t' : (first.split(';').length > first.split(',').length ? ';' : ',');
    return lines.map(line => {
      if (delim === '\t') return line.split('\t').map(c => c.trim());
      const cells = []; let cur = '', q = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') { if (q && line[i + 1] === '"') { cur += '"'; i++; } else q = !q; }
        else if (ch === delim && !q) { cells.push(cur.trim()); cur = ''; }
        else cur += ch;
      }
      cells.push(cur.trim());
      return cells;
    });
  }

  async function fromFile(file) {
    const name = file.name.toLowerCase();
    if (name.endsWith('.csv')) return splitTable(await file.text());
    await loadXLSX();
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: 'array' });
    const ws = wb.Sheets[wb.SheetNames[0]];
    return XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' }).map(r => r.map(c => String(c).trim()));
  }

  const NAME_RE = /фио|имя|ученик|фамил|student|name/i;
  const SCORE_RE = /балл|результ|пробник|тест|перв|score|итог|входн|прошл|текущ|(?:^|\s)блок\s*\d|(?:^|\s)б\s*\d/i;
  const VK_RE = /vk\s*id|вк\s*id|ссылка\s*вк|профиль\s*вк/i;

  function blockNumber(value) {
    const m = String(value || '').match(/(?:^|\s)(?:блок|б)\s*(\d+)\b/i);
    return m ? Number(m[1]) : null;
  }

  function detectColumns(rows, slotKey, block) {
    let headerRow = -1;
    for (let i = 0; i < Math.min(5, rows.length); i++) {
      const r = rows[i];
      if (r.some(c => NAME_RE.test(c)) && r.some(c => SCORE_RE.test(c))) { headerRow = i; break; }
    }
    const width = Math.max(...rows.map(r => r.length));
    let nameIdx = 0, scoreIdx = Math.min(1, width - 1), vkIdx = -1;
    let scoreIndexes = [];
    if (headerRow >= 0) {
      const h = rows[headerRow];
      const ni = h.findIndex(c => NAME_RE.test(c));
      vkIdx = h.findIndex(c => VK_RE.test(c));
      scoreIndexes = h.reduce((out, c, i) => {
        if (SCORE_RE.test(String(c)) && !NAME_RE.test(String(c)) && !VK_RE.test(String(c))) out.push(i);
        return out;
      }, []);
      // Если в одной таблице лежат Б1/Б3/Б4, выбираем колонку именно
      // того блока, который сейчас импортируется в соответствующий слот.
      const target = block != null && slotKey
        ? CM.blocks.slotsFor(block).find(x => x.key === slotKey)?.num
        : null;
      const matching = target == null ? -1 : scoreIndexes.find(i => blockNumber(h[i]) === target);
      const probeIndexes = scoreIndexes.filter(i => /пробник/i.test(String(h[i] || '')));
      const si = matching >= 0 ? matching : probeIndexes.length ? probeIndexes[probeIndexes.length - 1] : scoreIndexes[0];
      if (ni >= 0) nameIdx = ni;
      if (si >= 0) scoreIdx = si;
    } else {
      let bn = -1, bns = 0, bs = -1, bss = 0;
      for (let c = 0; c < width; c++) {
        let words = 0, nums = 0;
        rows.slice(0, 40).forEach(r => {
          const v = (r[c] || '').trim();
          if (/[а-яё]{2,}/i.test(v) && !/\d/.test(v)) words++;
          if (CM.scale.parseCell(v)) nums++;
        });
        if (words > bns) { bns = words; bn = c; }
        if (nums > bss) { bss = nums; bs = c; }
      }
      if (bn >= 0) nameIdx = bn;
      if (bs >= 0 && bs !== nameIdx) scoreIdx = bs;
    }
    // В комбинированной таблице режим баллов определяем по всем колонкам
    // блоков, а не только по выбранному столбцу: входной может быть <=32,
    // хотя остальные результаты в этой же таблице явно тестовые.
    let secondaryHint = false;
    if (headerRow >= 0 && scoreIndexes.length) {
      const hasTestLabel = scoreIndexes.some(i => /тест/i.test(String(rows[headerRow][i] || '')));
      const hasPrimaryLabel = scoreIndexes.some(i => /первич/i.test(String(rows[headerRow][i] || '')));
      const values = rows.slice(headerRow + 1).flatMap(r => scoreIndexes.map(i => CM.scale.parseCell(r[i])).filter(Boolean).map(x => x.v));
      secondaryHint = hasPrimaryLabel ? false : hasTestLabel || values.some(v => v > CM.scale.MAX_PRIM) || scoreIndexes.some(i => blockNumber(rows[headerRow][i]) != null);
    }
    return { headerRow, nameIdx, scoreIdx, vkIdx, width, scoreIndexes, secondaryHint };
  }

  function extract(slot) {
    if (slot.lk) {
      if (slot.lk.source === 'raw' && slot.lk.mismatch > 0) {
        slot.list = [];
        slot.secondary = false;
        return;
      }
      if (slot.lessonIdx == null || slot.lessonIdx < 0) { slot.list = []; slot.secondary = false; return; }
      const max = slot.maxPrim || 32;
      const lesson = slot.lk.lessons[slot.lessonIdx];
      slot.list = slot.lk.students.map(s => {
        const cell = s.cells[slot.lessonIdx] || { pct: null, deadline: null };
        const raw = cell.pct == null ? null : Math.round(cell.pct * max / 100);
        return {
          name: CM.lk.cleanName(s.name) || ('id' + s.vk), vk: s.vk,
          raw, pct: cell.pct, status: cell.status || '', hint: 'prim',
          cells: s.cells, lessonTitle: lesson ? lesson.title : ''
        };
      });
      slot.secondary = false;
      return;
    }
    if (!slot.rows) { slot.list = []; slot.secondary = false; return; }
    const start = slot.hasHeader ? slot.headerRow + 1 : 0;
    const list = [];
    for (let i = start; i < slot.rows.length; i++) {
      const r = slot.rows[i];
      const name = CM.lk.cleanName((r[slot.nameIdx] || '').trim());
      if (!name || CM.lk.isDateName(name) || /^-?\/?-?$/.test(name)) continue;
      if (NAME_RE.test(name) && !slot.hasHeader && i === 0) continue;
      const parsed = CM.scale.parseCell(r[slot.scoreIdx]);
      const vk = slot.vkIdx >= 0 ? CM.parse.parseVk(r[slot.vkIdx] || '').id : null;
      list.push({ name, vk: vk || null, raw: parsed ? parsed.v : null, pct: null, hint: parsed ? parsed.hint : null, cells: null, lessonTitle: '' });
    }
    slot.list = list;
    slot.secondary = slot.mode === 'test' ? true : slot.mode === 'prim' ? false : !!slot.secondaryHint || CM.scale.detectSecondary(list);
  }

  function normKey(name) {
    return String(name).toLowerCase().replace(/ё/g, 'е').replace(/[^а-яa-z0-9\s]/gi, '').replace(/\s+/g, ' ').trim();
  }
  function keyOf(item) { return item.vk ? 'vk' + item.vk : 'n:' + normKey(item.name); }
  function usable(slots, key) { const s = slots[key]; return !!(s && s.list && s.list.length); }

  function merge(slots, block, existing) {
    const old = new Map();
    (existing || []).forEach(s => old.set(s.vkId ? 'vk' + s.vkId : 'n:' + normKey(s.name), s));
    const map = new Map();
    ['entry', 'prev', 'cur'].forEach(key => {
      if (!usable(slots, key)) return;
      slots[key].list.forEach(item => {
        const k = keyOf(item);
        if (k === 'n:') return;
        if (!map.has(k)) {
          const prev = old.get(k);
          map.set(k, {
            id: prev ? prev.id : CM.store.nextId(),
            name: (prev && !/^(?:ученик|id\d+)$/i.test(String(prev.name || '').trim())) ? prev.name : item.name,
            vk: item.vk ? 'id' + item.vk : (prev ? prev.vk : ''),
            vkId: item.vk ? +item.vk : (prev ? prev.vkId : null),
            sex: prev ? prev.sex : CM.tpl.detectSex(item.name),
            vkFirstName: prev ? (prev.vkFirstName || '') : '',
            nameManual: prev ? !!prev.nameManual : false,
            debts: prev ? prev.debts : 0,
            isNew: prev ? prev.isNew : false,
            catOverride: prev ? prev.catOverride : 'auto',
            include: prev ? prev.include : true,
            raw: { entry: null, prev: null, cur: null },
            present: { entry: false, prev: false, cur: false },
            hint: { entry: null, prev: null, cur: null },
            pct: { entry: null, prev: null, cur: null },
            status: { entry: '', prev: '', cur: '' },
            cellsCur: null, lessonTitle: ''
          });
        }
        const s = map.get(k);
        if (/^(?:ученик(?:\s*№?\s*\d+)?|id\d+)$/i.test(String(s.name || '').trim()) && !/^(?:ученик(?:\s*№?\s*\d+)?|id\d+)$/i.test(String(item.name || '').trim())) s.name = item.name;
        s.raw[key] = item.raw;
        s.present[key] = true;
        s.hint[key] = item.hint;
        s.pct[key] = item.pct;
        if (s.status) s.status[key] = item.status || '';
        if (item.vk) { s.vk = 'id' + item.vk; s.vkId = +item.vk; }
        if (key === 'cur') { s.cellsCur = item.cells; s.lessonTitle = item.lessonTitle; }
      });
    });
    const students = [...map.values()];
    const hasEntry = usable(slots, 'entry'), hasPrev = usable(slots, 'prev');
    const curLoaded = usable(slots, 'cur');   // ← главный фикс баннера
    students.forEach(s => {
      s.lost = curLoaded && !s.present.cur && (s.present.entry || s.present.prev);
      if (s.lost) s.include = false;
      if (curLoaded && block > 1 && hasEntry && s.present.cur && !s.present.entry && (!hasPrev || !s.present.prev)) {
        const k = s.vkId ? 'vk' + s.vkId : 'n:' + normKey(s.name);
        if (!old.has(k)) s.isNew = true;
      }
    });
    return students;
  }

  function recalc() {
    const S = CM.state;
    S.students.forEach(s => {
      ['entry', 'prev', 'cur'].forEach(key => {
        const slot = S.slots[key];
        const sec = slot ? slot.secondary : false;
        const c = CM.scale.convert(s.raw[key], s.hint[key], sec);
        s[key + 'Prim'] = c.prim;
        s[key + 'Test'] = c.test;
        s[key + 'Exact'] = c.exact;
      });
      const base = s.prevTest != null ? s.prevTest : s.entryTest;
      s.delta = (s.curTest != null && base != null) ? s.curTest - base : null;
      s.cat = categorize(s);
    });
  }

  function categorize(s) {
    if (s.catOverride && s.catOverride !== 'auto') return s.catOverride;
    const S = CM.state;
    if (s.lost) return 'lost';
    if (s.curTest == null) return 'first';   // нет текущего балла, но слот не загружен — не потеряшка
    if (s.isNew) return 'new';
    if (s.curTest >= S.strong) return 'strong';
    if (s.curTest < S.weak || (s.debts || 0) >= 3) return 'weak';
    if (s.delta == null) return 'first';
    if (s.delta > 0) return 'up';
    if (s.delta < 0) return 'down';
    return 'flat';
  }

  function dateNameRatio(rows, nameIdx, start) {
    const sample = rows.slice(start, start + 60).map(r => (r[nameIdx] || '').trim()).filter(Boolean);
    if (!sample.length) return 0;
    return sample.filter(CM.lk.isDateName).length / sample.length;
  }

  function parseVk(raw) {
    const s = String(raw || '').trim();
    if (!s) return { id: null, screen: null };
    const num = s.match(/(?:^|\/|id|club)(\d{3,})(?:\D|$)/i) || s.match(/^(\d{3,})$/);
    if (num) return { id: parseInt(num[1], 10), screen: null };
    const m = s.match(/vk\.com\/([a-zA-Z0-9_.]+)/) || s.match(/^@?([a-zA-Z][a-zA-Z0-9_.]{2,})$/);
    if (m && !/^(id|club|public)\d+$/i.test(m[1])) return { id: null, screen: m[1] };
    return { id: null, screen: null };
  }

  CM.parse = { splitTable, fromFile, detectColumns, extract, merge, recalc, categorize, normKey, parseVk, dateNameRatio, usable };
})();