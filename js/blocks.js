/* Метаданные 9 блоков курса и динамическая раскладка слотов (входной / прошлый / текущий). */
(function () {
  const CM = (window.CM = window.CM || {});

  const META = {
    1: {
      month: "Сентябрь",
      emoji: "🌱",
      topic: "входная диагностика и база",
      title: "Старт",
    },
    2: {
      month: "Октябрь",
      emoji: "📈",
      topic: "тригонометрия",
      title: "Разгон",
    },
    3: {
      month: "Ноябрь",
      emoji: "📐",
      topic: "уравнения №13",
      title: "Осенняя усталость",
    },
    4: {
      month: "Декабрь",
      emoji: "🎄",
      topic: "стереометрия №14",
      title: "Предновогодний рывок",
    },
    5: {
      month: "Январь",
      emoji: "🎯",
      topic: "неравенства №15",
      title: "Возвращение в ритм",
    },
    6: {
      month: "Февраль",
      emoji: "⚡",
      topic: "планиметрия №16",
      title: "Сто дней до ЕГЭ",
    },
    7: {
      month: "Март",
      emoji: "☀️",
      topic: "экономическая №17",
      title: "Весенний рост",
    },
    8: {
      month: "Апрель",
      emoji: "⏱️",
      topic: "параметры №18",
      title: "Финишная прямая",
    },
    9: {
      month: "Май",
      emoji: "🚀",
      topic: "числа №19 и повторение",
      title: "Последний рывок",
    },
  };

  /* Для блока N: входной = 1, прошлый = N-1, текущий = N.
     Блок 2: прошлый совпадает с входным — слот не дублируется. Блок 1: только текущий. */
  function slotsFor(n) {
    if (n === 1) return [{ key: "cur", num: 1, role: "Текущий (входной)" }];
    if (n === 2)
      return [
        { key: "entry", num: 1, role: "Входной" },
        { key: "cur", num: 2, role: "Текущий" },
      ];
    return [
      { key: "entry", num: 1, role: "Входной" },
      { key: "prev", num: n - 1, role: "Прошлый" },
      { key: "cur", num: n, role: "Текущий" },
    ];
  }

  function defaultBlock() {
    const map = { 8: 1, 9: 2, 10: 3, 11: 4, 0: 5, 1: 6, 2: 7, 3: 8, 4: 9 };
    const m = new Date().getMonth();
    if (m in map) return map[m];
    return m === 5 ? 9 : 1; // июнь → финал, июль → старт
  }

  CM.blocks = { META, slotsFor, defaultBlock, meta: (n) => META[n] };
})();
