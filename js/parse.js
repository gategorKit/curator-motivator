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
    rows = (rows || []).map(r => Array.isArray(r) ? r.map(v => String(v == null ? '' : v).trim()) : []);
    const width = Math.max(0, ...rows.map(r => r.length));
    const target = block != null && slotKey
      ? CM.blocks.slotsFor(block).find(x => x.key === slotKey)?.num
      : null;

    // Старый сайт умел читать многострочную шапку. Здесь восстанавливаем её:
    // объединяем заголовки по вертикали до первой строки с VK ID/ссылкой/числовым ID.
    const rawHeaderRow = rows.findIndex(r => r.some(c => NAME_RE.test(c)) && r.some(c => SCORE_RE.test(c)));
    const headerVkIdx = rawHeaderRow >= 0 ? rows[rawHeaderRow].findIndex(c => VK_RE.test(c)) : -1;
    let firstDataRow = -1;
    for (let i = Math.max(1, rawHeaderRow + 1); i < rows.length; i++) {
      const r = rows[i];
      const hasEmbeddedVk = r.some(c => /(?:VK\s*ID\s*:?\s*\d{3,}|vk\.com\/(?:id)?[\w.]+)/i.test(c));
      const hasSeparateVk = headerVkIdx >= 0 && !!CM.parse.parseVk(r[headerVkIdx] || '').id;
      const hasNumericVkCell = r.some(c => /^\d{5,12}$/.test(String(c || '').trim())) && r.some(c => /[а-яё]/i.test(String(c || '')));
      if (hasEmbeddedVk || hasSeparateVk || hasNumericVkCell) { firstDataRow = i; break; }
    }

    // Таблицы без VK ID тоже поддерживаем: ищем первую строку, где в колонке
    // имени есть текст, а в одной из колонок результата — число/балл.
    if (firstDataRow < 0) {
      const candidateNameIdx = rawHeaderRow >= 0
        ? Math.max(0, rows[rawHeaderRow].findIndex(c => NAME_RE.test(c))) : 0;
      const candidateScoreIdxs = rawHeaderRow >= 0
        ? rows[rawHeaderRow].reduce((a, c, i) => { if (SCORE_RE.test(c) && i !== candidateNameIdx && !VK_RE.test(c)) a.push(i); return a; }, [])
        : Array.from({ length: width }, (_, i) => i).filter(i => i !== candidateNameIdx);
      for (let i = Math.max(1, rawHeaderRow + 1); i < rows.length; i++) {
        const nameCell = String(rows[i][candidateNameIdx] || '').trim();
        const hasName = /[а-яёa-z]{2,}/i.test(nameCell);
        const hasScore = candidateScoreIdxs.some(c => CM.scale.parseCell(rows[i][c]) !== null);
        if (hasName && hasScore) { firstDataRow = i; break; }
      }
    }

    let headerRow = rawHeaderRow;
    let headers = [];
    if (firstDataRow > 0) {
      headerRow = firstDataRow - 1;
      headers = Array.from({ length: width }, (_, c) => rows.slice(0, firstDataRow)
        .map(r => r[c] || '').filter(Boolean).join(' · '));
    } else if (rawHeaderRow >= 0) {
      headers = Array.from({ length: width }, (_, c) => rows[rawHeaderRow][c] || '');
      firstDataRow = rawHeaderRow + 1;
    } else {
      firstDataRow = 0;
    }

    let nameIdx = headers.findIndex(c => NAME_RE.test(c));
    let vkIdx = headers.findIndex(c => VK_RE.test(c));
    const scoreIndexes = headers.reduce((out, c, i) => {
      if (SCORE_RE.test(String(c)) && !NAME_RE.test(String(c)) && !VK_RE.test(String(c))) out.push(i);
      return out;
    }, []);

    if (nameIdx < 0) nameIdx = 0;
    let scoreIdx = Math.min(1, Math.max(0, width - 1));
    if (scoreIndexes.length) {
      const matching = target == null ? -1 : scoreIndexes.find(i => blockNumber(headers[i]) === target);
      const roleRe = slotKey === 'entry' ? /входн|начал/i
        : slotKey === 'prev' ? /прошл|предыдущ/i
        : slotKey === 'cur' ? /текущ|последн|актуал/i : null;
      const roleMatch = matching < 0 && roleRe ? scoreIndexes.find(i => roleRe.test(headers[i])) : -1;
      const probeIndexes = scoreIndexes.filter(i => /пробник/i.test(String(headers[i] || '')));
      const si = matching >= 0 ? matching : roleMatch >= 0 ? roleMatch
        : probeIndexes.length ? probeIndexes[probeIndexes.length - 1]
        : slotKey === 'cur' ? scoreIndexes[scoreIndexes.length - 1]
        : slotKey === 'prev' && scoreIndexes.length > 1 ? scoreIndexes[scoreIndexes.length - 2]
        : scoreIndexes[0];
      if (si >= 0) scoreIdx = si;
    } else {
      // Без распознаваемой шапки: ищем наиболее вероятные колонки имени и результата.
      let bestName = -1, bestNameScore = -1, bestScore = -1, bestScoreCount = -1;
      for (let c = 0; c < width; c++) {
        let words = 0, nums = 0;
        rows.slice(firstDataRow).forEach(r => {
          const v = String(r[c] || '').trim();
          if (/[а-яё]{2,}/i.test(v) && !/\d/.test(v) && !CM.parse.parseVk(v).id) words++;
          if (CM.scale.parseCell(v)) nums++;
        });
        if (words > bestNameScore) { bestNameScore = words; bestName = c; }
        if (nums > bestScoreCount && c !== bestName) { bestScoreCount = nums; bestScore = c; }
      }
      if (bestName >= 0) nameIdx = bestName;
      if (bestScore >= 0) scoreIdx = bestScore;
    }

    // Если VK ID не вынесен в отдельную колонку, он может находиться прямо в ячейке имени.
    if (vkIdx < 0) {
      const candidate = headers.findIndex((h, i) => i !== nameIdx && /vk|ссылк|профил/i.test(h));
      if (candidate >= 0) vkIdx = candidate;
    }

    let secondaryHint = false;
    if (scoreIndexes.length) {
      const selectedHeader = String(headers[scoreIdx] || '');
      // Режим определяем по выбранному столбцу, а не по всей таблице:
      // Б1 может быть первичным, а Б3/Б4 — уже тестовыми баллами.
      const selectedIsPrimary = /первич/i.test(selectedHeader);
      const selectedLooksLikeTest = /(?:блок|(?:^|\s)б\s*\d|входн|прошл|предыдущ|текущ|пробник|тест|вторич|результ)/i.test(selectedHeader);
      const selectedValues = rows.slice(firstDataRow).map(r => CM.scale.parseCell(r[scoreIdx])).filter(x => x !== null).map(x => x.v);
      secondaryHint = !selectedIsPrimary && (selectedLooksLikeTest || selectedValues.some(v => v > CM.scale.MAX_PRIM));
    }
    return { headerRow, nameIdx, scoreIdx, vkIdx, width, scoreIndexes, headers, firstDataRow, secondaryHint };
  }

  function extract(slot) {
    if (slot.lk) {
      if (slot.lk.source === 'raw' && slot.lk.mismatch > 0) {
        slot.list = []; slot.secondary = false; return;
      }
      if (slot.lessonIdx == null || slot.lessonIdx < 0) { slot.list = []; slot.secondary = false; return; }
      const max = slot.maxPrim || 32;
      const lesson = slot.lk.lessons[slot.lessonIdx];
      slot.list = slot.lk.students.map(s => {
        const cell = s.cells[slot.lessonIdx] || { pct: null, deadline: null };
        const raw = cell.pct == null ? null : Math.round(cell.pct * max / 100);
        return { name: CM.lk.cleanName(s.name) || ('id' + s.vk), vk: s.vk,
          raw, pct: cell.pct, status: cell.status || '', hint: 'prim', cells: s.cells,
          lessonTitle: lesson ? lesson.title : '' };
      });
      slot.secondary = false;
      return;
    }
    if (!slot.rows) { slot.list = []; slot.secondary = false; return; }
    const start = slot.hasHeader ? slot.headerRow + 1 : (slot.firstDataRow || 0);
    const list = [];
    for (let i = start; i < slot.rows.length; i++) {
      const r = slot.rows[i] || [];
      const rawName = String(r[slot.nameIdx] || '').trim();
      const name = CM.lk.cleanName(rawName)
        .replace(/\bVK\s*ID\s*:?\s*\d{3,}\b/ig, '')
        .replace(/https?:\/\/(?:www\.)?vk\.(?:com|ru)\/[\w.]+/ig, '')
        .replace(/\s+/g, ' ').trim();
      if (!name || CM.lk.isDateName(name) || /^-?\/?-?$/.test(name)) continue;
      if (NAME_RE.test(name) && !slot.hasHeader && i === 0) continue;
      const parsed = CM.scale.parseCell(r[slot.scoreIdx]);
      let vk = slot.vkIdx >= 0 ? CM.parse.parseVk(r[slot.vkIdx] || '').id : null;
      if (!vk) {
        for (const cell of r) {
          const raw = String(cell || '');
          const embedded = raw.match(/VK\s*ID\s*:?\s*(\d{3,})/i);
          const parsedVk = CM.parse.parseVk(raw).id;
          if (embedded) { vk = embedded[1]; break; }
          if (parsedVk) { vk = parsedVk; break; }
        }
      }
      list.push({ name: name || (vk ? 'Ученик' : ''), vk: vk || null,
        raw: parsed ? parsed.v : null, pct: null, hint: parsed ? parsed.hint : null,
        cells: null, lessonTitle: '' });
    }
    slot.list = list;
    slot.secondary = slot.mode === 'test' ? true : slot.mode === 'prim' ? false : !!slot.secondaryHint || CM.scale.detectSecondary(list);
  }

  function usableName(name) {
    if (CM.tpl && typeof CM.tpl.usableTableName === 'function') return CM.tpl.usableTableName(name);
    const v = String(name || '').trim();
    return !!v && !/^(?:ученик(?:\s*№?\s*\d+)?|студент|пользователь|id\d+|[-—–]+|не указан|unknown|noname)$/i.test(v);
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
            name: (prev && (prev.nameManual || usableName(prev.name))) ? prev.name : item.name,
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
        if (!s.nameManual && !usableName(s.name) && usableName(item.name)) s.name = item.name;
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

  CM.parse = { VERSION: 2, splitTable, fromFile, detectColumns, extract, merge, recalc, categorize, normKey, parseVk, dateNameRatio, usable };
})();