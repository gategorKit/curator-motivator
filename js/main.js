/* События и пайплайн: импорт ЛК, анализ, генерация, рассылки, очистки. */
(function () {
  const CM = window.CM;
  const S = CM.state;
  const { $, toast } = CM.ui;

  function init() {
    $("tokenInput").value = S.token;
    $("strongRange").value = S.strong;
    $("strongVal").textContent = S.strong;
    $("weakRange").value = S.weak;
    $("weakVal").textContent = S.weak;
    $("sortSelect").value = S.sort;
    $("dimToggle").checked = S.dim;
    $("lkCmd").textContent = CM.lk.COMMAND;
    $("lkBook").textContent = CM.lk.BOOKMARKLET;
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
    CM.ui.initSheets();
    setupReveal();
    setupParallax();
    CM.ui.updateNavBadges();
    if (S.token) CM.ui.renderHeader();
    CM.ui.onBreakpoint(() => {
      CM.ui.renderTable();
      CM.ui.renderPayTable();
      CM.ui.renderCards();
    });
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
    CM.ui.renderTable();
    CM.ui.renderCards();
    CM.ui.updateRzPreview();
    if (!first)
      toast(
        "Блок " +
          n +
          ": слоты " +
          CM.blocks
            .slotsFor(n)
            .map((s) => s.num)
            .join(" → "),
        "ok",
      );
  }

  /* ---------- Импорт ---------- */
  function applyImport(key, payload, source) {
    const slot = S.slots[key];
    if (payload.lk) {
      slot.lk = payload.lk;
      slot.rows = null;
      slot.lessonIdx = CM.lk.defaultLesson(payload.lk, key);
      CM.parse.extract(slot);
      CM.ui.renderSlots();
      CM.store.persistBlock();
      const l =
        slot.lessonIdx >= 0 ? payload.lk.lessons[slot.lessonIdx].title : null;
      toast(
        "ЛК (" +
          payload.lk.source +
          "): " +
          payload.lk.students.length +
          " учеников, " +
          payload.lk.lessons.length +
          " колонок" +
          (l ? ". Колонка: " + l : ""),
        "ok",
      );
      if (slot.lessonIdx < 0)
        toast(
          payload.lk.source === "raw" && payload.lk.mismatch > 0
            ? "Обычная текстовая копия потеряла границы колонок. Используй 🧩 команду для точного экспорта пробника."
            : "Пробник не найден автоматически — выбери колонку результата в списке слота.",
          "warn",
        );
      if (payload.lk.mismatch > 0)
        toast(
          payload.lk.mismatch +
            " строк выровнены с допущением. Надёжнее — 🧩 команда (она сама скроллит ЛК).",
          "warn",
        );
      else if (payload.lk.source === "raw")
        toast(
          "Сырой текст разобран. Если цифры выглядят странно — используй 🧩 команду.",
          "warn",
        );
    } else {
      const rows = payload.rows;
      if (!rows || rows.length < 2) {
        toast("В таблице слишком мало строк.", "err");
        return;
      }
      const det = CM.parse.detectColumns(rows, key, S.block);
      const start = det.headerRow >= 0 ? det.headerRow + 1 : 0;
      if (CM.parse.dateNameRatio(rows, det.nameIdx, start) > 0.3) {
        toast(
          "Таблица порвалась на строки (имена = даты). Используй 🧩 команду или Ctrl+V прямо с сайта ЛК.",
          "err",
        );
        return;
      }
      slot.lk = null;
      slot.rows = rows;
      slot.headerRow = det.headerRow;
      slot.hasHeader = det.headerRow >= 0;
      slot.nameIdx = det.nameIdx;
      slot.scoreIdx = det.scoreIdx;
      slot.vkIdx = det.vkIdx;
      slot.headers = det.headers || [];
      slot.parseVersion = CM.parse.VERSION;
      slot.secondaryHint = det.secondaryHint;
      CM.parse.extract(slot);
      CM.ui.renderSlots();
      CM.store.persistBlock();
      toast(
        "Слот «" +
          key +
          "»: " +
          slot.list.length +
          " учеников (" +
          source +
          ")",
        "ok",
      );
    }
  }

  function handlePaste(key, text, html) {
    const rows = CM.parse.splitTable(text);
    const lk = CM.lk.detect(text, html, rows);
    if (lk) applyImport(key, { lk }, "ЛК");
    else applyImport(key, { rows }, "вставка");
  }

  async function loadSlotFile(key, file) {
    try {
      toast("Читаю файл…");
      const rows = await CM.parse.fromFile(file);
      const lk = CM.lk.detect(
        rows.map((r) => r.join("\t")).join("\n"),
        null,
        rows,
      );
      if (lk) applyImport(key, { lk }, file.name);
      else applyImport(key, { rows }, file.name);
    } catch (e) {
      toast(e.message, "err");
    }
  }

  /* ---------- Анализ / генерация ---------- */
  function analyze() {
    const cur = S.slots.cur;
    if (!cur || (!cur.lk && !cur.rows)) {
      toast("Сначала загрузи текущий блок.", "warn");
      return;
    }
    if (cur.lk && cur.lessonIdx < 0) {
      toast("В текущем слоте выбери урок-пробник в выпадающем списке.", "warn");
      return;
    }
    Object.keys(S.slots).forEach((k) => CM.parse.extract(S.slots[k]));
    if (!cur.list.length) {
      toast("В выбранном уроке нет результатов. Проверь выбор урока.", "warn");
      return;
    }
    S.students = CM.parse.merge(S.slots, S.block, S.students);
    CM.parse.recalc();
    CM.ui.renderTable();
    CM.ui.renderCards();
    CM.store.persistBlock();
    if (S.token && S.students.some(s => s.vkId && !s.nameManual && !s.vkFirstName)) {
      vkNames(true);
    }
    const lost = S.students.filter((s) => s.cat === "lost").length;
    const nw = S.students.filter((s) => s.isNew).length;
    toast(
      "Анализ: " +
        S.students.length +
        " учеников" +
        (lost ? ", " + lost + " потеряшек" : "") +
        (nw ? ", " + nw + " новеньких" : ""),
      "ok",
    );
    CM.ui.haptic(8);
    $("tableSection").scrollIntoView({ behavior: "smooth", block: "start" });
  }
  function generate(silent) {
    const targets = S.students.filter((s) => s.include);
    if (!targets.length) {
      if (!silent) toast("Отметь учеников галочками.", "warn");
      return;
    }
    targets.forEach((s) => {
      S.generated[s.id] = CM.tpl.render(
        CM.store.getTpl(S.block, s.cat),
        CM.tpl.ctxFor(s, { dim: S.dim }),
      );
    });
    Object.keys(S.generated).forEach((id) => {
      if (!targets.find((s) => s.id === id)) delete S.generated[id];
    });
    CM.ui.renderCards();
    CM.store.persistBlock();
    if (!silent) {
      toast("Собрано " + targets.length + " сообщений ✨", "ok");
      CM.ui.haptic(8);
      $("cardsSection").scrollIntoView({ behavior: "smooth", block: "start" });
    }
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

  /* ---------- Долги из ЛК ---------- */
  function debtsFromLk() {
    const cur = S.slots.cur;
    if (!cur || !cur.lk || cur.lessonIdx < 0) {
      toast("Нужен текущий слот с данными ЛК и выбранным уроком.", "warn");
      return;
    }
    const withCells = S.students.filter((s) => s.cellsCur);
    if (!withCells.length) {
      toast("Запусти анализ после ЛК-импорта.", "warn");
      return;
    }
    CM.ui.confirm(
      "Посчитать долги как уроки с прошедшим дедлайном без результата? Внимание: «на проверке» тоже без результата — спорные строки проверь вручную.",
      () => {
        CM.ui.close();
        const now = Date.now();
        let n = 0;
        withCells.forEach((s) => {
          s.debts = s.cellsCur.filter(
            (c) => c.deadline && c.deadline < now && c.pct == null,
          ).length;
          n++;
        });
        CM.parse.recalc();
        CM.ui.renderTable();
        CM.store.persistBlock();
        toast("Долги пересчитаны по дедлайнам: " + n + " учеников 📅", "ok");
      },
    );
  }

  /* ---------- Очистки ---------- */
  function clearStudents() {
    if (!S.students.length) {
      toast("Учеников нет.", "warn");
      return;
    }
    CM.ui.confirm(
      "Очистить учеников, анализ и сообщения блока " +
        S.block +
        "? Таблицы слотов останутся.",
      () => {
        CM.ui.close();
        const backup = { students: S.students, generated: S.generated };
        S.students = [];
        S.generated = {};
        CM.ui.renderTable();
        CM.ui.renderCards();
        CM.store.persistBlock();
        toast("Ученики очищены", "warn", {
          label: "Вернуть",
          fn: () => {
            S.students = backup.students;
            S.generated = backup.generated;
            CM.parse.recalc();
            CM.ui.renderTable();
            CM.ui.renderCards();
            CM.store.persistBlock();
          },
        });
      },
    );
  }
  function clearMsgs() {
    const ids = Object.keys(S.generated);
    if (!ids.length) {
      toast("Сообщений нет.", "warn");
      return;
    }
    const backup = S.generated;
    S.generated = {};
    CM.ui.renderCards();
    CM.store.persistBlock();
    toast("Сообщения очищены (" + ids.length + ")", "warn", {
      label: "Вернуть",
      fn: () => {
        S.generated = backup;
        CM.ui.renderCards();
        CM.store.persistBlock();
      },
    });
  }
  function resetBlockData() {
    const backup = {
      slots: S.slots,
      students: S.students,
      generated: S.generated,
    };
    S.slots = CM.store.emptySlots(S.block);
    S.students = [];
    S.generated = {};
    CM.ui.renderSlots();
    CM.ui.renderTable();
    CM.ui.renderCards();
    CM.store.persistBlock();
    toast("Блок " + S.block + " очищен", "warn", {
      label: "Вернуть",
      fn: () => {
        S.slots = backup.slots;
        S.students = backup.students;
        S.generated = backup.generated;
        CM.parse.recalc();
        CM.ui.renderSlots();
        CM.ui.renderTable();
        CM.ui.renderCards();
        CM.store.persistBlock();
      },
    });
  }

  /* ---------- Правки учеников ---------- */
  function studentChanged(el) {
    const host = el.closest("[data-id]");
    if (!host) return;
    const s = S.students.find((x) => x.id === host.dataset.id);
    if (!s) return;
    const f = el.dataset.f;
    if (f === "include") s.include = el.checked;
    else if (f === "name") {
      s.name = el.value.trim() || s.name;
      s.nameManual = true;
      s.vkFirstName = ""; // ручное имя приоритетнее данных VK
    }
    else if (f === "vk") {
      s.vk = el.value.trim();
      s.vkId = CM.parse.parseVk(s.vk).id;
    } else if (f === "debts")
      s.debts = Math.max(0, parseInt(el.value, 10) || 0);
    else if (f === "isNew") s.isNew = el.checked;
    else if (f === "catOverride") s.catOverride = el.value;
    else if (f === "raw") {
      const key = el.dataset.slot;
      const parsed = CM.scale.parseCell(el.value);
      s.raw[key] = parsed ? parsed.v : null;
      if (!s.present) s.present = { entry: false, prev: false, cur: false };
      s.present[key] = !!parsed || !!s.present[key];
      s.hint[key] = parsed ? parsed.hint : null;
      if (s.pct) s.pct[key] = null; // ручная правка — уже баллы, не проценты
      if (s.status) s.status[key] = ''; // сбрасываем старый статус ЛК при ручной правке
      const curLoaded = !!(S.slots.cur && S.slots.cur.list && S.slots.cur.list.length);
      s.lost = curLoaded && !s.present.cur && (s.present.entry || s.present.prev);
    }
    CM.parse.recalc();
    CM.ui.refreshRow(host, s);
    CM.store.persistBlock();
    CM.ui.refreshConsoles();
  }
  function removeStudent(id) {
    const idx = S.students.findIndex((x) => x.id === id);
    if (idx < 0) return;
    const removed = S.students.splice(idx, 1)[0];
    const gen = S.generated[removed.id];
    delete S.generated[removed.id];
    CM.ui.renderTable();
    CM.ui.renderCards();
    CM.store.persistBlock();
    toast("«" + removed.name + "» удалён", "warn", {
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
    toast(label + ": " + list.length, "ok");
  }
  async function rzLoadDialogs() {
    try {
      toast("Загружаю диалоги…");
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
      toast("Вставь ссылки.", "warn");
      return;
    }
    const out = [];
    const screens = [];
    lines.forEach((l) => {
      const p = CM.parse.parseVk(l);
      if (p.id) out.push({ id: p.id, name: "id" + p.id, sex: null });
      else if (p.screen) screens.push(p.screen);
    });
    for (const sc of screens) {
      try {
        const id = await CM.vk.resolveScreen(sc);
        if (id) out.push({ id, name: sc, sex: null });
      } catch (e) {}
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
      } catch (e) {}
    }
    rzSetRecipients(out, "Ссылки");
    $("linksText").value = "";
    CM.ui.close();
  }

  /* ---------- Оплаты ---------- */
  const PAY_VK = /vk|вк|ссылк|id|контакт/i;
  const PAY_STATUS = /оплат|статус|paid|status/i;
  function payFromRows(rows, source) {
    if (!rows || rows.length < 2) {
      toast("Мало строк.", "err");
      return;
    }
    const det = CM.parse.detectColumns(rows);
    const h = det.headerRow >= 0 ? rows[det.headerRow] : [];
    let vkIdx = h.findIndex((c) => PAY_VK.test(c));
    let stIdx = h.findIndex((c) => PAY_STATUS.test(c));
    const width = Math.max(...rows.map((r) => r.length));
    if (vkIdx < 0)
      for (let c = 0; c < width; c++) {
        if (c === det.nameIdx) continue;
        if (
          rows
            .slice(1, 30)
            .filter(
              (r) => CM.parse.parseVk(r[c]).id || CM.parse.parseVk(r[c]).screen,
            ).length > 3
        ) {
          vkIdx = c;
          break;
        }
      }
    if (stIdx < 0)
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
    const start = det.headerRow >= 0 ? det.headerRow + 1 : 0;
    const out = [];
    for (let i = start; i < rows.length; i++) {
      const r = rows[i];
      const name = (r[det.nameIdx] || "").trim();
      if (!name || CM.lk.isDateName(name)) continue;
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
    $("payFileStatus").textContent = source + ": " + out.length + " строк.";
    CM.ui.renderPayTable();
    toast("Оплаты: " + out.length + " учеников", "ok");
  }
  async function payMatch() {
    try {
      if (!S.vk.dialogs.length) {
        toast("Загружаю диалоги…");
        S.vk.dialogs = await CM.vk.loadDialogs();
      }
      const dlg = new Set(S.vk.dialogs.map((d) => d.id));
      for (const r of S.pay.rows) {
        if (!r.vkId && r.screen) {
          try {
            r.vkId = await CM.vk.resolveScreen(r.screen);
          } catch (e) {}
        }
        r.linked = !!(r.vkId && dlg.has(r.vkId));
        if (!r.vkId) r.include = false;
      }
      CM.ui.renderPayTable();
      toast("Связано: " + S.pay.rows.filter((r) => r.linked).length, "ok");
    } catch (e) {
      toast(e.message, "err");
    }
  }
  function payItems() {
    return S.pay.rows
      .filter((r) => r.include && r.vkId)
      .map((r) => ({ name: r.name, peer: r.vkId, text: CM.ui.payTextFor(r) }));
  }
  function payChanged(el) {
    const host = el.closest("[data-id]");
    if (!host) return;
    const r = S.pay.rows.find((x) => x.id === host.dataset.id);
    if (!r) return;
    const f = el.dataset.f;
    if (f === "include") r.include = el.checked;
    else if (f === "name") r.name = el.value.trim() || r.name;
    else if (f === "vk") {
      r.vk = el.value.trim();
      const p = CM.parse.parseVk(r.vk);
      r.vkId = p.id;
      r.screen = p.screen;
      r.linked = false;
      if (!r.vkId && !r.screen) r.include = false;
    } else if (f === "status") r.status = el.value;
    CM.ui.renderPayTable();
  }

  /* ---------- Имена из ВК ---------- */
  async function vkNames(silent = false) {
    for (const s of S.students) {
      const p = CM.parse.parseVk(s.vk);
      if (p.id) s.vkId = p.id;
      else if (p.screen && !s.vkId) {
        try {
          s.vkId = await CM.vk.resolveScreen(p.screen);
        } catch (e) {}
      }
    }
    const ids = S.students.filter((s) => s.vkId).map((s) => s.vkId);
    if (!ids.length) {
      if (!silent) toast("Нет VK ID.", "warn");
      return;
    }
    try {
      const users = await CM.vk.usersGet([...new Set(ids)]);
      const byId = new Map(users.map((u) => [u.id, u]));
      let n = 0;
      S.students.forEach((s) => {
        const u = s.vkId && byId.get(s.vkId);
        if (u) {
          const placeholder = !CM.tpl.usableTableName(s.name);
          if (!s.nameManual) s.vkFirstName = u.first_name || s.vkFirstName || '';
          if (placeholder && !s.nameManual && u.first_name) {
            s.name = [u.first_name, u.last_name].filter(Boolean).join(' ');
            if (S.generated[s.id]) S.generated[s.id] = CM.tpl.render(CM.store.getTpl(S.block, s.cat), CM.tpl.ctxFor(s, { dim: S.dim }));
            n++;
          }
          if (u.sex) s.sex = u.sex === 1 ? "f" : "m";
        }
      });
      CM.parse.recalc();
      CM.ui.renderTable();
      CM.ui.renderCards();
      CM.store.persistBlock();
      if (!silent) toast("Имена из ВК обновлены. Заглушек заменено: " + n, "ok");
    } catch (e) {
      toast(silent ? "Не удалось получить имена из ВК: " + e.message : e.message, silent ? "warn" : "err");
    }
  }

  function switchView(name) {
    document
      .querySelectorAll("#tabs button, #bottomnav button")
      .forEach((x) => x.classList.toggle("on", x.dataset.view === name));
    document
      .querySelectorAll(".view")
      .forEach((v) => v.classList.toggle("on", v.id === "view-" + name));
    window.scrollTo({ top: 0, behavior: "smooth" });
    if (name === "redzone") CM.ui.updateRzPreview();
  }

  /* ---------- События ---------- */
  function bindEvents() {
    $("tabs").addEventListener("click", (e) => {
      const b = e.target.closest("button[data-view]");
      if (b) switchView(b.dataset.view);
    });
    $("bottomnav").addEventListener("click", (e) => {
      const b = e.target.closest("button[data-view]");
      if (b) {
        switchView(b.dataset.view);
        CM.ui.haptic(4);
      }
    });

    $("curatorGender").addEventListener("click", (e) => {
      const b = e.target.closest("button[data-g]");
      if (!b) return;
      S.gender = b.dataset.g;
      CM.store.save("gender", S.gender);
      CM.ui.renderHeader();
      CM.ui.updateRzPreview();
      CM.ui.renderPayPreview();
    });

    $("tokenEye").addEventListener("click", () => {
      const i = $("tokenInput");
      i.type = i.type === "password" ? "text" : "password";
    });
    $("tokenSave").addEventListener("click", () => {
      S.token = $("tokenInput").value.trim();
      CM.store.save("token", S.token);
      S.vk.connected = false;
      CM.ui.renderHeader();
      toast(S.token ? "Ключ сохранён." : "Ключ очищен.", "ok");
    });
    $("tokenCheck").addEventListener("click", async () => {
      S.token = $("tokenInput").value.trim();
      CM.store.save("token", S.token);
      try {
        const g = await CM.vk.checkToken();
        CM.ui.renderHeader();
        $("tokenHint").textContent =
          "✓ «" + g.name + "» (id" + g.id + "). Сообщения доступны.";
        toast("Связь установлена ⚡", "ok");
      } catch (e) {
        S.vk.connected = false;
        CM.ui.renderHeader();
        $("tokenHint").textContent = "✗ " + e.message;
        toast(e.message, "err");
      }
    });
    document.querySelectorAll("[data-goto-token]").forEach((b) =>
      b.addEventListener("click", () => {
        switchView("motivate");
        setTimeout(() => {
          const p = $("tokenPanel");
          p.scrollIntoView({ behavior: "smooth", block: "center" });
          p.classList.remove("flash");
          void p.offsetWidth;
          p.classList.add("flash");
        }, 60);
      }),
    );

    const blockClick = (e) => {
      const b = e.target.closest("button[data-block]");
      if (b && +b.dataset.block !== S.block) {
        selectBlock(+b.dataset.block);
        CM.ui.haptic(4);
      }
    };
    $("blockGrid").addEventListener("click", blockClick);
    $("blockStrip").addEventListener("click", blockClick);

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

    // Команда для ЛК
    $("lkBtn").addEventListener("click", () => CM.ui.open("modal-lk"));
    $("lkCopyCmd").addEventListener("click", async () => {
      toast(
        (await CM.ui.copyText(CM.lk.COMMAND))
          ? "Команда скопирована. Вставь в консоль ЛК (F12)."
          : "Не удалось скопировать",
        "ok",
      );
    });
    $("lkCopyBook").addEventListener("click", async () => {
      toast(
        (await CM.ui.copyText(CM.lk.BOOKMARKLET))
          ? "Букмарклет скопирован. Вставь в адрес новой закладки."
          : "Не удалось скопировать",
        "ok",
      );
    });

    // Слоты
    const slotsBox = $("slots");
    slotsBox.addEventListener("paste", (e) => {
      const card = e.target.closest(".slot");
      if (!card) return;
      e.preventDefault();
      const text = (e.clipboardData || window.clipboardData).getData("text");
      const html = (e.clipboardData || window.clipboardData).getData(
        "text/html",
      );
      handlePaste(card.dataset.slot, text, html);
    });
    slotsBox.addEventListener("change", (e) => {
      const card = e.target.closest(".slot");
      if (!card) return;
      const key = card.dataset.slot,
        slot = S.slots[key];
      if (e.target.matches("input[type=file]") && e.target.files[0]) {
        loadSlotFile(key, e.target.files[0]);
        e.target.value = "";
      } else if (e.target.matches("[data-role=lkLesson]")) {
        slot.lessonIdx = +e.target.value;
        CM.parse.extract(slot);
        CM.ui.refreshSlotCard(key);
        CM.store.persistBlock();
      } else if (e.target.matches("[data-role=lkMax]")) {
        slot.maxPrim = Math.max(
          1,
          Math.min(100, parseInt(e.target.value, 10) || 32),
        );
        e.target.value = slot.maxPrim;
        CM.parse.extract(slot);
        CM.ui.refreshSlotCard(key);
        CM.store.persistBlock();
      } else if (e.target.matches("[data-role=mapName]")) {
        slot.nameIdx = +e.target.value;
        CM.parse.extract(slot);
        CM.ui.refreshSlotCard(key);
        CM.store.persistBlock();
      } else if (e.target.matches("[data-role=mapScore]")) {
        slot.scoreIdx = +e.target.value;
        const selectedHeader = String((slot.headers || [])[slot.scoreIdx] || (slot.rows[slot.headerRow] || [])[slot.scoreIdx] || '');
        if (/первич/i.test(selectedHeader)) slot.secondaryHint = false;
        else if (/(?:блок|(?:^|\s)б\s*\d|входн|прошл|предыдущ|текущ|пробник|тест|вторич|результ)/i.test(selectedHeader)) slot.secondaryHint = true;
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
      S.slots[key] = CM.store.emptySlot();
      CM.ui.renderSlots();
      CM.store.persistBlock();
      toast("Слот «" + key + "» очищен", "ok");
    });
    slotsBox.addEventListener("dragover", (e) => {
      const c = e.target.closest(".slot");
      if (c) {
        e.preventDefault();
        c.classList.add("drag");
      }
    });
    slotsBox.addEventListener("dragleave", (e) => {
      const c = e.target.closest(".slot");
      if (c) c.classList.remove("drag");
    });
    slotsBox.addEventListener("drop", (e) => {
      const c = e.target.closest(".slot");
      if (!c) return;
      e.preventDefault();
      c.classList.remove("drag");
      const f = e.dataTransfer.files[0];
      if (f) loadSlotFile(c.dataset.slot, f);
    });

    $("analyzeBtn").addEventListener("click", analyze);
    $("lostFilterBtn").addEventListener("click", () => {
      S.filter = "lost";
      CM.store.savePrefs();
      CM.ui.renderTable();
      $("tableSection").scrollIntoView({ behavior: "smooth" });
    });
    $("debtsBtn").addEventListener("click", debtsFromLk);
    $("clearStudentsBtn").addEventListener("click", clearStudents);
    $("clearMsgsBtn").addEventListener("click", clearMsgs);

    $("searchInput").addEventListener("input", (e) => {
      S.query = e.target.value;
      CM.ui.renderTable();
    });
    $("sortSelect").addEventListener("change", (e) => {
      S.sort = e.target.value;
      CM.store.savePrefs();
      CM.ui.renderTable();
    });
    $("filterChips").addEventListener("click", (e) => {
      const b = e.target.closest("button[data-filter]");
      if (b) {
        S.filter = b.dataset.filter;
        CM.store.savePrefs();
        CM.ui.renderTable();
      }
    });
    $("studentBulk").addEventListener("click", (e) => {
      const b = e.target.closest("button[data-bulk]");
      if (!b) return;
      CM.ui.visibleStudents().forEach((s) => {
        s.include = b.dataset.bulk === "all";
      });
      CM.ui.renderTable();
      CM.store.persistBlock();
      CM.ui.refreshConsoles();
    });

    $("studentBody").addEventListener("change", (e) =>
      studentChanged(e.target),
    );
    $("studentCards").addEventListener("change", (e) =>
      studentChanged(e.target),
    );
    const studentClick = (e) => {
      const b = e.target.closest("button[data-act]");
      if (!b) return;
      const host = b.closest("[data-id]");
      if (!host) return;
      if (b.dataset.act === "del") {
        removeStudent(host.dataset.id);
        return;
      }
      if (b.dataset.act === "inc" || b.dataset.act === "dec") {
        const s = S.students.find((x) => x.id === host.dataset.id);
        if (!s) return;
        s.debts = Math.max(
          0,
          (s.debts || 0) + (b.dataset.act === "inc" ? 1 : -1),
        );
        const inp = host.querySelector("input[data-f=debts]");
        if (inp) inp.value = s.debts;
        CM.parse.recalc();
        CM.ui.refreshRow(host, s);
        CM.store.persistBlock();
        CM.ui.refreshConsoles();
      }
    };
    $("studentBody").addEventListener("click", studentClick);
    $("studentCards").addEventListener("click", studentClick);

    $("vkNamesBtn").addEventListener("click", () => vkNames(false));
    $("newbieAutoBtn").addEventListener("click", () => {
      if (S.block === 1) {
        toast("В блоке 1 все новые — галочка 🆕 вручную.", "warn");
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
      toast(n ? "Новеньких: " + n : "Совпадений нет", n ? "ok" : "warn");
    });

    $("addStudentBtn").addEventListener("click", () => {
      const slots = CM.blocks.slotsFor(S.block);
      $("addScores").innerHTML = slots
        .map(
          (sl) =>
            '<label class="field">Балл · Блок ' +
            sl.num +
            '<input type="number" min="0" max="100" inputmode="numeric" data-slot="' +
            sl.key +
            '" placeholder="—"></label>',
        )
        .join("");
      $("addCategory").innerHTML =
        '<option value="auto">⚡ Авто</option>' +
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
        toast("Впиши имя.", "warn");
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
        pct: { entry: null, prev: null, cur: null },
        cellsCur: null,
        lessonTitle: "",
      };
      $("addScores")
        .querySelectorAll("input[data-slot]")
        .forEach((inp) => {
          const v = parseFloat(inp.value);
          if (Number.isFinite(v)) s.raw[inp.dataset.slot] = v;
        });
      const curLoaded = !!(S.slots.cur && S.slots.cur.list && S.slots.cur.list.length);
      s.lost = curLoaded && !s.present.cur && (s.present.entry || s.present.prev);
      if (s.lost) s.include = false;
      S.students.push(s);
      CM.parse.recalc();
      CM.ui.renderTable();
      CM.store.persistBlock();
      $("addName").value = "";
      $("addVk").value = "";
      CM.ui.close();
      toast("Добавлен: " + name, "ok");
    });

    $("dimToggle").addEventListener("change", (e) => {
      S.dim = e.target.checked;
      CM.store.savePrefs();
    });
    $("generateBtn").addEventListener("click", () => generate(false));
    $("regenAllBtn").addEventListener("click", () => generate(false));
    $("copyAllBtn").addEventListener("click", async () => {
      const items = motivateItems();
      if (!items.length) {
        toast("Нет сообщений.", "warn");
        return;
      }
      toast(
        (await CM.ui.copyText(
          items.map((i) => "— " + i.name + " —\n" + i.text).join("\n\n"),
        ))
          ? "Скопировано: " + items.length
          : "Ошибка копирования",
        "ok",
      );
    });
    $("cardsGrid").addEventListener("input", (e) => {
      if (e.target.dataset.f === "text") {
        S.generated[e.target.closest(".card").dataset.id] = e.target.value;
        if (CM.ui.isMobile()) CM.ui.fitTextarea(e.target);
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
      const ta = card.querySelector("textarea");
      const act = b.dataset.act;
      if (act === "copy") {
        const ok = await CM.ui.copyText(S.generated[s.id] || "");
        b.textContent = ok ? "✓ Скопировано" : "✗ Ошибка";
        setTimeout(() => {
          b.textContent = "📋 Копировать";
        }, 1600);
      } else if (act === "regen" || act === "sex") {
        if (act === "sex") {
          s.sex =
            (s.sex || CM.tpl.detectSex(s.name) || "m") === "f" ? "m" : "f";
          b.textContent = s.sex === "f" ? "♀" : "♂";
        }
        S.generated[s.id] = CM.tpl.render(
          CM.store.getTpl(S.block, s.cat),
          CM.tpl.ctxFor(s, { dim: S.dim }),
        );
        ta.value = S.generated[s.id];
        if (CM.ui.isMobile()) CM.ui.fitTextarea(ta);
        CM.store.persistBlock();
        CM.ui.refreshConsoles();
      } else if (act === "send") {
        if (!CM.vk.ready()) {
          toast("Подключи ключ ВК.", "err");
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
          CM.ui.haptic(8);
          CM.ui.consoles.consoleMotivate.log(
            "✓ " + s.name + " — вручную",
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

    $("resetBlockBtn").addEventListener("click", () => {
      CM.ui.confirm(
        "Сбросить весь блок " + S.block + ": таблицы, учеников, сообщения?",
        () => {
          CM.ui.close();
          resetBlockData();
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
      const arr = S.scale.slice();
      $("scaleTable")
        .querySelectorAll("input[data-p]")
        .forEach((inp) => {
          arr[+inp.dataset.p] = parseInt(inp.value, 10) || 0;
        });
      if (!CM.scale.valid(arr)) {
        toast(
          "Шкала невалидна: 33 значения 0–100, неубывающие, последний = 100.",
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
      toast("Шкала применена 📐", "ok");
    });
    $("scaleReset").addEventListener("click", () => {
      S.scale = CM.scale.default();
      CM.store.save("scale", S.scale);
      CM.ui.renderScaleModal();
      CM.parse.recalc();
      CM.ui.renderTable();
      CM.ui.renderGuideScale();
      toast("Официальная шкала " + (CM.scale.SCALE_YEAR || 2026), "ok");
    });
    $("scaleExport").addEventListener("click", () =>
      downloadJSON("scale-profile-math.json", {
        year: CM.scale.SCALE_YEAR || 2026,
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
        toast("Шкала загружена", "ok");
      } catch (err) {
        toast("Импорт: " + err.message, "err");
      }
    });

    // Шаблоны
    $("tplBtn").addEventListener("click", () => {
      CM.ui.renderTplModal();
      CM.ui.open("modal-templates");
    });
    $("tplTabs").addEventListener("click", (e) => {
      const b = e.target.closest("button[data-cat]");
      if (b) {
        CM.ui.setTplCat(b.dataset.cat);
        CM.ui.renderTplModal();
      }
    });
    $("tplTextarea").addEventListener("input", (e) => {
      CM.store.setTpl(S.block, CM.ui.getTplCat(), e.target.value);
      CM.ui.updateTplPreview();
    });
    $("tplReset").addEventListener("click", () => {
      CM.store.resetTpl(S.block);
      CM.ui.renderTplModal();
      toast("Шаблоны к эталону", "ok");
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
        if (!n) throw new Error("шаблоны не найдены");
        CM.ui.renderTplModal();
        toast("Загружено: " + n, "ok");
      } catch (err) {
        toast("Импорт: " + err.message, "err");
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
      const r = S.rz.recipients.find((x) => x.id === +e.target.dataset.id);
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
      payFromRows(
        CM.parse.splitTable(
          (e.clipboardData || window.clipboardData).getData("text"),
        ),
        "вставка",
      );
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
        toast("Нет ID — запусти сверку.", "warn");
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
        toast("Имена обновлены", "ok");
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
    $("payBulk").addEventListener("click", (e) => {
      const b = e.target.closest("button[data-bulk]");
      if (!b) return;
      S.pay.rows.forEach((r) => {
        if (CM.ui.payMatch(r, S.pay.filter))
          r.include = b.dataset.bulk === "all" && !!r.vkId;
      });
      CM.ui.renderPayTable();
    });
    $("payChkAll").addEventListener("change", (e) => {
      S.pay.rows.forEach((r) => {
        if (CM.ui.payMatch(r, S.pay.filter))
          r.include = e.target.checked && !!r.vkId;
      });
      CM.ui.renderPayTable();
    });
    $("payBody").addEventListener("change", (e) => payChanged(e.target));
    $("payCards").addEventListener("change", (e) => payChanged(e.target));
    const payClick = (e) => {
      const b = e.target.closest("button[data-act]");
      if (!b) return;
      const host = b.closest("[data-id]");
      if (!host) return;
      if (b.dataset.act === "del") {
        const idx = S.pay.rows.findIndex((x) => x.id === host.dataset.id);
        if (idx < 0) return;
        const removed = S.pay.rows.splice(idx, 1)[0];
        CM.ui.renderPayTable();
        toast("«" + removed.name + "» удалена", "warn", {
          label: "Вернуть",
          fn: () => {
            S.pay.rows.splice(idx, 0, removed);
            CM.ui.renderPayTable();
          },
        });
      } else if (b.dataset.act === "status") {
        const r = S.pay.rows.find((x) => x.id === host.dataset.id);
        if (r) {
          r.status = b.dataset.val;
          CM.ui.renderPayTable();
        }
      }
    };
    $("payBody").addEventListener("click", payClick);
    $("payCards").addEventListener("click", payClick);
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
      toast(n ? "Предпросмотр: " + n : "Нет выбранных с ID", n ? "ok" : "warn");
    });

    // Участники
    $("membersLoad").addEventListener("click", async () => {
      try {
        S.vk.members = await CM.vk.loadMembers();
        CM.store.save("members", S.vk.members);
        $("membersCount").textContent = S.vk.members.length;
        $("membersText").value = S.vk.members
          .map((m) => m.name + " id" + m.id)
          .join("\n");
        toast("Участники: " + S.vk.members.length, "ok");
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
        CM.ui.close();
        toast("Сохранено: " + out.length, "ok");
      } else toast("ID не распознаны.", "err");
    });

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
  function setupReveal() {
    const io = new IntersectionObserver(
      (es) =>
        es.forEach((en) => {
          if (en.isIntersecting) {
            en.target.classList.add("in");
            io.unobserve(en.target);
          }
        }),
      { threshold: 0.08 },
    );
    document.querySelectorAll(".reveal").forEach((el) => io.observe(el));
  }
  function setupParallax() {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (window.matchMedia("(hover: none)").matches || CM.ui.isMobile()) return;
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
