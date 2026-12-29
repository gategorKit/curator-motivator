
/*
 * Шкала перевода первичных баллов в тестовые.
 * ЕГЭ по профильной математике, 2026–2027.
 *
 * Максимум: 32 первичных балла.
 *
 * Для ЕГЭ-2027 утверждена прежняя структура КИМ:
 * 19 заданий, максимум 32 первичных балла.
 *
 * Шкала перевода для 2027 года пока не опубликована.
 * Поэтому используется таблица ЕГЭ-2026.
 *
 * Источник: таблица соответствия первичных и тестовых
 * баллов ЕГЭ-2026 (Рособрнадзор).
 *
 * ВАЖНО:
 * Перевод выполняется исключительно по таблице,
 * без линейной интерполяции и формул.
 */
(function () {
  const CM = (window.CM = window.CM || {});

  // Год используемой шкалы
  const SCALE_YEAR = 2026;

  // index = первичный балл (0..32)
  // value = соответствующий тестовый балл
  const DEFAULT = [
    0,   // 0
    6,   // 1
    11,  // 2
    17,  // 3
    22,  // 4
    27,  // 5
    34,  // 6
    40,  // 7
    46,  // 8
    52,  // 9
    58,  // 10
    64,  // 11
    70,  // 12
    72,  // 13
    74,  // 14
    76,  // 15
    78,  // 16
    80,  // 17
    82,  // 18
    84,  // 19
    86,  // 20
    88,  // 21
    90,  // 22
    92,  // 23
    94,  // 24
    95,  // 25
    96,  // 26
    97,  // 27
    98,  // 28
    99,  // 29
    100, // 30
    100, // 31
    100, // 32
  ];

  const MAX_PRIM = 32;

  function toTest(prim) {
    const p = Math.round(prim);

    if (p < 0 || p > MAX_PRIM) return null;

    return CM.state.scale[p];
  }

  /*
   * Обратный перевод:
   * 1. Первое точное совпадение.
   * 2. Если точного совпадения нет — ближайшее значение.
   */
  function toPrim(test) {
    const sc = CM.state.scale;

    for (let p = 0; p <= MAX_PRIM; p++) {
      if (sc[p] === test) return p;
    }

    let best = 0;
    let bd = Infinity;

    for (let p = 0; p <= MAX_PRIM; p++) {
      const d = Math.abs(sc[p] - test);

      if (d < bd) {
        bd = d;
        best = p;
      }
    }

    return best;
  }

  /*
   * Извлечение числа из ячейки:
   * "76 б.", "23", "92 тест.", "—".
   */
  function parseCell(cell) {
    if (cell == null) return null;

    const s = String(cell).trim();

    if (!s || /^[—–-]$/.test(s)) return null;

    const m = s.match(/(\d+(?:[.,]\d+)?)/);

    if (!m) return null;

    const v = parseFloat(m[1].replace(",", "."));

    let hint = null;

    if (/перв/i.test(s)) {
      hint = "prim";
    } else if (/тест|втор/i.test(s)) {
      hint = "test";
    }

    return { v, hint };
  }

  /*
   * Автоопределение режима столбца:
   * если есть значения больше 32,
   * считаем столбец тестовым.
   */
  function detectSecondary(list) {
    const vals = list
      .filter((x) => x && x.hint !== "prim")
      .map((x) => x.v);

    return vals.length
      ? Math.max(...vals) > MAX_PRIM
      : false;
  }

  /*
   * Конвертация одного значения.
   * Подсказка из ячейки приоритетнее режима столбца.
   */
  function convert(raw, hint, secondary) {
    if (raw == null) {
      return {
        prim: null,
        test: null,
        exact: true,
      };
    }

    if (hint === "prim" || (!hint && !secondary)) {
      const p = Math.min(
        MAX_PRIM,
        Math.max(0, Math.round(raw))
      );

      return {
        prim: p,
        test: toTest(p),
        exact: true,
      };
    }

    const t = Math.min(
      100,
      Math.max(0, Math.round(raw))
    );

    const sc = CM.state.scale;
    const exact = sc.includes(t);

    return {
      prim: toPrim(t),
      test: t,
      exact,
    };
  }

  /*
   * Проверка пользовательской таблицы.
   */
  function valid(arr) {
    return (
      Array.isArray(arr) &&
      arr.length === MAX_PRIM + 1 &&
      arr.every(
        (v, i) =>
          Number.isFinite(v) &&
          v >= 0 &&
          v <= 100 &&
          (i === 0 || v >= arr[i - 1])
      ) &&
      arr[MAX_PRIM] === 100
    );
  }

  CM.scale = {
    SCALE_YEAR,
    MAX_PRIM,
    default: () => DEFAULT.slice(),
    toTest,
    toPrim,
    parseCell,
    detectSecondary,
    convert,
    valid,
  };
})();
