function node(tag, cls, text) {
  const element = document.createElement(tag);
  if (cls) element.className = cls;
  if (text != null) element.textContent = text;
  return element;
}

const FIELD_TYPES = [
  ['text', '单行文本'],
  ['longtext', '多行文本'],
  ['select', '下拉选项'],
  ['tags', '标签']
];

function caretPointFromEvent(x, y) {
  if (typeof document.caretPositionFromPoint === 'function') {
    const pos = document.caretPositionFromPoint(x, y);
    if (pos?.offsetNode) return { node: pos.offsetNode, offset: pos.offset };
  }
  if (typeof document.caretRangeFromPoint === 'function') {
    const range = document.caretRangeFromPoint(x, y);
    if (range?.startContainer) return { node: range.startContainer, offset: range.startOffset };
  }
  return null;
}

function matchLinkAtPoint(editor, links, x, y) {
  const point = caretPointFromEvent(x, y);
  if (!point || point.node.nodeType !== Node.TEXT_NODE || !editor.contains(point.node)) return null;
  const content = point.node.nodeValue || '';
  const offset = point.offset;
  for (const item of links) {
    const needle = item?.text;
    if (!needle) continue;
    let index = content.indexOf(needle);
    while (index >= 0) {
      if (offset >= index && offset <= index + needle.length) return item;
      index = content.indexOf(needle, index + 1);
    }
  }
  return null;
}

export function activate(ctx) {
  let root;
  let state = { templates: [], cardbook: [], bookCards: [] };
  let bookId = null;
  let chapterId = null;
  let activeTab = 'book';
  let selected = null;
  let searchQuery = '';
  let newTemplateId = 'character-default';
  let draftFields = [{ label: '身份', type: 'text', group: '基础信息', options: '' }];
  let links = [];

  async function load() {
    const next = ctx.app.getState();
    bookId = next.activeBookId || null;
    chapterId = next.activeChapterId || null;
    try {
      state = await ctx.api.get(`/state${bookId ? `?bookId=${encodeURIComponent(bookId)}` : ''}`);
      if (bookId && chapterId) {
        const result = await ctx.api.get(`/links?bookId=${encodeURIComponent(bookId)}&chapterId=${encodeURIComponent(chapterId)}`);
        links = Array.isArray(result?.links) ? result.links : [];
      } else {
        links = [];
      }
    } catch {
      state = { templates: [], cardbook: [], bookCards: [] };
      links = [];
    }
    if (selected) {
      const pool = activeTab === 'book' ? state.bookCards : state.cardbook;
      selected = pool.find(item => item.id === selected.id) || null;
    }
    render();
  }

  function cards() {
    const list = activeTab === 'book' ? state.bookCards : state.cardbook;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter(card => {
      if ((card.title || '').toLowerCase().includes(q)) return true;
      if ((card.aliases || []).some(a => a.toLowerCase().includes(q))) return true;
      return Object.values(card.values || {}).some(v => String(v || '').toLowerCase().includes(q));
    });
  }

  function openCard(card) { selected = card; render(); }

  function render() {
    if (!root) return;
    root.replaceChildren();
    const panel = node('section', 'character-cards');
    const tabs = node('div', 'cc-tabs');
    for (const [key, label] of [['book', '当前作品'], ['cardbook', '人物卡册'], ['templates', '卡片模板']]) {
      const button = node('button', '', label);
      button.type = 'button';
      button.setAttribute('aria-selected', String(activeTab === key));
      button.onclick = () => { activeTab = key; selected = null; render(); };
      tabs.append(button);
    }
    panel.append(tabs);
    if (!bookId && activeTab === 'book') {
      panel.append(node('p', 'cc-muted', '打开一本书后管理作品人物卡。'));
    } else if (activeTab === 'templates') {
      renderTemplates(panel);
    } else if (selected) {
      renderEditor(panel, selected);
    } else {
      renderList(panel);
    }
    root.append(panel);
  }

  function renderTemplates(panel) {
    panel.append(node('p', 'cc-muted', '可视化增删字段，创建适合本作品的人物卡模板。'));
    const nameInput = document.createElement('input');
    nameInput.placeholder = '例如：悬疑侦探、修仙人物';
    nameInput.setAttribute('aria-label', '模板名称');
    panel.append(node('label', '', '模板名称'), nameInput);

    const fieldsBox = node('div', 'cc-field-builder');
    const renderDraftFields = () => {
      fieldsBox.replaceChildren();
      draftFields.forEach((field, index) => {
        const row = node('div', 'cc-field-row');
        const labelInput = document.createElement('input');
        labelInput.placeholder = '字段名（如：身份）';
        labelInput.value = field.label;
        labelInput.oninput = () => { field.label = labelInput.value; };

        const typeSelect = document.createElement('select');
        for (const [value, label] of FIELD_TYPES) {
          const opt = document.createElement('option');
          opt.value = value; opt.textContent = label;
          if (field.type === value) opt.selected = true;
          typeSelect.append(opt);
        }
        typeSelect.onchange = () => { field.type = typeSelect.value; renderDraftFields(); };

        const groupInput = document.createElement('input');
        groupInput.placeholder = '分组（选填）';
        groupInput.value = field.group || '';
        groupInput.oninput = () => { field.group = groupInput.value; };

        const delBtn = node('button', 'cc-btn-danger', '删');
        delBtn.type = 'button';
        delBtn.disabled = draftFields.length <= 1;
        delBtn.onclick = () => { draftFields.splice(index, 1); renderDraftFields(); };

        row.append(labelInput, typeSelect, groupInput, delBtn);
        if (field.type === 'select') {
          const optInput = document.createElement('input');
          optInput.className = 'cc-field-options';
          optInput.placeholder = '下拉选项（用中文顿号或逗号分隔，如：主角、配角、反派）';
          optInput.value = field.options || '';
          optInput.oninput = () => { field.options = optInput.value; };
          row.append(optInput);
        }
        fieldsBox.append(row);
      });
    };
    renderDraftFields();
    panel.append(node('label', '', '模板字段'), fieldsBox);

    const actions = node('div', 'cc-actions');
    const addField = node('button', '', '+ 添加字段');
    addField.type = 'button';
    addField.onclick = () => {
      if (draftFields.length >= 40) return ctx.app.notify('单个模板最多 40 个字段。', { type: 'error' });
      draftFields.push({ label: '', type: 'text', group: '人物信息', options: '' });
      renderDraftFields();
    };
    const save = node('button', 'cc-btn-primary', '保存新模板');
    save.type = 'button';
    save.onclick = async () => {
      const cleaned = draftFields
        .map((f, idx) => ({
          id: `field_${idx + 1}`,
          label: f.label.trim(),
          type: f.type,
          group: (f.group || '').trim() || '人物信息',
          options: f.type === 'select' ? String(f.options || '').split(/[、,，]/).map(s => s.trim()).filter(Boolean) : []
        }))
        .filter(f => f.label);
      if (!nameInput.value.trim() || !cleaned.length) {
        return ctx.app.notify('请填写模板名称，并至少保留一个有效字段。', { type: 'error' });
      }
      try {
        await ctx.api.post('/templates', { name: nameInput.value.trim(), fields: cleaned });
        draftFields = [{ label: '身份', type: 'text', group: '基础信息', options: '' }];
        ctx.app.notify('模板已保存。');
        await load();
      } catch (error) {
        ctx.app.notify(error.message || '模板保存失败。', { type: 'error' });
      }
    };
    actions.append(addField, save);
    panel.append(actions);

    const list = node('div', 'cc-list');
    for (const template of state.templates) {
      const row = node('article', 'cc-card');
      row.append(node('strong', '', template.name), node('div', 'cc-muted', `${template.fields.length} 个字段：${template.fields.map(f => f.label).slice(0, 6).join(' / ')}`));
      if (template.id !== 'character-default') {
        const rowActions = node('div', 'cc-actions');
        const remove = node('button', 'cc-btn-danger', '删除模板');
        remove.type = 'button';
        remove.onclick = async () => { await ctx.api.delete(`/templates/${template.id}`); ctx.app.notify('模板已删除。'); await load(); };
        rowActions.append(remove);
        row.append(rowActions);
      }
      list.append(row);
    }
    panel.append(list);
  }

  function renderList(panel) {
    const toolbar = node('div', 'cc-toolbar');
    const search = document.createElement('input');
    search.type = 'search';
    search.placeholder = '搜索人物名称、别名或设定…';
    search.value = searchQuery;
    search.setAttribute('aria-label', '搜索人物卡');
    search.oninput = () => {
      searchQuery = search.value;
      const listEl = panel.querySelector('.cc-list');
      if (listEl) renderCardItems(listEl);
    };
    toolbar.append(search);

    const createRow = node('div', 'cc-actions');
    const tplSelect = document.createElement('select');
    tplSelect.className = 'cc-tpl-select';
    tplSelect.setAttribute('aria-label', '选择新建模板');
    for (const tpl of state.templates) {
      const opt = document.createElement('option');
      opt.value = tpl.id; opt.textContent = tpl.name;
      if (tpl.id === newTemplateId) opt.selected = true;
      tplSelect.append(opt);
    }
    tplSelect.onchange = () => { newTemplateId = tplSelect.value; };

    const create = node('button', 'cc-btn-primary', activeTab === 'book' ? '+ 新建作品人物' : '+ 新建人物卡');
    create.type = 'button';
    create.onclick = async () => {
      try {
        const endpoint = activeTab === 'book' && bookId ? `/books/${encodeURIComponent(bookId)}/cards` : '/cards';
        const result = await ctx.api.post(endpoint, { title: '未命名人物', templateId: tplSelect.value || state.templates[0]?.id });
        selected = result.card;
        await load();
      } catch (error) {
        ctx.app.notify(error.message || '新建人物卡失败。', { type: 'error' });
      }
    };
    createRow.append(tplSelect, create);
    if (activeTab === 'book') {
      const refresh = node('button', '', '刷新');
      refresh.type = 'button';
      refresh.onclick = load;
      createRow.append(refresh);
    }
    panel.append(toolbar, createRow);
    panel.append(node('p', 'cc-muted', activeTab === 'cardbook'
      ? '卡册中的人物可复制到任意作品。'
      : '选中正文人名可通过浮条关联；按住 Ctrl 点击已关联人名可快速打开人物卡。'));

    const list = node('div', 'cc-list');
    renderCardItems(list);
    panel.append(list);
  }

  function renderCardItems(list) {
    list.replaceChildren();
    const entries = cards();
    if (!entries.length) {
      list.append(node('p', 'cc-muted', searchQuery.trim() ? '没有匹配的人物卡。' : '还没有人物卡。'));
      return;
    }
    for (const card of entries) {
      const article = node('article', 'cc-card');
      article.append(node('strong', '', card.title));
      if (card.aliases?.length) article.append(node('div', 'cc-muted', `别名：${card.aliases.join('、')}`));
      const preview = Object.values(card.values || {}).find(v => String(v || '').trim());
      if (preview) article.append(node('div', 'cc-muted cc-preview', String(preview).slice(0, 80)));

      const row = node('div', 'cc-actions');
      const edit = node('button', '', '编辑');
      edit.type = 'button';
      edit.onclick = () => openCard(card);
      row.append(edit);
      if (activeTab === 'cardbook' && bookId) {
        const copy = node('button', '', '复制到当前作品');
        copy.type = 'button';
        copy.onclick = async () => {
          await ctx.api.post(`/books/${encodeURIComponent(bookId)}/cards/${encodeURIComponent(card.id)}`);
          ctx.app.notify(`已将《${card.title}》复制到当前作品。`);
          await load();
        };
        row.append(copy);
      }
      const remove = node('button', 'cc-btn-danger', '删除');
      remove.type = 'button';
      remove.onclick = async () => {
        if (!window.confirm(`确定删除人物卡「${card.title}」吗？`)) return;
        const route = activeTab === 'book' && bookId
          ? `/books/${encodeURIComponent(bookId)}/cards/${encodeURIComponent(card.id)}`
          : `/cards/${encodeURIComponent(card.id)}`;
        await ctx.api.delete(route);
        ctx.app.notify('人物卡已删除。');
        await load();
      };
      row.append(remove);
      article.append(row);
      list.append(article);
    }
  }

  function renderEditor(panel, card) {
    const title = document.createElement('input');
    title.value = card.title;
    title.setAttribute('aria-label', '人物名称');
    panel.append(node('label', '', '人物名称'), title);

    const aliases = document.createElement('input');
    aliases.value = (card.aliases || []).join('、');
    aliases.placeholder = '多个别名用顿号分隔';
    aliases.setAttribute('aria-label', '人物别名');
    panel.append(node('label', '', '别名（用顿号分隔）'), aliases);

    const fields = state.templates.find(item => item.id === card.templateId)?.fields || state.templates[0]?.fields || [];
    const values = card.values || {};
    for (const field of fields) {
      const label = node('label', '', field.group ? `${field.label} · ${field.group}` : field.label);
      let input;
      if (field.type === 'longtext') {
        input = document.createElement('textarea');
        input.rows = 3;
        input.value = values[field.id] || '';
      } else if (field.type === 'select' && Array.isArray(field.options) && field.options.length) {
        input = document.createElement('select');
        const emptyOpt = document.createElement('option');
        emptyOpt.value = ''; emptyOpt.textContent = '请选择…';
        input.append(emptyOpt);
        for (const optText of field.options) {
          const opt = document.createElement('option');
          opt.value = optText; opt.textContent = optText;
          if (values[field.id] === optText) opt.selected = true;
          input.append(opt);
        }
      } else {
        input = document.createElement('input');
        input.value = values[field.id] || '';
        if (field.type === 'tags') input.placeholder = '多个标签用空格或顿号分隔';
      }
      input.dataset.field = field.id;
      label.append(input);
      panel.append(label);
    }

    const actions = node('div', 'cc-actions');
    const save = node('button', 'cc-btn-primary', '保存');
    save.type = 'button';
    save.onclick = async () => {
      const nextValues = {};
      panel.querySelectorAll('[data-field]').forEach(input => { nextValues[input.dataset.field] = input.value; });
      const route = activeTab === 'book' && bookId
        ? `/books/${encodeURIComponent(bookId)}/cards/${encodeURIComponent(card.id)}`
        : `/cards/${encodeURIComponent(card.id)}`;
      await ctx.api.patch(route, {
        title: title.value,
        aliases: aliases.value.split(/[、,，]/).map(item => item.trim()).filter(Boolean),
        values: nextValues
      });
      selected = null;
      ctx.app.notify('人物卡已保存。');
      await load();
    };

    const share = node('button', '', '发送给好友');
    share.type = 'button';
    share.onclick = async () => {
      const overview = await fetch('/api/ext/writing-friends/overview').then(response => response.ok ? response.json() : null).catch(() => null);
      const friends = overview?.friends || [];
      if (!friends.length) return ctx.app.notify('请先启用「写作好友」并添加好友。');
      const chooser = document.createElement('dialog');
      chooser.className = 'cc-share-dialog';
      const select = document.createElement('select');
      friends.forEach(friend => {
        const option = document.createElement('option');
        option.value = friend.id;
        option.textContent = friend.displayName || friend.username;
        select.append(option);
      });
      const send = node('button', 'cc-btn-primary', '发送');
      const cancel = node('button', '', '取消');
      chooser.append(node('h3', '', '选择好友'), select, send, cancel);
      document.body.append(chooser);
      cancel.onclick = () => chooser.close();
      send.onclick = async () => {
        const friend = friends.find(item => item.id === select.value);
        if (!friend) return;
        const snapshot = {
          title: title.value,
          aliases: aliases.value.split(/[、,，]/).map(item => item.trim()).filter(Boolean),
          values: Object.fromEntries([...panel.querySelectorAll('[data-field]')].map(input => [input.dataset.field, input.value]))
        };
        const response = await fetch(`/api/ext/writing-friends/chat/${encodeURIComponent(friend.id)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: crypto.randomUUID(), recommendation: { kind: 'character', title: title.value, snapshot } })
        });
        if (!response.ok) return ctx.app.notify('人物卡发送失败。', { type: 'error' });
        chooser.close();
        ctx.app.notify(`已发送给${friend.displayName || friend.username}。`);
      };
      chooser.addEventListener('close', () => chooser.remove(), { once: true });
      chooser.showModal();
    };

    const back = node('button', '', '返回');
    back.type = 'button';
    back.onclick = () => { selected = null; render(); };
    actions.append(save, share, back);
    panel.append(actions);
  }

  const panelDefinition = {
    id: 'character-cards',
    title: '人物设定册',
    description: '管理作品人物和独立人物卡册',
    icon: '人',
    mount(mountRoot) {
      root = mountRoot;
      void load();
      return () => { root = null; };
    }
  };
  const offPanel = ctx.ui.addPanel(panelDefinition);
  const offCommand = ctx.ui.addCommand({
    id: 'open',
    title: '打开人物设定册',
    showInTools: true,
    hint: '管理人物卡和人物卡册',
    keywords: ['人物', '角色', '人设'],
    run: () => ctx.app.openExtensions('tools', `${ctx.plugin.id}:character-cards`)
  });
  const offMenu = ctx.ui.addEditorMenu({
    id: 'link-character',
    label: '关联人物',
    title: '把选中的人名关联到人物卡',
    allowReadOnly: true,
    run: async ({ text }) => {
      const name = (text || '').trim();
      if (!bookId || !name) return;
      const card = state.bookCards.find(item => item.title === name || item.aliases?.includes(name));
      if (card) {
        const res = await ctx.api.post('/links', { bookId, cardId: card.id, chapterId: ctx.app.getActiveChapter()?.id, text: name });
        if (res?.link && !links.some(item => item.id === res.link.id)) links.unshift(res.link);
        ctx.app.notify(`已关联人物《${card.title}》。按住 Ctrl 点击正文中的人名可打开人物卡。`);
      } else {
        ctx.app.notify('请先在当前作品中创建同名人物卡。');
      }
    }
  });

  const onEditorClick = event => {
    if (!(event.ctrlKey || event.metaKey)) return;
    if (!bookId || !links.length || event.target.closest('button,input,textarea,select,a')) return;
    const editor = event.target.closest('.cm-content,.tiptap');
    if (!editor) return;
    const link = matchLinkAtPoint(editor, links, event.clientX, event.clientY);
    if (!link) return;
    const card = state.bookCards.find(item => item.id === link.cardId);
    if (!card) return;
    event.preventDefault();
    selected = card;
    activeTab = 'book';
    ctx.app.openExtensions('tools', `${ctx.plugin.id}:character-cards`);
    render();
  };
  document.addEventListener('click', onEditorClick, true);

  const onSharedCard = event => {
    const card = event.detail?.card;
    if (!card) return;
    void ctx.api.post('/cards', {
      title: card.title,
      aliases: card.aliases || [],
      templateId: state.templates[0]?.id,
      values: card.values || {}
    }).then(() => {
      ctx.app.notify('人物卡已保存到人物卡册。');
      if (root) void load();
    });
  };
  window.addEventListener('ling:character-card-shared', onSharedCard);

  const offState = ctx.onState?.(next => {
    if (next.activeBookId !== bookId || next.activeChapterId !== chapterId) void load();
  });
  void load();

  return () => {
    offPanel?.();
    offCommand?.();
    offMenu?.();
    offState?.();
    window.removeEventListener('ling:character-card-shared', onSharedCard);
    document.removeEventListener('click', onEditorClick, true);
    root = null;
  };
}
