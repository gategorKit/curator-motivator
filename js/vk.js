/* Клиент VK API через JSONP (работает из браузера без сервера, в т.ч. на GitHub Pages),
   очередь рассылки с антиспам-задержкой, паузой, стопом и обработкой флуд-контроля. */
(function () {
  const CM = (window.CM = window.CM || {});
  const V = '5.131';
  let seq = 0;

  const ERRORS = {
    5: 'Неверный или истёкший ключ. Создай новый ключ сообщества.',
    6: 'Слишком много запросов в секунду — добавлена пауза.',
    7: 'Нет прав на это действие. Пересоздай ключ со ВСЕМИ галочками.',
    9: 'Флуд-контроль ВК — добавлена пауза.',
    15: 'Доступ запрещён (проверь права ключа).',
    100: 'Ошибка параметров запроса.',
    113: 'Неверный ID пользователя.',
    203: 'Нет доступа к группе.',
    901: 'Пользователь не разрешил сообщения от группы. Попроси его написать группе первым.'
  };

  function call(method, params) {
    return new Promise((resolve, reject) => {
      const token = CM.state.token;
      if (!token) { reject(new Error('Сначала вставь и сохрани ключ сообщества ВК.')); return; }
      const cb = 'cmvk_' + (++seq) + '_' + Date.now();
      const script = document.createElement('script');
      const timer = setTimeout(() => { cleanup(); reject(new Error('Таймаут VK API (15 с). Проверь сеть.')); }, 15000);
      function cleanup() { clearTimeout(timer); delete window[cb]; script.remove(); }
      window[cb] = data => {
        cleanup();
        if (data && data.error) {
          const e = new Error(ERRORS[data.error.error_code] || ('VK API: ' + (data.error.error_msg || 'ошибка ' + data.error.error_code)));
          e.code = data.error.error_code;
          reject(e);
        } else resolve(data.response);
      };
      script.onerror = () => { cleanup(); reject(new Error('Сеть недоступна или api.vk.com заблокирован.')); };
      const q = new URLSearchParams(Object.assign({}, params, { access_token: token, v: V, callback: cb }));
      script.src = 'https://api.vk.com/method/' + method + '?' + q.toString();
      document.head.appendChild(script);
    });
  }

  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const resolveCache = new Map();

  async function resolveScreen(screen) {
    if (resolveCache.has(screen)) return resolveCache.get(screen);
    const r = await call('utils.resolveScreenName', { screen_name: screen });
    const id = r && r.type === 'user' ? r.object_id : null;
    resolveCache.set(screen, id);
    return id;
  }

  async function peerId(item) {
    if (item.peer) return item.peer;
    const p = CM.parse.parseVk(item.vkRaw || '');
    if (p.id) return p.id;
    if (p.screen) return await resolveScreen(p.screen);
    return null;
  }

  async function checkToken() {
    const g = await call('groups.getById', {});
    const group = Array.isArray(g) ? g[0] : (g.groups ? g.groups[0] : null);
    if (!group) throw new Error('Ключ не привязан к сообществу.');
    CM.state.vk.groupId = group.id;
    CM.state.vk.groupName = group.name || '';
    try {
      await call('messages.getConversations', { count: 1 });
    } catch (e) {
      if (e.code === 7 || e.code === 15) throw new Error('Ключ есть, но НЕТ доступа к сообщениям. Пересоздай ключ и отметь ВСЕ галочки.');
    }
    CM.state.vk.connected = true;
    return group;
  }

  async function loadDialogs() {
    const peers = [];
    for (let page = 0; page < 5; page++) {
      const r = await call('messages.getConversations', { count: 200, offset: page * 200, filter: 'all' });
      const items = (r && r.items) || [];
      items.forEach(it => {
        const p = it.conversation && it.conversation.peer;
        if (p && p.type === 'user' && p.id > 0) peers.push(p.id);
      });
      if (items.length < 200) break;
    }
    const unique = [...new Set(peers)];
    const users = await usersGet(unique);
    const byId = new Map(users.map(u => [u.id, u]));
    return unique.map(id => {
      const u = byId.get(id);
      return { id, name: u ? (u.first_name + ' ' + u.last_name) : ('id' + id), sex: u ? (u.sex === 1 ? 'f' : u.sex === 2 ? 'm' : null) : null };
    });
  }

  async function usersGet(ids) {
    const out = [];
    for (let i = 0; i < ids.length; i += 900) {
      const chunk = ids.slice(i, i + 900);
      if (!chunk.length) continue;
      const r = await call('users.get', { user_ids: chunk.join(','), fields: 'sex' });
      out.push(...(r || []));
    }
    return out;
  }

  async function loadMembers() {
    const gid = CM.state.vk.groupId;
    if (!gid) throw new Error('Сначала нажми «⚡ Проверить связь» — нужен ID группы.');
    const out = [];
    for (let page = 0; page < 5; page++) {
      const r = await call('groups.getMembers', { group_id: gid, count: 1000, offset: page * 1000, fields: 'sex' });
      const items = (r && r.items) || [];
      items.forEach(u => out.push({ id: u.id, name: u.first_name + ' ' + u.last_name, sex: u.sex === 1 ? 'f' : u.sex === 2 ? 'm' : null }));
      if (out.length >= (r.count || 0) || items.length < 1000) break;
    }
    return out;
  }

  function parsePhoto(str) {
    const s = String(str || '').trim();
    if (!s) return '';
    const m = s.match(/photo(-?\d+_\d+)/i);
    return m ? 'photo' + m[1] : null;
  }

  function dialogUrl(peer) {
    const gid = CM.state.vk.groupId;
    return gid ? 'https://vk.com/gim' + gid + '?sel=' + peer : 'https://vk.com/id' + peer;
  }

  let randSeq = 0;
  async function sendOne(peer, message, attachment) {
    const params = { peer_id: peer, message, random_id: Date.now() * 1000 + (++randSeq % 1000) };
    if (attachment) params.attachment = attachment;
    return call('messages.send', params);
  }

  /* Очередь рассылки. items: {name, peer?, vkRaw?, text, attachment?} */
  class Queue {
    constructor(items, opts) {
      this.items = items; this.opts = opts;
      this.running = false; this.paused = false; this.stopped = false;
      this.done = 0; this.ok = 0; this.fail = 0;
    }
    start() { this.running = true; this.loop(); }
    pause() { this.paused = true; }
    resume() { this.paused = false; }
    stop() { this.stopped = true; this.paused = false; }
    async loop() {
      const o = this.opts;
      for (let i = 0; i < this.items.length; i++) {
        if (this.stopped) break;
        while (this.paused && !this.stopped) await sleep(200);
        if (this.stopped) break;
        const item = this.items[i];
        let retried = false;
        try {
          const peer = await peerId(item);
          if (!peer) { this.fail++; o.onLog('⚠ ' + item.name + ': нет VK ID — пропущен', 'warn'); }
          else {
            try {
              await sendOne(peer, item.text, item.attachment || o.attachment || '');
              this.ok++; o.onLog('✓ ' + item.name + ' — отправлено', 'ok');
            } catch (e) {
              if ((e.code === 6 || e.code === 9) && !retried) {
                retried = true;
                o.onLog('⏳ Флуд-контроль: пауза 10 с и повтор…', 'warn');
                await sleep(10000);
                await sendOne(peer, item.text, item.attachment || o.attachment || '');
                this.ok++; o.onLog('✓ ' + item.name + ' — отправлено (повтор)', 'ok');
              } else throw e;
            }
          }
        } catch (e) {
          this.fail++; o.onLog('✗ ' + item.name + ': ' + e.message, 'err');
        }
        this.done++;
        o.onProgress(this.done, this.items.length, this.ok, this.fail);
        if (i < this.items.length - 1 && !this.stopped) {
          await sleep(o.delay * 1000 + Math.random() * 600);
        }
      }
      this.running = false;
      o.onDone(this.ok, this.fail, this.stopped);
    }
  }

  CM.vk = { call, checkToken, loadDialogs, loadMembers, usersGet, resolveScreen, peerId, parsePhoto, dialogUrl, sendOne, Queue, ready: () => !!CM.state.token };
})();