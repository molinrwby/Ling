/**
 * 灵感收集箱 · 浏览器端示例
 *
 * 演示五个界面扩展点：
 * - ctx.ui.addHeaderAction：顶栏快捷按钮
 * - ctx.ui.addStatusItem：状态栏小组件
 * - ctx.ui.addPanel：扩展中心里的工具面板
 * - ctx.ui.addCommand：Ctrl/Cmd + K 命令面板里的命令
 * - ctx.ui.addEditorAction：章节编辑器工具栏里的快捷按钮
 * 并在 plugin.json 的 settings 中声明一个按用户保存的设置项（自动生成设置表单）。
 * 同时演示 ctx.api 调用插件自己的服务端接口，以及 ctx.onState 感知当前书籍。
 */

function formatTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${month}月${day}日 ${hours}:${minutes}`;
}

function make(tagName, className, text) {
  const node = document.createElement(tagName);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function activate(ctx) {
  let panelRoot = null;
  const drafts = new Map();
  let bookId = null;
  let bookTitle = '';
  let items = [];
  let loadedBookId = null;
  let loadToken = 0;
  let submitting = false;

  function renderPanel() {
    if (!panelRoot) return;
    panelRoot.replaceChildren();
    const panel = make('div', 'inbox-panel');

    const form = make('form', 'inbox-form');
    const input = document.createElement('textarea');
    input.className = 'inbox-input';
    input.rows = 3;
    input.maxLength = 500;
    input.value = drafts.get(bookId) || '';
    input.oninput = () => drafts.set(bookId, input.value);
    input.disabled = !bookId;
    input.placeholder = bookId ? '把此刻想到的句子、设定或片段记在这里……' : '先打开一本书，再把灵感放进来。';
    input.setAttribute('aria-label', '灵感内容');
    const foot = make('div', 'inbox-form-foot');
    foot.append(make('span', 'inbox-hint', '最多 500 字'));
    const submit = make('button', 'inbox-submit', '收进灵感箱');
    submit.type = 'submit';
    submit.disabled = !bookId || submitting;
    foot.append(submit);
    form.append(input, foot);
    panel.append(form);

    const list = make('div', 'inbox-list');
    if (!bookId) {
      list.append(make('p', 'inbox-empty', '打开一本书后，就能把灵感收进它的专属收集箱。'));
    } else if (items.length === 0) {
      list.append(make('p', 'inbox-empty', '这里还是空的。先收下一句话吧。'));
    } else {
      for (const item of items) {
        const card = make('article', 'inbox-item');
        card.append(make('p', 'inbox-text', String(item.text || '')));
        const itemFoot = make('div', 'inbox-item-foot');
        const time = make('time', 'inbox-time', formatTime(item.createdAt));
        if (item.createdAt) time.dateTime = item.createdAt;
        itemFoot.append(time);
        const remove = make('button', 'inbox-delete', '删除');
        remove.type = 'button';
        remove.dataset.deleteId = item.id;
        remove.setAttribute('aria-label', '删除这条灵感');
        itemFoot.append(remove);
        card.append(itemFoot);
        list.append(card);
      }
    }
    panel.append(list);
    if (bookId) {
      panel.append(make('p', 'inbox-footnote', `当前书籍：《${bookTitle}》 · 共 ${items.length} 条`));
    }
    panelRoot.append(panel);
  }

  function renderAll() {
    renderPanel();
  }

  async function syncFromState() {
    const state = ctx.app.getState();
    const nextBookId = state.activeBookId || null;
    const nextTitle = state.activeBookTitle || '未命名书籍';

    if (!nextBookId) {
      const changed = bookId !== null || items.length > 0;
      loadToken += 1;
      bookId = null;
      bookTitle = '';
      items = [];
      loadedBookId = null;
      if (changed) renderAll();
      return;
    }

    // 同一本书内的输入、保存、主题切换等状态变化很频繁：
    // 不要重绘面板，否则会打断用户正在输入的内容。
    if (nextBookId === bookId) {
      if (nextTitle !== bookTitle) {
        bookTitle = nextTitle;
        const footnote = panelRoot && panelRoot.querySelector('.inbox-footnote');
        if (footnote) footnote.textContent = `当前书籍：《${bookTitle}》 · 共 ${items.length} 条`;
      }
      return;
    }

    bookId = nextBookId;
    bookTitle = nextTitle;
    items = [];
    loadedBookId = null;
    const token = ++loadToken;
    renderAll();

    try {
      const result = await ctx.api.get(`/items?bookId=${encodeURIComponent(bookId)}`);
      if (token !== loadToken) return;
      items = Array.isArray(result && result.items) ? result.items : [];
      loadedBookId = bookId;
    } catch (error) {
      if (token !== loadToken) return;
      items = [];
      loadedBookId = bookId;
      ctx.app.notify(`灵感箱载入失败：${error.message || '未知错误'}`, { type: 'error' });
    }
    renderAll();
  }

  async function handleSubmit(event) {
    if (!event.target || !event.target.classList || !event.target.classList.contains('inbox-form')) return;
    event.preventDefault();
    if (!bookId || submitting) return;
    const input = panelRoot && panelRoot.querySelector('.inbox-input');
    if (!input) return;
    const text = input.value.trim();
    if (!text) {
      ctx.app.notify('写点什么再收进来吧。', { type: 'error' });
      input.focus();
      return;
    }
    if (Array.from(text).length > 500) {
      ctx.app.notify('一条灵感最多 500 个字符。', { type: 'error' });
      return;
    }

    const targetBookId = bookId;
    submitting = true;
    const button = panelRoot && panelRoot.querySelector('.inbox-submit');
    if (button) {
      button.disabled = true;
      button.textContent = '收集中…';
    }
    try {
      const result = await ctx.api.post('/items', { bookId: targetBookId, text });
      if (drafts.get(targetBookId)?.trim() === text) drafts.delete(targetBookId);
      if (bookId === targetBookId) {
        items = Array.isArray(result && result.items) ? result.items : [];
        submitting = false;
        renderAll();
      }
      ctx.app.notify('已收进灵感箱。');
    } catch (error) {
      ctx.app.notify(`保存灵感失败：${error.message || '未知错误'}`, { type: 'error' });
      if (bookId === targetBookId) {
        submitting = false;
        renderPanel();
      }
    } finally {
      submitting = false;
      // 请求期间用户可能切换到了另一本书：此时面板是按 submitting=true 画出来的，
      // 请求结束后要重绘一次，让新书的输入框和提交按钮恢复可用。
      if (bookId !== targetBookId) {
        renderPanel();
      } else {
        const currentInput = panelRoot && panelRoot.querySelector('.inbox-input');
        if (currentInput && document.activeElement === document.body) currentInput.focus();
      }
    }
  }

  async function handleDelete(event) {
    const target = event.target instanceof Element ? event.target.closest('button[data-delete-id]') : null;
    if (!target || !panelRoot || !panelRoot.contains(target) || !bookId) return;
    const targetBookId = bookId;
    const itemId = target.dataset.deleteId;
    target.disabled = true;
    target.textContent = '删除中…';
    try {
      const result = await ctx.api.delete(
        `/items/${encodeURIComponent(targetBookId)}/${encodeURIComponent(itemId)}`
      );
      if (bookId === targetBookId) {
        items = Array.isArray(result && result.items) ? result.items : [];
        renderAll();
        ctx.app.notify('已删除这条灵感。');
      }
    } catch (error) {
      ctx.app.notify(`删除灵感失败：${error.message || '未知错误'}`, { type: 'error' });
      if (bookId === targetBookId) renderPanel();
    }
  }

  const inbox = {
    id: 'inbox',
    title: '灵感收集箱',
    description: '把随时想到的句子、设定和片段收进当前书籍，写不下去时再翻出来。',
    icon: 'spark',
    mount(root) {
      panelRoot = root;
      root.addEventListener('submit', handleSubmit);
      root.addEventListener('click', handleDelete);
      renderPanel();
      return () => {
        root.removeEventListener('submit', handleSubmit);
        root.removeEventListener('click', handleDelete);
        if (panelRoot === root) panelRoot = null;
      };
    }
  };
  ctx.ui.addPanel({ ...inbox, inspectorId: 'inbox' });
  ctx.ui.addInspectorPanel?.(inbox);

  ctx.ui.addCommand({
    id: 'open-inbox',
    title: '打开灵感收集箱',
    hint: '把想到的句子收进当前书籍',
    keywords: ['灵感', '收集箱', '笔记', '便签', '片段'],
    run() {
      ctx.ui.openPanel('inbox');
    }
  });

  ctx.ui.addEditorMenu?.({
    id: 'collect-selection',
    label: '收为灵感',
    title: '将选中的文字带入灵感收集箱',
    allowReadOnly: true,
    run({ text }) {
      const activeBookId = ctx.app.getState().activeBookId;
      if (!activeBookId || !text) return;
      const proposed = Array.from(text).slice(0, 500).join('');
      const draft = drafts.get(activeBookId);
      if (!draft || draft === proposed) drafts.set(activeBookId, proposed);
      else ctx.app.notify('灵感箱里已有未保存的文字，请先保存或清空。', { type: 'info' });
      ctx.ui.openPanel('inbox');
      renderPanel();
      panelRoot?.querySelector('.inbox-input')?.focus();
    }
  });

  ctx.onState(() => {
    void syncFromState();
  });

  // 首次打开作品时准备当前书籍的灵感。
  void syncFromState();
}
