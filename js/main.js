/* Сборка приложения: события, пайплайн анализа, генерация, рассылки, красная зона, оплаты. */
(function () {
  const CM = window.CM;
  const S = CM.state;
  const { $, esc, toast } = CM.ui;

  /* ---------- Инициализация ---------- */
  function init() {
    $("tokenInput").value = S.token;
    $("strongRange").value = S.strong;
    $("strongVal").textContent = S.strong;
    $("weakRange").value = S.weak;
    $("weakVal").textContent = S.weak;
    CM.ui.renderBlockGrid();
    selectBlock(S.block, true);
    CM.ui.renderCatPhotoInputs();
    CM.ui.renderGuideScale();
    $("rzText").value = S.rz.text;
    $("payText").value = S.pay.text;
    CM.ui.updateRzPreview();
    CM.ui.renderRzList();
    CM.ui.renderPayTable();

    CM.ui.makeConsole("consoleMotivate", { items: motivateItems });
    CM.ui.makeConsole("consoleRedzone", { items: rzItems });
    CM.ui.makeConsole("consolePayments", { items: payItems });

    bindEvents();
    setupReveal();
    setupParallax();
    if (S.token) CM.ui.renderHeader();
  }

  function selectBlock(n, first) {
    if (!first) CM.store.persistBlock();
    S.block = n;
    CM.store.save("block", n);
    CM.store.loadBlock(n);
    CM.parse.recalc();
    CM.ui.renderHeader();
    CM.ui.renderBlockGrid();
    CM.ui.renderSlots();
    CM.ui.renderHead();
    CM.ui.renderTable();
    CM.ui.renderCards();
    CM.ui.updateRzPreview();
    if (!first)
      toast(
        "Блок " +
          n +
          " · " +
          CM.blocks.meta(n).month +
          ": слоты " +
          CM.blocks
            .slotsFor(n)
            .map((s) => s.num)
            .join(" → "),
        "ok",
      );
  }

  /* ---------- Данные слотов ---------- */
  function loadSlotRows(key, rows, source) {
    const slot = S.slots[key];
    if (!rows || rows.length < 2) {
      toast("В таблице слишком мало строк.", "err");
      return;
    }
    const det = CM.parse.detectColumns(rows);
    slot.rows = rows;
    slot.headerRow = det.headerRow;
    slot.hasHeader = det.headerRow >= 0;
    slot.nameIdx = det.nameIdx;
    slot.scoreIdx = det.scoreIdx;
    CM.parse.extract(slot);
    CM.ui.renderSlots();
    CM.store.persistBlock();
    toast(
      "Блок-слот «" +
        key +
        "»: " +
        slot.list.length +
        " учеников (" +
        source +
        ")",
      "ok",
    );
  }

  async function loadSlotFile(key, file) {
    try {
      const rows = await CM.parse.fromFile(file);
      loadSlotRows(key, rows, file.name);
    } catch (e) {
      toast(e.message, "err");
    }
  }

  /* ---------- Анализ ---------- */
  function analyze() {
    const cur = S.slots.cur;
    if (!cur || !cur.list.length) {
      toast("Сначала загрузи текущий блок.", "warn");
      return;
    }
    Object.keys(S.slots).forEach((k) => CM.parse.extract(S.slots[k]));
    S.students = CM.parse.merge(S.slots, S.block, S.students);
    CM.parse.recalc();
    CM.ui.renderHead();
    CM.ui.renderTable();
    CM.ui.renderCards();
    CM.store.persistBlock();
    const lost = S.students.filter((s) => s.cat === "lost").length;
    const nw = S.students.filter((s) => s.isNew).length;
    toast(
      "Анализ готово: " +
        S.students.length +
        " учеников" +
        (lost ? ", " + lost + " потеряшек" : "") +
        (nw ? ", " + nw + " новеньких" : ""),
      "ok",
    );
    $("tableSection").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  /* ---------- Генерация ---------- */
  function generate() {
    const targets = S.students.filter((s) => s.include);
    if (!targets.length) {
      toast("Отметь учеников галочками в таблице.", "warn");
      return;
    }
    let n = 0;
    targets.forEach((s) => {
      const tpl = CM.store.getTpl(S.block, s.cat);
      S.generated[s.id] = CM.tpl.render(tpl, CM.tpl.ctxFor(s, { dim: S.dim }));
      n++;
    });
    Object.keys(S.generated).forEach((id) => {
      if (!targets.find((s) => s.id === id)) delete S.generated[id];
    });
    CM.ui.renderCards();
    CM.store.persistBlock();
    toast("Собрано " + n + " персональных сообщений ✨", "ok");
    $("cardsSection").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function motivateItems() {
    return S.students
      .filter((s) => S.generated[s.id] != null && s.include)
      .map((s) => ({
        name: s.name,
        peer: s.vkId || null,
        vkRaw: s.vk,
        text: S.generated[s.id],
        cat: s.cat,
      }));
  }

  /* ---------- Красная зона ---------- */
  function rzItems() {
    return S.rz.recipients
      .filter((r) => r.include)
      .map((r) => ({
        name: r.name,
        peer: r.id,
        text: CM.tpl.render(S.rz.text, {
          curator: S.gender,
          sex: r.sex || "m",
          vars: { имя: CM.tpl.firstName(r.name) || r.name, блок: S.block },
        }),
      }));
  }
  function rzSetRecipients(list, label) {
    const existing = new Map(S.rz.recipients.map((r) => [r.id, r]));
    list.forEach((r) => {
      if (!existing.has(r.id))
        existing.set(r.id, Object.assign({ include: true }, r));
    });
    S.rz.recipients = [...existing.values()];
    CM.ui.renderRzList();
    toast(label + ": " + list.length + " получателей", "ok");
  }
  async function rzLoadDialogs() {
    try {
      toast("Загружаю диалоги группы…");
      const list = await CM.vk.loadDialogs();
      S.vk.dialogs = list;
      rzSetRecipients(list, "Диалоги");
    } catch (e) {
      toast(e.message, "err");
    }
  }
  async function rzLoadMembers() {
    try {
      if (!S.vk.members.length) {
        toast("Загружаю подписчиков…");
        S.vk.members = await CM.vk.loadMembers();
        CM.store.save("members", S.vk.members);
      }
      rzSetRecipients(S.vk.members, "Подписчики");
    } catch (e) {
      toast(e.message, "err");
    }
  }
  async function addLinks() {
    const lines = $("linksText")
      .value.split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    if (!lines.length) {
      toast("Вставь хотя бы одну ссылку.", "warn");
      return;
    }
    const out = [];
    const screens = [];
    lines.forEach((l) => {
      const p = CM.parse.parseVk(l);
      if (p.id) out.push({ id: p.id, name: "id" + p.id, sex: null });
      else if (p.screen) screens.push(p.screen);
      else toast("Не распознано: " + l, "warn");
    });
    for (const sc of screens) {
      try {
        const id = await CM.vk.resolveScreen(sc);
        if (id) out.push({ id, name: sc, sex: null });
        else toast("Не пользователь: " + sc, "warn");
      } catch (e) {
        toast(sc + ": " + e.message, "err");
      }
    }
    if (out.length) {
      try {
        const users = await CM.vk.usersGet(out.map((o) => o.id));
        const byId = new Map(users.map((u) => [u.id, u]));
        out.forEach((o) => {
          const u = byId.get(o.id);
          if (u) {
            o.name = u.first_name + " " + u.last_name;
            o.sex = u.sex === 1 ? "f" : u.sex === 2 ? "m" : null;
          }
        });
      } catch (e) {
        /* имена не критичны */
      }
    }
    rzSetRecipients(out, "Ссылки");
    $("linksText").value = "";
    CM.ui.close();
  }

  /* ---------- Оплаты ---------- */
  const PAY_NAME = /фио|имя|ученик|фамил|name/i;
  const PAY_VK = /vk|вк|ссылк|id|контакт/i;
  const PAY_STATUS = /оплат|статус|paid|status/i;
  function payFromRows(rows, source) {
    if (!rows || rows.length < 2) {
      toast("В таблице слишком мало строк.", "err");
      return;
    }
    const det = CM.parse.detectColumns(rows);
    const h = det.headerRow >= 0 ? rows[det.headerRow] : [];
    let vkIdx = h.findIndex((c) => PAY_VK.test(c));
    let stIdx = h.findIndex((c) => PAY_STATUS.test(c));
    const width = Math.max(...rows.map((r) => r.length));
    if (vkIdx < 0) {
      for (let c = 0; c < width; c++) {
        if (c === det.nameIdx) continue;
        const hits = rows
          .slice(1, 30)
          .filter(
            (r) => CM.parse.parseVk(r[c]).id || CM.parse.parseVk(r[c]).screen,
          ).length;
        if (hits > 3) {
          vkIdx = c;
          break;
        }
      }
    }
    if (stIdx < 0) {
      for (let c = 0; c < width; c++) {
        if (
          rows
            .slice(1, 30)
            .some((r) =>
              /оплач|жд[её]т|ожидает|не оплач|долг/i.test(r[c] || ""),
            )
        ) {
          stIdx = c;
          break;
        }
      }
    }
    const start = det.headerRow >= 0 ? det.headerRow + 1 : 0;
    const out = [];
    for (let i = start; i < rows.length; i++) {
      const r = rows[i];
      const name = (r[det.nameIdx] || "").trim();
      if (!name) continue;
      const vkRaw = vkIdx >= 0 ? (r[vkIdx] || "").trim() : "";
      const p = CM.parse.parseVk(vkRaw);
      const stTxt = stIdx >= 0 ? r[stIdx] || "" : "";
      const done =
        /оплач|paid|\+|да/i.test(stTxt) &&
        !/не\s*оплач|нет|wait|ожид/i.test(stTxt);
      out.push({
        id: CM.store.nextId(),
        name,
        vk: vkRaw,
        vkId: p.id,
        screen: p.screen,
        sex: CM.tpl.detectSex(name),
        status: done ? "done" : "wait",
        linked: false,
        include: !done && !!p.id,
      });
    }
    S.pay.rows = out;
    $("payFileStatus").textContent =
      source +
      ": распознано " +
      out.length +
      " строк. Столбцы: имя «" +
      (h[det.nameIdx] || "A") +
      "», VK «" +
      (vkIdx >= 0 ? h[vkIdx] || "?" : "не найден") +
      "», статус «" +
      (stIdx >= 0 ? h[stIdx] || "?" : "не найден") +
      "».";
    CM.ui.renderPayTable();
    toast("Таблица оплат: " + out.length + " учеников", "ok");
  }
  async function payMatch() {
    try {
      if (!S.vk.dialogs.length) {
        toast("Загружаю диалоги группы…");
        S.vk.dialogs = await CM.vk.loadDialogs();
      }
      const dlg = new Set(S.vk.dialogs.map((d) => d.id));
      let resolved = 0;
      for (const r of S.pay.rows) {
        if (!r.vkId && r.screen) {
          try {
            r.vkId = await CM.vk.resolveScreen(r.screen);
            if (r.vkId) resolved++;
          } catch (e) {}
        }
        r.linked = !!(r.vkId && dlg.has(r.vkId));
        if (!r.vkId) r.include = false;
      }
      CM.ui.renderPayTable();
      const ok = S.pay.rows.filter((r) => r.linked).length;
      toast(
        "Сверка: " +
          ok +
          " диалогов найдено" +
          (resolved ? ", " + resolved + " ID распознано по ссылкам" : ""),
        "ok",
      );
    } catch (e) {
      toast(e.message, "err");
    }
  }
  function payItems() {
    return S.pay.rows
      .filter((r) => r.include && r.vkId)
      .map((r) => ({ name: r.name, peer: r.vkId, text: CM.ui.payTextFor(r) }));
  }

  /* ---------- Имена из ВК ---------- */
  async function vkNames() {
    const ids = [];
    S.students.forEach((s) => {
      const p = CM.parse.parseVk(s.vk);
      if (p.id) {
        s.vkId = p.id;
        ids.push(p.id);
      }
    });
    if (!ids.length) {
      toast("Ни у одного ученика нет числового VK ID.", "warn");
      return;
    }
    try {
      const users = await CM.vk.usersGet([...new Set(ids)]);
      const byId = new Map(users.map((u) => [u.id, u]));
      let n = 0;
      S.students.forEach((s) => {
        const u = s.vkId && byId.get(s.vkId);
        if (u) {
          s.name = u.first_name + " " + u.last_name;
          if (u.sex) s.sex = u.sex === 1 ? "f" : "m";
          n++;
        }
      });
      CM.parse.recalc();
      CM.ui.renderTable();
      CM.store.persistBlock();
      toast("Имена обновлены из ВК: " + n, "ok");
    } catch (e) {
      toast(e.message, "err");
    }
  }

  /* ---------- События ---------- */
  function bindEvents() {
    // Вкладки
    $("tabs").addEventListener("click", (e) => {
      const b = e.target.closest("button[data-view]");
      if (!b) return;
      document
        .querySelectorAll("#tabs button")
        .forEach((x) => x.classList.toggle("on", x === b));
      document
        .querySelectorAll(".view")
        .forEach((v) =>
          v.classList.toggle("on", v.id === "view-" + b.dataset.view),
        );
      window.scrollTo({ top: 0, behavior: "smooth" });
    });

    // Пол куратора
    $("curatorGender").addEventListener("click", (e) => {
      const b = e.target.closest("button[data-g]");
      if (!b) return;
      S.gender = b.dataset.g;
      CM.store.save("gender", S.gender);
      CM.ui.renderHeader();
      CM.ui.updateRzPreview();
      CM.ui.renderPayPreview();
    });

    // Ключ ВК
    $("tokenEye").addEventListener("click", () => {
      const i = $("tokenInput");
      i.type = i.type === "password" ? "text" : "password";
    });
    $("tokenSave").addEventListener("click", () => {
      S.token = $("tokenInput").value.trim();
      CM.store.save("token", S.token);
      S.vk.connected = false;
      CM.ui.renderHeader();
      toast(
        S.token
          ? "Ключ сохранён в браузере. Нажми «Проверить связь». "
          : "Ключ очищен.",
        "ok",
      );
    });
    $("tokenCheck").addEventListener("click", async () => {
      S.token = $("tokenInput").value.trim();
      CM.store.save("token", S.token);
      try {
        const g = await CM.vk.checkToken();
        CM.ui.renderHeader();
        $("tokenHint").textContent =
          "✓ Подключено: «" +
          g.name +
          "» (id" +
          g.id +
          "). Сообщения доступны.";
        toast("Связь с группой «" + g.name + "» установлена ⚡", "ok");
      } catch (e) {
        S.vk.connected = false;
        CM.ui.renderHeader();
        $("tokenHint").textContent = "✗ " + e.message;
        toast(e.message, "err");
      }
    });

    // Блоки
    $("blockGrid").addEventListener("click", (e) => {
      const b = e.target.closest("button[data-block]");
      if (b && +b.dataset.block !== S.block) selectBlock(+b.dataset.block);
    });

    // Пороги
    $("strongRange").addEventListener("input", (e) => {
      S.strong = +e.target.value;
      $("strongVal").textContent = S.strong;
      CM.store.save("strong", S.strong);
      CM.parse.recalc();
      CM.ui.renderTable();
    });
    $("weakRange").addEventListener("input", (e) => {
      S.weak = +e.target.value;
      $("weakVal").textContent = S.weak;
      CM.store.save("weak", S.weak);
      CM.parse.recalc();
      CM.ui.renderTable();
    });

    // Слоты: вставка, файлы, drag-drop, маппинг
    const slotsBox = $("slots");
    slotsBox.addEventListener("paste", (e) => {
      const ta = e.target.closest("textarea[data-role=paste]");
      if (!ta) return;
      e.preventDefault();
      const text = (e.clipboardData || window.clipboardData).getData("text");
      const key = ta.closest(".slot").dataset.slot;
      loadSlotRows(key, CM.parse.splitTable(text), "вставка Ctrl+V");
    });
    slotsBox.addEventListener("change", (e) => {
      const card = e.target.closest(".slot");
      if (!card) return;
      const key = card.dataset.slot,
        slot = S.slots[key];
      if (e.target.matches("input[type=file]") && e.target.files[0]) {
        loadSlotFile(key, e.target.files[0]);
        e.target.value = "";
      } else if (e.target.matches("[data-role=mapName]")) {
        slot.nameIdx = +e.target.value;
        CM.parse.extract(slot);
        CM.ui.refreshSlotCard(key);
        CM.store.persistBlock();
      } else if (e.target.matches("[data-role=mapScore]")) {
        slot.scoreIdx = +e.target.value;
        CM.parse.extract(slot);
        CM.ui.refreshSlotCard(key);
        CM.store.persistBlock();
      } else if (e.target.matches("[data-role=mode]")) {
        slot.mode = e.target.value;
        CM.parse.extract(slot);
        CM.ui.refreshSlotCard(key);
        CM.parse.recalc();
        CM.ui.renderTable();
        CM.store.persistBlock();
      }
    });
    slotsBox.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-act=clear]");
      if (!b) return;
      const key = b.closest(".slot").dataset.slot;
      S.slots[key] = CM.store.emptySlots(S.block)[key];
      CM.ui.renderSlots();
      CM.store.persistBlock();
    });
    slotsBox.addEventListener("dragover", (e) => {
      const card = e.target.closest(".slot");
      if (card) {
        e.preventDefault();
        card.classList.add("drag");
      }
    });
    slotsBox.addEventListener("dragleave", (e) => {
      const card = e.target.closest(".slot");
      if (card) card.classList.remove("drag");
    });
    slotsBox.addEventListener("drop", (e) => {
      const card = e.target.closest(".slot");
      if (!card) return;
      e.preventDefault();
      card.classList.remove("drag");
      const f = e.dataTransfer.files[0];
      if (f) loadSlotFile(card.dataset.slot, f);
    });

    $("analyzeBtn").addEventListener("click", analyze);
    $("lostFilterBtn").addEventListener("click", () => {
      S.filter = "lost";
      CM.ui.renderTable();
      $("tableSection").scrollIntoView({ behavior: "smooth" });
    });

    // Таблица: поиск, сортировка, фильтры
    $("searchInput").addEventListener("input", (e) => {
      S.query = e.target.value;
      CM.ui.renderTable();
    });
    $("sortSelect").addEventListener("change", (e) => {
      S.sort = e.target.value;
      CM.ui.renderTable();
    });
    $("filterChips").addEventListener("click", (e) => {
      const b = e.target.closest("button[data-filter]");
      if (b) {
        S.filter = b.dataset.filter;
        CM.ui.renderTable();
      }
    });

    // Таблица: инлайн-правки
    $("studentBody").addEventListener("change", (e) => {
      const tr = e.target.closest("tr[data-id]");
      if (!tr) return;
      const s = S.students.find((x) => x.id === tr.dataset.id);
      if (!s) return;
      const f = e.target.dataset.f;
      if (f === "include") s.include = e.target.checked;
      else if (f === "name") s.name = e.target.value.trim() || s.name;
      else if (f === "vk") {
        s.vk = e.target.value.trim();
        s.vkId = CM.parse.parseVk(s.vk).id;
      } else if (f === "debts")
        s.debts = Math.max(0, parseInt(e.target.value, 10) || 0);
      else if (f === "isNew") s.isNew = e.target.checked;
      else if (f === "catOverride") s.catOverride = e.target.value;
      else if (f === "raw") {
        const key = e.target.dataset.slot;
        const parsed = CM.scale.parseCell(e.target.value);
        s.raw[key] = parsed ? parsed.v : null;
        s.hint[key] = parsed ? parsed.hint : null;
        s.lost =
          s.raw.cur == null && (s.raw.entry != null || s.raw.prev != null);
      }
      CM.parse.recalc();
      CM.ui.refreshRow(tr, s);
      CM.store.persistBlock();
      CM.ui.refreshConsoles();
    });
    $("studentBody").addEventListener("click", (e) => {
      const b = e.target.closest("button[data-act=del]");
      if (!b) return;
      const tr = b.closest("tr[data-id]");
      const idx = S.students.findIndex((x) => x.id === tr.dataset.id);
      if (idx < 0) return;
      const removed = S.students.splice(idx, 1)[0];
      const gen = S.generated[removed.id];
      delete S.generated[removed.id];
      CM.ui.renderTable();
      CM.ui.renderCards();
      CM.store.persistBlock();
      toast("Ученик «" + removed.name + "» удалён", "warn", {
        label: "Вернуть",
        fn: () => {
          S.students.splice(idx, 0, removed);
          if (gen != null) S.generated[removed.id] = gen;
          CM.parse.recalc();
          CM.ui.renderTable();
          CM.ui.renderCards();
          CM.store.persistBlock();
        },
      });
    });

    $("vkNamesBtn").addEventListener("click", vkNames);
    $("newbieAutoBtn").addEventListener("click", () => {
      if (S.block === 1) {
        toast(
          "В блоке 1 все ученики новые — используй галочку 🆕 вручную.",
          "warn",
        );
        return;
      }
      let n = 0;
      S.students.forEach((s) => {
        if (
          s.raw.cur != null &&
          s.raw.entry == null &&
          s.raw.prev == null &&
          !s.isNew
        ) {
          s.isNew = true;
          n++;
        }
      });
      CM.parse.recalc();
      CM.ui.renderTable();
      CM.store.persistBlock();
      toast(
        n ? "Отмечено новеньких: " + n + " 🆕" : "Новых совпадений не найдено.",
        n ? "ok" : "warn",
      );
    });

    // Добавить ученика
    $("addStudentBtn").addEventListener("click", () => {
      const slots = CM.blocks.slotsFor(S.block);
      $("addScores").innerHTML = slots
        .map(
          (sl) =>
            '<label class="field">Балл · Блок ' +
            sl.num +
            " (" +
            sl.role +
            ')<input type="number" min="0" max="100" data-slot="' +
            sl.key +
            '" placeholder="—"></label>',
        )
        .join("");
      $("addCategory").innerHTML =
        '<option value="auto">⚡ Автоматически по баллам</option>' +
        Object.keys(CM.tpl.CATS)
          .map(
            (k) =>
              '<option value="' +
              k +
              '">' +
              CM.tpl.CATS[k].emoji +
              " " +
              CM.tpl.CATS[k].label +
              "</option>",
          )
          .join("");
      CM.ui.open("modal-add");
    });
    $("addSave").addEventListener("click", () => {
      const name = $("addName").value.trim();
      if (!name) {
        toast("Впиши имя ученика.", "warn");
        return;
      }
      const s = {
        id: CM.store.nextId(),
        name,
        vk: $("addVk").value.trim(),
        vkId: CM.parse.parseVk($("addVk").value).id,
        sex:
          $("addSex").value === "auto"
            ? CM.tpl.detectSex(name)
            : $("addSex").value,
        debts: Math.max(0, parseInt($("addDebts").value, 10) || 0),
        isNew: $("addNew").checked,
        catOverride: $("addCategory").value,
        include: true,
        raw: { entry: null, prev: null, cur: null },
        hint: { entry: null, prev: null, cur: null },
      };
      $("addScores")
        .querySelectorAll("input[data-slot]")
        .forEach((inp) => {
          const v = parseFloat(inp.value);
          if (Number.isFinite(v)) s.raw[inp.dataset.slot] = v;
        });
      s.lost = s.raw.cur == null && (s.raw.entry != null || s.raw.prev != null);
      if (s.lost) s.include = false;
      S.students.push(s);
      CM.parse.recalc();
      CM.ui.renderTable();
      CM.store.persistBlock();
      $("addName").value = "";
      $("addVk").value = "";
      CM.ui.close();
      toast("Ученик «" + name + "» добавлен", "ok");
    });

    // Генерация и карточки
    $("dimToggle").addEventListener("change", (e) => {
      S.dim = e.target.checked;
    });
    $("generateBtn").addEventListener("click", generate);
    $("regenAllBtn").addEventListener("click", generate);
    $("copyAllBtn").addEventListener("click", async () => {
      const items = motivateItems();
      if (!items.length) {
        toast("Нет сгенерированных сообщений.", "warn");
        return;
      }
      const ok = await CM.ui.copyText(
        items.map((i) => "— " + i.name + " —\n" + i.text).join("\n\n"),
      );
      toast(
        ok
          ? "Скопировано сообщений: " + items.length
          : "Не удалось скопировать",
        ok ? "ok" : "err",
      );
    });
    $("cardsGrid").addEventListener("input", (e) => {
      if (e.target.dataset.f === "text") {
        const id = e.target.closest(".card").dataset.id;
        S.generated[id] = e.target.value;
        CM.store.persistBlock();
        CM.ui.refreshConsoles();
      }
    });
    $("cardsGrid").addEventListener("click", async (e) => {
      const b = e.target.closest("button[data-act]");
      if (!b) return;
      const card = b.closest(".card");
      const s = S.students.find((x) => x.id === card.dataset.id);
      if (!s) return;
      const act = b.dataset.act;
      if (act === "copy") {
        const ok = await CM.ui.copyText(S.generated[s.id] || "");
        b.textContent = ok ? "✓ Скопировано" : "✗ Ошибка";
        setTimeout(() => {
          b.textContent = "📋 Копировать";
        }, 1600);
      } else if (act === "regen") {
        S.generated[s.id] = CM.tpl.render(
          CM.store.getTpl(S.block, s.cat),
          CM.tpl.ctxFor(s, { dim: S.dim }),
        );
        card.querySelector("textarea").value = S.generated[s.id];
        CM.store.persistBlock();
        CM.ui.refreshConsoles();
      } else if (act === "sex") {
        s.sex = (s.sex || CM.tpl.detectSex(s.name) || "m") === "f" ? "m" : "f";
        b.textContent = s.sex === "f" ? "♀" : "♂";
        S.generated[s.id] = CM.tpl.render(
          CM.store.getTpl(S.block, s.cat),
          CM.tpl.ctxFor(s, { dim: S.dim }),
        );
        card.querySelector("textarea").value = S.generated[s.id];
        CM.store.persistBlock();
      } else if (act === "send") {
        if (!CM.vk.ready()) {
          toast("Сначала подключи ключ ВК.", "err");
          return;
        }
        b.disabled = true;
        b.textContent = "⏳…";
        try {
          const peer = await CM.vk.peerId({ peer: s.vkId, vkRaw: s.vk });
          if (!peer) throw new Error("нет VK ID");
          const photo = CM.vk.parsePhoto(
            document.querySelector("#consoleMotivate [data-role=photo]").value,
          );
          await CM.vk.sendOne(peer, S.generated[s.id], photo || "");
          b.textContent = "✓ Отправлено";
          CM.ui.consoles.consoleMotivate.log(
            "✓ " + s.name + " — отправлено вручную",
            "ok",
          );
        } catch (err) {
          b.textContent = "✗ Ошибка";
          CM.ui.consoles.consoleMotivate.log(
            "✗ " + s.name + ": " + err.message,
            "err",
          );
          toast(err.message, "err");
        }
        setTimeout(() => {
          b.disabled = false;
          b.textContent = "🚀 Отправить";
        }, 2200);
      }
    });

    // Сброс блока
    $("resetBlockBtn").addEventListener("click", () => {
      CM.ui.confirm(
        "Сбросить все данные блока " +
          S.block +
          "? Таблицы, ученики и сообщения будут очищены (можно вернуть сразу после удаления).",
        () => {
          const backup = {
            slots: S.slots,
            students: S.students,
            generated: S.generated,
          };
          S.slots = CM.store.emptySlots(S.block);
          S.students = [];
          S.generated = {};
          CM.ui.renderSlots();
          CM.ui.renderHead();
          CM.ui.renderTable();
          CM.ui.renderCards();
          CM.store.persistBlock();
          CM.ui.close();
          toast("Блок " + S.block + " очищен", "warn", {
            label: "Вернуть",
            fn: () => {
              S.slots = backup.slots;
              S.students = backup.students;
              S.generated = backup.generated;
              CM.parse.recalc();
              CM.ui.renderSlots();
              CM.ui.renderHead();
              CM.ui.renderTable();
              CM.ui.renderCards();
              CM.store.persistBlock();
            },
          });
        },
      );
    });

    // Шкала
    $("scaleBtn").addEventListener("click", () => {
      CM.ui.renderScaleModal();
      CM.ui.open("modal-scale");
    });
    $("scaleCheck").addEventListener("input", CM.ui.updateScaleCheck);
    $("scaleSave").addEventListener("click", () => {
      const arr = CM.state.scale.slice();
      $("scaleTable")
        .querySelectorAll("input[data-p]")
        .forEach((inp) => {
          arr[+inp.dataset.p] = parseInt(inp.value, 10) || 0;
        });
      if (!CM.scale.valid(arr)) {
        toast(
          "Шкала невалидна: нужно 33 значения 0–100, неубывающие, последний = 100.",
          "err",
        );
        return;
      }
      S.scale = arr;
      CM.store.save("scale", arr);
      CM.parse.recalc();
      CM.ui.renderTable();
      CM.ui.renderGuideScale();
      CM.ui.close();
      toast("Шкала применена — все баллы пересчитаны 📐", "ok");
    });
    $("scaleReset").addEventListener("click", () => {
      S.scale = CM.scale.default();
      CM.store.save("scale", S.scale);
      CM.ui.renderScaleModal();
      CM.parse.recalc();
      CM.ui.renderTable();
      CM.ui.renderGuideScale();
      toast("Возвращена официальная шкала (ред. 2024–2025)", "ok");
    });
    $("scaleExport").addEventListener("click", () =>
      downloadJSON("scale-profile-math.json", {
        description: "Шкала перевода, профильная математика ЕГЭ",
        scale: S.scale,
      }),
    );
    $("scaleImport").addEventListener("change", async (e) => {
      const f = e.target.files[0];
      e.target.value = "";
      if (!f) return;
      try {
        const data = JSON.parse(await f.text());
        const arr = Array.isArray(data) ? data : data.scale;
        if (!CM.scale.valid(arr)) throw new Error("невалидный формат");
        S.scale = arr;
        CM.store.save("scale", arr);
        CM.ui.renderScaleModal();
        CM.parse.recalc();
        CM.ui.renderTable();
        CM.ui.renderGuideScale();
        toast("Шкала загружена из файла", "ok");
      } catch (err) {
        toast("Не удалось загрузить шкалу: " + err.message, "err");
      }
    });

    // Шаблоны
    $("tplBtn").addEventListener("click", () => {
      CM.ui.renderTplModal();
      CM.ui.open("modal-templates");
    });
    $("tplTabs").addEventListener("click", (e) => {
      const b = e.target.closest("button[data-cat]");
      if (!b) return;
      CM.ui.setTplCat(b.dataset.cat);
      CM.ui.renderTplModal();
    });
    $("tplTextarea").addEventListener("input", (e) => {
      CM.store.setTpl(S.block, CM.ui.getTplCat(), e.target.value);
      CM.ui.updateTplPreview();
    });
    $("tplReset").addEventListener("click", () => {
      CM.store.resetTpl(S.block);
      CM.ui.renderTplModal();
      toast("Шаблоны блока " + S.block + " сброшены к эталону", "ok");
    });
    $("tplExport").addEventListener("click", () => {
      const out = {};
      Object.keys(CM.tpl.CATS).forEach((k) => {
        out[k] = CM.store.getTpl(S.block, k);
      });
      downloadJSON("templates-block-" + S.block + ".json", {
        block: S.block,
        templates: out,
      });
    });
    $("tplImport").addEventListener("change", async (e) => {
      const f = e.target.files[0];
      e.target.value = "";
      if (!f) return;
      try {
        const data = JSON.parse(await f.text());
        const t = data.templates || data;
        let n = 0;
        Object.keys(CM.tpl.CATS).forEach((k) => {
          if (typeof t[k] === "string") {
            CM.store.setTpl(S.block, k, t[k]);
            n++;
          }
        });
        if (!n) throw new Error("не найдены шаблоны категорий");
        CM.ui.renderTplModal();
        toast("Загружено шаблонов: " + n + " (блок " + S.block + ")", "ok");
      } catch (err) {
        toast("Ошибка импорта: " + err.message, "err");
      }
    });

    // Красная зона
    $("rzDialogs").addEventListener("click", rzLoadDialogs);
    $("rzMembers").addEventListener("click", rzLoadMembers);
    $("rzPaste").addEventListener("click", () => CM.ui.open("modal-links"));
    $("linksAdd").addEventListener("click", addLinks);
    $("rzSearch").addEventListener("input", CM.ui.renderRzList);
    $("rzSelectAll").addEventListener("click", () => {
      S.rz.recipients.forEach((r) => (r.include = true));
      CM.ui.renderRzList();
    });
    $("rzClear").addEventListener("click", () => {
      S.rz.recipients = [];
      CM.ui.renderRzList();
    });
    $("rzList").addEventListener("change", (e) => {
      const id = +e.target.dataset.id;
      const r = S.rz.recipients.find((x) => x.id === id);
      if (r) {
        r.include = e.target.checked;
        CM.ui.updateRzCount();
      }
    });
    $("rzText").addEventListener("input", (e) => {
      S.rz.text = e.target.value;
      CM.store.save("rz.text", S.rz.text);
      CM.ui.updateRzPreview();
      CM.ui.refreshConsoles();
    });
    $("rzTags").addEventListener("click", (e) => {
      const b = e.target.closest("button[data-tag]");
      if (!b) return;
      insertTag($("rzText"), b.dataset.tag);
      S.rz.text = $("rzText").value;
      CM.store.save("rz.text", S.rz.text);
      CM.ui.updateRzPreview();
    });

    // Оплаты
    $("payDrop").addEventListener("click", () => $("payFile").click());
    $("payFile").addEventListener("change", async (e) => {
      const f = e.target.files[0];
      e.target.value = "";
      if (!f) return;
      try {
        payFromRows(await CM.parse.fromFile(f), f.name);
      } catch (err) {
        toast(err.message, "err");
      }
    });
    $("payDrop").addEventListener("dragover", (e) => {
      e.preventDefault();
      $("payDrop").classList.add("drag");
    });
    $("payDrop").addEventListener("dragleave", () =>
      $("payDrop").classList.remove("drag"),
    );
    $("payDrop").addEventListener("drop", async (e) => {
      e.preventDefault();
      $("payDrop").classList.remove("drag");
      const f = e.dataTransfer.files[0];
      if (f) {
        try {
          payFromRows(await CM.parse.fromFile(f), f.name);
        } catch (err) {
          toast(err.message, "err");
        }
      }
    });
    $("payPaste").addEventListener("paste", (e) => {
      e.preventDefault();
      const text = (e.clipboardData || window.clipboardData).getData("text");
      payFromRows(CM.parse.splitTable(text), "вставка Ctrl+V");
    });
    $("payClear").addEventListener("click", () => {
      S.pay.rows = [];
      $("payFileStatus").textContent = "Файл не выбран.";
      $("payPreview").innerHTML = "";
      CM.ui.renderPayTable();
    });
    $("payMatchBtn").addEventListener("click", payMatch);
    $("payNamesBtn").addEventListener("click", async () => {
      const ids = S.pay.rows.filter((r) => r.vkId).map((r) => r.vkId);
      if (!ids.length) {
        toast("Нет числовых VK ID — сначала запусти сверку.", "warn");
        return;
      }
      try {
        const users = await CM.vk.usersGet([...new Set(ids)]);
        const byId = new Map(users.map((u) => [u.id, u]));
        S.pay.rows.forEach((r) => {
          const u = r.vkId && byId.get(r.vkId);
          if (u) {
            r.name = u.first_name + " " + u.last_name;
            if (u.sex) r.sex = u.sex === 1 ? "f" : "m";
          }
        });
        CM.ui.renderPayTable();
        toast("Имена обновлены из ВК", "ok");
      } catch (e) {
        toast(e.message, "err");
      }
    });
    $("payErrFilter").addEventListener("click", () => {
      S.pay.filter = "err";
      CM.ui.renderPayTable();
    });
    $("payFilters").addEventListener("click", (e) => {
      const b = e.target.closest("button[data-filter]");
      if (b) {
        S.pay.filter = b.dataset.filter;
        CM.ui.renderPayTable();
      }
    });
    $("payChkAll").addEventListener("change", (e) => {
      S.pay.rows.forEach((r) => {
        if (CM.ui.payMatch(r, S.pay.filter))
          r.include = e.target.checked && !!r.vkId;
      });
      CM.ui.renderPayTable();
    });
    $("payBody").addEventListener("change", (e) => {
      const tr = e.target.closest("tr[data-id]");
      if (!tr) return;
      const r = S.pay.rows.find((x) => x.id === tr.dataset.id);
      if (!r) return;
      const f = e.target.dataset.f;
      if (f === "include") r.include = e.target.checked;
      else if (f === "name") r.name = e.target.value.trim() || r.name;
      else if (f === "vk") {
        r.vk = e.target.value.trim();
        const p = CM.parse.parseVk(r.vk);
        r.vkId = p.id;
        r.screen = p.screen;
        r.linked = false;
        if (!r.vkId && !r.screen) r.include = false;
      } else if (f === "status") r.status = e.target.value;
      CM.ui.renderPayTable();
    });
    $("payBody").addEventListener("click", (e) => {
      const b = e.target.closest("button[data-act=del]");
      if (!b) return;
      const id = b.closest("tr").dataset.id;
      const idx = S.pay.rows.findIndex((x) => x.id === id);
      if (idx < 0) return;
      const removed = S.pay.rows.splice(idx, 1)[0];
      CM.ui.renderPayTable();
      toast("Строка «" + removed.name + "» удалена", "warn", {
        label: "Вернуть",
        fn: () => {
          S.pay.rows.splice(idx, 0, removed);
          CM.ui.renderPayTable();
        },
      });
    });
    $("payText").addEventListener("input", (e) => {
      S.pay.text = e.target.value;
      CM.store.save("pay.text", S.pay.text);
      CM.ui.renderPayPreview();
      CM.ui.refreshConsoles();
    });
    $("payResetText").addEventListener("click", () => {
      S.pay.text =
        "{имя}, привет! Напоминаю про оплату следующего блока курса. Ты {умница|красавчик}, результаты растут — не хочу, чтобы доступ прервался. Реквизиты на картинке 📎 Если уже {оплатила|оплатил} — просто скинь чек, и я всё отмечу. Спасибо!";
      $("payText").value = S.pay.text;
      CM.store.save("pay.text", S.pay.text);
      CM.ui.renderPayPreview();
    });
    $("payTags").addEventListener("click", (e) => {
      const b = e.target.closest("button[data-tag]");
      if (!b) return;
      insertTag($("payText"), b.dataset.tag);
      S.pay.text = $("payText").value;
      CM.store.save("pay.text", S.pay.text);
      CM.ui.renderPayPreview();
    });
    $("payBuildBtn").addEventListener("click", () => {
      CM.ui.renderPayPreview();
      const n = S.pay.rows.filter((r) => r.include && r.vkId).length;
      toast(
        n
          ? "Предпросмотр собран: " + n + " получателей"
          : "Нет выбранных строк с VK ID",
        n ? "ok" : "warn",
      );
    });

    // Участники (модалка вызывается из красной зоны через подписчиков)
    $("membersLoad").addEventListener("click", async () => {
      try {
        S.vk.members = await CM.vk.loadMembers();
        CM.store.save("members", S.vk.members);
        $("membersCount").textContent = S.vk.members.length;
        $("membersText").value = S.vk.members
          .map((m) => m.name + " id" + m.id)
          .join("\n");
        toast("Участники загружены: " + S.vk.members.length, "ok");
      } catch (e) {
        toast(e.message, "err");
      }
    });
    $("membersSave").addEventListener("click", () => {
      const lines = $("membersText")
        .value.split("\n")
        .map((l) => l.trim())
        .filter(Boolean);
      const out = [];
      lines.forEach((l) => {
        const p = CM.parse.parseVk(l);
        const name =
          l
            .replace(/(?:https?:\/\/)?vk\.com\/\S+/gi, "")
            .replace(/\bid\d+\b/gi, "")
            .trim() || "id" + (p.id || "?");
        if (p.id) out.push({ id: p.id, name, sex: CM.tpl.detectSex(name) });
      });
      if (out.length) {
        S.vk.members = out;
        CM.store.save("members", out);
        $("membersCount").textContent = out.length;
        toast("Сохранено участников: " + out.length, "ok");
        CM.ui.close();
      } else toast("Не распознано ни одного ID.", "err");
    });

    // Модалки: закрытие
    $("scrim").addEventListener("click", CM.ui.close);
    document
      .querySelectorAll("[data-close]")
      .forEach((b) => b.addEventListener("click", CM.ui.close));
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") CM.ui.close();
    });
    $("confirmOk").addEventListener("click", () => {
      const cb = CM.ui.getConfirmCb();
      if (cb) cb();
    });
  }

  function insertTag(ta, tag) {
    const start = ta.selectionStart || ta.value.length;
    ta.value =
      ta.value.slice(0, start) + tag + ta.value.slice(ta.selectionEnd || start);
    ta.focus();
    ta.selectionStart = ta.selectionEnd = start + tag.length;
  }

  function downloadJSON(name, data) {
    const blob = new Blob([JSON.stringify(data, null, 2)], {
      type: "application/json",
    });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  }

  /* ---------- Появление секций и параллакс ---------- */
  function setupReveal() {
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((en) => {
          if (en.isIntersecting) {
            en.target.classList.add("in");
            io.unobserve(en.target);
          }
        });
      },
      { threshold: 0.08 },
    );
    document.querySelectorAll(".reveal").forEach((el) => io.observe(el));
  }
  function setupParallax() {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const glyphs = [...document.querySelectorAll(".glyphs span")];
    let ticking = false;
    window.addEventListener(
      "scroll",
      () => {
        if (ticking) return;
        ticking = true;
        requestAnimationFrame(() => {
          const y = window.scrollY;
          glyphs.forEach((g) => {
            g.style.transform =
              "translate3d(0," + -y * parseFloat(g.dataset.depth) + "px,0)";
          });
          ticking = false;
        });
      },
      { passive: true },
    );
  }

  document.addEventListener("DOMContentLoaded", init);
})();
