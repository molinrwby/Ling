const STATUS = {
  writing: '写作中', reading: '阅读中', focus: '专注中', online: '在线',
  away: '离开', dnd: '勿扰', offline: '离线'
};
const MODES = { auto: '自动', away: '离开', dnd: '勿扰', invisible: '隐身' };
const ACTIVITY_TEXT = { writing: '正在撰写', reading: '正在阅读', focus: '正在专注于' };
const HEARTBEAT_MS = 20_000;
const IDLE_MS = 5 * 60_000;
const WRITING_MS = 60_000;

const ICON = {
  friends: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/><circle cx="9" cy="7" r="4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  refresh: '<path d="M20 7v5h-5M4 17v-5h5M4.9 8A8 8 0 0 1 20 12m0.1 4A8 8 0 0 1 4 12"/>',
  chevron: '<path d="m9 18 6-6-6-6"/>',
  shield: '<path d="M12 22s7-3 7-9V6l-7-3-7 3v7c0 6 7 9 7 9Z"/><path d="m9 12 2 2 4-4"/>',
  book: '<path d="M4 19V5a2 2 0 0 1 2-2h14v18H6a2 2 0 0 1 0-4h14M8 7h8"/>'
};
const svg = (name) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[name]}</svg>`;

function node(tag, cls, text) {
  const result = document.createElement(tag);
  if (cls) result.className = cls;
  if (text !== undefined) result.textContent = text;
  return result;
}
function button(text, cls) {
  const result = node('button', cls, text);
  result.type = 'button';
  return result;
}
function statusKey(value) { return Object.hasOwn(STATUS, value) ? value : 'offline'; }
function personName(person) { return person.displayName || person.username || '未命名好友'; }
function list(value) { return Array.isArray(value) ? value.filter((item) => item?.id != null) : []; }
function countLabel(value) { return value > 99 ? '99+' : String(value); }
const byName = new Intl.Collator('zh-CN', { sensitivity: 'base', numeric: true });
function compareFriends(a, b) { return byName.compare(personName(a), personName(b)) || byName.compare(a.username || '', b.username || ''); }

export function activate(ctx) {
  const controller = new AbortController();
  const { signal } = controller;
  const options = { signal };
  const api = ctx.api;
  // Do not reuse a browser-storage key: separate tabs have independent presence.
  const device = globalThis.crypto?.randomUUID?.() || `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  let app = ctx.app?.getState?.() || {};
  // Local single-user sessions do not advertise the feature or contact its API.
  if (app.authMode === 'local') return;
  let available = true;
  let data = { friends: [], incoming: [], outgoing: [], preferences: { mode: 'auto', shareTitle: false } };
  let ready = false;
  let tab = 'friends';
  let overviewError = '';
  let mutationMessage = '';
  let saving = false;
  let loading = false;
  let reloadQueued = false;
  let revision = 0;
  let contentStamp = '';
  let confirmPerson = null;
  let confirmReturn = null;
  let backdropDown = false;
  let statusRoot = null;

  const entry = button('', 'wf-entry plugin-status-control');
  entry.id = 'wf-entry';
  entry.setAttribute('aria-haspopup', 'dialog');
  entry.setAttribute('aria-controls', 'wf-panel');
  entry.setAttribute('aria-expanded', 'false');
  entry.innerHTML = '<span>好友</span><span class="wf-badge" hidden></span>';
  const entryBadge = entry.querySelector('.wf-badge');
  const dialog = node('dialog', 'wf-panel');
  dialog.id = 'wf-panel';
  dialog.setAttribute('aria-labelledby', 'wf-title');
  dialog.innerHTML = `
    <section class="wf-shell">
      <header class="wf-header">
        <span class="wf-header-icon">${svg('friends')}</span>
        <div class="wf-heading"><div class="wf-kicker">翎 · 书房好友</div><h2 id="wf-title">好友列表</h2></div>
        <button type="button" class="wf-icon-btn" data-wf-refresh title="刷新好友列表" aria-label="刷新好友列表">${svg('refresh')}</button>
        <button type="button" class="wf-icon-btn" data-wf-close title="关闭好友列表" aria-label="关闭好友列表" autofocus>${svg('close')}</button>
      </header>
      <nav class="wf-nav" aria-label="好友管理">
        <button type="button" data-wf-tab="friends" aria-pressed="true">好友 <span class="wf-tab-count" data-wf-friend-count>0</span></button>
        <button type="button" data-wf-tab="requests" aria-pressed="false">申请 <span class="wf-badge" data-wf-request-count hidden></span></button>
      </nav>
      <div class="wf-main">
        <form class="wf-add" hidden>
          <label for="wf-username">添加好友</label>
          <div class="wf-add-row"><input id="wf-username" type="text" placeholder="输入对方的用户名" autocomplete="off" autocapitalize="none" spellcheck="false" required><button type="submit" class="wf-btn wf-primary">${svg('plus')}<span>发送申请</span></button></div>
          <small>请输入完整用户名，而不是显示昵称。</small>
        </form>
        <p class="wf-overview-error" role="status" hidden></p>
        <div class="wf-content"></div>
      </div>
      <footer class="wf-settings">
        <div class="wf-settings-row"><label for="wf-mode"><span class="wf-own-dot"></span> 我的状态</label><select id="wf-mode" disabled>${Object.entries(MODES).map(([key, label]) => `<option value="${key}">${label}</option>`).join('')}</select></div>
        <label class="wf-share"><span aria-hidden="true">${svg('shield')}</span><span><strong>向好友共享当前书名</strong><small>仅在写作、阅读或专注时展示；不共享正文。</small></span><input type="checkbox" aria-label="向好友共享当前书名" disabled></label>
      </footer>
      <p class="wf-feedback" role="status" hidden></p>
    </section>
    <section class="wf-confirm" aria-labelledby="wf-confirm-title" hidden>
      <h2 id="wf-confirm-title">移除好友？</h2>
      <p></p>
      <div><button type="button" class="wf-btn" data-wf-keep>取消</button><button type="button" class="wf-btn wf-danger" data-wf-remove>确认移除</button></div>
      <p class="wf-confirm-error" role="status" hidden></p>
    </section>`;
  const find = (selector) => dialog.querySelector(selector);
  const shell = find('.wf-shell');
  const main = find('.wf-main');
  const content = find('.wf-content');
  const form = find('.wf-add');
  const username = find('#wf-username');
  const feedback = find('.wf-feedback');
  const refresh = find('[data-wf-refresh]');
  const mode = find('#wf-mode');
  const share = find('.wf-share input');
  const confirm = find('.wf-confirm');
  const confirmError = find('.wf-confirm-error');
  const chat = createChat({ api, signal, entry, onUnread: paintUnread });
  const userId = (state) => state.authMode === 'local' ? null : state.userId ?? state.user?.id ?? null;
  chat.setAccount(userId(app));

  function position() {
    const anchor = entry.getClientRects().length ? entry : document.getElementById('extensions-btn');
    const end = anchor?.getBoundingClientRect().left || 0;
    dialog.style.setProperty('--wf-anchor', `${Math.max(0, Math.round(end))}px`);
  }

  function showNotice(text, error = false) {
    mutationMessage = text;
    const target = confirmPerson ? confirmError : feedback;
    target.textContent = text;
    target.hidden = !text;
    target.classList.toggle('wf-is-error', error);
  }

  function openPanel() {
    if (signal.aborted || dialog.open) return;
    position();
    showNotice('');
    render();
    dialog.showModal();
    entry.setAttribute('aria-expanded', 'true');
    void loadOverview();
  }

  function endConfirm(restoreFocus = false) {
    const returnTo = confirmReturn;
    confirmReturn = confirmPerson = null;
    confirmError.hidden = true;
    confirm.hidden = true;
    shell.hidden = false;
    dialog.setAttribute('aria-labelledby', 'wf-title');
    if (restoreFocus && dialog.open) (returnTo?.isConnected ? returnTo : find('[data-wf-close]')).focus();
  }

  function closePanel() {
    if (dialog.open) dialog.close();
    chat.checkVisible();
  }

  function askRemove(person, trigger) {
    showNotice('');
    confirmPerson = person;
    confirmReturn = trigger;
    confirm.querySelector('p').textContent = `从好友列表移除「${personName(person)}」？对方也将不再看到你的好友状态。`;
    shell.hidden = true;
    confirm.hidden = false;
    dialog.setAttribute('aria-labelledby', 'wf-confirm-title');
    find('[data-wf-keep]').focus();
  }

  function row(person, type) {
    const item = node('li', 'wf-person');
    const status = type === 'friends' ? statusKey(person.status) : null;
    if (status) item.dataset.status = status;
    const avatar = node('span', 'wf-avatar', [...String(personName(person))][0] || '友');
    avatar.setAttribute('aria-hidden', 'true');
    const name = node('div', 'wf-person-text');
    const primary = node('div', 'wf-person-main');
    const display = node('strong', 'wf-person-name', personName(person));
    display.title = personName(person);
    primary.append(display);
    if (status) primary.append(node('span', 'wf-status', STATUS[status]));
    name.append(primary);
    if (person.username) {
      const account = node('small', 'wf-account', `@${person.username}`);
      account.title = account.textContent;
      name.append(account);
    }
    if (status && ACTIVITY_TEXT[status] && person.title) {
      const title = node('small', 'wf-book');
      title.innerHTML = svg('book');
      const text = node('span', '', `${ACTIVITY_TEXT[status]}《${person.title}》`);
      text.title = text.textContent;
      title.append(text);
      name.append(title);
    }
    const actions = node('div', 'wf-actions');
    const definitions = type === 'friends' ? [['remove', '移除']]
      : type === 'incoming' ? [['accept', '接受'], ['reject', '拒绝']] : [['cancel', '撤回']];
    for (const [action, label] of definitions) {
      const actionButton = button(label, `wf-btn wf-mini${action === 'accept' ? ' wf-primary' : ''}`);
      actionButton.dataset.wfAction = action;
      actionButton.dataset.wfId = String(person.id);
      actionButton.setAttribute('aria-label', `${label}：${personName(person)}`);
      actions.append(actionButton);
    }
    if (status) {
      const hit = button('', 'wf-chat-hit');
      hit.dataset.wfId = String(person.id);
      hit.dataset.wfAction = 'chat';
      hit.setAttribute('aria-haspopup', 'dialog');
      hit.setAttribute('aria-label', `与${personName(person)}聊天`);
      hit.append(avatar, name);
      item.append(hit, actions);
    } else item.append(avatar, name, actions);
    return item;
  }

  function group(label, people, type, empty) {
    const section = node('section', 'wf-group');
    const heading = node('h3', 'wf-group-title', label);
    heading.append(node('span', '', String(people.length)));
    section.append(heading);
    if (people.length) {
      const rows = node('ul', 'wf-people');
      for (const person of people) rows.append(row(person, type));
      section.append(rows);
    } else section.append(node('p', 'wf-empty', empty));
    return section;
  }

  function updateControls() {
    refresh.disabled = loading || saving;
    mode.disabled = share.disabled = !ready || !available || saving;
    find('.wf-add button').disabled = !ready || !available || saving;
    username.disabled = !available;
    find('[data-wf-remove]').disabled = saving;
    find('[data-wf-keep]').disabled = saving;
    for (const action of content.querySelectorAll('[data-wf-action]')) action.disabled = saving;
  }

  function paintUnread() {
    const { total, counts } = chat.unread();
    const online = data.friends.filter((person) => statusKey(person.status) !== 'offline').length;
    const people = new Map(data.friends.map((person) => [String(person.id), person]));
    const pending = total + data.incoming.length;
    if (statusRoot) statusRoot.hidden = !available || !pending;
    entryBadge.hidden = !pending;
    entryBadge.textContent = countLabel(pending);
    entry.setAttribute('aria-label', `好友${ready && available ? `，${online} 位在线` : ''}${data.incoming.length ? `，${data.incoming.length} 条待处理申请` : ''}${total ? `，${total} 条私聊未读` : ''}`);
    for (const hit of content.querySelectorAll('.wf-chat-hit')) {
      const person = people.get(hit.dataset.wfId);
      if (person) paintChatCount(hit, counts.get(hit.dataset.wfId), `与${personName(person)}聊天`);
    }
  }

  function render() {
    entry.hidden = !available;
    const online = data.friends.filter((person) => statusKey(person.status) !== 'offline').sort(compareFriends);
    const offline = data.friends.filter((person) => statusKey(person.status) === 'offline').sort(compareFriends);
    find('[data-wf-friend-count]').textContent = countLabel(data.friends.length);
    const requestBadge = find('[data-wf-request-count]');
    requestBadge.hidden = !data.incoming.length;
    requestBadge.textContent = countLabel(data.incoming.length);
    mode.value = data.preferences.mode;
    share.checked = data.preferences.shareTitle;
    updateOwnStatus();
    const errorNode = find('.wf-overview-error');
    errorNode.hidden = !overviewError;
    errorNode.textContent = overviewError;
    for (const nav of dialog.querySelectorAll('[data-wf-tab]')) nav.setAttribute('aria-pressed', String(nav.dataset.wfTab === tab));
    form.hidden = tab !== 'requests' || !available;
    const stamp = JSON.stringify([tab, ready, available, tab === 'friends' ? data.friends : [data.incoming, data.outgoing]]);
    if (stamp !== contentStamp) {
      const oldFocus = content.contains(document.activeElement) ? document.activeElement.dataset : null;
      const top = main.scrollTop;
      contentStamp = stamp;
      if (!available) content.replaceChildren();
      else if (!ready) content.replaceChildren(node('p', 'wf-empty', overviewError ? '请使用右上角刷新按钮重试。' : '正在加载书房好友…'));
      else if (tab === 'requests') content.replaceChildren(
        group('收到的申请', data.incoming, 'incoming', '暂无收到的申请'),
        group('已发出的申请', data.outgoing, 'outgoing', '暂无发出的申请')
      );
      else if (!data.friends.length) {
        const empty = node('div', 'wf-empty wf-empty-large');
        empty.append(node('strong', '', '还没有好友'), node('p', '', '通过准确用户名，邀请同一书房的成员。'));
        const invite = button('添加好友', 'wf-btn wf-primary');
        invite.addEventListener('click', () => { switchTab('requests'); username.focus(); });
        empty.append(invite);
        content.replaceChildren(empty);
      } else content.replaceChildren(
        group('在线', online, 'friends', '暂时没有好友在线'),
        group('离线', offline, 'friends', '没有离线好友')
      );
      main.scrollTop = top;
      if (oldFocus) {
        const next = [...content.querySelectorAll('[data-wf-action]')].find(({ dataset }) => dataset.wfAction === oldFocus.wfAction && dataset.wfId === oldFocus.wfId);
        (next || find(`[data-wf-tab="${tab}"]`)).focus({ preventScroll: true });
      }
    }
    if (!ready && available) content.firstElementChild.textContent = overviewError ? '请使用右上角刷新按钮重试。' : '正在加载书房好友…';
    paintUnread();
    updateControls();
  }

  function switchTab(next) {
    if (next === tab) return;
    tab = next;
    if (mutationMessage) showNotice('');
    main.scrollTop = 0;
    render();
  }

  async function loadOverview() {
    if (signal.aborted) return;
    if (loading || saving) { reloadQueued = true; return; }
    const seq = revision;
    loading = true;
    updateControls();
    try {
      const result = await api.get('/overview', options);
      if (signal.aborted || seq !== revision) return;
      if (!result || typeof result !== 'object') throw new Error('服务器未返回好友列表。');
      const prefs = result.preferences;
      available = result.available !== false;
      if (!available) closePanel();
      data = {
        friends: list(result.friends), incoming: list(result.incoming), outgoing: list(result.outgoing),
        preferences: { mode: Object.hasOwn(MODES, prefs?.mode) ? prefs.mode : 'auto', shareTitle: prefs?.shareTitle === true }
      };
      ready = true;
      overviewError = '';
      chat.setFriends(available ? data.friends : []);
      reportIfChanged();
    } catch (error) {
      if (!signal.aborted && seq === revision) overviewError = `无法刷新好友列表：${error?.message || '请稍后重试。'}`;
    } finally {
      loading = false;
      if (!signal.aborted) {
        render();
        if (reloadQueued && !saving) { reloadQueued = false; void loadOverview(); }
      }
    }
  }

  async function mutate(operation, success, after) {
    if (!available || !ready || saving || signal.aborted) return;
    saving = true;
    const seq = ++revision;
    updateControls();
    showNotice('');
    try {
      await operation();
      if (signal.aborted || seq !== revision) return;
      after?.();
      showNotice(success);
      reloadQueued = true;
    } catch (error) {
      if (!signal.aborted && seq === revision) showNotice(error?.message || '操作未完成，请稍后重试。', true);
    } finally {
      saving = false;
      if (!signal.aborted) {
        render();
        if (reloadQueued && !loading) { reloadQueued = false; void loadOverview(); }
      }
    }
  }

  function changePreferences() {
    const next = { mode: mode.value, shareTitle: share.checked };
    void mutate(() => api.put('/preferences', next, options), '偏好已保存', () => {
      data.preferences = next;
      reportIfChanged();
    });
  }

  let lastInteraction = Date.now();
  let lastWrite = 0;
  let presenceSent = '';
  let presenceInFlight = false;
  let presenceQueued = false;

  function currentActivity() {
    const now = Date.now();
    if (document.hidden || now - lastInteraction >= IDLE_MS) return 'away';
    if (!app.activeChapterId || app.activePluginView) return 'online';
    if (app.focusMode) return 'focus';
    if (now - lastWrite < WRITING_MS && app.access?.canWrite !== false && !app.editorMode?.endsWith('-readonly')) return 'writing';
    return 'reading';
  }

  function updateOwnStatus() {
    const ownMode = data.preferences.mode;
    const status = ownMode === 'auto' ? currentActivity() : ownMode === 'invisible' ? 'offline' : ownMode;
    const dot = find('.wf-own-dot');
    dot.dataset.status = status;
    dot.title = ownMode === 'invisible' ? '隐身（对好友显示离线）' : STATUS[status];
  }

  function presencePayload() {
    const activity = currentActivity();
    const payload = { device, activity };
    if (data.preferences.shareTitle && data.preferences.mode === 'auto' && app.activeBookId && ['writing', 'reading', 'focus'].includes(activity)) payload.activeBookId = app.activeBookId;
    return payload;
  }

  function reportIfChanged() {
    updateOwnStatus();
    if (JSON.stringify(presencePayload()) !== presenceSent) void reportPresence();
  }

  async function reportPresence() {
    if (signal.aborted || !available || !ready) return;
    if (presenceInFlight) { presenceQueued = true; return; }
    const payload = presencePayload();
    const stamp = JSON.stringify(payload);
    presenceInFlight = true;
    presenceSent = stamp;
    updateOwnStatus();
    try {
      await api.post('/presence', payload, options);
    } catch {
      // The next heartbeat or actual activity transition will retry; no toast spam.
    } finally {
      presenceInFlight = false;
      if (presenceQueued && !signal.aborted) {
        presenceQueued = false;
        if (JSON.stringify(presencePayload()) !== stamp) void reportPresence();
      }
    }
  }

  function markInteraction(event) {
    if (!event.isTrusted) return;
    const wasIdle = Date.now() - lastInteraction >= IDLE_MS;
    lastInteraction = Date.now();
    if (wasIdle) reportIfChanged();
  }

  function markWriting(event) {
    if (!event.isTrusted) return;
    const target = event.target;
    // A real local editor input—not remote collaboration updates, navigation or keystrokes alone.
    if (!(target instanceof Element) || !target.closest('#chapter-title, #editor [contenteditable="true"], #editor textarea')) return;
    onState(undefined, false);
    if (!app.activeChapterId || app.activePluginView || app.access?.canWrite === false || app.editorMode?.endsWith('-readonly')) return;
    lastInteraction = lastWrite = Date.now();
    reportIfChanged();
  }

  const onState = (next = ctx.app?.getState?.() || app, report = true) => {
    const accountChanged = String(userId(next)) !== String(userId(app));
    if (next.activeChapterId !== app.activeChapterId || next.activeBookId !== app.activeBookId) lastWrite = 0;
    const changed = ['activeChapterId', 'activeBookId', 'activePluginView', 'focusMode', 'editorMode'].some((key) => next[key] !== app[key]) || next.access?.canWrite !== app.access?.canWrite;
    app = next;
    if (accountChanged) {
      closePanel();
      chat.setAccount(userId(app));
      revision++;
      ready = false;
      data = { friends: [], incoming: [], outgoing: [], preferences: { mode: 'auto', shareTitle: false } };
      overviewError = '';
      presenceSent = '';
      render();
      if (userId(app) != null) void loadOverview();
    }
    if (changed && report) reportIfChanged();
  };

  entry.addEventListener('click', openPanel, options);
  refresh.addEventListener('click', () => void loadOverview(), options);
  find('[data-wf-close]').addEventListener('click', closePanel, options);
  find('[data-wf-keep]').addEventListener('click', () => endConfirm(true), options);
  find('[data-wf-remove]').addEventListener('click', () => {
    if (!confirmPerson) return;
    const id = encodeURIComponent(confirmPerson.id);
    void mutate(() => api.delete(`/friends/${id}`, options), '已移除好友', () => endConfirm(true));
  }, options);
  mode.addEventListener('change', changePreferences, options);
  share.addEventListener('change', changePreferences, options);
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog && backdropDown && !confirmPerson) closePanel();
    backdropDown = false;
    const nav = event.target.closest('[data-wf-tab]');
    if (nav) switchTab(nav.dataset.wfTab);
    const action = event.target.closest('[data-wf-action]');
    if (!action || saving) return;
    const { wfId, wfAction } = action.dataset;
    if (wfAction === 'remove' || wfAction === 'chat') {
      const person = data.friends.find((item) => String(item.id) === wfId);
      if (person && wfAction === 'remove') askRemove(person, action);
      if (person && wfAction === 'chat') { closePanel(); chat.open(person); }
      return;
    }
    const messages = { accept: '已接受申请', reject: '已拒绝申请', cancel: '已撤回申请' };
    if (Object.hasOwn(messages, wfAction)) void mutate(() => api.post(`/requests/${encodeURIComponent(wfId)}`, { action: wfAction }, options), messages[wfAction]);
  }, options);
  dialog.addEventListener('pointerdown', (event) => { backdropDown = event.target === dialog; }, options);
  dialog.addEventListener('close', () => {
    endConfirm();
    entry.setAttribute('aria-expanded', 'false');
  }, options);
  dialog.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    if (confirmPerson) { if (!saving) endConfirm(true); }
    else closePanel();
  }, options);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    // Trim only accidental outer whitespace; never change case or fuzzy-match names.
    const value = username.value.trim();
    if (!value) { showNotice('请输入完整用户名。', true); username.focus(); return; }
    void mutate(() => api.post('/requests', { username: value }, options), '好友申请已发送', () => { username.value = ''; });
  }, options);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) { lastInteraction = Date.now(); void loadOverview(); }
    reportIfChanged();
  }, options);
  for (const event of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart']) document.addEventListener(event, markInteraction, { ...options, capture: true, passive: true });
  document.addEventListener('input', markWriting, { ...options, capture: true });
  window.addEventListener('resize', position, options);
  window.addEventListener('online', () => { void reportPresence(); void loadOverview(); }, options);

  document.body.append(dialog);
  ctx.ui?.addStatusItem?.({
    id: 'unread',
    render(root) {
      statusRoot = root;
      root.classList.add('wf-status');
      root.append(entry);
      paintUnread();
      return () => { if (statusRoot === root) statusRoot = null; };
    }
  });
  const offCommand = ctx.ui?.addCommand?.({
    id: 'open', title: '打开写作好友', showInTools: true,
    hint: '查看同一书房的好友和消息', keywords: ['好友', '协作', '社交', '聊天'],
    availableInTools: () => available && userId(app) != null,
    run() { if (available && userId(app) != null) openPanel(); },
  });
  const offState = ctx.onState?.((next) => onState(next));
  const offChapter = ctx.on?.('chapter:opened', () => onState());
  const offFocus = ctx.on?.('focus:changed', () => onState());
  // Some host transitions update DOM without emitting plugin state events.
  const editorView = document.getElementById('editor-view');
  const appView = document.getElementById('app-view');
  const hostObserver = new MutationObserver(() => onState());
  if (editorView) hostObserver.observe(editorView, { attributes: true, attributeFilter: ['hidden'] });
  if (appView) hostObserver.observe(appView, { attributes: true, attributeFilter: ['class'] });
  render();
  void loadOverview();
  const timer = setInterval(() => { onState(undefined, false); void reportPresence(); if (available && !document.hidden) void loadOverview(); }, HEARTBEAT_MS);

  return () => {
    controller.abort();
    clearInterval(timer);
    offCommand?.();
    offState?.();
    offChapter?.();
    offFocus?.();
    hostObserver.disconnect();
    closePanel();
    dialog.remove();
    entry.remove();
  };
}

const CHAT_POLL_MS = 4_000;
const CHAT_SWEEP_MS = 20_000;
const CHAT_READ_BATCH = 25;
const CHAT_TEXT_LIMIT = 1000;
const STICKER_LIMIT = 30;
const STICKER_MAX = 32 * 1024;
const STICKER_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const CHAT_EMOJI = [...'😀😄😂🥹😉😍🤔😅😭😴🙃😎🤝👏👍🙏✨🔥🌿🌙🎉💡📚☕', '✍️', '❤️'];
const CHAT_TIME = new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
// Never permit an arbitrary URL in an incoming image, even if local history is corrupted.
const rasterUrl = (value) => typeof value === 'string' && value.length <= 350_000 && /^data:image\/(?:webp|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(value);

function paintChatCount(target, count, label) {
  if (!target) return;
  let badge = target.querySelector('.wf-message-count');
  if (count) {
    if (!badge) {
      badge = node('span', 'wf-message-count');
      badge.setAttribute('aria-hidden', 'true');
      target.append(badge);
    }
    badge.textContent = countLabel(count);
  } else badge?.remove();
  target.setAttribute('aria-label', count ? `${label}，${count} 条私聊未读` : label);
}

function readLocal(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; }
  catch { return fallback; }
}

function writeLocal(key, value) {
  try {
    if (value == null || value === '') localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch { return false; }
}

function chatHistory(signal) {
  let opening;
  function open() {
    return opening ??= new Promise((resolve, reject) => {
      const req = indexedDB.open('writing-friends-chat', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('messages', { keyPath: ['thread', 'senderId', 'id'] }).createIndex('thread', 'thread');
      req.onerror = req.onblocked = () => reject(new Error('无法打开本机聊天记录。'));
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => { db.close(); opening = undefined; };
        if (signal.aborted) db.close();
        resolve(db);
      };
    }).catch((error) => { opening = undefined; throw error; });
  }
  signal.addEventListener('abort', () => { void opening?.then((db) => db.close(), () => {}); }, { once: true });
  return {
    async read(thread) {
      const db = await open();
      return new Promise((resolve, reject) => {
        const req = db.transaction('messages').objectStore('messages').index('thread').getAll(thread);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    },
    async save(thread, messages) {
      const db = await open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction('messages', 'readwrite');
        tx.oncomplete = resolve;
        tx.onabort = tx.onerror = () => reject(tx.error);
        const store = tx.objectStore('messages');
        for (const message of messages) {
          if (message.read === true) { store.put({ ...message, thread }); continue; }
          // A different tab may have learned a positive receipt after this tab's last poll.
          const existing = store.get([thread, message.senderId, message.id]);
          existing.onsuccess = () => store.put({ ...message, thread, ...(existing.result?.read === true ? { read: true } : {}) });
        }
      });
    }
  };
}

async function compactSticker(file) {
  if (!STICKER_TYPES.includes(file.type) || file.size > 5 * 1024 * 1024) throw new Error('仅支持 PNG、JPEG、WebP、GIF，单张最多 5 MB。');
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    try { await img.decode(); }
    catch { throw new Error('无法读取这张图片。'); }
    const canvas = node('canvas');
    for (const size of [96, 72, 48]) {
      const ratio = Math.min(1, size / Math.max(img.naturalWidth, img.naturalHeight));
      canvas.width = Math.max(1, Math.round(img.naturalWidth * ratio));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * ratio));
      const context = canvas.getContext('2d');
      context.drawImage(img, 0, 0, canvas.width, canvas.height);
      const webp = canvas.toDataURL('image/webp', .8);
      if (webp.startsWith('data:image/webp;') && webp.length <= STICKER_MAX) return webp;
      if (!webp.startsWith('data:image/webp;')) {
        context.globalCompositeOperation = 'destination-over';
        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, canvas.width, canvas.height);
        const jpeg = canvas.toDataURL('image/jpeg', .78);
        if (rasterUrl(jpeg) && jpeg.length <= STICKER_MAX) return jpeg;
      }
    }
    throw new Error('这张图片无法压缩到表情所需大小。');
  } finally { URL.revokeObjectURL(url); }
}

function createChat({ api, signal, entry, onUnread }) {
  const history = chatHistory(signal);
  const layer = node('div', 'wf-chat-layer');
  const docks = Object.fromEntries(['min', 'left', 'right', 'top'].map((edge) => {
    const dock = node('div', `wf-chat-dock wf-chat-dock-${edge}`);
    dock.setAttribute('aria-label', edge === 'min' ? '最小化聊天' : '边缘收起的聊天');
    dock.hidden = true;
    layer.append(dock);
    return [edge, dock];
  }));
  document.body.append(layer);
  let account;
  let generation = new AbortController();
  let friends = new Map();
  let rooms = new Map();
  let stickers = [];
  let uploading = false;
  let sweepCursor = 0;
  let sweeping = false;
  let polling = false;
  let unreadCounts = new Map();
  let unreadRequest = false;
  let unreadEpoch = 0;
  let readFrame = null;
  const visible = () => !document.hidden && navigator.onLine !== false;
  const prefix = () => `writing-friends.chat.v1:${JSON.stringify([location.origin, account])}`;
  const stickerKey = () => `${prefix()}:stickers`;
  const threadKey = (id) => JSON.stringify([location.origin, account, id]);

  function paintDock(v) { paintChatCount(v.tab, unreadCounts.get(v.id), `恢复与${personName(v.person)}的聊天`); }
  function updateUnread(counts) {
    if (counts.size === unreadCounts.size && [...counts].every(([id, count]) => unreadCounts.get(id) === count)) return;
    unreadCounts = counts;
    onUnread();
    for (const v of rooms.values()) if (v.tab) paintDock(v);
  }

  async function refreshUnread() {
    if (unreadRequest || !account || !visible()) return;
    unreadRequest = true;
    const { signal: scope } = generation;
    const epoch = unreadEpoch;
    try {
      const counts = (await api.get('/chat/unread', { signal: scope }))?.unread;
      if (scope.aborted || epoch !== unreadEpoch || !counts || typeof counts !== 'object' || Array.isArray(counts)) return;
      const valid = new Map();
      for (const id of friends.keys()) {
        const count = Object.hasOwn(counts, id) && counts[id];
        if (Number.isSafeInteger(count) && count > 0) valid.set(id, count);
      }
      updateUnread(valid);
    } catch { /* Keep the last known counts during a sync failure. */ }
    finally {
      if (!scope.aborted) {
        unreadRequest = false;
        if (epoch !== unreadEpoch) void refreshUnread();
      }
    }
  }

  function notice(v) {
    if (!v.box) return;
    const pending = v.pending && !v.sending;
    v.note.textContent = v.actionNotice || (pending ? '有未确认的消息，可重试或取消。' : '') || v.syncNotice || v.storageNotice || '';
    v.status.hidden = !v.note.textContent;
    v.retry.hidden = v.cancel.hidden = !pending;
    v.send.disabled = v.sending || !!v.pending;
  }

  function saveDraft(v, text) {
    v.draft = text;
    if (!writeLocal(v.draftKey, text)) v.storageNotice = '无法保存本机草稿；关闭页面前请复制未发送的文字。';
  }

  function acknowledge(v, message) {
    if (v.pending?.id !== message.id || message.senderId !== v.me) return;
    const pending = v.pending;
    v.pending = null;
    if (!writeLocal(v.pendingKey, null)) v.storageNotice = '无法更新本机待发记录。';
    if (pending.text != null && v.draft === pending.draft) {
      saveDraft(v, '');
      if (v.input) v.input.value = '';
    }
    v.actionNotice = '';
  }

  function merge(v, messages, persist = true, live = false) {
    let changed = false;
    const snapshot = live === 'snapshot' ? new Set() : null;
    for (const raw of messages) {
      if (!raw || typeof raw.id !== 'string' || !Number.isSafeInteger(raw.ts) || raw.ts < 0 || raw.ts > 8.64e15 || raw.senderId == null) continue;
      const senderId = String(raw.senderId);
      if (senderId !== v.me && senderId !== v.id) continue;
      const recommendation = raw.recommendation;
      const content = typeof raw.text === 'string' && raw.text.length > 0 ? { text: raw.text } : rasterUrl(raw.image) ? { image: raw.image }
        : recommendation && ['shelf', 'manuscript', 'local', 'character'].includes(recommendation.kind) && typeof recommendation.title === 'string'
          ? { recommendation: { kind: recommendation.kind, title: recommendation.title, author: String(recommendation.author || '') } } : null;
      if (!content) continue;
      const key = JSON.stringify([senderId, raw.id]);
      const previous = v.messages.get(key);
      const read = previous?.read === true || raw.read === true;
      const message = previous
        ? (read && !previous.read ? { ...previous, read: true } : previous)
        : { id: raw.id, senderId, ts: raw.ts, ...content, ...(read ? { read: true } : {}) };
      acknowledge(v, message);
      snapshot?.add(key);
      if (live && !v.live.has(key)) { if (!snapshot) v.live.add(key); changed = true; }
      if (previous && (previous.read === true || !read)) continue;
      v.messages.set(key, message);
      if (persist) v.dirty.set(key, message);
      changed = true;
    }
    if (snapshot) {
      if (!changed && [...v.live].some((key) => !snapshot.has(key))) changed = true;
      v.live = snapshot;
    }
    if (changed) renderThread(v);
    notice(v);
  }

  async function flush(v) {
    if (v.flushing || !v.dirty.size) return v.flushing;
    return v.flushing = (async () => {
      try {
        while (v.dirty.size) {
          const batch = [...v.dirty.entries()];
          await history.save(v.key, batch.map(([, message]) => message));
          for (const [key, message] of batch) if (v.dirty.get(key) === message) v.dirty.delete(key);
        }
      } catch { v.storageNotice = '无法保存本机聊天记录，当前窗口仍可查看。'; }
      finally { v.flushing = null; notice(v); }
    })();
  }

  function room(person) {
    const id = String(person.id);
    if (!rooms.has(id)) {
      const key = threadKey(id);
      const draftKey = `${prefix()}:draft:${JSON.stringify(id)}`;
      const pendingKey = `${prefix()}:pending:${JSON.stringify(id)}`;
      const draft = readLocal(draftKey, '');
      const pending = readLocal(pendingKey, null);
      rooms.set(id, { id, key, person, me: account, draftKey, pendingKey, draft: typeof draft === 'string' ? draft : '',
        pending: pending && typeof pending.id === 'string' && (typeof pending.text === 'string' || rasterUrl(pending.image) || pending.recommendation) ? pending : null,
        messages: new Map(), live: new Set(), dirty: new Map(), abort: generation.signal, scrollBottom: true });
    }
    return rooms.get(id);
  }

  async function sync(v) {
    if (v.syncing || v.abort.aborted || !friends.has(v.id)) return;
    v.syncing = true;
    try {
      const result = await api.get(`/chat/${encodeURIComponent(v.id)}`, { signal: v.abort });
      if (v.abort.aborted) return;
      if (!Array.isArray(result?.messages)) throw new Error('未收到消息列表。');
      v.syncNotice = '';
      merge(v, result.messages, true, 'snapshot');
      checkVisible();
    } catch {
      if (!v.abort.aborted) v.syncNotice = '暂时无法同步；已保存的本机记录不会删除。';
    } finally {
      v.syncing = false;
      if (!v.abort.aborted) { notice(v); await flush(v); }
    }
  }

  async function sendPending(v) {
    if (!v.pending || v.sending || v.abort.aborted) return;
    if (!friends.has(v.id)) { v.actionNotice = '好友关系已变更，无法发送新消息。'; notice(v); return; }
    v.sending = true;
    const { id, text, image, recommendation } = v.pending;
    v.actionNotice = '正在发送…';
    notice(v);
    try {
      const content = recommendation ? { id, recommendation } : text != null ? { id, text } : { id, image };
      const result = await api.post(`/chat/${encodeURIComponent(v.id)}`, content, { signal: v.abort });
      if (v.abort.aborted) return;
      if (result?.message?.id !== id || String(result.message.senderId) !== v.me) throw new Error('未收到发送确认。');
      merge(v, [result.message], true, true);
      if (v.pending?.id === id) throw new Error('未收到有效的发送确认。');
    } catch (error) {
      if (!v.abort.aborted && v.pending?.id === id) v.actionNotice = `未确认发送：${error?.message || '请稍后重试。'}`;
    } finally {
      v.sending = false;
      if (!v.abort.aborted) { notice(v); void flush(v); }
    }
  }

  function queueMessage(v, content) {
    if (v.pending) { v.actionNotice = '请先处理上一条未确认的消息。'; notice(v); return; }
    if (!friends.has(v.id)) { v.actionNotice = '好友关系已变更，无法发送新消息。'; notice(v); return; }
    const id = globalThis.crypto?.randomUUID?.() || `msg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    v.pending = { id, ...content, ...(content.text != null ? { draft: v.draft } : {}) };
    if (!writeLocal(v.pendingKey, v.pending)) v.storageNotice = '无法保存本机待发记录；请勿刷新页面。';
    void sendPending(v);
  }

  const recommendationRoute = peer => `/chat/${encodeURIComponent(peer)}/recommendations`;

  async function readRecommendation(v, message, trigger) {
    const route = `${recommendationRoute(v.id)}/${encodeURIComponent(message.senderId)}/${encodeURIComponent(message.id)}`;
    try {
      const result = await api.get(route, { signal: v.abort });
      if (v.abort.aborted) return;
      let opening;
      window.dispatchEvent(new CustomEvent('ling:ebook-recommendation', { detail: {
        ...result, trigger, signal: v.abort, respond: task => { opening = task; },
        loadChapter: async (id, signal) => (await api.get(`${route}/chapters/${encodeURIComponent(id)}`, { signal })).text
      } }));
      if (!opening) throw new Error('请先启用电子书插件，再打开这条荐书。');
      await opening;
      if (!v.abort.aborted) { v.actionNotice = ''; notice(v); }
    } catch (error) {
      if (!v.abort.aborted) { v.actionNotice = error?.message || '暂时无法打开荐书。'; notice(v); }
    }
  }

  async function pickRecommendation(v) {
    if (v.recommendPicker || v.pending || v.abort.aborted) return;
    const dialog = v.recommendPicker = node('dialog', 'wf-book-picker');
    dialog.setAttribute('aria-label', '推荐书籍');
    const label = node('label', '', '选择要推荐的书');
    const select = node('select');
    label.append(select);
    const hint = node('p', '', '正在读取书架…');
    hint.setAttribute('role', 'status');
    const actions = node('div', 'wf-book-picker-actions');
    const cancel = control('取消', null, () => dialog.close(), v.eventOptions);
    const send = control('发送荐书', null, () => {
      const chosen = choices[Number(select.value)];
      if (!chosen) return;
      if (chosen.kind === 'manuscript' && !window.confirm('将整本书稿以只读方式分享给这位好友，72 小时内可通过此会话阅读。继续发送？')) return;
      dialog.close();
      queueMessage(v, { recommendation: chosen });
    }, v.eventOptions);
    const choices = [];
    send.disabled = true;
    select.disabled = true;
    const updateHint = () => {
      const kind = choices[Number(select.value)]?.kind;
      hint.textContent = kind === 'local' ? '发送书名和作者，原文件留在本机。' : kind === 'manuscript' ? '好友可在 72 小时内阅读这本书稿及已保存的更新。' : '好友可在会话中打开已上架的电子书。';
    };
    select.onchange = updateHint;
    actions.append(cancel, send);
    dialog.append(node('h2', '', '推荐书籍'), label, hint, actions);
    dialog.addEventListener('close', () => { dialog.remove(); v.recommendPicker = null; if (v.bookButton?.isConnected) v.bookButton.focus(); }, { once: true });
    document.body.append(dialog);
    dialog.showModal();
    try {
      let local;
      window.dispatchEvent(new CustomEvent('ling:ebook-local-list', { detail: { respond: result => { local = Promise.resolve(result).catch(() => []); } } }));
      const [{ shelf, manuscripts }, imported] = await Promise.all([api.get(recommendationRoute(v.id), { signal: v.abort }), local || []]);
      if (!dialog.open) return;
      for (const [kind, title, items] of [['shelf', '推荐书架', shelf], ['manuscript', '我的书稿', manuscripts], ['local', '我的本地电子书', imported]]) {
        if (!items?.length) continue;
        const group = node('optgroup');
        group.label = title;
        for (const item of items) {
          const option = node('option', '', item.title);
          option.value = String(choices.length);
          choices.push(kind === 'local' ? { kind, title: item.title.slice(0, 200), author: item.author.slice(0, 160) } : { kind, sourceId: item.id });
          group.append(option);
        }
        select.append(group);
      }
      select.disabled = send.disabled = !choices.length;
      if (choices.length) { updateHint(); select.focus(); }
      else hint.textContent = '目前没有可推荐的书籍。';
    } catch (error) { if (dialog.open) hint.textContent = error?.message || '无法读取书架。'; }
  }

  function renderThread(v) {
    if (!v.thread) return;
    const { thread } = v;
    const before = thread.scrollTop;
    const bottom = v.scrollBottom || thread.scrollHeight - before - thread.clientHeight < 24;
    const fragment = document.createDocumentFragment();
    const messages = [...v.messages.values()].sort((a, b) => a.ts - b.ts);
    const alive = (message) => v.live.has(JSON.stringify([message.senderId, message.id]));
    let divider = false;
    if (!messages.length) fragment.append(node('p', 'wf-chat-muted', '还没有消息，打个招呼吧。'));
    for (const message of messages) {
      const own = message.senderId === v.me;
      const row = node('div', `wf-chat-row${own ? ' wf-chat-own' : ''}`);
      if (!own && !message.read && alive(message)) {
        row.dataset.wfReadCandidate = message.id;
        if (!divider) { fragment.append(node('div', 'wf-chat-unread-divider', '以下是新消息')); divider = true; }
      }
      const bubble = node('div', 'wf-chat-bubble', message.text);
      if (message.image) {
        const img = node('img');
        img.src = message.image;
        img.alt = '自定义表情';
        bubble.append(img);
      }
      if (message.recommendation) {
        const rec = message.recommendation;
        const card = node('div', 'wf-book-card');
        card.append(node('small', '', rec.kind === 'manuscript' ? '书稿推荐' : '电子书推荐'), node('strong', '', rec.title));
        if (rec.author) card.append(node('span', '', rec.author));
        if (rec.kind === 'character') card.append(node('span', '', '人物设定卡片'));
        if (rec.kind === 'character' && rec.snapshot) {
          const save = button('保存到人物卡册', 'wf-chat-control');
          save.onclick = () => window.dispatchEvent(new CustomEvent('ling:character-card-shared', { detail: { card: rec.snapshot } }));
          card.append(save);
        }
        if (rec.kind !== 'local') {
          const open = button('打开阅读', 'wf-chat-control');
          open.onclick = () => void readRecommendation(v, message, open);
          card.append(open);
        }
        bubble.append(card);
      }
      const time = node('time', 'wf-chat-time', `${own ? '我' : personName(v.person)} · ${CHAT_TIME.format(message.ts)}`);
      time.dateTime = new Date(message.ts).toISOString();
      row.append(bubble, time);
      if (own && (message.read || alive(message))) {
        time.append(node('span', `wf-chat-receipt${message.read ? ' wf-chat-receipt-read' : ''}`, message.read ? '✓ 已读' : '未读'));
      }
      fragment.append(row);
    }
    thread.replaceChildren(fragment);
    if (!v.box.hidden) {
      v.scrollBottom = false;
      thread.scrollTop = bottom ? thread.scrollHeight : before;
    }
    checkVisible();
  }

  function canRead() {
    return account && visible() && document.hasFocus() && !document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]:not([hidden])');
  }

  function bubbleVisible(bubble, clip) {
    const rect = bubble.getBoundingClientRect();
    const x1 = Math.max(rect.left, clip.left, 0);
    const y1 = Math.max(rect.top, clip.top, 0);
    const x2 = Math.min(rect.right, clip.right, innerWidth);
    const y2 = Math.min(rect.bottom, clip.bottom, innerHeight);
    if (x2 - x1 < Math.min(rect.width, 12) || y2 - y1 < Math.min(rect.height, 12) || x2 <= x1 || y2 <= y1) return false;
    // Hit tests include floating chats and overlays that intersection geometry alone would miss.
    for (const y of [0.25, 0.5, 0.75]) for (const x of [0.3, 0.7]) {
      if (bubble.contains(document.elementFromPoint(x1 + (x2 - x1) * x, y1 + (y2 - y1) * y))) return true;
    }
    return false;
  }

  async function markVisible(v) {
    if (!v.box || v.box.hidden || v.marking || v.abort.aborted || !friends.has(v.id) || Date.now() < (v.readRetryAt || 0)) return;
    const bounds = v.thread.getBoundingClientRect();
    const clip = { left: bounds.left + v.thread.clientLeft, top: bounds.top + v.thread.clientTop };
    clip.right = clip.left + v.thread.clientWidth;
    clip.bottom = clip.top + v.thread.clientHeight;
    const ids = [];
    for (const row of v.thread.querySelectorAll('[data-wf-read-candidate]')) {
      if (bubbleVisible(row.firstElementChild, clip)) ids.push(row.dataset.wfReadCandidate);
      if (ids.length === CHAT_READ_BATCH) break;
    }
    if (!ids.length) return;
    v.marking = true;
    try {
      const result = await api.post(`/chat/${encodeURIComponent(v.id)}/read`, { ids }, { signal: v.abort });
      if (v.abort.aborted || !friends.has(v.id)) return;
      const marked = Array.isArray(result?.readIds) ? new Set(result.readIds) : new Set();
      const confirmed = ids.filter((id) => marked.has(id)).map((id) => v.messages.get(JSON.stringify([v.id, id]))).filter((message) => message && !message.read);
      if (confirmed.length) {
        ++unreadEpoch;
        const counts = new Map(unreadCounts);
        const count = (counts.get(v.id) || 0) - confirmed.length;
        if (count > 0) counts.set(v.id, count); else counts.delete(v.id);
        updateUnread(counts);
        merge(v, confirmed.map((message) => ({ ...message, read: true })));
        void flush(v);
        void refreshUnread();
      }
      if (confirmed.length !== ids.length) v.readRetryAt = Date.now() + CHAT_POLL_MS;
    } catch { v.readRetryAt = Date.now() + CHAT_POLL_MS; }
    finally { v.marking = false; }
  }

  function checkVisible() {
    if (readFrame != null || !canRead()) return;
    readFrame = requestAnimationFrame(() => {
      readFrame = null;
      if (canRead()) for (const v of rooms.values()) void markVisible(v);
    });
  }

  function control(text, label, fn, options) {
    const result = button(text, 'wf-chat-button');
    if (label) { result.setAttribute('aria-label', label); result.title = label; }
    result.addEventListener('click', fn, options);
    return result;
  }

  function drawPicker(v) {
    if (!v.picker || v.picker.hidden) return;
    const { built, custom, add, hint, grid, input } = v;
    const local = v.customSelected;
    built.setAttribute('aria-pressed', String(!local));
    custom.setAttribute('aria-pressed', String(local));
    custom.textContent = `自定义 ${stickers.length}/${STICKER_LIMIT}`;
    add.hidden = !local;
    add.disabled = uploading || stickers.length >= STICKER_LIMIT;
    hint.textContent = local ? '点击发送，点 × 移除；GIF 仅保留静态帧。' : '点选后插入输入框，可和文字一起发送。';
    grid.replaceChildren();
    if (!local) {
      for (const emoji of CHAT_EMOJI) grid.append(control(emoji, `插入 ${emoji}`, () => {
        if (input.value.length - (input.selectionEnd - input.selectionStart) + emoji.length > CHAT_TEXT_LIMIT) {
          v.actionNotice = `消息最多 ${CHAT_TEXT_LIMIT} 字符。`;
          notice(v);
        } else {
          input.setRangeText(emoji, input.selectionStart, input.selectionEnd, 'end');
          saveDraft(v, input.value);
        }
        togglePicker(v, false);
        input.focus();
      }));
      return;
    }
    stickers.forEach((image, index) => {
      const cell = node('div', 'wf-chat-sticker');
      const send = control('', `发送自定义表情 ${index + 1}`, () => {
        togglePicker(v, false);
        queueMessage(v, { image });
        input.focus();
      });
      const img = node('img');
      img.src = image;
      img.alt = '';
      send.append(img);
      const remove = control('×', `移除自定义表情 ${index + 1}`, () => {
        const next = stickers.filter((_, i) => index !== i);
        if (writeLocal(stickerKey(), next)) {
          stickers = next;
          redrawPickers();
          (v.grid.querySelector('.wf-chat-sticker button') || v.custom).focus();
        } else {
          v.actionNotice = '无法更新本机自定义表情。';
          notice(v);
        }
      });
      remove.classList.add('wf-chat-remove-sticker');
      cell.append(send, remove);
      grid.append(cell);
    });
  }

  function redrawPickers() { for (const v of rooms.values()) drawPicker(v); }

  function togglePicker(v, open) {
    v.picker.hidden = !open;
    v.toggle.setAttribute('aria-expanded', String(open));
    if (open) drawPicker(v);
  }

  async function upload(v, files) {
    if (uploading || !files.length) return;
    uploading = true;
    redrawPickers();
    let count = 0;
    let error = '';
    try {
      for (const file of files) {
        if (stickers.length >= STICKER_LIMIT) { error = `已达到 ${STICKER_LIMIT} 个上限。`; break; }
        let image;
        try { image = await compactSticker(file); }
        catch (e) { error = e.message; continue; }
        if (v.abort.aborted) return;
        const next = [...stickers, image];
        if (!writeLocal(stickerKey(), next)) { error = '本机存储不足或不可用。'; break; }
        stickers = next;
        count++;
      }
    } finally {
      if (!v.abort.aborted) {
        uploading = false;
        v.actionNotice = `已添加 ${count} 个表情。${error}`;
        redrawPickers();
        notice(v);
      }
    }
  }

  const clamp = (value, min, max) => Math.min(Math.max(value, min), Math.max(min, max));
  function place(v, rect = v.rect) {
    const availableWidth = Math.max(1, innerWidth - 16);
    const availableHeight = Math.max(1, innerHeight - 16);
    const w = clamp(rect.w, Math.min(310, availableWidth), availableWidth);
    const h = clamp(rect.h, Math.min(310, availableHeight), availableHeight);
    const x = clamp(rect.x, 8, innerWidth - 8 - w);
    const y = clamp(rect.y, 8, innerHeight - 8 - h);
    v.rect = { x, y, w, h };
    Object.assign(v.box.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
  }
  function raise(v) {
    // A single bounded stacking context stays beneath the host's modal layers.
    const windows = [...layer.querySelectorAll('.wf-chat')].filter((box) => box !== v.box);
    windows.sort((a, b) => Number(a.style.zIndex) - Number(b.style.zIndex));
    windows.forEach((box, i) => { box.style.zIndex = String(i + 1); });
    v.box.style.zIndex = String(windows.length + 1);
    checkVisible();
  }
  function refreshDocks() { for (const dock of Object.values(docks)) dock.hidden = !dock.childElementCount; }
  function conceal(v, edge) {
    v.box.hidden = true;
    togglePicker(v, false);
    v.tab?.remove();
    const marker = { left: '›', right: '‹', top: '⌄', min: '↗' }[edge];
    v.tab = control('', `恢复与${personName(v.person)}的聊天`, () => show(v), v.eventOptions);
    v.tab.append(node('span', 'wf-chat-dock-name', `${marker} ${personName(v.person)}`));
    docks[edge].append(v.tab);
    paintDock(v);
    refreshDocks();
    v.tab.focus();
    checkVisible();
  }
  function show(v) {
    v.tab?.remove();
    v.tab = null;
    refreshDocks();
    v.box.hidden = false;
    place(v);
    raise(v);
    renderThread(v);
    v.input.focus({ preventScroll: true });
    if (visible()) void sync(v);
  }
  function close(v, restore = false) {
    if (v.recommendPicker?.open) v.recommendPicker.close();
    v.viewController?.abort();
    v.tab?.remove();
    v.box?.remove();
    Object.assign(v, { box: null, tab: null, thread: null, picker: null, input: null });
    refreshDocks();
    if (restore) entry.focus({ preventScroll: true });
  }

  function gesture(v, target, resize = false) {
    let start;
    const options = v.eventOptions;
    target.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || !event.isPrimary || event.target.closest('button')) return;
      event.preventDefault();
      raise(v);
      start = { pointer: event.pointerId, x: event.clientX, y: event.clientY, rect: { ...v.rect } };
      target.setPointerCapture(event.pointerId);
    }, options);
    target.addEventListener('pointermove', (event) => {
      if (start?.pointer !== event.pointerId) return;
      const { x, y, rect } = start;
      const dx = event.clientX - x;
      const dy = event.clientY - y;
      place(v, resize ? { ...rect, w: rect.w + dx, h: rect.h + dy } : { ...rect, x: rect.x + dx, y: rect.y + dy });
    }, options);
    target.addEventListener('pointerup', (event) => {
      if (start?.pointer !== event.pointerId) return;
      const { clientX: x, clientY: y } = event;
      const moved = Math.hypot(x - start.x, y - start.y) > 10;
      start = null;
      if (resize || !moved) return;
      const edge = x < 28 ? 'left' : x > innerWidth - 28 ? 'right' : y < 28 ? 'top' : null;
      if (edge) conceal(v, edge);
    }, options);
    target.addEventListener('lostpointercapture', () => { start = null; }, options);
  }

  function makeView(v) {
    v.viewController = new AbortController();
    const options = v.eventOptions = { signal: v.viewController.signal };
    const box = v.box = node('section', 'wf-chat');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', `与${personName(v.person)}聊天`);
    const bar = node('header', 'wf-chat-bar');
    v.title = node('strong', 'wf-chat-name', `${personName(v.person)} · 聊天`);
    bar.append(v.title,
      control('靠边', '隐藏到右边缘', () => conceal(v, 'right'), options),
      control('最小', '最小化聊天', () => conceal(v, 'min'), options),
      control('×', '关闭聊天', () => close(v, true), options));
    v.thread = node('div', 'wf-chat-thread');
    v.thread.setAttribute('role', 'region');
    v.thread.setAttribute('aria-label', '聊天记录');
    v.thread.tabIndex = 0;
    v.thread.addEventListener('scroll', checkVisible, { ...options, passive: true });
    const compose = node('div', 'wf-chat-compose');
    const input = v.input = node('textarea');
    input.maxLength = CHAT_TEXT_LIMIT;
    input.placeholder = '输入消息…';
    input.setAttribute('aria-label', '消息内容');
    input.value = v.draft;
    v.status = node('div', 'wf-chat-status');
    v.note = node('span');
    v.note.setAttribute('role', 'status');
    v.retry = control('重试', '重试未确认的消息', () => void sendPending(v), options);
    v.cancel = control('取消', '取消待发记录，保留文字草稿', () => {
      v.pending = null;
      v.actionNotice = '';
      if (!writeLocal(v.pendingKey, null)) v.storageNotice = '无法更新本机待发记录。';
      notice(v);
      input.focus();
    }, options);
    v.status.append(v.note, v.retry, v.cancel);
    const submit = () => {
      const text = input.value.trim();
      if (!text || text.length > CHAT_TEXT_LIMIT || v.sending) return;
      togglePicker(v, false);
      queueMessage(v, { text });
      input.focus();
    };
    input.addEventListener('input', () => {
      saveDraft(v, input.value);
      if (!v.pending) v.actionNotice = '';
      notice(v);
    }, options);
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.shiftKey || e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      e.stopPropagation();
      submit();
    }, options);
    box.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || e.isComposing || v.picker.hidden) return;
      e.stopPropagation();
      e.preventDefault();
      togglePicker(v, false);
      v.toggle.focus();
    }, options);
    box.addEventListener('pointerdown', () => raise(v), options);
    box.addEventListener('focusin', () => raise(v), options);
    const tools = node('div', 'wf-chat-tools');
    v.toggle = control('☺ 表情', '打开表情面板', () => togglePicker(v, v.picker.hidden), options);
    v.toggle.setAttribute('aria-expanded', 'false');
    v.send = control('发送', null, submit, options);
    v.send.classList.add('wf-chat-primary');
    v.bookButton = control('荐书', '推荐书籍', () => void pickRecommendation(v), options);
    tools.append(v.toggle, v.bookButton, node('small', '', 'Enter 发送 · Shift+Enter 换行'), v.send);
    v.picker = node('div', 'wf-chat-picker');
    v.picker.hidden = true;
    const tabs = node('div', 'wf-chat-picker-tabs');
    const file = node('input');
    file.type = 'file'; file.accept = STICKER_TYPES.join(','); file.multiple = true; file.hidden = true;
    file.addEventListener('change', () => {
      const selected = [...file.files];
      file.value = '';
      void upload(v, selected);
    }, options);
    v.built = control('Emoji', null, () => { v.customSelected = false; drawPicker(v); }, options);
    v.custom = control('自定义', null, () => { v.customSelected = true; drawPicker(v); }, options);
    v.add = control('＋ 上传', '上传自定义表情', () => file.click(), options);
    tabs.append(v.built, v.custom, v.add);
    v.hint = node('small', 'wf-chat-muted');
    v.grid = node('div', 'wf-chat-picker-grid');
    v.picker.append(tabs, v.hint, v.grid, file);
    compose.append(v.picker, v.status, input, tools);
    const grip = node('span', 'wf-chat-grip');
    grip.setAttribute('aria-hidden', 'true');
    box.append(bar, v.thread, compose, grip);
    layer.append(box);
    const offset = (layer.querySelectorAll('.wf-chat').length - 1) % 5 * 29;
    v.rect ??= { x: innerWidth - 468 - offset, y: 111 + offset, w: 435, h: 448 };
    gesture(v, bar);
    gesture(v, grip, true);
    notice(v);
  }

  async function loadLocal(v) {
    if (v.localLoaded || v.localLoading) return;
    v.localLoading = true;
    try {
      const records = await history.read(v.key);
      if (v.abort.aborted) return;
      merge(v, records, false);
      v.localLoaded = true;
    } catch { if (!v.abort.aborted) v.storageNotice = '暂时无法读取本机聊天记录。'; }
    finally { v.localLoading = false; notice(v); }
  }

  async function poll() {
    if (polling || !account || !visible()) return;
    polling = true;
    const { signal: scope } = generation;
    try {
      const windows = [...rooms.values()].filter((v) => v.box && !v.box.hidden);
      // Bound concurrent network responses even if many windows are open.
      for (let i = 0; i < windows.length && !scope.aborted; i += 3) await Promise.all(windows.slice(i, i + 3).map(sync));
    } finally { if (!scope.aborted) polling = false; }
  }

  async function sweep() {
    if (sweeping || !account || !visible()) return;
    const peers = [...friends.values()].filter((person) => {
      const box = rooms.get(String(person.id))?.box;
      return !box || box.hidden;
    });
    if (!peers.length) return;
    sweeping = true;
    const { signal: scope } = generation;
    try {
      for (let i = 0; i < Math.min(3, peers.length) && !scope.aborted; i++) {
        const person = peers[sweepCursor++ % peers.length];
        const v = room(person);
        await sync(v);
        // A background sweep archives history without retaining all unopened peers in memory.
        await flush(v);
        if (!scope.aborted && !v.box && !v.dirty.size && !v.pending) rooms.delete(v.id);
      }
    } finally { if (!scope.aborted) sweeping = false; }
  }

  const refreshActive = () => { void poll(); void refreshUnread(); checkVisible(); };
  const timers = [setInterval(refreshActive, CHAT_POLL_MS), setInterval(() => void sweep(), CHAT_SWEEP_MS)];
  window.addEventListener('resize', () => { for (const v of rooms.values()) if (v.box) place(v); checkVisible(); }, { signal });
  document.addEventListener('visibilitychange', () => { refreshActive(); void sweep(); }, { signal });
  window.addEventListener('focus', refreshActive, { signal });
  window.addEventListener('online', () => { refreshActive(); void sweep(); }, { signal });
  window.addEventListener('storage', (event) => {
    if (!account || event.key !== stickerKey()) return;
    const local = readLocal(stickerKey(), []);
    stickers = Array.isArray(local) ? local.filter(rasterUrl).slice(0, STICKER_LIMIT) : [];
    redrawPickers();
  }, { signal });
  document.addEventListener('pointerdown', (e) => {
    for (const v of rooms.values()) if (v.picker && !v.picker.hidden && !v.picker.contains(e.target) && !v.toggle.contains(e.target)) togglePicker(v, false);
  }, { signal, capture: true });
  signal.addEventListener('abort', () => {
    generation.abort();
    if (readFrame != null) cancelAnimationFrame(readFrame);
    for (const timer of timers) clearInterval(timer);
    for (const v of rooms.values()) close(v);
    layer.remove();
  }, { once: true });

  return {
    checkVisible,
    unread: () => ({ counts: unreadCounts, total: [...unreadCounts.values()].reduce((sum, count) => sum + count, 0) }),
    setAccount(id) {
      const next = id == null ? null : String(id);
      if (next === account) return;
      generation.abort();
      for (const v of rooms.values()) close(v);
      generation = new AbortController();
      account = next;
      rooms = new Map();
      friends = new Map();
      unreadRequest = uploading = polling = sweeping = false;
      updateUnread(new Map());
      sweepCursor = 0;
      const local = readLocal(stickerKey(), []);
      stickers = account && Array.isArray(local) ? local.filter(rasterUrl).slice(0, STICKER_LIMIT) : [];
    },
    setFriends(people) {
      const start = !friends.size;
      friends = new Map(people.map((person) => [String(person.id), person]));
      if ([...unreadCounts.keys()].some((id) => !friends.has(id))) updateUnread(new Map([...unreadCounts].filter(([id]) => friends.has(id))));
      for (const v of rooms.values()) {
        const person = friends.get(v.id);
        if (!person) { close(v); continue; }
        const renamed = personName(v.person) !== personName(person);
        v.person = person;
        if (renamed && v.box) {
          v.title.textContent = `${personName(person)} · 聊天`;
          v.box.setAttribute('aria-label', `与${personName(person)}聊天`);
          if (v.tab) {
            const title = v.tab.querySelector('.wf-chat-dock-name');
            title.textContent = `${title.textContent.split(' ', 1)[0]} ${personName(person)}`;
            paintDock(v);
          }
          renderThread(v);
        }
      }
      if (start && friends.size) { void sweep(); void refreshUnread(); }
    },
    open(person) {
      if (!account || signal.aborted) return;
      const v = room(person);
      if (!v.box) { makeView(v); void loadLocal(v); }
      show(v);
    }
  };
}
