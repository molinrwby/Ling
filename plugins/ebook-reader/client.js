import {listPersonalBooks, mountReader} from './preview-ui.js';
import {importBook, openPdfReader} from './book-import.js';
import {createSampleService} from './sample-service.js';

const editorField = '#chapter-title, #editor .cm-content, #editor .tiptap';

function editorHandles() {
  const mount = document.getElementById('editor');
  return {
    cm: mount?.querySelector('.cm-content')?.cmTile?.root?.view,
    rich: mount?.querySelector('.tiptap')?.editor,
  };
}

function manuscript(state, chapter) {
  const book = state.books?.find(item => item.id === state.activeBookId);
  if (!book || !chapter || state.activePluginView || chapter.id !== state.activeChapterId) return;
  const volumes = (book.volumes || []).map(volume => ({...volume, chapters: []}));
  const loose = { title: '未分卷', chapters: [] };
  const byId = new Map(volumes.map(volume => [volume.id, volume]));
  const title = document.getElementById('chapter-title')?.value?.trim() || chapter.title;
  // Read the entire live document, not CodeMirror's virtualized visible lines.
  const {cm, rich} = editorHandles();
  const current = cm?.state?.doc?.toString() ?? rich?.getText?.({blockSeparator: '\n\n'}) ?? chapter.content ?? '';
  for (const item of book.chapters || []) {
    (byId.get(item.volumeId) || loose).chapters.push(item.id === chapter.id
      ? {id: item.id, title, text: current} : {id: item.id, title: item.title});
  }
  if (loose.chapters.length) volumes.push(loose);
  const index = volumes.flatMap(volume => volume.chapters).findIndex(item => item.id === chapter.id);
  if (index < 0) return;
  return {book: {id: book.id, title: book.title, format: 'draft', volumes}, index};
}

function preserveEditor(main, field) {
  const {cm, rich} = editorHandles();
  const title = document.getElementById('chapter-title');
  const inputSelection = title && [title.selectionStart, title.selectionEnd, title.selectionDirection];
  const cmState = cm?.state, richState = rich?.state;
  const scrollers = [main, cm?.scrollDOM, title].filter(Boolean)
    .map(node => ({node, top: node.scrollTop, left: node.scrollLeft}));
  return focusEditor => {
    const current = editorHandles();
    if (cmState && current.cm === cm && cm.state.doc === cmState.doc && !cm.state.selection.eq(cmState.selection)) {
      cm.dispatch({selection: cmState.selection});
    }
    if (richState && current.rich === rich && !rich.isDestroyed && rich.state.doc === richState.doc && !rich.state.selection.eq(richState.selection)) {
      rich.view.dispatch(rich.state.tr.setSelection(richState.selection));
    }
    if (focusEditor && field?.isConnected) field.focus({preventScroll: true});
    if (inputSelection && title.isConnected) title.setSelectionRange(...inputSelection);
    for (const {node, top, left} of scrollers) if (node.isConnected) {
      node.scrollTop = top;
      node.scrollLeft = left;
    }
    return focusEditor && field && document.activeElement === field;
  };
}

export function activate(ctx) {
  const samples = createSampleService(ctx, {importBook});
  const root = document.createElement('section');
  root.id = 'ling-ebook-host';
  root.className = 'ling-ebook-host';
  root.hidden = true;
  let session;
  let namespace;
  let lastEditorField;
  function close({restore = true} = {}) {
    if (!session) return;
    const {app, cleanup, trigger, draft, restoreEditor} = session;
    session = undefined;
    try { cleanup?.(); }
    finally {
      root.hidden = true;
      root.replaceChildren();
      app.classList.remove('ling-ebook-reading');
      if (restore && !app.hidden) {
        const fieldRestored = restoreEditor(draft);
        if (!fieldRestored) {
          const opener = trigger?.isConnected ? trigger : document.getElementById('extensions-btn');
          if (opener?.getBoundingClientRect().right > 0) opener.focus({preventScroll: true});
          else document.getElementById('menu-btn')?.focus({preventScroll: true});
        }
      }
    }
  }
  function sync() {
    const state = ctx.app.getState();
    const id = state.userId ?? state.user?.id;
    const next = state.authMode === 'local' ? 'local' : id != null ? `account:${id}` : null;
    if (session && (namespace !== next || state.activeBookId !== session.book || state.activeChapterId !== session.chapter || state.activePluginView !== session.view)) close({restore: false});
    namespace = next;
    const main = document.getElementById('main');
    if (main && root.parentElement !== main) main.append(root);
  }
  function open(trigger, draft, recommendation) {
    sync();
    const main = root.parentElement;
    const app = main?.closest('#app-view');
    if (namespace == null || session || !app || app.hidden) return;
    const state = ctx.app.getState();
    const focused = document.activeElement?.closest(editorField);
    const field = focused || (lastEditorField?.isConnected ? lastEditorField : document.querySelector('#editor .cm-content, #editor .tiptap'));
    const opened = {app, trigger, draft: Boolean(draft), book: state.activeBookId, chapter: state.activeChapterId,
      view: state.activePluginView, restoreEditor: preserveEditor(main, field)};
    session = opened;
    root.hidden = false;
    root.setAttribute('aria-label', draft || recommendation ? '书稿阅读模式' : '电子书房');
    app.classList.add('ling-ebook-reading');
    const exit = () => close();
    try {
      opened.cleanup = mountReader(root, draft ? {
        namespace, initialBook: draft.book, initialIndex: draft.index,
        backLabel: '返回编辑', onBack: exit,
        loadChapter: async id => {
          const {chapter} = await ctx.library.getChapter(id);
          if (session !== opened || !chapter || chapter.id !== id) throw new Error('章节不可用');
          return String(chapter.content ?? '');
        },
      } : recommendation ? { namespace, initialBook: recommendation.book, loadChapter: recommendation.loadChapter,
        openPdfReader, onBack: exit, backLabel: '返回聊天' } : {importBook, samples, openPdfReader, namespace, onExit: exit});
      (root.querySelector('h1') || root.querySelector('.ling-ebook-close'))?.focus({preventScroll: true});
    } catch (error) {
      close();
      ctx.app.notify(error?.message || '无法进入阅读模式。');
    }
  }
  root.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    close();
  });
  const trackField = event => {
    const field = event.target.closest?.(editorField);
    if (field) lastEditorField = field;
  };
  document.addEventListener('focusin', trackField);
  const readChapter = ({ event } = {}) => {
    const draft = manuscript(ctx.app.getState(), ctx.app.getActiveChapter());
    if (draft) open(event?.target.closest('button') || document.activeElement, draft);
    else ctx.app.notify('请先打开要阅读的章节。');
  };
  const offAction = ctx.ui.addEditorAction({
    id: 'read-manuscript', label: '阅读本章', title: '从当前章节进入只读阅读模式',
    allowReadOnly: true, location: 'chapter-menu', run: readChapter,
  });
  const offRead = ctx.ui.addCommand?.({ id: 'read-manuscript', title: '阅读本章', keywords: ['书稿', '阅读模式'], run: readChapter });
  const offCommand = ctx.ui.addCommand?.({
    id: 'open-shelf', title: '打开电子书架', showInTools: true,
    hint: '导入和阅读电子书', keywords: ['电子书', '阅读', 'EPUB', 'PDF'],
    run: () => open(document.activeElement),
  });
  const off = ctx.onState?.(sync);
  const onLocalList = event => {
    if (namespace && typeof event.detail?.respond === 'function') event.detail.respond(listPersonalBooks(namespace));
  };
  const onRecommendation = event => {
    const request = event.detail;
    if (!namespace || !request?.respond) return;
    request.respond((async () => {
      const currentNamespace = namespace;
      const book = request.shelfId ? await samples.openBook(request.shelfId, { signal: request.signal }) : request.book;
      if (request.signal?.aborted || currentNamespace !== namespace || !book?.id) return;
      const loadChapter = request.shelfId ? (id, signal) => samples.loadChapter(book.id, id, { signal }) : request.loadChapter;
      if (session) close({restore: false});
      open(request.trigger, null, { book, loadChapter });
    })());
  };
  window.addEventListener('ling:ebook-local-list', onLocalList);
  window.addEventListener('ling:ebook-recommendation', onRecommendation);
  sync();
  return () => {
    off?.();
    offCommand?.();
    offRead?.();
    offAction();
    window.removeEventListener('ling:ebook-local-list', onLocalList);
    window.removeEventListener('ling:ebook-recommendation', onRecommendation);
    document.removeEventListener('focusin', trackField);
    close();
    root.remove();
  };
}
