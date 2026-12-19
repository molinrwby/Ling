const DB = 'ling-ebook-library-v1';
const PREF = 'ling-ebook-preview-v1:';
const FORMATS = ['EPUB', 'TXT', 'PDF'];
const ICONS = {
  plus: 'M12 5v14M5 12h14',
  back: 'm14 6-6 6 6 6M8 12h12',
  next: 'M4 12h12m-5-5 5 5-5 5',
  list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  upload: 'M12 16V4m-5 5 5-5 5 5M4 16v4h16v-4',
};

function openLibrary(namespace) {
  return new Promise((resolve, reject) => {
    let blocked = false;
    const request = indexedDB.open(`${DB}:${namespace}`, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('books', { keyPath: 'id' });
    request.onsuccess = () => {
      if (blocked) request.result.close();
      else resolve(request.result);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => { blocked = true; reject(new Error('书架数据库暂时不可用。')); };
  });
}

async function libraryTransaction(dbPromise, mode, run) {
  const db = await dbPromise;
  return new Promise((resolve, reject) => {
    const tx = db.transaction('books', mode);
    const request = run(tx.objectStore('books'));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error || new Error('书架事务已取消。'));
    tx.onerror = () => reject(tx.error);
  });
}

function formatOf(book) { return String(book?.format || '').toUpperCase(); }
function chaptersOf(book) {
  const result = [];
  for (const [v, volume] of (book.volumes || []).entries()) {
    for (const [c, chapter] of (volume.chapters || []).entries()) {
      result.push({ v, c, volume, chapter });
    }
  }
  return result;
}

/** Mount the reader; returns a function that releases its UI and pending PDF work. */
export function mountReader(root, { importBook, sample, samples, openPdfReader, namespace = 'preview', initialBook, initialIndex, onBack, onExit, backLabel = '返回书架', loadChapter } = {}) {
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  const scope = encodeURIComponent(String(namespace));
  const loadPref = (key, fallback) => {
    try { return JSON.parse(win.localStorage.getItem(`${PREF}${scope}:${key}`)) ?? fallback; } catch { return fallback; }
  };
  const storePref = (key, value) => {
    try { win.localStorage.setItem(`${PREF}${scope}:${key}`, JSON.stringify(value)); } catch { /* temporary browsing */ }
  };
  const el = (tag, cls = '', text = '') => {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text !== '') node.textContent = text;
    return node;
  };
  const icon = (name) => {
    const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.6');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    const path = doc.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', ICONS[name]);
    svg.append(path);
    return svg;
  };
  const button = (text, cls, fn, glyph, trailing = false) => {
    const node = el('button', `lr-btn${cls ? ' ' + cls : ''}`);
    node.type = 'button';
    if (glyph && !trailing) node.append(icon(glyph));
    if (text) node.append(el('span', '', text));
    if (glyph && trailing) node.append(icon(glyph));
    node.addEventListener('click', fn);
    return node;
  };

  // Manuscript sessions never open the ebook database or persist their content/progress.
  const dbPromise = initialBook && loadChapter ? null : openLibrary(scope);
  const books = new Map();
  const sampleBooks = new Map();
  let sampleRequest, sampleStatus = '', sampleSettings, releaseSettings;
  let chapterRequest;
  let disposed = false, loading = true, importing = false, storageLimited = false;
  let active = null, readerScroll = null, savedAt = 0, readerReady = false, showContents = false;
  let readerEpoch = 0, saveTimer, releasePdf = () => {};
  let fontSize = Number(loadPref('text-size', 20));
  if (!Number.isFinite(fontSize) || fontSize < 16 || fontSize > 28) fontSize = 20;
  if (sample?.id && !samples) sampleBooks.set(sample.id, sample);

  const shell = el('section', 'ling-reader');
  shell.lang = 'zh-CN';
  shell.setAttribute('aria-label', '翎书房');
  const top = el('header', 'lr-top');
  const live = el('div', 'lr-live');
  live.setAttribute('role', 'status');
  live.setAttribute('aria-atomic', 'true');
  live.hidden = true;
  const input = el('input');
  input.type = 'file';
  input.accept = '.epub,.txt,.pdf,application/epub+zip,text/plain,application/pdf';
  input.hidden = true;
  const stage = el('div', 'lr-stage');
  shell.append(top, live, input, stage);
  root.replaceChildren(shell);

  function notice(text, kind = '') {
    live.hidden = !text;
    live.textContent = text;
    live.dataset.kind = kind;
  }

  function chooseBook() { if (typeof importBook === 'function' && !importing) input.click(); }

  function importControl(text, cls = 'lr-primary', glyph = 'plus') {
    const node = button(importing ? '正在导入…' : text, cls, chooseBook, glyph);
    node.disabled = importing || typeof importBook !== 'function';
    return node;
  }

  function renderHeader() {
    const back = () => onBack ? onBack() : showShelf(true);
    const brand = button('', 'lr-brand', () => { if (active) back(); });
    brand.setAttribute('aria-label', `翎书房 · ${backLabel}`);
    const mark = el('span', 'lr-brand-mark', '翎');
    mark.setAttribute('aria-hidden', 'true');
    const label = el('span', 'lr-brand-label');
    label.append(el('strong', '', '翎书房'), el('small', '', 'LING LIBRARY'));
    brand.append(mark, label);
    const actions = el('div', 'lr-top-actions');
    if (active) actions.append(button(backLabel, `lr-quiet${onBack ? ' ling-ebook-close' : ''}`, back, 'back'));
    else if (!sampleSettings) actions.append(el('span', 'lr-local', '本地书房'), importControl('导入书籍', 'lr-outline'));
    if (sampleSettings) actions.append(button('返回书架', 'lr-quiet', closeSampleSettings, 'back'));
    if (onExit) actions.append(button('返回工作台', 'lr-quiet ling-ebook-close', onExit, 'back'));
    top.replaceChildren(brand, actions);
  }

  function closeSampleSettings() {
    if (!sampleSettings) return;
    sampleSettings = null;
    releaseSettings?.();
    releaseSettings = undefined;
    renderShelf();
    stage.querySelector('.lr-manage-samples')?.focus({preventScroll: true});
  }

  function openSampleSettings() {
    if (!samples?.canManage() || sampleSettings) return;
    const panel = el('section', 'lr-shelf lr-sample-settings');
    sampleSettings = panel;
    renderHeader();
    stage.replaceChildren(panel);
    releaseSettings = samples.mountSettings(panel, {onBack: closeSampleSettings, onChange: refreshSamples});
    if (doc.activeElement === doc.body) top.querySelector('.lr-top-actions button')?.focus({preventScroll: true});
  }

  async function refreshSamples() {
    if (!samples || disposed) return;
    sampleRequest?.abort();
    const session = new win.AbortController();
    sampleRequest = session;
    try {
      const items = await samples.listSamples({signal: session.signal});
      if (session.signal.aborted || disposed) return;
      sampleBooks.clear();
      for (const book of items) if (book?.id) sampleBooks.set(book.id, book);
      sampleStatus = sampleBooks.size ? '' : '管理员尚未设置试读样书。';
    } catch {
      if (session.signal.aborted || disposed) return;
      sampleStatus = '暂时无法读取试读样书。';
    }
    renderShelf();
  }

  function capturePosition() {
    if (active?.format !== 'PDF' && active && readerScroll && readerReady) {
      const range = readerScroll.scrollHeight - readerScroll.clientHeight;
      let ratio = range > 1 ? readerScroll.scrollTop / range : active.ratio || 0;
      ratio = Math.max(0, Math.min(1, ratio));
      active.ratio = ratio;
      const distance = range > 1 ? ratio : 1;
      if (active.progressLabel) {
        const percent = Math.round((active.index + distance) * 100 / active.chapters.length);
        active.progressLabel.textContent = `${percent}%`;
        active.progressBar.value = percent;
      }
    }
  }

  function savePosition() {
    win.clearTimeout(saveTimer);
    saveTimer = undefined;
    if (!active) return;
    capturePosition();
    savedAt = Date.now();
    if (!loadChapter) storePref(active.progressKey, { index: active.index, ratio: active.ratio, page: active.page, seen: savedAt });
  }

  function showShelf(focus = false) {
    savePosition();
    active = null;
    readerScroll = null;
    readerReady = false;
    showContents = false;
    readerEpoch += 1;
    chapterRequest?.abort();
    stage.replaceChildren();
    releasePdf();
    notice('');
    renderShelf();
    if (focus) stage.querySelector('h1')?.focus();
  }

  function openBook(book, shared = false) {
    if (disposed) return;
    const progressKey = `${shared && samples ? 'sample' : 'book'}:${book.id}`;
    const progress = loadChapter ? {} : loadPref(progressKey, {});
    const chapters = chaptersOf(book);
    const index = Math.max(0, Math.min(chapters.length - 1, Number.isInteger(initialIndex) ? initialIndex : Number.isInteger(progress.index) ? progress.index : 0));
    const ratio = index === progress.index && Number.isFinite(progress.ratio) ? Math.max(0, Math.min(1, progress.ratio)) : 0;
    active = { book, chapters, index, ratio, page: Number.isInteger(progress.page) && progress.page > 0 ? progress.page : 1, format: formatOf(book), progressKey,
      loadText: loadChapter || (shared && samples ? (id, signal) => samples.loadChapter(book.id, id, {signal}) : null) };
    showContents = false;
    notice('');
    savePosition();
    renderReader(true);
  }

  function cover(book, index) {
    const node = el('div', 'lr-cover');
    node.dataset.palette = String(index % 4);
    node.setAttribute('aria-hidden', 'true');
    const frame = el('div', 'lr-cover-frame');
    frame.append(el('span', 'lr-cover-kicker', '翎 · 藏书'), el('strong', '', book.title), el('span', 'lr-cover-author', book.author || '佚名'));
    node.append(frame);
    return node;
  }

  function renderShelf() {
    if (disposed || active || sampleSettings) return;
    const restoreHeading = doc.activeElement === stage.querySelector('h1');
    renderHeader();
    const shelf = el('div', 'lr-shelf');
    const hero = el('section', 'lr-hero');
    const intro = el('div', 'lr-hero-copy');
    const title = el('h1', '', '翎书房');
    title.tabIndex = -1;
    intro.append(el('p', 'lr-kicker', 'LING LIBRARY  /  私人阅读空间'), title,
      el('p', 'lr-tagline', '把想读的书，放在手边。'),
      el('p', 'lr-intro', '导入本地电子书，按卷、按章阅读。下次打开，从上次停下的地方继续。'));
    const introActions = el('div', 'lr-hero-actions');
    introActions.append(importControl('导入本地书籍', 'lr-primary', 'upload'));
    const featured = sampleBooks.values().next().value;
    if (featured) introActions.append(button('试读样书', 'lr-outline', () => openBook(featured, true), 'next', true));
    if (samples?.canManage()) introActions.append(button('管理样书', 'lr-outline lr-manage-samples', openSampleSettings));
    intro.append(introActions);
    const formats = el('ul', 'lr-formats');
    formats.setAttribute('aria-label', '支持的书籍格式');
    for (const fmt of FORMATS) formats.append(el('li', '', fmt));
    formats.append(el('li', 'lr-format-note', '仅限无 DRM 文件'));
    intro.append(formats);
    const art = el('div', 'lr-hero-art');
    art.setAttribute('aria-hidden', 'true');
    const artBook = el('div', 'lr-art-book');
    artBook.append(el('span', 'lr-art-title', '翎\n書\n房'), el('span', 'lr-art-seal', '藏'));
    art.append(el('span', 'lr-art-caption', 'EX LIBRIS  /  翎'), artBook);
    hero.append(intro, art);

    const section = el('section', 'lr-library');
    const heading = el('div', 'lr-section-head');
    const headingGroup = el('div');
    headingGroup.append(el('p', 'lr-kicker', 'THE SHELF'), el('h2', '', '我的书架'));
    const entries = [...Array.from(sampleBooks.values(), book => ({book, shared: true})), ...Array.from(books.values(), book => ({book, shared: false}))];
    heading.append(headingGroup, el('p', 'lr-count', `${entries.length} 册`));
    section.append(heading);
    const grid = el('ul', 'lr-cards');
    entries.forEach(({book, shared}, index) => {
      const card = el('li', 'lr-card');
      const item = button('', 'lr-card-button', () => openBook(book, shared));
      const meta = el('div', 'lr-card-meta');
      const formatline = el('div', 'lr-card-formatline');
      formatline.append(el('span', 'lr-chip', formatOf(book)));
      if (shared) formatline.append(el('span', 'lr-sample', '样书'));
      const progress = loadPref(`${shared && samples ? 'sample' : 'book'}:${book.id}`, {});
      const chapterCount = chaptersOf(book).length;
      const readStatus = formatOf(book) === 'PDF' ? (book.pageCount ? `${book.pageCount} 页` : '原版页面') : chapterCount ? `${chapterCount} 章` : '暂无章节';
      meta.append(formatline, el('strong', 'lr-card-title', book.title), el('span', 'lr-card-author', book.author || '作者未注明'),
        el('span', 'lr-card-link', progress.seen ? '继续阅读' : `开始阅读 · ${readStatus}`));
      item.append(cover(book, index), meta);
      card.append(item);
      grid.append(card);
    });
    if (entries.length) section.append(grid);
    else section.append(el('p', 'lr-shelf-note', loading ? '正在读取本地书架…' : '书架还空着。导入一本本地电子书开始阅读。'));
    if (storageLimited) section.append(el('p', 'lr-shelf-note', '当前环境无法使用完整的本地书架存储。请保留源文件。'));
    if (sampleStatus) section.append(el('p', 'lr-shelf-note', sampleStatus));
    const foot = el('footer', 'lr-foot');
    foot.append(el('span', '', '本地导入 · 不上传文件'), el('span', '', 'EPUB / TXT 按卷章阅读；PDF 按原版页面阅读。'));
    shelf.append(hero, section, foot);
    stage.replaceChildren(shelf);
    if (restoreHeading) title.focus({preventScroll: true});
  }

  function changeChapter(index, focus = true) {
    if (!active || index < 0 || index >= active.chapters.length) return;
    savePosition();
    readerReady = false;
    active.index = index;
    active.ratio = 0;
    showContents = false;
    savePosition();
    renderReader(focus);
  }

  async function renderPdf(main, state, epoch) {
    const { book } = state;
    const panel = el('section', 'lr-pdf');
    const head = el('div', 'lr-pdf-head');
    const title = el('h1', '', book.title || 'PDF 书籍');
    title.tabIndex = -1;
    const copy = el('div');
    const hasOutline = book.hasOutline === true && state.chapters.some(({ chapter }) => Number.isInteger(chapter.page));
    copy.append(el('p', 'lr-kicker', 'PDF  /  原版页面'), title, el('p', '',
      hasOutline ? '按原版页面阅读，目录来自 PDF 内嵌书签。' : '按原版页面阅读。文件没有可用的内嵌目录，可直接跳转页码。'));
    head.append(copy);
    const status = el('p', 'lr-pdf-status', '正在打开 PDF…');
    status.setAttribute('role', 'status');
    panel.append(head, status);
    main.append(panel);
    let reader, renderJob, observer, resizeTimer;
    const destroy = (session) => { if (session) Promise.resolve().then(() => session.destroy()).catch(() => {}); };
    releasePdf = () => {
      releasePdf = () => {};
      renderJob?.abort();
      observer?.disconnect();
      win.clearTimeout(resizeTimer);
      destroy(reader);
    };
    const valid = () => readerEpoch === epoch && !disposed;
    try {
      if (typeof openPdfReader !== 'function') throw new Error('当前环境未提供 PDF 阅读器。');
      if (!(book.pdf instanceof win.Blob)) throw new Error('找不到 PDF 文件，请重新导入。');
      reader = await openPdfReader(book.pdf);
      if (!valid()) { destroy(reader); return; }
      const total = reader.pageCount;
      if (!Number.isInteger(total) || total < 1) throw new Error('这个 PDF 没有可阅读的页面。');
      const layout = el('div', `lr-pdf-layout${hasOutline ? ' lr-pdf-with-outline' : ''}`);
      const pane = el('div', 'lr-pdf-pane');
      const controls = el('div', 'lr-pdf-controls');
      const pages = el('form', 'lr-pdf-form');
      const label = el('label', '', '页码');
      const pageField = el('input', 'lr-pdf-page-input');
      pageField.type = 'number';
      pageField.min = '1';
      pageField.max = String(total);
      pageField.step = '1';
      pageField.required = true;
      label.append(pageField);
      const totalLabel = el('span', 'lr-pdf-total', `/ ${total}`);
      const submit = button('跳转', 'lr-quiet', () => {});
      submit.type = 'submit';
      pages.append(label, totalLabel, submit);
      pages.addEventListener('submit', (event) => { event.preventDefault(); goTo(pageField.valueAsNumber); });
      const prev = button('上一页', 'lr-outline', () => goTo(state.page - 1), 'back');
      const next = button('下一页', 'lr-outline', () => goTo(state.page + 1), 'next', true);
      controls.append(prev, pages, next);
      const view = el('div', 'lr-pdf-view');
      view.tabIndex = 0;
      view.setAttribute('role', 'region');
      view.setAttribute('aria-label', 'PDF 页面');
      const outlines = [];
      if (hasOutline) {
        const toc = el('aside', 'lr-toc lr-pdf-outline');
        toc.setAttribute('aria-label', 'PDF 内嵌书签');
        toc.append(el('p', 'lr-kicker', 'BOOKMARKS'), el('p', 'lr-toc-book', 'PDF 内嵌书签'));
        for (const volume of book.volumes) {
          const group = el('div', 'lr-pdf-bookmark-group');
          const validChapters = volume.chapters.filter(({ page }) => Number.isInteger(page) && page > 0 && page <= total);
          if (volume.title && (validChapters.length > 1 || validChapters[0]?.title !== volume.title)) {
            group.append(el('p', 'lr-pdf-bookmark-heading', volume.title));
          }
          for (const chapter of validChapters) {
            const jump = button(chapter.title || volume.title || `第 ${chapter.page} 页`, 'lr-chapter', () => goTo(chapter.page));
            group.append(jump);
            outlines.push({ jump, page: chapter.page });
          }
          if (validChapters.length) toc.append(group);
        }
        layout.append(toc);
      }
      pane.append(controls, status, view);
      layout.append(pane);
      panel.append(layout);
      let currentWidth = 0;
      const fitWidth = () => Math.min(1080, Math.max(160, view.clientWidth - 30));
      async function draw() {
        renderJob?.abort();
        const job = new win.AbortController();
        renderJob = job;
        const page = state.page;
        const canvas = el('canvas', 'lr-pdf-canvas');
        canvas.setAttribute('role', 'img');
        canvas.setAttribute('aria-label', `PDF 第 ${page} 页`);
        currentWidth = fitWidth();
        status.textContent = `正在渲染第 ${page} 页…`;
        view.setAttribute('aria-busy', 'true');
        try {
          await reader.renderPage(page, canvas, { signal: job.signal, maxWidth: currentWidth });
          if (!valid() || job.signal.aborted) return;
          view.replaceChildren(canvas);
          status.textContent = `第 ${page} / ${total} 页`;
        } catch (err) {
          if (!valid() || job.signal.aborted) return;
          view.replaceChildren();
          status.textContent = err?.message ? `页面渲染失败：${err.message}` : '页面渲染失败。';
        } finally {
          if (valid() && !job.signal.aborted) view.removeAttribute('aria-busy');
        }
      }
      function goTo(page) {
        if (!valid() || !Number.isInteger(page)) return;
        state.page = Math.max(1, Math.min(total, page));
        pageField.value = String(state.page);
        prev.disabled = state.page === 1;
        next.disabled = state.page === total;
        for (const { jump, page: bookmark } of outlines) {
          if (bookmark === state.page) jump.setAttribute('aria-current', 'page');
          else jump.removeAttribute('aria-current');
        }
        view.replaceChildren();
        view.scrollTop = 0;
        savePosition();
        draw();
      }
      goTo(state.page);
      if (typeof win.ResizeObserver === 'function') {
        observer = new win.ResizeObserver(() => {
          if (Math.abs(fitWidth() - currentWidth) < 2) return;
          win.clearTimeout(resizeTimer);
          resizeTimer = win.setTimeout(() => { if (valid()) draw(); }, 120);
        });
        observer.observe(view);
      }
    } catch (err) {
      if (valid()) status.textContent = err?.message || 'PDF 打不开，请重新导入。';
    }
  }

  function renderReader(focus = false) {
    const state = active;
    const epoch = ++readerEpoch;
    chapterRequest?.abort();
    readerReady = false;
    readerScroll = null;
    renderHeader();
    stage.replaceChildren();
    releasePdf();
    const main = el('div', 'lr-reader');
    stage.append(main);
    if (state.format === 'PDF') {
      renderPdf(main, state, epoch);
      if (focus) main.querySelector('h1')?.focus({ preventScroll: true });
      return;
    }
    const entry = state.chapters[state.index];
    if (!entry) {
      main.append(el('p', 'lr-shelf-note', '这本书没有可阅读的章节。'));
      return;
    }
    const layout = el('div', 'lr-reader-grid');
    const id = `lr-toc-${Math.random().toString(36).slice(2)}`;
    const toc = el('aside', 'lr-toc');
    toc.id = id;
    toc.hidden = !showContents;
    toc.setAttribute('aria-label', '卷章目录');
    const tools = el('div', 'lr-toc-tools');
    const search = el('input', 'lr-toc-search');
    search.type = 'search';
    search.placeholder = '搜索章节或卷名';
    search.setAttribute('aria-label', search.placeholder);
    const form = el('form', 'lr-toc-jump');
    const number = el('input', 'lr-toc-number');
    number.type = 'number';
    number.min = '1';
    number.max = String(state.chapters.length);
    number.step = '1';
    number.required = true;
    number.setAttribute('aria-label', '全书章节序号');
    number.placeholder = '章序号';
    const jump = button('跳转', 'lr-outline', () => {});
    jump.type = 'submit';
    form.append(number, jump);
    form.addEventListener('submit', event => {
      event.preventDefault();
      const index = number.valueAsNumber - 1;
      if (Number.isInteger(index)) changeChapter(index);
    });
    const current = button('定位当前章', 'lr-quiet', () => locateCurrent(true));
    tools.append(search, form, current);
    const status = el('p', 'lr-toc-status');
    status.setAttribute('role', 'status');
    const nav = el('nav', 'lr-volumes');
    nav.tabIndex = 0;
    nav.setAttribute('aria-label', '可滚动的章节列表');
    toc.append(el('p', 'lr-toc-book', state.book.title), tools, status, nav);
    const normalized = value => String(value).normalize('NFKC').toLocaleLowerCase();
    function renderContents() {
      const query = normalized(search.value).trim();
      const rows = doc.createDocumentFragment();
      let count = 0, volumeIndex, list, currentRow;
      state.chapters.forEach(({v, c, volume, chapter}, i) => {
        const title = chapter.title || `第 ${c + 1} 章`;
        const volumeTitle = volume.title || `卷 ${v + 1}`;
        if (query && !normalized(`${i + 1} ${title} ${volumeTitle}`).includes(query)) return;
        if (v !== volumeIndex) {
          volumeIndex = v;
          list = el('ul', 'lr-chapters');
          rows.append(el('p', 'lr-volume-heading', volumeTitle), list);
        }
        const row = button(`${i + 1} · ${title}`, 'lr-chapter', () => changeChapter(i));
        if (i === state.index) {
          row.setAttribute('aria-current', 'location');
          currentRow = row;
        }
        const li = el('li');
        li.append(row);
        list.append(li);
        count += 1;
      });
      nav.replaceChildren(rows);
      nav.scrollTop = 0;
      status.textContent = `${query ? count ? `找到 ${count} 章` : '没有匹配章节' : `共 ${count} 章`} · 当前第 ${state.index + 1} 章`;
      return currentRow;
    }
    function locateCurrent(focus = false) {
      search.value = '';
      const row = renderContents();
      if (!row) return;
      const rowRect = row.getBoundingClientRect();
      const navRect = nav.getBoundingClientRect();
      if (rowRect.bottom > navRect.bottom) nav.scrollTop += rowRect.bottom - navRect.bottom + 4;
      else if (rowRect.top < navRect.top) nav.scrollTop += rowRect.top - navRect.top - 4;
      if (focus) row.focus({preventScroll: true});
    }
    search.addEventListener('input', renderContents);

    const pane = el('div', 'lr-pane');
    const toolbar = el('div', 'lr-toolbar');
    function setContents(open) {
      showContents = open;
      toc.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
      if (open) locateCurrent();
    }
    const toggle = button('目录', 'lr-outline lr-toggle', () => setContents(!showContents), 'list');
    toggle.setAttribute('aria-controls', id);
    toggle.setAttribute('aria-expanded', String(showContents));
    const location = el('div', 'lr-chapter-location', `${entry.volume.title || `卷 ${entry.v + 1}`}  /  ${state.index + 1} · ${state.chapters.length}`);
    const sizes = el('div', 'lr-sizes');
    sizes.setAttribute('role', 'group');
    sizes.setAttribute('aria-label', '字号');
    const small = button('A−', 'lr-quiet', () => resize(-2));
    small.setAttribute('aria-label', '缩小字号');
    const large = button('A+', 'lr-quiet', () => resize(2));
    large.setAttribute('aria-label', '放大字号');
    sizes.append(small, large);
    toolbar.append(toggle, location, sizes);
    const readingProgress = el('div', 'lr-progress');
    const bar = el('progress');
    bar.max = 100;
    bar.value = Math.round(state.index * 100 / state.chapters.length);
    bar.setAttribute('aria-label', '全书阅读进度');
    const progressLabel = el('span', '', `${bar.value}%`);
    progressLabel.setAttribute('aria-hidden', 'true');
    readingProgress.append(bar, progressLabel);
    state.progressLabel = progressLabel;
    state.progressBar = bar;

    const scroller = el('div', 'lr-scroll');
    scroller.tabIndex = 0;
    scroller.setAttribute('role', 'region');
    scroller.setAttribute('aria-label', '章节正文');
    const paper = el('article', 'lr-paper');
    const chapterTitle = el('h1', '', entry.chapter.title || `第 ${entry.c + 1} 章`);
    chapterTitle.tabIndex = -1;
    paper.append(el('p', 'lr-paper-kicker', entry.volume.title || `卷 ${entry.v + 1}`), chapterTitle, el('div', 'lr-paper-rule'));
    const pending = state.loadText && typeof entry.chapter.text !== 'string';
    const text = el('div', 'lr-text', pending ? '正在读取本章…' : entry.chapter.text || '（本章没有正文）');
    paper.append(text);
    if (pending) {
      const current = () => !disposed && readerEpoch === epoch;
      const fetchText = async () => {
        const request = new win.AbortController();
        chapterRequest = request;
        text.textContent = '正在读取本章…';
        try {
          const value = await state.loadText(entry.chapter.id, request.signal);
          if (!current() || request.signal.aborted) return;
          entry.chapter.text = value;
          text.textContent = value || '（本章没有正文）';
          restorePosition();
          capturePosition();
        } catch {
          if (current() && !request.signal.aborted) text.replaceChildren(el('p', '', '本章暂时无法读取，请确认网络与访问权限。'), button('重试', 'lr-outline', fetchText));
        }
      };
      void fetchText();
    }
    const navFoot = el('nav', 'lr-reader-nav');
    navFoot.setAttribute('aria-label', '上一章与下一章');
    const prev = button('上一章', 'lr-outline', () => changeChapter(state.index - 1), 'back');
    const next = button('下一章', 'lr-primary', () => changeChapter(state.index + 1), 'next', true);
    prev.disabled = state.index === 0;
    next.disabled = state.index === state.chapters.length - 1;
    navFoot.append(prev, next);
    paper.append(navFoot);
    scroller.append(paper);
    pane.append(toolbar, readingProgress, toc, scroller);
    layout.append(pane);
    main.append(layout);
    readerScroll = scroller;
    layout.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.isComposing || !showContents) return;
      event.preventDefault();
      event.stopPropagation();
      setContents(false);
      toggle.focus({preventScroll: true});
    });
    function syncSize() {
      paper.style.setProperty('--lr-text-size', `${fontSize}px`);
      small.disabled = fontSize <= 16;
      large.disabled = fontSize >= 28;
    }
    function restorePosition() { scroller.scrollTop = (scroller.scrollHeight - scroller.clientHeight) * state.ratio; }
    function resize(delta) {
      capturePosition();
      fontSize = Math.min(28, Math.max(16, fontSize + delta));
      syncSize();
      restorePosition();
      storePref('text-size', fontSize);
      savePosition();
    }
    syncSize();
    if (focus) chapterTitle.focus({ preventScroll: true });
    restorePosition();
    readerReady = true;
    capturePosition();
    scroller.addEventListener('scroll', () => {
      if (readerScroll !== scroller) return;
      capturePosition();
      if (Date.now() - savedAt > 800) savePosition();
      else if (saveTimer === undefined) saveTimer = win.setTimeout(savePosition, 800);
    }, { passive: true });
  }

  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    input.value = '';
    if (!file || importing || typeof importBook !== 'function') return;
    importing = true;
    renderShelf();
    notice(`正在导入 ${file.name}…`);
    try {
      const book = await importBook(file);
      if (disposed) return;
      if (!book?.id || !FORMATS.includes(formatOf(book))) throw new Error('未能读取书籍信息，请检查文件格式。');
      books.set(book.id, book);
      try { await libraryTransaction(dbPromise, 'readwrite', (store) => store.put(book)); }
      catch { storageLimited = true; }
      if (disposed) return;
      importing = false;
      renderShelf();
      notice(storageLimited ? `已导入《${book.title}》，当前环境可能无法长期保存此书。` : `已把《${book.title}》加入书架。`, 'success');
    } catch (err) {
      if (disposed) return;
      importing = false;
      renderShelf();
      notice(err?.message || '导入失败，请检查文件并重试。', 'error');
    }
  });

  const onVisibilityChange = () => { if (doc.hidden) savePosition(); };
  win.addEventListener('pagehide', savePosition);
  doc.addEventListener('visibilitychange', onVisibilityChange);
  if (initialBook) openBook(initialBook); else renderShelf();
  if (!initialBook) void refreshSamples();
  if (dbPromise) libraryTransaction(dbPromise, 'readonly', (store) => store.getAll())
    .then((items) => { if (!disposed) for (const book of items) if (!books.has(book.id)) books.set(book.id, book); })
    .catch(() => { storageLimited = true; })
    .finally(() => { loading = false; renderShelf(); });
  return () => {
    if (disposed) return;
    savePosition();
    disposed = true;
    readerEpoch += 1;
    chapterRequest?.abort();
    sampleRequest?.abort();
    releaseSettings?.();
    win.removeEventListener('pagehide', savePosition);
    doc.removeEventListener('visibilitychange', onVisibilityChange);
    shell.remove();
    releasePdf();
    dbPromise?.then((db) => db.close()).catch(() => {});
  };
}
