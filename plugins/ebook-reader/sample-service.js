const part = encodeURIComponent;
const maxUpload = 100 * 1024 * 1024;
const shelfApi = '/api/ext/ebook-reader';

export function createSampleService(ctx, { importBook }) {
  const desktopCloud = () => window.lingCloud?.info().then(Boolean, () => false);
  const canManage = () => {
    const { user, authMode } = ctx.app.getState();
    return authMode === 'local' || ['owner', 'steward', 'admin'].includes(user?.role);
  };
  const canOffer = () => ctx.app.getState().authMode !== 'local';

  function mountSettings(root, { onBack, onChange, personal = false } = {}) {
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
    const heading = node('h2', personal ? '我的公开授权' : '管理推荐书架');
    heading.tabIndex = -1;
    const hint = node('p', personal ? '授权后，管理员可将整本书稿上架。本书房成员能阅读已保存的正文及后续更新。撤回授权会立即下架。'
      : '可上传有权分享的 TXT、EPUB 或 PDF，也可从书主已授权的候选中选书上架。');
    const status = node('p');
    status.setAttribute('role', 'status');
    const content = node('div');
    const input = node('input');
    input.type = 'file';
    input.accept = '.txt,.epub,.pdf';
    input.setAttribute('aria-label', '选择推荐书籍文件');
    const publish = node('button', '上传并上架');
    publish.className = 'lr-btn lr-primary';
    publish.type = 'button';
    const loading = node('button', '刷新');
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
        const snapshot = await ctx.api.get(personal ? '/manuscript-offers' : '/sample-settings', options);
        if (abort.signal.aborted) return;
        if (personal) paintOffers(snapshot.books);
        else paint(snapshot);
        status.textContent = success || '';
      } catch (error) {
        if (!abort.signal.aborted) status.textContent = error?.message || '未能更新样书，请重试。';
      } finally {
        pending = false;
        content.inert = false;
        loading.disabled = false;
      }
    }

    function paintOffers(books) {
      const list = node('ul');
      for (const book of books) {
        const row = node('li');
        const action = node('button', book.offer ? '撤回授权' : '授权推荐');
        action.type = 'button';
        action.onclick = () => {
          if (!book.offer && !window.confirm(`授权管理员上架《${book.title}》？上架后，书房成员可阅读整本书稿和后续更新。`)) return;
          void run(() => ctx.api.put(`/manuscript-offers/${part(book.id)}`, { enabled: !book.offer }, options), book.offer ? '已撤回授权。' : '已授权，等待管理员选书上架。');
        };
        row.append(node('span', `${book.title} · ${book.offer?.listed ? '已上架' : book.offer ? '待上架' : '未授权'}`), action);
        list.append(row);
      }
      content.replaceChildren(books.length ? list : node('p', '你尚未创建书稿。'));
    }

    function paint({ builtin, books, offers }) {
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
      const queue = node('ul');
      for (const offer of offers || []) {
        const row = node('li');
        const review = node('button', offer.listed ? '下架' : '上架');
        review.type = 'button';
        review.onclick = () => run(() => ctx.api.put(`/sample-settings/manuscripts/${part(offer.id)}`, { listed: !offer.listed }, options), offer.listed ? '已下架书稿。' : '书稿已上架。');
        row.append(node('span', `${offer.title}${offer.author ? ` · ${offer.author}` : ''}`), review);
        queue.append(row);
      }
      const upload = node('div');
      upload.className = 'lr-shelf-upload';
      upload.append(input, publish);
      content.replaceChildren(node('h3', '上传书籍'), upload, node('p', 'TXT、EPUB、PDF，每本文件最多 100 MiB。'),
        toggle, list, node('h3', '书主已授权'), queue.childElementCount ? queue : node('p', '暂无授权书稿。'));
    }

    publish.onclick = () => {
      const file = input.files?.[0];
      if (!file || !/\.(txt|epub|pdf)$/i.test(file.name)) { status.textContent = '请选择 TXT、EPUB 或 PDF。'; return; }
      if (file.size > maxUpload) { status.textContent = '每本推荐书籍最多 100 MiB。'; return; }
      run(async () => {
        if (await desktopCloud()) throw new Error('请在浏览器或安卓版打开书房后上传文件。');
        const { title, author, format, pageCount } = await importBook(file, { recommendation: true });
        if (abort.signal.aborted) return;
        const query = new URLSearchParams({ title: title.slice(0, 200), author: (author || '').slice(0, 160), format });
        if (pageCount) query.set('pages', pageCount);
        const response = await fetch(`${shelfApi}/sample-settings/upload?${query}`, {
          method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file, signal: abort.signal
        });
        if (!response.ok) {
          const result = await response.json().catch(() => null);
          throw new Error(result?.error?.message || `上传失败（HTTP ${response.status}）。`);
        }
        input.value = '';
      }, '书籍已上架。');
    };
    loading.onclick = () => run();
    void run();
    return () => abort.abort();
  }

  return {
    canManage, canOffer, mountSettings,
    async listSamples({ signal } = {}) {
      return (await ctx.api.get('/recommendation-shelf', { signal })).books;
    },
    async openBook(bookId, { signal } = {}) {
      const { book } = await ctx.api.get(`/samples/${part(bookId)}`, { signal });
      if (book.uploaded) {
        const route = `/samples/${part(bookId)}/file`;
        let blob;
        if (await desktopCloud()) {
          const blocks = [];
          let offset = 0, size;
          do {
            const result = await ctx.api.get(route, { signal, query: { offset } });
            size = result.size;
            const block = Uint8Array.from(atob(result.bytes), char => char.charCodeAt(0));
            if (!block.length || size > maxUpload || offset + block.length > size) throw new Error('书籍文件不完整。');
            blocks.push(block);
            offset += block.length;
          } while (offset < size);
          blob = new Blob(blocks);
        } else {
          const response = await fetch(shelfApi + route, { signal });
          if (!response.ok) throw new Error('无法读取这本推荐书籍，请刷新书架。');
          blob = await response.blob();
        }
        if (book.format === 'PDF') return { ...book, pdf: blob };
        const source = new File([blob], `${book.title}.${book.format.toLowerCase()}`);
        const parsed = await importBook(source, { recommendation: true });
        return { ...parsed, id: book.id, title: book.title, author: book.author };
      }
      if (!book.pdf) return book;
      const { pdf, ...info } = book;
      return { ...info, pdf: new Blob([Uint8Array.from(atob(pdf), char => char.charCodeAt(0))], { type: 'application/pdf' }) };
    },
    async loadChapter(bookId, chapterId, { signal } = {}) {
      return (await ctx.api.get(`/samples/${part(bookId)}/chapters/${part(chapterId)}`, { signal })).text;
    }
  };
}
