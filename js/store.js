/* Состояние приложения и сохранение в localStorage (по блокам, шаблонам, шкале, ключу). */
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
    } catch (e) {
      /* приватный режим */
    }
  }
  function drop(key) {
    try {
      localStorage.removeItem(PREFIX + key);
    } catch (e) {}
  }

  const savedScale = load("scale", null);

  CM.state = {
    block: load("block", CM.blocks.defaultBlock()),
    gender: load("gender", "f"),
    token: load("token", ""),
    strong: load("strong", 70),
    weak: load("weak", 50),
    scale: CM.scale.valid(savedScale) ? savedScale : CM.scale.default(),
    templates: load("templates", {}), // { [block]: { [cat]: text } }
    slots: {}, // сырые данные слотов активного блока
    students: [], // склеенный список активного блока
    generated: {}, // { [studentId]: text }
    filter: "all",
    query: "",
    sort: "name",
    dim: false,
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
    undo: null,
  };

  let uid = load("uid", 1);
  function nextId() {
    uid += 1;
    save("uid", uid);
    return "s" + uid;
  }

  function emptySlots(block) {
    const out = {};
    CM.blocks.slotsFor(block).forEach((s) => {
      out[s.key] = {
        rows: null,
        header: null,
        hasHeader: false,
        nameIdx: 0,
        scoreIdx: 1,
        mode: "auto",
        secondary: false,
        list: [],
      };
    });
    return out;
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
      S.students = d.students || [];
      S.generated = d.generated || {};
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

  CM.store = {
    load,
    save,
    drop,
    nextId,
    emptySlots,
    persistBlock,
    loadBlock,
    getTpl,
    setTpl,
    resetTpl,
    PREFIX,
  };
})();
