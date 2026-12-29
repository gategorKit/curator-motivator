/* Рендеринг: таблица, карточки, слоты, консоли, модалки, тосты. */
(function () {
  const CM = (window.CM = window.CM || {});
  const $ = (id) => document.getElementById(id);
  const esc = (s) =>
    String(s == null ? "" : s).replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );

  /* ---------- Тосты / модалки / подтверждение ---------- */
  function toast(msg, type, action) {
    const box = document.createElement("div");
    box.className = "toast " + (type || "");
    box.innerHTML = "<span>" + esc(msg) + "</span>";
    if (action) {
      const b = document.createElement("button");
      b.textContent = action.label;
      b.onclick = () => {
        action.fn();
        box.remove();
      };
      box.appendChild(b);
    }
    $("toasts").appendChild(box);
    setTimeout(() => box.remove(), action ? 8000 : 4500);
  }

  let confirmCb = null;
  function confirm(text, cb) {
    $("confirmText").textContent = text;
    confirmCb = cb;
    open("modal-confirm");
  }
  function open(id) {
    document
      .querySelectorAll(".modal.open")
      .forEach((m) => m.classList.remove("open"));
    $(id).classList.add("open");
    $("scrim").classList.add("open");
  }
  function close() {
    document
      .querySelectorAll(".modal.open")
      .forEach((m) => m.classList.remove("open"));
    $("scrim").classList.remove("open");
    confirmCb = null;
  }

  /* ---------- Шапка / блоки / слоты ---------- */
  function renderHeader() {
    const S = CM.state,
      b = CM.blocks.meta(S.block);
    $("blockPill").textContent = "Блок " + S.block + " · " + b.month;
    $("heroTitle").textContent = "Мотивашки · Блок " + S.block;
    $("heroSub").textContent =
      b.month + " · " + b.topic + " · " + b.title.toLowerCase();
    document
      .querySelectorAll("#curatorGender button")
      .forEach((x) => x.classList.toggle("on", x.dataset.g === S.gender));
    const dot = $("vkDot");
    dot.classList.toggle("on", S.vk.connected);
    dot.title = S.vk.connected
      ? "Подключено: " + S.vk.groupName
      : "Ключ ВК не проверен";
  }

  function renderBlockGrid() {
    const S = CM.state;
    $("blockGrid").innerHTML = Object.keys(CM.blocks.META)
      .map((n) => {
        const b = CM.blocks.META[n];
        return (
          '<button type="button" data-block="' +
          n +
          '" class="' +
          (+n === S.block ? "on" : "") +
          '"><em>' +
          b.emoji +
          "</em>" +
          n +
          " · " +
          b.month.slice(0, 3) +
          "</button>"
        );
      })
      .join("");
  }

  function renderSummary() {
    const S = CM.state;
    $("slotSummary").innerHTML = CM.blocks
      .slotsFor(S.block)
      .map((sl) => {
        const slot = S.slots[sl.key];
        const n = slot && slot.list ? slot.list.length : 0;
        return (
          "<div><span>" +
          sl.role +
          " · Блок " +
          sl.num +
          "</span><b>" +
          (n ? n + " чел." : "—") +
          "</b></div>"
        );
      })
      .join("");
  }

  function slotCard(sl) {
    const S = CM.state,
      slot = S.slots[sl.key];
    const loaded = slot && slot.rows;
    let opts = "";
    if (loaded) {
      const width = Math.max(...slot.rows.map((r) => r.length));
      const labels = [];
      for (let c = 0; c < width; c++) {
        const h =
          slot.hasHeader && slot.rows[slot.headerRow][c]
            ? slot.rows[slot.headerRow][c]
            : "Столбец " + String.fromCharCode(65 + c);
        labels.push(
          '<option value="' + c + '">' + esc(h.slice(0, 28)) + "</option>",
        );
      }
      opts = labels.join("");
    }
    return (
      '<div class="slot' +
      (loaded ? " loaded" : "") +
      '" data-slot="' +
      sl.key +
      '">' +
      '<div class="slot-head"><span class="slot-num">Блок ' +
      sl.num +
      '</span><span class="slot-role">' +
      sl.role +
      '</span><span class="slot-state" data-role="state">' +
      (loaded ? "✓ " + slot.list.length + " строк" : "Не загружен") +
      "</span></div>" +
      '<textarea data-role="paste" placeholder="Кликни сюда и нажми Ctrl+V — вставь таблицу из ЛК" spellcheck="false">' +
      (loaded ? esc(slotPreview(slot)) : "") +
      "</textarea>" +
      '<div class="slot-row"><label class="btn ghost file-btn">📄 .xlsx / .csv<input type="file" data-role="file" accept=".xlsx,.csv" hidden></label>' +
      '<button type="button" class="btn ghost" data-act="clear">✕ Очистить</button></div>' +
      '<div class="slot-map" data-role="map"' +
      (loaded ? "" : " hidden") +
      ">" +
      '<label>Имя<select data-role="mapName">' +
      opts +
      "</select></label>" +
      '<label>Балл<select data-role="mapScore">' +
      opts +
      "</select></label>" +
      '<label>Шкала столбца<select data-role="mode"><option value="auto">Авто (>32 → тестовые)</option><option value="prim">Первичные (0–32)</option><option value="test">Тестовые (0–100)</option></select></label>' +
      '</div><div class="slot-note" data-role="note">' +
      (loaded ? esc(slotNote(slot)) : "") +
      "</div></div>"
    );
  }

  function slotPreview(slot) {
    return (
      slot.rows
        .slice(0, 3)
        .map((r) => r.join(" | "))
        .join("\n") +
      (slot.rows.length > 3
        ? "\n… ещё " + (slot.rows.length - 3) + " строк"
        : "")
    );
  }
  function slotNote(slot) {
    const mode = slot.secondary
      ? "тестовые (берутся как есть)"
      : "первичные → тестовые по шкале";
    return (
      "Распознано: " +
      slot.list.length +
      " учеников. Баллы трактуются как " +
      mode +
      "."
    );
  }

  function renderSlots() {
    const S = CM.state;
    $("slots").innerHTML = CM.blocks.slotsFor(S.block).map(slotCard).join("");
    CM.blocks.slotsFor(S.block).forEach((sl) => {
      const slot = S.slots[sl.key];
      const card = document.querySelector('.slot[data-slot="' + sl.key + '"]');
      if (!card || !slot.rows) return;
      card.querySelector("[data-role=mapName]").value = slot.nameIdx;
      card.querySelector("[data-role=mapScore]").value = slot.scoreIdx;
      card.querySelector("[data-role=mode]").value = slot.mode;
    });
    renderSummary();
    updateAnalyzeHint();
  }

  function refreshSlotCard(key) {
    const S = CM.state,
      slot = S.slots[key];
    const card = document.querySelector('.slot[data-slot="' + key + '"]');
    if (!card) return;
    card.classList.toggle("loaded", !!slot.rows);
    card.querySelector("[data-role=state]").textContent = slot.rows
      ? "✓ " + slot.list.length + " строк"
      : "Не загружен";
    card.querySelector("[data-role=note]").textContent = slot.rows
      ? slotNote(slot)
      : "";
    renderSummary();
    updateAnalyzeHint();
  }

  function updateAnalyzeHint() {
    const S = CM.state;
    const cur = S.slots.cur;
    const ok = cur && cur.list && cur.list.length;
    $("analyzeBtn").disabled = !ok;
    $("analyzeHint").textContent = ok
      ? "Готово к анализу: " + cur.list.length + " учеников в текущем блоке."
      : "Загрузи текущий блок (Блок " + S.block + "), чтобы начать.";
  }

  /* ---------- Таблица учеников ---------- */
  const FILTERS = [
    ["all", "Все"],
    ["lost", "🚨 Пропали"],
    ["new", "🆕 Новенькие"],
    ["strong", "🏆 Сильные"],
    ["mid", "📈 Середнячки"],
    ["weak", "📉 Слабые / долги"],
    ["novk", "Без VK ID"],
  ];

  function matchFilter(s, f) {
    switch (f) {
      case "all":
        return true;
      case "lost":
        return s.cat === "lost";
      case "new":
        return s.cat === "new";
      case "strong":
        return s.cat === "strong";
      case "mid":
        return ["up", "flat", "down", "first"].includes(s.cat);
      case "weak":
        return s.cat === "weak";
      case "novk":
        return !String(s.vk || "").trim();
      default:
        return true;
    }
  }

  function visibleStudents() {
    const S = CM.state;
    let list = S.students.filter((s) => matchFilter(s, S.filter));
    if (S.query) {
      const q = S.query.toLowerCase();
      list = list.filter((s) => s.name.toLowerCase().includes(q));
    }
    const by = {
      name: (a, b) => a.name.localeCompare(b.name, "ru"),
      score: (a, b) => (b.curTest || 0) - (a.curTest || 0),
      delta: (a, b) =>
        (b.delta == null ? -999 : b.delta) - (a.delta == null ? -999 : a.delta),
    };
    return list.sort(by[S.sort] || by.name);
  }

  function renderChips() {
    const S = CM.state;
    $("filterChips").innerHTML = FILTERS.map(([k, label]) => {
      const n = S.students.filter((s) => matchFilter(s, k)).length;
      return (
        '<button type="button" class="chip-btn' +
        (S.filter === k ? " on" : "") +
        '" data-filter="' +
        k +
        '">' +
        label +
        "<b>" +
        n +
        "</b></button>"
      );
    }).join("");
  }

  function renderHead() {
    const slots = CM.blocks.slotsFor(CM.state.block);
    $("studentHead").innerHTML =
      '<tr><th><input type="checkbox" id="chkAll" checked title="Выбрать всех"></th><th>Ученик</th><th>VK ID / ссылка</th>' +
      slots.map((sl) => "<th>Б" + sl.num + " · " + sl.role + "</th>").join("") +
      "<th>Долги</th><th>🆕</th><th>Категория</th><th>Δ</th><th></th></tr>";
    const all = $("chkAll");
    if (all)
      all.addEventListener("change", () => {
        visibleStudents().forEach((s) => {
          s.include = all.checked;
        });
        renderTable();
        CM.store.persistBlock();
        refreshConsoles();
      });
  }

  function convSpan(s, key) {
    const test = s[key + "Test"],
      prim = s[key + "Prim"];
    if (test == null)
      return '<span class="conv" style="color:var(--text-3)">—</span>';
    const slot = CM.state.slots[key];
    const sec = slot ? slot.secondary : false;
    const title = sec
      ? test +
        " тестовых (из таблицы) ≈ " +
        prim +
        " первичных" +
        (s[key + "Exact"] ? "" : " (ближайшее по шкале)")
      : prim +
        " первичных → " +
        test +
        " тестовых (строка шкалы: " +
        prim +
        " = " +
        test +
        ")";
    return (
      '<span class="conv" title="' + esc(title) + '">→ ' + test + "</span>"
    );
  }

  function deltaChip(d) {
    if (d == null) return '<span class="delta zero">—</span>';
    if (d > 0) return '<span class="delta up">+' + d + " ▲</span>";
    if (d < 0) return '<span class="delta down">' + d + " ▼</span>";
    return '<span class="delta zero">0</span>';
  }

  function catBadge(cat) {
    const c = CM.tpl.CATS[cat];
    return (
      '<span class="cat-badge" style="--c:' +
      c.color +
      '">' +
      c.emoji +
      " " +
      c.label +
      "</span>"
    );
  }

  function rowHTML(s) {
    const slots = CM.blocks.slotsFor(CM.state.block);
    const vk = CM.parse.parseVk(s.vk);
    const href = vk.id
      ? CM.vk.dialogUrl(vk.id)
      : vk.screen
        ? "https://vk.com/" + vk.screen
        : "";
    const catOpts = ["auto"]
      .concat(Object.keys(CM.tpl.CATS))
      .map(
        (k) =>
          '<option value="' +
          k +
          '"' +
          (s.catOverride === k ? " selected" : "") +
          ">" +
          (k === "auto"
            ? "⚡ авто"
            : CM.tpl.CATS[k].emoji + " " + CM.tpl.CATS[k].label) +
          "</option>",
      )
      .join("");
    return (
      '<tr data-id="' +
      s.id +
      '" class="' +
      (s.cat === "lost" ? "lost " : "") +
      (s.include ? "" : "off") +
      '">' +
      '<td><input type="checkbox" data-f="include"' +
      (s.include ? " checked" : "") +
      "></td>" +
      '<td><input class="name-in" data-f="name" value="' +
      esc(s.name) +
      '"></td>' +
      '<td><div class="vk-wrap"><input data-f="vk" value="' +
      esc(s.vk) +
      '" placeholder="id / ссылка">' +
      (href
        ? '<a class="vk-open" href="' +
          href +
          '" target="_blank" rel="noopener" title="Открыть диалог">↗</a>'
        : "") +
      "</div></td>" +
      slots
        .map(
          (sl) =>
            '<td><div class="score-cell"><input data-f="raw" data-slot="' +
            sl.key +
            '" value="' +
            (s.raw[sl.key] != null ? s.raw[sl.key] : "") +
            '" placeholder="—">' +
            convSpan(s, sl.key) +
            "</div></td>",
        )
        .join("") +
      '<td><input type="number" class="debts-in" data-f="debts" min="0" value="' +
      (s.debts || 0) +
      '"></td>' +
      '<td><label class="new-toggle"><input type="checkbox" data-f="isNew"' +
      (s.isNew ? " checked" : "") +
      "></label></td>" +
      '<td><div class="cat-cell">' +
      catBadge(s.cat) +
      '<select class="cat-sel" data-f="catOverride">' +
      catOpts +
      "</select></div></td>" +
      "<td>" +
      deltaChip(s.delta) +
      "</td>" +
      '<td><button type="button" class="row-del" data-act="del" title="Удалить">✕</button></td></tr>'
    );
  }

  function renderTable() {
    const list = visibleStudents();
    $("studentBody").innerHTML = list.length
      ? list.map(rowHTML).join("")
      : '<tr><td colspan="12" style="text-align:center;color:var(--text-3);padding:26px">Нет учеников по этому фильтру</td></tr>';
    renderChips();
    renderCounters();
    renderLost();
  }

  function refreshRow(tr, s) {
    const slots = CM.blocks.slotsFor(CM.state.block);
    tr.className = (s.cat === "lost" ? "lost " : "") + (s.include ? "" : "off");
    tr.querySelectorAll(".score-cell").forEach((cell, i) => {
      const old = cell.querySelector(".conv");
      if (old) old.outerHTML = convSpan(s, slots[i].key);
    });
    const catCell = tr.querySelector(".cat-cell");
    if (catCell)
      catCell.querySelector(".cat-badge").outerHTML = catBadge(s.cat);
    const dCell = tr.children[tr.children.length - 2];
    if (dCell) dCell.innerHTML = deltaChip(s.delta);
    renderChips();
    renderCounters();
    renderLost();
  }

  function renderCounters() {
    const S = CM.state;
    const withCur = S.students.filter((s) => s.curTest != null);
    const avg = withCur.length
      ? Math.round(withCur.reduce((a, s) => a + s.curTest, 0) / withCur.length)
      : null;
    const ds = S.students.filter((s) => s.delta != null);
    const avgD = ds.length
      ? ds.reduce((a, s) => a + s.delta, 0) / ds.length
      : null;
    setStat("statStudents", S.students.length);
    setStat("statAvg", avg != null ? avg : "—");
    setStat(
      "statDelta",
      avgD != null ? (avgD > 0 ? "+" : "") + avgD.toFixed(1) : "—",
    );
  }
  function setStat(id, val) {
    const el = $(id);
    if (el.textContent !== String(val)) {
      el.textContent = val;
      const p = el.closest(".hstat");
      p.classList.remove("pulse");
      void p.offsetWidth;
      p.classList.add("pulse");
    }
  }

  function renderLost() {
    const n = CM.state.students.filter((s) => s.cat === "lost").length;
    $("lostBanner").hidden = n === 0;
    $("lostCount").textContent = n;
  }

  /* ---------- Карточки сообщений ---------- */
  function cardHTML(s) {
    const c = CM.tpl.CATS[s.cat];
    const text = CM.state.generated[s.id] || "";
    const vk = CM.parse.parseVk(s.vk);
    const href = vk.id
      ? CM.vk.dialogUrl(vk.id)
      : vk.screen
        ? "https://vk.com/" + vk.screen
        : "";
    const initials = s.name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0] || "")
      .join("")
      .toUpperCase();
    const sex = s.sex || CM.tpl.detectSex(s.name) || "m";
    return (
      '<article class="card" data-id="' +
      s.id +
      '" style="--c:' +
      c.color +
      '">' +
      '<header><div class="ava">' +
      esc(initials) +
      "</div><div><h4>" +
      esc(s.name) +
      "</h4>" +
      '<div class="card-meta">' +
      catBadge(s.cat) +
      (s.curTest != null
        ? '<span class="chip">' +
          s.curTest +
          ' тест.</span><span class="chip">' +
          s.curPrim +
          " перв.</span>"
        : '<span class="chip">нет балла</span>') +
      deltaChip(s.delta) +
      "</div></div>" +
      '<div class="card-tools"><button type="button" data-act="sex" title="Пол ученика (влияет на окончания)">' +
      (sex === "f" ? "♀" : "♂") +
      "</button>" +
      '<button type="button" data-act="regen" title="Пересобрать текст">⟳</button></div></header>' +
      '<textarea data-f="text">' +
      esc(text) +
      "</textarea>" +
      '<footer><button type="button" class="btn ghost" data-act="copy">📋 Копировать</button>' +
      (href
        ? '<a class="vk-link" href="' +
          href +
          '" target="_blank" rel="noopener">💬 Диалог</a>'
        : "") +
      '<button type="button" class="btn primary" data-act="send">🚀 Отправить</button></footer></article>'
    );
  }

  function renderCards() {
    const S = CM.state;
    const ids = Object.keys(S.generated);
    $("cardsSection").hidden = ids.length === 0;
    const byId = new Map(S.students.map((s) => [s.id, s]));
    $("cardsGrid").innerHTML = ids
      .map((id) => byId.get(id))
      .filter(Boolean)
      .map(cardHTML)
      .join("");
    refreshConsoles();
  }

  /* ---------- Консоли рассылки ---------- */
  const consoles = {};
  function makeConsole(rootId, opts) {
    const root = $(rootId);
    const q = (role) => root.querySelector('[data-role="' + role + '"]');
    const els = {
      delay: q("delay"),
      delayVal: q("delayVal"),
      photo: q("photo"),
      count: q("count"),
      sent: q("sent"),
      err: q("err"),
      bar: q("bar"),
      pct: q("pct"),
      start: q("start"),
      pause: q("pause"),
      stop: q("stop"),
      clear: q("clear"),
      log: q("log"),
      catPhotos: q("catPhotos"),
    };
    let queue = null;
    function log(msg, cls) {
      const line = document.createElement("div");
      line.className = "log-line " + (cls || "");
      line.textContent =
        "[" + new Date().toLocaleTimeString("ru-RU") + "] " + msg;
      els.log.appendChild(line);
      while (els.log.children.length > 500) els.log.firstChild.remove();
      els.log.scrollTop = els.log.scrollHeight;
    }
    function refresh() {
      els.count.textContent = opts.items().length;
    }
    function setRunning(on) {
      els.start.disabled = on;
      els.pause.disabled = !on;
      els.stop.disabled = !on;
      els.pause.textContent = "⏸ Пауза";
    }
    els.delay.addEventListener("input", () => {
      els.delayVal.textContent = els.delay.value + " с";
    });
    els.clear.addEventListener("click", () => {
      els.log.innerHTML =
        '<div class="log-line dim">● Live — лог очищен.</div>';
    });
    els.pause.addEventListener("click", () => {
      if (!queue) return;
      if (queue.paused) {
        queue.resume();
        els.pause.textContent = "⏸ Пауза";
        log("▶ Продолжено", "dim");
      } else {
        queue.pause();
        els.pause.textContent = "▶ Продолжить";
        log("⏸ Пауза", "warn");
      }
    });
    els.stop.addEventListener("click", () => {
      if (queue) {
        queue.stop();
        log("⏹ Остановлено пользователем", "warn");
      }
    });
    els.start.addEventListener("click", () => {
      if (!CM.vk.ready()) {
        toast("Сначала вставь и сохрани ключ сообщества ВК.", "err");
        return;
      }
      let items = opts.items();
      if (!items.length) {
        toast("Нет получателей: проверь выбор и VK ID.", "warn");
        return;
      }
      const globalPhoto = els.photo ? CM.vk.parsePhoto(els.photo.value) : "";
      if (els.photo && els.photo.value.trim() && globalPhoto === null) {
        toast(
          "Не распознал фото. Формат: photo-123_456 или ссылка ВК на фото.",
          "err",
        );
        return;
      }
      if (els.catPhotos) {
        const catMap = {};
        els.catPhotos.querySelectorAll("input[data-cat]").forEach((inp) => {
          const v = CM.vk.parsePhoto(inp.value);
          if (inp.value.trim() && v === null) {
            toast(
              "Фото категории «" + inp.dataset.cat + "» не распознано.",
              "err",
            );
            throw new Error("bad photo");
          }
          if (v) catMap[inp.dataset.cat] = v;
        });
        items = items.map((it) =>
          Object.assign({}, it, {
            attachment: (it.cat && catMap[it.cat]) || globalPhoto || "",
          }),
        );
      } else {
        items = items.map((it) =>
          Object.assign({}, it, { attachment: globalPhoto || "" }),
        );
      }
      els.sent.textContent = "0";
      els.err.textContent = "0";
      els.bar.style.width = "0%";
      els.pct.textContent = "0%";
      log(
        "🚀 Старт: " +
          items.length +
          " получателей, задержка " +
          els.delay.value +
          " с",
        "dim",
      );
      setRunning(true);
      queue = new CM.vk.Queue(items, {
        delay: parseFloat(els.delay.value),
        attachment: globalPhoto || "",
        onLog: log,
        onProgress: (done, total, ok, fail) => {
          els.sent.textContent = ok;
          els.err.textContent = fail;
          const pct = Math.round((done / total) * 100);
          els.bar.style.width = pct + "%";
          els.pct.textContent = pct + "%";
        },
        onDone: (ok, fail, stopped) => {
          setRunning(false);
          queue = null;
          log(
            (stopped ? "⏹ Завершено досрочно: " : "🏁 Готово: ") +
              ok +
              " отправлено, " +
              fail +
              " ошибок",
            stopped ? "warn" : "ok",
          );
          toast(
            "Рассылка завершена: " + ok + " ✓, " + fail + " ✗",
            fail ? "warn" : "ok",
          );
        },
      });
      queue.start();
    });
    const api = { refresh, log };
    consoles[rootId] = api;
    refresh();
    return api;
  }
  function refreshConsoles() {
    Object.values(consoles).forEach((c) => c.refresh());
  }

  function renderCatPhotoInputs() {
    const box = document.querySelector(
      "#consoleMotivate [data-role=catPhotos]",
    );
    box.innerHTML = Object.keys(CM.tpl.CATS)
      .filter((k) => k !== "first")
      .map((k) => {
        const c = CM.tpl.CATS[k];
        return (
          "<label>" +
          c.emoji +
          " " +
          c.label +
          '<input type="text" data-cat="' +
          k +
          '" placeholder="photo-123_456"></label>'
        );
      })
      .join("");
  }

  /* ---------- Шкала ---------- */
  function scaleRows(sc, editable) {
    let html =
      "<tr><th>Первичный</th><th>Тестовый</th><th>Первичный</th><th>Тестовый</th></tr>";
    for (let i = 0; i <= 16; i++) {
      const a = i,
        b = i + 16 <= 32 ? i + 16 : null;
      const cellA = editable
        ? '<input type="number" min="0" max="100" data-p="' +
          a +
          '" value="' +
          sc[a] +
          '">'
        : sc[a];
      const cellB =
        b == null
          ? ""
          : editable
            ? '<input type="number" min="0" max="100" data-p="' +
              b +
              '" value="' +
              sc[b] +
              '">'
            : sc[b];
      html +=
        "<tr><td>" +
        a +
        "</td><td>" +
        cellA +
        "</td><td>" +
        (b == null ? "" : b) +
        "</td><td>" +
        cellB +
        "</td></tr>";
    }
    return html;
  }
  function renderScaleModal() {
    $("scaleTable").innerHTML = scaleRows(CM.state.scale, true);
    updateScaleCheck();
  }
  function updateScaleCheck() {
    const p = parseInt($("scaleCheck").value, 10);
    $("scaleCheckOut").textContent =
      Number.isFinite(p) && p >= 0 && p <= 32 ? CM.scale.toTest(p) : "—";
  }
  function renderGuideScale() {
    $("guideScale").innerHTML = scaleRows(CM.state.scale, false);
    $("guideCats").innerHTML =
      "<tr><th>Категория</th><th>Правило</th></tr>" +
      "<tr><td>🏆 Сильные</td><td>тестовый балл ≥ порога (по умолчанию 70)</td></tr>" +
      "<tr><td>📈 Рост / ⚖️ Стабильно / 💪 Просадка</td><td>середнячки: динамика к прошлому пробнику &gt; 0 / = 0 / &lt; 0</td></tr>" +
      "<tr><td>🌱 Первый пробник</td><td>середнячок без прошлого пробника для сравнения</td></tr>" +
      "<tr><td>📉 Слабые / долги</td><td>балл ниже порога (по умолчанию 50) или ≥ 3 долгов по ДЗ</td></tr>" +
      "<tr><td>🆕 Новенькие</td><td>есть в текущем блоке, нет во входном и прошлом (или галочка вручную)</td></tr>" +
      "<tr><td>🚨 Пропали</td><td>были в прошлых блоках, нет результата в текущем</td></tr>";
  }

  /* ---------- Шаблоны ---------- */
  let tplCat = "strong";
  function renderTplModal() {
    const S = CM.state;
    $("tplBlockLabel").textContent =
      "Блок " + S.block + " · " + CM.blocks.meta(S.block).month;
    $("tplTabs").innerHTML = Object.keys(CM.tpl.CATS)
      .map(
        (k) =>
          '<button type="button" data-cat="' +
          k +
          '" class="' +
          (k === tplCat ? "on" : "") +
          '">' +
          CM.tpl.CATS[k].emoji +
          " " +
          CM.tpl.CATS[k].label +
          "</button>",
      )
      .join("");
    $("tplTextarea").value = CM.store.getTpl(S.block, tplCat);
    $("tplTags").innerHTML = [
      "{имя}",
      "{имя_ласк}",
      "{балл}",
      "{балл_перв}",
      "{балл_прош}",
      "{разница}",
      "{динамика}",
      "{блок}",
      "{блок_прош}",
      "{блок_вход}",
      "{тема}",
      "{долги_фраза}",
      "{умница|красавчик}",
      "{к:уверена|уверен}",
    ]
      .map((t) => "<code>" + esc(t) + "</code>")
      .join("");
    updateTplPreview();
  }
  function updateTplPreview() {
    const sample = {
      name: "Маша Иванова",
      sex: "f",
      curTest: 92,
      curPrim: 23,
      prevTest: 90,
      entryTest: 76,
      delta: 2,
      debts: 1,
    };
    const ctx = CM.tpl.ctxFor(sample, { dim: false });
    $("tplPreview").textContent = CM.tpl.render($("tplTextarea").value, ctx);
  }

  /* ---------- Красная зона ---------- */
  function renderRzList() {
    const S = CM.state;
    const q = ($("rzSearch").value || "").toLowerCase();
    const list = S.rz.recipients.filter(
      (r) => !q || r.name.toLowerCase().includes(q),
    );
    $("rzList").innerHTML = list.length
      ? list
          .map(
            (r) =>
              '<label class="rz-row"><input type="checkbox" data-id="' +
              r.id +
              '"' +
              (r.include ? " checked" : "") +
              "><b>" +
              esc(r.name) +
              "</b><span>id" +
              r.id +
              "</span></label>",
          )
          .join("")
      : '<p class="hint empty">Список пуст. Загрузи диалоги, подписчиков или вставь ссылки.</p>';
    updateRzCount();
  }
  function updateRzCount() {
    const n = CM.state.rz.recipients.filter((r) => r.include).length;
    $("rzCount").textContent = n;
    refreshConsoles();
  }
  function updateRzPreview() {
    const S = CM.state;
    const mk = (name, sex) =>
      CM.tpl.render(S.rz.text, {
        curator: S.gender,
        sex,
        vars: { имя: name, блок: S.block },
      });
    $("rzPreviewF").textContent = mk("Маша", "f");
    $("rzPreviewM").textContent = mk("Коля", "m");
  }

  /* ---------- Оплаты ---------- */
  const PAY_FILTERS = [
    ["all", "Все"],
    ["err", "🚨 Ошибки / без ID"],
    ["linked", "✓ Диалог связан"],
    ["wait", "⏳ Ожидают"],
    ["done", "✅ Оплачено"],
  ];
  function payMatch(r, f) {
    switch (f) {
      case "err":
        return !r.vkId;
      case "linked":
        return r.linked;
      case "wait":
        return r.status === "wait";
      case "done":
        return r.status === "done";
      default:
        return true;
    }
  }
  function renderPayFilters() {
    const P = CM.state.pay;
    $("payFilters").innerHTML = PAY_FILTERS.map(
      ([k, label]) =>
        '<button type="button" class="chip-btn' +
        (P.filter === k ? " on" : "") +
        '" data-filter="' +
        k +
        '">' +
        label +
        "<b>" +
        P.rows.filter((r) => payMatch(r, k)).length +
        "</b></button>",
    ).join("");
  }
  function renderPayTable() {
    const P = CM.state.pay;
    const list = P.rows.filter((r) => payMatch(r, P.filter));
    $("payBody").innerHTML = list.length
      ? list
          .map((r) => {
            const badge = r.linked
              ? '<span class="link-badge ok">✓ диалог найден</span>'
              : r.vkId
                ? '<span class="link-badge id">ID есть, диалог не подтверждён</span>'
                : '<span class="link-badge no">🚨 нет ID</span>';
            return (
              '<tr data-id="' +
              r.id +
              '" class="' +
              (r.vkId ? "" : "lost ") +
              (r.include ? "" : "off") +
              '">' +
              '<td><input type="checkbox" data-f="include"' +
              (r.include ? " checked" : "") +
              "></td>" +
              '<td><input class="name-in" data-f="name" value="' +
              esc(r.name) +
              '"></td>' +
              '<td><input data-f="vk" value="' +
              esc(r.vk) +
              '" placeholder="id / ссылка" style="font-family:var(--font-mono);font-size:12px"></td>' +
              "<td>" +
              badge +
              "</td>" +
              '<td><select class="status-sel" data-f="status"><option value="wait"' +
              (r.status === "wait" ? " selected" : "") +
              '>⏳ Ожидает</option><option value="done"' +
              (r.status === "done" ? " selected" : "") +
              ">✅ Оплачено</option></select></td>" +
              '<td><button type="button" class="row-del" data-act="del">✕</button></td></tr>'
            );
          })
          .join("")
      : '<tr><td colspan="6" style="text-align:center;color:var(--text-3);padding:26px">Загрузи файл или вставь таблицу</td></tr>';
    renderPayFilters();
    renderPayCounters();
    refreshConsoles();
  }
  function renderPayCounters() {
    const P = CM.state.pay;
    $("payTotal").textContent = P.rows.length;
    $("payWait").textContent = P.rows.filter((r) => r.status === "wait").length;
    $("payDone").textContent = P.rows.filter((r) => r.status === "done").length;
    const noId = P.rows.filter((r) => !r.vkId).length;
    $("payNoId").textContent = noId;
    $("payBanner").hidden = noId === 0;
    $("payErrCount").textContent = noId;
  }
  function renderPayPreview() {
    const P = CM.state.pay;
    const list = P.rows.filter((r) => r.include && r.vkId).slice(0, 3);
    $("payPreview").innerHTML = list
      .map(
        (r) =>
          '<div class="preview"><span>' +
          esc(r.name) +
          " · id" +
          r.vkId +
          "</span><p>" +
          esc(payTextFor(r)) +
          "</p></div>",
      )
      .join("");
  }
  function payTextFor(r) {
    return CM.tpl.render(CM.state.pay.text, {
      curator: CM.state.gender,
      sex: r.sex || "m",
      vars: { имя: CM.tpl.firstName(r.name) || r.name, блок: CM.state.block },
    });
  }

  /* ---------- Копирование ---------- */
  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (e) {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try {
        ok = document.execCommand("copy");
      } catch (e2) {}
      ta.remove();
      return ok;
    }
  }

  CM.ui = {
    $,
    esc,
    toast,
    confirm,
    open,
    close,
    renderHeader,
    renderBlockGrid,
    renderSlots,
    refreshSlotCard,
    renderSummary,
    updateAnalyzeHint,
    renderHead,
    renderTable,
    refreshRow,
    renderChips,
    renderCounters,
    renderLost,
    visibleStudents,
    renderCards,
    cardHTML,
    makeConsole,
    refreshConsoles,
    renderCatPhotoInputs,
    consoles,
    renderScaleModal,
    updateScaleCheck,
    renderGuideScale,
    scaleRows,
    renderTplModal,
    updateTplPreview,
    setTplCat: (c) => {
      tplCat = c;
    },
    getTplCat: () => tplCat,
    renderRzList,
    updateRzCount,
    updateRzPreview,
    renderPayTable,
    renderPayCounters,
    renderPayPreview,
    payTextFor,
    payMatch,
    copyText,
    getConfirmCb: () => confirmCb,
  };
})();
