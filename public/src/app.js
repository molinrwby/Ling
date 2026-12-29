import { api, ApiError } from '../js/api.js';
import { ClientPluginHost, PLUGIN_LAYOUT_FIELDS } from '../js/plugin-host.js';
import { version as frontendVersion } from '../../src/release-version.json';
import { catalogTags, extensionSorts, extensionTags, filterExtensions } from './extension-catalog.mjs';
import { shelfIds, rememberBook } from './bookshelf.mjs';
import { createPasswordResetFlow } from './password-reset-ui.mjs';
import { createReleaseNotesController } from './release-notes.js';
import { splitManuscriptIntoChapters, typesetChineseText } from './writing-tools.mjs';
const EDITOR_ENGINE_URL = '/dist/editor-engines.js';
let editorEngineModule = null;
const loadEditorEngines = () => (editorEngineModule ||= import(EDITOR_ENGINE_URL));
async function clearChapterOfflineCache(chapterId) {
  const engines = await loadEditorEngines().catch(() => null);
  return engines?.clearChapterOfflineCache ? engines.clearChapterOfflineCache(chapterId, editorCacheScope()) : false;
}
let cloudBookroomInfo = null;
// Desktop direct-connect uses installed assets; hosted web/Android already use the server's assets.
const cloudPluginGoverned = () => Boolean(cloudBookroomInfo || (state.authMode === 'multi' && !state.bootstrap?.desktop));
function editorCacheScope() {
  return cloudBookroomInfo ? { bookroom: cloudBookroomInfo.address, account: state.user?.id } : null;
}
const DOC_TYPE_LABELS = { plain: '纯文本', markdown: 'Markdown', rich: '富文本' };
const docTypeLabel = (value) => DOC_TYPE_LABELS[value] || 'Markdown';
/** 编辑器由已加载的插件提供；没有提供者时一律走只读保护，绝不降级写回。 */
function editorProviderFor(docType) {
  if (docType === 'rich' && state.prefs.richEditorEnabled === false) return null;
  return (state.pluginHost?.getEditors?.() || []).find((provider) => provider.docType === docType) || null;
}

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const id = (value) => document.getElementById(value);
const clamp = (value, min, max) => Math.min(max, Math.max(min, Number(value)));
const nowIso = () => new Date().toISOString();
const fmtTime = (iso) => {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
};
const fmtDateTime = (iso) => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
};
const parseLines = (value) => [...new Set(String(value || '').split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean))];
const debounce = (fn, delay) => {
  let timer = null;
  const wrapped = (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => { timer = null; Promise.resolve(fn(...args)).catch((error) => notify(error.message || '操作失败', { type: 'error' })); }, delay);
  };
  wrapped.flush = () => { if (timer) { clearTimeout(timer); timer = null; } };
  wrapped.cancel = () => { clearTimeout(timer); timer = null; };
  return wrapped;
};

const THEMES = { light: '浅色', dark: '深色', sepia: '暖纸', contrast: '高对比' };
const PLUGIN_THEME_TOKENS = {
  bg: '--bg', bg2: '--bg-2', surface: '--surface', surface2: '--surface-2', paper: '--paper', text: '--text', textSoft: '--text-soft',
  muted: '--muted', faint: '--faint', border: '--border', borderStrong: '--border-strong', sidebar: '--sidebar', sidebar2: '--sidebar-2',
  sidebarText: '--sidebar-text', sidebarMuted: '--sidebar-muted', accent: '--accent', accentStrong: '--accent-strong', accentSoft: '--accent-soft',
  gold: '--gold', success: '--success', successSoft: '--success-soft', danger: '--danger', dangerSoft: '--danger-soft', warning: '--warning',
  warningSoft: '--warning-soft', editorColor: '--editor-color', editorBg: '--editor-bg', seal: '--seal'
};
const TOPBAR_DEFAULT = ['plugin-header-actions', 'search-btn', 'outline-btn', 'members-btn', 'trash-btn', 'admin-btn', 'theme-btn', 'layout-btn', 'focus-btn', 'extensions-btn', 'workspace-more-btn'];
const STATUS_DEFAULT = ['book', 'chapter', 'plugins', 'sync', 'saved', 'palette'];
const TOOLBAR_META = {
  bold: ['粗体', 'B'], italic: ['斜体', 'I'], underline: ['下划线', 'U'], strike: ['删除线', 'S'], code: ['行内代码', '</>'],
  h1: ['一级标题', 'H1'], h2: ['二级标题', 'H2'], h3: ['三级标题', 'H3'], quote: ['引用', '❝'], bullet: ['无序列表', '•'], ordered: ['有序列表', '1.'],
  codeblock: ['代码块', '{ }'], rule: ['分隔线', '—'], link: ['链接', '↗'], image: ['图片', '▧'], color: ['文字颜色', 'A'], highlight: ['高亮', '▣'], font: ['字体', 'Aa'], fontSize: ['字号', '字'],
  table: ['表格', '⊞'], undo: ['撤销', '↶'], redo: ['重做', '↷']
};
const SHORTCUT_ACTIONS = [
  ['palette', '打开命令面板'], ['search', '跨章搜索'], ['focus', '进入 / 退出专注模式'], ['extensions', '打开扩展中心'], ['save', '保存当前章节'], ['newChapter', '新建章节'], ['newBook', '新建书籍']
];
const DEFAULT_SHORTCUTS = { palette: 'Ctrl+K', search: 'Ctrl+Shift+F', focus: 'Ctrl+Shift+M', extensions: 'Ctrl+Shift+E', save: 'Ctrl+S', newChapter: 'Alt+N', newBook: 'Alt+B' };
const PANE_SETTINGS = {
  sidebar: { key: 'sidebarWidth', cssVar: '--sidebar-width', min: 230, max: 400, defaultValue: 292, coarse: 10, fine: 2 },
  editor: { key: 'editorWidth', cssVar: '--editor-width', min: 560, max: 1200, defaultValue: 820, coarse: 20, fine: 10 }
};
function uniqueKnownKeys(value, known) {
  const result = [];
  if (Array.isArray(value)) for (const item of value) if (known.includes(item) && !result.includes(item)) result.push(item);
  return result;
}
function completeOrder(value, known, fallback = known) {
  const result = uniqueKnownKeys(value, known);
  for (const key of fallback) if (!result.includes(key)) result.push(key);
  return result;
}

function defaultPreferences() {
  return {
    theme: 'light', themeFallback: 'light', pluginTheme: '', accent: '', bg: '', surface: '', paper: '', text: '', fontFamily: '', fontSize: 19, lineHeight: 1.95, radius: 14, editorWidth: 820,
    sidebarWidth: 292, sidebarCollapsed: false, panelPosition: 'right', topbarOrder: [...TOPBAR_DEFAULT], topbarHidden: [],
    toolbarHidden: [], toolbarOrder: [], statusOrder: [...STATUS_DEFAULT], statusHidden: [], shortcuts: { ...DEFAULT_SHORTCUTS }, pluginShortcuts: {}, pluginLayout: '', pluginLayoutBase: null, savedLayouts: [], language: 'zh',
    pinnedTools: [], customCss: '', welcomeTitle: '把故事，一字一句写下去。', welcomeSubtitle: '翎是一间只属于你的安静书房。一本书，一章一章，慢慢写。', welcomeNote: '故事，从第一句开始。',
    editorDefault: 'markdown', richEditorEnabled: true, autosaveDelay: 900
  };
}
function mergePreferences(raw) {
  const base = defaultPreferences();
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const result = { ...base, ...src };
  result.shortcuts = { ...base.shortcuts, ...(src.shortcuts && typeof src.shortcuts === 'object' ? src.shortcuts : {}) };
  result.pluginShortcuts = {};
  result.pinnedTools = Array.isArray(src.pinnedTools)
    ? [...new Set(src.pinnedTools.filter(key => typeof key === 'string' && /^(panel|view|command):[\w-]{1,64}:[\w-]{1,64}$/.test(key)))].slice(0, 2)
    : [];
  if (src.pluginShortcuts && typeof src.pluginShortcuts === 'object' && !Array.isArray(src.pluginShortcuts)) {
    for (const [key, combo] of Object.entries(src.pluginShortcuts)) {
      if (/^[A-Za-z0-9_-]{1,64}:[A-Za-z0-9_-]{1,64}$/.test(key) && typeof combo === 'string' && combo.length <= 40) result.pluginShortcuts[key] = combo;
    }
  }
  for (const key of ['topbarOrder', 'topbarHidden', 'toolbarHidden', 'toolbarOrder', 'statusOrder', 'statusHidden', 'savedLayouts']) if (!Array.isArray(result[key])) result[key] = [...base[key]];
  const toolbarKeys = Object.keys(TOOLBAR_META);
  result.topbarOrder = completeOrder(result.topbarOrder, TOPBAR_DEFAULT);
  result.topbarHidden = uniqueKnownKeys(result.topbarHidden, TOPBAR_DEFAULT);
  result.toolbarHidden = uniqueKnownKeys(result.toolbarHidden, toolbarKeys);
  // 空数组表示沿用当前编辑器引擎的原生按钮顺序；用户拖动后则保存一份完整顺序。
  result.toolbarOrder = uniqueKnownKeys(result.toolbarOrder, toolbarKeys);
  result.statusOrder = completeOrder(result.statusOrder, STATUS_DEFAULT);
  result.statusHidden = uniqueKnownKeys(result.statusHidden, STATUS_DEFAULT);
  for (const key of ['fontSize', 'lineHeight', 'radius', 'editorWidth', 'sidebarWidth', 'autosaveDelay']) if (!Number.isFinite(Number(result[key]))) result[key] = base[key];
  result.fontSize = clamp(result.fontSize, 13, 32); result.lineHeight = clamp(result.lineHeight, 1.3, 2.8); result.radius = clamp(result.radius, 0, 28);
  result.editorWidth = clamp(result.editorWidth, 560, 1200); result.sidebarWidth = clamp(result.sidebarWidth, 230, 400); result.autosaveDelay = clamp(result.autosaveDelay, 300, 5000);
  result.customCss = String(result.customCss || '').slice(0, 20000);
  for (const key of ['theme']) if (!THEMES[result.theme]) result.theme = 'light';
  if (!THEMES[result.themeFallback]) result.themeFallback = 'light';
  result.pluginTheme = typeof result.pluginTheme === 'string' && /^[A-Za-z0-9_-]{1,64}:[A-Za-z0-9_-]{1,64}$/.test(result.pluginTheme) ? result.pluginTheme : '';
  result.richEditorEnabled = result.richEditorEnabled !== false;
  result.pluginLayout = typeof result.pluginLayout === 'string' && /^[A-Za-z0-9_-]{1,64}:[A-Za-z0-9_-]{1,64}$/.test(result.pluginLayout) ? result.pluginLayout : '';
  const rawLayoutBase = src.pluginLayoutBase;
  result.pluginLayoutBase = result.pluginLayout && rawLayoutBase && typeof rawLayoutBase === 'object' && !Array.isArray(rawLayoutBase)
    ? Object.fromEntries(PLUGIN_LAYOUT_FIELDS.filter((key) => Object.prototype.hasOwnProperty.call(rawLayoutBase, key)).map((key) => [key, Array.isArray(rawLayoutBase[key]) ? [...rawLayoutBase[key]] : rawLayoutBase[key]]))
    : null;
  if (!result.pluginLayout || !result.pluginLayoutBase) { result.pluginLayout = ''; result.pluginLayoutBase = null; }
  return result;
}

const state = {
  authMode: 'multi', user: null, bootstrap: null, books: [], currentBookId: null, activeChapterId: null, chapter: null, access: null,
  prefs: defaultPreferences(), prefsDirty: false, editor: null, editorRuntime: null, editorFallback: null, pluginHost: null, plugins: [], archivedPlugins: [], pluginErrors: {}, activePluginView: null, activeInspectorKey: null,
  drawerOpen: false, drawerTab: 'tools', drawerPanelKey: null, paletteOpen: false, paletteItems: [], paletteIndex: 0,
  modalOpen: false, modalSubmit: null, focusMode: false, typewriterMode: (() => { try { return localStorage.getItem('ling.typewriterMode') === '1'; } catch { return false; } })(), sidebarOpen: false, outlineOpen: false, saveTimer: null, saving: false,
  connection: 'disconnected', dirty: false, lastSavedAt: null, eventSource: null, trash: { books: [], chapters: [] }, extra: {},
  checkedChapters: new Set(), paletteQuery: ''
};
const els = {};
function cacheEls() {
  for (const node of $$('[id]')) els[node.id.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase())] = node;
}
function createEmitter() {
  const listeners = new Map();
  return {
    on(event, handler) { if (!listeners.has(event)) listeners.set(event, new Set()); listeners.get(event).add(handler); return () => listeners.get(event)?.delete(handler); },
    off(event, handler) { listeners.get(event)?.delete(handler); },
    emit(event, payload) { for (const handler of [...(listeners.get(event) || [])]) { try { handler(payload); } catch (error) { console.error(`[event:${event}]`, error); } } }
  };
}
const events = createEmitter();
const appEvents = createEmitter();
function emitAppEvent(name, payload) { appEvents.emit(name, payload); }

function notify(message, options = {}) {
  const { type = 'success', duration = 3400 } = options;
  if (!els.toastStack) return;
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
  toast.innerHTML = `<span class="toast-mark" aria-hidden="true">${type === 'error' ? '!' : '✓'}</span><span>${esc(message)}</span>`;
  els.toastStack.appendChild(toast);
  while (els.toastStack.children.length > 4) els.toastStack.firstElementChild.remove();
  setTimeout(() => { toast.classList.add('leaving'); setTimeout(() => toast.remove(), 280); }, duration);
}
// 协作连接或 SSE 发现会话/权限变化时统一收口：先告知，再回到登录或书架。
// 重载会销毁旧 Y.Doc，绝不能把 401/403/4404 当作普通断线在后台重连。
function handleSessionInvalid(reason = '登录状态已失效，请重新登录。') {
  if (state.extra.authReloading) return;
  state.extra.authReloading = true;
  state.connection = 'offline';
  if (cloudPluginGoverned()) {
    void state.pluginHost?.unload();
    clearCloudPluginContributions();
  }
  notify(reason, { type: 'error', duration: 2600 });
  setTimeout(() => { window.location.reload(); }, 1200);
}
function getErrorMessage(error) { return error instanceof Error ? error.message : String(error || '操作失败'); }
function showAuthError(message) {
  const box = id('auth-error');
  if (!box) return;
  box.textContent = message || '';
  box.hidden = !message;
}
function busy(button, flag) { if (button) { button.disabled = !!flag; button.classList.toggle('is-busy', !!flag); } }

async function init() {
  cacheEls();
  bindAuthEvents();
  bindGlobalEvents();
  applyPreferences();
  try {
    const boot = await api.get('/api/auth/bootstrap');
    state.bootstrap = boot; state.authMode = boot.authMode || 'multi';
    if (boot.online === false) notify('当前离线：仍可继续编辑已缓存的章节，联网后会自动同步。', { type: 'info', duration: 4600 });
    if (!boot.user) showAuth('login');
    else await enterApp(boot.user);
    if (boot.desktop) void api.post('/api/desktop/ready', {}).catch(() => {});
  } catch (error) {
    showAuth('login'); showAuthError(`无法连接翎服务：${getErrorMessage(error)}`);
  }
}

const passwordReset = createPasswordResetFlow(api);
const releaseNotes = createReleaseNotesController({ api, getAccountId: () => state.authOpen ? null : state.user?.id });
const deviceAccountsAvailable = () => state.bootstrap?.deviceAccountsAvailable === true;
const rememberAccountField = () => deviceAccountsAvailable() ? '<label class="remember-account"><input name="remember" type="checkbox"> 在此设备记住账号（30 天；公用设备请勿勾选）</label>' : '';
const loadDeviceAccounts = async () => deviceAccountsAvailable() ? (await api.get('/api/auth/device-accounts')).accounts || [] : [];
const deviceAccountRows = (accounts) => accounts.map((a) => `<div class="account-session"><div class="account-session-main"><strong>${esc(a.displayName || a.username)}${a.current ? '（当前）' : ''}</strong><small>@${esc(a.username)}</small></div>${a.current ? '' : `<button type="button" class="btn btn-outline btn-sm" data-device-switch="${esc(a.id)}">切换</button>`}<button type="button" class="link-btn" data-device-forget="${esc(a.id)}">忘记</button></div>`).join('');
async function prepareAccountSwitch() {
  if (state.editorRuntime && state.access?.canWrite !== false && !await saveCurrent({ silent: true })) throw new Error('当前章节尚未保存，暂不能切换账号。');
  if (state.prefsDirty) await persistPreferencesNow();
}
function reloadForAccount() {
  releaseNotes.reset();
  for (const key of ['ling.lastPlace', 'ling.lastBook', 'ling.theme']) localStorage.removeItem(key);
  location.reload();
}
async function fillDeviceAccounts(container) {
  try { const accounts = await loadDeviceAccounts(); if (container?.isConnected) { container.innerHTML = deviceAccountRows(accounts); container.hidden = !accounts.length; } }
  catch { if (container?.isConnected) { container.textContent = '暂时无法读取此设备记住的账号。'; container.hidden = false; } }
}
async function handleDeviceAccountClick(event, onError, container) {
  const switchButton = event.target.closest('[data-device-switch]');
  const forgetButton = event.target.closest('[data-device-forget]');
  const button = switchButton || forgetButton;
  if (!button) return false;
  const panel = button.closest('.auth-card, .account-grid');
  if (panel?.dataset.switchPending) return true;
  if (panel) panel.dataset.switchPending = '1';
  busy(button, true);
  try {
    if (switchButton) {
      if (!state.authOpen) await prepareAccountSwitch();
      await api.post('/api/auth/device-accounts/switch', { accountId: button.dataset.deviceSwitch });
      reloadForAccount();
    } else {
      await api.delete(`/api/auth/device-accounts/${encodeURIComponent(button.dataset.deviceForget)}`);
      await fillDeviceAccounts(container);
    }
  } catch (error) { onError(getErrorMessage(error)); }
  finally { if (panel) delete panel.dataset.switchPending; busy(button, false); }
  return true;
}
function showPasswordReset() {
  showAuth('login');
  const current = passwordReset.current();
  id('auth-login-form').hidden = true;
  id('auth-lead').textContent = '请在这台设备上保留原申请。关闭或刷新页面后，需要重新申请。';
  id('auth-lead').insertAdjacentHTML('afterend', `
    ${!current || current.status === 'unavailable' ? `<form id="auth-reset-request" class="form-stack"><label class="field-label">用户名<input name="username" autocomplete="username" required maxlength="32"></label><button class="btn btn-primary" type="submit">申请重置密码</button></form>` : ''}
    ${current?.status === 'pending' ? `<div class="form-stack"><p>申请已提交。请通过你和管理者平时使用的联系方式确认身份，并报出核对码 <strong>${esc(current.verificationCode)}</strong>。管理者批准后，回到这里继续。</p><small>申请编号：${esc(current.id)}</small><button class="btn btn-primary" type="button" data-reset-check>查看是否已批准</button></div>` : ''}
    ${current?.status === 'approved' ? `<form id="auth-reset-complete" class="form-stack"><label class="field-label">新密码<input name="newPassword" type="password" autocomplete="new-password" required minlength="8" maxlength="128"></label><button class="btn btn-primary" type="submit">设置新密码</button></form>` : ''}
    <p><button class="link-btn" type="button" data-auth-tab="login">返回登录</button></p>`);
  if (current?.status === 'unavailable') showAuthError('原申请已失效，请重新提交。');
}

function showAuth(mode) {
  releaseNotes.reset();
  const authView = id('auth-view'); const appView = id('app-view');
  if (appView) { appView.hidden = true; appView.classList.remove('is-ready'); }
  if (authView) authView.hidden = false;
  state.authOpen = true;
  const setup = state.authMode === 'multi' && state.bootstrap?.needsSetup;
  const isRegister = state.authMode === 'local' ? false : (mode === 'register' || setup);
  const local = state.authMode === 'local';
  const applicationsOpen = state.bootstrap?.registrationApplicationsOpen === true;
  const registrationOpen = state.bootstrap?.registrationOpen === true;
  const inviteHint = applicationsOpen ? '没有邀请码可留空，提交后等待审批' : registrationOpen ? '没有邀请码可留空' : '书房未开放无邀请码申请，请向管理员索取邀请码';
  if (authView) authView.innerHTML = `<div class="auth-card"><div class="auth-brand"><span class="seal" aria-hidden="true">翎</span><div><h1>翎</h1><p>把故事写下去 · 多人协作写作工作台</p></div></div><h2>${setup ? '创建你的书房' : isRegister ? '注册新账号' : local ? '进入本地书房' : '回到书房'}</h2><p id="auth-lead"></p>
    ${local ? `<form id="auth-local-form" class="form-stack"><p class="hint-text">当前服务以单用户本地兼容模式运行。你的书稿、插件与备份都保存在这台电脑的 data 目录中。</p><button class="btn btn-primary" id="auth-local-enter" type="button">进入写作台</button></form>` : ''}
    <form id="auth-login-form" class="form-stack" ${local || isRegister ? 'hidden' : ''}><div id="auth-device-accounts" class="account-session-list" aria-label="此设备记住的账号" hidden></div><label class="field-label">用户名<input name="username" type="text" autocomplete="username" required maxlength="32" placeholder="你的用户名"></label><label class="field-label">密码<input name="password" type="password" autocomplete="current-password" required maxlength="256" placeholder="输入密码"></label>${rememberAccountField()}<button class="btn btn-primary" type="submit">进入书房</button><div class="auth-alt"><button class="link-btn" id="auth-switch-register" type="button" data-auth-tab="register">注册账号</button><button class="link-btn" type="button" data-auth-tab="reset">忘记密码？</button></div></form>
    <form id="auth-register-form" class="form-stack" ${local || !isRegister ? 'hidden' : ''}><label class="field-label">用户名<input name="username" type="text" autocomplete="username" required minlength="3" maxlength="32" placeholder="3–32 位字母、数字、下划线或短横线"></label><label class="field-label">显示名称 <small>选填</small><input name="displayName" type="text" autocomplete="nickname" maxlength="30" placeholder="别人在协作时看到的名字"></label><label class="field-label">密码<input name="password" type="password" autocomplete="new-password" required minlength="8" maxlength="128" placeholder="至少 8 位，建议混合字母与数字"></label>${setup ? '' : `<label class="field-label">邀请码${applicationsOpen || registrationOpen ? ' <small>选填</small>' : ''}<input name="inviteCode" type="text" autocomplete="off" placeholder="${inviteHint}"></label>`}<button class="btn btn-primary" type="submit">${setup ? '创建书房并进入' : applicationsOpen ? '提交注册' : '注册并进入'}</button>${setup ? '' : '<div class="auth-alt">已经有账号了？<button class="link-btn" id="auth-switch-login" type="button" data-auth-tab="login">返回登录</button></div>'}</form>
    <div id="auth-error" class="auth-error" hidden></div><p class="auth-foot">${local ? '书稿只保存在这台电脑。' : '书稿保存在书房服务器上。'}</p></div>`;
  id('auth-lead').textContent = setup ? '第一次使用：先为你的书房创建一个主人账号。' : isRegister ? (applicationsOpen ? '有邀请码可以直接注册；没有邀请码则提交申请，审批通过后才能登录。' : registrationOpen ? '此书房开放直接注册，邀请码可留空。' : '请使用书房发给你的邀请码。') : local ? '本地模式，不需要账号，内容只保存在这台电脑。' : '回到你的书房，继续上次停下的那一句。';
  showAuthError('');
  if (!local && !isRegister && deviceAccountsAvailable()) void fillDeviceAccounts(id('auth-device-accounts'));
  setTimeout(() => { $('input:not([type=hidden])', authView)?.focus(); }, 30);
}

function bindAuthEvents() {
  const view = id('auth-view'); if (!view || view.dataset.authBound === '1') return; view.dataset.authBound = '1';
  view.addEventListener('click', async (event) => {
    if (await handleDeviceAccountClick(event, showAuthError, id('auth-device-accounts'))) return;
    const tab = event.target.closest('[data-auth-tab]'); if (tab) { event.preventDefault(); if (tab.dataset.authTab === 'reset') showPasswordReset(); else showAuth(tab.dataset.authTab); return; }
    const check = event.target.closest('[data-reset-check]');
    if (check) {
      busy(check, true); showAuthError('');
      try { const result = await passwordReset.check(); if (!check.isConnected) return; if (result?.status === 'pending') showAuthError('还在等待审批，请稍后再查看。'); else showPasswordReset(); }
      catch (error) { if (check.isConnected) showAuthError(getErrorMessage(error)); } finally { busy(check, false); }
      return;
    }
    const localButton = event.target.closest('#auth-local-enter'); if (!localButton) return;
    busy(localButton, true); showAuthError('');
    try { const { user } = await api.post('/api/auth/local', {}); await enterApp(user); }
    catch (error) { showAuthError(getErrorMessage(error)); } finally { busy(localButton, false); }
  });
  view.addEventListener('submit', async (event) => {
    const form = event.target; if (!['auth-login-form', 'auth-register-form', 'auth-reset-request', 'auth-reset-complete'].includes(form.id)) return; event.preventDefault();
    const button = $('button[type=submit]', form); showAuthError(''); busy(button, true);
    try {
      const fd = new FormData(form);
      if (form.id === 'auth-reset-request') { await passwordReset.request(fd.get('username')); if (form.isConnected) showPasswordReset(); return; }
      if (form.id === 'auth-reset-complete') {
        await passwordReset.complete(fd.get('newPassword'));
        if (form.isConnected) { showAuth('login'); id('auth-lead').textContent = '密码已重置，请使用新密码登录。'; }
        return;
      }
      if (form.id === 'auth-login-form') {
        const { user } = await api.post('/api/auth/login', { username: fd.get('username'), password: fd.get('password'), remember: fd.has('remember') });
        form.reset(); await enterApp(user);
      } else {
        const payload = { username: fd.get('username'), password: fd.get('password'), displayName: fd.get('displayName') || String(fd.get('username') || '') };
        const inviteCode = String(fd.get('inviteCode') ?? '').trim();
        if (inviteCode) payload.inviteCode = inviteCode;
        // 注册接口已经建立当前设备的登录会话；不要再次登录，否则会在设备列表里留下重复会话。
        const { user, pending } = await api.post('/api/auth/register', payload);
        if (pending) {
          showAuth('login');
          id('auth-lead').textContent = '注册申请已提交。管理员审批通过后，即可用刚设置的密码登录。';
          return;
        }
        form.reset(); state.bootstrap = { ...(state.bootstrap || {}), needsSetup: false }; await enterApp(user);
        notify('欢迎来到翎。你的书房已经准备好了。');
      }
    } catch (error) { showAuthError(getErrorMessage(error)); } finally { busy(button, false); }
  });
}

async function enterApp(user) {
  await state.pluginHost?.unload();
  state.user = user; state.authOpen = false;
  state.prefs = mergePreferences(user.preferences);
  const remembered = user.preferences?.theme || localStorage.getItem('ling.theme');
  if (!user.preferences?.theme && THEMES[remembered]) state.prefs.theme = remembered;
  id('auth-view').hidden = true; id('app-view').hidden = false; id('app-view').classList.add('is-ready');
  renderUserChip(); applyPreferences();
  state.pluginHost = new ClientPluginHost(pluginAppFacade(), cloudBookroomInfo ? {
    readCloudPlugins: () => api.get('/api/plugins', { signal: AbortSignal.timeout(6000) }),
    readLocalPlugins: async () => (await api.get('/api/desktop/local-plugins')).plugins,
  } : undefined);
  setupEditorBridge(); bindAppEvents();
  await loadPlugins();
  const initialBookId = lastWritingPlace()?.bookId || null;
  await refreshLibrary({ bookId: initialBookId });
  connectEvents();
  emitAppEvent('auth:ready', user);
  void releaseNotes.check();
}

function renderUserChip() {
  if (!els.userChip || !state.user) return;
  const name = state.user.displayName || state.user.username || '本地作者';
  els.userChip.innerHTML = `<span class="user-avatar">${esc([...name][0] || '翎')}</span><span class="user-meta"><strong>${esc(name)}</strong><small>${state.authMode === 'local' ? '本地模式' : esc(bookroomRoleLabel(state.user.role))}</small></span><span class="user-chip-caret">⌄</span>`;
  els.userChip.title = '账号与偏好';
}

function applyPreferences() {
  const P = state.prefs; const root = document.documentElement; const style = root.style;
  const pluginTheme = getPluginTheme(P.pluginTheme);
  const effectiveTheme = pluginTheme?.mode || (P.pluginTheme ? (THEMES[P.themeFallback] ? P.themeFallback : 'light') : P.theme);
  root.dataset.theme = effectiveTheme; root.lang = P.language === 'en' ? 'en' : 'zh-CN';
  for (const key of ['--accent', '--accent-strong', '--accent-soft', '--bg', '--surface', '--paper', '--text', '--text-soft', '--editor-color', '--editor-font', '--editor-size', '--editor-line', '--radius', '--editor-width', '--sidebar-width']) style.removeProperty(key);
  for (const cssVar of Object.values(PLUGIN_THEME_TOKENS)) style.removeProperty(cssVar);
  if (pluginTheme) {
    for (const [key, value] of Object.entries(pluginTheme.tokens || {})) {
      const cssVar = PLUGIN_THEME_TOKENS[key];
      if (cssVar && typeof value === 'string' && !/[;{}<>\\]/.test(value) && !/url\s*\(/i.test(value)) style.setProperty(cssVar, value);
    }
  }
  style.setProperty('--sidebar-width', `${P.sidebarWidth}px`);
  style.setProperty('--editor-width', `${P.editorWidth}px`);
  style.setProperty('--radius', `${P.radius}px`);
  if (P.fontFamily) style.setProperty('--editor-font', P.fontFamily);
  style.setProperty('--editor-size', `${P.fontSize}px`);
  style.setProperty('--editor-line', String(P.lineHeight));
  if (P.accent) { style.setProperty('--accent', P.accent); style.setProperty('--accent-strong', P.accent); style.setProperty('--accent-soft', `color-mix(in srgb, ${P.accent} 16%, var(--paper))`); }
  for (const [key, cssVar] of [['bg', '--bg'], ['surface', '--surface'], ['paper', '--paper'], ['text', '--text'], ['text', '--text-soft']]) if (P[key]) style.setProperty(cssVar, P[key]);
  if (P.paper) style.setProperty('--editor-bg', P.paper);
  if (!els.appView) return;
  els.appView.classList.toggle('focus-mode', !!state.focusMode);
  els.appView.classList.toggle('typewriter-mode', !!state.typewriterMode);
  els.appView.classList.toggle('sidebar-collapsed', !!P.sidebarCollapsed);
  els.appView.classList.toggle('sidebar-open', !!state.sidebarOpen);
  const directoryOpen = !state.focusMode && (isMobileViewport() ? state.sidebarOpen : !P.sidebarCollapsed);
  if (els.sidebar) els.sidebar.inert = !directoryOpen;
  els.menuBtn?.setAttribute('aria-expanded', String(directoryOpen));
  els.chapterOutlineBtn?.setAttribute('aria-expanded', String(state.outlineOpen));
  els.appView.dataset.panelPosition = P.panelPosition || 'right';
  els.appView.dataset.language = P.language || 'zh';
  applyTopbarPreferences(); applyStatusPreferences(); applyCustomCss();
  applyStaticLanguage();
  syncResizeControls();
  if (state.editorRuntime && state.editorRuntime.type) renderEditorToolbar();
  if (pluginTheme?.mode) localStorage.setItem('ling.theme', pluginTheme.mode);
  queueMicrotask(() => { const frame = els.pluginView?.querySelector('iframe.plugin-view-frame'); if (state.activePluginView && frame?.contentWindow) { try { frame.contentWindow.postMessage({ type: 'ling:theme', theme: { mode: root.dataset.theme, accent: getComputedStyle(root).getPropertyValue('--accent').trim() } }, '*'); } catch { /* frame 已离开时忽略 */ } } });
}
function applyTopbarPreferences() {
  const box = els.topActions; if (!box) return;
  const P = state.prefs; const order = P.topbarOrder?.length ? P.topbarOrder : TOPBAR_DEFAULT;
  const known = new Set(TOPBAR_DEFAULT); const items = [...order.filter((key) => known.has(key)), ...TOPBAR_DEFAULT.filter((key) => !order.includes(key))];
  for (const key of items) { const node = id(key); if (node) box.appendChild(node); }
  for (const key of TOPBAR_DEFAULT) { const node = id(key); if (node) { node.classList.toggle('pref-hidden', P.topbarHidden.includes(key)); node.dataset.prefKey = key; } }
}
function applyStatusPreferences() {
  const P = state.prefs; const order = completeOrder(P.statusOrder, STATUS_DEFAULT);
  const nodes = new Map($$('#status-items [data-status-key]').map((node) => [node.dataset.statusKey, node]));
  const hidden = new Set(P.statusHidden);
  const anchor = order.find((key) => !hidden.has(key) && ['sync', 'saved', 'palette'].includes(key)) || '';
  order.forEach((key, index) => {
    const node = nodes.get(key); if (!node) return;
    node.style.order = String(index); node.classList.toggle('pref-hidden', hidden.has(key)); node.style.marginLeft = key === anchor ? 'auto' : '';
  });
}
function positionEditorResizer() {
  const handle = id('editor-resizer'); if (!handle) return;
  const active = Boolean(state.chapter) && !state.activePluginView && els.editorView && !els.editorView.hidden && !state.focusMode;
  const stage = els.editorShell?.closest('.editor-stage'); const stageRect = stage?.getBoundingClientRect(); const rect = els.editorShell?.getBoundingClientRect();
  if (!active || !rect || !stageRect || rect.width < 1 || rect.height < 1) { handle.hidden = true; return; }
  handle.hidden = false; handle.style.left = `${Math.round(rect.right - stageRect.left)}px`; handle.style.top = `${Math.round(rect.top - stageRect.top)}px`; handle.style.height = `${Math.round(rect.height)}px`;
}
let editorResizerFrame = null;
function scheduleEditorResizerPosition() {
  if (editorResizerFrame) return;
  const run = () => { editorResizerFrame = null; positionEditorResizer(); };
  editorResizerFrame = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(run) : setTimeout(run, 0);
}
function syncResizeControls() {
  for (const [kind, config] of Object.entries(PANE_SETTINGS)) {
    const handle = id(`${kind}-resizer`); if (!handle) continue;
    const width = Number(state.prefs[config.key]);
    handle.setAttribute('aria-valuenow', String(width)); handle.setAttribute('aria-valuetext', `${width} 像素`);
    if (!handle.classList.contains('is-dragging')) handle.dataset.width = `${width} px`;
  }
  scheduleEditorResizerPosition();
}
function previewPaneWidth(kind, width) {
  const config = PANE_SETTINGS[kind]; if (!config) return;
  document.documentElement.style.setProperty(config.cssVar, `${width}px`);
  const handle = id(`${kind}-resizer`);
  if (handle) { handle.setAttribute('aria-valuenow', String(width)); handle.setAttribute('aria-valuetext', `${width} 像素`); handle.dataset.width = `${width} px`; }
  scheduleEditorResizerPosition();
}
function setPaneWidth(kind, width) {
  const config = PANE_SETTINGS[kind]; if (!config) return;
  const next = clamp(width, config.min, config.max);
  if (Number(state.prefs[config.key]) === next) return;
  commitPreferences({ [config.key]: next });
}
function startPaneResize(kind, event, handle) {
  const config = PANE_SETTINGS[kind]; if (!config || !handle) return;
  if (event.pointerType === 'mouse' && event.button !== 0) return;
  event.preventDefault();
  const startX = event.clientX; const startWidth = Number(state.prefs[config.key]) || config.defaultValue;
  let current = startWidth;
  try { handle.focus({ preventScroll: true }); } catch { /* 旧浏览器忽略焦点参数 */ }
  handle.classList.add('is-dragging'); els.appView?.classList.add('is-resizing'); document.body.classList.add('is-pane-resizing');
  const onMove = (moveEvent) => {
    if (moveEvent.pointerId !== event.pointerId) return;
    moveEvent.preventDefault();
    const next = clamp(Math.round((startWidth + moveEvent.clientX - startX) / config.fine) * config.fine, config.min, config.max);
    if (next === current) return;
    current = next; previewPaneWidth(kind, current);
  };
  const finish = (endEvent, cancelled = false) => {
    if (endEvent && endEvent.pointerId !== undefined && endEvent.pointerId !== event.pointerId) return;
    window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); window.removeEventListener('pointercancel', onCancel);
    handle.classList.remove('is-dragging'); els.appView?.classList.remove('is-resizing'); document.body.classList.remove('is-pane-resizing');
    if (cancelled) { if (current !== startWidth) previewPaneWidth(kind, startWidth); syncResizeControls(); return; }
    if (current !== startWidth) commitPreferences({ [config.key]: current }); else syncResizeControls();
  };
  const onUp = (upEvent) => finish(upEvent); const onCancel = (cancelEvent) => finish(cancelEvent, true);
  window.addEventListener('pointermove', onMove, { passive: false }); window.addEventListener('pointerup', onUp); window.addEventListener('pointercancel', onCancel);
}
function bindPaneResizers() {
  for (const [kind, config] of Object.entries(PANE_SETTINGS)) {
    const handle = id(`${kind}-resizer`); if (!handle) continue;
    handle.addEventListener('pointerdown', (event) => startPaneResize(kind, event, handle));
    handle.addEventListener('dblclick', () => setPaneWidth(kind, config.defaultValue));
    handle.addEventListener('keydown', (event) => {
      const current = Number(state.prefs[config.key]);
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); setPaneWidth(kind, current + (event.key === 'ArrowRight' ? 1 : -1) * (event.shiftKey ? config.fine : config.coarse)); }
      else if (event.key === 'Home') { event.preventDefault(); setPaneWidth(kind, config.min); }
      else if (event.key === 'End') { event.preventDefault(); setPaneWidth(kind, config.max); }
    });
  }
}
function applyCustomCss() {
  let node = id('ling-user-css');
  if (!node) { node = document.createElement('style'); node.id = 'ling-user-css'; document.head.appendChild(node); }
  node.textContent = state.prefs.customCss || '';
  let prefStyle = id('ling-pref-style');
  if (!prefStyle) { prefStyle = document.createElement('style'); prefStyle.id = 'ling-pref-style'; document.head.appendChild(prefStyle); }
  prefStyle.textContent = [
    '#drawer.drawer-bottom{top:auto;bottom:0;left:0;width:100%;max-width:none;height:min(64vh,640px);border-left:0;border-top:1px solid var(--border);transform:translateY(105%);}',
    '#drawer.drawer-bottom.is-open{transform:none;}',
    '#drawer.drawer-bottom .drawer-body{width:min(920px,100%);margin:0 auto;}',
    '#drawer.drawer-bottom .drawer-head{width:min(920px,100%);margin:0 auto;}',
    '#drawer.drawer-left{right:auto;left:0;border-left:0;border-right:1px solid var(--border);box-shadow:18px 0 50px rgba(18,26,20,.18);transform:translateX(-102%);}',
    '#drawer.drawer-left.is-open{transform:translateX(0);}',
    '.pref-hidden{display:none !important;}',
    '.app-view.sidebar-collapsed:not(.sidebar-open) .sidebar{transform:translateX(-102%);}',
    '.app-view.sidebar-collapsed.sidebar-open .sidebar{transform:none!important;box-shadow:18px 0 42px rgba(0,0,0,.32);}',
    '.sidebar-collapsed .workspace{margin-left:0;}',
    '.focus-mode #topbar{display:none;}',
    '.focus-mode .editor-toolbar{opacity:.25;}',
    '.focus-mode .editor-toolbar:hover{opacity:1;}'
  ].join('\n');
  els.drawer?.classList.toggle('drawer-bottom', state.prefs.panelPosition === 'bottom');
  els.drawer?.classList.toggle('drawer-left', state.prefs.panelPosition === 'left');
}
const LANGUAGE = {
  en: { 'nav.library': 'Library', 'nav.newBook': 'New', 'nav.newChapter': 'New chapter', 'nav.books': 'MY BOOKS', 'nav.trash': 'Trash', 'nav.admin': 'Admin', 'nav.members': 'Members', 'nav.search': 'Search', 'nav.outline': 'Outline', 'nav.theme': 'Theme', 'nav.layout': 'Layout', 'nav.focus': 'Focus', 'nav.extensions': 'Extensions', 'status.saved': 'Saved', 'status.saving': 'Saving…', 'status.unsaved': 'Unsaved', 'status.offline': 'Offline', 'welcome.start': 'Start a new chapter', 'welcome.empty': 'Your bookshelf is empty', 'auth.login': 'Enter your study' }
};
function L(zh, en) { return state.prefs?.language === 'en' ? (en || zh) : zh; }
function applyStaticLanguage() {
  const en = state.prefs.language === 'en';
  const text = (selector, zh, english) => { const node = $(selector); if (node) node.textContent = en ? english : zh; };
  text('#new-book-btn', '＋ 新建', '＋ New');
  text('.sidebar-library-label', 'LIBRARY', 'LIBRARY');
  text('.sidebar-library-title', '我的书架', 'My library');
  const searchLabel = $('.top-btn-label', els.searchBtn); if (searchLabel) searchLabel.textContent = en ? 'Search' : '搜索';
  const outlineLabel = $('.top-btn-label', els.outlineBtn); if (outlineLabel) outlineLabel.textContent = en ? 'Outline' : '大纲';
  const themeTitle = els.themeBtn; if (themeTitle) themeTitle.title = en ? 'Switch theme' : '切换主题';
  const layoutTitle = els.layoutBtn; if (layoutTitle) layoutTitle.title = en ? 'Appearance & layout' : '外观与布局';
  const focusTitle = els.focusBtn; if (focusTitle) focusTitle.title = en ? 'Focus mode' : '专注模式';
  const extLabel = $('.top-btn-label', els.extensionsBtn); if (extLabel) extLabel.textContent = en ? 'Extensions' : '扩展';
  const paletteLabel = $('.top-btn-label', els.statusPaletteBtn); if (paletteLabel) paletteLabel.textContent = en ? 'Commands' : '命令';
  if (els.pluginStatus) { /* plugin content stays plugin-provided */ }
}

function activeBook() { return state.books.find((book) => book.id === state.currentBookId) || null; }
function activeChapterMeta() { return activeBook()?.chapters?.find((chapter) => chapter.id === state.activeChapterId) || null; }
function myRole(book = activeBook()) { return book?.role || state.access?.role || 'viewer'; }
const canEdit = () => ['owner', 'editor'].includes(myRole());
const isOwner = () => myRole() === 'owner';
const bookroomRoleLabel = (role) => ({ owner: '主人', steward: '书房主理', admin: '管理员', member: '成员' })[role] || '成员';
const canManageBookroom = () => ['owner', 'steward'].includes(state.user?.role);
const isAdmin = () => canManageBookroom() || state.user?.role === 'admin';
function getPluginTheme(key = state.prefs.pluginTheme) {
  return key ? (state.pluginHost?.getThemes?.() || []).find((theme) => theme.key === key) || null : null;
}
function getPluginLayouts() { return state.pluginHost?.getLayouts?.() || []; }
function getPluginLayout(key = state.prefs.pluginLayout) { return key ? getPluginLayouts().find((layout) => layout.key === key) || null : null; }
function snapshotLayoutPreferences(source) {
  const snapshot = {};
  for (const key of PLUGIN_LAYOUT_FIELDS) {
    if (!source || !Object.prototype.hasOwnProperty.call(source, key)) continue;
    snapshot[key] = Array.isArray(source[key]) ? [...source[key]] : source[key];
  }
  return snapshot;
}
function sameLayoutPreferences(a, b) {
  return PLUGIN_LAYOUT_FIELDS.every((key) => JSON.stringify(a?.[key] ?? null) === JSON.stringify(b?.[key] ?? null));
}
function expectedPluginLayoutPreferences(layout, base) { return mergePreferences({ ...base, ...layout.preferences }); }
function getPluginViews() { return state.pluginHost?.getViews?.() || []; }
function currentPluginView() { return state.activePluginView ? getPluginViews().find((view) => view.key === state.activePluginView) || null : null; }
function getPluginSidebarItems() { return state.pluginHost?.getSidebarItems?.() || []; }
function getPluginInspectorPanels() { return state.pluginHost?.getInspectorPanels?.() || []; }
function getPluginMenuItems() { return state.pluginHost?.getMenuItems?.() || []; }
function currentInspectorPanel() { return state.activeInspectorKey ? getPluginInspectorPanels().find((panel) => panel.key === state.activeInspectorKey) || null : null; }
function renderPluginNav() {
  if (!els.pluginNav) return;
  const views = getPluginViews();
  const items = getPluginSidebarItems();
  els.pluginNav.hidden = !views.length && !items.length;
  if (els.pluginNav.hidden) { els.pluginNav.innerHTML = ''; return; }
  els.pluginNav.innerHTML = `<div class="plugin-nav-head">插件工具</div><div class="plugin-nav-list">${views.map((view) => `<button type="button" class="plugin-nav-item ${state.activePluginView === view.key ? 'is-active' : ''}" data-plugin-view="${esc(view.key)}" title="${esc(view.description || view.title)}"><span class="plugin-nav-glyph" aria-hidden="true">${pluginIcon(view.icon, '◇')}</span><span class="plugin-nav-name">${esc(view.title)}</span></button>`).join('')}${items.map((item) => `<button type="button" class="plugin-nav-item plugin-sidebar-item" data-plugin-sidebar-action="${esc(item.key)}" title="${esc(item.title || item.description || item.label)}"><span class="plugin-nav-glyph" aria-hidden="true">${pluginIcon(item.icon, '✦')}</span><span class="plugin-nav-name">${esc(item.label)}</span></button>`).join('')}</div>`;
}
function teardownInspector() {
  const cleanup = state.extra.inspectorCleanup;
  state.extra.inspectorCleanup = null;
  if (typeof cleanup === 'function') { try { cleanup(); } catch (error) { console.error('[plugin inspector cleanup]', error); } }
  if (els.pluginInspector) { els.pluginInspector.hidden = true; els.pluginInspector.innerHTML = ''; els.pluginInspector.removeAttribute('data-panel-key'); }
}
function syncInspectorMount() {
  if (!els.pluginInspector) return;
  const panel = currentInspectorPanel();
  const shouldShow = Boolean(panel && state.chapter && state.activePluginView === null);
  if (!shouldShow) {
    if (els.pluginInspector.dataset.panelKey || state.extra.inspectorCleanup) teardownInspector();
    else { els.pluginInspector.hidden = true; els.pluginInspector.innerHTML = ''; }
    return;
  }
  if (els.pluginInspector.dataset.panelKey === panel.key && !els.pluginInspector.hidden) return;
  const cleanup = state.extra.inspectorCleanup;
  state.extra.inspectorCleanup = null;
  if (typeof cleanup === 'function') { try { cleanup(); } catch (error) { console.error('[plugin inspector cleanup]', error); } }
  els.pluginInspector.hidden = false;
  els.pluginInspector.dataset.panelKey = panel.key;
  els.pluginInspector.innerHTML = `<header class="plugin-inspector-head"><div class="plugin-inspector-title"><span class="plugin-inspector-glyph" aria-hidden="true">${pluginIcon(panel.icon, '✦')}</span><div><h2 tabindex="-1">${esc(panel.title)}</h2>${panel.description ? `<p>${esc(panel.description)}</p>` : ''}</div></div><button type="button" class="ghost icon-btn" data-plugin-inspector-close title="收起插件面板" aria-label="收起插件面板">✕</button></header><div class="plugin-inspector-body"></div>`;
  const body = els.pluginInspector.querySelector('.plugin-inspector-body');
  try {
    const result = panel.mount(body, {
      app: pluginAppFacade(),
      plugin: state.plugins.find((plugin) => plugin.id === panel.pluginId) || { id: panel.pluginId },
      close: () => { if (state.activeInspectorKey === panel.key) void toggleInspectorPanel(panel.key); }
    });
    if (typeof result === 'function') state.extra.inspectorCleanup = result;
  } catch (error) {
    console.error('[plugin inspector mount]', error);
    if (body) body.innerHTML = '<div class="plugin-inspector-error">插件面板加载失败。原稿不受影响，可以关闭面板后重试。</div>';
    notify(`插件面板加载失败：${getErrorMessage(error)}`, { type: 'error' });
  }
}
async function toggleInspectorPanel(key) {
  const panel = getPluginInspectorPanels().find((item) => item.key === key);
  if (!panel) { notify('这个插件面板当前不可用。', { type: 'info' }); return; }
  if (!state.chapter || state.activePluginView) { notify('先打开一个章节，再使用插件侧面板。', { type: 'info' }); return; }
  if (isMobileViewport() && state.sidebarOpen) toggleSidebar(false);
  if (state.activeInspectorKey === key) {
    state.activeInspectorKey = null;
    syncInspectorMount();
    const opener = state.extra.inspectorOpener;
    state.extra.inspectorOpener = null;
    if (opener?.isConnected && opener !== document.body && opener.getClientRects().length) opener.focus({ preventScroll: true });
    else state.editorRuntime?.focus?.();
  } else {
    state.extra.inspectorOpener = document.activeElement;
    if (state.outlineOpen) { state.outlineOpen = false; if (els.outlinePanel) els.outlinePanel.hidden = true; }
    state.activeInspectorKey = key; syncInspectorMount();
    els.pluginInspector?.querySelector('h2')?.focus({ preventScroll: true });
  }
  updateChrome(); emitAppEvent('state:changed', getStateForPlugins());
}
function closePluginMenu() {
  if (els.pluginMenu) els.pluginMenu.hidden = true;
  els.pluginMenuBtn?.setAttribute('aria-expanded', 'false');
}
function togglePluginMenu() {
  if (!els.pluginMenu || !els.pluginMenuBtn) return;
  if (!els.pluginMenu.hidden) { closePluginMenu(); return; }
  const items = getPluginMenuItems();
  if (!items.length) { closePluginMenu(); return; }
  closeContextMenu();
  const groups = new Map();
  for (const item of items) { const group = item.group || '插件'; if (!groups.has(group)) groups.set(group, []); groups.get(group).push(item); }
  els.pluginMenu.innerHTML = `<div class="plugin-menu-caption">扩展动作 <span>${items.length}</span></div>${[...groups.entries()].map(([group, entries]) => `<div class="plugin-menu-group"><div class="plugin-menu-group-name">${esc(group)}</div>${entries.map((item) => `<button type="button" class="plugin-menu-item" role="menuitem" data-plugin-menu-key="${esc(item.key)}"><span class="plugin-menu-glyph" aria-hidden="true">${pluginIcon(item.icon, '✦')}</span><span class="plugin-menu-copy"><strong>${esc(item.label)}</strong>${item.description ? `<small>${esc(item.description)}</small>` : ''}</span></button>`).join('')}</div>`).join('')}`;
  els.pluginMenu.hidden = false;
  els.pluginMenuBtn.setAttribute('aria-expanded', 'true');
  const rect = els.pluginMenuBtn.getBoundingClientRect();
  const width = Math.min(300, Math.max(220, window.innerWidth - 16));
  els.pluginMenu.style.width = `${width}px`;
  els.pluginMenu.style.top = `${Math.round(rect.bottom + 8)}px`;
  els.pluginMenu.style.left = `${Math.max(8, Math.min(window.innerWidth - width - 8, rect.right - width))}px`;
  els.pluginMenu.style.maxHeight = `${Math.max(140, window.innerHeight - rect.bottom - 22)}px`;
}
function pluginViewInitMessage(view) {
  const pluginTheme = getPluginTheme(state.prefs.pluginTheme);
  return { type: 'ling:init', pluginId: view.pluginId, theme: { mode: pluginTheme?.mode || state.prefs.theme, accent: state.prefs.accent || pluginTheme?.tokens?.accent || '#b55335' }, language: state.prefs.language || 'zh' };
}
function renderPluginView() {
  if (!els.pluginView) return;
  const view = currentPluginView();
  if (!view) { els.pluginView.hidden = true; els.pluginView.innerHTML = ''; return; }
  els.pluginView.hidden = false;
  els.pluginView.innerHTML = `<div class="plugin-view-shell"><header class="plugin-view-bar"><div class="plugin-view-heading"><span class="eyebrow">PLUGIN WORKSPACE</span><h2>${esc(view.title)}</h2>${view.description ? `<p>${esc(view.description)}</p>` : ''}</div><button type="button" class="btn btn-outline btn-sm" data-plugin-view-back>← 返回写作</button></header><div class="plugin-view-frame-wrap"><iframe class="plugin-view-frame" title="${esc(view.title)}" sandbox="allow-scripts allow-forms allow-downloads allow-modals allow-popups"></iframe></div></div>`;
  const frame = els.pluginView.querySelector('iframe');
  if (!frame) return;
  const sendInit = () => { try { frame.contentWindow?.postMessage(pluginViewInitMessage(view), '*'); } catch { /* iframe 尚未就绪时会在 load 后再次发送 */ } };
  frame.addEventListener('load', sendInit);
  if (typeof view.html === 'string') frame.srcdoc = view.html; else frame.src = view.src;
  setTimeout(sendInit, 80);
}
async function openPluginView(key) {
  const view = getPluginViews().find((item) => item.key === key);
  if (!view) { notify('这个插件视图当前不可用。', { type: 'info' }); return; }
  if (state.activePluginView === key) { if (isMobileViewport()) toggleSidebar(false); return; }
  if (state.editorRuntime) await saveCurrent({ silent: true }).catch(() => {});
  closeDrawer(); closeContextMenu(); closePalette({ restoreFocus: false }); closePluginMenu();
  state.activePluginView = key;
  renderSidebar(); renderWelcome(); renderPluginView(); updateChrome(); emitAppEvent('state:changed', getStateForPlugins());
  if (isMobileViewport()) toggleSidebar(false);
}
function closePluginView() {
  if (!state.activePluginView) return;
  state.activePluginView = null;
  renderSidebar(); renderWelcome(); renderPluginView(); updateChrome(); emitAppEvent('state:changed', getStateForPlugins());
  if (state.editorRuntime?.focus) { try { state.editorRuntime.focus(); } catch { /* ignore */ } }
}
function syncPluginContributions({ persistMissing = true } = {}) {
  state.pluginHost?.mountSlots(els.pluginHeaderActions, els.pluginStatus);
  renderPinnedTools();
  // 提供主题的插件可能被停用、卸载或加载失败：清掉失效引用，回到应用插件前的内置主题。
  if (persistMissing && state.prefs.pluginTheme && !getPluginTheme(state.prefs.pluginTheme)) {
    state.prefs.pluginTheme = '';
    state.prefs.theme = THEMES[state.prefs.themeFallback] ? state.prefs.themeFallback : 'light';
    state.prefsDirty = true; schedulePrefsSave();
  }
  // 扩展布局来自插件：定义更新时刷新；插件被停用、卸载或加载失败时回到套用前的用户布局。
  if (state.prefs.pluginLayout) {
    const layout = getPluginLayout(state.prefs.pluginLayout);
    const layoutBase = state.prefs.pluginLayoutBase ? snapshotLayoutPreferences(state.prefs.pluginLayoutBase) : null;
    let refreshed;
    if (layout && layoutBase) refreshed = mergePreferences({ ...state.prefs, ...layoutBase, ...layout.preferences, pluginLayout: layout.key, pluginLayoutBase: layoutBase });
    else if (persistMissing) refreshed = mergePreferences({ ...state.prefs, ...(layoutBase || {}), pluginLayout: '', pluginLayoutBase: null });
    if (refreshed && JSON.stringify(refreshed) !== JSON.stringify(state.prefs)) {
      state.prefs = refreshed;
      state.prefsDirty = true; schedulePrefsSave();
    }
  }
  if (state.activePluginView && !currentPluginView()) { state.activePluginView = null; renderWelcome(); }
  if (state.activeInspectorKey && !currentInspectorPanel()) { state.activeInspectorKey = null; teardownInspector(); }
  renderPluginNav(); renderPluginView(); applyPreferences(); updateChrome();
  if (state.editorRuntime) renderEditorToolbar();
  emitAppEvent('state:changed', getStateForPlugins());
}
function getStateForPlugins() {
  const book = activeBook();
  return {
    userId: state.user?.id || null, user: state.user, authMode: state.authMode, books: state.books,
    activeBookId: book?.id || null, activeBookTitle: book?.title || '', activeBookWordCount: book?.wordCount || 0, activeChapterCount: book?.chapters?.length || 0,
    activeChapterId: state.activeChapterId, activeChapterTitle: state.chapter?.title || '', activeChapterDocType: state.chapter?.docType || null, activeChapterWordCount: activeChapterMeta()?.wordCount || 0,
    editorMode: state.editorFallback ? `${state.chapter?.docType === 'markdown' ? 'markdown' : state.chapter?.docType === 'plain' ? 'plain' : 'rich'}-readonly` : (state.editorRuntime?.type || null), richEditorEnabled: state.prefs.richEditorEnabled !== false,
    activeBook, access: state.access, drawerOpen: state.drawerOpen, drawerTab: state.drawerTab, focusMode: state.focusMode,
    sidebarOpen: state.sidebarOpen, outlineOpen: state.outlineOpen, plugins: state.plugins, archivedPlugins: state.archivedPlugins,
    theme: state.prefs.theme, pluginTheme: state.prefs.pluginTheme || '', activePluginView: state.activePluginView, activeInspectorKey: state.activeInspectorKey, language: state.prefs.language
  };
}
function pluginAppFacade() {
  return {
    events: appEvents,
    getState: getStateForPlugins,
    getPreferences: () => JSON.parse(JSON.stringify(state.prefs)),
    getActiveChapter: () => state.chapter ? { ...state.chapter, access: state.access } : null,
    saveCurrent: () => saveCurrent(),
    getEditorSelectionText: () => state.editorRuntime?.getSelectionText?.() || '',
    insertText: (text, options) => insertIntoEditor(text, options),
    notify: (message, options) => notify(message, options),
    openExtensions: (tab = 'tools', panelKey = null) => openDrawer(tab, panelKey),
    closeExtensions: () => closeDrawer({ restoreFocus: true }),
    showCommandPalette: () => openPalette(),
    openBook: (bookId, chapterId) => openChapter(bookId, chapterId),
    createChapter: (bookId, input) => createChapter(bookId, input),
    openPluginView: (key) => openPluginView(key),
    closePluginView: () => closePluginView(),
    openInspectorPanel: (key) => state.activeInspectorKey === key ? Promise.resolve() : toggleInspectorPanel(key),
    openPluginSettings: (pluginId) => openPluginSettings(pluginId),
    reloadPlugins: () => reloadPlugins()
  };
}
// 只读富文本净化器单独导出，供自动化安全回归直接验证（不影响正常应用入口）。
export { sanitizeRichHtml };
// 留给浏览器控制台与端到端测试的便捷入口；写操作仍走正常 API 与权限校验。
window.lingApp = pluginAppFacade();
let appEventsBound = false;
function bindAppEvents() {
  if (appEventsBound) return;
  appEventsBound = true;
  els.topActions?.addEventListener('click', (event) => {
    if (event.target.closest('#plugin-menu-btn')) { togglePluginMenu(); return; }
    const pinned = event.target.closest('[data-pinned-tool]');
    if (pinned) void openDrawerTool(pinned.dataset.pinnedTool, event);
  });
  document.addEventListener('click', (event) => {
    if (els.pluginMenu?.hidden) return;
    if (event.target.closest('#plugin-menu') || event.target.closest('#plugin-menu-btn')) return;
    closePluginMenu();
  });
}
function setupEditorBridge() {
  // 保留钩子入口：插件与工具栏均通过插件门面调用编辑器，不直接操作内部实例。
}
function setSaveState(label, kind = 'saved') {
  if (!els.syncStatus) return;
  if (els.syncStatus.textContent !== label) els.syncStatus.textContent = label;
  els.syncStatus.dataset.state = kind;
  if (els.savedAt) els.savedAt.textContent = '';
  const retry = id('retry-save-btn');
  if (retry) retry.hidden = !state.editorRuntime || !['error', 'offline-error'].includes(kind);
}

function renderChapterSaveState(session = state.editor?.save) {
  if (!session) return;
  if (session.readOnly) { setSaveState('只读查看', 'readonly'); return; }
  if (session.saving) { setSaveState('保存中…', 'syncing'); return; }
  const dirty = session.revision > session.serverRevision;
  const local = dirty && session.localRevision >= session.revision;
  if (session.titleFailed) {
    setSaveState('标题保存未确认', 'error');
  } else if (session.failed) {
    setSaveState(local ? '本机草稿待同步' : '保存未确认', local ? 'offline' : 'error');
  } else if (session.connection === 'offline') {
    setSaveState(local ? '本机草稿待同步' : '离线 · 可继续写', 'offline');
  } else if (session.connection !== 'ready') {
    setSaveState('连接书房中…', 'syncing');
  } else if (dirty || session.titleDirty) {
    setSaveState('等待保存…', 'syncing');
  } else {
    const time = state.lastSavedAt ? ` · ${fmtTime(state.lastSavedAt)}` : '';
    setSaveState(`已保存到书房${time}`, 'saved');
  }
  if (session.failed && local && !session.titleFailed) id('retry-save-btn')?.removeAttribute('hidden');
}

function scheduleChapterSave(session = state.editor?.save) {
  if (!session || session.readOnly) return;
  clearTimeout(session.timer);
  session.timer = setTimeout(() => {
    if (state.editor?.save === session) void saveCurrent({ silent: true });
  }, state.prefs.autosaveDelay);
}
function updateStats() {
  const book = activeBook(); const total = book?.wordCount || 0;
  if (els.bookStat) els.bookStat.textContent = book ? `全书 ${total.toLocaleString()} 字` : '全书 0 字';
  if (els.chapterStat) els.chapterStat.textContent = state.chapter ? `本章 ${(activeChapterMeta()?.wordCount || 0).toLocaleString()} 字` : '本章 0 字';
  if (els.extensionsCount) els.extensionsCount.textContent = String(state.plugins.filter((plugin) => plugin.active).length);
}
function updateChrome() {
  const book = activeBook(); const chapter = state.chapter; const activeView = currentPluginView(); const hasChapter = Boolean(chapter && !activeView);
  if (id('bookshelf-home')) id('bookshelf-home').hidden = !chapter && !activeView;
  if (els.breadcrumb) {
    els.breadcrumb.innerHTML = activeView
      ? `<span class="crumb-book">${esc(book?.title || '插件工作台')}</span><span class="crumb-sep">/</span><span class="crumb-chapter">${esc(activeView.title)}</span>`
      : book ? `<span class="crumb-book">${esc(book.title || '未命名书籍')}</span>${hasChapter ? `<span class="crumb-sep">/</span><span class="crumb-chapter">${esc(chapter.title || '未命名章节')}</span>` : ''}` : '翎 · 写作工作台';
  }
  const role = myRole(); const writable = !chapter || state.access?.canWrite !== false;
  const show = (node, flag) => { if (node) node.hidden = !flag; };
  show(els.returnSearchBtn, hasChapter && state.extra.searchReturn?.chapterId === state.activeChapterId);
  show(els.membersBtn, Boolean(book)); show(els.trashBtn, Boolean(state.user)); show(els.adminBtn, Boolean(isAdmin())); show(els.outlineBtn, Boolean(book) && !activeView); show(els.searchBtn, Boolean(state.books.length));
  const pluginMenuItems = getPluginMenuItems();
  show(els.pluginMenuBtn, pluginMenuItems.length > 0); if (!pluginMenuItems.length) closePluginMenu();
  syncInspectorMount();
  show(els.chapterOutlineBtn, hasChapter); show(els.historyBtn, hasChapter); show(els.convertBtn, hasChapter);
  if (els.convertBtn) { els.convertBtn.disabled = !writable || state.editorFallback !== null; els.convertBtn.title = !writable ? '只读成员不能转换格式' : state.editorFallback ? '当前编辑器不可用，章节只读保护；恢复编辑器后再转换格式' : '转换章节格式（纯文本 / Markdown / 富文本）'; }
  if (els.historyBtn) els.historyBtn.disabled = !writable; if (els.historyBtn) els.historyBtn.title = writable ? '历史版本与恢复' : '只读成员可查看？仅编辑者以上可用';
  if (els.docBadge) els.docBadge.textContent = hasChapter ? docTypeLabel(chapter.docType) : '';
  if (els.publishBadge) { const protectedView = Boolean(hasChapter && state.editorFallback); els.publishBadge.hidden = !hasChapter || (writable && !protectedView); els.publishBadge.textContent = protectedView ? '只读保护' : '只读'; els.publishBadge.title = protectedView ? '对应格式的编辑器不可用：仅只读查看与导出，原稿不会降级保存' : '你在本书的角色是查看者'; }
  if (els.chapterTitle) {
    const title = els.chapterTitle;
    const chapterId = hasChapter ? chapter.id : '';
    if (title.dataset.chapterId !== chapterId || (!state.editor?.save?.titleDirty && document.activeElement !== title)) {
      title.value = chapter?.title || '';
    }
    title.dataset.chapterId = chapterId;
    title.disabled = !writable || !hasChapter || Boolean(state.editorFallback);
    title.placeholder = hasChapter ? '章节标题' : '';
  }
  if (els.extensionsBtn) els.extensionsBtn.title = state.prefs.language === 'en' ? 'Extensions' : '扩展中心';
  updateStats();
}

const scheduleLibraryRefresh = debounce(async () => { try { await refreshLibrary({ keepEditor: true }); } catch (error) { console.error(error); } }, 220);
function connectEvents() {
  if (state.eventSource) state.eventSource.close();
  const es = new EventSource('/api/events'); state.eventSource = es;
  const syncCloudPlugins = () => { if (cloudPluginGoverned() && state.eventSource === es) void loadPlugins({ quiet: true }); };
  es.addEventListener('ready', () => {
    if (state.eventSource !== es) return;
    state.connection = 'connected';
    if (!state.chapter) setSaveState('在线', 'saved');
    syncCloudPlugins();
  });
  es.addEventListener('plugins.changed', syncCloudPlugins);
  clearInterval(state.extra.cloudPluginSyncTimer);
  // Older cloud hosts do not send plugin lifecycle events; continue checking their catalog.
  if (cloudBookroomInfo) state.extra.cloudPluginSyncTimer = setInterval(syncCloudPlugins, 30_000);
  es.addEventListener('library:changed', scheduleLibraryRefresh);
  es.addEventListener('library:reset', async () => { notify('服务器已从备份恢复，正在重新载入书稿…', { type: 'info' }); await hardReloadLibrary({ reloadPreferences: true }); });
  for (const name of ['book.created', 'book.updated', 'book.deleted', 'book.restored', 'book.purged', 'chapter.created', 'chapter.updated', 'chapter.deleted', 'chapter.restored', 'chapter.converted', 'chapter.purged', 'chapters.reordered', 'volume.created', 'volume.updated', 'volume.deleted', 'outline.updated', 'chapter.restored-version', 'trash.changed']) {
    es.addEventListener(name, (event) => {
      let payload = null; try { payload = JSON.parse(event.data); } catch { /* ignore */ }
      scheduleLibraryRefresh();
      if (name === 'chapter.updated' && payload?.chapter?.id === state.activeChapterId && payload.chapter.title && !state.editor?.save?.titleDirty && document.activeElement !== els.chapterTitle) { state.chapter.title = payload.chapter.title; updateChrome(); }
      if ((name === 'chapter.deleted' || name === 'chapter.purged') && payload?.chapterId === state.activeChapterId) { closeDrawer(); showWelcome().catch(console.error); }
      if ((name === 'book.deleted' || name === 'book.purged') && payload?.bookId === state.currentBookId && state.activeChapterId) { closeDrawer(); showWelcome().catch(console.error); }
    });
  }
  es.addEventListener('chapter.saved', (event) => {
    let payload = null; try { payload = JSON.parse(event.data); } catch { /* ignore */ }
    scheduleLibraryRefresh();
    if (payload?.chapter?.id === state.activeChapterId) {
      if (payload.chapter.title && !state.editor?.save?.titleDirty && document.activeElement !== els.chapterTitle) state.chapter.title = payload.chapter.title;
    }
    emitAppEvent('chapter:saved', { chapterId: payload?.chapter?.id, delta: payload?.delta, actorId: payload?.actorId });
  });
  es.addEventListener('users.changed', scheduleLibraryRefresh);
  es.onerror = () => {
    if (state.eventSource !== es) return;
    state.connection = 'offline';
    if (!state.chapter) setSaveState('实时连接中断，正在重试…', 'offline');
    // EventSource 不暴露 HTTP 状态；连接失败时轻量确认会话是否还有效。
    // 普通断网时 /auth/me 也会失败（status 0），继续保留离线可写与重连提示。
    if (!state.extra.authProbeTimer) {
      state.extra.authProbeTimer = setTimeout(() => {
        state.extra.authProbeTimer = null;
        api.get('/api/auth/me').catch((error) => {
          if (error instanceof ApiError && error.status === 401) handleSessionInvalid();
        });
      }, 450);
    }
  };
}

async function refreshLibrary(options = {}) {
  const { bookId = null, chapterId = null } = options;
  const { books } = await api.get('/api/library');
  state.books = books;
  const book = books.find(item => item.id === (bookId || state.currentBookId)) || books[0] || null;
  const activeBookEntry = state.activeChapterId && books.find(item => item.chapters.some(chapter => chapter.id === state.activeChapterId));
  if (!activeBookEntry && state.activeChapterId) {
    void destroyEditor(); state.activeChapterId = null; state.chapter = null; state.access = null;
  }
  if (activeBookEntry) state.currentBookId = activeBookEntry.id;
  else if (!state.activeChapterId) state.currentBookId = book?.id || null;
  renderSidebar(); renderWelcome(); updateChrome();
  if (chapterId && book?.chapters.some(chapter => chapter.id === chapterId)) await openChapter(book.id, chapterId);
  else if (!state.activeChapterId && (state.activePluginView || state.editorRuntime)) await showWelcome();
  if (state.currentBookId) localStorage.setItem('ling.lastBook', state.currentBookId);
  if (state.outlineOpen) renderOutlinePanel();
  if (state.drawerOpen) renderDrawer();
  if (state.paletteOpen) openPalette(els.paletteInput?.value || '');
}
async function reloadPreferencesAfterRestore() {
  // 完整备份包含账号偏好。服务端恢复后必须重新读取，否则界面会继续停留在恢复前的主题与布局。
  try {
    const result = await api.get('/api/user/preferences');
    if (result?.preferences) {
      state.prefs = mergePreferences(result.preferences); state.prefsDirty = false;
      if (state.user) state.user.preferences = result.preferences;
      syncPluginContributions(); renderWelcome();
    }
  } catch (error) { console.warn('恢复后读取账号偏好失败，请刷新页面。', error); }
}
async function hardReloadLibrary({ reloadPreferences = false } = {}) {
  if (reloadPreferences) await reloadPreferencesAfterRestore();
  const current = state.activeChapterId; const bookId = state.currentBookId;
  destroyEditor(); state.activeChapterId = null; state.chapter = null;
  await refreshLibrary({ bookId });
  if (current) {
    const book = state.books.find((item) => item.chapters.some((chapter) => chapter.id === current));
    if (book) await openChapter(book.id, current);
  }
}

function renderSidebar() {
  if (!els.bookList) return;
  const focused = els.bookList.contains(document.activeElement) ? document.activeElement : null;
  renderPluginNav();
  if (!state.books.length) {
    els.bookList.innerHTML = '<div class="book-empty"><strong>书架还是空的</strong><p>点上面的「新建」，为第一本书起个名字。</p></div>';
    return;
  }
  if (state.extra.batchBookId !== state.currentBookId) {
    state.extra.batchBookId = null;
    state.checkedChapters = new Set();
  }
  const checked = state.checkedChapters || new Set();
  els.bookList.innerHTML = state.books.map((book) => {
    const active = book.id === state.currentBookId;
    const editable = ['owner', 'editor'].includes(book.role);
    const selecting = editable && state.extra.batchBookId === book.id;
    const roleLabel = { owner: '书主', editor: '编辑', viewer: '只读' }[book.role] || '';
    const volumes = book.volumes || [];
    const chapters = book.chapters || [];
    const groups = [];
    if (volumes.length) {
      for (const volume of volumes) groups.push({ volume, chapters: chapters.filter((chapter) => chapter.volumeId === volume.id) });
      const loose = chapters.filter((chapter) => !chapter.volumeId || !volumes.some((volume) => volume.id === chapter.volumeId));
      if (loose.length) groups.push({ volume: null, chapters: loose });
    } else groups.push({ volume: null, chapters });
    const chapterHtml = (chapter) => {
      const isActive = chapter.id === state.activeChapterId;
      const name = esc(chapter.title || '未命名章节');
      return `<div class="chapter-row ${isActive ? 'is-active' : ''}" data-book-id="${esc(book.id)}" data-chapter-id="${esc(chapter.id)}" draggable="${editable && !selecting}" title="${name}">
        ${selecting ? `<input type="checkbox" class="chapter-check" data-action="check-chapter" data-chapter-id="${esc(chapter.id)}" aria-label="选择章节 ${name}" ${checked.has(chapter.id) ? 'checked' : ''}>` : ''}
        <button class="chapter-select" type="button" data-action="select-chapter" data-book-id="${esc(book.id)}" data-chapter-id="${esc(chapter.id)}" ${isActive ? 'aria-current="page"' : ''} aria-label="${name}"><span class="chapter-name">${name}</span><span class="chapter-meta" aria-hidden="true"><span class="chapter-wordcount">${Number(chapter.wordCount || 0).toLocaleString()}</span>${chapter.docType === 'rich' ? '<span class="doc-dot" title="富文本章节">富</span>' : ''}${(chapter.tags || []).slice(0, 2).map((tag) => `<span class="tag-dot">#${esc(tag)}</span>`).join('')}</span></button>
        <button class="chapter-menu" type="button" data-action="chapter-menu" data-book-id="${esc(book.id)}" data-chapter-id="${esc(chapter.id)}" title="章节操作" aria-label="章节操作：${esc(chapter.title || '未命名章节')}">⋯</button>
      </div>`;
    };
    const groupsHtml = groups.map(({ volume, chapters: list }) => volume
      ? `<div class="volume-block" data-volume-id="${esc(volume.id)}"><div class="volume-head"><span class="volume-name">▾ ${esc(volume.title)}</span><button type="button" class="volume-menu" data-action="volume-menu" data-book-id="${esc(book.id)}" data-volume-id="${esc(volume.id)}" title="分卷操作">⋯</button></div>${list.map(chapterHtml).join('') || '<div class="volume-empty">这一卷还没有章节</div>'}</div>`
      : `<div class="chapter-list" data-book-id="${esc(book.id)}">${list.map(chapterHtml).join('')}</div>`).join('');
    return `<section class="book-card ${active ? 'is-active' : ''}" data-book-id="${esc(book.id)}">
      <div class="book-head">
        <button class="book-select" type="button" data-action="open-book" data-book-id="${esc(book.id)}" aria-expanded="${active}" aria-controls="book-tree-${esc(book.id)}" title="打开《${esc(book.title || '未命名书籍')}》"><span class="book-title">${esc(book.title || '未命名书籍')}</span><span class="book-sub">${chapters.length} 章 · ${Number(book.wordCount || 0).toLocaleString()} 字 · ${roleLabel}</span></button>
        <button class="book-menu" type="button" data-action="book-menu" data-book-id="${esc(book.id)}" title="书籍操作" aria-label="书籍操作：${esc(book.title || '未命名书籍')}">⋯</button>
      </div>
      <div class="book-body" id="book-tree-${esc(book.id)}" ${active ? '' : 'hidden'}>${groupsHtml}
        ${editable ? `<div class="tree-add-row"><button class="tree-add" type="button" data-action="new-chapter" data-book-id="${esc(book.id)}">＋ 新建章节</button><button class="tree-add" type="button" data-action="new-volume" data-book-id="${esc(book.id)}">＋ 分卷</button>${chapters.length && !selecting ? `<button class="tree-add" type="button" data-action="batch-start" data-book-id="${esc(book.id)}">批量选择</button>` : ''}</div>` : ''}
      </div>
    </section>`;
  }).join('');
  if (state.extra.batchBookId) {
    const bar = document.createElement('div'); bar.className = 'batch-bar';
    bar.innerHTML = `<span role="status">已选 ${checked.size} 章</span><button type="button" class="link-btn" data-action="batch-move" ${checked.size ? '' : 'disabled'}>移动到分卷</button><button type="button" class="link-btn danger" data-action="batch-delete" ${checked.size ? '' : 'disabled'}>移入回收站</button><button type="button" class="link-btn" data-action="batch-clear">退出</button>`;
    els.bookList.prepend(bar);
  }
  if (focused?.dataset.action) {
    const replacement = $$('[data-action]', els.bookList).find(item => ['action', 'bookId', 'chapterId', 'volumeId'].every(key => item.dataset[key] === focused.dataset[key]));
    replacement?.focus({ preventScroll: true });
  }
}

function shelfRecentKey() { return `ling.shelf.recent:${state.user?.id || 'local'}`; }
function recentBookIds() {
  try {
    const saved = JSON.parse(localStorage.getItem(shelfRecentKey()) || 'null');
    return shelfIds(saved ?? [JSON.parse(localStorage.getItem('ling.lastPlace') || 'null')?.bookId], state.books);
  } catch { return []; }
}
function trackShelfBook(bookId) {
  try { localStorage.setItem(shelfRecentKey(), JSON.stringify(rememberBook(recentBookIds(), bookId, state.books))); } catch { /* storage unavailable */ }
}

function bookshelfMarkup() {
  const wood = state.prefs.bookshelfWood === true;
  const row = (heading, ids, action = '') => {
    const selected = ids.map(key => state.books.find(book => book.id === key));
    return `<div class="shelf-heading"><h3>${heading}</h3>${action}</div><div class="shelf-row${wood ? ' shelf-wood' : ''}">${selected.map(book => `<button type="button" class="shelf-book" data-action="shelf-book" data-book-id="${esc(book.id)}"><span class="shelf-cover"><strong>${esc(book.title)}</strong><small>${book.chapters.length} 章</small></span>${wood ? `<span class="shelf-preview" aria-hidden="true"><strong>${esc(book.title)}</strong><small data-preview>暂无预览</small></span>` : ''}</button>`).join('') || '<p class="hint-text">这里还没有书。</p>'}</div>`;
  };
  return `<section class="panel bookshelf"><div class="panel-head"><h2>我的书架</h2><div class="shelf-actions"><button class="shelf-toggle" type="button" role="switch" aria-checked="${wood}" aria-label="开启翻书预览" title="切换书架样式" data-action="shelf-mode"><span aria-hidden="true"></span></button><button class="btn btn-outline btn-sm" type="button" data-action="shelf-all">全部书籍</button></div></div>${row('最近打开', recentBookIds())}${row('我的陈列', shelfIds(state.prefs.bookshelfPinned, state.books), '<button class="btn btn-outline btn-sm" type="button" data-action="shelf-pick">选择书籍</button>')}</section>`;
}

async function openReviewExtras(chapterId, kind) {
  const root = document.createElement('section');
  const share = kind === 'share';
  const route = share ? `/api/chapters/${encodeURIComponent(chapterId)}/shares` : '/api/review/operation-log';
  root.innerHTML = share ? '<form class="form-stack"><label>有效期 <select name="days"><option value="1">24 小时</option><option value="7">7 天</option><option value="30">30 天</option></select></label><label>访问密码（可选） <input name="password" type="password" autocomplete="new-password" minlength="8" maxlength="128"></label><p>分享只读文字快照，不跟随正文更新。</p><button class="btn btn-primary">生成</button></form><label data-link hidden>复制试读链接 <input readonly></label><div data-rows></div>' : '<label>筛选操作 <select data-event><option value="">全部</option></select></label><div data-rows></div>';
  openModal({ title: `协作审阅 · ${share ? '只读分享' : '操作日志'}`, body: root,
    submitLabel: '返回批注', cancelLabel: '', onSubmit: () => openChapterComments() });
  const rows = $('[data-rows]', root);
  async function load() {
    const data = await api.get(route);
    if (!root.isConnected) return;
    if (share) {
      rows.innerHTML = data.shares.map(item => `<p>${esc(fmtDateTime(item.expiresAt))} 到期 · ${item.passwordProtected ? '有密码' : '无密码'} <button type="button" class="link-btn" data-revoke="${esc(item.id)}">撤销</button></p>`).join('') || '<p>没有有效分享。</p>';
      return;
    }
    const labels = { 'book.created':'新建书籍','book.deleted':'书籍移入回收站','book.restored':'恢复书籍','book.purged':'彻底删除书籍','chapter.created':'新建章节','chapter.deleted':'章节移入回收站','chapter.restored':'恢复章节','chapter.purged':'彻底删除章节','chapter.restored-version':'恢复历史版本','chapter.converted':'转换格式','member.added':'添加成员','member.updated':'修改成员权限','member.removed':'移除成员','book.transferred':'转让书籍','member.left':'退出协作','backup.restored':'恢复备份','share.created':'创建分享','share.revoked':'撤销分享' };
    const filter = $('[data-event]', root);
    for (const event of new Set(data.entries.map(row => row.event))) filter.add(new Option(labels[event] || event, event));
    const render = () => { rows.innerHTML = data.entries.filter(row => !filter.value || row.event === filter.value).map(row => `<p>${esc(fmtDateTime(row.at))} · ${esc(labels[row.event] || row.event)} · ${esc(row.actor || '操作者未知')}</p>`).join('') || '<p>暂无记录。</p>'; };
    filter.onchange = render; render();
  }
  let pending = false;
  async function run(action) {
    if (pending) return;
    pending = true;
    try { await action(); await load(); }
    catch (error) { if (root.isConnected) notify(getErrorMessage(error), { type: 'error' }); }
    finally { pending = false; }
  }
  if (share) {
    const form = $('form', root);
    const link = $('[data-link]', root);
    form.onsubmit = event => {
      event.preventDefault();
      const input = new FormData(form);
      void run(async () => {
        if (state.activeChapterId !== chapterId || (state.editorRuntime && !await saveCurrent())) throw Error('请先确认当前稿件已保存。');
        const { token } = await api.post(route, { days: Number(input.get('days')), password: input.get('password') });
        form.reset(); $('input', link).value = `${cloudBookroomInfo ? new URL('read-share.html', cloudBookroomInfo.address).href : `${location.origin}/read-share.html`}#${token}`; link.hidden = false;
      });
    };
    rows.onclick = event => {
      const button = event.target.closest('[data-revoke]');
      if (button) void run(async () => { await api.delete(`${route}/${encodeURIComponent(button.dataset.revoke)}`); link.hidden = true; $('input', link).value = ''; });
    };
  }
  await run(() => {});
}

async function openChapterRevisions(chapterId) {
  const root = document.createElement('section');
  root.textContent = '正在读取修订记录…';
  openModal({ title: '协作审阅 · 修订记录', body: root,
    submitLabel: '返回批注', cancelLabel: '', onSubmit: () => openChapterComments() });
  try {
    const { revisions } = await api.get(`/api/chapters/${encodeURIComponent(chapterId)}/revisions`);
    if (!root.isConnected || state.activeChapterId !== chapterId) return;
    root.innerHTML = `<p class="hint-text">最近 100 条正文变更。协作合并无法可靠确定作者时显示「作者未知」。这里只查看，不会恢复旧稿。</p>${revisions.map(item => `<details class="review-thread"><summary>${esc(fmtDateTime(item.createdAt))} · ${esc(item.author || '作者未知')} · 第 ${Number(item.line)} 行附近</summary><strong>修改前</strong><pre class="history-preview">${esc(item.before || '（无文字）')}</pre><strong>修改后</strong><pre class="history-preview">${esc(item.after || '（无文字）')}</pre></details>`).join('') || '<p>还没有修订记录。</p>'}`;
  } catch (error) { if (root.isConnected) root.textContent = getErrorMessage(error); }
}

async function openChapterComments(selectedText) {
  const chapterId = state.activeChapterId;
  if (!chapterId) return;
  const quote = String(selectedText ?? state.editorRuntime?.getSelectionText?.() ?? '').trim().slice(0, 500);
  const route = `/api/chapters/${encodeURIComponent(chapterId)}/comments`;
  let showResolved = false;
  const load = async () => {
    const { threads } = await api.get(route);
    if (state.activeChapterId !== chapterId || !root.isConnected) return;
    const list = $('[data-review-list]', root);
    list.innerHTML = threads.filter(thread => showResolved || !thread.resolved).map(thread => `<article class="review-thread"><strong>${esc(thread.author.name)}</strong><small> · ${esc(fmtDateTime(thread.createdAt))}${thread.resolved ? ' · 已解决' : ''}</small><blockquote>${esc(thread.quote)}</blockquote><p>${esc(thread.text)}</p>${thread.replies.map(reply => `<p><strong>${esc(reply.author.name)}：</strong>${esc(reply.text)}</p>`).join('')}<form data-review-reply="${esc(thread.id)}" class="shelf-actions"><input name="text" aria-label="回复内容" required maxlength="2000" placeholder="写一条回复"><button class="btn btn-outline btn-sm">回复</button></form>${thread.author.id === state.user?.id || state.access?.role === 'owner' ? `<button class="link-btn" type="button" data-review-resolve="${esc(thread.id)}" data-resolved="${thread.resolved}">${thread.resolved ? '重新打开' : '标记已解决'}</button>` : ''}</article>`).join('') || '<p class="hint-text">没有匹配的批注。</p>';
  };
  const root = document.createElement('section');
  root.innerHTML = `<form data-review-create class="form-stack"><label class="field-label">引用正文<textarea name="quote" maxlength="500" rows="2" required placeholder="可先划选正文，或在此粘贴原句">${esc(quote)}</textarea></label><label class="field-label">批注<textarea name="text" maxlength="2000" rows="3" required></textarea></label><button class="btn btn-primary">发表批注</button></form><label class="shelf-choice"><input type="checkbox" data-review-filter>显示已解决</label><div data-review-list><p class="hint-text">正在读取批注…</p></div>`;
  openModal({ title: '协作审阅 · 评论批注', body: root, hideActions: true });
  const revisionsButton = document.createElement('button');
  revisionsButton.type = 'button';
  revisionsButton.className = 'btn btn-outline btn-sm';
  revisionsButton.textContent = '修订记录';
  revisionsButton.onclick = () => { void openChapterRevisions(chapterId); };
  root.prepend(revisionsButton);
  for (const [kind, label, allowed] of [['share', '只读分享', state.access?.role === 'owner'], ['log', '操作日志', state.user?.role === 'owner']]) {
    if (!allowed) continue;
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'btn btn-outline btn-sm'; button.textContent = label;
    button.onclick = () => { void openReviewExtras(chapterId, kind); };
    revisionsButton.after(button);
  }
  let pending = false;
  const run = async fn => {
    if (pending || state.activeChapterId !== chapterId || !root.isConnected) return;
    pending = true;
    try { await fn(); await load(); } catch (error) { notify(getErrorMessage(error), { type: 'error' }); }
    finally { pending = false; }
  };
  root.addEventListener('change', event => {
    if (event.target.matches('[data-review-filter]')) { showResolved = event.target.checked; void run(() => {}); }
  });
  root.addEventListener('submit', event => {
    event.preventDefault();
    const form = event.target;
    const data = Object.fromEntries(new FormData(form));
    const target = form.dataset.reviewReply ? `${route}/${encodeURIComponent(form.dataset.reviewReply)}` : route;
    void run(async () => { await api.post(target, data); form.elements.namedItem('text').value = ''; });
  });
  root.addEventListener('click', event => {
    const button = event.target.closest('[data-review-resolve]');
    if (button) void run(() => api.patch(`${route}/${encodeURIComponent(button.dataset.reviewResolve)}`, { resolved: button.dataset.resolved !== 'true' }));
  });
  await run(() => {});
}

function openShelfPicker(picking) {
  let selected = shelfIds(state.prefs.bookshelfPinned, state.books);
  const items = state.books.map(book => picking
    ? `<label class="shelf-choice"><input type="checkbox" value="${esc(book.id)}" ${selected.includes(book.id) ? 'checked' : ''}> ${esc(book.title)}</label>`
    : `<button class="btn btn-outline" type="button" data-modal-action="shelf-book" data-book-id="${esc(book.id)}">${esc(book.title)} · ${book.chapters.length} 章</button>`).join('');
  openModal({ title: picking ? '选择陈列书籍' : '全部书籍', body: `<div class="shelf-picker">${items || '<p>还没有书籍。</p>'}</div><p class="hint-text" data-shelf-count></p>`,
    hideActions: !picking, onAction: (action, button) => { if (action === 'shelf-book') openShelfBook(button.dataset.bookId); },
    onSubmit: () => { state.prefs.bookshelfPinned = shelfIds(selected, state.books); state.prefsDirty = true; schedulePrefsSave(); renderWelcome(); } });
  if (!picking) return;
  const inputs = $$('input[type=checkbox]', els.modalBody);
  const sync = () => {
    for (const input of inputs) input.disabled = !input.checked && selected.length >= 4;
    $('[data-shelf-count]', els.modalBody).textContent = `已选 ${selected.length} / 4 本 · 按勾选顺序摆放`;
  };
  els.modalBody.onchange = event => {
    const input = event.target;
    if (!inputs.includes(input)) return;
    selected = input.checked ? [...selected, input.value] : selected.filter(key => key !== input.value);
    sync();
  };
  sync();
}

function openShelfBook(bookId) {
  const book = state.books.find(item => item.id === bookId);
  if (!book) return;
  trackShelfBook(book.id);
  renderWelcome();
  openModal({ title: book.title, hideActions: true,
    body: `<div class="shelf-picker">${book.chapters.map(chapter => `<button class="btn btn-outline" type="button" data-modal-action="shelf-chapter" data-chapter-id="${esc(chapter.id)}">${esc(chapter.title)}</button>`).join('') || '<p>这本书还没有章节。</p>'}</div>`,
    onAction: async (action, button) => { if (action === 'shelf-chapter') { closeModal(); await openChapter(book.id, button.dataset.chapterId); } } });
}

async function loadShelfPreview(button) {
  const target = $('[data-preview]', button);
  if (!target || target.dataset.loaded) return;
  const book = state.books.find(item => item.id === button.dataset.bookId);
  const chapter = book?.chapters[0];
  if (!chapter) return;
  target.dataset.loaded = 'pending';
  try {
    const { chapter: detail } = await api.get(`/api/chapters/${encodeURIComponent(chapter.id)}`);
    if (!target.isConnected || !state.books.some(item => item.id === book.id)) return;
    const text = detail.content;
    const excerpt = Array.from(String(text || '').replace(/\s+/g, ' ').trim());
    target.textContent = excerpt.length ? excerpt.slice(0, 65).join('') + (excerpt.length > 65 ? '…' : '') : '暂无正文';
    target.dataset.loaded = 'true';
  } catch { target.textContent = '暂时无法加载预览'; delete target.dataset.loaded; }
}

function loadDashboardCards(view) {
  const pending = $('[data-dashboard-comments]', view);
  const today = $('[data-dashboard-today]', view);
  if (pending) void api.get('/api/review/pending-comments').then(({ count, items }) => {
    if (!pending.isConnected) return;
    pending.innerHTML = count ? `<p>${count} 条未解决</p>${items.map(item => `<button type="button" class="recent-item" data-action="open-review" data-book-id="${esc(item.bookId)}" data-chapter-id="${esc(item.chapterId)}"><span>${esc(item.bookTitle)}</span><strong>${esc(item.chapterTitle)}</strong></button>`).join('')}` : '<p class="hint-text">没有待处理批注。</p>';
  }).catch(() => { if (pending.isConnected) pending.textContent = '暂时无法读取批注。'; });
  if (!today) return;
  if (!state.plugins.some(plugin => plugin.id === 'daily-goal' && plugin.active)) {
    today.textContent = '启用「每日目标」后可查看今日进度。';
    return;
  }
  void api.get('/api/ext/daily-goal/progress').then(result => {
    if (!today.isConnected) return;
    const goal = Math.max(1, Number(result.goal) || 1);
    const added = Math.max(0, Number(result.added) || 0);
    today.innerHTML = `<p><strong>${added.toLocaleString()}</strong> / ${goal.toLocaleString()} 字</p><progress aria-label="今日写作进度" value="${Math.min(added, goal)}" max="${goal}"></progress>`;
  }).catch(() => { if (today.isConnected) today.textContent = '暂时无法读取写作进度。'; });
}

let dashboardCleanups = [];
function dashboardCards() {
  const available = [{ key:'comments', title:'待处理批注' }, { key:'today', title:'今日写作' }, ...(state.pluginHost?.getDashboardCards() || [])];
  const order = Array.isArray(state.prefs.dashboardOrder) ? state.prefs.dashboardOrder : [];
  const hidden = Array.isArray(state.prefs.dashboardHidden) ? state.prefs.dashboardHidden : [];
  const byKey = new Map(available.map(card => [card.key, card]));
  return [...new Set([...order, ...byKey.keys()])].filter(key => byKey.has(key)).map(key => ({ ...byKey.get(key), visible: !hidden.includes(key) && (!byKey.get(key).mount || order.includes(key)) }));
}

function configureDashboard() {
  let draft = dashboardCards();
  const root = document.createElement('section');
  const render = () => { root.innerHTML = draft.map((card, index) => `<div class="shelf-actions"><label><input type="checkbox" data-card-visible="${index}" ${card.visible ? 'checked' : ''}> ${esc(card.title)}</label><div><button type="button" class="btn btn-outline btn-sm" data-card-move="${index}" data-delta="-1" aria-label="上移 ${esc(card.title)}" ${index === 0 ? 'disabled' : ''}>↑</button> <button type="button" class="btn btn-outline btn-sm" data-card-move="${index}" data-delta="1" aria-label="下移 ${esc(card.title)}" ${index === draft.length - 1 ? 'disabled' : ''}>↓</button></div></div>`).join('') + '<button type="button" class="link-btn" data-card-reset>恢复默认</button>'; };
  root.onchange = event => { if (event.target.matches('[data-card-visible]')) draft[Number(event.target.dataset.cardVisible)].visible = event.target.checked; };
  root.onclick = event => {
    const btn = event.target.closest('[data-card-move]');
    if (btn) { const i = Number(btn.dataset.cardMove), j = i + Number(btn.dataset.delta); if (draft[j]) [draft[i], draft[j]] = [draft[j], draft[i]]; render(); }
    else if (event.target.closest('[data-card-reset]')) { draft = dashboardCards().sort((a,b) => ['comments','today'].includes(a.key) && ['comments','today'].includes(b.key) ? ['comments','today'].indexOf(a.key) - ['comments','today'].indexOf(b.key) : Number(Boolean(a.mount)) - Number(Boolean(b.mount))); draft.forEach(card => { card.visible = !card.mount; }); render(); }
  };
  render();
  openModal({ title:'自定义首页', body:root, onSubmit: () => {
    state.prefs.dashboardOrder = draft.map(card => card.key);
    state.prefs.dashboardHidden = draft.filter(card => !card.visible).map(card => card.key);
    state.prefsDirty = true; schedulePrefsSave(); renderWelcome();
  } });
}

function renderWelcome() {
  for (const cleanup of dashboardCleanups.splice(0)) { try { cleanup(); } catch (error) { console.error(error); } }
  const activeView = currentPluginView();
  const hasChapter = Boolean(state.chapter && state.activeChapterId && !activeView);
  if (els.welcomeView) els.welcomeView.hidden = hasChapter || Boolean(activeView);
  if (els.editorView) els.editorView.hidden = !hasChapter;
  if (els.topbar) els.topbar.classList.toggle('editor-mode', hasChapter);
  scheduleEditorResizerPosition();
  if (hasChapter || activeView || !els.welcomeView) return;
  const P = state.prefs;
  const books = state.books; const totalWords = books.reduce((sum, book) => sum + (book.wordCount || 0), 0);
  const totalChapters = books.reduce((sum, book) => sum + (book.chapters?.length || 0), 0);
  const recent = books.flatMap((book) => (book.chapters || []).map((chapter) => ({ ...chapter, bookId: book.id, bookTitle: book.title }))).sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))).slice(0, 4);
  const writable = books.filter(item => ['owner', 'editor'].includes(item.role));
  const target = writable.find(item => item.id === state.currentBookId) || writable[0];
  const resume = continueWritingButton(recent);
  const newBook = `<button class="btn ${resume || target ? 'btn-outline' : 'btn-primary btn-lg'}" type="button" data-action="new-book">${books.length ? '＋ 新建书籍' : '＋ 开始写第一本书'}</button>`;
  const newChapter = target ? `<button class="btn ${resume ? 'btn-outline' : 'btn-primary btn-lg'}" type="button" data-action="new-chapter" data-book-id="${esc(target.id)}">＋ ${target.chapters?.length ? '新建章节' : '写下第一章'}</button>` : '';
  const defaults = defaultPreferences();
  const note = P.welcomeNote && P.welcomeNote !== defaults.welcomeNote ? `<p class="hero-sub">${esc(P.welcomeNote)}</p>` : '';
  els.welcomeView.innerHTML = `<section class="welcome-hero welcome-hero-compact">
      <div class="hero-copy"><h1>${esc(P.welcomeTitle || defaults.welcomeTitle)}</h1>${P.welcomeSubtitle ? `<p class="hero-sub">${esc(P.welcomeSubtitle)}</p>` : ''}${note}<div class="hero-actions">${resume}${newChapter}${newBook}</div></div>
    </section>
    ${bookshelfMarkup()}
    <div class="shelf-actions"><button class="btn btn-outline btn-sm" type="button" data-action="dashboard-config">自定义首页</button></div>
    <section class="welcome-grid" aria-label="驾驶舱概览">${dashboardCards().filter(card => card.visible).map(card => `<article class="panel"><h2>${esc(card.title)}</h2><div ${card.key === 'comments' ? 'data-dashboard-comments' : card.key === 'today' ? 'data-dashboard-today' : `data-dashboard-card="${esc(card.key)}"`}>${card.mount ? '' : '正在读取…'}</div></article>`).join('')}</section>
    <section class="welcome-stats" aria-label="书房统计">
      <div class="stat-card"><span class="stat-label">书籍</span><strong>${books.length}</strong><small>每一本都是一个新的世界</small></div>
      <div class="stat-card"><span class="stat-label">章节</span><strong>${totalChapters}</strong><small>一章一章，慢慢写</small></div>
      <div class="stat-card"><span class="stat-label">累计字数</span><strong>${totalWords.toLocaleString()}</strong><small>所有写下的字都算数</small></div>
      <div class="stat-card"><span class="stat-label">今天</span><strong>${new Date().toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' })}</strong><small>从今天想写的那一句开始</small></div>
    </section>
    <section class="welcome-grid">
      <div class="panel welcome-recent"><div class="panel-head"><h2>最近在写</h2>${books.length ? '<button class="link-btn" data-action="open-search">查看全部章节</button>' : ''}</div>${recent.length ? recent.map((chapter) => `<button type="button" class="recent-item" data-action="open-chapter" data-book-id="${esc(chapter.bookId)}" data-chapter-id="${esc(chapter.id)}"><span class="recent-book">${esc(chapter.bookTitle || '未命名书籍')}</span><strong>${esc(chapter.title || '未命名章节')}</strong><small>${Number(chapter.wordCount || 0).toLocaleString()} 字 · ${docTypeLabel(chapter.docType)} · ${fmtDateTime(chapter.updatedAt)}</small></button>`).join('') : `<div class="empty-note"><strong>还没有写下第一行</strong><p>新建一本书，为它起个名字，然后从第一章开始。</p></div>`}</div>
      <div class="panel welcome-guide"><div class="panel-head"><h2>写作之外，你也可以</h2></div><ul class="feature-list">
        <li><span class="feat-dot"></span><div><strong>把世界搭起来</strong><small>每本书都有可编辑的大纲卡片和章节标签，思路不再散落。</small></div></li>
        <li><span class="feat-dot"></span><div><strong>写得更顺手</strong><small>按「外观与布局」调整主题、字体、编辑宽度；也可以让扩展帮忙。</small></div></li>
        <li><span class="feat-dot"></span><div><strong>与信任的人一起写</strong><small>把一本书邀请给编辑或读者，同一页上实时相遇。</small></div></li>
      </ul><div class="quick-links"><button class="chip" data-action="open-search">跨章搜索</button><button class="chip" data-action="open-layout">外观与布局</button><button class="chip" data-action="open-extensions">扩展中心</button><button class="chip" data-action="open-shortcuts">快捷键</button></div></div>
    </section>`;
  loadDashboardCards(els.welcomeView);
  for (const card of dashboardCards().filter(item => item.visible && item.mount)) {
    const mount = $(`[data-dashboard-card="${CSS.escape(card.key)}"]`, els.welcomeView);
    if (!mount) continue;
    try { const cleanup = card.mount(mount); if (typeof cleanup === 'function') dashboardCleanups.push(cleanup); }
    catch (error) { mount.textContent = '卡片加载失败。'; console.error(error); }
  }
}

function writingPlaceKey() {
  return `ling.writing-place:${encodeURIComponent(cloudBookroomInfo?.address || '')}:${state.user?.id || 'local'}`;
}
function lastWritingPlace() {
  try {
    return JSON.parse(localStorage.getItem(writingPlaceKey()) || localStorage.getItem('ling.lastPlace') || 'null');
  } catch { return null; }
}
function writingPositionKey(chapterId) { return `${writingPlaceKey()}:${chapterId}`; }
const restoredWritingRuntimes = new WeakSet();
function rememberWritingPosition() {
  const runtime = state.editorRuntime;
  const chapterId = state.activeChapterId;
  if (!runtime || !chapterId || els.editorView?.hidden || !restoredWritingRuntimes.has(runtime)) return;
  const caret = runtime.getWritingPosition?.();
  const scrollTop = Math.max(0, els.main?.scrollTop || 0);
  try { localStorage.setItem(writingPositionKey(chapterId), JSON.stringify({ caret, scrollTop, type: runtime.type })); }
  catch { /* Writing does not depend on local position storage. */ }
}
function restoreWritingPosition(chapterId, runtime) {
  if (state.activeChapterId !== chapterId || state.editorRuntime !== runtime) return;
  let saved;
  try {
    localStorage.setItem(writingPlaceKey(), JSON.stringify({ bookId: state.chapter.bookId || state.currentBookId, chapterId }));
    saved = JSON.parse(localStorage.getItem(writingPositionKey(chapterId)) || 'null');
  } catch { return; }
  if (restoredWritingRuntimes.has(runtime)) return;
  if (Number.isSafeInteger(saved?.caret) && saved.type === runtime.type && runtime.restoreWritingPosition?.(saved.caret) === false) return;
  restoredWritingRuntimes.add(runtime);
  if (els.main) els.main.scrollTop = Number.isFinite(saved?.scrollTop) ? Math.max(0, saved.scrollTop) : 0;
}
function continueWritingButton(recent) {
  const saved = lastWritingPlace();
  const book = state.books.find(item => item.id === saved?.bookId);
  const chapter = book?.chapters.find(item => item.id === saved?.chapterId) || recent[0];
  const bookId = chapter?.bookId || book?.id;
  return chapter && bookId ? `<button class="btn btn-primary btn-lg" type="button" data-action="resume-chapter" data-book-id="${esc(bookId)}" data-chapter-id="${esc(chapter.id)}">继续写作 · ${esc(chapter.title || '未命名章节')}</button>` : '';
}

/**
 * 停用富文本编辑器时（界面偏好或编辑器插件）的安全只读保护。
 * 仅用于展示服务端已保存的只读副本；绝不把富文本正文写回 Markdown 字段。
 */
function sanitizeRichHtml(input) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(`<body>${String(input || '')}</body>`, 'text/html');
  const allowed = new Set(['p', 'div', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'strong', 'b', 'em', 'i', 'u', 's', 'del', 'code', 'pre', 'mark', 'span', 'blockquote', 'ul', 'ol', 'li', 'a', 'img', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption']);
  const drop = new Set(['script', 'style', 'iframe', 'object', 'embed', 'link', 'meta', 'base', 'form', 'input', 'button', 'textarea', 'select', 'option', 'audio', 'video', 'source', 'canvas', 'svg', 'math', 'template', 'noscript', 'frame', 'frameset']);
  const safeUrl = (value, kind) => {
    const url = String(value || '').trim();
    if (!url) return '';
    if (kind === 'link') return /^(https?:|mailto:|tel:|#|\/)/i.test(url) ? url : '';
    return /^(https?:\/\/|\/(?!\/))/i.test(url) || /^data:image\/(png|jpe?g|gif|webp);base64,[a-z0-9+/=\s]+$/i.test(url) ? url : '';
  };
  const safeStyle = (element) => {
    const styles = [];
    for (const prop of ['text-align', 'color', 'background-color', 'font-family', 'font-size', 'font-weight', 'font-style', 'text-decoration', 'line-height', 'width']) {
      const value = element.style.getPropertyValue(prop).trim();
      if (value && value.length <= 120 && !/url\s*\(|expression\s*\(|javascript:|@import|[<>{};\\]/i.test(value)) styles.push(`${prop}:${value}`);
    }
    return styles.join(';');
  };
  const walk = (parent) => {
    for (const node of [...parent.childNodes]) {
      if (node.nodeType === Node.TEXT_NODE) continue;
      if (node.nodeType !== Node.ELEMENT_NODE) { node.remove(); continue; }
      const tag = node.tagName.toLowerCase();
      if (drop.has(tag)) { node.remove(); continue; }
      if (!allowed.has(tag)) { walk(node); node.replaceWith(...node.childNodes); continue; }
      walk(node);
      const style = safeStyle(node);
      const keep = {};
      for (const attr of [...node.attributes]) {
        const name = attr.name.toLowerCase();
        if (name === 'style') continue;
        if (tag === 'a' && name === 'href') { const href = safeUrl(attr.value, 'link'); if (href) keep.href = href; }
        else if (tag === 'img' && name === 'src') { const src = safeUrl(attr.value, 'image'); if (src) keep.src = src; }
        else if (['alt', 'title'].includes(name) && ['img', 'a'].includes(tag)) keep[name] = attr.value;
        else if (['colspan', 'rowspan'].includes(name) && ['td', 'th'].includes(tag) && /^\d{1,2}$/.test(attr.value)) keep[name] = attr.value;
        else if (name === 'start' && tag === 'ol' && /^\d{1,5}$/.test(attr.value)) keep.start = attr.value;
        else if (name === 'class' && ['code', 'pre'].includes(tag) && /^language-[a-z0-9_+-]+$/i.test(attr.value)) keep.class = attr.value;
        else if (name === 'data-color' && tag === 'mark' && /^#[0-9a-f]{3,8}$/i.test(attr.value)) keep['data-color'] = attr.value;
      }
      for (const attr of [...node.attributes]) node.removeAttribute(attr.name);
      for (const [name, value] of Object.entries(keep)) node.setAttribute(name, value);
      if (style) node.setAttribute('style', style);
      if (tag === 'a') { node.setAttribute('target', '_blank'); node.setAttribute('rel', 'noopener noreferrer nofollow'); }
      if (tag === 'img') node.setAttribute('loading', 'lazy');
    }
  };
  walk(doc.body);
  return doc.body.innerHTML;
}
function renderRichReadonlyFallback() {
  const fallback = state.editorFallback; const chapter = state.chapter;
  if (!fallback || !chapter || !els.editorShell) return;
  const kind = chapter.docType === 'rich' ? 'rich' : chapter.docType === 'plain' ? 'plain' : 'markdown';
  const label = docTypeLabel(kind);
  const safe = kind === 'rich' && chapter.html ? sanitizeRichHtml(chapter.html) : '';
  els.editorShell.innerHTML = safe
    ? `<article class="rich-readonly-view" tabindex="0" aria-label="富文本原稿只读预览">${safe}</article>`
    : `<article class="rich-readonly-view" tabindex="0" aria-label="${esc(label)}原稿只读预览"><div class="rich-fallback-plain"><pre>${esc(chapter.content || '（这一章还没有正文）')}</pre></div></article>`;
  if (!els.editorToolbar) return;
  const reason = String(fallback.reason || '');
  const missing = reason.startsWith('editor-plugin-missing');
  const heading = reason === 'rich-editor-disabled'
    ? '只读保护 · 富文本编辑器已在界面偏好中停用'
    : missing ? `只读保护 · ${esc(label)}编辑器插件未启用`
    : reason === 'editor-runtime-error' ? `只读保护 · ${esc(label)}编辑器暂时无法启动`
    : `只读保护 · 没有可用的${esc(label)}编辑器`;
  const detail = reason === 'editor-runtime-error'
    ? `编辑器初始化失败（${esc(fallback.message || '未知错误')}）。这里保留服务端已保存的原稿，可继续查看与导出；修复后重新打开本章即可恢复编辑。`
    : `这里显示服务端已保存的原稿，可继续查看与导出；不会用其他格式覆盖原稿。`;
  const htmlButton = kind === 'rich'
    ? `<button type="button" class="btn btn-outline btn-sm" data-rich-fallback-export="html" ${chapter.html ? '' : 'disabled title="这份旧稿没有排版缓存，可改用纯文本导出"'}>导出排版 HTML</button>`
    : '';
  els.editorToolbar.innerHTML = '<div class="rich-fallback-bar"><div class="rich-fallback-copy"><strong>' + heading + '</strong><span>' + detail + '</span></div><div class="rich-fallback-actions">' + htmlButton + '<button type="button" class="btn btn-outline btn-sm" data-rich-fallback-export="text">导出纯文本</button><button type="button" class="btn btn-primary btn-sm" data-rich-fallback-settings>' + (missing ? '前往插件管理' : '重新启用编辑器') + '</button></div></div>';
}
function exportRichFallback(format) {
  const chapter = state.chapter; if (!chapter || !state.editorFallback) return;
  const title = chapter.title || '未命名章节';
  const blob = format === 'html'
    ? new Blob([`<!DOCTYPE html>\n<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>body{max-width:780px;margin:48px auto;padding:0 24px;font-family:Georgia,"Noto Serif SC","Songti SC",serif;font-size:19px;line-height:1.9;color:#252421;background:#fffaf2}h1,h2,h3{line-height:1.35}blockquote{border-left:3px solid #b55335;margin-left:0;padding-left:18px;color:#5b574f}pre{background:#f2ebdf;padding:14px;border-radius:8px;overflow:auto}code{font-family:ui-monospace,Consolas,monospace}table{border-collapse:collapse;width:100%}td,th{border:1px solid #d9cdbd;padding:8px 10px;text-align:left}img{max-width:100%;height:auto}mark{padding:0 2px}hr{border:0;border-top:1px solid #d9cdbd;margin:28px 0}</style></head><body>${sanitizeRichHtml(chapter.html || '')}</body></html>`], { type: 'text/html;charset=utf-8' })
    : new Blob([chapter.content || ''], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob); const link = document.createElement('a');
  link.href = url; link.download = `${String(title).replace(/[\\/:*?"<>|]/g, '_')}.${format === 'html' ? 'html' : 'txt'}`;
  document.body.appendChild(link); link.click(); link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  notify(format === 'html' ? '已导出富文本排版 HTML（原稿保持不变）。' : '已导出纯文本副本（原稿保持不变）。', { type: 'success' });
}
let chapterNavigation = null;

function destroyEditor({ preserveNavigation = false } = {}) {
  if (!preserveNavigation) chapterNavigation = null;
  const runtime = state.editorRuntime;
  rememberWritingPosition();
  clearTimeout(state.editor?.save?.timer);
  state.extra.startingEditor = null;
  teardownInspector();
  state.editorRuntime = null; state.editor = null; state.editorFallback = null; state.editorReadOnly = false; state.peers = [];
  if (els.editorToolbar) els.editorToolbar.innerHTML = ''; if (els.editorShell) els.editorShell.innerHTML = '';
  if (els.peerBar) els.peerBar.innerHTML = ''; if (els.outlinePanel) els.outlinePanel.innerHTML = '';
  return disposeEditorRuntime(runtime);
}

function disposeEditorRuntime(runtime) {
  try { return Promise.resolve(runtime?.destroy()).catch(console.error); }
  catch (error) { console.error(error); return Promise.resolve(); }
}

async function confirmEditorDeparture(current) {
  const editor = state.editor;
  if (!state.editorRuntime || state.access?.canWrite === false) return true;
  const saved = await saveCurrent({ silent: true }).catch(() => false);
  if (!current() || state.editor !== editor) return false;
  if (saved) return true;
  const status = els.syncStatus?.textContent;
  notify(status === '本机草稿待同步'
    ? '草稿已存到本机。恢复连接并同步后，再离开当前章节。'
    : '保存尚未确认，已保留当前章节。请重试保存。', { type: 'error' });
  return false;
}

async function openChapter(bookId, chapterId, options = {}) {
  if (!chapterId) return false;
  const navigation = {};
  chapterNavigation = navigation;
  const current = () => chapterNavigation === navigation && !state.extra.authReloading;
  if (state.activeChapterId === chapterId && state.chapter && state.editorRuntime && !options.force) {
    state.currentBookId = state.chapter.bookId || bookId; state.activePluginView = null;
    renderPluginView(); renderSidebar(); renderWelcome(); updateChrome();
    return true;
  }

  let runtime = null;
  let committed = false;
  try {
    const [{ chapter: detail }, { books }] = await Promise.all([
      api.get(`/api/chapters/${encodeURIComponent(chapterId)}`), api.get('/api/library')
    ]);
    if (!current()) return false;
    const book = books.find(item => item.id === bookId && item.chapters.some(chapter => chapter.id === chapterId))
      || books.find(item => item.chapters.some(chapter => chapter.id === chapterId));
    if (!book || !detail) throw new Error('找不到目标章节，或你已经没有访问权限。');

    const provider = editorProviderFor(detail.docType);
    const fingerprint = currentEditorProviderFingerprint(detail.docType);
    const readOnly = detail.access?.canWrite === false;
    const session = {
      readOnly, connection: navigator.onLine === false ? 'offline' : 'connecting',
      revision: 0, titleRevision: 0, serverRevision: -1, localRevision: -1, saving: null, failed: false
    };
    const mount = els.editor.cloneNode(false);
    const active = () => state.editor?.mount === mount;
    let terminal = null;
    let peers = [];
    let fallback = provider ? null : {
      chapterId, docType: detail.docType,
      reason: detail.docType === 'rich' && state.prefs.richEditorEnabled === false ? 'rich-editor-disabled' : `editor-plugin-missing:${detail.docType}`
    };

    if (provider) {
      state.extra.startingEditor = navigation;
      navigation.pluginId = provider.pluginId;
      try {
        runtime = await provider.create({
          chapter: detail, mount, user: state.user, readOnly,
          cacheScope: editorCacheScope(),
          desktop: state.bootstrap?.desktop === true,
          contributions: {
            getSelectionActions: () => [{ key: 'ling:chapter-comment', label: '批注', allowReadOnly: true,
              run: ({ text }) => openChapterComments(text) }, ...(state.pluginHost?.getEditorSelectionActions?.() || [])],
            getSlashCommands: () => state.pluginHost?.getEditorSlashCommands?.() || [],
            getEditorBlocks: () => state.pluginHost?.getEditorBlocks?.() || [],
            app: () => pluginAppFacade(),
            onError: (message) => { if (active()) notify(message, { type: 'error' }); }
          },
          onStatus(status) {
            if (!active() && !current()) return;
            const name = typeof status === 'string' ? status : status?.status;
            if (['reset-required', 'auth-required', 'access-revoked', 'access-downgraded'].includes(name)) {
              terminal = status;
              if (!active()) return;
              if (name !== 'reset-required') { handleSessionInvalid(status.reason || '登录状态或章节权限已变更。'); return; }
              if (state.extra.resetReloading === chapterId) return;
              state.extra.resetReloading = chapterId;
              void (async () => {
                try {
                  await destroyEditor();
                  await clearChapterOfflineCache(chapterId);
                  notify(status.reason || '章节已在别处更新，正在重新载入…', { type: 'info' });
                  await openChapter(book.id, chapterId, { force: true });
                } catch (error) { notify(`章节重新载入失败：${getErrorMessage(error)}`, { type: 'error' }); }
                finally { state.extra.resetReloading = null; }
              })();
              return;
            }
            session.connection = name === 'disconnected' ? 'offline' : 'connecting';
            if (!active()) return;
            renderChapterSaveState(session);
            if (session.connection === 'offline' && session.revision > session.serverRevision) scheduleChapterSave(session);
          },
          onSync() {
            if (!active() && !current()) return;
            session.connection = 'ready';
            if (active()) {
              restoreWritingPosition(chapterId, runtime);
              renderChapterSaveState(session);
              scheduleChapterSave(session);
            }
          },
          onChange() {
            session.revision += 1;
            session.failed = false;
            if (active()) { renderChapterSaveState(session); scheduleChapterSave(session); }
          },
          onPeers(next) {
            peers = next;
            if (active()) { state.peers = next; renderPeers(next); }
          },
          onError(message) { if (active()) notify(message, { type: 'info', duration: 4200 }); }
        });
      } catch (error) {
        if (!current()) return false;
        if (state.editorRuntime) throw error;
        fallback = { chapterId, docType: detail.docType, reason: 'editor-runtime-error', message: getErrorMessage(error) };
      }
      if (!current()) return false;
      if (terminal) throw new Error(terminal.reason || '目标章节的连接或权限发生变化，请重新打开。');
      if (currentEditorProviderFingerprint(detail.docType) !== fingerprint) throw new Error('编辑器插件已变化，请重新打开章节。');
    }
    if (!await confirmEditorDeparture(current) || !current()) return false;
    if (terminal) throw new Error(terminal.reason || '目标章节的连接或权限发生变化，请重新打开。');
    if (provider && currentEditorProviderFingerprint(detail.docType) !== fingerprint) throw new Error('编辑器插件已变化，请重新打开章节。');

    // Commit only after the target and the outgoing editor are both ready.
    void destroyEditor({ preserveNavigation: true });
    closeDrawer();
    state.books = books; state.currentBookId = book.id; state.activeChapterId = chapterId; state.chapter = detail;
    state.access = { role: detail.access?.role || book.role, canWrite: !readOnly };
    state.editorFallback = fallback; state.editorReadOnly = readOnly || Boolean(fallback);
    state.activePluginView = null; state.lastSavedAt = detail.updatedAt || null; state.peers = peers; state.checkedChapters = new Set();
    trackShelfBook(book.id);
    try {
      localStorage.setItem('ling.lastBook', book.id);
      localStorage.setItem('ling.lastPlace', JSON.stringify({ bookId: book.id, chapterId }));
    } catch { /* local navigation preferences are optional */ }
    if (runtime && !fallback) {
      state.editorRuntime = runtime;
      state.editor = { runtime, readOnly, chapterId, pluginId: provider.pluginId, mount, save: session };
      els.editor = mount;
      els.editorShell.replaceChildren(mount);
    }
    committed = true;
    renderSidebar(); renderWelcome(); renderPluginView(); updateChrome();
    if (fallback) {
      renderRichReadonlyFallback();
      setSaveState('只读保护', 'readonly');
    } else {
      renderEditorToolbar();
      renderPeers(peers);
      renderChapterSaveState(session);
      restoreWritingPosition(chapterId, runtime);
      if (session.connection === 'ready' || session.revision > 0) scheduleChapterSave(session);
    }
    if (state.outlineOpen) void toggleOutlinePanel(true).catch(console.error);
    emitAppEvent('chapter:opened', { bookId: book.id, chapterId, readOnly: state.editorReadOnly, reason: fallback?.reason, resume: options.resume === true });
    return true;
  } catch (error) {
    if (current()) notify(`无法打开章节：${getErrorMessage(error)}`, { type: 'error' });
    return false;
  } finally {
    if (!committed) void disposeEditorRuntime(runtime);
    if (state.extra.startingEditor === navigation) state.extra.startingEditor = null;
    if (chapterNavigation === navigation) chapterNavigation = null;
  }
}

async function showWelcome() {
  const navigation = {};
  chapterNavigation = navigation;
  const current = () => chapterNavigation === navigation && !state.extra.authReloading;
  if (!await confirmEditorDeparture(current) || !current()) return false;
  void destroyEditor(); state.activeChapterId = null; state.chapter = null; state.access = null;
  state.activePluginView = null;
  renderSidebar(); renderWelcome(); renderPluginView(); updateChrome();
  setSaveState(state.connection === 'connected' ? '在线' : '离线', state.connection === 'connected' ? 'saved' : 'offline');
  return true;
}

async function saveCurrent(options = {}) {
  if (state.editorFallback) return true;
  if (!state.chapter || !state.editorRuntime) return false;
  if (state.access?.canWrite === false) return true;
  const { runtime, save: session } = state.editor;
  clearTimeout(session.timer);
  let task = session.saving;
  if (!task) {
    const revision = session.revision;
    const titleRevision = session.titleRevision;
    const chapter = state.chapter;
    task = (async () => {
      const [bodySaved, titleSaved] = await Promise.all([
        Promise.resolve().then(() => runtime.flush(2600)).catch(() => false),
        saveTitle(chapter, session)
      ]);
      session.titleFailed = !titleSaved;
      if (bodySaved) {
        session.serverRevision = revision;
        if (state.editor?.save === session) state.lastSavedAt = nowIso();
      } else if (session.localRevision < revision && typeof runtime.flushLocal === 'function') {
        const stored = await Promise.resolve().then(() => runtime.flushLocal()).catch(() => false);
        if (stored) session.localRevision = revision;
      }
      session.failed = !bodySaved && (session.connection !== 'offline' || session.localRevision < revision);
      return { saved: bodySaved && titleSaved, revision, titleRevision };
    })();
    session.saving = task;
    renderChapterSaveState(session);
  }
  const { saved, revision, titleRevision } = await task;
  if (session.saving === task) session.saving = null;
  if (state.editor?.save !== session) return false;
  const currentRevisionSaved = saved && session.serverRevision === session.revision && !session.titleDirty;
  renderChapterSaveState(session);
  if (revision !== session.revision || titleRevision !== session.titleRevision) scheduleChapterSave(session);
  if (!currentRevisionSaved && !options.silent && session.localRevision < session.revision) {
    notify('保存未确认。请保留当前页面并重试保存。', { type: 'error' });
  }
  return currentRevisionSaved;
}
function insertIntoEditor(text, options = {}) {
  if (!state.editorRuntime || state.access?.canWrite === false) return false;
  const value = String(text ?? ''); if (!value) return false;
  try { const result = state.editorRuntime.insertText(value, options); state.editorRuntime.focus?.(); return result !== false; } catch (error) { notify(getErrorMessage(error), { type: 'error' }); return false; }
}
async function saveTitle(chapter, session) {
  if (!session.titleDirty || state.editor?.save !== session) return true;
  const title = els.chapterTitle.value.trim();
  if (!title || title === chapter.title) {
    session.titleDirty = false;
    els.chapterTitle.value = chapter.title;
    return true;
  }
  try {
    const result = await api.patch(`/api/chapters/${encodeURIComponent(chapter.id)}`, { title });
    if (state.editor?.save !== session) return false;
    chapter.title = result?.chapter?.title || title;
    session.titleDirty = els.chapterTitle.value.trim() !== title;
    const metadata = activeChapterMeta();
    if (metadata) metadata.title = chapter.title;
    renderSidebar(); updateChrome();
    return true;
  } catch { return false; }
}

let toolbarTick = null;
function renderEditorToolbar() {
  const runtime = state.editorRuntime;
  if (!els.editorToolbar) return;
  if (!runtime) { if (state.editorFallback) renderRichReadonlyFallback(); else els.editorToolbar.innerHTML = ''; return; }
  const P = state.prefs; const hidden = new Set(P.toolbarHidden || []);
  const spec = runtime.toolbarSpec().filter(Boolean); const order = P.toolbarOrder || [];
  const sorted = order.length ? [...spec].sort((a, b) => { const ai = order.indexOf(a[0]); const bi = order.indexOf(b[0]); return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi); }) : spec;
  const buttons = sorted.filter(([name]) => !hidden.has(name)).map(([name, label, title]) => `<button class="tool-btn" type="button" data-tool="${esc(name)}" title="${esc(title || TOOLBAR_META[name]?.[0] || name)}" aria-label="${esc(title || TOOLBAR_META[name]?.[0] || name)}" ${state.editorReadOnly ? 'disabled' : ''}>${esc(label)}</button>`);
  const pluginActions = (state.pluginHost?.slots?.editorActions || []).filter((action) => {
    const types = action.docTypes || ['plain', 'markdown', 'rich']; return action.location !== 'chapter-menu' && types.includes(runtime.type) && !hidden.has(`plugin:${action.pluginId}:${action.id}`);
  });
  const extra = pluginActions.map((action) => `<button class="tool-btn plugin-tool-btn" type="button" data-editor-plugin="${esc(`${action.pluginId}:${action.id}`)}" title="${esc(action.title || action.label)}" ${state.editorReadOnly && !action.allowReadOnly ? 'disabled' : ''}>${esc(action.label)}</button>`).join('');
  els.editorToolbar.innerHTML = buttons.join('') + (extra ? `<span class="toolbar-divider" aria-hidden="true"></span>${extra}` : '') + '<span class="toolbar-spacer" aria-hidden="true"></span>';
  if (!state.editorReadOnly) {
    const order2 = order.length ? sorted.filter(([name]) => !hidden.has(name)).map(([name]) => name) : null;
    updateToolbarActive(order2);
    if (!toolbarTick) toolbarTick = setInterval(() => { if (state.editorRuntime) updateToolbarActive(); }, 450);
  }
}
function updateToolbarActive() {
  if (!state.editorRuntime || !els.editorToolbar) return;
  const active = state.editorRuntime.activeStates?.() || {};
  for (const button of $$('.tool-btn[data-tool]', els.editorToolbar)) button.classList.toggle('is-active', Boolean(active[button.dataset.tool]));
}
function runEditorTool(tool) {
  if (!state.editorRuntime || state.editorReadOnly) return;
  let value;
  if (['link', 'image'].includes(tool)) {
    value = window.prompt(tool === 'link' ? '输入链接地址（留空则移除选区链接）' : '输入图片地址', 'https://'); if (value === null) return;
    if (tool === 'image' && !value.trim()) return;
  } else if (tool === 'color') {
    value = window.prompt('输入文字颜色（如 #b23a1f）；留空恢复默认', '#b23a1f'); if (value === null) return;
  } else if (tool === 'font') {
    value = window.prompt('输入字体名称，例如 黑体、KaiTi 或 Georgia；留空恢复默认', 'Kaiti SC'); if (value === null) return;
  } else if (tool === 'fontSize') {
    value = window.prompt('输入所选文字的字号（12–48 px 整数）；留空恢复默认', '20'); if (value === null) return;
    if (String(value).trim() === '') value = '';
    else { const size = Number(value); if (!Number.isInteger(size) || size < 12 || size > 48) { notify('字号请输入 12 到 48 的整数。', { type: 'error' }); return; } value = `${size}px`; }
  }
  try { state.editorRuntime.runCommand(tool, value); setTimeout(updateToolbarActive, 20); }
  catch (error) { notify(getErrorMessage(error), { type: 'error' }); }
}
function renderPeers(peers) {
  if (!els.peerBar) return;
  if (!peers || !peers.length) { els.peerBar.hidden = true; els.peerBar.innerHTML = ''; return; }
  els.peerBar.hidden = false;
  els.peerBar.innerHTML = `<span class="peer-caption">此刻同在这一章</span>${peers.map((peer) => `<span class="peer-chip" title="在线成员 ${esc(peer.name)}"><span class="peer-avatar" style="background:${esc(peer.color || '#c15f3c')}">${esc([...String(peer.name || '作')][0])}</span>${esc(peer.name)}</span>`).join('')}`;
  if (state.modalOpen && state.modalKind === 'members') debounce(() => renderMembersModalBody().catch(() => {}), 100)();
}

async function toggleOutlinePanel(force) {
  if (!state.chapter || !activeBook()) { state.outlineOpen = false; els.outlinePanel.hidden = true; return; }
  const want = force === undefined ? !state.outlineOpen : Boolean(force);
  if (want && isMobileViewport() && state.sidebarOpen) { state.sidebarOpen = false; if (els.mobileScrim) els.mobileScrim.hidden = true; els.appView?.classList.remove('sidebar-open'); }
  if (want && state.activeInspectorKey) { state.activeInspectorKey = null; syncInspectorMount(); }
  state.outlineOpen = want; if (!want) { els.outlinePanel.hidden = true; return; }
  const { book } = await api.get(`/api/books/${encodeURIComponent(state.currentBookId)}`);
  const existing = state.books.find((item) => item.id === book.id); if (existing) Object.assign(existing, book);
  const outline = book.outline || { summary: '', cards: [] };
  state.extra.outlineDraft = { summary: outline.summary || '', cards: (outline.cards || []).map((card) => ({ ...card })) };
  renderOutlinePanel();
}
function renderOutlinePanel() {
  if (!els.outlinePanel) return;
  const book = activeBook(); if (!state.outlineOpen || !book) { els.outlinePanel.hidden = true; return; }
  const draft = state.extra.outlineDraft || { summary: '', cards: [] }; const writable = canEdit(); const chapters = book.chapters || [];
  els.outlinePanel.hidden = false;
  els.outlinePanel.innerHTML = `<div class="outline-card"><div class="outline-head"><div><span class="eyebrow">OUTLINE</span><strong>《${esc(book.title || '未命名书籍')}》大纲</strong></div><div class="outline-head-tools"><button class="outline-board-btn" type="button" data-outline="board" title="以看板查看大纲卡片">看板</button><button class="ghost icon-btn" type="button" data-outline="close" title="收起大纲">✕</button></div></div>
    <label class="field-label">故事梗概<textarea id="outline-summary" rows="3" placeholder="这个故事，关于什么？" ${writable ? '' : 'disabled'}>${esc(draft.summary)}</textarea></label>
    <div class="outline-cards">${draft.cards.map((card, index) => `<div class="outline-item" data-outline-index="${index}"><div class="outline-item-head"><input type="text" data-outline-field="title" value="${esc(card.title || '')}" placeholder="卡片标题（如：第一章的转折）" aria-label="大纲卡片标题" ${writable ? '' : 'disabled'}><select data-outline-field="status" aria-label="卡片状态" ${writable ? '' : 'disabled'}>${[['idea', '灵感'], ['planned', '已规划'], ['writing', '写作中'], ['done', '已完成']].map(([value, label]) => `<option value="${value}" ${card.status === value ? 'selected' : ''}>${label}</option>`).join('')}</select></div><textarea rows="3" data-outline-field="content" placeholder="发生了什么？人物想要什么？" ${writable ? '' : 'disabled'}>${esc(card.content || '')}</textarea><div class="outline-item-foot"><select data-outline-field="chapterId" aria-label="关联章节" ${writable ? '' : 'disabled'}><option value="">不关联章节</option>${chapters.map((chapter) => `<option value="${esc(chapter.id)}" ${card.chapterId === chapter.id ? 'selected' : ''}>${esc(chapter.title || '未命名章节')}</option>`).join('')}</select><div class="outline-item-actions">${card.chapterId && chapters.some((chapter) => chapter.id === card.chapterId) ? `<button class="link-btn" type="button" data-outline="goto" data-chapter-id="${esc(card.chapterId)}">打开章节</button>` : ''}${writable ? '<button class="link-btn danger" type="button" data-outline="remove">删除</button>' : ''}</div></div></div>`).join('') || '<div class="outline-empty">还没有大纲卡片。把想写的情节写下来，故事会慢慢成形。</div>'}</div>
    ${writable ? '<div class="outline-actions"><button class="btn btn-outline btn-sm" type="button" data-outline="add">＋ 添加卡片</button><button class="btn btn-primary btn-sm" type="button" data-outline="save">保存大纲</button></div>' : '<p class="hint-text">只读成员可查看大纲。</p>'}</div>`;
}
function outlineInput(event) {
  const draft = state.extra.outlineDraft; if (!draft) return;
  if (event.target.id === 'outline-summary') { draft.summary = event.target.value; return; }
  const item = event.target.closest('[data-outline-index]'); if (!item) return;
  const card = draft.cards[Number(item.dataset.outlineIndex)]; if (!card) return;
  const field = event.target.dataset.outlineField; if (field) card[field] = event.target.value;
}
async function saveOutlineDraft() {
  if (!canEdit() || !activeBook()) return;
  const draft = state.extra.outlineDraft; const bookId = state.currentBookId;
  try {
    const result = await api.put(`/api/books/${encodeURIComponent(bookId)}/outline`, { summary: draft.summary || '', cards: draft.cards });
    const book = result.book; const existing = state.books.find((item) => item.id === book.id); if (existing) Object.assign(existing, book);
    state.extra.outlineDraft = { summary: book.outline.summary || '', cards: (book.outline.cards || []).map((card) => ({ ...card })) };
    renderOutlinePanel(); renderSidebar(); updateChrome(); if (state.modalOpen && state.modalKind === 'board') renderStoryBoardBody(); notify('大纲已保存。');
  } catch (error) { notify(getErrorMessage(error), { type: 'error' }); }
}

/* ------------------------------ 故事看板：同一份大纲的另一种视角 ------------------------------ */
const OUTLINE_COLUMNS = [
  { id: 'idea', label: '灵感', hint: '先记下来' },
  { id: 'planned', label: '已规划', hint: '准备这样写' },
  { id: 'writing', label: '写作中', hint: '正在落笔' },
  { id: 'done', label: '已完成', hint: '这一段已写完' }
];
let boardDragIndex = null;
function outlineStatusLabel(value) { return OUTLINE_COLUMNS.find((column) => column.id === value)?.label || '灵感'; }
function openStoryBoard() {
  if (!state.chapter || !activeBook()) return;
  if (!state.extra.outlineDraft) { notify('大纲正在加载，请稍候再打开看板。', { type: 'info' }); return; }
  state.modalKind = 'board';
  openModal({ title: `故事看板 · ${activeBook().title || '未命名书籍'}`, body: '<div id="story-board-body"></div>', wide: true, modalClass: 'board-modal', hideActions: true, submitLabel: '' });
  renderStoryBoardBody();
}
function renderStoryBoardBody() {
  const host = els.modalBody?.querySelector('#story-board-body'); if (!host) return;
  const book = activeBook(); const draft = state.extra.outlineDraft; if (!book || !draft) return;
  const writable = canEdit(); const cards = draft.cards || []; const chapters = book.chapters || [];
  const chapterTitle = (id) => chapters.find((chapter) => chapter.id === id)?.title || '';
  host.innerHTML = `<div class="story-board-intro"><p>${writable ? '拖动卡片到另一列，或用卡片底部的「移到」菜单；每次移动都会自动保存。' : '只读查看：这里显示《' + esc(book.title || '未命名书籍') + '》当前保存的看板分组。'}</p>${writable ? '<button class="btn btn-outline btn-sm" type="button" data-board-action="add">＋ 新卡片</button>' : ''}</div>
    <div class="story-board" role="list" aria-label="《${esc(book.title || '未命名书籍')}》故事看板">${OUTLINE_COLUMNS.map((column) => {
      const entries = cards.map((card, index) => ({ card, index })).filter(({ card }) => (OUTLINE_COLUMNS.some((item) => item.id === card.status) ? card.status : 'idea') === column.id);
      return `<section class="board-column board-col-${column.id}" data-board-status="${column.id}" aria-label="${column.label}列"><header class="board-column-head"><span class="board-column-title">${column.label}</span><span class="board-count">${entries.length}</span></header><p class="board-column-hint">${column.hint}</p><div class="board-cards">${entries.map(({ card, index }) => {
        const linkedTitle = card.chapterId ? chapterTitle(card.chapterId) : '';
        return `<article class="board-card" role="listitem" data-board-index="${index}" ${writable ? 'draggable="true"' : ''}><div class="board-card-top"><strong>${esc(card.title || '未命名卡片')}</strong><button class="link-btn board-card-edit" type="button" data-board-action="edit" data-board-index="${index}" title="回到大纲编辑这张卡片">${writable ? '编辑' : '查看'}</button></div><p class="board-card-content">${esc(card.content || '还没有填写内容。')}</p>${linkedTitle ? `<div class="board-card-chapter"><span>关联章节</span><button class="link-btn" type="button" data-board-action="goto" data-chapter-id="${esc(card.chapterId)}">${esc(linkedTitle)}</button></div>` : ''}${writable ? `<label class="board-card-move"><span>移到</span><select data-board-move="${index}" aria-label="移动「${esc(card.title || '未命名卡片')}」到另一列">${OUTLINE_COLUMNS.map((item) => `<option value="${item.id}" ${item.id === column.id ? 'selected' : ''}>${item.label}</option>`).join('')}</select></label>` : ''}</article>`;
      }).join('') || `<div class="board-column-empty">${column.id === 'idea' && writable ? '想到什么，先放到这里。' : '暂时没有卡片'}</div>`}</div></section>`;
    }).join('')}</div><p class="story-board-foot">共 ${cards.length} 张卡片。卡片正文、关联章节和删除操作请回到大纲面板；看板只调整它们所在的列。</p>`;
  host.onclick = async (event) => {
    const button = event.target.closest('[data-board-action]'); if (!button) return;
    const action = button.dataset.boardAction; const draftNow = state.extra.outlineDraft; if (!draftNow) return;
    if (action === 'edit') {
      const index = Number(button.dataset.boardIndex); closeModal(); renderOutlinePanel();
      if (isMobileViewport() && !state.outlineOpen) { await toggleOutlinePanel(true); }
      const input = els.outlinePanel?.querySelector(`.outline-item[data-outline-index="${index}"] input[data-outline-field="title"]`);
      if (input) { input.scrollIntoView({ block: 'center', behavior: 'smooth' }); input.focus(); input.select(); }
      return;
    }
    if (action === 'goto') {
      const chapterId = button.dataset.chapterId; if (!chapterId) return;
      await saveOutlineDraft(); closeModal(); await openChapter(state.currentBookId, chapterId);
      return;
    }
    if (action === 'add') {
      if (!canEdit()) return;
      draftNow.cards.push({ title: '', content: '', status: 'idea', chapterId: '' });
      closeModal(); renderOutlinePanel(); notify('已添加一张灵感卡片，填好标题后记得点击「保存大纲」。', { type: 'info' });
      const input = els.outlinePanel?.querySelector(`.outline-item[data-outline-index="${draftNow.cards.length - 1}"] input[data-outline-field="title"]`); if (input) input.focus();
    }
  };
  host.onchange = async (event) => {
    const select = event.target.closest('[data-board-move]'); if (!select || !canEdit()) return;
    const card = state.extra.outlineDraft?.cards?.[Number(select.dataset.boardMove)]; if (!card || card.status === select.value) return;
    card.status = select.value; renderStoryBoardBody(); await saveOutlineDraft();
  };
  host.ondragstart = (event) => {
    const card = event.target.closest('.board-card'); if (!card || !canEdit()) return;
    boardDragIndex = Number(card.dataset.boardIndex); card.classList.add('is-dragging'); event.dataTransfer.effectAllowed = 'move'; try { event.dataTransfer.setData('text/plain', String(boardDragIndex)); } catch { /* ignore */ }
  };
  host.ondragend = () => { boardDragIndex = null; host.querySelectorAll('.board-card.is-dragging').forEach((node) => node.classList.remove('is-dragging')); host.querySelectorAll('.board-column.is-drop-target').forEach((node) => node.classList.remove('is-drop-target')); };
  host.ondragover = (event) => {
    const column = event.target.closest('[data-board-status]'); if (!column || boardDragIndex === null || !canEdit()) return;
    event.preventDefault(); try { event.dataTransfer.dropEffect = 'move'; } catch { /* ignore */ }
    host.querySelectorAll('.board-column.is-drop-target').forEach((node) => { if (node !== column) node.classList.remove('is-drop-target'); }); column.classList.add('is-drop-target');
  };
  host.ondrop = async (event) => {
    const column = event.target.closest('[data-board-status]'); if (!column || boardDragIndex === null || !canEdit()) return;
    event.preventDefault(); const index = boardDragIndex; boardDragIndex = null; const card = state.extra.outlineDraft?.cards?.[index]; const status = column.dataset.boardStatus;
    if (!card || card.status === status) { renderStoryBoardBody(); return; }
    card.status = status; renderStoryBoardBody(); await saveOutlineDraft();
  };
}

function cleanupPanelMounts() {
  state.extra.drawerPanel = null;
  for (const cleanup of (state.panelCleanups || []).splice(0).reverse()) { try { cleanup(); } catch (error) { console.error(error); } }
}
function setDrawerTab(tab) {
  state.drawerTab = tab === 'plugins' ? 'plugins' : 'tools';
  state.drawerPanelKey = null;
  els.drawerBody.scrollTop = 0;
  renderDrawer();
  focusDrawerTab();
}
function focusDrawerTab() {
  $('.drawer-tab.is-active', els.drawer)?.focus({ preventScroll: true });
}
function openDrawer(tab = 'tools', panelKey = null) {
  if (!state.user) return;
  if (panelKey && openPreferredInspector(state.pluginHost?.getPanels?.().find(panel => panel.key === panelKey))) return;
  if (!state.drawerOpen) {
    state.extra.drawerOpener = document.activeElement;
    state.extra.drawerDirectoryScroll = 0;
  }
  state.drawerOpen = true;
  state.drawerTab = !panelKey && tab === 'plugins' ? 'plugins' : 'tools';
  state.drawerPanelKey = panelKey;
  els.drawer.inert = false;
  els.appView.inert = true;
  id('extensions-btn')?.setAttribute('aria-expanded', 'true');
  els.drawerMask.hidden = false; els.drawer.classList.add('is-open'); els.drawer.setAttribute('aria-hidden', 'false');
  renderDrawer();
  const initial = $('[data-tool-detail-title]', els.drawerBody)
    || (!isMobileViewport() && $('[data-catalog-filter="query"]', els.drawerBody));
  if (initial) initial.focus({ preventScroll: true });
  else focusDrawerTab();
  emitAppEvent('state:changed', getStateForPlugins());
}
function closeDrawer({ restoreFocus = false } = {}) {
  if (!state.drawerOpen && els.drawer && !els.drawer.classList.contains('is-open')) return;
  const opener = state.extra.drawerOpener;
  state.extra.drawerOpener = null;
  state.drawerOpen = false; cleanupPanelMounts();
  state.drawerPanelKey = null;
  els.appView.inert = state.modalOpen;
  if (els.drawer) els.drawer.inert = true;
  els.drawer?.classList.remove('is-open'); els.drawer?.setAttribute('aria-hidden', 'true');
  id('extensions-btn')?.setAttribute('aria-expanded', 'false');
  if (els.drawerMask) { clearTimeout(state.drawerMaskTimer); state.drawerMaskTimer = setTimeout(() => { if (!state.drawerOpen) els.drawerMask.hidden = true; }, 230); }
  if (restoreFocus) {
    const target = opener !== document.body && opener?.isConnected && opener.getClientRects?.().length ? opener : id('extensions-btn');
    target?.focus?.({ preventScroll: true });
  }
  emitAppEvent('state:changed', getStateForPlugins());
}
// 插件面板历史上用名称（target / download）声明图标；新版入口不携带旧版 SVG sprite，
// 因此在这里内嵌这两枚线性图标，其他未知名称或 Unicode 符号按原文显示。
const PLUGIN_ICON_SVG = {
  target: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/></svg>',
  download: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/></svg>'
};
function pluginIcon(icon, fallback = '✦') {
  const name = String(icon || '').trim();
  if (PLUGIN_ICON_SVG[name]) return PLUGIN_ICON_SVG[name];
  if (!name || /^[a-z][a-z0-9-]*$/i.test(name)) return `<span aria-hidden="true">${esc(fallback)}</span>`;
  return esc(name);
}
const extensionFilters = { tools: {}, plugins: {} };
const extensionStatuses = [['', '全部状态'], ['active', '运行中'], ['disabled', '已停用'], ['error', '有异常']];

function catalogControls(items, filters, management = false) {
  const tags = extensionTags(items);
  const tag = tags.includes(filters.tag) ? filters.tag : '';
  filters.tag = tag;
  const preferred = ['写作效率', '灵感素材', '专注', '协作', '导出'];
  const ordered = [...preferred.filter(value => tags.includes(value)), ...tags.filter(value => !preferred.includes(value))];
  const chip = value => `<button type="button" class="extension-chip" data-catalog-tag="${esc(value)}" aria-pressed="${value === tag}">${esc(value || '全部')}</button>`;
  return `<div class="extension-filters">
    <label>${management ? '搜索插件' : '搜索工具'}<input type="search" data-catalog-filter="query" placeholder="名称、标签或关键词" value="${esc(filters.query || '')}"></label>
    ${management ? `<label>状态<select data-catalog-filter="status">${extensionStatuses.map(([value, label]) => `<option value="${value}" ${value === (filters.status || '') ? 'selected' : ''}>${label}</option>`).join('')}</select></label>` : ''}
    <label>排序<select data-catalog-filter="sort">${extensionSorts.filter(([value]) => management || value !== 'enabled').map(([value, label]) => `<option value="${value}" ${value === (filters.sort || 'default') ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
    <button type="button" class="btn btn-outline btn-sm" data-catalog-reset>清除筛选</button>
    <div class="extension-tag-picker" role="group" aria-label="功能标签">${['', ...ordered.slice(0, 5)].map(chip).join('')}</div>
    ${ordered.length > 5 ? `<details class="extension-more-tags" ${ordered.indexOf(tag) >= 5 ? 'open' : ''}><summary>更多标签</summary><div class="extension-tag-picker">${ordered.slice(5).map(chip).join('')}</div></details>` : ''}
    <small data-catalog-count role="status"></small>
  </div>`;
}

function catalogBadges(item) {
  return `<div class="extension-tags">${catalogTags(item).map(tag => `<span>${esc(tag)}</span>`).join('')}</div>`;
}

function bindCatalog(items, filters) {
  const root = els.drawerBody;
  const list = $('[data-catalog-list]', root);
  if (!list) return;
  const cards = new Map([...list.children].map(node => [node.dataset.catalogKey, node]));
  const controls = $$('[data-catalog-filter]', root);
  const chips = $$('[data-catalog-tag]', root);
  const refresh = () => {
    const results = filterExtensions(items, filters);
    const shown = new Set(results.map(item => item.key || item.id));
    for (const [key, card] of cards) card.hidden = !shown.has(key);
    results.forEach((item, index) => {
      const card = cards.get(item.key || item.id);
      const next = list.children[index];
      if (card !== next) list.insertBefore(card, next || null);
    });
    $('[data-catalog-count]', root).textContent = `显示 ${results.length} / ${items.length} 项`;
    $('[data-catalog-empty]', root).hidden = results.length > 0;
    for (const chip of chips) chip.setAttribute('aria-pressed', String(chip.dataset.catalogTag === filters.tag));
  };
  for (const control of controls) control.addEventListener(control.tagName === 'SELECT' ? 'change' : 'input', () => {
    filters[control.dataset.catalogFilter] = control.value;
    refresh();
  });
  for (const chip of chips) chip.onclick = () => { filters.tag = chip.dataset.catalogTag; refresh(); };
  $('[data-catalog-reset]', root).onclick = () => {
    Object.assign(filters, { query: '', tag: '', sort: 'default', status: '' });
    for (const control of controls) control.value = filters[control.dataset.catalogFilter];
    refresh();
  };
  refresh();
}

function renderDrawer() {
  if (!state.drawerOpen || !els.drawerBody) return;
  for (const tab of $$('.drawer-tab', els.drawer)) {
    const active = tab.dataset.tab === state.drawerTab;
    tab.classList.toggle('is-active', active);
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
    if (active) els.drawerBody.setAttribute('aria-labelledby', tab.id);
  }
  if (state.drawerTab === 'plugins') {
    cleanupPanelMounts();
    renderPluginManager();
    return;
  }
  const panel = (state.pluginHost?.getPanels?.() || []).find(item => item.key === state.drawerPanelKey);
  if (panel && state.extra.drawerPanel === panel) return;
  const returnFocus = els.drawerBody.contains(document.activeElement);
  cleanupPanelMounts();
  if (panel) {
    renderDrawerTool(panel);
    if (returnFocus) $('[data-tool-detail-title]', els.drawerBody)?.focus({ preventScroll: true });
  } else {
    state.drawerPanelKey = null;
    renderDrawerDirectory();
    if (returnFocus && !els.drawerBody.contains(document.activeElement)) {
      ($('[data-catalog-filter="query"]', els.drawerBody) || $('.drawer-tab.is-active', els.drawer))?.focus({ preventScroll: true });
    }
  }
}

function drawerTools() {
  const host = state.pluginHost;
  const items = [];
  const add = (item, kind, name, description, icon, keywords = []) => {
    const plugin = state.plugins.find(entry => entry.id === item.pluginId);
    items.push({ ...plugin, id: item.pluginId, pluginName: plugin?.name, key: `${kind}:${item.key}`, item, kind, name, description, icon, keywords });
  };
  for (const panel of host?.getPanels?.() || []) add(panel, 'panel', panel.title, panel.description, panel.icon);
  for (const view of host?.getViews?.() || []) add(view, 'view', view.title, view.description, view.icon);
  for (const command of host?.getCommands?.() || []) {
    if (command.showInTools !== true) continue;
    try {
      if (command.availableInTools?.(getStateForPlugins()) === false) continue;
      add(command, 'command', command.toolTitle || command.title, command.hint, command.icon, command.keywords);
    } catch (error) { console.error('[plugin tool availability]', error); }
  }
  return items;
}

function renderPinnedTools() {
  if (!els.pluginHeaderActions) return;
  els.pluginHeaderActions.querySelectorAll('[data-pinned-tool]').forEach(button => button.remove());
  const tools = drawerTools();
  for (const key of state.prefs.pinnedTools) {
    const tool = tools.find(item => item.key === key);
    if (!tool) continue;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'top-btn plugin-header-btn';
    button.dataset.pinnedTool = key;
    button.title = tool.name;
    button.textContent = tool.name;
    els.pluginHeaderActions.append(button);
  }
}

function togglePinnedTool(key, button) {
  const tools = drawerTools();
  const tool = tools.find(item => item.key === key);
  if (!tool) return;
  const existing = state.prefs.pinnedTools;
  const nextPinned = !existing.includes(key);
  const pinned = nextPinned ? existing.filter(item => tools.some(entry => entry.key === item)) : existing;
  if (nextPinned && pinned.length >= 2) {
    notify('最多固定两个工具。请先取消固定一个工具。', { type: 'info' });
    return;
  }
  commitPreferences({ pinnedTools: nextPinned ? [...pinned, key] : pinned.filter(item => item !== key) });
  renderPinnedTools();
  button.setAttribute('aria-pressed', String(nextPinned));
  button.textContent = nextPinned ? '已固定' : '固定';
}

function openPreferredInspector(panel) {
  const key = panel?.inspectorId && `${panel.pluginId}:${panel.inspectorId}`;
  if (!key || !state.activeChapterId || state.activePluginView || state.focusMode || !getPluginInspectorPanels().some(item => item.key === key)) return false;
  closeDrawer({ restoreFocus: true });
  if (state.activeInspectorKey !== key) void toggleInspectorPanel(key);
  return true;
}

async function openDrawerTool(key, event) {
  const tool = drawerTools().find(item => item.key === key);
  if (!tool) { renderDrawer(); return; }
  if (tool.kind === 'panel') {
    if (openPreferredInspector(tool.item)) return;
    if (!state.drawerOpen) { openDrawer('tools', tool.item.key); return; }
    state.extra.drawerDirectoryScroll = els.drawerBody.scrollTop;
    state.drawerPanelKey = tool.item.key;
    renderDrawer();
    $('[data-tool-detail-title]', els.drawerBody)?.focus({ preventScroll: true });
    return;
  }
  closeDrawer({ restoreFocus: true });
  try {
    if (tool.kind === 'view') await openPluginView(tool.item.key);
    else await tool.item.run({ event, app: pluginAppFacade(), plugin: tool.item.pluginId });
  } catch (error) { notify(getErrorMessage(error), { type: 'error' }); }
}

function returnToDrawerTools() {
  const key = state.drawerPanelKey;
  state.drawerPanelKey = null;
  renderDrawer();
  els.drawerBody.scrollTop = state.extra.drawerDirectoryScroll || 0;
  const card = $(`[data-tool-key="${CSS.escape('panel:' + key)}"]`, els.drawerBody);
  const search = $('[data-catalog-filter="query"]', els.drawerBody);
  const target = card?.getClientRects().length ? card : search;
  if (target) target.focus();
  else focusDrawerTab();
}

function renderDrawerDirectory() {
  const items = drawerTools();
  els.drawerBody.className = 'drawer-body extension-directory';
  if (!items.length) {
    els.drawerBody.innerHTML = '<div class="drawer-empty extension-empty"><strong>还没有可用的工具</strong><p>启用带界面的插件后，即可从这里打开。</p><button class="btn btn-outline btn-sm" type="button" data-drawer-action="open-manager">查看插件管理</button></div>';
    return;
  }
  const filters = extensionFilters.tools;
  els.drawerBody.innerHTML = catalogControls(items, filters) + `<div class="extension-list" data-catalog-list>${items.map(item => `
    <article class="extension-tool-card" data-catalog-key="${esc(item.key)}">
      <button class="extension-tool-card-main" type="button" data-drawer-action="open-tool" data-tool-key="${esc(item.key)}" aria-label="${esc(item.name)}">
        <span class="plugin-icon" aria-hidden="true">${pluginIcon(item.icon)}</span>
        <span class="extension-tool-card-copy"><strong>${esc(item.name)}</strong>${item.description ? `<small>${esc(item.description)}</small>` : ''}</span>
        <span class="extension-tool-card-meta" aria-hidden="true">›</span>
      </button>
      <button class="extension-tool-pin" type="button" data-drawer-action="pin-tool" data-tool-key="${esc(item.key)}" aria-label="固定 ${esc(item.name)}" aria-pressed="${state.prefs.pinnedTools.includes(item.key)}">${state.prefs.pinnedTools.includes(item.key) ? '已固定' : '固定'}</button>
    </article>`).join('')}</div><div class="drawer-empty extension-empty" data-catalog-empty hidden>没有匹配的工具。可以换个关键词，或清除筛选。</div>`;
  bindCatalog(items, filters);
}

function renderDrawerTool(panel) {
  state.extra.drawerPanel = panel;
  els.drawerBody.className = 'drawer-body extension-detail';
  els.drawerBody.innerHTML = `<div class="extension-detail-head">
    <button class="btn btn-outline btn-sm extension-back-btn" type="button" data-drawer-action="back-tools">← 返回工具</button>
    <h3 data-tool-detail-title tabindex="-1">${esc(panel.title)}</h3>
    ${panel.description ? `<p>${esc(panel.description)}</p>` : ''}
    </div><div class="extension-detail-body" data-panel-body></div>`;
  els.drawerBody.scrollTop = 0;
  const body = $('[data-panel-body]', els.drawerBody);
  try {
    const plugin = state.plugins.find(item => item.id === panel.pluginId);
    const result = panel.mount(body, { app: pluginAppFacade(), plugin: { ...plugin, id: panel.pluginId } });
    const cleanup = typeof result === 'function' ? result : result?.dispose?.bind(result);
    if (cleanup) {
      if (state.extra.drawerPanel === panel) state.panelCleanups = [cleanup];
      else cleanup();
    }
  } catch (error) {
    console.error(error);
    body.innerHTML = `<p class="error-text" role="alert">这个面板加载失败：${esc(getErrorMessage(error))}</p><button class="btn btn-outline btn-sm" type="button" data-drawer-action="retry-tool">重试</button>`;
  }
}

function renderPluginManager() {
  els.drawerBody.className = 'drawer-body extension-manager';
  const plugins = state.plugins || [];
  const archived = state.archivedPlugins || [];
  const canManage = isAdmin();
  const focusBefore = document.activeElement;
  const previousToggle = els.drawerBody.contains(focusBefore) ? focusBefore.dataset?.pluginToggle : undefined;
  const caps = (plugin) => {
    const items = []; const c = plugin.capabilities || {};
    if (c.server) items.push('服务端'); if (c.client) items.push('界面'); if (c.routes?.length) items.push(`接口 ${c.routes.length}`); if (c.events?.length) items.push(`事件 ${c.events.length}`);
    if (plugin.clientError) items.push('界面异常'); if (plugin.error) items.push('加载失败');
    return items.map((text) => `<span class="plugin-cap">${esc(text)}</span>`).join('');
  };
  const compatLine = (plugin) => {
    const info = plugin.compat || {}; const ok = plugin.compatibility?.ok !== false;
    return `<p class="plugin-compat${ok ? '' : ' is-bad'}"><span>${ok ? '兼容声明' : '不兼容'}</span> API v${esc(plugin.apiVersion || 1)} · 书稿格式 v${esc(info.formatVersion ?? '?')} · 翎 ≥ ${esc(info.minAppVersion || '0.0.0')}</p>`;
  };
  const historyBlock = (plugin) => {
    const history = Array.isArray(plugin.history) ? plugin.history : [];
    if (history.length <= 1) return '';
    return `<details class="plugin-history"><summary><span>版本快照</span><small>${history.length} 个版本 · 可回滚到旧版</small></summary><div class="plugin-history-list">${history.map((item) => `<div class="plugin-history-row${item.current ? ' is-current' : ''}"><div class="plugin-history-info"><strong>v${esc(item.version || '?')}</strong>${item.current ? '<span class="badge green">当前</span>' : ''}<small>${esc(fmtDateTime(item.savedAt))} · ${esc(String(item.hash || '').slice(0, 10))} · ${Number(item.files || 0)} 个文件</small></div>${item.current ? '' : canManage ? `<button class="btn btn-outline btn-sm" type="button" data-drawer-action="plugin-rollback" data-plugin-id="${esc(plugin.id)}" data-plugin-hash="${esc(item.hash)}">回滚到此版本</button>` : '<span class="badge gray">历史</span>'}</div>`).join('')}</div></details>`;
  };
  const archiveBlock = archived.length ? `<section class="plugin-archived"><div class="plugin-archived-head"><div><span class="eyebrow">ARCHIVE</span><h3>已卸载归档</h3></div><span class="badge gray">${archived.length} 个</span></div><p class="hint-text">源码已移出插件目录并保存为快照；书稿、偏好、插件数据与设置都没有被删除。</p>${archived.map((item) => `<article class="plugin-manage-card plugin-archive-card" data-archived-plugin="${esc(item.id)}"><div class="plugin-manage-top"><div><h3>${esc(item.name)} <small>v${esc(item.version)}</small></h3><p>卸载于 ${esc(fmtDateTime(item.uninstalledAt))} · 归档快照 ${esc(String(item.hash || '').slice(0, 10))}</p></div><span class="badge gray">已卸载</span></div><p class="plugin-archive-note">${item.dataFiles ? `保留了快照源码与 ${Number(item.dataFiles)} 个插件数据文件，恢复后可继续使用。` : '保留了快照源码；你的书稿和插件数据未被改动。'}${Array.isArray(item.history) && item.history.length > 1 ? ` 归档外另有 ${item.history.length - 1} 个历史版本。` : ''}</p>${canManage ? `<div class="plugin-actions"><button class="btn btn-primary btn-sm" type="button" data-drawer-action="plugin-restore" data-plugin-id="${esc(item.id)}">恢复此版本</button><span class="plugin-muted">若插件目录已存在，不会覆盖现有文件</span></div>` : '<p class="plugin-muted">仅管理员可以恢复插件</p>'}</article>`).join('')}</section>` : '';
  els.drawerBody.innerHTML = `<div class="drawer-manage-head"><span>共 ${plugins.length} 个插件 · 已启用 ${plugins.filter((p) => p.enabled).length} 个${archived.length ? ` · 已卸载归档 ${archived.length} 个` : ''}${state.authMode === 'multi' && !canManage ? '（仅管理员可管理）' : ''}</span>${canManage ? '<button class="btn btn-outline btn-sm" type="button" data-drawer-action="reload-plugins">重新加载插件</button>' : ''}</div>
    ${plugins.map((plugin) => `<article class="plugin-manage-card" data-plugin-card="${esc(plugin.id)}"><div class="plugin-manage-top"><div><h3>${esc(plugin.name)} <small>v${esc(plugin.version)} · API v${esc(plugin.apiVersion || 1)}</small></h3><p>${esc(plugin.description || '')}</p></div><label class="switch" title="${canManage ? '启用 / 停用' : '仅管理员可操作'}"><input type="checkbox" data-plugin-toggle="${esc(plugin.id)}" ${plugin.enabled ? 'checked' : ''} ${canManage ? '' : 'disabled'} aria-label="启用插件 ${esc(plugin.name)}"><span></span></label></div>${plugin.error ? `<p class="error-text">${plugin.compatibility?.ok === false ? '不兼容' : '加载失败'}：${esc(plugin.error)}</p>` : ''}${plugin.clientError ? `<p class="error-text">界面脚本异常：${esc(plugin.clientError)}</p>` : ''}<div class="plugin-caps">${caps(plugin)}</div><div class="plugin-meta"><span>${plugin.error ? '不可用' : plugin.active ? '运行中' : plugin.enabled ? '等待重载' : '已停用'}</span><span>作者：${esc(plugin.author || '未知')}</span></div>${compatLine(plugin)}${historyBlock(plugin)}${(plugin.settingsSchema?.length || state.pluginHost?.getSettingsPage?.(plugin.id)) && plugin.active ? `<button class="btn btn-outline btn-sm" type="button" data-drawer-action="plugin-settings" data-plugin-id="${esc(plugin.id)}">插件设置</button>` : ''}${canManage ? `<div class="plugin-actions"><button class="btn btn-outline btn-sm danger" type="button" data-drawer-action="plugin-uninstall" data-plugin-id="${esc(plugin.id)}">卸载插件…</button><span class="plugin-muted">卸载前自动保存源码快照，可恢复</span></div>` : ''}</article>`).join('') || '<div class="drawer-empty"><strong>没有发现插件</strong><p>把插件文件夹放到项目的 plugins/ 目录，再重新加载。</p></div>'}
    ${archiveBlock}
    <p class="hint-text">写一个自己的插件？把文件夹放进 <code>plugins/</code>，用 <code>plugin.json</code> 声明入口即可。详见 <code>docs/PLUGIN_GUIDE.md</code>。</p>`;
  if (plugins.length) {
    const filters = extensionFilters.plugins;
    const controls = document.createElement('div');
    controls.innerHTML = catalogControls(plugins, filters, true);
    const list = document.createElement('div');
    list.className = 'extension-list';
    list.setAttribute('data-catalog-list', '');
    const cards = $$('[data-plugin-card]', els.drawerBody);
    cards[0].before(controls.firstElementChild, list);
    for (const [index, card] of cards.entries()) {
      card.dataset.catalogKey = card.dataset.pluginCard;
      $('.plugin-caps', card).insertAdjacentHTML('beforebegin', catalogBadges(plugins[index]));
      list.appendChild(card);
    }
    list.insertAdjacentHTML('afterend', '<div class="drawer-empty" data-catalog-empty hidden>没有匹配的插件，试试清除筛选。</div>');
    bindCatalog(plugins, filters);
  }
  if (previousToggle) {
    const next = $(`[data-plugin-toggle="${CSS.escape(previousToggle)}"]`, els.drawerBody);
    if (next?.getClientRects().length) next.focus({ preventScroll: true });
    else $('[data-catalog-filter="status"]', els.drawerBody)?.focus({ preventScroll: true });
  }
}
function clearCloudPluginContributions(next = []) {
  state.plugins = []; state.archivedPlugins = [];
  state.pluginHost?.mountSlots(els.pluginHeaderActions, els.pluginStatus);
  if (modalSession?.pluginId) closeModal();
  closePluginMenu(); closeContextMenu();
  if (state.activePluginView) { state.activePluginView = null; renderPluginView(); }
  if (state.activeInspectorKey) { state.activeInspectorKey = null; teardownInspector(); }
  const editorPlugin = state.editor?.pluginId || state.extra.startingEditor?.pluginId;
  if (editorPlugin && state.chapter && !next.some(plugin => plugin.id === editorPlugin && plugin.active && plugin.clientUrl)) {
    void destroyEditor();
    const { docType } = state.chapter;
    state.editorFallback = { chapterId: state.activeChapterId, docType, reason: `editor-plugin-missing:${docType}` };
    state.editorReadOnly = true;
    renderRichReadonlyFallback(); setSaveState('只读保护', 'readonly');
  }
  renderSidebar(); renderWelcome(); updateChrome();
  if (state.editorRuntime) renderEditorToolbar();
  if (state.drawerOpen) renderDrawer();
  if (state.paletteOpen) openPalette(els.paletteInput?.value || '');
}
async function loadPlugins({ quiet = false, force } = {}) {
  const host = state.pluginHost;
  if (!host || state.extra.authReloading) return;
  const cloud = cloudPluginGoverned();
  const docType = state.chapter?.docType || null;
  const before = docType && currentEditorProviderFingerprint(docType);
  const chapterId = state.activeChapterId;
  let success = false;
  try {
    const changed = await host.load({ force: force ?? !cloud, onUnload: cloud ? clearCloudPluginContributions : undefined });
    if (!changed || host !== state.pluginHost || state.extra.authReloading) return;
    state.plugins = host.plugins.map((plugin) => ({ ...plugin, clientError: host.getClientError(plugin.id) }));
    state.archivedPlugins = host.archivedPlugins || [];
    success = true;
  } catch (error) {
    if (host !== state.pluginHost || state.extra.authReloading) return;
    console.warn(error); state.plugins = []; state.archivedPlugins = [];
    if (!quiet) notify(`插件加载失败：${getErrorMessage(error)}`, { type: 'error' });
  }
  try { syncPluginContributions({ persistMissing: !cloud || success }); } catch (error) { console.error(error); }
  if (state.editorRuntime) renderEditorToolbar();
  if (cloud) renderWelcome();
  if (cloud && state.drawerOpen) renderDrawer();
  if (cloud && state.paletteOpen) openPalette(els.paletteInput?.value || '');
  updateStats(); applyStatusPreferences();
  const after = docType && currentEditorProviderFingerprint(docType);
  if (cloud && chapterId && state.activeChapterId === chapterId && after && (before !== after || state.editorFallback || (!state.editorRuntime && !state.extra.startingEditor))) {
    try { await openChapter(state.currentBookId, chapterId, { force: true }); }
    catch (error) { console.warn(error); }
  }
}
async function togglePlugin(pluginId, enabled) {
  const chapterType = state.chapter?.docType || null;
  const hadProvider = Boolean(editorProviderFor(chapterType));
  try {
    await api.put(`/api/plugins/${encodeURIComponent(pluginId)}/enabled`, { enabled }); await loadPlugins();
    if (state.drawerOpen) renderDrawer(); else renderSidebar();
    const hasProvider = Boolean(editorProviderFor(chapterType));
    notify(enabled ? '插件已启用并重新加载。' : '插件已停用，数据仍会保留。');
    emitAppEvent('state:changed', getStateForPlugins());
    // 当前章节使用的编辑器提供者被停用或恢复时，立即切换到只读保护 / 正常编辑。
    if (!cloudPluginGoverned() && chapterType && state.activeChapterId && hadProvider !== hasProvider) await openChapter(state.currentBookId, state.activeChapterId, { force: true });
  } catch (error) { notify(getErrorMessage(error), { type: 'error' }); if (state.drawerOpen) renderDrawer(); }
}
async function reloadPlugins() {
  const chapterType = state.chapter?.docType || null;
  const hadProvider = Boolean(editorProviderFor(chapterType));
  try {
    await api.post('/api/plugins/reload', {}); await loadPlugins({ force: true }); if (state.drawerOpen) renderDrawer(); notify('已重新加载插件。');
    if (!cloudPluginGoverned() && chapterType && state.activeChapterId && state.editorFallback && editorProviderFor(chapterType)) await openChapter(state.currentBookId, state.activeChapterId, { force: true });
    else if (!cloudPluginGoverned() && chapterType && state.activeChapterId && !editorProviderFor(chapterType) && hadProvider) await openChapter(state.currentBookId, state.activeChapterId, { force: true });
  } catch (error) { notify(getErrorMessage(error), { type: 'error' }); }
}
function currentEditorProviderFingerprint(docType) {
  const provider = editorProviderFor(docType);
  if (!provider) return null;
  const plugin = state.plugins.find((item) => item.id === provider.pluginId);
  return `${provider.key}:${plugin?.packageHash || ''}`;
}
async function refreshAfterPluginLifecycle(message, beforeEditorFingerprint) {
  const wasDrawerOpen = state.drawerOpen;
  const drawerTab = state.drawerTab;
  const chapterType = state.chapter?.docType || null;
  await loadPlugins();
  if (wasDrawerOpen) openDrawer(drawerTab); else { renderSidebar(); updateChrome(); }
  notify(message);
  // 回滚/卸载/恢复的若是当前编辑器提供者，重新挂载并保留当前章节、协作与最新源码。
  if (!cloudPluginGoverned() && chapterType && state.activeChapterId && state.currentBookId && beforeEditorFingerprint !== currentEditorProviderFingerprint(chapterType)) {
    await openChapter(state.currentBookId, state.activeChapterId, { force: true });
    if (wasDrawerOpen) openDrawer(drawerTab);
  }
}
async function rollbackPluginVersion(pluginId, hash) {
  const plugin = state.plugins.find((item) => item.id === pluginId);
  const snapshot = plugin?.history?.find((item) => item.hash === hash);
  if (!plugin || !snapshot) { notify('这个版本快照已不存在，请重新加载插件列表。', { type: 'info' }); return; }
  const before = currentEditorProviderFingerprint(state.chapter?.docType || null);
  await api.post(`/api/plugins/${encodeURIComponent(pluginId)}/rollback`, { hash });
  await refreshAfterPluginLifecycle(`「${plugin.name}」已回滚到 v${snapshot.version}，本书稿与插件数据均保持不变。`, before);
}
async function uninstallPlugin(pluginId) {
  const plugin = state.plugins.find((item) => item.id === pluginId);
  if (!plugin) return;
  const before = currentEditorProviderFingerprint(state.chapter?.docType || null);
  await api.delete(`/api/plugins/${encodeURIComponent(pluginId)}`);
  await refreshAfterPluginLifecycle(`「${plugin.name}」已卸载并归档，可在「已卸载归档」中恢复。`, before);
}
async function restorePlugin(pluginId) {
  const archive = state.archivedPlugins.find((item) => item.id === pluginId);
  if (!archive) { notify('这个归档已不存在，请重新加载插件列表。', { type: 'info' }); return; }
  const before = currentEditorProviderFingerprint(state.chapter?.docType || null);
  await api.post(`/api/plugins/${encodeURIComponent(pluginId)}/restore`, {});
  await refreshAfterPluginLifecycle(`「${archive.name}」v${archive.version} 已恢复并重新启用。`, before);
}
async function openPluginSettings(pluginId) {
  if (!state.plugins.some(item => item.id === pluginId && item.active)) return;
  if (cloudPluginGoverned()) await loadPlugins();
  const fresh = state.plugins.find(item => item.id === pluginId && item.active);
  if (!fresh) return;
  try {
    const page = state.pluginHost.getSettingsPage(pluginId);
    const render = page?.render || state.pluginHost.getClientModule(pluginId)?.renderSettings;
    if (typeof render === 'function') {
      const body = document.createElement('div');
      body.className = 'plugin-settings-body';
      const cleanup = render(body, page ? { plugin: fresh, app: pluginAppFacade(), pluginHost: state.pluginHost } : { plugin: fresh });
      openModal({ title: `${fresh.name} · 设置`, body, wide: true, pluginId, cleanup });
      return;
    }
  } catch (error) { console.warn(error); }
  await openSchemaSettings(pluginId);
}

/* ------------------------------ 弹窗、菜单与书稿管理 ------------------------------ */
function formToObject(form) {
  const data = {};
  for (const [key, value] of new FormData(form).entries()) data[key] = typeof value === 'string' ? value.trim() : value;
  return data;
}
function setModalError(message) {
  const box = els.modalBody?.querySelector('.form-error'); if (box) { box.textContent = message || ''; box.hidden = !message; }
  if (message) notify(message, { type: 'error' });
}
let modalSession = null;
function disposeModalPlugin() {
  const cleanup = modalSession?.cleanup;
  if (typeof cleanup !== 'function') return;
  modalSession.cleanup = null;
  try { Promise.resolve(cleanup()).catch(console.error); } catch (error) { console.error(error); }
}
function openModal({ title, body = '', submitLabel = '保存', cancelLabel = '取消', onSubmit = null, onAction = null, wide = false, hideActions = false, submitClass = 'btn-primary', modalClass = '', pluginId = null, cleanup = null }) {
  const opener = modalSession?.opener || document.activeElement;
  disposeModalPlugin();
  const session = { pending: false, pluginId, cleanup, opener };
  modalSession = session;
  state.modalOpen = true; state.modalSubmit = onSubmit; state.modalOnAction = onAction;
  els.modalTitle.textContent = title || '';
  els.modalBody.onclick = null; els.modalBody.oninput = null; els.modalBody.onchange = null; els.modalBody.onsubmit = null;
  if (body instanceof Node) els.modalBody.replaceChildren(body); else els.modalBody.innerHTML = body;
  els.modalBody.scrollTop = 0;
  els.modalActions.hidden = Boolean(hideActions || !submitLabel);
  els.modalActions.innerHTML = submitLabel ? `${cancelLabel ? `<button class="btn btn-outline" type="button" data-modal-action="cancel">${esc(cancelLabel)}</button>` : ''}<button class="btn ${submitClass}" type="button" data-modal-submit>${esc(submitLabel)}</button>` : '';
  els.modal.className = `modal${wide ? ' wide' : ''}${modalClass ? ` ${modalClass}` : ''}`;
  els.modal.hidden = false; els.modalMask.hidden = false;
  els.appView.inert = true;
  if (state.drawerOpen) els.drawer.inert = true;
  requestAnimationFrame(() => {
    if (modalSession !== session) return;
    const first = overlayFocusables(els.modalBody).find(item => item.matches('input, textarea, select'));
    (first || $('[data-modal-action="cancel"]', els.modal) || els.modalClose)?.focus({ preventScroll: true });
  });
}
function closeModal({ restoreFocus = true } = {}) {
  if (!state.modalOpen) return;
  const opener = modalSession?.opener;
  disposeModalPlugin();
  modalSession = null;
  state.modalOpen = false; state.modalSubmit = null; state.modalOnAction = null; els.modalOnClose = null;
  els.modal.hidden = true; els.modalMask.hidden = true; els.modalBody.onclick = null; els.modalBody.oninput = null; els.modalBody.onchange = null; els.modalBody.onsubmit = null; els.modalBody.innerHTML = ''; els.modalActions.innerHTML = '';
  els.appView.inert = state.drawerOpen;
  if (state.drawerOpen) els.drawer.inert = false;
  if (!restoreFocus) return;
  if (opener !== document.body && opener?.isConnected && opener.getClientRects?.().length && !opener.closest('[inert]')) {
    opener.focus({ preventScroll: true });
  } else if (state.drawerOpen) {
    focusDrawerTab();
  } else if (state.editorRuntime?.focus) {
    state.editorRuntime.focus();
  } else {
    els.menuBtn?.focus({ preventScroll: true });
  }
}

function overlayFocusables(root) {
  return $$('button, input, select, textarea, a[href], [tabindex], [contenteditable="true"]', root)
    .filter(element => element.tabIndex >= 0 && !element.disabled && element.getClientRects().length && !element.closest('[inert], [aria-hidden="true"]'));
}
async function submitModal(event) {
  event?.preventDefault?.();
  const session = modalSession;
  if (!session || session.pending) return;
  if (!state.modalSubmit) { closeModal(); return; }
  session.pending = true;
  const button = els.modalActions.querySelector('[data-modal-submit]'); busy(button, true);
  try {
    const result = await state.modalSubmit({ event, modal: els.modal, form: els.modalBody.querySelector('form') });
    if (modalSession === session && result !== false) closeModal();
  } catch (error) {
    console.error(error);
    if (modalSession === session) setModalError(getErrorMessage(error));
    else notify(getErrorMessage(error), { type: 'error' });
  } finally { session.pending = false; busy(button, false); }
}
function confirmDialog({ title = '请确认', message, confirmLabel = '确定', danger = true, onConfirm }) {
  openModal({
    title, submitLabel: confirmLabel, submitClass: danger ? 'btn-danger' : 'btn-primary',
    body: `<p class="confirm-text">${esc(message || '确定要执行这个操作吗？')}</p><div class="form-error" hidden></div>`,
    onSubmit: async (ctx) => { await onConfirm(ctx); }
  });
}
function closeContextMenu() {
  state.extra.contextMenuTrigger?.setAttribute('aria-expanded', 'false');
  state.extra.contextMenuTrigger = null;
  if (state.menuEl) { state.menuEl.remove(); state.menuEl = null; }
  document.removeEventListener('pointerdown', menuOutside, true);
}
function menuOutside(event) {
  if (state.menuEl && !state.menuEl.contains(event.target) && !state.extra.contextMenuTrigger?.contains(event.target)) closeContextMenu();
}
function openContextMenu(trigger, items) {
  if (state.menuEl && state.extra.contextMenuTrigger === trigger) { closeContextMenu(); return; }
  closeContextMenu();
  closePluginMenu();
  const list = items.filter(Boolean); const menu = document.createElement('div'); menu.className = 'context-menu'; menu.setAttribute('role', 'menu');
  menu.innerHTML = list.map((item, index) => item.sep ? '<hr>' : `<button type="button" role="menuitem" class="${item.danger ? 'danger' : ''}" data-menu-index="${index}">${esc(item.label)}</button>`).join('');
  document.body.appendChild(menu); state.menuEl = menu;
  state.extra.contextMenuTrigger = trigger;
  trigger.setAttribute('aria-expanded', 'true');
  const rect = trigger.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(window.innerWidth - menu.offsetWidth - 8, rect.left))}px`;
  menu.style.top = `${Math.max(8, Math.min(window.innerHeight - menu.offsetHeight - 8, rect.bottom + 4))}px`;
  menu.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-menu-index]'); if (!button) return; const item = list[Number(button.dataset.menuIndex)]; closeContextMenu();
    if (!item?.run) return;
    trigger.focus({ preventScroll: true });
    try { await item.run(); } catch (error) { notify(getErrorMessage(error), { type: 'error' }); }
  });
  const buttons = $$('[role="menuitem"]', menu);
  buttons[0]?.focus();
  menu.addEventListener('keydown', (event) => {
    const index = buttons.indexOf(document.activeElement);
    const next = { ArrowDown: (index + 1) % buttons.length, ArrowUp: (index - 1 + buttons.length) % buttons.length, Home: 0, End: buttons.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    buttons[next]?.focus();
  });
  setTimeout(() => document.addEventListener('pointerdown', menuOutside, true), 0);
}

function openWorkspaceMenu(trigger) {
  const invoke = (idValue) => () => id(idValue)?.click();
  const chapters = state.chapter && !state.activePluginView;
  openContextMenu(trigger, [
    state.books.length && { label: '全文查找', run: invoke('search-btn') },
    activeBook() && { label: '大纲与卡片', run: invoke(chapters ? 'chapter-outline-btn' : 'outline-btn') },
    chapters && canEdit() && { label: '历史版本', run: invoke('history-btn') },
    chapters && { label: '协作审阅', run: invoke('chapter-review-btn') },
    chapters && !els.convertBtn?.disabled && { label: '转换章节格式', run: invoke('convert-btn') },
    chapters && { label: '专注写作', run: invoke('focus-btn') },
    ...(state.pluginHost?.getMenuItems?.() || []).map(item => ({ label: item.label, run: () => item.onClick({ event: null, app: pluginAppFacade(), plugin: item.pluginId }) })),
    { sep: true },
    activeBook() && { label: '成员与权限', run: invoke('members-btn') },
    { label: '回收站', run: invoke('trash-btn') },
    isAdmin() && { label: '管理书房', run: invoke('admin-btn') },
    { label: '切换主题', run: invoke('theme-btn') },
    { label: '界面与排版', run: invoke('layout-btn') },
    { label: '命令面板', run: () => openPalette() },
  ]);
}

function openBookForm(book = null) {
  const editing = Boolean(book);
  const firstBook = !editing && !state.books.length;
  const lockType = Boolean(book?.chapters?.length);
  const defaultType = book?.docType || state.prefs.editorDefault || 'markdown';
  const options = `<label class="field-label">作者 <small>选填</small><input name="author" type="text" maxlength="80" value="${esc(book?.author || '')}" placeholder="笔名或真名"></label>
    <label class="field-label">简介 <small>选填</small><textarea name="description" rows="3" maxlength="2000" placeholder="故事梗概">${esc(book?.description || '')}</textarea></label>
    <label class="field-label">默认写作格式<select name="docType" ${lockType ? 'disabled' : ''}>${['plain', 'markdown', 'rich'].map(type => `<option value="${type}" ${type === defaultType ? 'selected' : ''}>${esc(docTypeLabel(type))}</option>`).join('')}</select></label>`;
  openModal({
    title: editing ? '编辑书籍信息' : '新建一本书',
    submitLabel: editing ? '保存修改' : firstBook ? '开始写作' : '建立书籍',
    body: `<form id="modal-form" class="form-stack"><label class="field-label">书名<input name="title" type="text" maxlength="120" required value="${esc(book?.title || '')}" placeholder="例如：潮汐来信"></label>
      ${editing ? options : `<details class="writing-form-options"><summary>作者、简介与默认格式</summary><div class="form-stack">${options}</div></details>`}
      <div class="form-error" hidden></div></form>`,
    onSubmit: async () => {
      const data = formToObject(els.modalBody.querySelector('form'));
      if (!data.title) throw new Error('请填写书名');
      const details = { title: data.title, author: data.author, description: data.description };
      if (editing) {
        await api.patch(`/api/books/${encodeURIComponent(book.id)}`, details);
        await refreshLibrary({ bookId: book.id, keepEditor: true });
        notify('书籍资料已更新。');
        return;
      }
      const { book: created } = await api.post('/api/books', { ...details, docType: data.docType || defaultType });
      let chapterId = created.chapters?.[0]?.id || null;
      let firstChapterError = null;
      if (firstBook && !chapterId) {
        try {
          const { chapter } = await api.post(`/api/books/${encodeURIComponent(created.id)}/chapters`, {});
          chapterId = chapter.id;
        } catch (error) { firstChapterError = error; }
      }
      // 提交已经成功，后续加载错误不应把表单留在可重复创建的状态。
      closeModal();
      await refreshLibrary({ bookId: created.id, chapterId });
      if (chapterId) focusChapterBody(chapterId);
      else if (firstChapterError) notify(`书籍已创建。未能打开第一章：${getErrorMessage(firstChapterError)}`, { type: 'error' });
      else notify(`《${created.title}》已经建立。`);
    }
  });
}
function focusChapterBody(chapterId) {
  requestAnimationFrame(() => {
    if (state.activeChapterId === chapterId && !state.modalOpen && canEdit()) state.editorRuntime?.focus?.();
  });
}
function openChapterForm({ bookId = state.currentBookId, volumeId = undefined, chapter = null } = {}) {
  const book = state.books.find((item) => item.id === bookId);
  if (!book) return;
  if (!['owner', 'editor'].includes(book.role || '')) { notify('只有书主和编辑者可以新建或修改章节。', { type: 'error' }); return; }
  const volumes = book.volumes || [];
  const activeVolume = state.chapter?.bookId === book.id ? state.chapter.volumeId : null;
  const volume = volumeId === undefined ? chapter?.volumeId ?? (!chapter ? activeVolume : null) : volumeId;
  const selectedVolume = volumes.some(item => item.id === volume) ? volume : '';
  const defaultType = book.defaultDocType || book.docType || 'markdown';
  const options = `<label class="field-label">所属分卷<select name="volumeId"><option value="">不放进分卷</option>${volumes.map(item => `<option value="${esc(item.id)}" ${selectedVolume === item.id ? 'selected' : ''}>${esc(item.title)}</option>`).join('')}</select></label>
    <label class="field-label">标签 <small>用逗号或空格分隔</small><input name="tags" type="text" value="${esc((chapter?.tags || []).join('，'))}" placeholder="例如：主线，雨夜"></label>
    ${chapter ? '' : `<label class="field-label">写作格式<select name="docType">${['plain','markdown','rich'].map(type => `<option value="${type}" ${type === defaultType ? 'selected' : ''}>${esc(docTypeLabel(type))}</option>`).join('')}</select></label>`}`;
  openModal({
    title: chapter ? '编辑章节信息' : '新建章节',
    submitLabel: chapter ? '保存修改' : '创建并写作',
    body: `<form id="modal-form" class="form-stack"><label class="field-label">章节标题<input name="title" type="text" maxlength="160" required value="${esc(chapter?.title || '')}" placeholder="例如：第一章 潮起"></label>
      ${chapter ? options : `<details class="writing-form-options"><summary>分卷、标签与写作格式</summary><div class="form-stack">${options}</div></details>`}
      <div class="form-error" hidden></div></form>`,
    onSubmit: async () => {
      const data = formToObject(els.modalBody.querySelector('form'));
      if (!data.title) throw new Error('请填写章节标题');
      const payload = { title: data.title, tags: parseLines(data.tags), volumeId: data.volumeId || null };
      if (chapter) {
        await api.patch(`/api/chapters/${encodeURIComponent(chapter.id)}`, payload);
        await refreshLibrary({ bookId: book.id, keepEditor: true });
        notify('章节资料已更新。');
      } else {
        const { chapter: created } = await api.post(`/api/books/${encodeURIComponent(book.id)}/chapters`, { ...payload, docType: data.docType || defaultType });
        closeModal();
        await refreshLibrary({ bookId: book.id, chapterId: created.id });
        if (state.activeChapterId === created.id) focusChapterBody(created.id);
        else notify(`《${created.title}》已创建，可从章节目录打开。`, { type: 'info' });
      }
    }
  });
}
function openVolumeForm(bookId, volume = null) {
  const book = state.books.find((item) => item.id === bookId); if (!book || !['owner', 'editor'].includes(book.role || '')) return;
  openModal({
    title: volume ? '重命名分卷' : '新建分卷', submitLabel: volume ? '保存' : '创建分卷',
    body: `<form id="modal-form" class="form-stack"><label class="field-label">分卷名称<input name="title" type="text" maxlength="100" required value="${esc(volume?.title || '')}" placeholder="例如：第一卷 潮起"></label><p class="hint-text">分卷只改变目录结构，不会移动或删除正文。</p><div class="form-error" hidden></div></form>`,
    onSubmit: async () => {
      const { title } = formToObject(els.modalBody.querySelector('form')); if (!title) throw new Error('请填写分卷名称');
      if (volume) await api.patch(`/api/volumes/${encodeURIComponent(volume.id)}`, { title });
      else await api.post(`/api/books/${encodeURIComponent(bookId)}/volumes`, { title });
      await refreshLibrary({ bookId, keepEditor: true }); notify(volume ? '分卷已重命名。' : '分卷已经建立。');
    }
  });
}
import { listSnapshots, publishSnapshot, publishIncremental, readSnapshot } from './snapshot-sync.mjs';

function openSnapshotSync(book = activeBook()) {
  if (typeof window.showDirectoryPicker !== 'function') {
    openModal({ title: '网盘同步 · 单书快照', hideActions: true, body:
      '<p class="hint-text">当前窗口不支持选择本地文件夹。请改用「本机书房」入口，并在支持目录选择的 Edge 或 Chrome 中打开书房。切换入口前请先保存书稿并退出当前窗口。</p>' });
    return;
  }
  const canSend = book?.role === 'owner';
  openModal({ title: '网盘同步 · 单书快照', submitLabel: null, body: `
    <section class="pref-section" data-sync-panel>
      <p class="hint-text">选择本机已同步的网盘专用文件夹。文件为明文，含正文、大纲及富文本编辑数据；仅使用可信的私人目录。不会后台上传，传输由网盘客户端负责。</p>
      ${canSend ? `<p>发送《${esc(book.title)}》</p>
        <button type="button" class="btn btn-primary" data-send="full">整书发送</button>
        <button type="button" class="btn btn-outline" data-send="delta">增量发送</button>
        <p class="hint-text">增量发送仅新增改动章节和目录。请保留共享的章节文件；旧版客户端请选择整书发送。</p>` : ''}
      <button type="button" class="btn btn-outline" data-receive>从文件夹接收副本</button>
      <p class="hint-text" role="status">只会新增书籍，不覆盖或合并原稿。每份最多 10 MB。</p>
      <div data-results></div>
    </section>` });
  const panel = els.modalBody.querySelector('[data-sync-panel]');
  const status = panel.querySelector('[role=status]');
  const results = panel.querySelector('[data-results]');
  panel.onclick = async event => {
    const button = event.target.closest('button');
    if (!button || button.disabled) return;
    const sending = button.hasAttribute('data-send');
    panel.querySelectorAll('button').forEach(b => b.disabled = true);
    results.replaceChildren();
    try {
      let dir;
      try {
        dir = await window.showDirectoryPicker({ mode: sending ? 'readwrite' : 'read' });
      } catch (error) {
        if (error.name === 'AbortError') { status.textContent = '已取消选择。'; return; }
        if (error.name === 'NotAllowedError' || error.name === 'SecurityError') {
          status.textContent = '当前窗口未获准访问该文件夹。请改选可访问的私人同步目录；若仍无法选择，请保存并退出后，通过「本机书房」在 Edge 或 Chrome 中重试。';
          return;
        }
        throw error;
      }
      if (!panel.isConnected) return;
      if (sending) {
        if (state.chapter && activeBook()?.id === book.id && !await saveCurrent({silent:true})) throw Error('章节尚未保存，请稍后再试');
        const data = await api.get(`/api/library/export?bookId=${encodeURIComponent(book.id)}`);
        if (!panel.isConnected) return;
        if (data.books?.length !== 1 || data.books[0].title !== book.title) throw Error('书籍已变更，请重新选择');
        if (button.dataset.send === 'delta') {
          const { added, reused, written } = await publishIncremental(dir, data);
          status.textContent = `${written ? '已写入新目录' : '目录未变'}，新增 ${added} 章，复用 ${reused} 章。请等待网盘同步完成。`;
          return;
        }
        const written = await publishSnapshot(dir, data);
        status.textContent = written ? `已写入「${dir.name}」并校验。请等待网盘完成上传。` : '相同内容已在目录中，无需再次发送。';
      } else {
        status.textContent = '正在检查快照…';
        const { rows, skipped } = await listSnapshots(dir);
        status.textContent = `${dir.name} · 找到 ${rows.length} 份快照，跳过 ${skipped} 份异常快照。接收前会逐章校验增量快照。`;
        for (const row of rows) {
          const pick = document.createElement('button');
          pick.type = 'button'; pick.className = 'btn btn-outline btn-sm';
          pick.textContent = `${row.incremental ? '增量' : '整书'} · ${row.title} · ${row.count} 章 · ${new Date(row.time).toLocaleString()} · ${row.handle.name.slice(-69,-61)}`;
          pick.onclick = e => {
            e.stopPropagation();
            let imported = false;
            const matches = state.books.filter(b=>b.title === row.title).length;
            confirmDialog({ title: matches ? '保留同名原稿' : '接收快照', message: `${matches ? `本地已有 ${matches} 本同名书，原稿不会被替换。` : ''}把《${row.title}》的 ${row.count} 章另存为新书？`, danger:false, confirmLabel:'新增副本', onConfirm: async () => {
              if (imported) return;
              const data = await readSnapshot(row.handle, dir);
              await api.post('/api/library/import', data);
              imported = true;
              notify('已接收副本，原书未改动。');
              await refreshLibrary({ keepEditor:true });
            }});
          };
          results.append(pick);
        }
      }
    } catch (error) { status.textContent = getErrorMessage(error); }
    finally { panel.querySelectorAll('button').forEach(b => b.disabled = false); }
  };
}

function openBookMenu(bookId, trigger) {
  const book = state.books.find((item) => item.id === bookId); if (!book) return;
  const editable = ['owner', 'editor'].includes(book.role);
  openContextMenu(trigger, [
    { label: '打开这本书', run: async () => { if (book.chapters?.[0]?.id) await openChapter(book.id, book.chapters[0].id); else { closeDrawer(); await refreshLibrary({ bookId: book.id }); } } },
    editable && { label: '新建章节', run: () => openChapterForm({ bookId }) },
    editable && { label: '导入文稿（自动分章）…', run: () => openImportManuscriptModal(bookId) },
    editable && { label: '新建分卷', run: () => openVolumeForm(bookId) },
    editable && { label: '编辑书籍信息', run: () => openBookForm(book) },
    state.authMode === 'local' && { label: '网盘同步…', run: () => openSnapshotSync(book) },
    { label: '成员与权限', run: () => openMembersModal(bookId) },
    book.role === 'owner' && { label: '插件访问授权…', run: () => openBookPluginAccessModal(bookId) },
    { label: '导出这本书…', run: async () => {
      if (!(state.pluginHost?.getPanels?.() || []).some(panel => panel.key === 'export-book:export')) {
        notify('请先在插件管理中启用「导出全书」。', { type: 'info' }); return;
      }
      await saveCurrent({ silent: true }); state.currentBookId = bookId; renderSidebar(); openDrawer('tools', 'export-book:export');
    } },
    book.role === 'owner' && { sep: true },
    book.role === 'owner' && { label: '移入回收站', danger: true, run: () => confirmDeleteBook(book) }
  ]);
}

async function openBookPluginAccessModal(bookId) {
  const book = state.books.find((item) => item.id === bookId); if (!book) return;
  let data;
  try { data = await api.get(`/api/books/${encodeURIComponent(bookId)}/plugin-access`); }
  catch (error) {
    if (error?.status === 404) await refreshLibrary({ keepEditor: true });
    notify(getErrorMessage(error), { type: 'error' }); return;
  }
  const grants = Array.isArray(data?.grants) ? data.grants : [];
  const byId = new Map(grants.map((grant) => [String(grant.pluginId), grant]));
  const known = state.plugins.filter((plugin) => plugin.capabilities?.manuscripts === true);
  const knownIds = new Set(known.map((plugin) => plugin.id));
  const entries = [
    ...known.map((plugin) => ({ id: plugin.id, name: plugin.name || plugin.id, status: plugin.enabled ? '' : '已停用' })),
    ...grants.filter((grant) => !knownIds.has(String(grant.pluginId))).map((grant) => ({ id: String(grant.pluginId), name: String(grant.pluginId), status: '未加载' }))
  ];
  const chapters = (book.chapters || []).filter((chapter) => !chapter.trashedAt);
  const validChapterIds = new Set(chapters.map((chapter) => chapter.id));
  const choices = entries.map((entry) => {
    const grant = byId.get(entry.id) || {};
    const audience = grant.audience === 'members' ? 'members' : 'self';
    const access = ['metadata', 'preview', 'read'].includes(grant.access) ? grant.access : '';
    const selectedSet = new Set((Array.isArray(grant.chapterIds) ? grant.chapterIds : []).filter((id) => validChapterIds.has(id)));
    const needsChapters = access === 'preview' || access === 'read';
    const chapterList = chapters.length
      ? chapters.map((chapter, index) => `<label class="plugin-access-chapter"><input type="checkbox" data-plugin-access-chapter="${esc(entry.id)}" value="${esc(chapter.id)}" ${selectedSet.has(chapter.id) ? 'checked' : ''}><span>${index + 1}. ${esc(chapter.title || '未命名章节')}</span></label>`).join('')
      : '<p class="hint-text">当前书稿还没有可选章节，请先创建章节或选择「仅书籍/章节元数据」。</p>';
    return `<fieldset class="plugin-access-row" data-plugin-access-item="${esc(entry.id)}"><legend>${esc(entry.name)} <small>${esc(entry.id)}${entry.status ? ` · ${esc(entry.status)}` : ''}</small></legend><label class="field-label">可访问范围<select name="audience" data-plugin-access-audience="${esc(entry.id)}"><option value="self" ${audience === 'self' ? 'selected' : ''}>仅我（书主）</option><option value="members" ${audience === 'members' ? 'selected' : ''}>本书协作成员</option></select></label><label class="field-label">访问级别<select name="access" data-plugin-access-level="${esc(entry.id)}"><option value="" ${!access ? 'selected' : ''}>拒绝访问</option><option value="metadata" ${access === 'metadata' ? 'selected' : ''}>仅书籍/章节元数据</option><option value="preview" ${access === 'preview' ? 'selected' : ''}>正文摘要预览（需选章节）</option><option value="read" ${access === 'read' ? 'selected' : ''}>读取完整正文（需选章节）</option></select></label><div class="plugin-access-chapters" data-plugin-access-chapters="${esc(entry.id)}" ${needsChapters ? '' : 'hidden'}><div class="plugin-access-chapters-head"><span data-plugin-access-count="${esc(entry.id)}">已选 ${selectedSet.size} / ${chapters.length} 章</span>${chapters.length ? `<span class="plugin-access-chapter-btns"><button type="button" class="link-btn" data-plugin-chapters-all="${esc(entry.id)}">全选</button><button type="button" class="link-btn" data-plugin-chapters-none="${esc(entry.id)}">清空</button></span>` : ''}</div><div class="plugin-access-chapter-list">${chapterList}</div><p class="hint-text">新增章节不会自动获得授权；每条授权最多选择 500 个章节。</p></div></fieldset>`;
  }).join('');
  let revokeConfirmed = false;
  const resetConfirm = () => {
    revokeConfirmed = false;
    const warn = els.modalBody.querySelector('[data-plugin-access-warn]');
    if (warn) { warn.hidden = true; warn.textContent = ''; }
    const submitBtn = els.modalActions.querySelector('[data-modal-submit]');
    if (submitBtn) submitBtn.textContent = '保存授权';
    setModalError('');
  };
  const updateCount = (pluginId) => {
    const count = els.modalBody.querySelectorAll(`[data-plugin-access-chapter="${CSS.escape(pluginId)}"]:checked`).length;
    const badge = els.modalBody.querySelector(`[data-plugin-access-count="${CSS.escape(pluginId)}"]`);
    if (badge) badge.textContent = `已选 ${count} / ${chapters.length} 章`;
  };
  openModal({
    title: `插件访问授权 · ${book.title || '未命名书籍'}`, wide: true, submitLabel: '保存授权',
    body: `${choices || '<p class="empty-line">当前没有可授权的插件。请在插件清单中安装或启用，并在 plugin.json 声明 manuscriptAccess: true。</p>'}<p class="hint-text">默认拒绝访问。未修改的已有授权（含已停用插件）会保留；改为「拒绝访问」可撤销授权。</p><div class="admin-warning" data-plugin-access-warn hidden></div><div class="form-error" hidden></div>`,
    onSubmit: async () => {
      setModalError('');
      const out = [];
      const revokedNames = [];
      for (const entry of entries) {
        const access = els.modalBody.querySelector(`[data-plugin-access-level="${CSS.escape(entry.id)}"]`)?.value || '';
        if (!access) {
          if (byId.has(entry.id)) revokedNames.push(entry.name);
          continue;
        }
        const audience = els.modalBody.querySelector(`[data-plugin-access-audience="${CSS.escape(entry.id)}"]`)?.value === 'members' ? 'members' : 'self';
        const needsChapters = access === 'preview' || access === 'read';
        const chapterIds = needsChapters
          ? [...els.modalBody.querySelectorAll(`[data-plugin-access-chapter="${CSS.escape(entry.id)}"]:checked`)].map((input) => input.value)
          : [];
        if (needsChapters && chapterIds.length === 0) {
          setModalError(`请为「${entry.name}」至少勾选 1 个章节，或将访问级别改为「仅书籍/章节元数据」/「拒绝访问」。`);
          return false;
        }
        if (chapterIds.length > 500) {
          setModalError(`「${entry.name}」选择的章节数超过 500 章上限。`);
          return false;
        }
        out.push({ pluginId: entry.id, audience, access, chapterIds });
      }
      if (revokedNames.length > 0 && !revokeConfirmed) {
        revokeConfirmed = true;
        const warn = els.modalBody.querySelector('[data-plugin-access-warn]');
        if (warn) {
          warn.textContent = `即将撤销「${revokedNames.join('、')}」的书稿访问授权（撤销后对后续读取立即生效，不会追回已送达的内容）。请再次点击「确认保存授权」继续。`;
          warn.hidden = false;
        }
        const submitBtn = els.modalActions.querySelector('[data-modal-submit]');
        if (submitBtn) submitBtn.textContent = '确认保存授权';
        return false;
      }
      try {
        await api.put(`/api/books/${encodeURIComponent(bookId)}/plugin-access`, { grants: out });
      } catch (error) {
        if (error?.status === 404) await refreshLibrary({ keepEditor: true });
        throw error;
      }
      notify('插件访问授权已保存。');
    }
  });
  els.modalBody.onchange = (event) => {
    const levelSelect = event.target.closest('[data-plugin-access-level]');
    if (levelSelect) {
      const pluginId = levelSelect.dataset.pluginAccessLevel;
      const box = els.modalBody.querySelector(`[data-plugin-access-chapters="${CSS.escape(pluginId)}"]`);
      if (box) box.hidden = !(levelSelect.value === 'preview' || levelSelect.value === 'read');
      resetConfirm();
      return;
    }
    const chapterInput = event.target.closest('[data-plugin-access-chapter]');
    if (chapterInput) {
      updateCount(chapterInput.dataset.pluginAccessChapter);
      resetConfirm();
      return;
    }
    if (event.target.closest('[data-plugin-access-audience]')) resetConfirm();
  };
  els.modalBody.onclick = (event) => {
    const allBtn = event.target.closest('[data-plugin-chapters-all]');
    const noneBtn = event.target.closest('[data-plugin-chapters-none]');
    if (!allBtn && !noneBtn) return;
    const pluginId = allBtn ? allBtn.dataset.pluginChaptersAll : noneBtn.dataset.pluginChaptersNone;
    const checked = Boolean(allBtn);
    const inputs = [...els.modalBody.querySelectorAll(`[data-plugin-access-chapter="${CSS.escape(pluginId)}"]`)];
    inputs.forEach((input, idx) => { input.checked = checked && idx < 500; });
    updateCount(pluginId);
    resetConfirm();
  };
}
function openChapterMenu(bookId, chapterId, trigger) {
  const book = state.books.find((item) => item.id === bookId); const chapter = book?.chapters?.find((item) => item.id === chapterId); if (!book || !chapter) return;
  const editable = ['owner', 'editor'].includes(book.role); const list = book.chapters || []; const index = list.findIndex((item) => item.id === chapterId);
  const pluginActions = (state.pluginHost?.slots?.editorActions || [])
    .filter(action => action.location === 'chapter-menu' && action.docTypes.includes(chapter.docType || 'markdown') && (editable || action.allowReadOnly))
    .map(action => ({
      label: action.label,
      async run(event) {
        if (state.activeChapterId !== chapterId) await openChapter(bookId, chapterId);
        if (state.activeChapterId !== chapterId || (!action.allowReadOnly && state.editorReadOnly)) return;
        await action.run({ event, app: pluginAppFacade(), plugin: action.pluginId });
      }
    }));
  openContextMenu(trigger, [
    { label: '打开章节', run: async () => { await openChapter(bookId, chapterId); } },
    ...pluginActions,
    editable && { label: '重命名 / 设置标签…', run: () => openChapterForm({ bookId, chapter }) },
    editable && { sep: true },
    editable && { label: '上移一位', run: index > 0 ? () => reorderChapterBy(bookId, chapterId, -1) : null },
    editable && { label: '下移一位', run: index >= 0 && index < list.length - 1 ? () => reorderChapterBy(bookId, chapterId, 1) : null },
    editable && { label: '移动到分卷…', run: () => openMoveChaptersModal(bookId, [chapterId]) },
    editable && { sep: true },
    editable && { label: '移入回收站', danger: true, run: () => confirmDeleteChapter(book, chapter) }
  ]);
}
function openVolumeMenu(bookId, volumeId, trigger) {
  const book = state.books.find((item) => item.id === bookId); const volume = book?.volumes?.find((item) => item.id === volumeId); if (!book || !volume) return;
  const editable = ['owner', 'editor'].includes(book.role);
  openContextMenu(trigger, [
    editable && { label: '在此卷新建章节', run: () => openChapterForm({ bookId, volumeId }) },
    editable && { label: '重命名分卷…', run: () => openVolumeForm(bookId, volume) },
    editable && { sep: true },
    editable && { label: '删除分卷', danger: true, run: () => confirmDialog({ title: '删除分卷', message: `删除「${volume.title}」后，卷内章节会保留并移到“未分卷”。`, confirmLabel: '删除分卷', onConfirm: async () => { await api.delete(`/api/volumes/${encodeURIComponent(volumeId)}`); await refreshLibrary({ bookId, keepEditor: true }); notify('分卷已删除，章节仍在书架里。'); } }) }
  ]);
}
function confirmDeleteBook(book) {
  confirmDialog({
    title: '移入回收站', message: `确定把《${book.title}》移入回收站吗？书里的全部章节会一起移入，之后仍可从回收站恢复。`, confirmLabel: '移入回收站',
    onConfirm: async () => {
      if (state.currentBookId === book.id && state.editorRuntime) { destroyEditor(); }
      await api.delete(`/api/books/${encodeURIComponent(book.id)}`);
      if (state.activeChapterId && book.chapters?.some((chapter) => chapter.id === state.activeChapterId)) { state.activeChapterId = null; state.chapter = null; await showWelcome(); }
      await refreshLibrary(); notify('书籍已移入回收站，可在回收站恢复。');
    }
  });
}
function confirmDeleteChapter(book, chapter) {
  confirmDialog({
    title: '移入回收站', message: `确定把「${chapter.title || '未命名章节'}」移入回收站吗？正文会保留，可以随时恢复。`, confirmLabel: '移入回收站',
    onConfirm: async () => {
      if (state.activeChapterId === chapter.id) { destroyEditor(); state.activeChapterId = null; state.chapter = null; state.access = null; }
      await api.delete(`/api/chapters/${encodeURIComponent(chapter.id)}`);
      if (!state.chapter) await showWelcome(); else await refreshLibrary({ bookId: book.id, keepEditor: true });
      notify('章节已移入回收站。');
    }
  });
}
function openMoveChaptersModal(bookId, chapterIds) {
  const book = state.books.find((item) => item.id === bookId); if (!book) return;
  openModal({
    title: `移动 ${chapterIds.length} 个章节`, submitLabel: '移动',
    body: `<form id="modal-form" class="form-stack"><p class="hint-text">选择要把这些章节放到哪个分卷。调整顺序也可以直接拖动章节。</p><label class="field-label">目标分卷<select name="volumeId"><option value="">未分卷</option>${(book.volumes || []).map((volume) => `<option value="${esc(volume.id)}">${esc(volume.title)}</option>`).join('')}</select></label><div class="form-error" hidden></div></form>`,
    onSubmit: async () => {
      const { volumeId } = formToObject(els.modalBody.querySelector('form'));
      for (const id of chapterIds) await api.patch(`/api/chapters/${encodeURIComponent(id)}`, { volumeId: volumeId || null });
      state.checkedChapters = new Set(); await refreshLibrary({ bookId, keepEditor: true }); notify(`已移动 ${chapterIds.length} 个章节。`);
    }
  });
}
async function reorderChapterBy(bookId, chapterId, direction) {
  const book = state.books.find((item) => item.id === bookId); if (!book) return;
  const ids = (book.chapters || []).map((chapter) => chapter.id); const index = ids.indexOf(chapterId); const next = index + direction; if (index < 0 || next < 0 || next >= ids.length) return;
  [ids[index], ids[next]] = [ids[next], ids[index]];
  await api.put(`/api/books/${encodeURIComponent(bookId)}/chapters/reorder`, { chapterIds: ids });
  await refreshLibrary({ bookId, keepEditor: true }); notify('章节顺序已调整。');
}
async function dropChapterOnSidebar(bookId, sourceId, targetId, after, targetVolumeId) {
  const book = state.books.find((item) => item.id === bookId); if (!book || !['owner', 'editor'].includes(book.role)) return;
  const ids = (book.chapters || []).map((chapter) => chapter.id); if (!ids.includes(sourceId)) return;
  const chapterVolumes = {}; for (const chapter of book.chapters) chapterVolumes[chapter.id] = chapter.volumeId || null;
  const from = ids.indexOf(sourceId); ids.splice(from, 1);
  if (targetId && targetId !== sourceId) { let index = ids.indexOf(targetId); if (index < 0) index = ids.length; ids.splice(after ? index + 1 : index, 0, sourceId); } else ids.push(sourceId);
  if (targetVolumeId !== undefined) chapterVolumes[sourceId] = targetVolumeId || null;
  await api.put(`/api/books/${encodeURIComponent(bookId)}/chapters/reorder`, { chapterIds: ids, chapterVolumes });
  await refreshLibrary({ bookId, keepEditor: true }); notify('章节顺序已更新。');
}
async function restoreFromTrash(kind, id) {
  await api.post(`/api/${kind}/${encodeURIComponent(id)}/restore`, {});
  await refreshLibrary({ keepEditor: true }); notify(kind === 'books' ? '书籍已恢复。' : '章节已恢复。');
}
async function purgeFromTrash(kind, id) {
  await api.delete(`/api/${kind}/${encodeURIComponent(id)}/permanent`);
  await refreshLibrary({ keepEditor: true }); notify('已彻底删除，无法恢复。');
}
async function openTrashModal() {
  let trash; try { trash = await api.get('/api/trash'); } catch (error) { notify(getErrorMessage(error), { type: 'error' }); return; }
  state.trash = { books: trash.books || [], chapters: trash.chapters || [] };
  const renderList = () => {
    const { books, chapters } = state.trash;
    const html = `<p class="hint-text">回收站里的书稿不会出现在书架和搜索中。恢复后会回到原来的位置；彻底删除不可撤销。</p>
      <h3 class="modal-section-title">已删除的书籍</h3>${books.length ? books.map((book) => `<div class="list-row"><div class="list-row-main"><strong>《${esc(book.title || '未命名书籍')}》</strong><small>${(book.chapters || []).length} 章 · 删除于 ${esc(fmtDateTime(book.deletedAt))}</small></div>${isOwner() || true ? `<button class="btn btn-outline btn-sm" type="button" data-trash="restore-book" data-id="${esc(book.id)}">恢复</button><button class="btn btn-outline btn-sm danger" type="button" data-trash="purge-book" data-id="${esc(book.id)}">彻底删除</button>` : ''}</div>`).join('') : '<p class="empty-line">没有已删除的书籍。</p>'}
      <h3 class="modal-section-title">已删除的章节</h3>${chapters.length ? chapters.map((chapter) => `<div class="list-row"><div class="list-row-main"><strong>${esc(chapter.title || '未命名章节')}</strong><small>${Number(chapter.wordCount || 0)} 字 · 删除于 ${esc(fmtDateTime(chapter.deletedAt))}</small></div><button class="btn btn-outline btn-sm" type="button" data-trash="restore-chapter" data-id="${esc(chapter.id)}">恢复</button><button class="btn btn-outline btn-sm danger" type="button" data-trash="purge-chapter" data-id="${esc(chapter.id)}">彻底删除</button></div>`).join('') : '<p class="empty-line">没有已删除的章节。</p>'}`;
    openModal({ title: '回收站', wide: true, hideActions: true, body: `<div id="trash-list">${html}</div>` });
    els.modalBody.onclick = async (event) => {
      const button = event.target.closest('[data-trash]'); if (!button) return; busy(button, true);
      const { trash: type, id } = button.dataset;
      try {
        if (type === 'restore-book') await restoreFromTrash('books', id);
        else if (type === 'restore-chapter') await restoreFromTrash('chapters', id);
        else {
          const label = type === 'purge-book' ? '彻底删除这本书及其所有章节' : '彻底删除这个章节';
          confirmDialog({ title: '彻底删除', message: `${label}？此操作无法撤销。`, confirmLabel: '彻底删除', onConfirm: async () => { await purgeFromTrash(type === 'purge-book' ? 'books' : 'chapters', id); await openTrashModal(); } });
          return;
        }
        await openTrashModal();
      } catch (error) { setModalError(getErrorMessage(error)); busy(button, false); }
    };
  };
  renderList();
}

/* 全文搜索 */
async function openSearch(initial = '', filters = null) {
  openModal({
    title: '全文搜索', wide: true, hideActions: true,
    body: `<div class="search-bar"><input id="global-search-input" type="search" placeholder="搜索章节标题、正文或标签…" autocomplete="off" value="${esc(initial)}"><select id="global-search-book" aria-label="限定书籍"><option value="">全部书籍</option>${state.books.map((book) => `<option value="${esc(book.id)}" ${book.id === state.currentBookId ? 'selected' : ''}>${esc(book.title)}</option>`).join('')}</select><select id="global-search-type" aria-label="文档类型"><option value="">全部格式</option><option value="plain">纯文本</option><option value="markdown">Markdown</option><option value="rich">富文本</option></select></div><div class="search-replace-bar"><input id="global-replace-input" type="text" maxlength="1000" placeholder="替换为…（可留空，表示删除匹配文字）" autocomplete="off" aria-label="替换为"><button id="global-replace-btn" class="btn btn-outline btn-sm" type="button" disabled>全部替换</button></div><div id="global-search-summary" class="hint-text">输入关键词，支持跨书、跨章查找。还可在关键词前加 <code>tag:标签</code> 按标签筛选。批量替换只改正文，每章替换前会自动保存历史快照。</div><div id="search-results"></div>`
  });
  const input = els.modalBody.querySelector('#global-search-input'); const bookSelect = els.modalBody.querySelector('#global-search-book'); const typeSelect = els.modalBody.querySelector('#global-search-type');
  if (filters) { bookSelect.value = filters.bookId; typeSelect.value = filters.docType; }
  const replaceInput = els.modalBody.querySelector('#global-replace-input'); const replaceBtn = els.modalBody.querySelector('#global-replace-btn');
  let seq = 0;
  let lastSearch = null;
  const run = debounce(async () => {
    const raw = input.value.trim(); const summary = els.modalBody.querySelector('#global-search-summary'); const results = els.modalBody.querySelector('#search-results'); if (!results) return;
    const my = ++seq;
    const tags = []; let q = raw; q = q.replace(/(?:^|\s)tag:([^\s]+)/g, (_, tag) => { tags.push(tag); return ' '; }).trim();
    if (!q && !tags.length) { summary.textContent = '输入关键词，支持跨书、跨章查找。可以在关键词前加 tag:标签。'; results.innerHTML = ''; lastSearch = null; if (replaceBtn) replaceBtn.disabled = true; return; }
    summary.textContent = '正在翻找书稿…'; const params = new URLSearchParams(); if (q) params.set('q', q); if (bookSelect.value) params.set('bookId', bookSelect.value); if (typeSelect.value) params.set('docType', typeSelect.value); if (tags.length) params.set('tags', tags.join(','));
    try {
      const data = await api.get(`/api/search?${params.toString()}`); if (my !== seq || !results.isConnected) return;
      lastSearch = { q, tags, bookId: bookSelect.value || undefined, docType: typeSelect.value || undefined, total: data.total };
      if (replaceBtn) replaceBtn.disabled = !data.total;
      summary.textContent = data.total ? `找到 ${data.total} 个章节${data.limited ? '（只显示前面一部分）' : ''}，共 ${data.results.reduce((sum, hit) => sum + (hit.occurrences || 0), 0)} 处命中。` : '没有找到匹配的章节，换个关键词试试。';
      const query = q; results.innerHTML = data.results.map((hit) => {
        const snippet = String(hit.snippet || ''); let body = esc(snippet);
        if (query && hit.matchStart >= 0 && snippet.slice(hit.matchStart, hit.matchStart + query.length).toLowerCase() === query.toLowerCase()) body = `${esc(snippet.slice(0, hit.matchStart))}<mark>${esc(snippet.slice(hit.matchStart, hit.matchStart + query.length))}</mark>${esc(snippet.slice(hit.matchStart + query.length))}`;
        return `<button class="search-hit" type="button" data-search-book="${esc(hit.bookId)}" data-search-chapter="${esc(hit.chapterId)}"><h4>${esc(hit.chapterTitle || '未命名章节')} <small>${esc(hit.bookTitle || '')}${hit.docType ? ` · ${docTypeLabel(hit.docType)}` : ''}${hit.occurrences ? ` · ${hit.occurrences} 处` : ''}</small></h4>${(hit.tags || []).length ? `<small>${hit.tags.map((tag) => `#${esc(tag)}`).join(' ')}</small>` : ''}<p>${body}</p></button>`;
      }).join('');
    } catch (error) { if (my === seq) { summary.textContent = getErrorMessage(error); results.innerHTML = ''; lastSearch = null; if (replaceBtn) replaceBtn.disabled = true; } }
  }, 220);
  input.addEventListener('input', run); bookSelect.addEventListener('change', () => run()); typeSelect.addEventListener('change', () => run());
  els.modalBody.onclick = async (event) => {
    if (event.target.closest('#global-replace-btn')) {
      const q = input.value.trim(); const tags = []; let query = q; query = query.replace(/(?:^|\s)tag:([^\s]+)/g, (_, tag) => { tags.push(tag); return ' '; }).trim();
      if (!query || !lastSearch || lastSearch.q !== query || !lastSearch.total) { notify('请先找到要替换的内容。', { type: 'info' }); return; }
      const replacement = replaceInput.value;
      const targetBook = state.books.find((book) => book.id === lastSearch.bookId);
      const scope = targetBook ? `《${targetBook.title}》` : '全部书籍';
      const filters = { ...lastSearch };
      confirmDialog({
        title: '批量替换正文', confirmLabel: '确认全部替换', danger: false,
        message: `将在${scope}符合当前筛选条件、且你有编辑权限的章节中，把「${query}」替换为「${replacement || '（空）'}」。\n\n当前命中 ${filters.total} 个章节；这只是正文文字替换，不改章节标题。每章改动前都会自动保存一份历史快照，可随时恢复。`,
        onConfirm: async () => {
          const result = await api.post('/api/search/replace', { query: filters.q, replacement, bookId: filters.bookId, docType: filters.docType, tags: filters.tags });
          let reloadWarning = '';
          try { await hardReloadLibrary(); } catch (error) { console.error(error); reloadWarning = ' 编辑器重新载入失败，请手动刷新页面。'; }
          const skipped = result.skipped?.length || 0;
          notify(`已替换 ${result.totalReplaced} 处，涉及 ${result.chapters.length} 章。${skipped ? `另有 ${skipped} 章已跳过。` : ''}${reloadWarning}`, { type: skipped || reloadWarning ? 'info' : 'success' });
          setTimeout(() => { openSearch(filters.q).catch((error) => notify(getErrorMessage(error), { type: 'error' })); }, 30);
        }
      });
      return;
    }
    const hit = event.target.closest('[data-search-book]'); if (!hit) return;
    const { searchBook, searchChapter } = hit.dataset;
    const previous = { query: input.value, bookId: bookSelect.value, docType: typeSelect.value, chapterId: searchChapter };
    const match = lastSearch?.q;
    closeModal({ restoreFocus: false });
    await openChapter(searchBook, searchChapter);
    if (state.activeChapterId !== searchChapter || state.activePluginView) {
      await openSearch(previous.query, previous);
      return;
    }
    state.extra.searchReturn = previous;
    els.returnSearchBtn.hidden = false;
    state.editorRuntime?.focus?.();
    if (match) state.editorRuntime?.revealTextMatch?.(match);
  };
  if (initial) run(); else requestAnimationFrame(() => input.focus());
}

/* 成员与权限 */
function renderMembersInto(bookId, data, onlineIds = new Set()) {
  state.extra.members = data; state.extra.membersBookId = bookId;
  const book = state.books.find((item) => item.id === bookId) || {}; const labels = data.roleLabels || { owner: '书主', editor: '编辑者', viewer: '查看者' };
  const owner = data.owner; const members = data.members || []; const canManage = data.canManage;
  const row = (user, role, isOwner = false) => `<div class="member-row"><span class="avatar">${esc([...(user.displayName || user.username || '翎')][0])}</span><div class="member-main"><strong>${esc(user.displayName || user.username || '未知用户')}${user.id === state.user?.id ? '（我）' : ''}${onlineIds.has(user.id) ? ' <span class="online-dot" title="正在本章协作"></span>' : ''}</strong><small>@${esc(user.username || '')}${isOwner ? ' · 书主' : ''}${user.disabled ? ' · 已停用' : ''}</small></div>${canManage && !isOwner ? `<select class="member-role" data-member-role="${esc(user.id)}" aria-label="成员角色"><option value="editor" ${role === 'editor' ? 'selected' : ''}>编辑者</option><option value="viewer" ${role === 'viewer' ? 'selected' : ''}>查看者</option></select><button class="link-btn" type="button" data-member-action="transfer" data-user-id="${esc(user.id)}" data-name="${esc(user.displayName || user.username)}">转让书主</button><button class="link-btn danger" type="button" data-member-action="remove" data-user-id="${esc(user.id)}" data-name="${esc(user.displayName || user.username)}">移除</button>` : `<span class="role-pill">${esc(isOwner ? labels.owner : labels[user.memberRole] || user.memberRole || '成员')}</span>`}</div>`;
  const body = `<div class="member-summary"><strong>《${esc(book.title || '')}》</strong><small>${canManage ? '你是书主，可以邀请成员并调整他们的权限。' : '只有书主可以管理成员；你可以查看谁在这里。'}</small></div>
    <div class="member-list">${owner ? row(owner, 'owner', true) : ''}${members.map((member) => row(member, member.memberRole, false)).join('')}</div>
    ${canManage ? `<form id="member-add-form" class="inline-form"><input name="username" type="text" placeholder="对方注册时的用户名" required autocomplete="off" aria-label="要邀请的用户名"><select name="role" aria-label="成员角色"><option value="editor">编辑者 · 可写作与整理</option><option value="viewer">查看者 · 只读</option></select><button class="btn btn-primary btn-sm" type="submit">添加成员</button></form>` : ''}
    ${!canManage && data.myRole !== 'owner' ? '<div class="modal-inline-actions"><button class="btn btn-outline btn-sm danger" type="button" data-member-action="leave">退出这本书</button></div>' : '<p class="hint-text">对方接受邀请的方式：由书主在此输入对方已注册的用户名，添加后即可在对方书架中看到这本书。</p>'}<div class="form-error" hidden></div>`;
  return body;
}
function bindMembersModal(bookId) {
  const box = els.modalBody;
  const addForm = box.querySelector('#member-add-form');
  addForm?.addEventListener('submit', async (event) => {
    event.preventDefault(); const button = addForm.querySelector('button[type="submit"]'); const data = formToObject(addForm); if (!data.username) { setModalError('请填写对方的用户名'); return; }
    busy(button, true);
    try { const result = await api.post(`/api/books/${encodeURIComponent(bookId)}/members`, { username: data.username, role: data.role || 'editor' }); renderMembersInto(bookId, result); await openMembersModal(bookId); await refreshLibrary({ bookId, keepEditor: true }); notify('成员已加入这本书。'); }
    catch (error) { setModalError(getErrorMessage(error)); }
    finally { busy(button, false); }
  });
  box.onchange = async (event) => {
    const select = event.target.closest('[data-member-role]'); if (!select) return; const userId = select.dataset.memberRole;
    try { const result = await api.patch(`/api/books/${encodeURIComponent(bookId)}/members/${encodeURIComponent(userId)}`, { role: select.value }); state.extra.members = result; if (state.extra.members === result) { renderMembersInto(bookId, result); await openMembersModal(bookId); } notify('成员角色已更新。'); await refreshLibrary({ bookId, keepEditor: true }); }
    catch (error) { notify(getErrorMessage(error), { type: 'error' }); await openMembersModal(bookId); }
  };
  box.onclick = async (event) => {
    const button = event.target.closest('[data-member-action]'); if (!button) return; const action = button.dataset.memberAction; const userId = button.dataset.userId; const name = button.dataset.name || '这位成员';
    try {
      if (action === 'remove') confirmDialog({ title: '移除成员', message: `确定把 ${name} 移出这本书吗？对方将立刻失去访问权限。`, confirmLabel: '移除成员', onConfirm: async () => { await api.delete(`/api/books/${encodeURIComponent(bookId)}/members/${encodeURIComponent(userId)}`); await refreshLibrary({ bookId, keepEditor: true }); await openMembersModal(bookId); notify('成员已移除。'); } });
      else if (action === 'transfer') confirmDialog({ title: '转让书主', message: `确定把《${activeBook()?.title || '这本书'}》的书主转让给 ${name} 吗？转让后你将变成${labelsForTransfer()}，不能再收回书主身份，除非对方转回给你。`, confirmLabel: '确认转让', onConfirm: async () => { destroyEditor(); await api.post(`/api/books/${encodeURIComponent(bookId)}/transfer-owner`, { userId }); await refreshLibrary({ bookId, chapterId: state.activeChapterId }).catch(() => refreshLibrary()); await openMembersModal(bookId); notify('书主已转让。'); } });
      else if (action === 'leave') confirmDialog({ title: '退出这本书', message: '退出后你将不再看到这本书，除非书主再次邀请你。确定退出吗？', confirmLabel: '退出', onConfirm: async () => { if (state.currentBookId === bookId) destroyEditor(); await api.post(`/api/books/${encodeURIComponent(bookId)}/leave`, {}); await refreshLibrary(); notify('已退出这本书。'); } });
    } catch (error) { notify(getErrorMessage(error), { type: 'error' }); }
  };
}
function labelsForTransfer() { return '编辑者'; }
async function openMembersModal(bookId = state.currentBookId) {
  if (!bookId) return; let data;
  try { data = await api.get(`/api/books/${encodeURIComponent(bookId)}/members`); } catch (error) { notify(getErrorMessage(error), { type: 'error' }); return; }
  const online = new Set((state.peers || []).map((peer) => peer.id).filter(Boolean));
  openModal({ title: '成员与权限', wide: true, hideActions: true, body: renderMembersInto(bookId, data, online) });
  bindMembersModal(bookId);
}

/* 历史版本与文档格式转换 */
function diffTextLines(beforeText, afterText) {
  const before = String(beforeText || '').split('\n'); const after = String(afterText || '').split('\n');
  const n = before.length; const m = after.length;
  // 以段落/行为单位做 LCS；极端长稿退化为集合近似，避免浏览器分配过大的矩阵。
  if (n * m > 4_000_000) {
    const remaining = new Map(); for (const line of before) remaining.set(line, (remaining.get(line) || 0) + 1);
    const rows = before.map((text) => ({ type: 'del', text }));
    for (const text of after) { if (remaining.get(text) > 0) { remaining.set(text, remaining.get(text) - 1); rows.push({ type: 'same', text }); } else rows.push({ type: 'add', text }); }
    return rows;
  }
  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) for (let j = m - 1; j >= 0; j -= 1) dp[i][j] = before[i] === after[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const rows = []; let i = 0; let j = 0;
  while (i < n && j < m) {
    if (before[i] === after[j]) { rows.push({ type: 'same', text: before[i] }); i += 1; j += 1; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { rows.push({ type: 'del', text: before[i] }); i += 1; }
    else { rows.push({ type: 'add', text: after[j] }); j += 1; }
  }
  while (i < n) rows.push({ type: 'del', text: before[i++] });
  while (j < m) rows.push({ type: 'add', text: after[j++] });
  return rows;
}
function renderHistoryDiff(beforeText, afterText) {
  const rows = diffTextLines(beforeText, afterText);
  const added = rows.filter((row) => row.type === 'add').length; const removed = rows.filter((row) => row.type === 'del').length;
  const html = rows.map((row) => `<div class="diff-line diff-${row.type}"><span class="diff-sign" aria-hidden="true">${row.type === 'add' ? '+' : row.type === 'del' ? '−' : ' '}</span><span class="diff-text">${esc(row.text || ' ')}</span></div>`).join('');
  return { added, removed, html: `<div class="diff-summary"><span class="diff-count add">+ ${added} 行</span><span class="diff-count del">− ${removed} 行</span></div><div class="history-diff" role="group" aria-label="历史版本与当前版本的行级对比">${html || '<div class="diff-line diff-same"><span class="diff-text">（两边都是空稿）</span></div>'}</div>` };
}
async function openHistoryModal(chapterId = state.activeChapterId) {
  if (!chapterId) return; let data;
  try { data = await api.get(`/api/chapters/${encodeURIComponent(chapterId)}/history`); } catch (error) { notify(getErrorMessage(error), { type: 'error' }); return; }
  const rows = (data.history || []).map((item) => `<div class="list-row"><div class="list-row-main"><strong>${esc(item.title || '未命名章节')}</strong><small>${esc(fmtDateTime(item.createdAt))} · ${esc(item.reason || '自动保存')} · ${Number(item.wordCount || 0)} 字 · ${docTypeLabel(item.docType)}</small></div><button class="btn btn-outline btn-sm" type="button" data-history-view="${esc(item.id)}">查看</button><button class="btn btn-outline btn-sm" type="button" data-history-diff="${esc(item.id)}">对比当前</button>${canEdit() ? `<button class="btn btn-outline btn-sm" type="button" data-history-restore="${esc(item.id)}">恢复</button>` : ''}</div>`).join('');
  openModal({
    title: '历史版本', wide: true, hideActions: true,
    body: `<p class="hint-text">每次保存前的旧稿、修改正文、格式转换和删除前都会留下快照。恢复会先把当前版本再存一份快照，不会丢掉现在的字。</p><div class="history-list">${rows || '<p class="empty-line">还没有历史快照。开始写作并保存后，这里会慢慢积累起来。</p>'}</div>`
  });
  els.modalBody.onclick = async (event) => {
    const view = event.target.closest('[data-history-view]'); const restore = event.target.closest('[data-history-restore]'); const compare = event.target.closest('[data-history-diff]');
    try {
      if (compare) {
        const [{ snapshot }, { chapter: live }] = await Promise.all([
          api.get(`/api/chapters/${encodeURIComponent(chapterId)}/history/${encodeURIComponent(compare.dataset.historyDiff)}`),
          api.get(`/api/chapters/${encodeURIComponent(chapterId)}`)
        ]);
        const diff = renderHistoryDiff(snapshot.content || '', live.content || '');
        openModal({ title: '与当前版本对比', wide: true, submitLabel: '返回列表', cancelLabel: '', onSubmit: async () => { await openHistoryModal(chapterId); return false; }, body: `<p class="hint-text"><strong>${esc(snapshot.reason || '历史快照')}</strong> · ${esc(fmtDateTime(snapshot.createdAt))}　→　<strong>当前版本</strong>。红色「−」只存在于旧快照，绿色「+」是当前新增或改动的行，未标色为相同段落。</p>${diff.html}` });
        return;
      }
      if (view) {
        const { snapshot } = await api.get(`/api/chapters/${encodeURIComponent(chapterId)}/history/${encodeURIComponent(view.dataset.historyView)}`);
        let text = snapshot.content || ''; if (!text && snapshot.html) { const parser = new DOMParser(); text = parser.parseFromString(snapshot.html, 'text/html').body.innerText || ''; }
        openModal({ title: '历史快照', wide: true, submitLabel: '返回列表', cancelLabel: '', onSubmit: async () => { await openHistoryModal(chapterId); return false; }, body: `<p class="hint-text">${esc(fmtDateTime(snapshot.createdAt))} · ${esc(snapshot.reason || '快照')} · ${Number(snapshot.wordCount || 0)} 字 · ${docTypeLabel(snapshot.docType)}</p><h3 class="snapshot-title">${esc(snapshot.title || '未命名章节')}</h3><pre class="history-preview">${esc(text || '（这个快照没有可预览的正文）')}</pre>` });
      } else if (restore) {
        confirmDialog({ title: '恢复历史版本', message: '恢复后，当前正文会先自动保存为一个新的历史快照，然后换回这个旧版本。你的书稿其他章节不受影响。', confirmLabel: '恢复这个版本', onConfirm: async () => {
          await destroyEditor(); await clearChapterOfflineCache(chapterId); state.extra.preHistory = null;
          const restored = await api.post(`/api/chapters/${encodeURIComponent(chapterId)}/history/${encodeURIComponent(restore.dataset.historyRestore)}/restore`, {});
          if (restored.chapter?.docType === 'rich' || restored.book) { /* REST 返回体可能包含 chapter/book */ }
          const current = await api.get(`/api/chapters/${encodeURIComponent(chapterId)}`).catch(() => null); const bookId = current?.chapter?.bookId || state.currentBookId;
          closeModal(); await refreshLibrary({ bookId, keepEditor: false }); await openChapter(bookId, chapterId, { force: true }); notify('已恢复历史版本，当前版本也已另存为快照。');
        } });
      }
    } catch (error) { notify(getErrorMessage(error), { type: 'error' }); }
  };
}
function openConvertDialog(chapter = state.chapter) {
  if (!chapter) return; if (!canEdit()) { notify('只读成员不能转换章节格式。', { type: 'error' }); return; }
  const current = ['plain', 'markdown', 'rich'].includes(chapter.docType) ? chapter.docType : 'markdown';
  const choices = ['plain', 'markdown', 'rich'].filter((type) => type !== current);
  const targets = choices.map((type) => `<option value="${type}">${docTypeLabel(type)} — ${type === 'plain' ? '不带标记的纯文本；Markdown/富文本格式会转成字面文本' : type === 'markdown' ? '用 Markdown 标记表达标题、强调等排版' : '所见即所得的排版编辑'}</option>`).join('');
  openModal({
    title: '转换章节格式', submitLabel: '转换格式', cancelLabel: '暂不转换',
    body: `<p class="confirm-text">这一章目前是「${docTypeLabel(current)}」。转换会先保存历史快照，原稿可随时恢复。</p><label class="field-label">目标格式<select id="convert-target">${targets}</select></label><ul class="plain-list"><li>转成纯文本：去掉 Markdown/富文本的结构格式，保留全部文字和换行。</li><li>转成 Markdown：标题、加粗、列表、引用、链接等转为 Markdown 标记；颜色、字体、字号、表格合并等富文本样式可能被简化。</li><li>转成富文本：Markdown 语法会解析为可视化排版；纯文本仅转为普通段落，不解析任何标记。</li><li>转换后请检查一遍排版，再继续写作。</li></ul><div class="form-error" hidden></div>`,
    onSubmit: async () => {
      const target = els.modalBody.querySelector('#convert-target')?.value;
      if (!['plain', 'markdown', 'rich'].includes(target) || target === current) throw new Error('请选择不同于当前格式的目标格式');
      if (!editorProviderFor(target)) throw new Error(`${docTypeLabel(target)}编辑器尚未启用。请先在扩展中心启用对应编辑器插件，再转换为该格式。`);
      const ok = await saveCurrent({ silent: true }); if (!ok && state.access?.canWrite !== false) throw new Error('当前内容还没保存成功，请稍后再试');
      await destroyEditor(); await clearChapterOfflineCache(chapter.id);
      try { await api.post(`/api/chapters/${encodeURIComponent(chapter.id)}/convert`, { docType: target }); }
      catch (error) { await openChapter(chapter.bookId, chapter.id, { force: true }).catch(() => {}); throw error; }
      closeModal(); await refreshLibrary({ bookId: chapter.bookId, keepEditor: false }); await openChapter(chapter.bookId, chapter.id, { force: true }); notify(`已转换为${docTypeLabel(target)}。`);
    }
  });
}

/* 等待某章节协作房间就绪（新建章节后立即打开时可能需要短暂重试） */
async function waitForCollaborationReady() { await new Promise((resolve) => setTimeout(resolve, 120)); }

/* ------------------------------ 界面偏好：主题、布局、快捷键与自定义 CSS ------------------------------ */
const PREF_TABS = [['appearance', '外观'], ['layout', '布局与主题'], ['toolbar', '工具栏与状态栏'], ['shortcuts', '快捷键'], ['presets', '我的主题'], ['welcome', '欢迎页'], ['css', '自定义 CSS']];
const TOPBAR_LABELS = { 'plugin-header-actions': '固定工具', 'search-btn': '搜索', 'outline-btn': '大纲', 'members-btn': '成员', 'trash-btn': '回收站', 'admin-btn': '管理', 'theme-btn': '切换主题', 'layout-btn': '界面与布局', 'focus-btn': '专注模式', 'extensions-btn': '工具', 'workspace-more-btn': '更多' };
const STATUS_LABELS = { book: '全书字数', chapter: '本章字数', sync: '同步状态', saved: '保存时间', palette: '命令入口', plugins: '插件状态栏' };
const LAYOUT_PRESETS = {
  morning: { name: '晨光', theme: 'light', accent: '#b55335', bg: '#f1ede4', surface: '#f7f3eb', paper: '#fffdf8', text: '#222922', fontFamily: '', fontSize: 19, lineHeight: 1.95, radius: 14 },
  pine: { name: '松烟', theme: 'light', accent: '#2f6f5e', bg: '#e9efe8', surface: '#f2f6ef', paper: '#fcfdf8', text: '#1f2d29', fontFamily: '', fontSize: 18, lineHeight: 1.9, radius: 12 },
  paper: { name: '暖纸', theme: 'sepia', accent: '#9a5b2d', bg: '#eadfca', surface: '#f3e9d5', paper: '#fbf3e2', text: '#3c3024', fontFamily: '', fontSize: 19, lineHeight: 2, radius: 10 },
  night: { name: '深夜', theme: 'dark', accent: '#df8664', bg: '#111714', surface: '#18221e', paper: '#1b2621', text: '#e8e3d8', fontFamily: '', fontSize: 19, lineHeight: 1.95, radius: 14 },
  contrast: { name: '高对比', theme: 'contrast', accent: '#d8a400', bg: '#000000', surface: '#0b0b0b', paper: '#000000', text: '#ffffff', fontFamily: '', fontSize: 20, lineHeight: 1.9, radius: 0 }
};
const schedulePrefsSave = debounce(async () => {
  try { const result = await api.put('/api/user/preferences', { preferences: state.prefs }); if (result?.preferences) state.prefs = mergePreferences(result.preferences); state.prefsDirty = false; }
  catch (error) { notify(`界面偏好暂未保存：${getErrorMessage(error)}`, { type: 'error' }); }
}, 420);
async function persistPreferencesNow() {
  schedulePrefsSave.cancel();
  const result = await api.put('/api/user/preferences', { preferences: state.prefs });
  if (result?.preferences) state.prefs = mergePreferences(result.preferences);
  state.prefsDirty = false; applyPreferences();
}
function restoreSavedLayoutPrefs(current, item) {
  const saved = JSON.parse(JSON.stringify(item?.prefs || {}));
  delete saved.savedLayouts;
  // 界面方案只记录外观与布局；套用方案时保留当前的方案列表和自定义 CSS。
  return mergePreferences({ ...current, ...saved, savedLayouts: [...(current.savedLayouts || [])], customCss: current.customCss, pluginLayout: '', pluginLayoutBase: null });
}
async function activateSavedLayout(index) {
  const item = state.prefs.savedLayouts?.[Number(index)];
  if (!item?.prefs) { notify('这个界面方案已经不存在了。', { type: 'error' }); return; }
  const next = restoreSavedLayoutPrefs(state.prefs, item);
  const wasRichEnabled = state.prefs.richEditorEnabled !== false;
  if (wasRichEnabled && !next.richEditorEnabled && state.chapter?.docType === 'rich' && state.editorRuntime) {
    const saved = await saveCurrent({ silent: true }).catch(() => false);
    if (!saved) { notify('当前富文本章节尚未保存成功，暂未切换界面方案。', { type: 'error' }); return; }
  }
  state.prefs = next; state.prefsDirty = true; applyPreferences(); renderWelcome();
  try {
    await persistPreferencesNow();
    notify(`已切换到界面方案「${item.name || `方案 ${Number(index) + 1}`}」。`);
  } catch (error) {
    notify(`界面方案已在本页生效，但暂未保存到账号：${getErrorMessage(error)}`, { type: 'error' });
  }
}
async function activatePluginLayout(key) {
  const layout = getPluginLayout(key);
  if (!layout) { notify('这个扩展布局当前不可用，请检查提供它的插件是否已启用。', { type: 'error' }); return; }
  // 连续切换多个扩展布局时始终回到最初套用前的用户布局，而不是在上一个插件布局上叠加。
  const base = state.prefs.pluginLayout && state.prefs.pluginLayoutBase
    ? snapshotLayoutPreferences(state.prefs.pluginLayoutBase)
    : snapshotLayoutPreferences(state.prefs);
  state.prefs = mergePreferences({ ...state.prefs, ...base, ...layout.preferences, pluginLayout: layout.key, pluginLayoutBase: base });
  state.prefsDirty = true; applyPreferences(); renderWelcome();
  try {
    await persistPreferencesNow();
    notify(`已套用扩展布局「${layout.name}」，停用插件后会恢复你原来的布局。`);
  } catch (error) {
    notify(`扩展布局已在本页生效，但暂未保存到账号：${getErrorMessage(error)}`, { type: 'error' });
  }
}
function commitPreferences(patch, options = {}) {
  const next = { ...state.prefs, ...patch };
  // 用户直接用外观控件修改布局字段时，保留当前选择并退出扩展布局的自动回退跟踪。
  if (state.prefs.pluginLayout && Object.keys(patch).some((key) => PLUGIN_LAYOUT_FIELDS.includes(key))) { next.pluginLayout = ''; next.pluginLayoutBase = null; }
  state.prefs = mergePreferences(next);
  state.prefsDirty = true; applyPreferences(); renderWelcome();
  if (options.welcome === false) { /* the welcome section was refreshed above; nothing else to do */ }
  if (options.silent !== true) schedulePrefsSave();
}
function colorValue(value) { return /^#[0-9a-f]{6}$/i.test(String(value || '')) ? value : '#b55335'; }
function prefColorRow(key, label) {
  const value = draftRef?.value?.[key] || '';
  return `<label class="pref-color-row"><span>${esc(label)}</span><input type="color" data-pref-color="${key}" value="${colorValue(value || (key === 'bg' ? '#f3efe6' : key === 'surface' ? '#faf7f0' : key === 'paper' ? '#fffdf8' : key === 'text' ? '#252b26' : '#b55335'))}" aria-label="${esc(label)}取色"><input type="text" data-pref="${key}" value="${esc(value)}" placeholder="默认" maxlength="64" spellcheck="false"><button type="button" class="link-btn" data-pref-action="clear-color" data-color-key="${key}">恢复默认</button></label>`;
}
let draftRef = null;
const PREF_ORDER_DEFS = {
  topbar: { orderKey: 'topbarOrder', hiddenKey: 'topbarHidden', base: TOPBAR_DEFAULT, labels: TOPBAR_LABELS },
  toolbar: { orderKey: 'toolbarOrder', hiddenKey: 'toolbarHidden', base: Object.keys(TOOLBAR_META), labels: Object.fromEntries(Object.entries(TOOLBAR_META).map(([key, meta]) => [key, meta[0]])) },
  status: { orderKey: 'statusOrder', hiddenKey: 'statusHidden', base: STATUS_DEFAULT, labels: STATUS_LABELS }
};
function prefOrderKeys(kind, draft) {
  const def = PREF_ORDER_DEFS[kind]; if (!def) return [];
  const order = uniqueKnownKeys(draft[def.orderKey], def.base);
  for (const key of def.base) if (!order.includes(key)) order.push(key);
  return order;
}
function moveInArray(list, key, direction) {
  const from = list.indexOf(key); if (from < 0) return; const to = clamp(from + direction, 0, list.length - 1); if (from === to) return;
  list.splice(from, 1); list.splice(to, 0, key);
}
function prefOrderList(kind, draft) {
  const def = PREF_ORDER_DEFS[kind]; if (!def) return '';
  const order = prefOrderKeys(kind, draft); const { hiddenKey, orderKey, labels } = def;
  return `<div class="pref-order-list" data-pref-order-list="${kind}">${order.map((key, index) => `<div class="pref-order-row" draggable="true" data-pref-drag-row data-pref-drag-kind="${kind}" data-pref-drag-key="${esc(key)}" title="拖动调整顺序，或使用 ↑ ↓ 按钮"><span class="pref-drag-handle" aria-hidden="true">⠿</span><label class="check-label"><input type="checkbox" data-pref-list="${hiddenKey}" value="${key}" ${draft[hiddenKey].includes(key) ? '' : 'checked'}><span>${esc(labels[key] || key)}</span></label><span class="pref-order-actions"><button type="button" class="ghost icon-btn" data-pref-move="${orderKey}:${key}:-1" ${index === 0 ? 'disabled' : ''} aria-label="上移 ${esc(labels[key] || key)}">↑</button><button type="button" class="ghost icon-btn" data-pref-move="${orderKey}:${key}:1" ${index === order.length - 1 ? 'disabled' : ''} aria-label="下移 ${esc(labels[key] || key)}">↓</button></span></div>`).join('')}</div>`;
}
function renderPreferencesPane(tab, draft) {
  if (tab === 'appearance') {
    return `<div class="pref-section"><h3>主题</h3><div class="pref-chip-row">${Object.entries(THEMES).map(([key, label]) => `<button type="button" class="choice-chip ${!draft.pluginTheme && draft.theme === key ? 'is-active' : ''}" data-pref-theme="${key}">${esc(label)}</button>`).join('')}${(state.pluginHost?.getThemes?.() || []).map((theme) => `<button type="button" class="choice-chip plugin-theme-chip ${draft.pluginTheme === theme.key ? 'is-active' : ''}" data-pref-plugin-theme="${esc(theme.key)}" title="${esc(theme.description || '')}"><i class="theme-dot" style="background:${esc(theme.tokens?.accent || '#b55335')}"></i>${esc(theme.name)}<small>${theme.mode === 'dark' ? '深色' : '浅色'}</small></button>`).join('')}</div><p class="hint-text">内置主题下方仍可微调颜色、字体与圆角；插件主题由扩展提供，停用插件后会回退到内置主题。修改只影响你自己的界面。</p></div>
      <div class="pref-section"><h3>排版与外观</h3><div class="pref-grid">
        <label class="field-label">正文字体<input type="text" data-pref="fontFamily" value="${esc(draft.fontFamily || '')}" placeholder="留空使用主题默认字体，例如 Georgia、KaiTi" maxlength="160"></label>
        <label class="field-label">默认编辑器<select data-pref="editorDefault"><option value="plain" ${draft.editorDefault === 'plain' ? 'selected' : ''}>纯文本 · 不带标记</option><option value="markdown" ${draft.editorDefault !== 'plain' && draft.editorDefault !== 'rich' ? 'selected' : ''}>Markdown · 带语法高亮</option><option value="rich" ${draft.editorDefault === 'rich' ? 'selected' : ''}>富文本 · 所见即所得</option></select></label>
        <label class="check-label pref-wide-check"><input type="checkbox" data-pref-bool="richEditorEnabled" ${draft.richEditorEnabled !== false ? 'checked' : ''}><span>允许使用富文本编辑器（关闭后，已有富文本章节进入只读保护，可查看与导出，不会降级覆盖原稿；还需在扩展中心启用富文本编辑器插件）</span></label>
        <label class="field-label">正文字号 <output data-pref-output="fontSize">${draft.fontSize}</output> px<input type="range" data-pref="fontSize" min="13" max="32" step="1" value="${draft.fontSize}"></label>
        <label class="field-label">行间距 <output data-pref-output="lineHeight">${Number(draft.lineHeight).toFixed(2)}</output><input type="range" data-pref="lineHeight" min="1.3" max="2.8" step="0.05" value="${draft.lineHeight}"></label>
        <label class="field-label">圆角 <output data-pref-output="radius">${draft.radius}</output> px<input type="range" data-pref="radius" min="0" max="28" step="1" value="${draft.radius}"></label>
        <label class="field-label">界面语言<select data-pref="language"><option value="zh" ${draft.language !== 'en' ? 'selected' : ''}>简体中文</option><option value="en" ${draft.language === 'en' ? 'selected' : ''}>English（部分界面）</option></select></label>
      </div></div>
      <div class="pref-section"><h3>自定义颜色</h3><div class="pref-colors">${prefColorRow('accent', '强调色')}${prefColorRow('bg', '背景色')}${prefColorRow('surface', '侧栏 / 顶栏底色')}${prefColorRow('paper', '纸张 / 编辑器底色')}${prefColorRow('text', '正文颜色')}</div><p class="hint-text">颜色支持任意 CSS 颜色值（如 <code>#b55335</code>、<code>rgb(...)</code>）；留空表示沿用主题默认值。</p></div>`;
  }
  if (tab === 'layout') {
    const pluginLayouts = getPluginLayouts();
    const pluginLayoutSection = pluginLayouts.length ? `<div class="pref-section pref-plugin-layouts" id="pref-plugin-layouts"><h3>扩展布局方案 <small>由插件提供</small></h3><p class="hint-text">每个方案是一组预先写好的外观、排版与栏位偏好；套用后仍可在这里继续微调。连续套用不同方案时，总会以你最初的原布局为基准，不会一层层叠加。停用或卸载提供方案的那个插件后，会恢复套用前的原布局；自定义 CSS、快捷键、欢迎页与「我的主题方案」不会被改写。</p><div class="pref-plugin-layout-grid">${pluginLayouts.map((layout) => { const current = draft.pluginLayout === layout.key; const prefs = layout.preferences || {}; const previewStyle = `--demo-bg:${esc(prefs.bg || 'var(--bg)')};--demo-paper:${esc(prefs.paper || 'var(--paper)')};--demo-accent:${esc(prefs.accent || 'var(--accent)')};--demo-text:${esc(prefs.text || 'var(--text)')}`; return `<article class="pref-plugin-layout ${current ? 'is-active' : ''}" data-plugin-layout="${esc(layout.key)}"><div class="pref-plugin-layout-preview" style="${previewStyle}" aria-hidden="true"><span class="pref-plugin-layout-bar"><i></i><i></i><i></i></span><span class="pref-plugin-layout-page"><b>${esc(layout.icon || '翎')}</b><i></i><i></i><i></i></span></div><div class="pref-plugin-layout-info"><div class="pref-plugin-layout-heading"><strong>${esc(layout.name)}</strong><small>${esc(layout.pluginName || layout.pluginId)}</small></div>${layout.description ? `<p>${esc(layout.description)}</p>` : ''}<div class="pref-plugin-layout-foot"><span class="pref-plugin-layout-tags">${prefs.fontSize ? `<em>${Number(prefs.fontSize)} px</em>` : ''}${prefs.panelPosition ? `<em>${prefs.panelPosition === 'bottom' ? '底部抽屉' : prefs.panelPosition === 'left' ? '左侧贴边' : '右侧抽屉'}</em>` : ''}${typeof prefs.sidebarCollapsed === 'boolean' ? `<em>${prefs.sidebarCollapsed ? '收起侧栏' : '展开侧栏'}</em>` : ''}${Array.isArray(prefs.statusHidden) || Array.isArray(prefs.toolbarHidden) || Array.isArray(prefs.topbarHidden) ? '<em>精简栏位</em>' : ''}</span><button type="button" class="btn btn-sm ${current ? 'btn-outline' : 'btn-primary'}" data-pref-plugin-layout="${esc(layout.key)}" ${current ? 'disabled' : ''}>${current ? '正在使用' : '套用布局'}</button></div></div></article>`; }).join('')}</div>${draft.pluginLayout ? `<div class="pref-plugin-layout-status"><span>当前套用了扩展布局<strong>${esc(getPluginLayout(draft.pluginLayout)?.name || draft.pluginLayout)}</strong>。修改下方任意外观或布局控件会退出该方案的自动回退跟踪，但不会改动已经生效的样式。</span><button type="button" class="btn btn-outline btn-sm" data-pref-action="clear-plugin-layout">退出扩展布局</button></div>` : ''}</div>` : '';
    return `${pluginLayoutSection}<div class="pref-section"><h3>一键主题包</h3><p class="hint-text">把一套配色与排版风格套用到当前草稿，仍可在「外观」里继续微调。</p><div class="pref-preset-grid">${Object.entries(LAYOUT_PRESETS).map(([key, pack]) => `<button type="button" class="pref-preset-card" data-pref-layout-preset="${key}"><span class="pref-preset-swatch" style="background:${pack.bg};color:${pack.text};border-color:${pack.accent}"><i style="background:${pack.accent}"></i><b>翎</b><em>${esc(pack.name)}</em></span><small>${esc(pack.name)} · ${esc(THEMES[pack.theme])}</small></button>`).join('')}</div></div>
      <div class="pref-section"><h3>工作台尺寸</h3><div class="pref-grid">
        <label class="field-label">编辑区最大宽度 <output data-pref-output="editorWidth">${draft.editorWidth}</output> px<input type="range" data-pref="editorWidth" min="560" max="1200" step="10" value="${draft.editorWidth}"></label>
        <label class="field-label">侧栏宽度 <output data-pref-output="sidebarWidth">${draft.sidebarWidth}</output> px<input type="range" data-pref="sidebarWidth" min="230" max="400" step="2" value="${draft.sidebarWidth}"></label>
        <label class="field-label">扩展面板位置<select data-pref="panelPosition"><option value="right" ${draft.panelPosition !== 'left' && draft.panelPosition !== 'bottom' ? 'selected' : ''}>右侧抽屉</option><option value="left" ${draft.panelPosition === 'left' ? 'selected' : ''}>左侧贴边</option><option value="bottom" ${draft.panelPosition === 'bottom' ? 'selected' : ''}>底部抽屉</option></select></label>
        <label class="field-label">自动保存等待 <output data-pref-output="autosaveDelay">${draft.autosaveDelay}</output> ms<input type="range" data-pref="autosaveDelay" min="300" max="5000" step="100" value="${draft.autosaveDelay}"></label>
      </div><label class="check-label pref-wide-check"><input type="checkbox" data-pref-bool="sidebarCollapsed" ${draft.sidebarCollapsed ? 'checked' : ''}><span>默认收起侧栏（仍可用顶栏菜单按钮临时展开）</span></label></div>
      <div class="pref-section"><h3>顶栏按钮：显示与顺序</h3><p class="pref-drag-hint"><span>⠿</span> 拖动任意一行调整顺序，也可用 <kbd>↑</kbd> <kbd>↓</kbd> 按钮；拖到工作台边缘即可调整栏宽。</p>${prefOrderList('topbar', draft)}</div>`;
  }
  if (tab === 'toolbar') {
    return `<div class="pref-section"><h3>编辑器工具栏</h3><p class="hint-text">勾选的按钮会显示。拖动任意一行左侧手柄调整顺序，也可以用 ↑ ↓ 按钮。Markdown 与富文本共用的按钮会分别按它们支持的格式显示。</p><p class="pref-drag-hint"><span>⠿</span> 按住拖动排序，松开立即记入草稿。</p>${prefOrderList('toolbar', draft)}</div>
      <div class="pref-section"><h3>底部状态栏</h3><p class="hint-text">勾选要显示的项目，拖动同一行调整先后顺序；状态栏会按这个顺序重新排布。</p><p class="pref-drag-hint"><span>⠿</span> 字数、同步状态与命令入口都可以排序。</p>${prefOrderList('status', draft)}<p class="hint-text">隐藏只是让界面更安静，不会关闭对应功能或快捷键。</p></div>`;
  }
  if (tab === 'shortcuts') {
    const pluginCommands = state.pluginHost?.getCommands?.() || [];
    return `<div class="pref-section"><h3>快捷键</h3><p class="hint-text">点进输入框后直接按下新的组合键即可改绑；按 Backspace 或 Delete 清空。建议保留 Ctrl / Alt 修饰键，避免与输入文字冲突。</p><div class="pref-shortcut-list">${SHORTCUT_ACTIONS.map(([key, label]) => `<label class="pref-shortcut-row"><span>${esc(L(label, { palette: 'Open command palette', search: 'Search all chapters', focus: 'Toggle focus mode', extensions: 'Open extensions', save: 'Save current chapter', newChapter: 'New chapter', newBook: 'New book' }[key] || label))}</span><input type="text" readonly data-shortcut-input="${key}" value="${esc(draft.shortcuts[key] || '')}" placeholder="未绑定" aria-label="${esc(label)}快捷键"><button type="button" class="link-btn" data-pref-action="clear-shortcut" data-shortcut-key="${key}">清除</button></label>`).join('')}</div><div class="pref-inline-actions"><button type="button" class="btn btn-outline btn-sm" data-pref-action="reset-shortcuts">恢复默认快捷键</button></div></div>${pluginCommands.length ? `<div class="pref-section pref-shortcut-plugins"><h3>扩展命令快捷键</h3><p class="hint-text">这些命令由已启用的插件提供。绑定保存在你的个人偏好里；停用插件后对应快捷键不会触发，重新启用后恢复。</p><div class="pref-shortcut-list">${pluginCommands.map((command) => { const own = Object.prototype.hasOwnProperty.call(draft.pluginShortcuts || {}, command.key); const combo = own ? draft.pluginShortcuts[command.key] : (command.shortcut || ''); return `<label class="pref-shortcut-row"><span>${esc(command.title || command.id)} <small class="pref-shortcut-owner">${esc(command.pluginName || command.pluginId)}</small></span><input type="text" readonly data-plugin-shortcut-input="${esc(command.key)}" value="${esc(combo)}" placeholder="${command.shortcut ? `默认 ${esc(command.shortcut)}` : '未绑定'}" aria-label="${esc(command.title || command.id)}快捷键"><button type="button" class="link-btn" data-pref-action="clear-plugin-shortcut" data-plugin-shortcut-key="${esc(command.key)}">清除</button></label>`; }).join('')}</div></div>` : ''}`;
  }
  if (tab === 'presets') {
    const list = draft.savedLayouts || [];
    return `<div class="pref-section"><h3>保存当前界面为一套方案</h3><p class="hint-text">主题、颜色、排版、顶栏与工具栏偏好都会一起保存，不包含书稿内容与自定义 CSS。</p><form class="pref-inline-form" id="pref-save-preset-form"><input id="pref-preset-name" type="text" maxlength="40" placeholder="方案名称，例如「我的夜读模式」"><button type="submit" class="btn btn-primary btn-sm">保存方案</button></form></div>
      <div class="pref-section"><h3>我的主题方案</h3>${list.length ? `<div class="pref-saved-list">${list.map((item, index) => `<div class="pref-saved-row"><div><strong>${esc(item.name || `方案 ${index + 1}`)}</strong><small>${esc(THEMES[item.prefs?.theme] || '浅色')} · ${Number(item.prefs?.fontSize || 19)} px${item.prefs?.accent ? ` · ${esc(item.prefs.accent)}` : ''}</small></div><span class="pref-saved-actions"><button type="button" class="btn btn-outline btn-sm" data-pref-action="apply-saved" data-saved-index="${index}">套用</button><button type="button" class="link-btn danger" data-pref-action="delete-saved" data-saved-index="${index}">删除</button></span></div>`).join('')}</div>` : '<p class="empty-line">还没有保存的方案。调整好界面后，在上方起个名字保存吧。</p>'}<p class="hint-text">方案保存并应用后，可以在命令面板（Ctrl+K）搜索方案名一键切换；套用方案不会覆盖当前自定义 CSS。方案只属于你自己，不会影响其他成员。</p></div>`;
  }
  if (tab === 'welcome') {
    return `<div class="pref-section"><h3>欢迎页文案</h3><p class="hint-text">没有打开章节时，欢迎页会展示这些文字；欢迎页本身也会根据你的书稿显示统计与最近章节。</p><label class="field-label">主标题<input type="text" data-pref="welcomeTitle" value="${esc(draft.welcomeTitle)}" maxlength="80"></label><label class="field-label">副标题<textarea data-pref="welcomeSubtitle" rows="3" maxlength="260">${esc(draft.welcomeSubtitle)}</textarea></label><label class="field-label">插画旁的一行小字<input type="text" data-pref="welcomeNote" value="${esc(draft.welcomeNote)}" maxlength="80"></label><div class="pref-inline-actions"><button type="button" class="btn btn-outline btn-sm" data-pref-action="reset-welcome">恢复默认文案</button></div></div>`;
  }
  if (tab === 'css') {
    return `<div class="pref-section"><h3>自定义 CSS</h3><p class="hint-text">仅作用于你自己的浏览器。可以调整界面细节，也支持 <code>.editor-shell</code>、<code>.editor-toolbar</code>、<code>.paper-card</code> 等类名；保存后立即生效。请只粘贴你信任的 CSS。</p><textarea class="pref-css-input" data-pref="customCss" rows="13" maxlength="20000" spellcheck="false" placeholder="/* 例如：.paper-card { box-shadow: 0 10px 40px rgba(0,0,0,.08); } */">${esc(draft.customCss || '')}</textarea><p class="hint-text">已输入 <span id="pref-css-count">${(draft.customCss || '').length}</span> / 20000 字符。高级 CSS 仅影响显示层，不会改变书稿与协作数据。</p></div>`;
  }
  return '';
}
function openPreferencesModal(tab = 'appearance') {
  let activeTab = PREF_TABS.some(([key]) => key === tab) ? tab : 'appearance';
  let draft = mergePreferences(JSON.parse(JSON.stringify(state.prefs))); draftRef = { value: draft };
  let dragPref = null;
  const render = () => {
    draftRef.value = draft;
    openModal({
      title: '界面与快捷键', wide: true, hideActions: true,
      body: `<div class="pref-shell"><div class="pref-tabs" role="tablist">${PREF_TABS.map(([key, label]) => `<button type="button" role="tab" class="pref-tab ${activeTab === key ? 'is-active' : ''}" data-pref-tab="${key}" aria-selected="${activeTab === key}">${esc(label)}</button>`).join('')}</div><div class="pref-pane">${renderPreferencesPane(activeTab, draft)}</div><div class="pref-foot"><span class="hint-text">修改会在点击「保存并应用」后写入你的账号偏好。</span><span class="pref-foot-actions"><button type="button" class="btn btn-outline btn-sm" data-pref-action="reset-all">恢复全部默认</button><button type="button" class="btn btn-primary btn-sm" data-pref-action="save">保存并应用</button></span></div></div>`
    });
    const body = els.modalBody;
    body.onclick = async (event) => {
      const tabButton = event.target.closest('[data-pref-tab]');
      if (tabButton) { activeTab = tabButton.dataset.prefTab; render(); return; }
      const themeButton = event.target.closest('[data-pref-theme]');
      if (themeButton) { draft.theme = themeButton.dataset.prefTheme; draft.themeFallback = draft.theme; draft.pluginTheme = ''; render(); return; }
      const pluginThemeButton = event.target.closest('[data-pref-plugin-theme]');
      if (pluginThemeButton) { const theme = getPluginTheme(pluginThemeButton.dataset.prefPluginTheme); if (theme) { if (!draft.pluginTheme && THEMES[draft.theme]) draft.themeFallback = draft.theme; draft.pluginTheme = theme.key; draft.theme = theme.mode || 'light'; render(); } return; }
      const pluginLayoutButton = event.target.closest('[data-pref-plugin-layout]');
      if (pluginLayoutButton) {
        const layout = getPluginLayout(pluginLayoutButton.dataset.prefPluginLayout);
        if (layout) {
          const base = draft.pluginLayout && draft.pluginLayoutBase ? snapshotLayoutPreferences(draft.pluginLayoutBase) : snapshotLayoutPreferences(draft);
          // 布局预设只覆盖白名单内的布局字段；主题、欢迎页、快捷键、自定义 CSS 与已存方案保持当前草稿的值。
          Object.assign(draft, mergePreferences({ ...draft, ...base, ...layout.preferences, pluginLayout: layout.key, pluginLayoutBase: base }));
          render();
        }
        return;
      }
      const layoutPreset = event.target.closest('[data-pref-layout-preset]');
      if (layoutPreset) { const pack = LAYOUT_PRESETS[layoutPreset.dataset.prefLayoutPreset]; if (pack) { const { name: _name, ...values } = pack; Object.assign(draft, values, { pluginLayout: '', pluginLayoutBase: null }); render(); } return; }
      const moveButton = event.target.closest('[data-pref-move]');
      if (moveButton) {
        const [listKey, key, direction] = moveButton.dataset.prefMove.split(':'); const kind = Object.keys(PREF_ORDER_DEFS).find((name) => PREF_ORDER_DEFS[name].orderKey === listKey);
        const list = prefOrderKeys(kind, draft); moveInArray(list, key, Number(direction)); draft[listKey] = list;
        if (draft.pluginLayout && PLUGIN_LAYOUT_FIELDS.includes(listKey)) { draft.pluginLayout = ''; draft.pluginLayoutBase = null; }
        render(); return;
      }
      const actionButton = event.target.closest('[data-pref-action]'); if (!actionButton) return;
      const action = actionButton.dataset.prefAction;
      if (action === 'clear-color') { draft[actionButton.dataset.colorKey] = ''; render(); }
      else if (action === 'clear-shortcut') { draft.shortcuts[actionButton.dataset.shortcutKey] = ''; render(); }
      else if (action === 'clear-plugin-shortcut') { draft.pluginShortcuts = draft.pluginShortcuts || {}; draft.pluginShortcuts[actionButton.dataset.pluginShortcutKey] = ''; render(); }
      else if (action === 'reset-shortcuts') { draft.shortcuts = { ...DEFAULT_SHORTCUTS }; draft.pluginShortcuts = {}; render(); }
      else if (action === 'reset-welcome') { const base = defaultPreferences(); draft.welcomeTitle = base.welcomeTitle; draft.welcomeSubtitle = base.welcomeSubtitle; draft.welcomeNote = base.welcomeNote; render(); }
      else if (action === 'apply-saved') { const item = draft.savedLayouts[Number(actionButton.dataset.savedIndex)]; if (item?.prefs) { const keep = draft.savedLayouts; const customCss = draft.customCss; Object.assign(draft, restoreSavedLayoutPrefs(draft, item)); draft.savedLayouts = keep; draft.customCss = customCss; render(); } }
      else if (action === 'delete-saved') { draft.savedLayouts.splice(Number(actionButton.dataset.savedIndex), 1); render(); }
      else if (action === 'clear-plugin-layout') { const base = draft.pluginLayoutBase ? snapshotLayoutPreferences(draft.pluginLayoutBase) : {}; Object.assign(draft, mergePreferences({ ...draft, ...base, pluginLayout: '', pluginLayoutBase: null })); render(); }
      else if (action === 'reset-all') { const keep = draft.savedLayouts || []; draft = mergePreferences(defaultPreferences()); draft.savedLayouts = keep; activeTab = 'appearance'; render(); }
      else if (action === 'save') {
        busy(actionButton, true);
        // 保存时若用户又改过任何布局字段，视为手动微调：退出插件布局跟踪并保留其当前样式。
        let nextPrefs = mergePreferences(draft);
        if (nextPrefs.pluginLayout) {
          const layout = getPluginLayout(nextPrefs.pluginLayout);
          if (!layout || !nextPrefs.pluginLayoutBase || !sameLayoutPreferences(nextPrefs, expectedPluginLayoutPreferences(layout, nextPrefs.pluginLayoutBase))) {
            nextPrefs = mergePreferences({ ...nextPrefs, pluginLayout: '', pluginLayoutBase: null });
          }
        }
        const wasRichEnabled = state.prefs.richEditorEnabled !== false;
        const richPolicyChanged = wasRichEnabled !== (nextPrefs.richEditorEnabled !== false);
        if (richPolicyChanged && !nextPrefs.richEditorEnabled && state.chapter?.docType === 'rich' && state.editorRuntime) {
          const saved = await saveCurrent({ silent: true }).catch(() => false);
          if (!saved) { notify('当前富文本章节尚未保存成功，暂未停用富文本编辑器。', { type: 'error' }); busy(actionButton, false); return; }
        }
        state.prefs = nextPrefs; state.prefsDirty = true; applyPreferences(); renderWelcome(); schedulePrefsSave.cancel();
        persistPreferencesNow().then(async () => {
          closeModal(); notify('界面偏好已保存并应用。');
          if (richPolicyChanged && state.activeChapterId && state.chapter?.docType === 'rich') await openChapter(state.currentBookId, state.activeChapterId, { force: true });
        }).catch((error) => { notify(`界面偏好暂未保存：${getErrorMessage(error)}`, { type: 'error' }); schedulePrefsSave(); }).finally(() => busy(actionButton, false));
      }
    };
    body.oninput = (event) => {
      const target = event.target; const key = target.dataset?.pref;
      if (key) {
        const value = target.type === 'range' || target.type === 'number' ? Number(target.value) : target.value;
        draft[key] = value;
        if (draft.pluginLayout && PLUGIN_LAYOUT_FIELDS.includes(key)) { draft.pluginLayout = ''; draft.pluginLayoutBase = null; }
        if (target.type === 'range' || target.type === 'number') { const out = body.querySelector(`[data-pref-output="${key}"]`); if (out) out.textContent = key === 'lineHeight' ? Number(value).toFixed(2) : String(value); const colorInput = body.querySelector(`[data-pref-color="${key}"]`); if (colorInput && /^#[0-9a-f]{6}$/i.test(String(value))) colorInput.value = value; }
        if (key === 'customCss') { const count = body.querySelector('#pref-css-count'); if (count) count.textContent = String(target.value.length); }
        if (key === 'accent' || key === 'bg' || key === 'surface' || key === 'paper' || key === 'text') { const picker = body.querySelector(`[data-pref-color="${key}"]`); if (picker && /^#[0-9a-f]{6}$/i.test(String(value))) picker.value = value; }
        return;
      }
      const colorKey = target.dataset?.prefColor;
      if (colorKey) { draft[colorKey] = target.value; if (draft.pluginLayout) { draft.pluginLayout = ''; draft.pluginLayoutBase = null; } const text = body.querySelector(`[data-pref="${colorKey}"]`); if (text) text.value = target.value; return; }
      const listKey = target.dataset?.prefList;
      if (listKey) { const next = new Set(draft[listKey] || []); if (target.checked) next.delete(target.value); else next.add(target.value); draft[listKey] = [...next]; if (draft.pluginLayout && PLUGIN_LAYOUT_FIELDS.includes(listKey)) { draft.pluginLayout = ''; draft.pluginLayoutBase = null; } return; }
      const boolKey = target.dataset?.prefBool;
      if (boolKey) { draft[boolKey] = target.checked; if (draft.pluginLayout && PLUGIN_LAYOUT_FIELDS.includes(boolKey)) { draft.pluginLayout = ''; draft.pluginLayoutBase = null; } }
    };
    const finishPrefDrag = () => {
      if (!dragPref) return;
      dragPref = null; for (const node of body.querySelectorAll('.pref-order-row')) node.classList.remove('is-dragging', 'is-drag-over-before', 'is-drag-over-after');
    };
    body.ondragstart = (event) => {
      const row = event.target.closest?.('[data-pref-drag-row]'); if (!row) return;
      dragPref = { kind: row.dataset.prefDragKind, key: row.dataset.prefDragKey };
      row.classList.add('is-dragging');
      if (event.dataTransfer) { event.dataTransfer.effectAllowed = 'move'; try { event.dataTransfer.setData('text/plain', `${dragPref.kind}:${dragPref.key}`); } catch { /* 某些浏览器限制自定义拖拽数据 */ } }
    };
    body.ondragover = (event) => {
      if (!dragPref) return;
      const row = event.target.closest?.('[data-pref-drag-row]'); if (!row || row.dataset.prefDragKind !== dragPref.kind) return;
      event.preventDefault(); if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      for (const node of body.querySelectorAll('.pref-order-row')) node.classList.remove('is-drag-over-before', 'is-drag-over-after');
      if (row.dataset.prefDragKey === dragPref.key) return;
      const rect = row.getBoundingClientRect(); row.classList.add(event.clientY > rect.top + rect.height / 2 ? 'is-drag-over-after' : 'is-drag-over-before');
    };
    body.ondrop = (event) => {
      if (!dragPref) return;
      const row = event.target.closest?.('[data-pref-drag-row]'); if (!row || row.dataset.prefDragKind !== dragPref.kind) return;
      event.preventDefault(); const { kind, key } = dragPref; const targetKey = row.dataset.prefDragKey;
      const def = PREF_ORDER_DEFS[kind]; let list = prefOrderKeys(kind, draft);
      if (key !== targetKey && list.includes(key) && list.includes(targetKey)) {
        const rect = row.getBoundingClientRect(); const after = event.clientY > rect.top + rect.height / 2;
        list = list.filter((item) => item !== key); const targetIndex = list.indexOf(targetKey); list.splice(targetIndex + (after ? 1 : 0), 0, key);
        draft[def.orderKey] = list;
        if (draft.pluginLayout && PLUGIN_LAYOUT_FIELDS.includes(def.orderKey)) { draft.pluginLayout = ''; draft.pluginLayoutBase = null; }
      }
      finishPrefDrag(); render();
    };
    body.ondragend = finishPrefDrag;
    // 输入过程中不重绘（避免打断滑块拖动）；提交 change 后再反映“已退出扩展布局跟踪”的界面状态。
    body.onchange = () => { if (activeTab === 'layout' && !draft.pluginLayout && state.prefs.pluginLayout) render(); };
    body.onkeydown = (event) => {
      const input = event.target.closest('[data-shortcut-input],[data-plugin-shortcut-input]'); if (!input) return;
      event.preventDefault(); event.stopPropagation();
      const pluginKey = input.dataset.pluginShortcutInput;
      if (['Backspace', 'Delete'].includes(event.key)) { if (pluginKey) { draft.pluginShortcuts = draft.pluginShortcuts || {}; draft.pluginShortcuts[pluginKey] = ''; } else draft.shortcuts[input.dataset.shortcutInput] = ''; input.value = ''; return; }
      const combo = comboFromEvent(event); if (!combo) return;
      if (pluginKey) { draft.pluginShortcuts = draft.pluginShortcuts || {}; draft.pluginShortcuts[pluginKey] = combo; } else draft.shortcuts[input.dataset.shortcutInput] = combo;
      input.value = combo;
    };
    body.onsubmit = (event) => {
      if (event.target.id !== 'pref-save-preset-form') return;
      event.preventDefault(); const nameInput = body.querySelector('#pref-preset-name'); const name = String(nameInput?.value || '').trim();
      if (!name) { notify('请先给方案起个名字。', { type: 'error' }); nameInput?.focus(); return; }
      const snapshot = JSON.parse(JSON.stringify(draft)); delete snapshot.savedLayouts; delete snapshot.pluginLayout; delete snapshot.pluginLayoutBase; snapshot.customCss = '';
      draft.savedLayouts = [...(draft.savedLayouts || []), { name: name.slice(0, 40), prefs: snapshot }]; render(); notify('方案已保存到当前草稿，点击「保存并应用」后生效。', { duration: 2400 });
    };
  };
  render();
}
function comboFromEvent(event) {
  const raw = event.key; if (['Control', 'Meta', 'Alt', 'Shift'].includes(raw)) return null;
  const parts = []; if (event.ctrlKey || event.metaKey) parts.push('Ctrl'); if (event.altKey) parts.push('Alt'); if (event.shiftKey) parts.push('Shift');
  let key = raw === ' ' ? 'Space' : raw.length === 1 ? raw.toUpperCase() : raw;
  if (!key) return null; parts.push(key); return parts.join('+');
}
function eventMatchesShortcut(event, combo) {
  if (!combo) return false; const parts = String(combo).split('+'); const key = parts[parts.length - 1]; const mods = new Set(parts.slice(0, -1));
  if (Boolean(event.ctrlKey || event.metaKey) !== mods.has('Ctrl')) return false;
  if (Boolean(event.altKey) !== mods.has('Alt')) return false;
  if (Boolean(event.shiftKey) !== mods.has('Shift')) return false;
  const raw = event.key === ' ' ? 'Space' : event.key.length === 1 ? event.key.toUpperCase() : event.key;
  return raw === key || raw.toLowerCase() === key.toLowerCase();
}

/* ------------------------------ 账号、快捷键弹窗与插件声明式设置 ------------------------------ */
function openShortcutsModal() { openPreferencesModal('shortcuts'); }
function describeSessionDevice(agent) {
  const ua = String(agent || '');
  if (!ua) return '未知设备';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\/|FxiOS\//.test(ua) ? 'Firefox' : /Chrome\/|CriOS\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  const system = /Android/.test(ua) ? 'Android' : /iPhone|iPad|iPod/.test(ua) ? 'iOS' : /Windows NT/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  return [browser, system].filter(Boolean).join(' · ') || '其他浏览器';
}
async function refreshAccountSessions() {
  const box = id('account-session-list'); if (!box) return;
  try {
    const { sessions = [] } = await api.get('/api/auth/sessions');
    if (!id('account-session-list')) return;
    const others = sessions.filter((session) => !session.current).length;
    const summary = id('account-session-summary');
    if (summary) summary.textContent = `当前账号共有 ${sessions.length} 个有效登录${others ? `，其中 ${others} 个在其他设备上` : ''}。退出某个设备后，它需要重新输入密码。`;
    const revokeOthersBtn = $('[data-account-action="revoke-others"]', els.modalBody);
    if (revokeOthersBtn) { revokeOthersBtn.disabled = others === 0; revokeOthersBtn.hidden = sessions.length === 0; }
    box.innerHTML = sessions.length ? sessions.map((session) => `<div class="account-session ${session.current ? 'is-current' : ''}"><div class="account-session-main"><strong title="${esc(session.device || '')}">${esc(describeSessionDevice(session.device))}${session.current ? ' <span class="badge green">当前设备</span>' : ''}</strong><small>最近活动 ${esc(fmtDateTime(session.lastSeenAt))} · 登录于 ${esc(fmtDateTime(session.createdAt))} · 有效至 ${esc(fmtDateTime(session.expiresAt))}</small></div>${session.current ? '' : `<button type="button" class="btn btn-outline btn-sm" data-account-session="${esc(session.id)}">退出此设备</button>`}</div>`).join('') : '<p class="empty-line">暂时没有读取到有效的登录记录。</p>';
  } catch (error) {
    if (id('account-session-list')) box.innerHTML = `<p class="hint-text">暂时无法读取登录设备：${esc(getErrorMessage(error))}</p>`;
  }
}
function openAccountModal() {
  const multi = state.authMode === 'multi'; const user = state.user || {};
  openModal({
    title: '账号与偏好', wide: true, hideActions: true,
    body: `<div class="account-grid"><div class="account-card"><span class="user-avatar big">${esc([...(user.displayName || user.username || '翎')][0])}</span><div><strong>${esc(user.displayName || user.username || '本地作者')}</strong><p class="hint-text">${multi ? `@${esc(user.username || '')} · ${user.role === 'owner' ? '书主 / 书房主人' : user.role === 'admin' ? '书房管理员' : '书房成员'}` : '本地兼容模式 · 不需要登录'}</p></div></div>
      <div class="account-links"><button type="button" class="btn btn-outline btn-sm" data-account-action="preferences">界面与排版</button><button type="button" class="btn btn-outline btn-sm" data-account-action="shortcuts">快捷键</button><button type="button" class="btn btn-outline btn-sm" data-account-action="about">关于翎 · 更新记录</button>${multi ? '' : '<button type="button" class="btn btn-outline btn-sm" data-account-action="admin">管理本地书房</button>'}</div>
      ${multi && deviceAccountsAvailable() ? '<section class="account-sessions"><div class="account-sessions-head"><div><h3>此设备记住的账号</h3><p class="hint-text">切换前会先保存当前稿件；忘记当前账号不会立即退出。</p></div><button class="btn btn-outline btn-sm" type="button" data-account-action="add">添加账号</button></div><div id="modal-device-accounts" class="account-session-list" hidden></div></section>' : ''}
      ${multi ? `<form id="password-change-form" class="form-stack account-password"><h3>修改密码</h3><p class="hint-text">修改后，其他设备上的登录会失效，当前设备保持登录。</p><label class="field-label">当前密码<input name="currentPassword" type="password" autocomplete="current-password" required></label><label class="field-label">新密码<input name="newPassword" type="password" autocomplete="new-password" required minlength="8" maxlength="128" placeholder="8–128 位"></label><div class="form-error" hidden></div><button type="submit" class="btn btn-primary btn-sm">更新密码</button></form>` : ''}
      ${multi ? `<section class="account-sessions" aria-labelledby="account-sessions-title"><div class="account-sessions-head"><div><h3 id="account-sessions-title">登录与设备</h3><p id="account-session-summary" class="hint-text">正在读取登录记录…</p></div><button type="button" class="btn btn-outline btn-sm" data-account-action="revoke-others" disabled>退出其他设备</button></div><div id="account-session-list" class="account-session-list" aria-live="polite"><p class="hint-text">正在读取登录记录…</p></div></section>` : ''}
      <div class="account-foot">${multi ? '<button type="button" class="btn btn-danger-ghost btn-sm" data-account-action="logout">退出登录</button>' : ''}<span class="hint-text">账号资料与偏好保存在 ${multi ? '你的服务器' : '当前进程'}。</span></div></div>`
  });
  els.modalBody.onclick = async (event) => {
    if (await handleDeviceAccountClick(event, (message) => notify(message, { type: 'error' }), id('modal-device-accounts'))) return;
    const sessionButton = event.target.closest('[data-account-session]');
    if (sessionButton) {
      busy(sessionButton, true);
      try { await api.delete(`/api/auth/sessions/${encodeURIComponent(sessionButton.dataset.accountSession)}`); notify('已退出该设备上的登录。'); await refreshAccountSessions(); }
      catch (error) { notify(getErrorMessage(error), { type: 'error' }); busy(sessionButton, false); }
      return;
    }
    const button = event.target.closest('[data-account-action]'); if (!button) return;
    const action = button.dataset.accountAction;
    if (action === 'preferences') openPreferencesModal('appearance');
    else if (action === 'shortcuts') openPreferencesModal('shortcuts');
    else if (action === 'admin') openAdminModal();
    else if (action === 'about') { closeModal(); void releaseNotes.openHistory(); }
    else if (action === 'add') {
      openModal({ title: '添加并切换账号', submitLabel: '登录并切换', body: `<form class="form-stack"><label class="field-label">用户名<input name="username" required maxlength="32" autocomplete="username"></label><label class="field-label">密码<input name="password" type="password" required maxlength="256" autocomplete="current-password"></label>${rememberAccountField()}<p class="hint-text">如果希望之后免输密码切回当前账号，请先确认当前账号已被记住。</p><div class="form-error" hidden></div></form>`, onSubmit: async ({ form }) => {
        if (!form.reportValidity()) return false;
        const data = new FormData(form);
        await prepareAccountSwitch();
        await api.post('/api/auth/login', { username: data.get('username'), password: data.get('password'), remember: data.has('remember') });
        form.reset(); reloadForAccount();
      } });
    }
    else if (action === 'revoke-others') {
      confirmDialog({
        title: '退出其他设备？', message: '除当前设备外，其他浏览器或手机上的登录都会失效，需要重新输入密码。', confirmLabel: '退出其他设备', danger: true,
        onConfirm: async () => {
          try { const result = await api.delete('/api/auth/sessions'); notify(result.revoked ? `已退出其他 ${result.revoked} 个设备。` : '没有其他已登录的设备。'); await refreshAccountSessions(); }
          catch (error) { notify(getErrorMessage(error), { type: 'error' }); }
          return false;
        }
      });
    }
    else if (action === 'logout') {
      closeModal(); try { await saveCurrent({ silent: true }).catch(() => {}); await api.post('/api/auth/logout', {}); localStorage.removeItem('ling.lastPlace'); location.reload(); }
      catch (error) { notify(getErrorMessage(error), { type: 'error' }); }
    }
  };
  els.modalBody.onsubmit = async (event) => {
    if (event.target.id !== 'password-change-form') return; event.preventDefault();
    const form = event.target; const button = $('button[type=submit]', form); busy(button, true);
    try { const data = formToObject(form); await api.post('/api/auth/change-password', { currentPassword: data.currentPassword, newPassword: data.newPassword }); form.reset(); notify('密码已更新。其他设备上的登录已退出。'); }
    catch (error) { const box = $('.form-error', form); if (box) { box.textContent = getErrorMessage(error); box.hidden = false; } notify(getErrorMessage(error), { type: 'error' }); }
    finally { busy(button, false); }
  };
  if (multi) void refreshAccountSessions();
  if (multi && deviceAccountsAvailable()) void fillDeviceAccounts(id('modal-device-accounts'));
}
async function openSchemaSettings(pluginId, bookId = null) {
  const plugin = state.plugins.find((item) => item.id === pluginId && item.active); if (!plugin) return;
  const scopeBook = bookId || null; let data;
  try { data = await api.get(`/api/plugins/${encodeURIComponent(pluginId)}/settings${scopeBook ? `?bookId=${encodeURIComponent(scopeBook)}` : ''}`); }
  catch (error) { notify(getErrorMessage(error), { type: 'error' }); return; }
  if (!state.plugins.includes(plugin)) return;
  const fields = data.schema || []; const values = data.values || {};
  if (!fields.length) { openModal({ title: `${plugin.name} · 设置`, pluginId, submitLabel: '', body: '<p class="empty-line">这个插件没有声明可配置项，也没有提供自定义设置页面。</p>' }); return; }
  const currentBook = activeBook(); const canUseBook = Boolean(currentBook);
  const body = `<p class="hint-text">${esc(plugin.name)} 声明了 ${fields.length} 个设置项。带「用户」标记的只保存为你自己的偏好；带「本书」标记的按当前书籍分别保存${isAdmin() ? '；带「全局」标记的由管理员保存并对所有成员生效' : ''}。</p>
    ${canUseBook ? `<label class="field-label pref-scope-select">设置作用域<select id="schema-scope"><option value="personal" ${scopeBook ? '' : 'selected'}>我的个人设置${scopeBook ? '' : '（本书专用项使用默认值）'}</option><option value="book" ${scopeBook ? 'selected' : ''}>《${esc(currentBook.title || '当前书籍')}》的书籍设置</option></select></label>` : ''}
    <div class="plugin-settings-form">${fields.map((field) => {
      if (field.scope === 'global' && !isAdmin()) return '';
      const value = values[field.key] ?? field.default; const scopeLabel = field.scope === 'book' ? '本书' : field.scope === 'global' ? '全局' : '用户'; const common = `data-settings-key="${esc(field.key)}" data-settings-type="${esc(field.type)}"`;
      let control = '';
      if (field.type === 'boolean') control = `<label class="check-label"><input type="checkbox" ${common} ${value ? 'checked' : ''}><span>${value ? '开启' : '关闭'}</span></label>`;
      else if (field.type === 'number') control = `<input type="number" ${common} value="${Number(value)}" min="${field.min}" max="${field.max}" step="${field.step}">`;
      else if (field.type === 'select') control = `<select ${common}>${(field.options || []).map((option) => `<option value="${esc(option.value)}" ${String(option.value) === String(value) ? 'selected' : ''}>${esc(option.label || option.value)}</option>`).join('')}</select>`;
      else if (field.type === 'textarea') control = `<textarea ${common} rows="3" maxlength="${field.maxLength || 4000}" placeholder="${esc(field.placeholder || '')}">${esc(value ?? '')}</textarea>`;
      else control = `<input type="text" ${common} value="${esc(value ?? '')}" maxlength="${field.maxLength || 200}" placeholder="${esc(field.placeholder || '')}">`;
      return `<div class="schema-field ${field.scope === 'book' && !scopeBook ? 'is-book-only' : ''}"><div class="schema-field-head"><label class="field-label">${esc(field.label || field.key)} <span class="plugin-cap">${scopeLabel}</span></label></div>${control}<p class="hint-text">${esc(field.description || '')}${field.scope === 'book' && !scopeBook ? '（选择了「本书设置」后生效）' : ''}</p></div>`;
    }).join('')}</div><p class="hint-text">保存后写入对应作用域；部分插件需要回到扩展中心重新加载或重新打开面板后才会读取新设置。</p>`;
  openModal({
    title: `${plugin.name} · 设置`, pluginId, wide: true, body, submitLabel: '保存设置',
    onSubmit: async () => {
      const out = {}; let useBook = scopeBook;
      const scopeSelect = id('schema-scope'); if (scopeSelect) useBook = scopeSelect.value === 'book' ? currentBook.id : null;
      for (const field of fields) {
        if (field.scope === 'book' && !useBook) continue;
        if (field.scope === 'global' && !isAdmin()) continue;
        const input = els.modalBody.querySelector(`[data-settings-key="${CSS.escape(field.key)}"]`); if (!input) continue;
        if (field.type === 'boolean') out[field.key] = input.checked;
        else if (field.type === 'number') out[field.key] = Number(input.value);
        else if (field.type === 'select') out[field.key] = input.value;
        else out[field.key] = input.value;
      }
      const result = await api.put(`/api/plugins/${encodeURIComponent(pluginId)}/settings`, { values: out, bookId: useBook });
      notify(`${plugin.name} 的设置已保存。`);
      if (state.drawerOpen) { renderDrawer(); }
      return result;
    }
  });
  const scopeSelect = id('schema-scope'); if (scopeSelect) scopeSelect.addEventListener('change', () => { openSchemaSettings(pluginId, scopeSelect.value === 'book' ? currentBook.id : null); });
  for (const input of els.modalBody.querySelectorAll('[data-settings-type="boolean"]')) {
    input.addEventListener('change', () => { const label = input.closest('label')?.querySelector('span'); if (label) label.textContent = input.checked ? '开启' : '关闭'; });
  }
}

/* ------------------------------ 管理：成员账号、邀请、备份与整库迁移 ------------------------------ */
async function openAdminModal(tab = 'users') {
  if (!isAdmin()) { notify('只有书房管理员可以打开管理面板。', { type: 'error' }); return; }
  const active = ['users', 'invites', 'backups', 'library'].includes(tab) ? tab : 'users'; const multi = state.authMode === 'multi';
  const manages = canManageBookroom();
  let users = [], invites = [], backups = [], registrations = [], resets = [], loadError = '';
  try {
    const [u, b] = await Promise.all([api.get('/api/auth/users'), api.get('/api/backups')]); users = u.users || []; backups = b.backups || []; state.extra.backupInfo = { autoIntervalMs: b.autoIntervalMs ?? (b.autoIntervalHours ? b.autoIntervalHours * 3600000 : 0), autoIntervalHours: b.autoIntervalHours, keepAuto: b.keepAuto, lastError: b.lastError || '', lastAutoAt: b.lastAutoAt || null, nextAutoAt: b.nextAutoAt || null };
    if (multi && active === 'invites') {
      const [i, r] = await Promise.all([api.get('/api/auth/invites'), api.get('/api/auth/registration-requests')]);
      invites = i.invites || []; registrations = r.requests || [];
    }
    if (multi && active === 'users') resets = (await api.get('/api/auth/password-resets')).requests || [];
  } catch (error) { loadError = getErrorMessage(error); }
  const userRows = users.map((user) => {
    const isSelf = user.id === state.user?.id;
    const canModify = multi && manages && !isSelf && user.role !== 'owner' && (user.role !== 'steward' || state.user?.role === 'owner');
    const roles = canModify ? ['member', 'admin', ...(state.user?.role === 'owner' ? ['steward'] : [])] : [user.role];
    const actions = canModify ? `<span class="admin-row-actions"><button type="button" class="btn btn-outline btn-sm" data-user-toggle="${esc(user.id)}" data-user-disabled="${user.disabled ? '0' : '1'}">${user.disabled ? '启用' : '停用'}</button>${user.disabled ? `<button type="button" class="btn btn-outline btn-sm" data-user-disposition="${esc(user.id)}">书稿处置…</button><button type="button" class="link-btn danger" data-user-delete="${esc(user.id)}">删除用户…</button>` : ''}</span>` : '';
    return `<div class="admin-row"><span class="user-avatar">${esc([...(user.displayName || user.username || '作')][0])}</span><div class="admin-row-main"><strong>${esc(user.displayName || user.username || '未命名')} ${isSelf ? '<small>（你）</small>' : ''}</strong><small>@${esc(user.username || '—')} · ${user.disabled ? '已停用' : '正常'} · 加入于 ${esc(fmtDateTime(user.createdAt))}</small></div><select data-user-role="${esc(user.id)}" aria-label="用户角色" ${canModify ? '' : 'disabled'}>${roles.map((role) => `<option value="${role}" ${user.role === role ? 'selected' : ''}>${esc(bookroomRoleLabel(role))}</option>`).join('')}</select>${actions}</div>`;
  }).join('') || '<p class="empty-line">还没有用户。</p>';
  const inviteRows = invites.map((invite) => `<div class="admin-row"><div class="admin-row-main"><strong><code class="invite-code">${esc(invite.code || invite.id)}</code></strong><small>角色：${invite.role === 'admin' ? '管理员' : '成员'} · 已用 ${invite.uses || 0}/${invite.maxUses || 1} · ${invite.revokedAt ? '已撤销' : invite.expiresAt ? `有效至 ${esc(fmtDateTime(invite.expiresAt))}` : '长期有效'}${invite.expired ? ' · 已过期' : ''}</small></div><button type="button" class="link-btn danger" data-invite-revoke="${esc(invite.id)}" ${invite.revokedAt ? 'disabled' : ''}>撤销</button></div>`).join('') || '<p class="empty-line">还没有邀请码。创建一个，发给信任的人。</p>';
  const backupRows = backups.map((backup) => `<div class="admin-row"><div class="admin-row-main"><strong>${esc(backup.filename || backup.id)}</strong><small>${esc(backup.kind === 'auto' ? '自动备份' : backup.kind === 'pre-restore' ? '恢复前快照' : '手动备份')} · ${esc(fmtDateTime(backup.createdAt))} · ${(Number(backup.size ?? backup.sizeBytes ?? 0) / 1024).toFixed(1)} KB${backup.reason ? ` · ${esc(backup.reason)}` : ''}</small></div><span class="admin-row-actions"><a class="btn btn-outline btn-sm" href="/api/backups/${encodeURIComponent(backup.id)}/download" download>下载</a>${state.user?.role === 'owner' ? `<button type="button" class="btn btn-outline btn-sm" data-backup-verify="${esc(backup.id)}">检查备份</button><button type="button" class="btn btn-outline btn-sm" data-backup-restore="${esc(backup.id)}">恢复</button>` : ''}<button type="button" class="link-btn danger" data-backup-delete="${esc(backup.id)}">删除</button></span></div>`).join('') || '<p class="empty-line">还没有备份。点击「立即备份」保存一份完整快照。</p>';
  const tabs = `<div class="pref-tabs admin-tabs">${[['users', '用户与角色'], ['invites', '邀请与注册'], ['backups', '备份与恢复'], ['library', '整库导入导出']].map(([key, label]) => `<button type="button" role="tab" class="pref-tab ${active === key ? 'is-active' : ''}" data-admin-tab="${key}">${label}</button>`).join('')}</div>`;
  let pane = '';
  if (active === 'users') pane = `<div class="pref-section"><h3>书房成员</h3><p class="hint-text">${multi ? '只有主人可以任免书房主理。书房角色不改变任何书稿的所有权或协作权限。' : '当前为本地兼容模式：只有你一个本地作者。'}</p><div class="admin-list">${userRows}</div></div>${multi ? `<div class="pref-section"><h3>密码重置申请</h3><p class="hint-text">请通过原有可信联系方式核对申请人本人，再向本人索取核对码。批准后由申请人自己设置新密码。</p><div class="admin-list">${resets.map((r) => `<div class="admin-row"><div class="admin-row-main"><strong>${esc(r.displayName || r.username)}</strong><small>@${esc(r.username)} · ${r.status === 'approved' ? '已批准' : '待审批'} · ${esc(fmtDateTime(r.createdAt))}</small></div>${r.status === 'pending' ? `<button class="btn btn-outline btn-sm" type="button" data-reset-approve="${esc(r.id)}">核对并批准</button>` : ''}<button class="link-btn danger" type="button" data-reset-reject="${esc(r.id)}">拒绝</button></div>`).join('') || '<p class="empty-line">暂无密码重置申请。</p>'}</div></div>` : ''}`;
  else if (active === 'invites') {
    const open = state.bootstrap?.registrationOpen !== false;
    const newInvite = state.extra.newInvite;
    pane = `<div class="pref-section"><h3>注册开关</h3><div class="admin-toggle-row"><div><strong>${open ? '允许凭邀请码注册' : '已暂停新注册'}</strong><p class="hint-text">即使关闭，已登录用户与已有邀请仍可使用；关闭后新账号注册会被拒绝。</p></div><button type="button" class="btn ${open ? 'btn-outline' : 'btn-primary'} btn-sm" data-admin-registration="${open ? 'close' : 'open'}">${open ? '暂停新注册' : '重新开放注册'}</button></div></div>
      <div class="pref-section"><h3>创建邀请码</h3><form id="invite-create-form" class="invite-form"><label class="field-label">角色<select name="role"><option value="member">成员（可被授予书稿权限）</option><option value="admin">管理员（可管理书房）</option></select></label><label class="field-label">最多使用次数<input name="maxUses" type="number" min="1" max="100" value="1"></label><label class="field-label">有效小时数<input name="expiresInHours" type="number" min="0.1" step="0.1" value="72"></label><button type="submit" class="btn btn-primary btn-sm">生成邀请码</button></form>${newInvite ? `<div class="invite-result"><strong>新邀请码已生成</strong><code class="invite-code">${esc(newInvite.code)}</code><span class="hint-text">只在这里完整显示一次，请复制并发送给对方；对方在登录页「用邀请码注册」输入。</span><button type="button" class="btn btn-outline btn-sm" data-invite-copy="${esc(newInvite.code)}">复制邀请码</button></div>` : ''}</div>
      ${multi ? `<div class="pref-section"><h3>无邀请码注册申请</h3><p class="hint-text">开启后，没有邀请码的人可提交申请，批准前不能登录。批准后获得普通成员账号。</p>${manages ? `<button class="btn btn-outline btn-sm" type="button" data-reg-settings>${state.bootstrap?.registrationApplicationsOpen ? '关闭无邀请码申请' : '开启无邀请码申请'}</button>` : ''}<div class="admin-list">${registrations.filter((r) => r.status === 'pending').map((r) => `<div class="admin-row"><div class="admin-row-main"><strong>${esc(r.displayName || r.username)}</strong><small>@${esc(r.username)} · ${esc(fmtDateTime(r.createdAt))}</small></div><button class="btn btn-outline btn-sm" type="button" data-reg-id="${esc(r.id)}" data-reg-decision="approve">批准</button><button class="link-btn danger" type="button" data-reg-id="${esc(r.id)}" data-reg-decision="reject">拒绝</button></div>`).join('') || '<p class="empty-line">暂无待审批的注册申请。</p>'}</div></div>` : ''}
      <div class="pref-section"><h3>已有邀请</h3><div class="admin-list invite-scroll" tabindex="0" aria-label="已有邀请">${inviteRows}</div></div>`;
  } else if (active === 'backups') {
    const info = state.extra.backupInfo || {};
    const autoPolicy = !info.autoIntervalMs ? '自动定时备份已关闭。' : info.autoIntervalHours ? `自动备份间隔：每 ${info.autoIntervalHours} 小时，保留最近 ${info.keepAuto ?? '若干'} 份自动备份。` : `自动备份间隔：每 ${Math.round(info.autoIntervalMs / 1000)} 秒，保留最近 ${info.keepAuto ?? '若干'} 份自动备份。`;
    const autoState = info.autoIntervalMs ? `<p class="hint-text">自动备份状态：${info.lastAutoAt ? `上次成功 ${esc(fmtDateTime(info.lastAutoAt))}` : '尚无自动备份记录'}${info.nextAutoAt ? ` · 下次检查 ${esc(fmtDateTime(info.nextAutoAt))}` : ''}。只在书稿内容有变化时新增备份，内容未变会跳过。</p>` : '';
    pane = `<div class="pref-section"><div class="admin-head-row"><div><h3>完整备份</h3><p class="hint-text">每份备份包含书稿、历史、账号（密码哈希）、协作状态、插件数据与设置。${autoPolicy}</p>${autoState}</div><button type="button" class="btn btn-primary btn-sm" data-backup-now>立即备份</button></div>${info.lastError ? `<p class="error-text">上次自动备份失败：${esc(info.lastError)}</p>` : ''}<div class="admin-warning">恢复备份会替换当前全部数据，所有在线成员会重新载入书稿；恢复前系统会自动再保存一份当前快照。建议先下载一份备份到安全的位置。</div></div><div class="pref-section"><h3>备份记录</h3><div class="admin-list">${backupRows}</div></div>`;
  } else pane = `<div class="pref-section"><h3>导出整库</h3><p class="hint-text">导出为一本可迁移的 JSON 文件，包含书稿、章节、历史快照、大纲与标签（不包含账号密码与插件数据）。适合迁移到另一台服务器或做离线留档。</p><a class="btn btn-outline btn-sm" href="/api/library/export" download>下载整库 JSON</a></div><div class="pref-section"><h3>导入整库</h3><p class="hint-text">导入会把文件里的书稿加入当前书房，并为同名书籍自动加「（导入）」后缀，不会覆盖已有书稿。请只导入你自己信任的 JSON。</p><button type="button" class="btn btn-primary btn-sm" data-library-import>选择 JSON 文件并导入</button></div>`;
  openModal({ title: '书房管理', wide: true, hideActions: true, body: `<div class="admin-shell">${tabs}<div class="admin-pane">${loadError ? `<p class="error-text">${esc(loadError)}</p>` : ''}${pane}</div></div>` });
  els.modalBody.onclick = async (event) => {
    const tabBtn = event.target.closest('[data-admin-tab]'); if (tabBtn) { openAdminModal(tabBtn.dataset.adminTab); return; }
    const dispositionBtn = event.target.closest('[data-user-disposition]');
    if (dispositionBtn) {
      const user = users.find((entry) => entry.id === dispositionBtn.dataset.userDisposition);
      if (user?.disabled) await openUserDispositionModal(user);
      return;
    }
    const deleteUserBtn = event.target.closest('[data-user-delete]');
    if (deleteUserBtn) {
      const user = users.find((entry) => entry.id === deleteUserBtn.dataset.userDelete);
      if (!user?.disabled) return;
      confirmDialog({
        title: '永久删除用户', confirmLabel: '删除用户',
        message: `确定删除 @${user.username} 吗？账号和登录记录将被删除，此操作无法撤销。书稿与协作历史会保留；如果该用户仍拥有书稿，需先转让书主。`,
        onConfirm: async () => {
          await api.delete(`/api/auth/users/${encodeURIComponent(user.id)}`);
          notify('用户已删除。');
          await openAdminModal('users');
        }
      });
      return;
    }
    const regSetting = event.target.closest('[data-reg-settings]');
    if (regSetting) {
      busy(regSetting, true);
      try { const { registrationApplicationsOpen } = await api.put('/api/auth/registration-requests/settings', { open: !state.bootstrap?.registrationApplicationsOpen }); state.bootstrap = { ...state.bootstrap, registrationApplicationsOpen }; await openAdminModal('invites'); }
      catch (error) { notify(getErrorMessage(error), { type: 'error' }); } finally { busy(regSetting, false); }
      return;
    }
    const regDecision = event.target.closest('[data-reg-decision]');
    if (regDecision) {
      busy(regDecision, true);
      try { await api.patch(`/api/auth/registration-requests/${encodeURIComponent(regDecision.dataset.regId)}`, { decision: regDecision.dataset.regDecision }); await openAdminModal('invites'); }
      catch (error) { notify(getErrorMessage(error), { type: 'error' }); } finally { busy(regDecision, false); }
      return;
    }
    const resetApprove = event.target.closest('[data-reset-approve]');
    const resetReject = event.target.closest('[data-reset-reject]');
    if (resetApprove || resetReject) {
      const approving = Boolean(resetApprove);
      const resetId = resetApprove?.dataset.resetApprove || resetReject.dataset.resetReject;
      openModal({ title: approving ? '核对密码重置申请' : '拒绝密码重置申请', submitLabel: approving ? '批准重置' : '拒绝申请', body: `${approving ? `<form id="reset-approval-form" class="form-stack"><small>申请编号：${esc(resetId)}</small><label class="field-label">申请人提供的核对码<input name="verificationCode" required maxlength="16" autocomplete="off" spellcheck="false"></label><label><input name="identityVerified" required type="checkbox"> 我已通过原有可信联系方式确认是账号本人</label></form>` : '<p>拒绝后，此申请不能用来设置新密码。</p>'}<div class="form-error" hidden></div>`, onSubmit: async () => {
        const form = id('reset-approval-form');
        if (approving && !form?.reportValidity()) return false;
        const values = approving ? new FormData(form) : null;
        await api.patch(`/api/auth/password-resets/${encodeURIComponent(resetId)}`, approving ? { decision: 'approve', verificationCode: values.get('verificationCode'), identityVerified: values.has('identityVerified') } : { decision: 'reject' });
        await openAdminModal('users'); return false;
      } });
      return;
    }
    const regBtn = event.target.closest('[data-admin-registration]'); if (regBtn) { try { const next = regBtn.dataset.adminRegistration === 'open'; const result = await api.put('/api/auth/registration', { open: next }); state.bootstrap = { ...(state.bootstrap || {}), registrationOpen: result.registrationOpen ?? result.open ?? next }; notify(next ? '已开放邀请码注册。' : '已暂停新注册。'); openAdminModal('invites'); } catch (error) { notify(getErrorMessage(error), { type: 'error' }); } return; }
    const revokeBtn = event.target.closest('[data-invite-revoke]'); if (revokeBtn) { try { await api.delete(`/api/auth/invites/${encodeURIComponent(revokeBtn.dataset.inviteRevoke)}`); notify('邀请码已撤销。'); openAdminModal('invites'); } catch (error) { notify(getErrorMessage(error), { type: 'error' }); } return; }
    const copyBtn = event.target.closest('[data-invite-copy]'); if (copyBtn) { try { await navigator.clipboard.writeText(copyBtn.dataset.inviteCopy); notify('邀请码已复制。'); } catch { notify('复制失败，请手动选中邀请码复制。', { type: 'error' }); } return; }
    const backupNow = event.target.closest('[data-backup-now]'); if (backupNow) { busy(backupNow, true); try { const result = await api.post('/api/backups', { reason: 'manual' }); state.extra.newInvite = null; notify(`已创建备份${result.backup?.filename ? `：${result.backup.filename}` : ''}。`); await openAdminModal('backups'); } catch (error) { notify(getErrorMessage(error), { type: 'error' }); busy(backupNow, false); } return; }
    const backupVerify = event.target.closest('[data-backup-verify]');
    if (backupVerify) {
      busy(backupVerify, true);
      try {
        const result = await api.post(`/api/backups/${encodeURIComponent(backupVerify.dataset.backupVerify)}/verify`, {});
        notify(`备份检查通过：${result.fileCount} 个文件，未执行恢复。`, { type: 'success' });
      } catch (error) {
        notify(`备份检查未通过：${getErrorMessage(error)}`, { type: 'error' });
      } finally { busy(backupVerify, false); }
      return;
    }
    const backupDelete = event.target.closest('[data-backup-delete]'); if (backupDelete) { confirmDialog({ title: '删除备份', message: '删除后这份备份无法恢复；现有书稿不会受影响。', confirmLabel: '删除备份', onConfirm: async () => { await api.delete(`/api/backups/${encodeURIComponent(backupDelete.dataset.backupDelete)}`); notify('备份已删除。'); openAdminModal('backups'); return false; } }); return; }
    const backupRestore = event.target.closest('[data-backup-restore]'); if (backupRestore) { confirmDialog({ title: '从备份恢复全部数据', message: '这会用所选备份替换服务器当前的全部书稿、历史与设置，所有在线成员都会重新载入。恢复前会自动为当前状态再保存一份快照。确定继续吗？', confirmLabel: '恢复这份备份', onConfirm: async () => { notify('正在恢复备份，请稍候…', { type: 'info' }); try { await api.post(`/api/backups/${encodeURIComponent(backupRestore.dataset.backupRestore)}/restore`, {}); closeModal(); notify('备份已恢复，正在重新载入书稿…'); await hardReloadLibrary({ reloadPreferences: true }); } catch (error) { notify(getErrorMessage(error), { type: 'error' }); } return false; } }); return; }
    if (event.target.closest('[data-library-import]')) { closeModal(); els.fileInput.value = ''; els.fileInput.click(); }
  };
  els.modalBody.onchange = async (event) => {
    const roleSelect = event.target.closest('[data-user-role]'); if (roleSelect) { try { await api.patch(`/api/auth/users/${encodeURIComponent(roleSelect.dataset.userRole)}`, { role: roleSelect.value }); notify('用户角色已更新。'); await openAdminModal('users'); } catch (error) { notify(getErrorMessage(error), { type: 'error' }); await openAdminModal('users'); } }
  };
  els.modalBody.onsubmit = async (event) => {
    if (event.target.id !== 'invite-create-form') return; event.preventDefault(); const form = event.target; const button = $('button[type=submit]', form); busy(button, true);
    try { const data = formToObject(form); const result = await api.post('/api/auth/invites', { role: data.role, maxUses: Number(data.maxUses), expiresInHours: Number(data.expiresInHours) }); state.extra.newInvite = result.invite; notify('邀请码已生成。'); await openAdminModal('invites'); }
    catch (error) { notify(getErrorMessage(error), { type: 'error' }); busy(button, false); }
  };
  els.modalBody.querySelectorAll('[data-user-toggle]').forEach((button) => button.addEventListener('click', async () => { busy(button, true); try { await api.patch(`/api/auth/users/${encodeURIComponent(button.dataset.userToggle)}`, { disabled: button.dataset.userDisabled === '1' }); notify(button.dataset.userDisabled === '1' ? '用户已停用。' : '用户已重新启用。'); await openAdminModal('users'); } catch (error) { notify(getErrorMessage(error), { type: 'error' }); busy(button, false); } }));
}

async function openUserDispositionModal(user) {
  let data;
  try {
    data = await api.get(`/api/auth/users/${encodeURIComponent(user.id)}/book-disposition`);
  } catch (error) {
    notify(getErrorMessage(error), { type: 'error' });
    return;
  }
  const books = Array.isArray(data?.books) ? data.books : [];
  const recipients = Array.isArray(data?.recipients) ? data.recipients : [];
  const displayName = user.displayName || user.username || user.id;
  if (!books.length) {
    openModal({
      title: `书稿处置 · ${displayName}`,
      submitLabel: '返回用户管理',
      cancelLabel: '关闭',
      body: `<p>停用账号 <strong>@${esc(user.username || user.id)}</strong> 名下已没有书稿（含回收站）。</p><p class="hint-text">如需清理该账号，可返回「用户与角色」执行删除。</p>`,
      onSubmit: async () => { await openAdminModal('users'); return false; }
    });
    return;
  }
  const canTransfer = recipients.length > 0;
  const bookRows = books.map((book) => `<label class="disposition-book-row"><input type="checkbox" data-disposition-book value="${esc(book.id)}" checked><span class="disposition-book-meta"><strong>${esc(book.title || '未命名书籍')}${book.trashedAt ? ' <span class="role-pill">回收站</span>' : ''}</strong><small>协作者 ${Number(book.collaboratorCount || 0)} 人 · 更新于 ${esc(fmtDateTime(book.updatedAt))}</small></span></label>`).join('');
  const recipientOptions = recipients.map((r) => `<option value="${esc(r.id)}">${esc(r.displayName || r.username)} (@${esc(r.username)} · ${esc(bookroomRoleLabel(r.role))})</option>`).join('');
  openModal({
    title: `书稿处置 · ${displayName}`,
    wide: true,
    submitLabel: canTransfer ? '确认转让书主' : '返回用户管理',
    cancelLabel: '返回',
    body: `<form id="disposition-form" class="form-stack">
      <p class="hint-text">原书主 <strong>@${esc(user.username || user.id)}</strong> 名下共有 <strong>${books.length}</strong> 本书稿（含回收站）。此操作仅转让所有权，不会暴露正文、不会删除章节或历史、不会移出回收站，且会清除原书主的插件授权。</p>
      ${canTransfer ? `
      <label class="field-label">接收新书主<select name="targetUserId" required>${recipientOptions}</select></label>
      <label class="disposition-book-row"><input type="checkbox" name="transferAll" data-disposition-all><span>转让名下全部 ${books.length} 本书稿（含回收站）</span></label>
      <div class="plugin-access-chapters-head"><span data-disposition-count>已选 ${books.length} / ${books.length} 本</span><span class="plugin-access-chapter-btns"><button type="button" class="link-btn" data-disposition-select-all>全选</button><button type="button" class="link-btn" data-disposition-select-none>清空</button></span></div>
      <div class="disposition-book-list" data-disposition-list>${bookRows}</div>
      <label class="field-label">转让原因（1–160 字，将记入书房操作日志）<input name="reason" type="text" required maxlength="160" placeholder="例如：停用账号交接" autocomplete="off"></label>
      ` : '<div class="admin-warning">当前没有可接收书稿的活跃账号，无法执行转让。请先确保存在其他未停用成员。</div>'}
      <div class="form-error" hidden></div>
    </form>`,
    onSubmit: async () => {
      if (!canTransfer) { await openAdminModal('users'); return false; }
      setModalError('');
      const form = id('disposition-form');
      const targetUserId = form?.querySelector('[name="targetUserId"]')?.value || '';
      const transferAll = Boolean(form?.querySelector('[data-disposition-all]')?.checked);
      const reason = String(form?.querySelector('[name="reason"]')?.value || '').replace(/[\r\n]+/g, ' ').trim();
      const bookIds = [...els.modalBody.querySelectorAll('[data-disposition-book]:checked')].map((input) => input.value);
      if (!targetUserId) { setModalError('请选择接收书稿的新书主。'); return false; }
      if (!transferAll && !bookIds.length) { setModalError('请至少选择 1 本书稿，或勾选「转让名下全部书稿」。'); return false; }
      if (!reason || reason.length > 160) { setModalError('请填写 1–160 字的转让原因。'); return false; }
      const payload = transferAll ? { targetUserId, all: true, reason } : { targetUserId, bookIds, reason };
      try {
        const result = await api.post(`/api/auth/users/${encodeURIComponent(user.id)}/book-disposition`, payload);
        const count = Array.isArray(result?.transferredIds) ? result.transferredIds.length : (transferAll ? books.length : bookIds.length);
        const remaining = Number(result?.remainingCount || 0);
        notify(`已原子转让 ${count} 本书稿${remaining > 0 ? `，名下还剩 ${remaining} 本。` : '，名下已无书稿。'}`);
        if (remaining > 0) await openUserDispositionModal(user);
        else await openAdminModal('users');
        return false;
      } catch (error) {
        if (error?.status === 409) {
          notify('书稿归属已变化，正在刷新列表…', { type: 'error' });
          await openUserDispositionModal(user);
          return false;
        }
        throw error;
      }
    }
  });
  const syncCount = () => {
    const allChecked = Boolean(els.modalBody.querySelector('[data-disposition-all]')?.checked);
    const inputs = [...els.modalBody.querySelectorAll('[data-disposition-book]')];
    inputs.forEach((input) => { input.disabled = allChecked; });
    const count = allChecked ? books.length : inputs.filter((input) => input.checked).length;
    const badge = els.modalBody.querySelector('[data-disposition-count]');
    if (badge) badge.textContent = allChecked ? `已选全部 ${books.length} 本` : `已选 ${count} / ${books.length} 本`;
  };
  els.modalBody.onchange = (event) => {
    if (event.target.closest('[data-disposition-all]') || event.target.closest('[data-disposition-book]')) {
      syncCount();
      setModalError('');
    }
  };
  els.modalBody.onclick = (event) => {
    const allBtn = event.target.closest('[data-disposition-select-all]');
    const noneBtn = event.target.closest('[data-disposition-select-none]');
    if (!allBtn && !noneBtn) return;
    const allToggle = els.modalBody.querySelector('[data-disposition-all]');
    if (allToggle) allToggle.checked = false;
    els.modalBody.querySelectorAll('[data-disposition-book]').forEach((input) => { input.checked = Boolean(allBtn); input.disabled = false; });
    syncCount();
    setModalError('');
  };
}
/* ------------------------------ 命令面板、快捷键与全局交互 ------------------------------ */
const MOBILE_VIEWPORT_QUERY = '(max-width: 900px)';
let viewportSyncFrame = 0;
let revealCaretTimer = 0;
let lastViewportSignature = '';
function isMobileViewport() { return window.matchMedia(MOBILE_VIEWPORT_QUERY).matches; }
function revealEditorCaret() {
  revealCaretTimer = 0;
  if (!isMobileViewport()) return;
  const focused = document.activeElement;
  if (!focused || focused === document.body) return;
  try {
    // cacheEls 将 #editor 映射到 els.editor；编辑器根节点是 .editor-mount。
    if (els.editor?.contains(focused)) { state.editorRuntime?.ensureCaretVisible?.(); return; }
    if (focused.matches?.('input, textarea, select, [contenteditable="true"]')) {
      focused.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  } catch { /* 输入框或编辑器已销毁时忽略 */ }
}
function scheduleRevealCaret(delay = 70) {
  if (!isMobileViewport()) return;
  clearTimeout(revealCaretTimer);
  revealCaretTimer = setTimeout(() => { revealCaretTimer = 0; requestAnimationFrame(revealEditorCaret); }, delay);
}
/** 用 visualViewport 同步应用高度，兼容触屏软键盘、地址栏收缩与横竖屏切换。 */
function syncViewportMetrics() {
  if (viewportSyncFrame) return;
  viewportSyncFrame = requestAnimationFrame(() => {
    viewportSyncFrame = 0;
    if (!els.appView) return;
    const viewport = window.visualViewport;
    const zoomed = Boolean(viewport && Number.isFinite(viewport.scale) && viewport.scale > 1.05);
    const layoutHeight = Math.max(200, Math.round(window.innerHeight || document.documentElement.clientHeight || 600));
    const visibleHeight = Math.max(200, Math.round(viewport && !zoomed ? Math.min(viewport.height, layoutHeight) : layoutHeight));
    const keyboardInset = viewport && !zoomed ? Math.max(0, Math.round(layoutHeight - (viewport.height + viewport.offsetTop))) : 0;
    const mobile = isMobileViewport();
    const keyboardOpen = mobile && keyboardInset >= 100;
    const signature = `${visibleHeight}|${keyboardOpen ? keyboardInset : 0}|${mobile ? 'mobile' : 'desktop'}`;
    if (signature === lastViewportSignature) return;
    lastViewportSignature = signature;
    const rootStyle = document.documentElement.style;
    rootStyle.setProperty('--app-height', `${visibleHeight}px`);
    rootStyle.setProperty('--keyboard-height', `${keyboardOpen ? keyboardInset : 0}px`);
    document.documentElement.classList.toggle('keyboard-open', keyboardOpen);
    if (mobile) scheduleRevealCaret(40);
  });
}
function bindViewportAdapter() {
  if (state.extra.viewportBound) return;
  state.extra.viewportBound = true;
  window.addEventListener('resize', syncViewportMetrics, { passive: true });
  window.addEventListener('orientationchange', () => setTimeout(syncViewportMetrics, 120), { passive: true });
  window.visualViewport?.addEventListener('resize', syncViewportMetrics, { passive: true });
  window.visualViewport?.addEventListener('scroll', syncViewportMetrics, { passive: true });
  document.addEventListener('focusin', (event) => {
    if (!isMobileViewport()) return;
    const target = event.target;
    if (target?.closest?.('.editor-mount .cm-content, .editor-mount .ProseMirror')) scheduleRevealCaret(100);
  });
  syncViewportMetrics();
}

function toggleSidebar(force) {
  if (isMobileViewport()) {
    const open = force === undefined ? !state.sidebarOpen : Boolean(force);
    if (open && state.outlineOpen) { state.outlineOpen = false; if (els.outlinePanel) els.outlinePanel.hidden = true; }
    state.sidebarOpen = open; if (els.mobileScrim) els.mobileScrim.hidden = !open;
    applyPreferences();
  } else {
    state.sidebarOpen = false; if (els.mobileScrim) els.mobileScrim.hidden = true;
    const collapsed = force === undefined ? !state.prefs.sidebarCollapsed : !force;
    // 手动收起/展开侧栏也视为用户接管布局；commitPreferences 会退出扩展布局的自动回退跟踪。
    commitPreferences({ sidebarCollapsed: collapsed });
  }
}
function toggleFocus(force) {
  const want = force === undefined ? !state.focusMode : Boolean(force);
  if (want === state.focusMode) return;
  state.focusMode = want;
  if (want) { closeContextMenu(); awaitSafe(closeDrawer()); closePalette({ restoreFocus: false }); }
  applyPreferences(); updateChrome();
  const button = id('focus-btn'); if (button) button.setAttribute('aria-pressed', String(want));
  if (want && state.editorRuntime?.focus) { try { state.editorRuntime.focus(); } catch { /* focus 失败不影响专注模式 */ } }
}
let typewriterFrame = 0;
function scheduleTypewriterCenter() {
  if (!state.typewriterMode || typewriterFrame || !state.editorRuntime?.centerCaretInViewport) return;
  typewriterFrame = requestAnimationFrame(() => {
    typewriterFrame = 0;
    if (state.typewriterMode) state.editorRuntime?.centerCaretInViewport?.();
  });
}
function toggleTypewriterMode(force) {
  const want = force === undefined ? !state.typewriterMode : Boolean(force);
  state.typewriterMode = want;
  try { localStorage.setItem('ling.typewriterMode', want ? '1' : '0'); } catch { /* ignore */ }
  els.appView?.classList.toggle('typewriter-mode', want);
  if (want) scheduleTypewriterCenter();
  notify(want ? '已开启打字机模式：输入时光标行将自动保持居中。' : '已关闭打字机模式。', { duration: 2200 });
}
function openTypesetModal() {
  if (!state.chapter || !state.editorRuntime) { notify('请先打开一个章节。'); return; }
  if (!canEdit() || state.editorReadOnly) { notify('当前章节为只读状态，不能排版。', { type: 'error' }); return; }
  const docType = state.chapter.docType || 'markdown';
  if (docType === 'rich') {
    notify('富文本章节保留可视化排版，请使用富文本工具栏调整格式。', { type: 'info' });
    return;
  }
  const isPlain = docType === 'plain';
  openModal({
    title: `中文一键排版 · ${state.chapter.title || '当前章节'}`,
    submitLabel: '应用排版',
    body: `<form id="typeset-form" class="form-stack">
      <p class="hint-text">整理当前${isPlain ? '纯文本' : ' Markdown '}章节的段落与空行；支持按 <kbd>Ctrl+Z</kbd> 一键撤销。</p>
      ${isPlain ? '<label class="disposition-book-row"><input type="checkbox" name="indent" checked><span>段首自动加两个全角空格（　　）</span></label>' : '<p class="hint-text">Markdown 模式会自动保护代码块、标题、引用和列表结构。</p>'}
      <label class="disposition-book-row"><input type="checkbox" name="normalizeBlankLines" checked><span>清理行尾多余空格，并将连续空行合并为单个空行</span></label>
      <label class="disposition-book-row"><input type="checkbox" name="fixPunctuation"><span>标点规范（<code>...</code> → <code>……</code>，<code>--</code> → <code>——</code>）</span></label>
      <div class="form-error" hidden></div>
    </form>`,
    onSubmit: async () => {
      const form = id('typeset-form');
      const currentText = state.editorRuntime?.getDocumentText?.() ?? '';
      const result = typesetChineseText(currentText, {
        docType,
        indent: isPlain && Boolean(form?.querySelector('[name="indent"]')?.checked),
        normalizeBlankLines: Boolean(form?.querySelector('[name="normalizeBlankLines"]')?.checked),
        fixPunctuation: Boolean(form?.querySelector('[name="fixPunctuation"]')?.checked)
      });
      if (!result.changed) {
        notify('当前章节排版已经很整洁，无需改动。');
        return;
      }
      state.editorRuntime.replaceDocumentText(result.text);
      notify('已完成一键排版（可按 Ctrl+Z 撤销）。');
    }
  });
}
function openImportManuscriptModal(bookId) {
  const book = state.books.find((item) => item.id === bookId); if (!book) return;
  if (!['owner', 'editor'].includes(book.role)) { notify('只有书主和编辑者可以导入文稿。', { type: 'error' }); return; }
  let rawText = '';
  let fileName = '';
  let parsed = { chapters: [], warning: '' };
  const defaultDocType = book.defaultDocType === 'plain' ? 'plain' : 'markdown';
  const volumes = (book.volumes || []).map((v) => `<option value="${esc(v.id)}">${esc(v.title)}</option>`).join('');
  openModal({
    title: `导入文稿（自动分章） · ${book.title || '未命名书籍'}`,
    wide: true,
    submitLabel: '开始导入',
    body: `<form id="import-manuscript-form" class="form-stack">
      <p class="hint-text">选择本地 <code>.txt</code> 或 <code>.md</code> 文稿，自动识别章回标题并批量创建章节（单次最多 500 章）。</p>
      <label class="field-label">选择文稿文件<input type="file" name="file" accept=".txt,.md,.markdown,text/plain,text/markdown" required></label>
      <div class="plugin-access-row" style="margin:0">
        <label class="field-label">分章方式<select name="mode">
          <option value="auto" selected>智能识别（第X章/回/节、序章、Chapter 等）</option>
          <option value="markdown">按 Markdown 一/二级标题（# / ##）</option>
          <option value="single">整篇合并为单个章节</option>
          <option value="regex">自定义标题正则</option>
        </select></label>
        <label class="field-label">章节格式<select name="docType">
          <option value="plain" ${defaultDocType === 'plain' ? 'selected' : ''}>纯文本</option>
          <option value="markdown" ${defaultDocType === 'markdown' ? 'selected' : ''}>Markdown</option>
        </select></label>
        <label class="field-label" data-import-regex-wrap hidden style="grid-column:1 / -1">自定义正则（匹配整行作为章节标题）<input type="text" name="customPattern" placeholder="例如：^第[0-9]+话"></label>
        <label class="field-label" style="grid-column:1 / -1">导入到分卷<select name="volumeId"><option value="">未分卷</option>${volumes}</select></label>
      </div>
      <div data-import-summary class="hint-text">尚未选择文件。</div>
      <div data-import-preview class="import-preview-list" hidden></div>
      <div class="form-error" hidden></div>
    </form>`,
    onSubmit: async () => {
      setModalError('');
      if (!rawText.trim()) { setModalError('请先选择一个非空的 TXT 或 Markdown 文件。'); return false; }
      if (!parsed.chapters.length) { setModalError(parsed.warning || '未能解析出有效章节。'); return false; }
      const form = id('import-manuscript-form');
      const docType = form?.querySelector('[name="docType"]')?.value === 'plain' ? 'plain' : 'markdown';
      const volumeId = form?.querySelector('[name="volumeId"]')?.value || null;
      const summaryEl = els.modalBody.querySelector('[data-import-summary]');
      let firstCreatedId = null;
      let created = 0;
      for (const ch of parsed.chapters) {
        if (summaryEl) summaryEl.textContent = `正在导入 ${created + 1} / ${parsed.chapters.length}：${ch.title}…`;
        const res = await api.post(`/api/books/${encodeURIComponent(bookId)}/chapters`, {
          title: ch.title,
          content: ch.content,
          docType,
          volumeId
        });
        if (!firstCreatedId && res?.chapter?.id) firstCreatedId = res.chapter.id;
        created += 1;
      }
      await refreshLibrary({ bookId, keepEditor: true });
      if (firstCreatedId) await openChapter(bookId, firstCreatedId);
      notify(`已成功导入 ${created} 个章节。`);
    }
  });
  const refreshPreview = () => {
    const form = id('import-manuscript-form');
    const mode = form?.querySelector('[name="mode"]')?.value || 'auto';
    const customPattern = form?.querySelector('[name="customPattern"]')?.value || '';
    const regexWrap = els.modalBody.querySelector('[data-import-regex-wrap]');
    if (regexWrap) regexWrap.hidden = mode !== 'regex';
    const summaryEl = els.modalBody.querySelector('[data-import-summary]');
    const previewEl = els.modalBody.querySelector('[data-import-preview]');
    if (!rawText) {
      if (summaryEl) summaryEl.textContent = '尚未选择文件。';
      if (previewEl) previewEl.hidden = true;
      return;
    }
    const baseTitle = fileName.replace(/\.(txt|md|markdown)$/i, '') || '导入章节';
    parsed = splitManuscriptIntoChapters(rawText, { mode, customPattern, defaultTitle: baseTitle });
    const totalWords = parsed.chapters.reduce((sum, ch) => sum + (ch.wordCount || 0), 0);
    if (summaryEl) {
      summaryEl.textContent = parsed.chapters.length
        ? `识别到 ${parsed.chapters.length} 章，约 ${totalWords.toLocaleString()} 字${parsed.warning ? `（${parsed.warning}）` : ''}`
        : (parsed.warning || '未解析到章节。');
    }
    if (previewEl) {
      if (!parsed.chapters.length) { previewEl.hidden = true; previewEl.innerHTML = ''; }
      else {
        previewEl.hidden = false;
        previewEl.innerHTML = parsed.chapters.slice(0, 60).map((ch, idx) => `<div class="import-preview-row"><span>${idx + 1}. ${esc(ch.title)}</span><small>${ch.wordCount} 字</small></div>`).join('')
          + (parsed.chapters.length > 60 ? `<div class="import-preview-row"><span>… 其余 ${parsed.chapters.length - 60} 章</span><small></small></div>` : '');
      }
    }
    setModalError('');
  };
  els.modalBody.onchange = async (event) => {
    const fileInput = event.target.closest('input[type="file"]');
    if (fileInput) {
      const file = fileInput.files?.[0];
      if (!file) { rawText = ''; fileName = ''; refreshPreview(); return; }
      if (file.size > 20 * 1024 * 1024) { setModalError('单个文稿文件不能超过 20 MB。'); return; }
      fileName = file.name || '';
      rawText = await file.text();
      const docTypeSelect = els.modalBody.querySelector('[name="docType"]');
      if (docTypeSelect && /\.(md|markdown)$/i.test(fileName)) docTypeSelect.value = 'markdown';
      refreshPreview();
      return;
    }
    if (event.target.closest('[name="mode"]')) refreshPreview();
  };
  els.modalBody.oninput = (event) => {
    if (event.target.closest('[name="customPattern"]')) refreshPreview();
  };
}
function awaitSafe(value) { if (value && typeof value.catch === 'function') value.catch((error) => console.error(error)); }
function cycleTheme() {
  const available = [...Object.entries(THEMES).map(([key, name]) => ({ key, name, mode: key, pluginTheme: '' })), ...(state.pluginHost?.getThemes?.() || []).map((theme) => ({ key: theme.key, name: theme.name, mode: theme.mode || 'light', pluginTheme: theme.key }))];
  const current = available.findIndex((item) => item.pluginTheme ? state.prefs.pluginTheme === item.key : (!state.prefs.pluginTheme && state.prefs.theme === item.key));
  const next = available[(current + 1 + available.length) % available.length];
  const themeFallback = next.pluginTheme ? (!state.prefs.pluginTheme && THEMES[state.prefs.theme] ? state.prefs.theme : state.prefs.themeFallback) : next.mode;
  commitPreferences({ theme: next.mode, pluginTheme: next.pluginTheme, themeFallback }); notify(`已切换到${next.name}主题。`, { duration: 1800 });
}
function logoutSession() {
  confirmDialog({
    title: '退出登录？', message: '本地书稿仍保存在服务器上。下次登录后可以继续写。', confirmLabel: '退出登录', danger: true,
    onConfirm: async () => {
      try { await saveCurrent({ silent: true }).catch(() => {}); if (state.prefsDirty) await persistPreferencesNow().catch(() => {}); await api.post('/api/auth/logout', {}); }
      catch (error) { notify(getErrorMessage(error), { type: 'error' }); return false; }
      localStorage.removeItem('ling.lastPlace'); state.eventSource?.close(); location.reload(); return false;
    }
  });
}
async function createChapter(bookId, input = {}) {
  if (!bookId) throw new Error('请先选择一本书。');
  const payload = { title: String(input?.title || '未命名章节').trim() || '未命名章节', docType: ['plain', 'markdown', 'rich'].includes(input?.docType) ? input.docType : 'markdown' };
  if (input?.volumeId) payload.volumeId = input.volumeId;
  if (Array.isArray(input?.tags)) payload.tags = input.tags;
  if (typeof input?.content === 'string') payload.content = input.content;
  const result = await api.post(`/api/books/${encodeURIComponent(bookId)}/chapters`, payload);
  await waitForCollaborationReady();
  await refreshLibrary({ bookId, chapterId: result.chapter.id });
  notify(`已新建《${result.chapter.title || payload.title}》。`);
  return result.chapter;
}
function runShortcutAction(action) {
  switch (action) {
    case 'palette': openPalette(); break;
    case 'search': openSearch(); break;
    case 'focus': toggleFocus(); break;
    case 'extensions': openDrawer('tools'); break;
    case 'save': saveCurrent().catch((error) => notify(getErrorMessage(error), { type: 'error' })); break;
    case 'newChapter': if (activeBook()) openChapterForm({ bookId: state.currentBookId || activeBook().id }); else openBookForm(); break;
    case 'newBook': openBookForm(); break;
    default: break;
  }
}
function paletteCatalog() {
  const key = (name) => state.prefs.shortcuts?.[name] || '';
  const items = [
    { id: 'search', title: '全文搜索', hint: key('search') || '跨章节、标签与大纲', keywords: 'search find 搜索 查找 替换 全文', run: () => runShortcutAction('search') },
    { id: 'new-book', title: '新建一本书', hint: key('newBook'), keywords: 'new book create 书 新建 创建', run: () => runShortcutAction('newBook') },
    ...(state.authMode === 'local' ? [{ id:'snapshot-sync', title:'网盘同步 · 单书快照', keywords:'云同步 收发 导入 导出 sync', run: () => openSnapshotSync() }] : []),
    { id: 'new-chapter', title: '新建章节', hint: key('newChapter'), keywords: 'new chapter 章节 新建 创建', run: () => runShortcutAction('newChapter') },
    { id: 'import-manuscript', title: '导入文稿（TXT / Markdown 自动分章）', keywords: 'import txt markdown split chapter 导入 分章 文稿 批量', run: () => { const book = activeBook(); if (!book) { notify('先新建或打开一本书。'); return; } if (!['owner', 'editor'].includes(book.role)) { notify('只有书主和编辑者可以导入文稿。', { type: 'error' }); return; } openImportManuscriptModal(book.id); } },
    { id: 'typeset-chinese', title: '中文一键排版（当前章节）', keywords: 'typeset format indent punctuation 排版 缩进 标点 空行 整理', run: () => openTypesetModal() },
    { id: 'typewriter-mode', title: state.typewriterMode ? '关闭打字机模式' : '开启打字机模式（光标居中）', hint: state.typewriterMode ? '已开启' : '未开启', keywords: 'typewriter center scroll 打字机 居中 滚动 专注', run: () => toggleTypewriterMode() },
    { id: 'new-volume', title: '新建分卷', keywords: 'volume 分卷 新建 创建', run: () => { const book = activeBook(); if (!book) { notify('先新建一本书。'); return; } if (!['owner', 'editor'].includes(book.role)) { notify('只有书主和编辑者可以新建分卷。', { type: 'error' }); return; } openVolumeForm(book.id); } },
    { id: 'outline', title: '大纲与卡片', keywords: 'outline card 大纲 卡片 梗概', run: () => toggleOutlinePanel() },
    { id: 'theme', title: '切换主题', keywords: 'theme 主题 浅色 深色 暖纸 高对比', run: () => cycleTheme() },
    { id: 'preferences', title: '界面与排版设置', keywords: 'ui layout appearance 设置 布局 外观 排版 字体', run: () => openPreferencesModal('appearance') },
    ...(state.prefs.savedLayouts || []).map((item, index) => ({
      id: `saved-layout-${index}`, title: `切换界面方案：${item?.name || `方案 ${index + 1}`}`, hint: '快速套用',
      keywords: `layout theme preset 方案 主题 布局 预设 快速切换 ${item?.name || ''}`,
      run: () => activateSavedLayout(index)
    })),
    ...getPluginLayouts().map((layout) => ({
      id: `plugin-layout-${layout.key}`, title: `套用扩展布局：${layout.name}`, hint: layout.pluginName || layout.pluginId, kind: '插件',
      keywords: `layout theme plugin 扩展 布局 主题 插件 外观 排版 ${layout.name || ''} ${layout.description || ''} ${layout.pluginName || ''}`,
      run: () => activatePluginLayout(layout.key)
    })),
    { id: 'shortcuts', title: '查看快捷键', keywords: 'shortcut keyboard 快捷键 键盘', run: () => openPreferencesModal('shortcuts') },
    { id: 'members', title: '成员与权限', keywords: 'member share invite 成员 权限 邀请 分享', run: () => { if (!activeBook()) { notify('先打开一本书。'); return; } openMembersModal(state.currentBookId); } },
    { id: 'history', title: '当前章节的历史版本', keywords: 'history version 历史 版本 快照 恢复', run: () => { if (!state.chapter) { notify('先打开一个章节。'); return; } if (!canEdit()) { notify('当前角色为只读，不能恢复历史版本。', { type: 'error' }); return; } openHistoryModal(state.activeChapterId); } },
    { id: 'trash', title: '打开回收站', keywords: 'trash recover 回收站 恢复 删除', run: () => openTrashModal() },
    { id: 'extensions', title: '打开扩展中心', hint: key('extensions'), keywords: 'plugin extension tools 插件 扩展 工具 番茄钟', run: () => runShortcutAction('extensions') },
    { id: 'reload-plugins', title: '重新加载插件', keywords: 'plugin reload 插件 重载 刷新', run: () => reloadPlugins() },
    { id: 'account', title: '账号与偏好', keywords: 'account password preference 账号 偏好 密码 退出', run: () => openAccountModal() }
  ];
  if (isAdmin()) items.push({ id: 'admin', title: '管理控制台', keywords: 'admin backup invite user 管理 备份 恢复 邀请 用户', run: () => openAdminModal() });
  if (state.user?.role === 'owner') items.push({ id: 'import-library', title: '从 JSON 文件导入整库', keywords: 'import backup json 导入 迁移', run: () => { els.fileInput.value = ''; els.fileInput.click(); } });
  if (state.authMode === 'multi') items.push({ id: 'logout', title: '退出登录', keywords: 'logout sign out 退出 注销', run: () => logoutSession() });
  for (const command of state.pluginHost?.getCommands?.() || []) {
    if (!command || !command.pluginId || !command.id) continue;
    const pluginPrefs = state.prefs.pluginShortcuts || {};
    const shortcut = Object.prototype.hasOwnProperty.call(pluginPrefs, command.key) ? pluginPrefs[command.key] : command.shortcut;
    items.push({
      id: `plugin-${command.pluginId}-${command.id}`, title: command.title || command.id, hint: shortcut || command.hint || command.pluginName || '',
      keywords: `${command.keywords || ''} ${command.pluginName || ''}`, kind: '插件',
      run: () => command.run({ event: null, app: pluginAppFacade(), plugin: command.pluginId })
    });
  }
  return items.map((item) => ({ ...item, kind: item.kind || '内置' }));
}
function renderPalette(query = '') {
  state.paletteQuery = String(query || '');
  const needle = state.paletteQuery.trim().toLowerCase(); const words = needle.split(/\s+/).filter(Boolean);
  const all = paletteCatalog();
  const filtered = all.map((item, order) => {
    const hay = `${item.title} ${item.hint || ''} ${item.keywords || ''} ${item.kind || ''}`.toLowerCase();
    const score = !needle ? order : words.every((word) => hay.includes(word)) ? (item.title.toLowerCase().startsWith(needle) ? 0 : item.title.toLowerCase().includes(needle) ? 1 : 2) : -1;
    return { item, score, order };
  }).filter((row) => row.score >= 0).sort((a, b) => a.score - b.score || a.order - b.order).map((row) => row.item);
  state.paletteItems = filtered;
  if (state.paletteIndex >= filtered.length) state.paletteIndex = Math.max(0, filtered.length - 1);
  if (state.paletteIndex < 0) state.paletteIndex = 0;
  if (els.paletteCount) els.paletteCount.textContent = `${filtered.length} 项`;
  if (!filtered.length) { els.paletteList.innerHTML = '<div class="palette-empty">没有找到匹配的命令，换个关键词试试。</div>'; return; }
  els.paletteList.innerHTML = filtered.map((item, index) => `<button class="palette-item${index === state.paletteIndex ? ' is-active' : ''}" type="button" role="option" aria-selected="${index === state.paletteIndex ? 'true' : 'false'}" data-palette-index="${index}"><span class="pi-title">${esc(item.title)}</span>${item.hint ? `<span class="pi-hint">${esc(item.hint)}</span>` : ''}<span class="pi-kind">${esc(item.kind || '')}</span></button>`).join('');
  const active = els.paletteList.querySelector('.palette-item.is-active');
  if (active && typeof active.scrollIntoView === 'function') active.scrollIntoView({ block: 'nearest' });
}
function openPalette(initial = '') {
  if (!state.user) return;
  if (!state.paletteOpen) {
    if (state.drawerOpen) closeDrawer();
    closeContextMenu();
    state.extra.paletteReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    state.paletteOpen = true; state.paletteIndex = 0; state.paletteQuery = '';
    if (els.paletteMask) els.paletteMask.hidden = false;
    if (els.palette) els.palette.hidden = false;
    els.paletteInput.value = initial || '';
    renderPalette(els.paletteInput.value);
    requestAnimationFrame(() => { if (state.paletteOpen) { els.paletteInput.focus(); els.paletteInput.select(); } });
  } else {
    if (typeof initial === 'string' && initial) els.paletteInput.value = initial;
    renderPalette(els.paletteInput.value);
  }
}
function closePalette(options = {}) {
  if (!state.paletteOpen) return;
  state.paletteOpen = false;
  if (els.palette) els.palette.hidden = true; if (els.paletteMask) els.paletteMask.hidden = true;
  if (els.paletteList) els.paletteList.innerHTML = '';
  const target = state.extra.paletteReturnFocus; state.extra.paletteReturnFocus = null;
  if (options.restoreFocus !== false && target?.isConnected) { try { target.focus({ preventScroll: true }); } catch { /* ignore */ } }
}
function movePaletteSelection(delta) {
  if (!state.paletteItems.length) return;
  state.paletteIndex = (state.paletteIndex + delta + state.paletteItems.length) % state.paletteItems.length;
  renderPalette(state.paletteQuery);
}
async function runPaletteItem(index) {
  const item = state.paletteItems[index]; if (!item) return;
  closePalette({ restoreFocus: false });
  try { await item.run(); }
  catch (error) { console.error(error); notify(`命令执行失败：${getErrorMessage(error)}`, { type: 'error' }); }
}
function focusEditorTitleIfPossible() {
  if (!state.editorRuntime || !canEdit()) return;
  if (state.activeChapterId && state.editor) { const title = els.chapterTitle; if (title) title.focus(); }
}

let globalEventsBound = false;
function bindGlobalEvents() {
  if (globalEventsBound) return; globalEventsBound = true;
  const focusExit = document.createElement('button');
  focusExit.id = 'focus-exit-btn'; focusExit.type = 'button'; focusExit.className = 'focus-exit-btn btn btn-outline btn-sm';
  focusExit.innerHTML = '退出专注 <kbd>Esc</kbd>'; focusExit.title = '退出专注模式 (Esc)';
  focusExit.addEventListener('click', () => toggleFocus(false)); els.appView.appendChild(focusExit);
  bindPaneResizers();
  bindViewportAdapter();
  let writingPositionFrame = 0;
  const scheduleWritingPosition = () => {
    if (writingPositionFrame) return;
    const runtime = state.editorRuntime;
    if (!runtime) return;
    writingPositionFrame = requestAnimationFrame(() => {
      writingPositionFrame = 0;
      if (runtime === state.editorRuntime) rememberWritingPosition();
    });
  };
  els.main?.addEventListener('scroll', scheduleWritingPosition, { passive: true });
  document.addEventListener('selectionchange', () => {
    if (els.editor?.contains(window.getSelection()?.focusNode)) {
      scheduleWritingPosition();
      scheduleTypewriterCenter();
    }
  });
  els.editor?.addEventListener('input', () => scheduleTypewriterCenter(), true);
  window.addEventListener('pagehide', rememberWritingPosition);
  if (typeof ResizeObserver === 'function') {
    const resizeObserver = new ResizeObserver(() => positionEditorResizer());
    for (const node of [els.editorShell, document.querySelector('.editor-stage'), els.editorToolbar, els.pluginInspector, els.outlinePanel]) if (node) resizeObserver.observe(node);
    state.extra.editorResizeObserver = resizeObserver;
  }

  /* ---------- 侧栏与顶栏 ---------- */
  els.menuBtn?.addEventListener('click', () => { if (state.paletteOpen) { closePalette(); return; } toggleSidebar(); });
  if (els.mobileMenuBtn) els.mobileMenuBtn.addEventListener('click', () => toggleSidebar());
  els.sidebarCloseBtn?.addEventListener('click', () => toggleSidebar(false));
  els.mobileScrim?.addEventListener('click', () => toggleSidebar(false));
  els.newBookBtn?.addEventListener('click', () => openBookForm());
  els.userChip?.addEventListener('click', () => openAccountModal());

  els.topActions?.addEventListener('click', async (event) => {
    if (event.target.closest('[data-plugin-action]')) return;
    const button = event.target.closest('button'); if (!button) return;
    switch (button.id) {
      case 'search-btn': openSearch(); break;
      case 'outline-btn': toggleOutlinePanel(); break;
      case 'members-btn': openMembersModal(state.currentBookId); break;
      case 'trash-btn': openTrashModal(); break;
      case 'admin-btn': openAdminModal(); break;
      case 'theme-btn': cycleTheme(); break;
      case 'layout-btn': openPreferencesModal('appearance'); break;
      case 'focus-btn': toggleFocus(); break;
      case 'extensions-btn': if (state.drawerOpen) closeDrawer(); else openDrawer('tools'); break;
      case 'workspace-more-btn': openWorkspaceMenu(button); break;
      default: break;
    }
  });
  els.statusPaletteBtn?.addEventListener('click', () => openPalette());

  /* ---------- 欢迎页与编辑器头部 ---------- */
  for (const type of ['pointerover', 'focusin']) els.welcomeView?.addEventListener(type, event => {
    const button = event.target.closest('.shelf-wood .shelf-book');
    if (button) void loadShelfPreview(button);
  });
  id('bookshelf-home')?.addEventListener('click', async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try { await showWelcome({ requireSave: true }); } finally { button.disabled = false; }
  });
  els.welcomeView?.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-action]'); if (!button) return;
    const action = button.dataset.action;
    if (action === 'new-book') openBookForm();
    else if (action === 'dashboard-config') configureDashboard();
    else if (action === 'shelf-mode') { state.prefs.bookshelfWood = state.prefs.bookshelfWood !== true; state.prefsDirty = true; schedulePrefsSave(); renderWelcome(); $('[data-action=shelf-mode]', els.welcomeView)?.focus(); }
    else if (action === 'shelf-all' || action === 'shelf-pick') openShelfPicker(action === 'shelf-pick');
    else if (action === 'open-review') {
      await openChapter(button.dataset.bookId, button.dataset.chapterId);
      if (state.activeChapterId === button.dataset.chapterId) await openChapterComments();
    }
    else if (action === 'shelf-book') {
      if (button.closest('.shelf-wood') && event.pointerType === 'touch' && !button.classList.contains('is-previewing')) {
        $('.shelf-book.is-previewing', els.welcomeView)?.classList.remove('is-previewing');
        button.classList.add('is-previewing');
        void loadShelfPreview(button);
      } else openShelfBook(button.dataset.bookId);
    }
    else if (action === 'new-chapter') openChapterForm({ bookId: button.dataset.bookId || state.currentBookId || undefined });
    else if (action === 'open-chapter' || action === 'resume-chapter') {
      await openChapter(button.dataset.bookId, button.dataset.chapterId, { resume: action === 'resume-chapter' });
      if (state.activeChapterId !== button.dataset.chapterId) return;
      if (isMobileViewport()) toggleSidebar(false);
      if (action === 'resume-chapter') focusChapterBody(button.dataset.chapterId);
    }
    else if (action === 'open-search') openSearch();
    else if (action === 'open-layout') openPreferencesModal('appearance');
    else if (action === 'open-extensions') openDrawer('tools');
    else if (action === 'open-shortcuts') openPreferencesModal('shortcuts');
  });
  id('retry-save-btn')?.addEventListener('click', () => { void saveCurrent(); });
  els.chapterTitle?.addEventListener('input', () => {
    const session = state.editor?.save;
    if (!session || session.readOnly) return;
    session.titleRevision += 1;
    session.titleDirty = true;
    session.titleFailed = false;
    renderChapterSaveState(session);
    scheduleChapterSave(session);
  });
  els.chapterTitle?.addEventListener('change', () => { void saveCurrent({ silent: true }); });
  els.chapterTitle?.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); els.chapterTitle.blur(); } });
  els.chapterOutlineBtn?.addEventListener('click', () => toggleOutlinePanel());
  els.returnSearchBtn?.addEventListener('click', () => {
    const previous = state.extra.searchReturn;
    if (previous) void openSearch(previous.query, previous);
  });
  els.historyBtn?.addEventListener('click', () => { if (!state.chapter) return; if (!canEdit()) { notify('当前角色为只读，不能查看或恢复历史版本。', { type: 'error' }); return; } openHistoryModal(state.activeChapterId); });
  id('chapter-review-btn')?.addEventListener('click', () => { void openChapterComments(); });
  els.convertBtn?.addEventListener('click', () => openConvertDialog(state.chapter));
  els.publishBadge?.addEventListener('click', () => notify(state.editorFallback ? `当前格式的编辑器不可用（${state.editorFallback.reason || '只读保护'}）。原稿保持只读，可以在扩展中心启用对应编辑器插件，或查看、导出原稿。` : '你当前是查看者，可以阅读但不能修改；如需编辑，请联系书主。', { type: 'info' }));
  els.editorToolbar?.addEventListener('click', async (event) => {
    const fallbackExport = event.target.closest('[data-rich-fallback-export]');
    if (fallbackExport) { exportRichFallback(fallbackExport.dataset.richFallbackExport); return; }
    if (event.target.closest('[data-rich-fallback-settings]')) { if (String(state.editorFallback?.reason || '').startsWith('editor-plugin-missing:')) openDrawer('plugins'); else openPreferencesModal('appearance'); return; }
    const pluginButton = event.target.closest('[data-editor-plugin]');
    if (pluginButton) {
      const [pluginId, actionId] = String(pluginButton.dataset.editorPlugin || '').split(':'); const action = (state.pluginHost?.slots?.editorActions || []).find((entry) => entry.pluginId === pluginId && entry.id === actionId);
      if (action) { try { await action.run({ event, app: pluginAppFacade(), plugin: pluginId }); } catch (error) { notify(`插件动作失败：${getErrorMessage(error)}`, { type: 'error' }); } }
      return;
    }
    const button = event.target.closest('[data-tool]'); if (button) runEditorTool(button.dataset.tool);
  });

  /* ---------- 书稿目录：选择、菜单、批量操作与拖拽 ---------- */
  els.bookList?.addEventListener('change', (event) => {
    const checkbox = event.target.closest('input.chapter-check[data-chapter-id]'); if (!checkbox) return;
    if (!(state.checkedChapters instanceof Set)) state.checkedChapters = new Set();
    if (checkbox.checked) state.checkedChapters.add(checkbox.dataset.chapterId); else state.checkedChapters.delete(checkbox.dataset.chapterId);
    renderSidebar();
  });
  els.bookList?.addEventListener('click', async (event) => {
    if (event.target.closest('input.chapter-check')) return;
    const target = event.target.closest('[data-action]'); if (!target) return;
    const action = target.dataset.action; const bookId = target.dataset.bookId || state.currentBookId; const chapterId = target.dataset.chapterId; const volumeId = target.dataset.volumeId;
    if (action === 'open-book') {
      const book = state.books.find(item => item.id === bookId);
      if (!book) return;
      if (state.activeChapterId && book.chapters.some(chapter => chapter.id === state.activeChapterId)) {
        state.currentBookId = bookId; renderSidebar(); updateChrome();
      } else if (book.chapters.length) {
        const last = lastWritingPlace();
        const chapter = (last?.bookId === book.id && book.chapters.find(item => item.id === last.chapterId)) || book.chapters[0];
        if (!await openChapter(book.id, chapter.id)) return;
      } else {
        if (!await showWelcome({ requireSave: true })) return;
        state.currentBookId = book.id;
        trackShelfBook(book.id);
        renderSidebar(); renderWelcome(); updateChrome();
      }
      if (isMobileViewport() && state.activeChapterId) toggleSidebar(false);
    } else if (action === 'select-chapter' || action === 'open-chapter') {
      await openChapter(bookId, chapterId);
      if (state.activeChapterId === chapterId && isMobileViewport()) toggleSidebar(false);
    } else if (action === 'chapter-menu') openChapterMenu(bookId, chapterId, target);
    else if (action === 'book-menu') openBookMenu(bookId, target);
    else if (action === 'volume-menu') openVolumeMenu(bookId, volumeId, target);
    else if (action === 'new-chapter') openChapterForm({ bookId, volumeId: volumeId || undefined });
    else if (action === 'new-volume') openVolumeForm(bookId);
    else if (action === 'batch-start') {
      if (bookId !== state.currentBookId) return;
      state.extra.batchBookId = bookId;
      renderSidebar();
      $('.chapter-check', els.bookList)?.focus();
    }
    else if (action === 'batch-clear') {
      state.extra.batchBookId = null; state.checkedChapters = new Set(); renderSidebar();
      $('.book-card.is-active [data-action="batch-start"]', els.bookList)?.focus();
    }
    else if (action === 'batch-move') { openMoveChaptersModal(state.currentBookId, [...(state.checkedChapters || new Set())]); }
    else if (action === 'batch-delete') {
      const ids = [...(state.checkedChapters || new Set())]; if (!ids.length) return;
      confirmDialog({
        title: `删除选中的 ${ids.length} 个章节？`, message: '章节会移到回收站，之后可以由书主恢复。', confirmLabel: '移到回收站', danger: true,
        onConfirm: async () => {
          let failed = 0;
          for (const chapter of ids) { try { await api.delete(`/api/chapters/${encodeURIComponent(chapter)}`); } catch (error) { failed += 1; console.error(error); } }
          state.checkedChapters = new Set(); await refreshLibrary({ keepEditor: true });
          notify(failed ? `有 ${failed} 个章节未能删除，请稍后重试。` : `已把 ${ids.length} 个章节移到回收站。`, failed ? { type: 'error' } : undefined);
        }
      });
    }
  });
  /* 拖拽排序：只允许书主 / 编辑者拖动；完成后按新区序更新章节列表与分卷归属。 */
  let draggingChapter = null;
  els.bookList?.addEventListener('dragstart', (event) => {
    const row = event.target.closest('.chapter-row'); const rowBook = row ? state.books.find((entry) => entry.id === row.dataset.bookId) : null;
    if (!row || !['owner', 'editor'].includes(rowBook?.role || '')) { event.preventDefault(); return; }
    draggingChapter = { bookId: row.dataset.bookId, chapterId: row.dataset.chapterId };
    row.classList.add('is-dragging'); event.dataTransfer.effectAllowed = 'move'; try { event.dataTransfer.setData('text/plain', row.dataset.chapterId); } catch { /* ignore */ }
  });
  els.bookList?.addEventListener('dragover', (event) => {
    const row = event.target.closest('.chapter-row'); if (!row || !draggingChapter || row.dataset.bookId !== draggingChapter.bookId) return;
    event.preventDefault(); try { event.dataTransfer.dropEffect = 'move'; } catch { /* ignore */ }
    els.bookList.querySelectorAll('.chapter-row.is-drop-before,.chapter-row.is-drop-after').forEach((node) => node.classList.remove('is-drop-before', 'is-drop-after'));
    const rect = row.getBoundingClientRect(); row.classList.add(event.clientY < rect.top + rect.height / 2 ? 'is-drop-before' : 'is-drop-after');
  });
  els.bookList?.addEventListener('drop', async (event) => {
    const row = event.target.closest('.chapter-row'); if (!row || !draggingChapter) return; event.preventDefault();
    const source = draggingChapter; draggingChapter = null;
    els.bookList.querySelectorAll('.is-dragging,.is-drop-before,.is-drop-after').forEach((node) => node.classList.remove('is-dragging', 'is-drop-before', 'is-drop-after'));
    if (row.dataset.bookId !== source.bookId || row.dataset.chapterId === source.chapterId) return;
    const rect = row.getBoundingClientRect(); const after = event.clientY >= rect.top + rect.height / 2;
    try { await dropChapterOnSidebar(source.bookId, source.chapterId, row.dataset.chapterId, after, row.dataset.volumeId || ''); }
    catch (error) { notify(getErrorMessage(error), { type: 'error' }); }
  });
  els.bookList?.addEventListener('dragend', () => { draggingChapter = null; els.bookList.querySelectorAll('.is-dragging,.is-drop-before,.is-drop-after').forEach((node) => node.classList.remove('is-dragging', 'is-drop-before', 'is-drop-after')); });

  /* ---------- 大纲面板 ---------- */
  els.outlinePanel?.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-outline]'); if (!button) return;
    const action = button.dataset.outline; const draft = state.extra.outlineDraft; if (!draft) return;
    if (action === 'close') { state.outlineOpen = false; els.outlinePanel.hidden = true; return; }
    if (action === 'board') { openStoryBoard(); return; }
    if (action === 'add') { if (!canEdit()) return; draft.cards.push({ title: '', content: '', status: 'idea', chapterId: '' }); renderOutlinePanel(); return; }
    if (action === 'remove') { if (!canEdit()) return; const item = button.closest('[data-outline-index]'); if (!item) return; draft.cards.splice(Number(item.dataset.outlineIndex), 1); renderOutlinePanel(); return; }
    if (action === 'save') { try { await saveOutlineDraft(); } catch (error) { notify(getErrorMessage(error), { type: 'error' }); } return; }
    if (action === 'goto') {
      try { await saveOutlineDraft(); const chapterId = button.dataset.chapterId; if (chapterId) await openChapter(state.currentBookId, chapterId); }
      catch (error) { notify(getErrorMessage(error), { type: 'error' }); }
    }
  });
  const outlineHandler = (event) => {
    if (!event.target.closest('#outline-panel')) return;
    if (event.type === 'input' && (event.target.id === 'outline-summary' || event.target.matches('[data-outline-field="title"],[data-outline-field="content"]'))) outlineInput(event);
    else if (event.type === 'change' && event.target.matches('select[data-outline-field]')) outlineInput(event);
  };
  els.outlinePanel?.addEventListener('input', outlineHandler); els.outlinePanel?.addEventListener('change', outlineHandler);

  /* ---------- 扩展中心抽屉 ---------- */
  els.drawerClose?.addEventListener('click', () => closeDrawer({ restoreFocus: true }));
  els.drawerMask?.addEventListener('click', () => closeDrawer({ restoreFocus: true }));
  els.drawer?.addEventListener('keydown', (event) => {
    if (!event.target.closest('.drawer-tab')) return;
    const tabs = ['tools', 'plugins'];
    const next = { Home: tabs[0], End: tabs[1], ArrowLeft: tabs.find(tab => tab !== state.drawerTab), ArrowRight: tabs.find(tab => tab !== state.drawerTab) }[event.key];
    if (!next) return;
    event.preventDefault();
    setDrawerTab(next);
  });
  els.drawer?.addEventListener('click', async (event) => {
    const tab = event.target.closest('.drawer-tab[data-tab]'); if (tab) { setDrawerTab(tab.dataset.tab); return; }
    const action = event.target.closest('[data-drawer-action]'); if (!action) return;
    if (action.dataset.drawerAction === 'open-manager') setDrawerTab('plugins');
    else if (action.dataset.drawerAction === 'open-tool') await openDrawerTool(action.dataset.toolKey, event);
    else if (action.dataset.drawerAction === 'pin-tool') togglePinnedTool(action.dataset.toolKey, action);
    else if (action.dataset.drawerAction === 'back-tools') returnToDrawerTools();
    else if (action.dataset.drawerAction === 'retry-tool') { cleanupPanelMounts(); renderDrawer(); }
    else if (action.dataset.drawerAction === 'reload-plugins') await reloadPlugins();
    else if (action.dataset.drawerAction === 'plugin-settings') await openPluginSettings(action.dataset.pluginId);
    else if (action.dataset.drawerAction === 'plugin-rollback') {
      const plugin = state.plugins.find((item) => item.id === action.dataset.pluginId);
      const snapshot = plugin?.history?.find((item) => item.hash === action.dataset.pluginHash);
      if (!plugin || !snapshot) { notify('这个版本快照已不存在，请重新加载插件列表。', { type: 'info' }); return; }
      confirmDialog({
        title: '回滚插件版本',
        message: `将把「${plugin.name}」的插件源码切换到 v${snapshot.version}（${fmtDateTime(snapshot.savedAt)} 保存的快照）。当前版本已经在版本快照里，可以再滚回来；书稿正文、协作状态和插件数据都不会被删除。若当前章节正在使用这个编辑器，它会重新挂载以加载回滚后的代码。`,
        confirmLabel: '回滚到此版本', danger: false,
        onConfirm: () => rollbackPluginVersion(plugin.id, snapshot.hash)
      });
    } else if (action.dataset.drawerAction === 'plugin-uninstall') {
      const plugin = state.plugins.find((item) => item.id === action.dataset.pluginId);
      if (!plugin) return;
      confirmDialog({
        title: '卸载插件并归档',
        message: `将先为「${plugin.name}」v${plugin.version} 保存当前源码快照，再删除 plugins/ 中的插件目录并停用它。你的书稿、偏好、插件数据和设置都会保留，之后可从「已卸载归档」恢复这个版本。若只想暂时关闭，请使用右侧开关。`,
        confirmLabel: '卸载并归档', danger: true,
        onConfirm: () => uninstallPlugin(plugin.id)
      });
    } else if (action.dataset.drawerAction === 'plugin-restore') {
      try { await restorePlugin(action.dataset.pluginId); }
      catch (error) { notify(getErrorMessage(error), { type: 'error' }); renderDrawer(); }
    }
  });
  els.drawer?.addEventListener('change', async (event) => {
    const toggle = event.target.closest('input[data-plugin-toggle]'); if (!toggle) return;
    const pluginId = toggle.dataset.pluginToggle;
    const card = toggle.closest('[data-plugin-card]');
    toggle.disabled = true;
    card?.setAttribute('aria-busy', 'true');
    const busy = document.createElement('small');
    busy.className = 'plugin-muted';
    busy.setAttribute('role', 'status');
    busy.textContent = toggle.checked ? '正在启用…' : '正在停用…';
    card?.append(busy);
    await togglePlugin(pluginId, toggle.checked);
    if (state.drawerOpen && state.drawerTab === 'plugins' && document.activeElement === document.body) {
      const next = $(`[data-plugin-toggle="${CSS.escape(pluginId)}"]`, els.drawerBody);
      if (next?.getClientRects().length) next.focus({ preventScroll: true });
      else $('[data-catalog-filter="status"]', els.drawerBody)?.focus({ preventScroll: true });
    }
  });

  /* ---------- 模态框：取消、遮罩、提交与 Enter 快捷提交 ---------- */
  els.modalClose?.addEventListener('click', () => closeModal());
  els.modalMask?.addEventListener('click', (event) => { if (event.target === els.modalMask) closeModal(); });
  els.modalActions?.addEventListener('click', (event) => {
    if (event.target.closest('[data-modal-action="cancel"]')) closeModal();
    else if (event.target.closest('[data-modal-submit]')) submitModal(event);
  });
  els.modalBody?.addEventListener('submit', (event) => { if (event.target.id === 'modal-form') submitModal(event); });
  els.modalBody?.addEventListener('click', async event => {
    const button = event.target.closest('[data-modal-action]');
    if (!button || !state.modalOnAction) return;
    try { await state.modalOnAction(button.dataset.modalAction, button); }
    catch (error) { notify(getErrorMessage(error), { type: 'error' }); }
  });
  els.modalBody?.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    const input = event.target; if (!(input instanceof HTMLInputElement) || input.form?.id !== 'modal-form') return;
    if (['checkbox', 'radio', 'button', 'submit', 'file', 'color'].includes(input.type)) return;
    if (els.modalActions.querySelector('[data-modal-submit]')) { event.preventDefault(); submitModal(event); }
  });

  /* ---------- 命令面板 ---------- */
  els.paletteMask?.addEventListener('click', () => closePalette());
  els.paletteInput?.addEventListener('input', () => { state.paletteIndex = 0; renderPalette(els.paletteInput.value); });
  els.paletteInput?.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    if (event.key === 'ArrowDown') { event.preventDefault(); movePaletteSelection(1); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); movePaletteSelection(-1); }
    else if (event.key === 'Enter') { event.preventDefault(); runPaletteItem(state.paletteIndex); }
    else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closePalette(); }
    else if (event.key === 'Tab') { event.preventDefault(); closePalette(); }
  });
  els.paletteList?.addEventListener('click', (event) => {
    const item = event.target.closest('[data-palette-index]'); if (item) runPaletteItem(Number(item.dataset.paletteIndex));
  });
  els.paletteList?.addEventListener('mousemove', (event) => {
    const item = event.target.closest('[data-palette-index]'); if (!item) return; const index = Number(item.dataset.paletteIndex);
    if (index === state.paletteIndex) return; state.paletteIndex = index;
    els.paletteList.querySelectorAll('[data-palette-index]').forEach((node) => { const on = Number(node.dataset.paletteIndex) === index; node.classList.toggle('is-active', on); node.setAttribute('aria-selected', on ? 'true' : 'false'); });
  });

  /* ---------- 整库导入 ---------- */
  els.fileInput?.addEventListener('change', async () => {
    const file = els.fileInput.files?.[0]; if (!file) return;
    try {
      if (file.size > 20 * 1024 * 1024) throw new Error('文件过大（最多 20 MB）。');
      let parsed; try { parsed = JSON.parse(await file.text()); } catch { throw new Error('无法读取这个文件，它不是有效的 JSON。'); }
      notify('正在导入书库，请稍候…', { type: 'info' });
      const result = await api.post('/api/library/import', parsed);
      notify(`已导入 ${result.imported?.books ?? 0} 本书、${result.imported?.chapters ?? 0} 个章节。`, { duration: 3600 });
      await refreshLibrary({ keepEditor: true });
    } catch (error) { notify(getErrorMessage(error), { type: 'error', duration: 4600 }); }
    finally { els.fileInput.value = ''; }
  });

  /* ---------- 键盘：命令面板、保存、专注与 Esc 逐层关闭 ---------- */
  document.addEventListener('keydown', (event) => {
    const overlay = state.modalOpen ? els.modal : state.drawerOpen ? els.drawer : null;
    if (overlay && !state.paletteOpen && event.key === 'Tab') {
      const focusable = overlayFocusables(overlay);
      const first = focusable[0];
      const last = focusable.at(-1);
      const active = document.activeElement;
      if (first && (!overlay.contains(active) || (event.shiftKey ? active === first : active === last))) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    }
    if (event.key === 'Escape' && !event.isComposing) {
      if (state.menuEl) {
        const trigger = state.extra.contextMenuTrigger;
        event.preventDefault();
        closeContextMenu();
        trigger?.focus({ preventScroll: true });
        return;
      }
      if (els.pluginMenu && !els.pluginMenu.hidden) { event.preventDefault(); closePluginMenu(); return; }
      if (state.paletteOpen) { event.preventDefault(); closePalette(); return; }
      if (state.modalOpen) { event.preventDefault(); closeModal(); return; }
      if (state.drawerOpen) { event.preventDefault(); closeDrawer({ restoreFocus: true }); return; }
      if (state.focusMode) { event.preventDefault(); toggleFocus(false); return; }
      if (state.sidebarOpen) { toggleSidebar(false); return; }
    }
    if (!state.user) return;
    if (event.isComposing || event.defaultPrevented) return;
    if (state.paletteOpen || state.modalOpen) return;
    const shortcuts = state.prefs.shortcuts || {};
    for (const [action, combo] of Object.entries(shortcuts)) {
      if (!combo || !eventMatchesShortcut(event, combo)) continue;
      event.preventDefault(); runShortcutAction(action); break;
    }
  });
  document.addEventListener('keydown', (event) => {
    if (!state.user || event.defaultPrevented || event.isComposing || state.paletteOpen || state.modalOpen) return;
    if (event.target.closest?.('input, textarea, select, [contenteditable="true"], .cm-editor')) return;
    const prefs = state.prefs.pluginShortcuts || {};
    for (const command of state.pluginHost?.getCommands?.() || []) {
      const own = Object.prototype.hasOwnProperty.call(prefs, command.key);
      const combo = own ? prefs[command.key] : command.shortcut;
      if (!combo || !eventMatchesShortcut(event, combo)) continue;
      event.preventDefault();
      Promise.resolve().then(() => command.run({ event: null, app: pluginAppFacade(), plugin: command.pluginId })).catch((error) => notify(getErrorMessage(error), { type: 'error' }));
      break;
    }
  });
  /* ---------- 插件工作台：侧栏入口、关闭与受限消息接口 ---------- */
  els.pluginNav?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-plugin-view]');
    if (button) openPluginView(button.dataset.pluginView).catch((error) => notify(getErrorMessage(error), { type: 'error' }));
    const itemButton = event.target.closest('[data-plugin-sidebar-action]');
    if (!itemButton) return;
    const item = getPluginSidebarItems().find((entry) => entry.key === itemButton.dataset.pluginSidebarAction);
    if (!item) return;
    if (isMobileViewport()) toggleSidebar(false);
    Promise.resolve().then(() => item.onClick({ event, app: pluginAppFacade(), plugin: item.pluginId })).catch((error) => notify(getErrorMessage(error), { type: 'error' }));
  });
  els.pluginMenu?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-plugin-menu-key]');
    if (!button) return;
    const item = getPluginMenuItems().find((entry) => entry.key === button.dataset.pluginMenuKey);
    closePluginMenu();
    if (!item) return;
    Promise.resolve().then(() => item.onClick({ event, app: pluginAppFacade(), plugin: item.pluginId })).catch((error) => notify(getErrorMessage(error), { type: 'error' }));
  });
  els.pluginInspector?.addEventListener('click', (event) => {
    if (event.target.closest('[data-plugin-inspector-close]')) toggleInspectorPanel(state.activeInspectorKey).catch((error) => notify(getErrorMessage(error), { type: 'error' }));
  });
  els.pluginView?.addEventListener('click', (event) => { if (event.target.closest('[data-plugin-view-back]')) closePluginView(); });
  window.addEventListener('message', (event) => {
    const view = currentPluginView(); const frame = els.pluginView?.querySelector('iframe.plugin-view-frame');
    if (!view || !frame || event.source !== frame.contentWindow) return;
    const data = event.data; if (!data || typeof data !== 'object') return;
    if (data.type === 'ling:ready') { try { frame.contentWindow.postMessage(pluginViewInitMessage(view), '*'); } catch { /* ignore */ } }
    else if (data.type === 'ling:notify') { const text = typeof data.message === 'string' ? data.message.trim().slice(0, 300) : ''; if (text) notify(text, { type: data.kind === 'error' ? 'error' : 'info', duration: 3200 }); }
    else if (data.type === 'ling:open-chapter') { if (typeof data.bookId === 'string' && typeof data.chapterId === 'string') openChapter(data.bookId, data.chapterId).catch((error) => notify(getErrorMessage(error), { type: 'error' })); }
    else if (data.type === 'ling:close') closePluginView();
    else if (data.type === 'ling:open-settings') openPluginSettings(view.pluginId).catch((error) => notify(getErrorMessage(error), { type: 'error' }));
    else if (data.type === 'ling:resize') { const height = Number(data.height); if (Number.isFinite(height) && height >= 180 && height <= 3000) frame.style.height = `${height}px`; }
  });
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    closePluginMenu();
    scheduleEditorResizerPosition();
    clearTimeout(resizeTimer); resizeTimer = setTimeout(() => {
      if (!isMobileViewport() && state.sidebarOpen) { state.sidebarOpen = false; if (els.mobileScrim) els.mobileScrim.hidden = true; applyPreferences(); }
    }, 120);
  });
}

cloudBookroomInfo = await window.lingCloud?.info().catch(() => null) ?? null;
if (cloudBookroomInfo && id('cloud-bookroom-label')) {
  const label = id('cloud-bookroom-label');
  const address = new URL(cloudBookroomInfo.address);
  label.textContent = address.protocol === 'http:' ? '云端 · HTTP 未加密' : '云端书房';
  label.title = address.href;
  label.hidden = false;
}
const bookroom = cloudBookroomInfo ? null : window.lingBookroom;
if (bookroom) {
  const button = id('connect-bookroom-btn');
  const dialog = id('connect-bookroom-dialog');
  if (button && dialog) {
    const form = dialog.querySelector('form');
    const input = form.elements.namedItem('address');
    const autoConnect = form.elements.namedItem('autoConnect');
    const syncAutoConnect = () => {
      autoConnect.disabled = !/^https:\/\//i.test(input.value.trim());
      if (autoConnect.disabled) autoConnect.checked = false;
    };
    input.addEventListener('input', syncAutoConnect);
    const error = dialog.querySelector('[data-connect-error]');
    const submit = form.querySelector('[type=submit]');
    const disableAuto = dialog.querySelector('[data-connect-disable-auto]');
    button.hidden = false;
    button.onclick = async () => {
      if (dialog.open) return;
      error.hidden = true;
      dialog.showModal();
      const settings = await bookroom.getAddress().catch(() => null);
      if (dialog.open && settings) {
        if (!input.value) {
          input.value = settings.address;
          autoConnect.checked = settings.autoConnect === true;
        }
        if (disableAuto) disableAuto.hidden = !settings.autoConnect || !bookroom.disableAutoConnect;
      }
      syncAutoConnect();
    };
    if (disableAuto && bookroom.disableAutoConnect) disableAuto.onclick = async () => {
      error.hidden = true;
      disableAuto.disabled = true;
      try {
        if (!await bookroom.disableAutoConnect()) throw Error('目前无法关闭，请稍后重试。');
        autoConnect.checked = false;
        disableAuto.hidden = true;
      } catch (cause) { error.textContent = getErrorMessage(cause); error.hidden = false; }
      finally { disableAuto.disabled = false; }
    };
    dialog.querySelector('[data-connect-cancel]').onclick = () => dialog.close();
    form.onsubmit = async event => {
      event.preventDefault();
      error.hidden = true;
      submit.disabled = true;
      try { if (await bookroom.connect(input.value, autoConnect.checked)) dialog.close(); }
      catch (cause) { error.textContent = getErrorMessage(cause); error.hidden = false; }
      finally { submit.disabled = false; }
    };
  }
}

const versionLabel = id('app-version');
if (versionLabel) {
  versionLabel.textContent = `v${frontendVersion}`;
  versionLabel.title = '当前界面版本';
  versionLabel.hidden = false;
}

init().catch((error) => {
  console.error(error);
  try { showAuth('login'); showAuthError(`翎启动时遇到问题：${getErrorMessage(error)}`); } catch { /* ignore */ }
});
