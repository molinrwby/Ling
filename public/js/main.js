import { api } from './api.js';
import { Emitter } from './events.js';
import { ClientPluginHost } from './plugin-host.js';
import { countWords, countCharacters, formatCount } from './shared/metrics.js';

/* ------------------------------------------------------------------ *
 * 翎 · 写作工作台
 * 单页、本地优先。书的资料与章节目录存服务端，正文在退出前会尽量保存。
 * ------------------------------------------------------------------ */

const THEME_KEY = 'ling.theme.v1';
const SESSION_KEY = 'ling.session.v1';
const AUTOSAVE_DELAY = 700;
const APP_NAME = '翎';
const ICON_NAMES = new Set([
  'plus', 'book', 'edit', 'trash', 'more', 'chevron-up', 'chevron-down', 'chevron-right',
  'focus', 'sun', 'moon', 'puzzle', 'command', 'menu', 'x', 'download', 'target', 'refresh',
  'check', 'alert', 'pen', 'arrow-right', 'spark'
]);

function icon(name, className = '') {
  const safeName = ICON_NAMES.has(name) ? name : 'spark';
  return `<svg class="icon${className ? ` ${className}` : ''}" aria-hidden="true"><use href="#i-${safeName}"></use></svg>`;
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));
}

function readStorage(key) {
  try { return window.localStorage.getItem(key); } catch { return null; }
}

function writeStorage(key, value) {
  try { window.localStorage.setItem(key, value); } catch { /* 隐身模式或磁盘已满时不影响写作 */ }
}

function readSession() {
  const fallback = { activeBookId: null, chapterByBook: {} };
  try {
    const parsed = JSON.parse(readStorage(SESSION_KEY) || 'null');
    if (!parsed || typeof parsed !== 'object') return fallback;
    const chapterByBook = {};
    if (parsed.chapterByBook && typeof parsed.chapterByBook === 'object') {
      for (const [bookId, chapterId] of Object.entries(parsed.chapterByBook)) {
        if (typeof chapterId === 'string') chapterByBook[bookId] = chapterId;
      }
    }
    return {
      activeBookId: typeof parsed.activeBookId === 'string' ? parsed.activeBookId : null,
      chapterByBook
    };
  } catch {
    return fallback;
  }
}

const els = {
  app: document.getElementById('app'),
  sidebar: document.getElementById('sidebar'),
  sidebarOverlay: document.getElementById('sidebar-overlay'),
  sidebarClose: document.getElementById('sidebar-close'),
  tree: document.getElementById('sidebar-tree'),
  newBookBtn: document.getElementById('new-book-btn'),
  mobileMenuBtn: document.getElementById('mobile-menu-btn'),
  breadcrumb: document.getElementById('breadcrumb'),
  pluginHeaderActions: document.getElementById('plugin-header-actions'),
  focusBtn: document.getElementById('focus-btn'),
  themeBtn: document.getElementById('theme-btn'),
  extensionsBtn: document.getElementById('extensions-btn'),
  extensionsCount: document.getElementById('extensions-count'),
  conflictBar: document.getElementById('conflict-bar'),
  workspace: document.getElementById('workspace'),
  editorScroll: document.getElementById('editor-scroll'),
  emptyState: document.getElementById('empty-state'),
  title: document.getElementById('chapter-title'),
  editor: document.getElementById('editor'),
  chapterCount: document.getElementById('chapter-count'),
  bookCount: document.getElementById('book-count'),
  pluginStatusItems: document.getElementById('plugin-status-items'),
  saveStatus: document.getElementById('save-status'),
  saveStatusText: document.getElementById('save-status-text'),
  commandBtn: document.getElementById('command-btn'),
  focusExit: document.getElementById('focus-exit'),
  drawerOverlay: document.getElementById('drawer-overlay'),
  drawer: document.getElementById('extensions-drawer'),
  drawerClose: document.getElementById('drawer-close'),
  drawerTabs: Array.from(document.querySelectorAll('[data-drawer-tab]')),
  drawerBody: document.getElementById('drawer-body'),
  appDialog: document.getElementById('app-dialog'),
  paletteDialog: document.getElementById('palette-dialog'),
  paletteInput: document.getElementById('palette-input'),
  paletteList: document.getElementById('palette-list'),
  paletteCount: document.getElementById('palette-count'),
  menuRoot: document.getElementById('menu-root'),
  toastRegion: document.getElementById('toast-region')
};

const savedTheme = readStorage(THEME_KEY);
let remembered = readSession();

const state = {
  ready: false,
  loading: true,
  loadError: null,
  books: [],
  activeBookId: null,
  activeChapter: null,
  theme: savedTheme === 'dark' ? 'dark' : 'light',
  focusMode: false,
  saveStatus: 'saved',
  lastSavedAt: null,
  savingCount: 0,
  conflict: null,
  drawerOpen: false,
  drawerTab: 'tools'
};

let savedSnapshot = { title: '', content: '' };
let saveTimer = null;
let saveChain = Promise.resolve(true);
let navInProgress = false;
let toastSequence = 0;
let pluginHost = null;
let openMenuTrigger = null;
let openMenuItems = [];
let drawerCleanups = [];
let drawerPanelKey = null;
let paletteCommands = [];
let paletteItems = [];
let paletteIndex = 0;

const app = {
  events: new Emitter(),

  getState() {
    const book = getActiveBook();
    const active = state.activeChapter;
    const live = liveWordCounts();
    return {
      ready: state.ready,
      activeBookId: book ? book.id : null,
      activeBookTitle: book ? book.title : '',
      activeBookAuthor: book ? book.author || '' : '',
      activeBookDescription: book ? book.description || '' : '',
      activeChapterId: active ? active.id : null,
      activeChapterTitle: active ? (els.title.value.trim() || '未命名章节') : '',
      activeChapterCount: book ? (book.chapterCount ?? book.chapters.length) : 0,
      activeBookWordCount: live.bookWords,
      activeChapterWordCount: live.chapterWords,
      activeChapterCharacters: active ? countCharacters(els.editor.value) : 0,
      isDirty: isEditorDirty(),
      theme: state.theme,
      focusMode: state.focusMode,
      saveStatus: state.saveStatus,
      pluginsActive: pluginHost ? pluginHost.plugins.filter((plugin) => plugin.active).length : 0,
      drawerOpen: state.drawerOpen
    };
  },

  getActiveChapter() {
    if (!state.activeChapter) return null;
    return {
      ...state.activeChapter,
      title: els.title.value,
      content: els.editor.value,
      wordCount: countWords(els.editor.value)
    };
  },

  saveCurrent,

  insertText(text, options = {}) {
    if (!state.activeChapter) {
      app.notify('请先打开一个章节，再插入内容。', { type: 'error' });
      return false;
    }
    let insertion = String(text ?? '');
    insertion = insertion.replace(/\r\n?/g, '\n');
    const replaceSelection = Boolean(options && options.replaceSelection);
    const value = els.editor.value;
    const start = Number.isInteger(els.editor.selectionStart) ? els.editor.selectionStart : value.length;
    const end = Number.isInteger(els.editor.selectionEnd) ? els.editor.selectionEnd : start;
    const tailFrom = replaceSelection ? end : start;
    els.editor.value = value.slice(0, start) + insertion + value.slice(tailFrom);
    const caret = start + insertion.length;
    els.editor.focus({ preventScroll: false });
    try { els.editor.setSelectionRange(caret, caret); } catch { /* 忽略 */ }
    autosizeEditor();
    handleEditorChanged();
    return true;
  },

  notify,

  openExtensions(tab = 'tools', panelKey = null) {
    openExtensions(tab, panelKey);
  },

  closeExtensions() {
    closeExtensions();
  },

  showCommandPalette() {
    openCommandPalette();
  }
};

window.lingApp = app;

/* ------------------------------------------------------------------ *
 * 基础读取与持久化
 * ------------------------------------------------------------------ */

function getActiveBook() {
  return state.books.find((book) => book.id === state.activeBookId) || null;
}

function getBook(bookId) {
  return state.books.find((book) => book.id === bookId) || null;
}

function persistSession() {
  const chapterByBook = {};
  for (const [bookId, chapterId] of Object.entries(remembered.chapterByBook || {})) {
    if (typeof chapterId === 'string') chapterByBook[bookId] = chapterId;
  }
  remembered = { activeBookId: remembered.activeBookId || null, chapterByBook };
  writeStorage(SESSION_KEY, JSON.stringify(remembered));
}

function rememberChapter(bookId, chapterId) {
  remembered.activeBookId = bookId;
  remembered.chapterByBook[bookId] = chapterId;
  persistSession();
}

function liveWordCounts() {
  if (!state.activeChapter) {
    const book = getActiveBook();
    return { chapterWords: 0, bookWords: book ? Number(book.wordCount) || 0 : 0 };
  }
  const chapterWords = countWords(els.editor.value);
  const book = getActiveBook();
  const baseline = countWords(savedSnapshot.content);
  const bookWords = book ? Math.max(0, (Number(book.wordCount) || 0) - baseline + chapterWords) : chapterWords;
  return { chapterWords, bookWords };
}

function isEditorDirty() {
  if (!state.activeChapter) return false;
  return els.title.value !== savedSnapshot.title || els.editor.value !== savedSnapshot.content;
}

function applyTheme() {
  const dark = state.theme === 'dark';
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  const meta = document.getElementById('theme-color-meta');
  if (meta) meta.setAttribute('content', dark ? '#111714' : '#f1ede4');
  els.themeBtn.innerHTML = icon(dark ? 'sun' : 'moon');
  const label = dark ? '切换到浅色主题' : '切换到深色主题';
  els.themeBtn.title = label;
  els.themeBtn.setAttribute('aria-label', label);
}

function toggleTheme() {
  state.theme = state.theme === 'dark' ? 'light' : 'dark';
  writeStorage(THEME_KEY, state.theme);
  applyTheme();
  emitState();
  app.notify(state.theme === 'dark' ? '已切换到深色主题。' : '已切换到浅色主题。');
}

function emitState() {
  app.events.emit('state:changed', app.getState());
}

/* ------------------------------------------------------------------ *
 * 轻提示
 * ------------------------------------------------------------------ */

function notify(message, options = {}) {
  if (!els.toastRegion) return;
  const type = options && options.type === 'error' ? 'error' : 'info';
  const duration = Math.max(1200, Number(options && options.duration) || (type === 'error' ? 4800 : 2600));
  const id = ++toastSequence;
  const toast = document.createElement('div');
  toast.className = `toast${type === 'error' ? ' toast-error' : ''}`;
  toast.dataset.toastId = String(id);
  toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
  toast.innerHTML = `${icon(type === 'error' ? 'alert' : 'check')}<span class="toast-text"></span>`;
  toast.querySelector('.toast-text').textContent = String(message ?? '');
  while (els.toastRegion.children.length >= 4) els.toastRegion.firstElementChild.remove();
  els.toastRegion.appendChild(toast);
  window.setTimeout(() => {
    if (!toast.isConnected) return;
    toast.classList.add('is-leaving');
    window.setTimeout(() => toast.remove(), 220);
  }, duration);
}

/* ------------------------------------------------------------------ *
 * 书架
 * ------------------------------------------------------------------ */

function renderSidebar() {
  closePopoverMenu();
  if (!els.tree) return;
  if (!state.ready) {
    els.tree.innerHTML = '<div class="shelf-empty"><span>正在整理书架…</span></div>';
    return;
  }
  if (!state.books.length) {
    els.tree.innerHTML = '<div class="shelf-empty"><strong>书架还是空的</strong><span>点上面的「新建」，为第一本书起个名字。</span></div>';
    return;
  }
  els.tree.innerHTML = state.books.map((book) => {
    const isActiveBook = book.id === state.activeBookId;
    const chapters = Array.isArray(book.chapters) ? book.chapters : [];
    const bookWords = isActiveBook ? liveWordCounts().bookWords : (Number(book.wordCount) || 0);
    const chapterHtml = chapters.map((chapter) => {
      const isActiveChapter = isActiveBook && state.activeChapter && state.activeChapter.id === chapter.id;
      const words = isActiveChapter ? countWords(els.editor.value) : (Number(chapter.wordCount) || 0);
      const displayTitle = chapter.title || '未命名章节';
      return `
        <div class="chapter-row${isActiveChapter ? ' is-active' : ''}" role="button" tabindex="0" data-action="open-chapter" data-book-id="${escapeHtml(book.id)}" data-chapter-id="${escapeHtml(chapter.id)}"${isActiveChapter ? ' aria-current="page"' : ''}>
          <span class="chapter-title-text">${escapeHtml(displayTitle)}</span>
          <span class="chapter-word-count">${formatCount(words)}</span>
          <button class="sidebar-icon-btn chapter-menu-btn" type="button" data-action="chapter-menu" data-book-id="${escapeHtml(book.id)}" data-chapter-id="${escapeHtml(chapter.id)}" aria-label="章节操作：${escapeHtml(displayTitle)}" aria-haspopup="menu" aria-expanded="false" title="更多操作">
            ${icon('more')}
          </button>
        </div>`;
    }).join('');
    return `
      <section class="book-block${isActiveBook ? ' is-active' : ''}" data-book-id="${escapeHtml(book.id)}">
        <div class="book-row" role="button" tabindex="0" data-action="open-book" data-book-id="${escapeHtml(book.id)}" aria-expanded="${isActiveBook ? 'true' : 'false'}">
          <span class="book-spine" aria-hidden="true"></span>
          <div class="book-row-main">
            <div class="book-title">${escapeHtml(book.title || '未命名书籍')}</div>
            <div class="book-meta">${chapters.length} 章 · ${formatCount(bookWords)} 字</div>
          </div>
          <button class="sidebar-icon-btn book-menu-btn" type="button" data-action="book-menu" data-book-id="${escapeHtml(book.id)}" aria-label="书籍操作：${escapeHtml(book.title || '未命名书籍')}" aria-haspopup="menu" aria-expanded="false" title="更多操作">
            ${icon('more')}
          </button>
        </div>
        <div class="chapter-list"${isActiveBook ? '' : ' hidden'}>
          ${chapterHtml}
          ${isActiveBook ? `<button class="chapter-add-btn" type="button" data-action="new-chapter" data-book-id="${escapeHtml(book.id)}">${icon('plus')}<span>新建章节</span></button>` : ''}
        </div>
      </section>`;
  }).join('');
}

function isMenuOpenFor(trigger) {
  return Boolean(els.menuRoot.firstElementChild) && openMenuTrigger === trigger;
}

function closePopoverMenu() {
  if (openMenuTrigger) openMenuTrigger.setAttribute('aria-expanded', 'false');
  els.menuRoot.replaceChildren();
  openMenuTrigger = null;
  openMenuItems = [];
}

function openPopoverMenu(trigger, items) {
  if (!trigger) return;
  const alreadyOpen = isMenuOpenFor(trigger);
  closePopoverMenu();
  if (alreadyOpen) return;
  openMenuTrigger = trigger;
  openMenuItems = items;
  trigger.setAttribute('aria-expanded', 'true');
  const html = items.map((item, index) => {
    const divider = item.dividerBefore && index > 0 ? '<div class="menu-divider" role="separator"></div>' : '';
    return `${divider}<button type="button" class="menu-item${item.danger ? ' is-danger' : ''}" role="menuitem" data-menu-index="${index}"${item.disabled ? ' disabled' : ''}>${icon(item.icon || 'spark')}<span>${escapeHtml(item.label)}</span></button>`;
  }).join('');
  els.menuRoot.innerHTML = `<div class="popover-menu" role="menu">${html}</div>`;
  const menu = els.menuRoot.firstElementChild;
  const rect = trigger.getBoundingClientRect();
  const width = menu.offsetWidth || 190;
  const height = menu.offsetHeight || 180;
  let left = rect.right - width;
  left = Math.max(8, Math.min(left, window.innerWidth - width - 8));
  let top = rect.bottom + 6;
  if (top + height > window.innerHeight - 8) top = Math.max(8, rect.top - height - 6);
  menu.style.left = `${Math.round(left)}px`;
  menu.style.top = `${Math.round(top)}px`;
  const first = menu.querySelector('.menu-item:not(:disabled)');
  if (first) first.focus({ preventScroll: true });
}

function openBookMenu(bookId, trigger) {
  const book = getBook(bookId);
  if (!book) return;
  openPopoverMenu(trigger, [
    { label: '新建章节', icon: 'plus', onClick: () => { void createChapterInBook(bookId); } },
    { label: '编辑书籍资料', icon: 'edit', onClick: () => { openEditBookDialog(bookId); } },
    { label: '删除书籍', icon: 'trash', danger: true, dividerBefore: true, onClick: () => { openDeleteBookDialog(bookId); } }
  ]);
}

function openChapterMenu(bookId, chapterId, trigger) {
  const book = getBook(bookId);
  const chapter = book && book.chapters.find((item) => item.id === chapterId);
  if (!book || !chapter) return;
  const index = book.chapters.findIndex((item) => item.id === chapterId);
  const last = book.chapters.length - 1;
  openPopoverMenu(trigger, [
    { label: '上移', icon: 'chevron-up', disabled: index <= 0, onClick: () => { void moveChapter(bookId, chapterId, -1); } },
    { label: '下移', icon: 'chevron-down', disabled: index >= last, onClick: () => { void moveChapter(bookId, chapterId, 1); } },
    { label: '删除章节', icon: 'trash', danger: true, dividerBefore: true, onClick: () => { openDeleteChapterDialog(bookId, chapterId); } }
  ]);
}

async function handleSidebarAction(action, target) {
  const bookId = target.dataset.bookId || '';
  const chapterId = target.dataset.chapterId || '';
  switch (action) {
    case 'open-book':
      closePopoverMenu();
      await navigateToBook(bookId);
      break;
    case 'open-chapter':
      closePopoverMenu();
      await navigateToChapter(bookId, chapterId);
      break;
    case 'new-chapter':
      closePopoverMenu();
      await createChapterInBook(bookId);
      break;
    case 'book-menu':
      openBookMenu(bookId, target);
      break;
    case 'chapter-menu':
      openChapterMenu(bookId, chapterId, target);
      break;
    default:
      break;
  }
}

/* ------------------------------------------------------------------ *
 * 工作区渲染
 * ------------------------------------------------------------------ */

function renderBreadcrumb() {
  const book = getActiveBook();
  if (!book) {
    els.breadcrumb.innerHTML = '<span class="breadcrumb-empty">翎 · 写作工作台</span>';
    return;
  }
  const chapterLabel = state.activeChapter ? (els.title.value.trim() || '未命名章节') : '还没有打开的章节';
  els.breadcrumb.innerHTML = `<span class="breadcrumb-book">${escapeHtml(book.title || '未命名书籍')}</span><span class="breadcrumb-sep" aria-hidden="true">/</span><span class="breadcrumb-chapter">${escapeHtml(chapterLabel)}</span>`;
}

function formatSavedTime(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }).format(date);
  } catch {
    return '';
  }
}

function updateSaveStatusUI() {
  const hasChapter = Boolean(state.activeChapter);
  let status = state.saveStatus;
  if (!hasChapter) status = 'saved';
  let text = '已保存';
  let title = '点击立即保存';
  if (hasChapter) {
    if (status === 'dirty') {
      text = '未保存';
      title = '点击立即保存';
    } else if (status === 'saving') {
      text = '保存中…';
      title = '正在保存';
    } else if (status === 'error') {
      text = '保存失败，点击重试';
      title = '保存失败，点击重试';
    } else if (status === 'conflict') {
      text = '版本冲突';
      title = '版本冲突，请先处理页面顶部的提示';
    } else {
      const time = formatSavedTime(state.lastSavedAt);
      text = time ? `已保存 · ${time}` : '已保存';
    }
  } else {
    title = '还没有打开的章节';
  }
  els.saveStatus.dataset.state = status;
  els.saveStatus.title = title;
  els.saveStatus.setAttribute('aria-label', `保存状态：${text}`);
  els.saveStatusText.textContent = text;
  els.conflictBar.hidden = !(state.activeChapter && state.conflict && state.saveStatus === 'conflict');
}

function renderStatusBar() {
  const live = liveWordCounts();
  els.chapterCount.textContent = `本章 ${formatCount(live.chapterWords)} 字`;
  els.bookCount.textContent = `全书 ${formatCount(live.bookWords)} 字`;
  updateSaveStatusUI();
}

function welcomeHtml() {
  return `
    <div class="welcome">
      <div class="welcome-copy">
        <span class="eyebrow">A QUIET PLACE FOR STORIES</span>
        <h1>把故事，<em>一字一句</em>写下去。</h1>
        <p>翎是一间只属于你的安静书房。一本书，一章一章，慢慢写。文字留在这台电脑里。</p>
        <div class="welcome-actions">
          <button class="primary-btn primary-btn-lg" type="button" data-empty-action="new-book">${icon('plus')}<span>开始写第一本书</span></button>
          <span class="welcome-local-note">书稿只保存在这台电脑</span>
        </div>
        <ul class="welcome-points">
          <li><strong>分书分章</strong><span>每本书有自己的目录</span></li>
          <li><strong>自动保存</strong><span>停笔片刻，文字落定</span></li>
          <li><strong>可扩展</strong><span>插件、命令与写作小工具</span></li>
        </ul>
      </div>
      <div class="welcome-art" aria-hidden="true">
        <div class="art-sheet art-sheet-back"></div>
        <div class="art-sheet art-sheet-mid"></div>
        <div class="art-sheet art-sheet-front">
          <span class="art-seal">翎</span>
          <span class="art-title">未完待续</span>
          <span class="art-subtitle">翎 · 写下去</span>
          <span class="art-rule"></span>
          <div class="art-lines"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>
          <span class="art-caret"></span>
        </div>
        <span class="art-caption">故事，从第一句开始。</span>
      </div>
    </div>`;
}

function renderEmptyState() {
  if (state.loading) {
    els.emptyState.innerHTML = `
      <div class="start-card">
        <div class="start-icon">${icon('book')}</div>
        <span class="eyebrow">LING</span>
        <h1>正在翻开你的书架…</h1>
        <p>片刻就好。</p>
      </div>`;
    return;
  }
  if (state.loadError) {
    els.emptyState.innerHTML = `
      <div class="start-card">
        <div class="start-icon">${icon('alert')}</div>
        <span class="eyebrow">SOMETHING WENT WRONG</span>
        <h1>书架暂时打不开</h1>
        <p>${escapeHtml(state.loadError)}</p>
        <div class="welcome-actions">
          <button class="primary-btn primary-btn-lg" type="button" data-empty-action="retry">${icon('refresh')}<span>重新尝试</span></button>
        </div>
      </div>`;
    return;
  }
  const book = getActiveBook();
  if (!book) {
    els.emptyState.innerHTML = welcomeHtml();
    return;
  }
  if (!state.activeChapter) {
    els.emptyState.innerHTML = `
      <div class="start-card">
        <div class="start-icon">${icon('book')}</div>
        <span class="eyebrow">NEW CHAPTER</span>
        <h1>《${escapeHtml(book.title || '未命名书籍')}》正等着第一章</h1>
        <p>新建一章，或者从左侧目录选择一个章节继续写。</p>
        <div class="welcome-actions">
          <button class="primary-btn primary-btn-lg" type="button" data-empty-action="new-chapter">${icon('plus')}<span>新建章节</span></button>
          <button class="btn-secondary" type="button" data-empty-action="edit-book">${icon('edit')}<span>编辑书籍资料</span></button>
        </div>
      </div>`;
    return;
  }
  els.emptyState.innerHTML = '';
}

function updateWorkspaceVisibility() {
  const hasChapter = Boolean(state.ready && state.activeChapter);
  els.editorScroll.hidden = !hasChapter;
  els.emptyState.hidden = hasChapter;
  els.app.classList.toggle('is-focus', state.focusMode);
  els.focusExit.hidden = !state.focusMode;
  els.focusBtn.setAttribute('aria-pressed', String(state.focusMode));
  els.focusBtn.title = state.focusMode ? '退出专注模式（Esc）' : '进入专注模式';
  if (!hasChapter) renderEmptyState();
}

function renderAll() {
  renderSidebar();
  renderBreadcrumb();
  updateWorkspaceVisibility();
  renderStatusBar();
}

function autosizeEditor() {
  if (!state.activeChapter || els.editorScroll.hidden) return;
  els.editor.style.height = 'auto';
  const height = els.editor.scrollHeight;
  if (height > 0) els.editor.style.height = `${height}px`;
}

function updateExtensionCount() {
  const activeCount = pluginHost ? pluginHost.plugins.filter((plugin) => plugin.active).length : 0;
  els.extensionsCount.textContent = String(activeCount);
  els.extensionsCount.hidden = activeCount === 0;
}

/* ------------------------------------------------------------------ *
 * 专注模式与移动端书架
 * ------------------------------------------------------------------ */

function setFocusMode(enabled) {
  const next = Boolean(enabled);
  const changed = state.focusMode !== next;
  state.focusMode = next;
  updateWorkspaceVisibility();
  if (next) {
    closeMobileSidebar();
    if (state.drawerOpen) closeExtensions({ restoreFocus: false });
    closePopoverMenu();
    if (els.appDialog.open) els.appDialog.close();
    if (state.activeChapter) els.editor.focus({ preventScroll: true });
  } else if (changed && state.activeChapter) {
    els.editor.focus({ preventScroll: true });
  }
  emitState();
  app.events.emit('focus:changed', { focusMode: next });
}

function openMobileSidebar() {
  els.sidebar.classList.add('is-open');
  els.sidebarOverlay.classList.add('is-open');
  els.sidebarOverlay.setAttribute('aria-hidden', 'false');
  els.mobileMenuBtn.setAttribute('aria-expanded', 'true');
}

function closeMobileSidebar() {
  els.sidebar.classList.remove('is-open');
  els.sidebarOverlay.classList.remove('is-open');
  els.sidebarOverlay.setAttribute('aria-hidden', 'true');
  els.mobileMenuBtn.setAttribute('aria-expanded', 'false');
}

/* ------------------------------------------------------------------ *
 * 打开书籍 / 章节
 * ------------------------------------------------------------------ */

async function refreshBooksFromServer() {
  const { books } = await api.get('/api/library');
  state.books = Array.isArray(books) ? books : [];
  return state.books;
}

function clearSaveTimer() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
}

function applyNoActiveChapterState(bookId = null) {
  clearSaveTimer();
  state.savingCount = 0;
  state.conflict = null;
  state.lastSavedAt = null;
  state.saveStatus = 'saved';
  state.activeChapter = null;
  state.activeBookId = bookId || null;
  savedSnapshot = { title: '', content: '' };
  els.title.value = '';
  els.editor.value = '';
  els.editor.style.height = '';
  remembered.activeBookId = state.activeBookId;
  persistSession();
}

async function openChapter(bookId, chapterId, options = {}) {
  const { chapter } = await api.get(`/api/chapters/${encodeURIComponent(chapterId)}`);
  const { books } = await api.get('/api/library');
  state.books = Array.isArray(books) ? books : [];
  const book = getBook(bookId);
  if (!book) throw new Error('这本书可能已被删除。');
  if (!book.chapters.some((item) => item.id === chapterId)) throw new Error('这一章可能已被删除。');

  clearSaveTimer();
  state.savingCount = 0;
  state.conflict = null;
  state.activeBookId = bookId;
  state.activeChapter = {
    id: chapter.id,
    bookId: chapter.bookId || bookId,
    title: chapter.title || '',
    content: chapter.content || '',
    createdAt: chapter.createdAt || null,
    updatedAt: chapter.updatedAt || null,
    rev: chapter.rev
  };
  savedSnapshot = { title: state.activeChapter.title, content: state.activeChapter.content };
  state.saveStatus = 'saved';
  state.lastSavedAt = state.activeChapter.updatedAt || null;
  els.title.value = savedSnapshot.title;
  els.editor.value = savedSnapshot.content;
  rememberChapter(bookId, chapterId);
  renderAll();
  autosizeEditor();
  if (els.editorScroll) els.editorScroll.scrollTop = 0;
  closeMobileSidebar();
  closePopoverMenu();

  if (options.focus === 'title') {
    els.title.focus();
    els.title.select();
  } else if (options.focus === 'editor') {
    els.editor.focus({ preventScroll: true });
    try {
      const end = els.editor.value.length;
      els.editor.setSelectionRange(end, end);
    } catch { /* 忽略 */ }
  }
  emitState();
  app.events.emit('chapter:opened', { bookId, chapterId, chapter: { ...state.activeChapter } });
}

async function navigateToChapter(bookId, chapterId) {
  if (navInProgress) return;
  if (state.activeChapter && state.activeChapter.id === chapterId) {
    closeMobileSidebar();
    closePopoverMenu();
    return;
  }
  navInProgress = true;
  try {
    const saved = await saveCurrent();
    if (!saved) {
      app.notify(state.saveStatus === 'conflict'
        ? '还有版本冲突需要处理，处理后再切换章节。'
        : '当前章节还没有保存成功，请先重试保存，再切换章节。', { type: 'error' });
      return;
    }
    await openChapter(bookId, chapterId, { focus: 'editor' });
  } catch (error) {
    console.error('[翎] 打开章节失败：', error);
    app.notify(`打开章节失败：${error.message || '未知错误'}`, { type: 'error' });
  } finally {
    navInProgress = false;
  }
}

async function navigateToBook(bookId) {
  if (navInProgress) return;
  if (state.activeBookId === bookId) {
    closeMobileSidebar();
    return;
  }
  navInProgress = true;
  try {
    const saved = await saveCurrent();
    if (!saved) {
      app.notify(state.saveStatus === 'conflict'
        ? '还有版本冲突需要处理，处理后再切换书籍。'
        : '当前章节还没有保存成功，请先重试保存，再切换书籍。', { type: 'error' });
      return;
    }
    await refreshBooksFromServer();
    const book = getBook(bookId);
    if (!book) throw new Error('这本书可能已被删除。');
    const preferred = remembered.chapterByBook[bookId];
    const target = book.chapters.find((item) => item.id === preferred) || book.chapters[0] || null;
    if (target) {
      await openChapter(bookId, target.id, { focus: 'editor' });
    } else {
      applyNoActiveChapterState(bookId);
      renderAll();
      closeMobileSidebar();
      emitState();
      app.events.emit('book:opened', { bookId, chapterId: null });
    }
  } catch (error) {
    console.error('[翎] 切换书籍失败：', error);
    app.notify(`切换书籍失败：${error.message || '未知错误'}`, { type: 'error' });
  } finally {
    navInProgress = false;
  }
}

async function createChapterInBook(bookId) {
  if (navInProgress) return;
  if (!getBook(bookId)) return;
  navInProgress = true;
  try {
    const saved = await saveCurrent();
    if (!saved) {
      app.notify(state.saveStatus === 'conflict'
        ? '当前章节还有版本冲突未处理，处理后再新建章节。'
        : '当前章节还没有保存成功，请先解决保存问题，再新建章节。', { type: 'error' });
      return;
    }
    const { chapter } = await api.post(`/api/books/${encodeURIComponent(bookId)}/chapters`, {});
    await refreshBooksFromServer();
    await openChapter(bookId, chapter.id, { focus: 'title' });
    app.notify(`已新建章节「${els.title.value || '未命名章节'}」，给它起个标题吧。`);
  } catch (error) {
    console.error('[翎] 新建章节失败：', error);
    app.notify(`新建章节失败：${error.message || '未知错误'}`, { type: 'error' });
  } finally {
    navInProgress = false;
  }
}

async function moveChapter(bookId, chapterId, direction) {
  if (navInProgress) return;
  const book = getBook(bookId);
  if (!book) return;
  const index = book.chapters.findIndex((item) => item.id === chapterId);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= book.chapters.length) return;
  navInProgress = true;
  try {
    const chapterIds = book.chapters.map((item) => item.id);
    [chapterIds[index], chapterIds[target]] = [chapterIds[target], chapterIds[index]];
    const { book: updated } = await api.put(`/api/books/${encodeURIComponent(bookId)}/chapters/reorder`, {
      chapterIds,
      rev: book.rev
    });
    const bookIndex = state.books.findIndex((item) => item.id === bookId);
    if (bookIndex !== -1) state.books[bookIndex] = updated;
    renderSidebar();
    renderBreadcrumb();
    updateWorkspaceVisibility();
    renderStatusBar();
    emitState();
    app.events.emit('library:changed', { books: state.books });
    app.notify(`已${direction < 0 ? '上移' : '下移'}章节。`);
  } catch (error) {
    console.error('[翎] 调整章节顺序失败：', error);
    if (error && error.status === 409) {
      try {
        await refreshBooksFromServer();
        renderAll();
        emitState();
      } catch (refreshError) {
        console.error('[翎] 刷新书架失败：', refreshError);
      }
      app.notify('章节顺序已在别处更新，已重新载入书架，请再试一次。', { type: 'error' });
    } else {
      app.notify(`调整章节顺序失败：${error.message || '未知错误'}`, { type: 'error' });
    }
  } finally {
    navInProgress = false;
  }
}

/* ------------------------------------------------------------------ *
 * 自动保存与冲突处理
 * ------------------------------------------------------------------ */

function setSaveStatus(status) {
  state.saveStatus = status;
  updateSaveStatusUI();
}

function scheduleAutosave(delay = AUTOSAVE_DELAY) {
  clearSaveTimer();
  saveTimer = window.setTimeout(() => {
    saveTimer = null;
    if (!state.activeChapter || state.conflict) return;
    if (!isEditorDirty()) {
      if (state.savingCount === 0) {
        setSaveStatus('saved');
        emitState();
      }
      return;
    }
    void saveCurrent();
  }, delay);
}

function saveCurrent(options = {}) {
  clearSaveTimer();
  const run = saveChain.then(() => performSave(options));
  saveChain = run.then((value) => Boolean(value), () => false);
  return run;
}

async function performSave(options = {}) {
  if (!state.activeChapter) return true;
  const chapter = state.activeChapter;
  const overwrite = Boolean(options && options.overwrite);
  if (state.conflict && !overwrite) return false;
  if (!isEditorDirty()) {
    if (state.savingCount === 0 && !state.conflict) {
      setSaveStatus('saved');
      emitState();
    }
    return true;
  }

  let rev = chapter.rev;
  if (overwrite) {
    if (!state.conflict || !Number.isInteger(state.conflict.rev)) {
      app.notify('冲突信息已失效，请先载入最新版本再修改。', { type: 'error' });
      return false;
    }
    rev = state.conflict.rev;
  }

  const previousTitle = savedSnapshot.title;
  const previousContent = savedSnapshot.content;
  const previousWords = countWords(previousContent);
  const previousCharacters = countCharacters(previousContent);
  const sentTitle = els.title.value;
  const sentContent = els.editor.value;
  state.savingCount += 1;
  setSaveStatus('saving');
  emitState();

  try {
    const { chapter: updated } = await api.patch(`/api/chapters/${encodeURIComponent(chapter.id)}`, {
      rev,
      title: sentTitle,
      content: sentContent
    });
    if (!updated || typeof updated.rev !== 'number') throw new Error('服务器返回了无法识别的章节数据');

    // 标题在服务端会被规范化（去首尾空白等）。在用户没有继续编辑的前提下同步输入框，
    // 否则界面会一直判定“未保存”，陷入无限自动保存。
    if (els.title.value === sentTitle && updated.title !== sentTitle) els.title.value = updated.title;
    if (els.editor.value === sentContent && updated.content !== sentContent) {
      const start = els.editor.selectionStart;
      const end = els.editor.selectionEnd;
      els.editor.value = updated.content;
      try { els.editor.setSelectionRange(Math.min(start, updated.content.length), Math.min(end, updated.content.length)); } catch { /* 忽略 */ }
    }

    const nextWords = countWords(updated.content);
    const deltaWords = nextWords - previousWords;
    const deltaCharacters = countCharacters(updated.content) - previousCharacters;
    state.activeChapter = {
      ...state.activeChapter,
      title: updated.title,
      content: updated.content,
      rev: updated.rev,
      createdAt: updated.createdAt || state.activeChapter.createdAt,
      updatedAt: updated.updatedAt || new Date().toISOString()
    };
    savedSnapshot = { title: updated.title, content: updated.content };
    state.lastSavedAt = updated.updatedAt || new Date().toISOString();
    state.conflict = null;

    if (!overwrite) {
      const book = getBook(chapter.bookId);
      if (book) {
        book.wordCount = Math.max(0, (Number(book.wordCount) || 0) + deltaWords);
        book.updatedAt = updated.updatedAt || book.updatedAt;
        const meta = book.chapters.find((item) => item.id === chapter.id);
        if (meta) {
          meta.title = updated.title;
          meta.wordCount = nextWords;
          meta.updatedAt = updated.updatedAt || meta.updatedAt;
          meta.rev = updated.rev;
        }
      }
    } else {
      try { await refreshBooksFromServer(); } catch (error) { console.warn('[翎] 覆盖后刷新字数失败：', error); }
    }

    state.savingCount = Math.max(0, state.savingCount - 1);
    if (state.savingCount > 0) {
      setSaveStatus('saving');
    } else if (state.conflict) {
      setSaveStatus('conflict');
    } else if (isEditorDirty()) {
      setSaveStatus('dirty');
      scheduleAutosave();
    } else {
      setSaveStatus('saved');
    }
    autosizeEditor();
    renderBreadcrumb();
    renderStatusBar();
    updateWorkspaceVisibility();
    renderSidebar();
    emitState();
    const book = getBook(chapter.bookId);
    app.events.emit('chapter:saved', {
      chapter: { ...state.activeChapter },
      book: book ? structuredCloneSafe(book) : null,
      delta: { words: deltaWords, characters: deltaCharacters },
      previous: { title: previousTitle, wordCount: previousWords }
    });
    return true;
  } catch (error) {
    state.savingCount = Math.max(0, state.savingCount - 1);
    if (error && error.status === 409) {
      const current = error.details && error.details.current ? error.details.current : null;
      if (current) {
        state.conflict = current;
        state.saveStatus = 'conflict';
        app.notify('发现版本冲突：这一章在另一个窗口里被修改了，自动保存已暂停。请选择「载入最新版本」或「用我的版本覆盖」。', { type: 'error', duration: 6500 });
      } else {
        state.conflict = null;
        state.saveStatus = 'error';
        app.notify('发现版本冲突，但服务器没有返回最新版本，请稍后点击保存重试。', { type: 'error', duration: 5500 });
      }
    } else {
      state.saveStatus = 'error';
      app.notify(`保存失败：${(error && error.message) || '未知错误'}。点击底部状态栏的「保存失败」可重试。`, { type: 'error', duration: 5500 });
    }
    updateSaveStatusUI();
    emitState();
    return false;
  }
}

function structuredCloneSafe(value) {
  try { return structuredClone(value); } catch { return value; }
}

function handleEditorChanged() {
  autosizeEditor();
  if (state.activeChapter) {
    if (state.conflict) {
      state.saveStatus = 'conflict';
    } else if (state.savingCount > 0) {
      state.saveStatus = 'saving';
    } else if (isEditorDirty()) {
      state.saveStatus = 'dirty';
      scheduleAutosave();
    } else {
      clearSaveTimer();
      state.saveStatus = 'saved';
    }
  }
  renderStatusBar();
  renderBreadcrumb();
  emitState();
}

async function manualSave() {
  if (!state.activeChapter) {
    app.notify('还没有打开的章节。');
    return;
  }
  if (state.conflict) {
    app.notify('这一章有版本冲突，请先在页面上方选择「载入最新版本」或「用我的版本覆盖」。', { type: 'error' });
    return;
  }
  const hadUnsaved = isEditorDirty() || state.saveStatus === 'error' || state.savingCount > 0;
  const ok = await saveCurrent();
  if (ok) app.notify(hadUnsaved ? '已保存当前章节。' : '当前章节已是最新状态。');
}

async function resolveConflictReload() {
  if (!state.activeChapter || navInProgress) return;
  const chapterId = state.activeChapter.id;
  setConflictButtonsBusy(true);
  try {
    await saveChain.catch(() => false);
    const { chapter } = await api.get(`/api/chapters/${encodeURIComponent(chapterId)}`);
    const { books } = await api.get('/api/library');
    if (!state.activeChapter || state.activeChapter.id !== chapterId) return;
    state.books = Array.isArray(books) ? books : state.books;
    clearSaveTimer();
    state.savingCount = 0;
    state.conflict = null;
    state.activeChapter = {
      ...state.activeChapter,
      title: chapter.title || '',
      content: chapter.content || '',
      createdAt: chapter.createdAt || state.activeChapter.createdAt,
      updatedAt: chapter.updatedAt || null,
      rev: chapter.rev
    };
    savedSnapshot = { title: state.activeChapter.title, content: state.activeChapter.content };
    els.title.value = savedSnapshot.title;
    els.editor.value = savedSnapshot.content;
    state.lastSavedAt = state.activeChapter.updatedAt || new Date().toISOString();
    state.saveStatus = 'saved';
    renderAll();
    autosizeEditor();
    emitState();
    app.events.emit('chapter:reloaded', { bookId: state.activeBookId, chapterId, chapter: { ...state.activeChapter } });
    app.notify('已载入这一章的最新版本。');
  } catch (error) {
    console.error('[翎] 载入最新版本失败：', error);
    app.notify(`载入最新版本失败：${error.message || '未知错误'}`, { type: 'error' });
  } finally {
    setConflictButtonsBusy(false);
    updateSaveStatusUI();
  }
}

async function resolveConflictOverwrite() {
  if (!state.activeChapter || navInProgress) return;
  setConflictButtonsBusy(true);
  try {
    const ok = await saveCurrent({ overwrite: true });
    if (ok) {
      updateSaveStatusUI();
      app.notify('已用你的版本覆盖并保存。');
    }
  } catch (error) {
    console.error('[翎] 覆盖保存失败：', error);
    app.notify(`覆盖保存失败：${error.message || '未知错误'}`, { type: 'error' });
  } finally {
    setConflictButtonsBusy(false);
    updateSaveStatusUI();
  }
}

function setConflictButtonsBusy(busy) {
  if (!els.conflictBar) return;
  for (const button of els.conflictBar.querySelectorAll('button')) button.disabled = busy;
}

/* ------------------------------------------------------------------ *
 * 对话框：新建 / 编辑 / 删除
 * ------------------------------------------------------------------ */

let dialogConfig = null;
let dialogSubmitting = false;

function isElementVisible(element) {
  return Boolean(element && element.isConnected && element.getClientRects().length > 0);
}

function restoreDialogFocus(cfg) {
  const target = cfg && cfg.returnFocus;
  if (!target) return;
  window.setTimeout(() => {
    if (els.appDialog.open) return;
    if (isElementVisible(target)) {
      try { target.focus({ preventScroll: true }); } catch { /* 忽略 */ }
    }
  }, 0);
}

function closeDialog(reason = 'cancel') {
  const cfg = dialogConfig;
  dialogConfig = null;
  dialogSubmitting = false;
  if (els.appDialog.open) {
    try { els.appDialog.close(reason); } catch { els.appDialog.removeAttribute('open'); }
  }
  if (cfg && typeof cfg.onClose === 'function') {
    try { cfg.onClose(reason); } catch (error) { console.error('[翎] 对话框关闭回调出错：', error); }
  }
  restoreDialogFocus(cfg);
}

function openDialog(config) {
  if (els.appDialog.open) closeDialog('replaced');
  const cfg = {
    submitLabel: '确定',
    submittingLabel: '处理中…',
    cancelLabel: '取消',
    danger: false,
    showCancel: true,
    returnFocus: document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null,
    ...config
  };
  dialogConfig = cfg;
  dialogSubmitting = false;
  els.appDialog.innerHTML = `
    <form class="modal-form" novalidate>
      <div class="modal-head">
        <div>
          <h2 id="app-dialog-title">${escapeHtml(cfg.title || '')}</h2>
          ${cfg.subtitle ? `<p class="modal-subtitle">${escapeHtml(cfg.subtitle)}</p>` : ''}
        </div>
        ${cfg.showCancel ? `<button type="button" class="modal-close" data-dialog-close aria-label="关闭对话框">${icon('x')}</button>` : ''}
      </div>
      <div class="modal-body">
        ${cfg.bodyHtml || ''}
        <p class="form-error" data-dialog-error role="alert" hidden></p>
      </div>
      <div class="modal-foot">
        ${cfg.showCancel ? `<button type="button" class="btn-secondary" data-dialog-close>${escapeHtml(cfg.cancelLabel)}</button>` : ''}
        <button type="submit" class="${cfg.danger ? 'btn-danger' : 'primary-btn'}" data-dialog-submit>${escapeHtml(cfg.submitLabel)}</button>
      </div>
    </form>`;
  els.appDialog.setAttribute('aria-labelledby', 'app-dialog-title');
  els.appDialog.showModal();
  const form = els.appDialog.querySelector('form');
  if (typeof cfg.onOpen === 'function') {
    try { cfg.onOpen(form, els.appDialog); } catch (error) { console.error('[翎] 对话框初始化出错：', error); }
  }
  const firstField = form ? form.querySelector('.modal-body input:not([type="hidden"]):not([disabled]), .modal-body textarea:not([disabled]), .modal-body select:not([disabled])') : null;
  if (firstField) {
    firstField.focus({ preventScroll: true });
    if (typeof firstField.select === 'function' && firstField.tagName === 'INPUT') firstField.select();
  } else if (form) {
    const fallback = form.querySelector('.modal-foot .btn-secondary, .modal-foot [data-dialog-submit], [data-dialog-close]');
    if (fallback) fallback.focus({ preventScroll: true });
  }
  return cfg;
}

async function handleDialogSubmit(event) {
  event.preventDefault();
  if (!dialogConfig || dialogSubmitting) return;
  const cfg = dialogConfig;
  const form = els.appDialog.querySelector('form');
  if (!form) return;
  const values = {};
  for (const field of form.querySelectorAll('.modal-body input, .modal-body textarea, .modal-body select')) {
    if (!field.name) continue;
    values[field.name] = field.type === 'checkbox' ? field.checked : field.value;
  }
  const errorEl = form.querySelector('[data-dialog-error]');
  const submitBtn = form.querySelector('[data-dialog-submit]');
  const originalLabel = submitBtn ? submitBtn.textContent : '';
  dialogSubmitting = true;
  if (errorEl) {
    errorEl.hidden = true;
    errorEl.textContent = '';
  }
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent = cfg.submittingLabel || '处理中…';
  }
  try {
    const result = await cfg.onSubmit(values, { form });
    if (result !== false && dialogConfig === cfg) closeDialog('done');
  } catch (error) {
    console.error('[翎] 对话框提交失败：', error);
    if (errorEl && els.appDialog.open && dialogConfig === cfg) {
      errorEl.textContent = (error && error.message) || '操作失败，请稍后重试。';
      errorEl.hidden = false;
    }
    if (submitBtn && els.appDialog.open && dialogConfig === cfg) {
      submitBtn.disabled = false;
      submitBtn.textContent = originalLabel;
    }
  } finally {
    if (dialogConfig === cfg) dialogSubmitting = false;
  }
}

function bookFieldsHtml(book = {}) {
  return `
    <div class="form-field">
      <label for="book-title-input">书名</label>
      <input id="book-title-input" name="title" type="text" maxlength="100" placeholder="例如：雾港来信" autocomplete="off" required value="${escapeHtml(book.title || '')}">
    </div>
    <div class="form-field">
      <label for="book-author-input">作者 <span class="optional">选填</span></label>
      <input id="book-author-input" name="author" type="text" maxlength="80" placeholder="笔名或真名" autocomplete="off" value="${escapeHtml(book.author || '')}">
    </div>
    <div class="form-field">
      <label for="book-desc-input">简介 <span class="optional">选填</span></label>
      <textarea id="book-desc-input" name="description" rows="3" maxlength="1000" placeholder="一句话写写这本书讲什么…">${escapeHtml(book.description || '')}</textarea>
    </div>`;
}

function openNewBookDialog() {
  closePopoverMenu();
  openDialog({
    title: '新建一本书',
    subtitle: '先给故事一个名字，之后随时可以修改。',
    bodyHtml: bookFieldsHtml(),
    submitLabel: '建立书籍',
    submittingLabel: '正在建立…',
    onSubmit: async (values) => {
      const title = String(values.title || '').trim();
      if (!title) throw new Error('请先给这本书起个名字。');
      const { book } = await api.post('/api/books', {
        title,
        author: String(values.author || '').trim(),
        description: String(values.description || '').trim()
      });
      let firstChapter = null;
      let chapterError = null;
      try {
        const created = await api.post(`/api/books/${encodeURIComponent(book.id)}/chapters`, {});
        firstChapter = created.chapter;
      } catch (error) {
        chapterError = error;
        console.warn('[翎] 自动创建第一章失败：', error);
      }
      await refreshBooksFromServer();
      const freshBook = getBook(book.id);
      if (firstChapter && freshBook) {
        try {
          await openChapter(book.id, firstChapter.id, { focus: 'title' });
        } catch (openError) {
          console.error('[翎] 打开新书第一章失败：', openError);
          applyNoActiveChapterState(book.id);
          renderAll();
          closeMobileSidebar();
          emitState();
          app.notify('书和第一章已经建立，但打开章节时出了点问题，请从左侧目录点击进入。', { type: 'error' });
        }
      } else if (freshBook) {
        applyNoActiveChapterState(book.id);
        renderAll();
        closeMobileSidebar();
        emitState();
        app.events.emit('book:opened', { bookId: book.id, chapterId: null });
      }
      emitState();
      app.events.emit('library:changed', { books: state.books });
      if (chapterError) {
        app.notify(`书已建立，但第一章没能自动创建：${chapterError.message || '未知错误'}。点击目录里的「新建章节」试一次。`, { type: 'error', duration: 6000 });
      } else if (firstChapter) {
        app.notify(`《${freshBook ? freshBook.title : title}》已经建立，第一章等你起名。`);
      }
      return true;
    },
    onClose: (reason) => {
      if (reason === 'done' && state.activeChapter) {
        window.setTimeout(() => {
          if (state.activeChapter && !els.appDialog.open && !els.paletteDialog.open && !state.focusMode) {
            try { els.title.focus({ preventScroll: true }); els.title.select(); } catch { /* 忽略 */ }
          }
        }, 10);
      }
    }
  });
}

async function updateBookWithFreshRev(bookId, changes) {
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { books } = await api.get('/api/library');
    state.books = Array.isArray(books) ? books : [];
    const current = getBook(bookId);
    if (!current) throw new Error('这本书可能已被删除，请刷新后再试。');
    try {
      const { book } = await api.patch(`/api/books/${encodeURIComponent(bookId)}`, {
        rev: current.rev,
        title: changes.title,
        author: changes.author,
        description: changes.description
      });
      const index = state.books.findIndex((item) => item.id === bookId);
      if (index !== -1) state.books[index] = book;
      return book;
    } catch (error) {
      lastError = error;
      if (error && error.status === 409 && attempt === 0) continue;
      throw error;
    }
  }
  throw lastError || new Error('更新书籍资料失败，请稍后重试。');
}

function openEditBookDialog(bookId) {
  const book = getBook(bookId);
  if (!book) {
    app.notify('这本书可能已被删除。', { type: 'error' });
    return;
  }
  openDialog({
    title: '编辑书籍资料',
    subtitle: '书名、作者与简介可以随时修改。',
    bodyHtml: bookFieldsHtml(book),
    submitLabel: '保存资料',
    submittingLabel: '正在保存…',
    onSubmit: async (values) => {
      const title = String(values.title || '').trim();
      if (!title) throw new Error('书名不能为空。');
      await updateBookWithFreshRev(bookId, {
        title,
        author: String(values.author || '').trim(),
        description: String(values.description || '').trim()
      });
      renderSidebar();
      renderBreadcrumb();
      updateWorkspaceVisibility();
      renderStatusBar();
      emitState();
      app.events.emit('library:changed', { books: state.books });
      app.notify('书籍资料已更新。');
      return true;
    }
  });
}

async function quiesceActiveEditor() {
  clearSaveTimer();
  await saveChain.catch(() => false);
  clearSaveTimer();
  state.savingCount = 0;
  state.conflict = null;
}

async function openFallbackView(preferredBookId = null, focus = 'editor') {
  const book = getBook(preferredBookId) || state.books[0] || null;
  if (!book) {
    applyNoActiveChapterState(null);
    remembered.activeBookId = null;
    persistSession();
    renderAll();
    closeMobileSidebar();
    emitState();
    app.events.emit('book:opened', { bookId: null, chapterId: null });
    return;
  }
  const preferredChapter = remembered.chapterByBook[book.id];
  const chapter = book.chapters.find((item) => item.id === preferredChapter) || book.chapters[0] || null;
  if (chapter) {
    await openChapter(book.id, chapter.id, { focus });
    return;
  }
  applyNoActiveChapterState(book.id);
  renderAll();
  closeMobileSidebar();
  emitState();
  app.events.emit('book:opened', { bookId: book.id, chapterId: null });
}

async function reconcileAfterChapterDelete(bookId, previousIndex) {
  const book = getBook(bookId);
  if (book) {
    const lastIndex = book.chapters.length - 1;
    const next = lastIndex >= 0 ? book.chapters[Math.min(Math.max(previousIndex, 0), lastIndex)] : null;
    if (next) remembered.chapterByBook[bookId] = next.id;
    else delete remembered.chapterByBook[bookId];
    persistSession();
  }
  await openFallbackView(bookId, 'editor');
}

function openDeleteChapterDialog(bookId, chapterId) {
  const book = getBook(bookId);
  const chapter = book && book.chapters.find((item) => item.id === chapterId);
  if (!book || !chapter) {
    app.notify('这一章可能已经被删除。', { type: 'error' });
    return;
  }
  const title = chapter.title || '未命名章节';
  const isActive = Boolean(state.activeChapter && state.activeChapter.id === chapterId);
  openDialog({
    title: '删除章节',
    bodyHtml: `
      <p class="confirm-message">确定删除章节 <strong>「${escapeHtml(title)}」</strong> 吗？</p>
      <p class="confirm-note">这一章的正文会从本机书稿中永久删除，无法撤销。${isActive ? '你正在编辑这一章，其中尚未保存的改动也会一并放弃。' : ''}</p>`,
    submitLabel: '删除章节',
    submittingLabel: '正在删除…',
    danger: true,
    onSubmit: async () => {
      const { books } = await api.get('/api/library');
      state.books = Array.isArray(books) ? books : [];
      const currentBook = getBook(bookId);
      const index = currentBook ? currentBook.chapters.findIndex((item) => item.id === chapterId) : -1;
      const wasActive = Boolean(state.activeChapter && state.activeChapter.id === chapterId);
      if (index !== -1) {
        if (wasActive) await quiesceActiveEditor();
        try {
          await api.delete(`/api/chapters/${encodeURIComponent(chapterId)}`);
        } catch (error) {
          if (!(error && error.status === 404)) {
            if (error && error.status === 409) {
              try { await refreshBooksFromServer(); renderAll(); emitState(); } catch { /* 忽略 */ }
            }
            throw error;
          }
        }
      }
      if (wasActive || remembered.chapterByBook[bookId] === chapterId) delete remembered.chapterByBook[bookId];
      try {
        await refreshBooksFromServer();
        if (wasActive) {
          await reconcileAfterChapterDelete(bookId, index === -1 ? 0 : index);
        } else {
          renderAll();
          closeMobileSidebar();
          emitState();
        }
      } catch (reconcileError) {
        console.error('[翎] 章节删除后刷新界面失败：', reconcileError);
        app.notify('章节已经删除，但界面刷新时出了点问题，请刷新页面确认书架。', { type: 'error' });
      }
      persistSession();
      app.events.emit('library:changed', { books: state.books });
      app.events.emit('chapter:deleted', { bookId, chapterId, title });
      app.notify(`已删除章节「${title}」。`);
      return true;
    },
    onClose: (reason) => {
      if (reason === 'done' && state.activeChapter && !state.focusMode) {
        window.setTimeout(() => {
          if (state.activeChapter && !els.appDialog.open && !els.paletteDialog.open) {
            try { els.editor.focus({ preventScroll: true }); } catch { /* 忽略 */ }
          }
        }, 10);
      }
    }
  });
}

function openDeleteBookDialog(bookId) {
  const book = getBook(bookId);
  if (!book) {
    app.notify('这本书可能已经被删除。', { type: 'error' });
    return;
  }
  const title = book.title || '未命名书籍';
  const chapterCount = Array.isArray(book.chapters) ? book.chapters.length : 0;
  openDialog({
    title: '删除书籍',
    bodyHtml: `
      <p class="confirm-message">确定删除《<strong>${escapeHtml(title)}</strong>》吗？</p>
      <p class="confirm-note">书里的 ${chapterCount} 个章节和全部正文会从本机永久删除，无法撤销。${state.activeBookId === bookId ? '这是你正在写的书，尚未保存的改动也会一并放弃。' : ''}</p>`,
    submitLabel: '删除整本书',
    submittingLabel: '正在删除…',
    danger: true,
    onSubmit: async () => {
      const { books } = await api.get('/api/library');
      state.books = Array.isArray(books) ? books : [];
      const target = getBook(bookId);
      const wasActive = state.activeBookId === bookId || Boolean(state.activeChapter && state.activeChapter.bookId === bookId);
      const previousIndex = state.books.findIndex((item) => item.id === bookId);
      if (target) {
        if (wasActive) await quiesceActiveEditor();
        await api.delete(`/api/books/${encodeURIComponent(bookId)}`);
      }
      delete remembered.chapterByBook[bookId];
      try {
        await refreshBooksFromServer();
        if (wasActive) {
          const remaining = state.books.filter((item) => item.id !== bookId);
          const nextBook = remaining.length
            ? remaining[Math.min(Math.max(previousIndex, 0), remaining.length - 1)]
            : null;
          await openFallbackView(nextBook ? nextBook.id : null, 'editor');
        } else {
          renderAll();
          closeMobileSidebar();
          emitState();
        }
      } catch (reconcileError) {
        console.error('[翎] 删除书籍后刷新界面失败：', reconcileError);
        app.notify('书已经删除，但界面刷新时出了点问题，请刷新页面确认书架。', { type: 'error' });
      }
      persistSession();
      app.events.emit('library:changed', { books: state.books });
      app.events.emit('book:deleted', { bookId, title, chapterCount });
      app.notify(target ? `已删除《${title}》。` : `《${title}》已经不在书架上了，已刷新书架。`);
      return true;
    },
    onClose: (reason) => {
      if (reason === 'done' && state.activeChapter && !state.focusMode) {
        window.setTimeout(() => {
          if (state.activeChapter && !els.appDialog.open && !els.paletteDialog.open) {
            try { els.editor.focus({ preventScroll: true }); } catch { /* 忽略 */ }
          }
        }, 10);
      }
    }
  });
}

/* ------------------------------------------------------------------ *
 * 扩展中心抽屉
 * ------------------------------------------------------------------ */

let drawerReturnFocus = null;
let pluginReloadInFlight = false;
let pluginMutationInFlight = false;

function runDrawerCleanups() {
  for (const cleanup of drawerCleanups.splice(0).reverse()) {
    try { cleanup(); } catch (error) { console.error('[翎] 工具面板清理失败：', error); }
  }
}

function panelIconName(panel) {
  const raw = String(panel.icon || '');
  if (ICON_NAMES.has(raw)) return raw;
  if (raw === 'target') return 'target';
  if (raw === 'download') return 'download';
  return 'spark';
}

function pluginStatusBadge(plugin) {
  if (plugin.error) return '<span class="plugin-badge is-error">加载失败</span>';
  if (plugin.active) return '<span class="plugin-badge is-running">运行中</span>';
  if (plugin.enabled) return '<span class="plugin-badge">未运行</span>';
  return '<span class="plugin-badge">已停用</span>';
}

function pluginCapabilitiesHtml(plugin) {
  const caps = plugin.capabilities || {};
  const parts = [];
  if (caps.server) parts.push('服务端');
  if (caps.client) parts.push('界面');
  const routeCount = Array.isArray(caps.routes) ? caps.routes.length : 0;
  const eventCount = Array.isArray(caps.events) ? caps.events.length : 0;
  if (routeCount > 0) parts.push(`接口 ${routeCount}`);
  if (eventCount > 0) parts.push(`事件 ${eventCount}`);
  if (!parts.length) parts.push('基础插件');
  return `<div class="plugin-caps">${parts.map((part) => `<span class="plugin-cap">${escapeHtml(part)}</span>`).join('')}</div>`;
}

function renderPluginsManagerHtml() {
  const plugins = pluginHost ? pluginHost.plugins : [];
  const enabledCount = plugins.filter((plugin) => plugin.enabled).length;
  const header = `
    <div class="manager-bar">
      <span>共 ${plugins.length} 个插件 · 已启用 ${enabledCount} 个</span>
      <button class="btn-secondary" type="button" data-drawer-action="reload-plugins"${pluginReloadInFlight ? ' disabled' : ''}>${icon('refresh')}<span>${pluginReloadInFlight ? '正在重新加载…' : '重新加载插件'}</span></button>
    </div>`;
  if (!plugins.length) {
    return `${header}
      <div class="drawer-empty">${icon('puzzle')}<strong>还没有发现插件</strong><span>把插件放进项目的 plugins 文件夹，再点上面的「重新加载插件」。</span></div>
      ${pluginHelpHtml()}`;
  }
  const cards = plugins.map((plugin) => {
    const errors = [];
    if (plugin.error) errors.push(plugin.error);
    const clientError = pluginHost ? pluginHost.getClientError(plugin.id) : null;
    if (clientError) errors.push(`界面加载失败：${clientError}`);
    const locked = pluginReloadInFlight || pluginMutationInFlight;
    return `
      <div class="plugin-manage-card" data-plugin-card="${escapeHtml(plugin.id)}">
        <div class="plugin-manage-main">
          <div class="plugin-manage-title">
            <h3>${escapeHtml(plugin.name || plugin.id)}</h3>
            <span class="plugin-version">v${escapeHtml(plugin.version || '0.0.0')}</span>
            ${pluginStatusBadge(plugin)}
          </div>
          ${plugin.description ? `<p class="plugin-desc">${escapeHtml(plugin.description)}</p>` : ''}
          ${pluginCapabilitiesHtml(plugin)}
          ${errors.length ? `<p class="plugin-error">${escapeHtml(errors.join('；'))}</p>` : ''}
          <p class="plugin-author">${escapeHtml(plugin.author ? `作者：${plugin.author}` : '作者未注明')}</p>
        </div>
        <label class="switch" title="${plugin.enabled ? '停用这个插件' : '启用这个插件'}">
          <input type="checkbox" data-plugin-toggle="${escapeHtml(plugin.id)}"${plugin.enabled ? ' checked' : ''}${locked ? ' disabled' : ''} aria-label="${plugin.enabled ? '停用' : '启用'}插件：${escapeHtml(plugin.name || plugin.id)}">
          <span class="switch-track"></span>
        </label>
      </div>`;
  }).join('');
  return `${header}${cards}${pluginHelpHtml()}`;
}

function pluginHelpHtml() {
  return `
    <div class="plugin-help">
      <strong>自己写一个插件？</strong>
      <p>在项目的 <code>plugins/</code> 里新建一个文件夹，用 <code>plugin.json</code> 声明入口即可。插件可以添加顶栏按钮、状态栏小组件、工具面板和命令面板命令，也可以提供服务端接口、监听写作事件。详细步骤见 <code>docs/PLUGIN_GUIDE.md</code>。</p>
    </div>`;
}

function renderToolsHtml() {
  const panels = pluginHost ? pluginHost.getPanels() : [];
  const intro = '<p class="drawer-intro">这里是由已启用插件提供的写作小工具：每日码字进度、整本书导出……以后想加什么，都可以做成插件。</p>';
  if (!panels.length) {
    return `${intro}
      <div class="drawer-empty">${icon('puzzle')}<strong>暂时没有可用的工具</strong><span>到「插件管理」看看插件是否已启用，或点右上角重新加载。</span></div>`;
  }
  const cards = panels.map((panel) => {
    const plugin = pluginHost.plugins.find((item) => item.id === panel.pluginId);
    const description = panel.description || (plugin ? `由「${plugin.name}」提供` : '');
    return `
      <article class="plugin-card${drawerPanelKey === panel.key ? ' is-highlight' : ''}" data-panel-key="${escapeHtml(panel.key)}">
        <div class="plugin-card-head">
          <span class="plugin-icon">${icon(panelIconName(panel))}</span>
          <div>
            <h3>${escapeHtml(panel.title)}</h3>
            ${description ? `<p>${escapeHtml(description)}</p>` : ''}
          </div>
        </div>
        <div class="plugin-card-body" data-panel-body></div>
      </article>`;
  }).join('');
  return `${intro}${cards}`;
}

function renderDrawer() {
  runDrawerCleanups();
  for (const tab of els.drawerTabs) {
    const active = tab.dataset.drawerTab === state.drawerTab;
    tab.classList.toggle('is-active', active);
    tab.setAttribute('aria-selected', String(active));
  }
  if (!state.drawerOpen) {
    els.drawerBody.replaceChildren();
    return;
  }
  if (state.drawerTab === 'plugins') {
    els.drawerBody.innerHTML = renderPluginsManagerHtml();
    return;
  }
  els.drawerBody.innerHTML = renderToolsHtml();
  const panels = pluginHost ? pluginHost.getPanels() : [];
  const cards = Array.from(els.drawerBody.querySelectorAll('.plugin-card'));
  for (const card of cards) {
    const panel = panels.find((item) => item.key === card.dataset.panelKey);
    const body = card.querySelector('[data-panel-body]');
    if (!panel || !body) continue;
    try {
      const cleanup = panel.mount(body, { app, plugin: panel.pluginId });
      if (typeof cleanup === 'function') drawerCleanups.push(cleanup);
      else if (cleanup && typeof cleanup.dispose === 'function') drawerCleanups.push(() => cleanup.dispose());
    } catch (error) {
      console.error(`[翎] 工具面板 ${panel.key} 加载失败：`, error);
      body.innerHTML = `<p class="plugin-error">工具界面加载失败：${escapeHtml(error.message || '未知错误')}</p>`;
    }
  }
  if (drawerPanelKey) {
    const highlighted = cards.find((card) => card.dataset.panelKey === drawerPanelKey);
    if (highlighted) {
      if (typeof highlighted.scrollIntoView === 'function') highlighted.scrollIntoView({ block: 'nearest' });
    }
  }
}

function openExtensions(tab = 'tools', panelKey = null) {
  if (!state.drawerOpen) {
    const current = document.activeElement;
    drawerReturnFocus = current instanceof HTMLElement && current !== document.body
      && !els.paletteDialog.contains(current) && !els.appDialog.contains(current)
      ? current
      : els.extensionsBtn;
  }
  closePopoverMenu();
  closeMobileSidebar();
  state.drawerOpen = true;
  state.drawerTab = tab === 'plugins' ? 'plugins' : 'tools';
  drawerPanelKey = state.drawerTab === 'tools' && typeof panelKey === 'string' ? panelKey : null;
  els.drawerOverlay.hidden = false;
  els.drawer.classList.add('is-open');
  els.drawer.setAttribute('aria-hidden', 'false');
  renderDrawer();
  emitState();
  window.setTimeout(() => {
    if (state.drawerOpen && !els.drawer.contains(document.activeElement)) {
      try { els.drawerClose.focus({ preventScroll: true }); } catch { /* 忽略 */ }
    }
  }, 0);
}

function closeExtensions(options = {}) {
  const restoreFocus = !(options && options.restoreFocus === false);
  const wasOpen = state.drawerOpen;
  drawerPanelKey = null;
  runDrawerCleanups();
  state.drawerOpen = false;
  els.drawer.classList.remove('is-open');
  els.drawer.setAttribute('aria-hidden', 'true');
  els.drawerOverlay.hidden = true;
  els.drawerBody.replaceChildren();
  if (wasOpen) emitState();
  if (!restoreFocus || !wasOpen) return;
  window.setTimeout(() => {
    if (state.drawerOpen || els.appDialog.open || els.paletteDialog.open) return;
    if (isElementVisible(drawerReturnFocus) && !els.drawer.contains(drawerReturnFocus)) {
      try { drawerReturnFocus.focus({ preventScroll: true }); return; } catch { /* 忽略 */ }
    }
    if (state.activeChapter) {
      try { els.editor.focus({ preventScroll: true }); return; } catch { /* 忽略 */ }
    }
    if (isElementVisible(els.extensionsBtn)) {
      try { els.extensionsBtn.focus({ preventScroll: true }); } catch { /* 忽略 */ }
    }
  }, 0);
}

async function refreshPluginFrontend() {
  if (!pluginHost) pluginHost = new ClientPluginHost(app);
  runDrawerCleanups();
  try {
    await pluginHost.load();
  } catch (error) {
    pluginHost.plugins = [];
    pluginHost.mountSlots(els.pluginHeaderActions, els.pluginStatusItems);
    updateExtensionCount();
    if (state.drawerOpen) renderDrawer();
    emitState();
    throw error;
  }
  pluginHost.mountSlots(els.pluginHeaderActions, els.pluginStatusItems);
  updateExtensionCount();
  if (state.drawerOpen) renderDrawer();
  emitState();
}

async function reloadPluginsFromServer() {
  await api.post('/api/plugins/reload', {});
  await refreshPluginFrontend();
}

async function handleReloadPluginsClick() {
  if (pluginReloadInFlight) return;
  pluginReloadInFlight = true;
  if (state.drawerOpen) renderDrawer();
  try {
    await reloadPluginsFromServer();
    app.notify('已重新加载插件。');
  } catch (error) {
    console.error('[翎] 重新加载插件失败：', error);
    app.notify(`重新加载插件失败：${error.message || '未知错误'}`, { type: 'error' });
  } finally {
    pluginReloadInFlight = false;
    if (state.drawerOpen) renderDrawer();
    emitState();
  }
}

async function setPluginEnabled(pluginId, enabled) {
  if (pluginMutationInFlight) return;
  pluginMutationInFlight = true;
  const plugin = pluginHost ? pluginHost.plugins.find((item) => item.id === pluginId) : null;
  if (state.drawerOpen) renderDrawer();
  try {
    await api.put(`/api/plugins/${encodeURIComponent(pluginId)}/enabled`, { enabled: Boolean(enabled) });
    await refreshPluginFrontend();
    app.notify(`已${enabled ? '启用' : '停用'}插件「${plugin ? plugin.name : pluginId}」。`);
  } catch (error) {
    console.error('[翎] 切换插件状态失败：', error);
    app.notify(`切换插件失败：${error.message || '未知错误'}`, { type: 'error' });
  } finally {
    pluginMutationInFlight = false;
    if (state.drawerOpen) renderDrawer();
    emitState();
  }
}

/* ------------------------------------------------------------------ *
 * 命令面板
 * ------------------------------------------------------------------ */

function normalizePaletteText(value) {
  return String(value ?? '').normalize('NFKC').toLowerCase();
}

function buildCommands() {
  const book = getActiveBook();
  const core = [
    {
      id: 'core:new-book',
      title: '新建书籍',
      hint: '在书架上添加一本新书',
      icon: 'plus',
      keywords: ['新书', '创建', '写作', 'book', 'new'],
      run: () => { openNewBookDialog(); }
    },
    {
      id: 'core:new-chapter',
      title: book ? `新建章节 · 《${book.title || '未命名书籍'}》` : '新建章节',
      hint: book ? '在当前书籍里追加一章' : '还没有书，先建一本书',
      icon: 'plus',
      keywords: ['新章', '下一章', '写作', 'chapter', 'new'],
      run: async () => {
        const active = getActiveBook();
        if (active) await createChapterInBook(active.id);
        else openNewBookDialog();
      }
    },
    {
      id: 'core:save',
      title: '立即保存当前章节',
      hint: 'Ctrl S',
      icon: 'check',
      keywords: ['保存', '写入', 'save', '写入磁盘'],
      run: () => manualSave()
    },
    {
      id: 'core:focus',
      title: state.focusMode ? '退出专注模式' : '进入专注模式',
      hint: '收起干扰，只留下纸页',
      icon: 'focus',
      keywords: ['专注', '沉浸', '全屏', 'focus', 'zen'],
      run: () => { setFocusMode(!state.focusMode); }
    },
    {
      id: 'core:theme',
      title: state.theme === 'dark' ? '切换到浅色主题' : '切换到深色主题',
      hint: '外观',
      icon: state.theme === 'dark' ? 'sun' : 'moon',
      keywords: ['主题', '深色', '浅色', '夜间', '白天', '外观', 'theme', 'dark', 'light'],
      run: () => { toggleTheme(); }
    },
    {
      id: 'core:tools',
      title: '打开扩展中心 · 工具',
      hint: '每日目标、导出全书……',
      icon: 'puzzle',
      keywords: ['工具', '扩展', '插件', '每日', '码字', '目标', '导出', 'tools', 'extensions', 'plugins'],
      run: () => { openExtensions('tools'); }
    },
    {
      id: 'core:plugins',
      title: '管理插件',
      hint: '启用、停用或重新加载插件',
      icon: 'puzzle',
      keywords: ['插件', '扩展', '管理', '启停', '重载', 'plugins', 'extensions'],
      run: () => { openExtensions('plugins'); }
    }
  ];
  const extra = pluginHost
    ? pluginHost.getCommands().map((command) => ({
      id: `plugin:${command.pluginId}:${command.id}`,
      title: command.title,
      hint: command.hint || '插件命令',
      icon: ICON_NAMES.has(command.icon) ? command.icon : 'spark',
      keywords: [
        ...(Array.isArray(command.keywords) ? command.keywords : []),
        command.pluginName || command.pluginId,
        '插件命令'
      ],
      pluginId: command.pluginId,
      run: (context) => command.run(context)
    }))
    : [];
  return [...core, ...extra];
}

function renderPalette(query = '') {
  const raw = String(query ?? '').trim();
  const normalized = normalizePaletteText(raw);
  const terms = normalized.split(/\s+/).filter(Boolean);
  let matches = paletteCommands.map((command, order) => {
    const title = normalizePaletteText(command.title);
    const hint = normalizePaletteText(command.hint);
    const keywords = normalizePaletteText(Array.isArray(command.keywords) ? command.keywords.join(' ') : command.keywords);
    const haystack = `${title} ${hint} ${keywords}`;
    if (!terms.every((term) => haystack.includes(term))) return null;
    let score = order * 0.01;
    if (!normalized) score += 10;
    else {
      if (title === normalized) score += 120;
      else if (title.startsWith(normalized)) score += 80;
      else if (title.includes(normalized)) score += 45;
      if (keywords.includes(normalized)) score += 18;
      if (hint.includes(normalized)) score += 8;
      if (terms.every((term) => title.includes(term))) score += 20;
    }
    return { command, score };
  }).filter(Boolean);
  matches.sort((a, b) => b.score - a.score);
  paletteItems = matches.map((entry) => entry.command);
  if (paletteIndex >= paletteItems.length || paletteIndex < 0) paletteIndex = 0;

  if (!paletteItems.length) {
    els.paletteList.innerHTML = `<div class="palette-empty">没有找到和「${escapeHtml(raw || query)}」匹配的命令或工具，换个说法试试。</div>`;
    els.paletteCount.textContent = '0 个命令';
    els.paletteInput.removeAttribute('aria-activedescendant');
    return;
  }

  els.paletteList.innerHTML = paletteItems.map((command, index) => {
    const active = index === paletteIndex;
    return `
      <button type="button" class="palette-item${active ? ' is-active' : ''}" id="palette-option-${index}" role="option" aria-selected="${active}" data-palette-index="${index}" tabindex="-1">
        <span class="palette-item-icon">${icon(command.icon || 'spark')}</span>
        <span class="palette-item-main">
          <span class="palette-item-title">${escapeHtml(command.title)}</span>
          ${command.hint ? `<span class="palette-item-hint">${escapeHtml(command.hint)}</span>` : ''}
        </span>
        ${command.pluginId ? '<span class="palette-item-tag">插件</span>' : ''}
      </button>`;
  }).join('');
  els.paletteCount.textContent = `${paletteItems.length} 个命令`;
  els.paletteInput.setAttribute('aria-activedescendant', `palette-option-${paletteIndex}`);
}

function updatePaletteSelection(index) {
  if (!paletteItems.length) {
    paletteIndex = 0;
    els.paletteInput.removeAttribute('aria-activedescendant');
    return;
  }
  const count = paletteItems.length;
  paletteIndex = ((index % count) + count) % count;
  let activeId = '';
  for (const element of els.paletteList.querySelectorAll('.palette-item')) {
    const active = Number(element.dataset.paletteIndex) === paletteIndex;
    element.classList.toggle('is-active', active);
    element.setAttribute('aria-selected', String(active));
    if (active) {
      activeId = element.id;
      if (typeof element.scrollIntoView === 'function') element.scrollIntoView({ block: 'nearest' });
    }
  }
  if (activeId) els.paletteInput.setAttribute('aria-activedescendant', activeId);
}

function openCommandPalette() {
  if (els.appDialog.open) return;
  if (els.paletteDialog.open) {
    els.paletteInput.focus();
    els.paletteInput.select();
    return;
  }
  closePopoverMenu();
  if (state.drawerOpen) closeExtensions({ restoreFocus: false });
  closeMobileSidebar();
  paletteCommands = buildCommands();
  paletteItems = [];
  paletteIndex = 0;
  els.paletteInput.value = '';
  renderPalette('');
  els.paletteDialog.showModal();
  window.setTimeout(() => {
    if (els.paletteDialog.open) {
      els.paletteInput.focus();
      els.paletteInput.select();
    }
  }, 0);
}

function closeCommandPalette() {
  if (els.paletteDialog.open) els.paletteDialog.close();
}

async function runPaletteItem(item) {
  if (!item) return;
  try {
    const result = item.run({ app });
    if (result && typeof result.then === 'function') await result;
  } catch (error) {
    console.error('[翎] 命令执行失败：', error);
    app.notify(`命令执行失败：${(error && error.message) || '未知错误'}`, { type: 'error' });
  }
}

async function executePaletteItem(index) {
  const item = paletteItems[index];
  if (!item) return;
  closeCommandPalette();
  await runPaletteItem(item);
}

function handlePaletteKeydown(event) {
  if (event.isComposing || event.keyCode === 229) return;
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    updatePaletteSelection(paletteIndex + 1);
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    updatePaletteSelection(paletteIndex - 1);
  } else if (event.key === 'Home' && paletteItems.length) {
    event.preventDefault();
    updatePaletteSelection(0);
  } else if (event.key === 'End' && paletteItems.length) {
    event.preventDefault();
    updatePaletteSelection(paletteItems.length - 1);
  } else if (event.key === 'Enter') {
    event.preventDefault();
    const item = paletteItems[paletteIndex];
    if (item) {
      closeCommandPalette();
      void runPaletteItem(item);
    }
  } else if (event.key === 'Escape') {
    event.preventDefault();
    closeCommandPalette();
  }
}

/* ------------------------------------------------------------------ *
 * 静态事件绑定
 * ------------------------------------------------------------------ */

let editorComposing = false;

function handleSidebarTreeClick(event) {
  const target = event.target instanceof Element ? event.target.closest('[data-action]') : null;
  if (!target || !els.tree.contains(target)) return;
  const action = target.dataset.action;
  if (action === 'book-menu' || action === 'chapter-menu') {
    event.stopPropagation();
    closePopoverMenu();
    if (action === 'book-menu') openBookMenu(target.dataset.bookId, target);
    else openChapterMenu(target.dataset.bookId || '', target.dataset.chapterId || '', target);
    return;
  }
  void handleSidebarAction(action, target);
}

function handleSidebarTreeKeydown(event) {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  if (event.target instanceof Element && event.target.closest('button')) return;
  const row = event.target instanceof Element ? event.target.closest('.book-row, .chapter-row') : null;
  if (!row || !els.tree.contains(row)) return;
  event.preventDefault();
  if (row.classList.contains('book-row')) void navigateToBook(row.dataset.bookId);
  else void navigateToChapter(row.dataset.bookId, row.dataset.chapterId);
}

function handleMenuRootClick(event) {
  const target = event.target instanceof Element ? event.target.closest('[data-menu-index]') : null;
  if (!target || target.disabled) return;
  const item = openMenuItems[Number(target.dataset.menuIndex)];
  const trigger = openMenuTrigger;
  closePopoverMenu();
  if (trigger && isElementVisible(trigger)) {
    try { trigger.focus({ preventScroll: true }); } catch { /* 忽略 */ }
  }
  if (item && typeof item.onClick === 'function') {
    try {
      const result = item.onClick();
      if (result && typeof result.catch === 'function') {
        result.catch((error) => {
          console.error('[翎] 目录菜单操作失败：', error);
          app.notify(`操作失败：${(error && error.message) || '未知错误'}`, { type: 'error' });
        });
      }
    } catch (error) {
      console.error('[翎] 目录菜单操作失败：', error);
      app.notify(`操作失败：${(error && error.message) || '未知错误'}`, { type: 'error' });
    }
  }
}

function handleDocumentPointerDown(event) {
  if (!openMenuTrigger) return;
  const target = event.target;
  if (target instanceof Node && (els.menuRoot.contains(target) || openMenuTrigger.contains(target))) return;
  closePopoverMenu();
}

function handleGlobalKeydown(event) {
  const key = String(event.key || '').toLowerCase();
  const commandKey = event.ctrlKey || event.metaKey;
  if (commandKey && !event.altKey && key === 'k') {
    event.preventDefault();
    if (els.appDialog.open) return;
    if (els.paletteDialog.open) {
      els.paletteInput.focus();
      els.paletteInput.select();
      return;
    }
    openCommandPalette();
    return;
  }
  if (commandKey && !event.altKey && key === 's') {
    event.preventDefault();
    if (els.appDialog.open || els.paletteDialog.open) return;
    void manualSave();
    return;
  }
  if (event.key === 'Escape' && !event.isComposing) {
    if (els.paletteDialog.open || els.appDialog.open) {
      // 原生 dialog 自己会处理 Esc 并触发 close 事件。
      return;
    }
    if (openMenuTrigger) {
      event.preventDefault();
      const trigger = openMenuTrigger;
      closePopoverMenu();
      if (isElementVisible(trigger)) {
        try { trigger.focus({ preventScroll: true }); } catch { /* 忽略 */ }
      }
      return;
    }
    if (state.drawerOpen) {
      event.preventDefault();
      closeExtensions();
      return;
    }
    if (els.sidebar.classList.contains('is-open')) {
      event.preventDefault();
      closeMobileSidebar();
      try { els.mobileMenuBtn.focus({ preventScroll: true }); } catch { /* 忽略 */ }
      return;
    }
    if (state.focusMode) {
      event.preventDefault();
      setFocusMode(false);
    }
  }
}

function handleBeforeUnload() {
  clearSaveTimer();
  if (!state.activeChapter || !isEditorDirty() || state.savingCount > 0 || state.conflict) return;
  try {
    const body = JSON.stringify({
      rev: state.activeChapter.rev,
      title: els.title.value,
      content: els.editor.value
    });
    // 浏览器对 keepalive 请求体有约 64KB 上限；超长章节交给正常自动保存。
    if (new Blob([body]).size > 60000) return;
    const request = fetch(`/api/chapters/${encodeURIComponent(state.activeChapter.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body,
      keepalive: true
    });
    if (request && typeof request.catch === 'function') request.catch(() => {});
  } catch { /* 关闭页面时的尽力保存失败不打断退出 */ }
}

function handleVisibilityChange() {
  if (document.visibilityState === 'hidden' && state.activeChapter && isEditorDirty() && !state.conflict) {
    void saveCurrent();
  }
}

function bindStaticEvents() {
  els.tree.addEventListener('click', handleSidebarTreeClick);
  els.tree.addEventListener('keydown', handleSidebarTreeKeydown);
  els.menuRoot.addEventListener('click', handleMenuRootClick);
  document.addEventListener('pointerdown', handleDocumentPointerDown, true);
  window.addEventListener('keydown', handleGlobalKeydown);
  window.addEventListener('resize', () => {
    if (window.innerWidth > 860) closeMobileSidebar();
    if (state.activeChapter) autosizeEditor();
  });
  window.addEventListener('beforeunload', handleBeforeUnload);
  document.addEventListener('visibilitychange', handleVisibilityChange);

  els.newBookBtn.addEventListener('click', openNewBookDialog);
  els.mobileMenuBtn.addEventListener('click', openMobileSidebar);
  els.sidebarClose.addEventListener('click', closeMobileSidebar);
  els.sidebarOverlay.addEventListener('click', closeMobileSidebar);
  els.focusBtn.addEventListener('click', () => { setFocusMode(!state.focusMode); });
  els.focusExit.addEventListener('click', () => { setFocusMode(false); });
  els.themeBtn.addEventListener('click', toggleTheme);
  els.extensionsBtn.addEventListener('click', () => {
    if (state.drawerOpen) closeExtensions();
    else openExtensions('tools');
  });
  els.drawerClose.addEventListener('click', () => { closeExtensions(); });
  els.drawerOverlay.addEventListener('click', () => { closeExtensions(); });
  for (const tab of els.drawerTabs) {
    tab.addEventListener('click', () => {
      const next = tab.dataset.drawerTab === 'plugins' ? 'plugins' : 'tools';
      if (state.drawerTab === next) return;
      state.drawerTab = next;
      drawerPanelKey = null;
      renderDrawer();
      emitState();
    });
  }
  els.drawerBody.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target.closest('[data-drawer-action="reload-plugins"]') : null;
    if (target) void handleReloadPluginsClick();
  });
  els.drawerBody.addEventListener('change', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return;
    const pluginId = target.dataset.pluginToggle;
    if (pluginId) void setPluginEnabled(pluginId, target.checked);
  });

  els.emptyState.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target.closest('[data-empty-action]') : null;
    if (!target) return;
    const action = target.dataset.emptyAction;
    if (action === 'new-book') openNewBookDialog();
    else if (action === 'new-chapter' && state.activeBookId) void createChapterInBook(state.activeBookId);
    else if (action === 'edit-book' && state.activeBookId) openEditBookDialog(state.activeBookId);
    else if (action === 'retry') window.location.reload();
  });

  els.title.addEventListener('input', handleEditorChanged);
  els.title.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      els.editor.focus({ preventScroll: true });
      try {
        const end = els.editor.value.length;
        els.editor.setSelectionRange(end, end);
      } catch { /* 忽略 */ }
    }
  });
  els.editor.addEventListener('compositionstart', () => { editorComposing = true; });
  els.editor.addEventListener('compositionend', () => {
    editorComposing = false;
    handleEditorChanged();
  });
  els.editor.addEventListener('input', (event) => {
    if (editorComposing || (event && event.isComposing)) {
      autosizeEditor();
      return;
    }
    handleEditorChanged();
  });
  els.saveStatus.addEventListener('click', () => { void manualSave(); });
  els.conflictBar.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target.closest('[data-action]') : null;
    if (!target || target.disabled) return;
    if (target.dataset.action === 'conflict-reload') void resolveConflictReload();
    else if (target.dataset.action === 'conflict-overwrite') void resolveConflictOverwrite();
  });
  els.commandBtn.addEventListener('click', openCommandPalette);

  els.paletteInput.addEventListener('input', () => {
    paletteIndex = 0;
    renderPalette(els.paletteInput.value);
  });
  els.paletteInput.addEventListener('keydown', handlePaletteKeydown);
  els.paletteList.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target.closest('[data-palette-index]') : null;
    if (!target) return;
    void executePaletteItem(Number(target.dataset.paletteIndex));
  });
  els.paletteList.addEventListener('mousemove', (event) => {
    const target = event.target instanceof Element ? event.target.closest('[data-palette-index]') : null;
    if (!target) return;
    const index = Number(target.dataset.paletteIndex);
    if (Number.isInteger(index) && index !== paletteIndex) updatePaletteSelection(index);
  });
  els.paletteDialog.addEventListener('click', (event) => {
    if (event.target === els.paletteDialog) closeCommandPalette();
  });
  els.paletteDialog.addEventListener('close', () => {
    paletteItems = [];
    paletteIndex = 0;
    els.paletteList.replaceChildren();
    els.paletteInput.value = '';
  });

  els.appDialog.addEventListener('submit', (event) => { void handleDialogSubmit(event); });
  els.appDialog.addEventListener('click', (event) => {
    if (dialogSubmitting) return;
    if (event.target === els.appDialog) {
      closeDialog('backdrop');
      return;
    }
    const closeBtn = event.target instanceof Element ? event.target.closest('[data-dialog-close]') : null;
    if (closeBtn) closeDialog('cancel');
  });
  els.appDialog.addEventListener('cancel', (event) => {
    if (dialogSubmitting) event.preventDefault();
  });
  els.appDialog.addEventListener('close', () => {
    if (dialogConfig) {
      const cfg = dialogConfig;
      const reason = els.appDialog.returnValue || 'dismissed';
      dialogConfig = null;
      dialogSubmitting = false;
      if (typeof cfg.onClose === 'function') {
        try { cfg.onClose(reason); } catch (error) { console.error('[翎] 对话框关闭回调出错：', error); }
      }
      restoreDialogFocus(cfg);
    }
  });
}

async function init() {
  applyTheme();
  state.loading = true;
  state.loadError = null;
  state.ready = false;
  renderAll();
  bindStaticEvents();

  try {
    await refreshBooksFromServer();

    // 清理已经不存在的书 / 章留下的记忆。
    const validRemembered = {};
    for (const book of state.books) {
      const chapterId = remembered.chapterByBook[book.id];
      if (chapterId && Array.isArray(book.chapters) && book.chapters.some((chapter) => chapter.id === chapterId)) {
        validRemembered[book.id] = chapterId;
      }
    }
    remembered.chapterByBook = validRemembered;
    remembered.activeBookId = state.books.some((book) => book.id === remembered.activeBookId) ? remembered.activeBookId : null;
    persistSession();

    state.loading = false;
    state.ready = true;
    state.loadError = null;
    const targetBook = getBook(remembered.activeBookId) || state.books[0] || null;

    if (targetBook) {
      const preferred = remembered.chapterByBook[targetBook.id];
      const targetChapter = targetBook.chapters.find((chapter) => chapter.id === preferred) || targetBook.chapters[0] || null;
      if (targetChapter) {
        await openChapter(targetBook.id, targetChapter.id, { focus: null });
      } else {
        applyNoActiveChapterState(targetBook.id);
        renderAll();
        emitState();
        app.events.emit('book:opened', { bookId: targetBook.id, chapterId: null });
      }
    } else {
      applyNoActiveChapterState(null);
      remembered.activeBookId = null;
      persistSession();
      renderAll();
      emitState();
    }
  } catch (error) {
    console.error('[翎] 初始化时读取书架失败：', error);
    state.loading = false;
    state.ready = false;
    state.loadError = (error && error.message) || '无法读取本机书稿，请确认翎服务仍在运行，然后重试。';
    state.activeChapter = null;
    state.activeBookId = null;
    state.saveStatus = 'saved';
    state.savingCount = 0;
    state.conflict = null;
    renderAll();
  }

  try {
    await refreshPluginFrontend();
  } catch (error) {
    console.error('[翎] 插件加载失败：', error);
    if (!pluginHost) pluginHost = new ClientPluginHost(app);
    pluginHost.plugins = [];
    pluginHost.mountSlots(els.pluginHeaderActions, els.pluginStatusItems);
    updateExtensionCount();
    if (state.drawerOpen) renderDrawer();
    app.notify('插件没有加载成功，但写作功能不受影响。可在「扩展 → 插件管理」重新加载。', { type: 'error', duration: 6000 });
  }
  emitState();
}

void init();
