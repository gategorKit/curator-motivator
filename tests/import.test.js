const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const root = path.resolve(__dirname, '..');

function loadLK(extra = {}) {
  const context = { window: {}, console, Date, Map, Number, String, ...extra };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, 'js/lk.js'), 'utf8'), context);
  return { context, lk: context.window.CM.lk };
}

test('TSV: recognizes numbered probe and selects it by default', () => {
  const { lk } = loadLK();
  const headers = ['Имя', 'VK ID', 'Телефон', 'Результ.', 'Сдав.'];
  for (let i = 1; i <= 18; i++) headers.push(`Урок №${i} · Урок ${50 + i} · ДЗ`);
  headers.push('Пробник 4 · Итоговый пробник');
  const row = ['Тестовый ученик', '854509572', '7 939 301 24 35', '83%', '75%'];
  for (let i = 1; i <= 18; i++) row.push(`сдано ${i}% 11.12.2026 / 23:59`);
  row.push('на проверке 72% 14.12.2026 / 23:59');

  const result = lk.detect('', null, [headers, row]);
  assert.equal(result.source, 'tsv');
  assert.equal(result.lessons.length, 19);
  assert.equal(result.lessons.at(-1).type, 'probe');
  assert.equal(result.lessons.at(-1).title.startsWith('Пробник 4'), true);
  assert.equal(lk.defaultLesson(result, 'cur'), 18);
  assert.equal(result.students[0].cells[18].pct, 72);
});

test('raw text with column mismatch is not auto-selected as a probe', () => {
  const { lk } = loadLK();
  assert.equal(lk.defaultLesson({ source: 'raw', mismatch: 2, lessons: [{ title: 'Пробник 4', idx: 0 }] }, 'cur'), -1);
});

test('TSV: reads percent even when homework is on review', () => {
  const { lk } = loadLK();
  const result = lk.detect('', null, [
    ['Имя', 'VK ID', 'Телефон', 'Результ.', 'Сдав.', 'Пробник 4'],
    ['Тестовый ученик', '123456', '', '80%', '90%', 'на проверке 0% 14.12.2026 / 23:59'],
  ]);
  assert.equal(result.students[0].cells[0].pct, 0);
  assert.equal(result.students[0].cells[0].status, 'на проверке');
});

test('generic table: chooses probe column over aggregate result', () => {
  const context = { window: { CM: { scale: { parseCell: v => /^\\d+$/.test(String(v)) ? { v: Number(v) } : null } } }, console };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, 'js/parse.js'), 'utf8'), context);
  const detected = context.window.CM.parse.detectColumns([
    ['Ученик', 'Результ.', 'Сдав.', 'Пробник 4'],
    ['Тестовый ученик', '83%', '75%', '72%'],
  ]);
  assert.equal(detected.nameIdx, 0);
  assert.equal(detected.scoreIdx, 3);
});

test('export command preserves probe label and performance_rate for on_review', async () => {
  const apiFetch = async (url) => {
    let data;
    if (url.includes('/students?')) {
      data = { total: 1, course: { id: 5 }, students: [{ id: 10, name: 'Test Student', vk_id: 123456, phone: '+79991234567' }], limit: 20 };
    } else if (url.endsWith('/modules')) {
      data = { modules: [{ id: 7, order_id: 4, is_current: true, homeworks_count: 1 }] };
    } else {
      data = {
        students: [{ user_id: 10 }],
        columns: [{ order_id: 2, lesson_id: 12, title: 'Пробник 4', subcolumns: [{
          homework_id: 112, name: 'Итог', students_homeworks: [{ user_id: 10, status: 'on_review', performance_rate: 72, deadline: '2026-12-14T23:59:00' }]
        }]}],
      };
    }
    return { ok: true, json: async () => ({ data }) };
  };
  const context = {
    window: {}, console, Date, Map, Number, String, Infinity,
    localStorage: { getItem: key => key === 'token' ? 'test-token' : null },
    location: { pathname: '/stream/123/students' },
    navigator: { clipboard: { writeText: async () => {} } },
    document: { querySelectorAll: () => [], createElement: () => ({ style: {}, click() {}, remove() {} }), body: { appendChild() {} } },
    fetch: apiFetch, setTimeout() {},
    URL: { createObjectURL: () => 'blob:test', revokeObjectURL() {} },
    Blob: function Blob() {},
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, 'js/lk.js'), 'utf8'), context);
  await vm.runInContext(context.window.CM.lk.COMMAND, context);
  assert.match(context.window.__tsv, /Пробник 4/);
  assert.match(context.window.__tsv, /на проверке 72%/);
});


test('regression: duplicate lesson numbers do not break probe column mapping', () => {
  const { lk } = loadLK();
  const headers = [
    'Имя', 'VK ID', 'Телефон', 'Результ.', 'Сдав.',
    'Урок №8 · ДЗ · Не указан',
    'Урок №8 · ДЗ · Бронза',
    'Урок №15 · ДЗ · Серебро',
    'Пробник 4 · Итоговый пробник',
  ];
  const rows = [headers, [
    'Тестовый ученик', '123456', '', '80%', '90%',
    'сдано 10% 11.12.2026 / 23:59',
    'сдано 20% 12.12.2026 / 23:59',
    'сдано 30% 13.12.2026 / 23:59',
    'сдано 72% 14.12.2026 / 23:59',
  ]];
  const parsed = lk.detect('', null, rows);
  const probeIndex = lk.defaultLesson(parsed, 'cur');
  assert.equal(parsed.lessons.length, 4);
  assert.equal(probeIndex, 3);
  assert.equal(parsed.lessons[probeIndex].type, 'probe');
  assert.equal(parsed.students[0].cells[probeIndex].pct, 72);
});

test('regression: lesson dropdown uses column index, not lesson number', () => {
  const ui = fs.readFileSync(path.join(root, 'js/ui.js'), 'utf8');
  assert.match(ui, /l\.idx/);
  assert.doesNotMatch(ui, /'<option value="'\s*\+\s*l\.n/);
});

test('mobile export shows a user-activated copy panel instead of relying on console', async () => {
  const nodes = [];
  class Node {
    constructor(tag) { this.tagName = tag; this.style = {}; this.children = []; this.listeners = {}; this.value = ''; }
    append(...items) { this.children.push(...items); }
    appendChild(item) { this.children.push(item); return item; }
    addEventListener(type, fn) { this.listeners[type] = fn; }
    setAttribute() {}
    remove() { this.removed = true; }
    focus() {}
    select() {}
    click() {}
  }
  let copied = null;
  const document = {
    body: new Node('body'),
    getElementById: () => null,
    createElement: tag => { const n = new Node(tag); nodes.push(n); return n; },
    querySelectorAll: () => [],
  };
  const context = {
    window: { matchMedia: () => ({ matches: true }) }, console, Date, Map, Number, String, Infinity,
    navigator: { userAgent: 'iPhone', clipboard: { writeText: async value => { copied = value; } } },
    localStorage: { getItem: key => key === 'token' ? 'test-token' : null },
    location: { pathname: '/stream/123/students' }, document,
    fetch: async url => {
      let data;
      if (url.includes('/students?')) data = { total: 1, course: { id: 5 }, students: [{ id: 10, name: 'Test Student', vk_id: 123456 }], limit: 20 };
      else if (url.endsWith('/modules')) data = { modules: [{ id: 7, order_id: 4, is_current: true, homeworks_count: 1 }] };
      else data = { students: [{ user_id: 10 }], columns: [{ order_id: 2, lesson_id: 12, title: 'Пробник 4', subcolumns: [{ homework_id: 112, name: 'Итог', students_homeworks: [{ user_id: 10, status: 'passed', performance_rate: 72 }] }] }] };
      return { ok: true, json: async () => ({ data }) };
    },
    setTimeout() {}, URL: { createObjectURL: () => 'blob:test', revokeObjectURL() {} }, Blob: function Blob() {},
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, 'js/lk.js'), 'utf8'), context);
  await vm.runInContext(context.window.CM.lk.COMMAND, context);
  const panel = document.body.children.find(n => n.id === '__cm_export_panel');
  assert.ok(panel, 'mobile panel should be mounted');
  const card = panel.children[0];
  const actions = card.children[3];
  const copyButton = actions.children[0];
  const fileLink = actions.children[1];
  assert.equal(fileLink.tagName, 'a');
  assert.equal(fileLink.target, '_blank');
  assert.match(fileLink.href, /^blob:/);
  await copyButton.listeners.click();
  assert.match(copied, /Пробник 4/);
});


test('combined block table maps B1/B3/B4 by target slot and detects VK IDs', () => {
  const context = {
    window: { CM: {
      scale: { MAX_PRIM: 32, parseCell: v => {
        const m = String(v ?? '').match(/\d+/);
        return m ? { v: Number(m[0]) } : null;
      } },
      blocks: { slotsFor: () => [
        { key: 'entry', num: 1 }, { key: 'prev', num: 3 }, { key: 'cur', num: 4 },
      ] },
    } }, console,
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, 'js/parse.js'), 'utf8'), context);
  const rows = [
    ['Ученик', 'VK ID / ссылка', 'Б1 · Входной', 'Б3 · Прошлый', 'Б4 · Текущий'],
    ['Алё К', 'https://vk.com/id701462252', '6', '52', '70'],
  ];
  const parse = context.window.CM.parse;
  const entry = parse.detectColumns(rows, 'entry', 4);
  const prev = parse.detectColumns(rows, 'prev', 4);
  const cur = parse.detectColumns(rows, 'cur', 4);
  assert.equal(entry.scoreIdx, 2);
  assert.equal(prev.scoreIdx, 3);
  assert.equal(cur.scoreIdx, 4);
  assert.equal(cur.vkIdx, 1);
  assert.equal(cur.secondaryHint, true);
});

test('first-name fallback keeps first token for names absent from dictionary', () => {
  const context = { window: { CM: {
    state: { block: 4, gender: 'f' },
    blocks: { meta: () => ({ topic: 'тест', month: 'Декабрь' }), slotsFor: () => [] },
  } } };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, 'js/templates.js'), 'utf8'), context);
  const tpl = context.window.CM.tpl;
  assert.equal(tpl.firstName('Федя Дост'), 'Федя');
  assert.equal(tpl.firstName('Дост Федя'), 'Федя');
  const ctx = tpl.ctxFor({ name: 'Ученик', vkFirstName: 'Федя', sex: 'm', delta: null, pct: {}, curTest: 70, curPrim: 12, prevTest: null, entryTest: null, debts: 0 }, { dim: false });
  assert.equal(ctx.vars['имя'], 'Федя');
});

test('mobile layout puts VK connection before the work content and sending console before message cards', () => {
  const css = fs.readFileSync(path.join(root, 'css/mobile.css'), 'utf8');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.match(css, /\.rail\s*\{\s*order:\s*0/s);
  assert.match(css, /\.content\s*\{\s*order:\s*1/s);
  const section = html.slice(html.indexOf('id="cardsSection"'));
  assert.ok(section.indexOf('id="consoleMotivate"') < section.indexOf('id="cardsGrid"'));
});


test('raw journal copy keeps cells after standalone homework statuses', () => {
  const { lk } = loadLK();
  const raw = [
    'Урок №1', 'Урок №2', 'Пробник 4',
    'Алё К', 'VK ID: 701462252', '+7 900 000 00 00', '83%', '75%',
    'сдано', '100%', '11.12.2026 / 23:59',
    'не сдано', '12.12.2026 / 23:59',
    'на проверке', '72%', '14.12.2026 / 23:59',
  ].join('\n');
  const result = lk.detect(raw, null, []);
  assert.ok(result);
  assert.equal(result.students.length, 1);
  assert.equal(result.students[0].cells.length, 3);
  assert.equal(result.students[0].cells[0].pct, 100);
  assert.equal(result.students[0].cells[1].pct, null);
  assert.equal(result.students[0].cells[2].pct, 72);
  assert.equal(result.mismatch, 0);
});

test('VK-linked block columns merge the same student even if names differ', () => {
  const context = { window: { CM: {
    scale: {
      MAX_PRIM: 32,
      parseCell: v => { const m = String(v ?? '').match(/\d+/); return m ? { v: Number(m[0]), hint: null } : null; },
      detectSecondary: list => list.some(x => x.raw > 32),
    },
    blocks: { slotsFor: () => [{ key: 'entry', num: 1 }, { key: 'prev', num: 3 }, { key: 'cur', num: 4 }] },
    lk: { cleanName: x => String(x || '').trim(), isDateName: () => false },
    tpl: { detectSex: () => 'm' },
    store: { nextId: () => 's1' },
  } }, console };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, 'js/parse.js'), 'utf8'), context);
  const parse = context.window.CM.parse;
  const rows = [
    ['Ученик', 'VK ID / ссылка', 'Б1 · Входной', 'Б3 · Прошлый', 'Б4 · Текущий'],
    ['Ученик', '701462252', '6', '52', '70'],
    ['Ученик', '123456789', '10', '33', '45'],
  ];
  const slots = {};
  for (const key of ['entry', 'prev', 'cur']) {
    const det = parse.detectColumns(rows, key, 4);
    slots[key] = {
      rows, hasHeader: true, headerRow: 0, nameIdx: det.nameIdx, scoreIdx: det.scoreIdx,
      vkIdx: det.vkIdx, secondaryHint: det.secondaryHint, mode: 'auto',
    };
    parse.extract(slots[key]);
  }
  const students = parse.merge(slots, 4, []);
  assert.equal(students.length, 2);
  const first = students.find(s => s.vkId === 701462252);
  assert.ok(first);
  assert.equal(first.raw.entry, 6);
  assert.equal(first.raw.prev, 52);
  assert.equal(first.raw.cur, 70);
  assert.equal(slots.entry.secondary, true);
});


test('small values in block-labelled columns stay test scores in auto mode', () => {
  const context = { window: { CM: { state: { scale: [] } } } };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, 'js/scale.js'), 'utf8'), context);
  context.window.CM.state.scale = context.window.CM.scale.default();
  const converted = context.window.CM.scale.convert(6, null, true);
  assert.equal(converted.test, 6);
});


test('student present in current slot without a score is not marked as lost', () => {
  const context = { window: { CM: {
    scale: { detectSecondary: () => true },
    blocks: { slotsFor: () => [{ key: 'entry' }, { key: 'prev' }, { key: 'cur' }] },
    tpl: { detectSex: () => 'm' },
    store: { nextId: (() => { let n = 0; return () => 's' + (++n); })() },
  } }, console };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, 'js/parse.js'), 'utf8'), context);
  const parse = context.window.CM.parse;
  const slots = {
    entry: { list: [{ name: 'Ученик А', vk: '111111', raw: 6 }] },
    prev: { list: [{ name: 'Ученик А', vk: '111111', raw: 52 }, { name: 'Ученик Б', vk: '222222', raw: 40 }] },
    cur: { list: [{ name: 'Ученик А', vk: '111111', raw: null }] },
  };
  const students = parse.merge(slots, 4, []);
  const presentWithoutScore = students.find(s => s.vkId === 111111);
  const absentFromCurrent = students.find(s => s.vkId === 222222);
  assert.equal(presentWithoutScore.present.cur, true);
  assert.equal(presentWithoutScore.lost, false);
  assert.equal(absentFromCurrent.present.cur, false);
  assert.equal(absentFromCurrent.lost, true);
});

test('legacy saved tables are remapped once on load after VK-column support is added', () => {
  const saved = {
    slots: {
      entry: { rows: [['Ученик', 'VK ID', 'Б1 · Входной'], ['Ученик', '111111', '6']] },
    prev: { rows: null },
    cur: { rows: null },
  },
  students: [],
  generated: {},
  };
  const context = {
    window: { CM: {
      blocks: { defaultBlock: () => 4, slotsFor: () => [{ key: 'entry' }, { key: 'prev' }, { key: 'cur' }] },
      scale: { valid: () => false, default: () => [] },
      parse: {
        detectColumns: () => ({ headerRow: 0, nameIdx: 0, scoreIdx: 2, vkIdx: 1, secondaryHint: true }),
        extract: slot => { slot.list = [{ name: 'Ученик', vk: '111111', raw: 6 }]; },
      },
    } },
    localStorage: { getItem: key => key === 'cm.v5.data.4' ? JSON.stringify(saved) : null, setItem() {}, removeItem() {} },
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, 'js/store.js'), 'utf8'), context);
  context.window.CM.store.loadBlock(4);
  const migrated = context.window.CM.state.slots.entry;
  assert.equal(migrated.vkIdx, 1);
  assert.equal(migrated.scoreIdx, 2);
  assert.equal(migrated.secondaryHint, true);
  assert.equal(migrated.list.length, 1);
});

test('regression: Алё К block results 6/52/70 remain 6/52/70 test scores', () => {
  const context = { window: { CM: {} }, console, Date, Map, Number, String };
  vm.createContext(context);
  for (const file of ['js/blocks.js']) vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), context);
  context.window.CM.state = { scale: [], strong: 70, weak: 50, students: [] };
  vm.runInContext(fs.readFileSync(path.join(root, 'js/scale.js'), 'utf8'), context);
  context.window.CM.state.scale = context.window.CM.scale.default();
  vm.runInContext(fs.readFileSync(path.join(root, 'js/templates.js'), 'utf8'), context);
  context.window.CM.store = { nextId: () => 'student-1' };
  vm.runInContext(fs.readFileSync(path.join(root, 'js/lk.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(path.join(root, 'js/parse.js'), 'utf8'), context);
  const parse = context.window.CM.parse;
  const rows = [
    ['Ученик', 'VK ID / ссылка', 'Б1 · Входной', 'Б3 · Прошлый', 'Б4 · Текущий'],
    ['Алё К', '701462252', '6', '52', '70'],
  ];
  const slots = {};
  for (const key of ['entry', 'prev', 'cur']) {
    const det = parse.detectColumns(rows, key, 4);
    slots[key] = { rows, hasHeader: true, headerRow: 0, nameIdx: det.nameIdx, scoreIdx: det.scoreIdx, vkIdx: det.vkIdx, secondaryHint: det.secondaryHint, mode: 'auto' };
    parse.extract(slots[key]);
  }
  context.window.CM.state.slots = slots;
  context.window.CM.state.students = parse.merge(slots, 4, []);
  parse.recalc();
  const student = context.window.CM.state.students[0];
  assert.deepEqual([student.entryTest, student.prevTest, student.curTest], [6, 52, 70]);
});


test('multi-row headers are combined and VK ID embedded in the name cell is extracted', () => {
  const context = { window: { CM: {} }, console, Date, Map, Number, String };
  vm.createContext(context);
  for (const file of ['js/blocks.js', 'js/scale.js', 'js/templates.js', 'js/lk.js', 'js/parse.js']) {
    vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), context);
  }
  const CM = context.window.CM;
  CM.state = { scale: CM.scale.default(), block: 4, gender: 'f', strong: 70, weak: 50, students: [], slots: {} };
  CM.store = { nextId: (() => { let n = 0; return () => 's' + (++n); })() };
  const parse = CM.parse;
  const rows = [
    ['Ученик', 'Б1', 'Б3', 'Б4'],
    ['', 'Входной', 'Прошлый', 'Текущий'],
    ['Алё К VK ID: 701462252', '6', '52', '70'],
  ];
  for (const key of ['entry', 'prev', 'cur']) {
    const det = parse.detectColumns(rows, key, 4);
    if (key === 'cur') {
      assert.equal(det.headerRow, 1);
      assert.equal(det.scoreIdx, 3);
      assert.equal(det.secondaryHint, true);
    }
    const slot = { rows, hasHeader: true, headerRow: det.headerRow, nameIdx: det.nameIdx,
      scoreIdx: det.scoreIdx, vkIdx: det.vkIdx, secondaryHint: det.secondaryHint, mode: 'auto' };
    parse.extract(slot);
    CM.state.slots[key] = slot;
  }
  assert.equal(CM.state.slots.cur.list.length, 1);
  assert.equal(CM.state.slots.cur.list[0].name, 'Алё К');
  assert.equal(String(CM.state.slots.cur.list[0].vk), '701462252');
  CM.state.students = parse.merge(CM.state.slots, 4, []);
  parse.recalc();
  assert.deepEqual([CM.state.students[0].entryTest, CM.state.students[0].prevTest, CM.state.students[0].curTest], [6, 52, 70]);
});

test('generated greeting prefers a valid table name over a different VK profile name', () => {
  const context = { window: { CM: {
    state: { block: 4, gender: 'f', scale: [] },
    blocks: { meta: () => ({ topic: 'тест', month: 'Декабрь' }), slotsFor: () => [] },
  } } };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, 'js/templates.js'), 'utf8'), context);
  const tpl = context.window.CM.tpl;
  const base = { name: 'Федя Дост', vkFirstName: 'Иван', sex: 'm', delta: null,
    pct: {}, curTest: 70, curPrim: 12, prevTest: null, entryTest: null, debts: 0 };
  assert.equal(tpl.ctxFor(base, { dim: false }).vars['имя'], 'Федя');
  assert.equal(tpl.ctxFor({ ...base, name: 'Ученик' }, { dim: false }).vars['имя'], 'Иван');
});

test('auto score mode is determined by the selected column, not by another block column', () => {
  const context = { window: { CM: {} }, console, Date, Map, Number, String };
  vm.createContext(context);
  for (const file of ['js/blocks.js', 'js/scale.js', 'js/lk.js', 'js/parse.js']) {
    vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), context);
  }
  context.window.CM.state = { scale: context.window.CM.scale.default() };
  const parse = context.window.CM.parse;
  const rows = [
    ['Ученик', 'VK ID', 'Б1 · Входной · Первичные', 'Б3 · Прошлый', 'Б4 · Текущий'],
    ['Федя Дост', '701462252', '6', '52', '70'],
  ];
  const entry = parse.detectColumns(rows, 'entry', 4);
  const prev = parse.detectColumns(rows, 'prev', 4);
  const cur = parse.detectColumns(rows, 'cur', 4);
  assert.equal(entry.secondaryHint, false);
  assert.equal(prev.secondaryHint, true);
  assert.equal(cur.secondaryHint, true);
});

test('merge upgrades an unclear table name but preserves a valid table name over VK', () => {
  const context = { window: { CM: {
    scale: { detectSecondary: () => true, convert: (v, h, secondary) => ({ prim: v, test: v, exact: true }) },
    blocks: { slotsFor: () => [{ key: 'cur' }] },
    tpl: { detectSex: () => 'm', usableTableName: n => /^[А-ЯЁа-яё]{2,}\s+[А-ЯЁа-яё]{2,}$/.test(String(n || '')) },
    store: { nextId: (() => { let n = 0; return () => 's' + (++n); })() },
  } }, console };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, 'js/parse.js'), 'utf8'), context);
  const parse = context.window.CM.parse;
  const old = [{ id: 'old', name: 'Алё К', vkId: 701462252, vk: 'id701462252', nameManual: false }];
  const merged = parse.merge({ cur: { list: [{ name: 'Федя Дост', vk: '701462252', raw: 70 }] } }, 4, old);
  assert.equal(merged[0].name, 'Федя Дост');
  const preserved = parse.merge({ cur: { list: [{ name: 'Ученик', vk: '701462252', raw: 70 }] } }, 4,
    [{ id: 'old', name: 'Федя Дост', vkId: 701462252, vk: 'id701462252', nameManual: false }]);
  assert.equal(preserved[0].name, 'Федя Дост');
});
