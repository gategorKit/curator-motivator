/* Состояние и localStorage. Слоты хранят либо обычную таблицу, либо ЛК-импорт. */
(function () {
  const CM = (window.CM = window.CM || {});
  const PREFIX = "cm.v5.";

  function load(key, fallback) {
    try {
      const raw = localStorage.getItem(PREFIX + key);
      return raw == null ? fallback : JSON.parse(raw);
    } catch (e) {
      return fallback;
    }
  }
  function save(key, val) {
    try {
      localStorage.setItem(PREFIX + key, JSON.stringify(val));
    } catch (e) {}
  }
  function drop(key) {
    try {
      localStorage.removeItem(PREFIX + key);
    } catch (e) {}
  }

  const savedScale = load("scale", null);
  const prefs = load("prefs", {});

  CM.state = {
    block: load("block", CM.blocks.defaultBlock()),
    gender: load("gender", "f"),
    token: load("token", ""),
    strong: load("strong", 70),
    weak: load("weak", 50),
    scale: CM.scale.valid(savedScale) ? savedScale : CM.scale.default(),
    templates: load("templates", {}),
    slots: {},
    students: [],
    generated: {},
    filter: prefs.filter || "all",
    query: "",
    sort: prefs.sort || "name",
    dim: !!prefs.dim,
    vk: {
      groupId: null,
      groupName: "",
      connected: false,
      dialogs: [],
      members: load("members", []),
    },
    rz: {
      recipients: [],
      text: load(
        "rz.text",
        "{имя}, привет! 🔥 Горят дедлайны по ДЗ — а ты {умница|красавчик} и можешь всё закрыть до конца недели. Если нужна помощь с задачей — пиши, разберём. Не копи долги: они крадут баллы на пробнике.",
      ),
    },
    pay: {
      rows: [],
      filter: "all",
      text: load(
        "pay.text",
        "{имя}, привет! Напоминаю про оплату следующего блока курса. Ты {умница|красавчик}, результаты растут — не хочу, чтобы доступ прервался. Реквизиты на картинке 📎 Если уже {оплатила|оплатил} — просто скинь чек, и я всё отмечу. Спасибо!",
      ),
    },
  };

  let uid = load("uid", 1);
  function nextId() {
    uid += 1;
    save("uid", uid);
    return "s" + uid;
  }

  function emptySlot() {
    return {
      rows: null,
      parseVersion: CM.parse ? CM.parse.VERSION : 2,
      headers: [],
      headerRow: -1,
      hasHeader: false,
      nameIdx: 0,
      scoreIdx: 1,
      vkIdx: -1,
      secondaryHint: false,
      mode: "auto",
      secondary: false,
      list: [],
      lk: null,
      lessonIdx: -1,
      maxPrim: 32,
    };
  }
  function emptySlots(block) {
    const out = {};
    CM.blocks.slotsFor(block).forEach((s) => {
      out[s.key] = emptySlot();
    });
    return out;
  }
  function migrateSlot(slot) {
    const base = emptySlot();
    Object.keys(base).forEach((k) => {
      if (!(k in slot)) slot[k] = base[k];
    });
    return slot;
  }

  function persistBlock() {
    const S = CM.state;
    save("data." + S.block, {
      slots: S.slots,
      students: S.students,
      generated: S.generated,
    });
  }
  function loadBlock(block) {
    const d = load("data." + block, null);
    const S = CM.state;
    if (d && d.slots) {
      S.slots = d.slots;
      Object.keys(S.slots).forEach((k) => {
        const slot = S.slots[k];
        const needsParserMigration = !!slot.rows && slot.parseVersion !== (CM.parse && CM.parse.VERSION ? CM.parse.VERSION : 2);
        migrateSlot(slot);
        // Переразбираем сохранённые таблицы после изменения алгоритма:
        // multi-row headers, VK ID внутри ячейки имени и выбор Б1/Б3/Б4.
        if (needsParserMigration && slot.rows && CM.parse) {
          const detected = CM.parse.detectColumns(slot.rows, k, block);
          slot.headerRow = detected.headerRow;
          slot.hasHeader = detected.headerRow >= 0;
          slot.nameIdx = detected.nameIdx;
          slot.scoreIdx = detected.scoreIdx;
          slot.vkIdx = detected.vkIdx;
          slot.headers = detected.headers || [];
          slot.secondaryHint = detected.secondaryHint;
          slot.parseVersion = CM.parse.VERSION || 2;
          CM.parse.extract(slot);
        }
      });
      S.students = d.students || [];
      S.generated = d.generated || {};
      S.students.forEach((s) => {
        if (!s.pct) s.pct = { entry: null, prev: null, cur: null };
      });
    } else {
      S.slots = emptySlots(block);
      S.students = [];
      S.generated = {};
    }
  }

  function getTpl(block, cat) {
    const ov = CM.state.templates[block];
    return (ov && ov[cat]) || CM.tpl.defaultFor(block, cat);
  }
  function setTpl(block, cat, text) {
    const t = CM.state.templates;
    if (!t[block]) t[block] = {};
    t[block][cat] = text;
    save("templates", t);
  }
  function resetTpl(block) {
    delete CM.state.templates[block];
    save("templates", CM.state.templates);
  }
  function savePrefs() {
    const S = CM.state;
    save("prefs", { sort: S.sort, filter: S.filter, dim: S.dim });
  }

  CM.store = {
    load,
    save,
    drop,
    nextId,
    emptySlot,
    emptySlots,
    persistBlock,
    loadBlock,
    getTpl,
    setTpl,
    resetTpl,
    savePrefs,
    PREFIX,
  };
})();
