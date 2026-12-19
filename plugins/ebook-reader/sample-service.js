const part = encodeURIComponent;

export function createSampleService(ctx, { importBook }) {
  const canManage = () => {
    const { user, authMode } = ctx.app.getState();
    return authMode === 'local' || ['owner', 'admin'].includes(user?.role);
  };

  function mountSettings(root, { onBack, onChange } = {}) {
    const abort = new AbortController();
    const options = { signal: abort.signal };
    function node(tag, text) {
      const item = document.createElement(tag);
      if (text) item.textContent = text;
      return item;
    }
    const back = node('button', '← 返回书架');
    back.type = 'button';
    back.onclick = () => onBack?.();
    const heading = node('h2', '管理试读样书');
    heading.tabIndex = -1;
    const hint = node('p', '仅发布你有权分享的 TXT / EPUB。发布后，本书房成员可以阅读；不会公开或修改任何私有书稿和个人导入。');
    const status = node('p');
    status.setAttribute('role', 'status');
    const content = node('div');
    const input = node('input');
    input.type = 'file';
    input.accept = '.txt,.epub';
    input.setAttribute('aria-label', '选择试读样书文件');
    const publish = node('button', '发布为试读样书');
    publish.type = 'button';
    const loading = node('button', '重新读取样书设置');
    loading.type = 'button';
    root.replaceChildren(back, heading, hint, status, loading, content);
    heading.focus();
    let pending = false;

    async function run(task, success) {
      if (pending || abort.signal.aborted) return;
      pending = true;
      content.inert = true;
      loading.disabled = true;
      status.textContent = '处理中…';
      try {
        if (task) {
          await task();
          if (abort.signal.aborted) return;
          onChange?.();
        }
        const snapshot = await ctx.api.get('/sample-settings', options);
        if (abort.signal.aborted) return;
        paint(snapshot);
        status.textContent = success || '';
      } catch (error) {
        if (!abort.signal.aborted) status.textContent = error?.message || '未能更新样书，请重试。';
      } finally {
        pending = false;
        content.inert = false;
        loading.disabled = false;
      }
    }

    function paint({ builtin, books }) {
      const toggle = node('button', builtin ? '下架内置试读' : '展示内置试读');
      toggle.type = 'button';
      toggle.onclick = () => run(() => ctx.api.put('/sample-settings/builtin', { enabled: !builtin }, options), '已更新内置试读。');
      const list = node('ul');
      for (const book of books) {
        const row = node('li');
        const remove = node('button', '下架');
        remove.type = 'button';
        remove.setAttribute('aria-label', `下架 ${book.title}`);
        remove.onclick = () => run(() => ctx.api.delete(`/sample-settings/books/${part(book.id)}`, options), '已下架该样书。');
        row.append(node('span', `${book.title} `), remove);
        list.append(row);
      }
      content.replaceChildren(toggle, list, input, publish);
    }

    publish.onclick = () => {
      const file = input.files?.[0];
      if (!file || !/\.(txt|epub)$/i.test(file.name)) { status.textContent = '请选择 TXT 或 EPUB 文件。'; return; }
      if (file.size > 12 * 1024 * 1024) { status.textContent = '样书源文件不得超过 12 MiB。'; return; }
      run(async () => {
        const { title, author, format, volumes } = await importBook(file);
        if (abort.signal.aborted) return;
        await ctx.api.post('/sample-settings/books', { title, author, format, volumes }, options);
        input.value = '';
      }, '样书已发布。');
    };
    loading.onclick = () => run();
    void run();
    return () => abort.abort();
  }

  return {
    canManage, mountSettings,
    async listSamples({ signal } = {}) {
      return (await ctx.api.get('/samples', { signal })).books;
    },
    async loadChapter(bookId, chapterId, { signal } = {}) {
      return (await ctx.api.get(`/samples/${part(bookId)}/chapters/${part(chapterId)}`, { signal })).text;
    }
  };
}
