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
  await copyButton.listeners.click();
  assert.match(copied, /Пробник 4/);
});
