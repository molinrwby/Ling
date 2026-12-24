function node(tag, cls, text) { const element = document.createElement(tag); if (cls) element.className = cls; if (text != null) element.textContent = text; return element; }

export function activate(ctx) {
  let root;
  let state = { templates: [], cardbook: [], bookCards: [] };
  let bookId = null;
  let activeTab = 'book';
  let selected = null;
  let links = [];

  async function load() {
    const next = ctx.app.getState(); bookId = next.activeBookId || null;
    try { state = await ctx.api.get(`/state${bookId ? `?bookId=${encodeURIComponent(bookId)}` : ''}`); if (bookId) { const chapterId = next.activeChapterId; links = chapterId ? (await ctx.api.get(`/links?bookId=${encodeURIComponent(bookId)}&chapterId=${encodeURIComponent(chapterId)}`)).links : []; } } catch { state = { templates: [], cardbook: [], bookCards: [] }; links = []; }
    render();
  }
  function cards() { return activeTab === 'book' ? state.bookCards : state.cardbook; }
  function openCard(card) { selected = card; render(); }
  function render() {
    if (!root) return;
    root.replaceChildren(); const panel = node('section', 'character-cards');
    const tabs = node('div', 'cc-tabs');
    for (const [key, label] of [['book', '当前作品'], ['cardbook', '人物卡册'], ['templates', '卡片模板']]) { const button = node('button', '', label); button.setAttribute('aria-selected', String(activeTab === key)); button.onclick = () => { activeTab = key; selected = null; render(); }; tabs.append(button); }
    panel.append(tabs);
    if (!bookId && activeTab === 'book') panel.append(node('p', 'cc-muted', '打开一本书后管理作品人物卡。'));
    else if (activeTab === 'templates') renderTemplates(panel);
    else if (selected) renderEditor(panel, selected);
    else renderList(panel);
    root.append(panel);
  }
  function renderTemplates(panel) {
    panel.append(node('p', 'cc-muted', '用 JSON 字段定义模板。字段支持 text、longtext、select 和 tags。'));
    const name = document.createElement('input'); name.placeholder = '模板名称'; name.setAttribute('aria-label', '模板名称');
    const fields = document.createElement('textarea'); fields.rows = 8; fields.value = JSON.stringify([{ id: 'identity', label: '身份', type: 'text', group: '基础信息' }], null, 2); fields.setAttribute('aria-label', '模板字段 JSON');
    const save = node('button', '', '保存新模板'); save.onclick = async () => { try { const parsed = JSON.parse(fields.value); await ctx.api.post('/templates', { name: name.value, fields: parsed }); ctx.app.notify('模板已保存。'); await load(); } catch (error) { ctx.app.notify(error.message || '模板格式无效。', { type: 'error' }); } };
    panel.append(node('label', '', '模板名称'), name, node('label', '', '字段 JSON'), fields, save);
    const list = node('div', 'cc-list'); for (const template of state.templates) { const row = node('article', 'cc-card'); row.append(node('strong', '', template.name), node('div', 'cc-muted', `${template.fields.length} 个字段`)); if (template.id !== 'character-default') { const remove = node('button', '', '删除模板'); remove.onclick = async () => { await ctx.api.delete(`/templates/${template.id}`); await load(); }; row.append(remove); } list.append(row); } panel.append(list);
  }
  function renderList(panel) {
    const actions = node('div', 'cc-actions');
    const create = node('button', '', '新建人物卡'); create.onclick = async () => { const result = await ctx.api.post('/cards', { title: '未命名人物', templateId: state.templates[0]?.id }); selected = result.card; await load(); }; actions.append(create);
    if (activeTab === 'cardbook') panel.append(node('p', 'cc-muted', '卡册中的人物可以复制到任何作品。'));
    else { const refresh = node('button', '', '刷新'); refresh.onclick = load; actions.append(refresh); }
    panel.append(actions);
    const list = node('div', 'cc-list'); const entries = cards();
    if (!entries.length) list.append(node('p', 'cc-muted', '还没有人物卡。'));
    for (const card of entries) { const article = node('article', 'cc-card'); article.append(node('strong', '', card.title), node('div', 'cc-muted', (card.aliases || []).join('、'))); const row = node('div', 'cc-actions'); const edit = node('button', '', '编辑'); edit.onclick = () => openCard(card); row.append(edit); if (activeTab === 'cardbook' && bookId) { const copy = node('button', '', '复制到当前作品'); copy.onclick = async () => { await ctx.api.post(`/books/${bookId}/cards/${card.id}`); await load(); }; row.append(copy); } article.append(row); list.append(article); }
    panel.append(list);
  }
  function renderEditor(panel, card) {
    const title = document.createElement('input'); title.value = card.title; title.setAttribute('aria-label', '人物名称'); panel.append(node('label', '', '人物名称'), title);
    const aliases = document.createElement('input'); aliases.value = (card.aliases || []).join('、'); aliases.setAttribute('aria-label', '人物别名'); panel.append(node('label', '', '别名（用顿号分隔）'), aliases);
    const fields = state.templates.find(item => item.id === card.templateId)?.fields || [];
    const values = card.values || {};
    for (const field of fields) { const label = node('label', '', field.label); const input = field.type === 'longtext' ? document.createElement('textarea') : document.createElement('input'); input.value = values[field.id] || ''; input.dataset.field = field.id; label.append(input); panel.append(label); }
    const actions = node('div', 'cc-actions'); const save = node('button', '', '保存'); save.onclick = async () => { const nextValues = {}; panel.querySelectorAll('[data-field]').forEach(input => { nextValues[input.dataset.field] = input.value; }); const route = activeTab === 'book' ? `/books/${bookId}/cards/${card.id}` : `/cards/${card.id}`; await ctx.api.patch(route, { title: title.value, aliases: aliases.value.split('、').map(item => item.trim()).filter(Boolean), values: nextValues }); selected = null; await load(); }; const share = node('button', '', '发送给好友'); share.onclick = async () => { const overview = await fetch('/api/ext/writing-friends/overview').then(response => response.ok ? response.json() : null).catch(() => null); const friends = overview?.friends || []; if (!friends.length) return ctx.app.notify('请先在写作好友中添加好友。'); const chooser = document.createElement('dialog'); chooser.className = 'cc-share-dialog'; const select = document.createElement('select'); friends.forEach(friend => { const option = document.createElement('option'); option.value = friend.id; option.textContent = friend.displayName || friend.username; select.append(option); }); const send = node('button', '', '发送'); const cancel = node('button', '', '取消'); const titleNode = node('h3', '', '选择好友'); chooser.append(titleNode, select, send, cancel); document.body.append(chooser); cancel.onclick = () => chooser.close(); send.onclick = async () => { const friend = friends.find(item => item.id === select.value); const snapshot = { title: title.value, aliases: aliases.value.split('、').map(item => item.trim()).filter(Boolean), values: Object.fromEntries([...panel.querySelectorAll('[data-field]')].map(input => [input.dataset.field, input.value])) }; const response = await fetch(`/api/ext/writing-friends/chat/${encodeURIComponent(friend.id)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: crypto.randomUUID(), recommendation: { kind: 'character', title: title.value, snapshot } }) }); if (!response.ok) throw new Error('人物卡发送失败。'); chooser.close(); ctx.app.notify(`已发送给${friend.displayName || friend.username}。`); }; chooser.addEventListener('close', () => chooser.remove(), { once: true }); chooser.showModal(); }; const back = node('button', '', '返回'); back.onclick = () => { selected = null; render(); }; actions.append(save, share, back); panel.append(actions);
  }
  const panelDefinition = { id: 'character-cards', title: '人物设定册', description: '管理作品人物和独立人物卡册', icon: '人', mount(mountRoot) { root = mountRoot; void load(); return () => { root = null; }; } };
  const offPanel = ctx.ui.addPanel(panelDefinition);
  const offCommand = ctx.ui.addCommand({ id: 'open', title: '打开人物设定册', showInTools: true, hint: '管理人物卡和人物卡册', keywords: ['人物', '角色', '人设'], run: () => ctx.app.openExtensions('tools', `${ctx.plugin.id}:character-cards`) });
  const offMenu = ctx.ui.addEditorMenu({ id: 'link-character', label: '关联人物', title: '把选中的人名关联到人物卡', allowReadOnly: true, run: async ({ text }) => { if (!bookId || !text.trim()) return; const card = state.bookCards.find(item => item.title === text.trim() || item.aliases?.includes(text.trim())); if (card) { await ctx.api.post('/links', { bookId, cardId: card.id, chapterId: ctx.app.getActiveChapter()?.id, text: text.trim() }); ctx.app.notify(`已关联人物《${card.title}》。`); } else ctx.app.notify('请先在当前作品中创建同名人物卡。'); } });
  function findTextRange(container, value, x, y) {
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    let current;
    while ((current = walker.nextNode())) {
      const text = current.nodeValue || ''; let start = text.indexOf(value);
      while (start >= 0) { const range = document.createRange(); range.setStart(current, start); range.setEnd(current, start + value.length); const rect = range.getBoundingClientRect(); if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) return range; start = text.indexOf(value, start + 1); }
    }
    return null;
  }
  const onEditorClick = event => { if (!bookId || !links.length || event.target.closest('button,input,textarea,select,a')) return; const editor = event.target.closest('.cm-content,.tiptap'); if (!editor) return; const link = links.find(item => item.text && findTextRange(editor, item.text, event.clientX, event.clientY)); if (link) { selected = state.bookCards.find(card => card.id === link.cardId) || null; if (selected) { activeTab = 'book'; ctx.app.openExtensions('tools', `${ctx.plugin.id}:character-cards`); render(); } } };
  document.addEventListener('click', onEditorClick, true);
  const onSharedCard = event => { const card = event.detail?.card; if (!card) return; void ctx.api.post('/cards', { title: card.title, aliases: card.aliases || [], templateId: state.templates[0]?.id, values: card.values || {} }).then(() => ctx.app.notify('人物卡已保存到人物卡册。')); };
  window.addEventListener('ling:character-card-shared', onSharedCard);
  const offState = ctx.onState?.(next => { if (next.activeBookId !== bookId) void load(); });
  return () => { offPanel?.(); offCommand?.(); offMenu?.(); offState?.(); window.removeEventListener('ling:character-card-shared', onSharedCard); document.removeEventListener('click', onEditorClick, true); root = null; };
}
