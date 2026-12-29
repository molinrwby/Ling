/* 翎 · 协作编辑运行时：Yjs + 自实现 WebSocket Provider + Markdown / 富文本编辑器 */
import * as Y from 'yjs';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import { IndexeddbPersistence } from 'y-indexeddb';
import { chapterCacheName } from './chapter-cache.mjs';
import { EditorState } from '@codemirror/state';
import { EditorView, keymap, lineNumbers, highlightActiveLine, drawSelection, highlightSpecialChars } from '@codemirror/view';
import { defaultKeymap, indentWithTab } from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { syntaxHighlighting, defaultHighlightStyle } from '@codemirror/language';
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import { yCollab, yUndoManagerKeymap } from 'y-codemirror.next';
import { Editor, Extension, Node as TiptapNode, mergeAttributes } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import Link from '@tiptap/extension-link';
import Highlight from '@tiptap/extension-highlight';
import TextStyle from '@tiptap/extension-text-style';
import Color from '@tiptap/extension-color';
import FontFamily from '@tiptap/extension-font-family';
import Image from '@tiptap/extension-image';
import Table from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableHeader from '@tiptap/extension-table-header';
import TableCell from '@tiptap/extension-table-cell';
import Placeholder from '@tiptap/extension-placeholder';
import Collaboration from '@tiptap/extension-collaboration';
import CollaborationCursor from '@tiptap/extension-collaboration-cursor';

const MSG_SYNC = 0;
const MSG_AWARENESS = 1;

/** 在富文本选区上保留字号（保存为安全的 inline style）。 */
const FontSize = Extension.create({
  name: 'fontSize',
  addOptions() { return { types: ['textStyle'] }; },
  addGlobalAttributes() {
    return [{ types: this.options.types, attributes: { fontSize: {
      default: null,
      parseHTML: (element) => element.style.fontSize || null,
      renderHTML: (attributes) => (attributes.fontSize ? { style: `font-size:${attributes.fontSize}` } : {})
    } } }];
  },
  addCommands() {
    return {
      setFontSize: (fontSize) => ({ chain }) => chain().setMark('textStyle', { fontSize }).run(),
      unsetFontSize: () => ({ chain }) => chain().setMark('textStyle', { fontSize: null }).removeEmptyTextStyle().run()
    };
  }
});

/** 轻量 y-websocket 兼容 Provider：同步 Y.Doc、Awareness，断线自动重连。 */
export class CollabProvider {
  constructor(url, doc, { user = null, desktop = false } = {}) {
    this.url = url;
    this.doc = doc;
    this.awareness = new awarenessProtocol.Awareness(doc);
    this.awareness.setLocalStateField('user', user || { name: '作者' });
    this.ws = null;
    this.connected = false;
    this.synced = false;
    this.destroyed = false;
    // The portable server remains reachable when the external network goes down.
    const endpoint = new URL(url, window.location.href);
    const loopback = desktop && endpoint.hostname === '127.0.0.1' && endpoint.origin === window.location.origin;
    this.offline = !loopback && typeof navigator !== 'undefined' && navigator.onLine === false;
    this.retryMs = 600;
    this.listeners = new Map();
    this._flushWaiters = new Set();
    this._onDocUpdate = (update, origin) => {
      if (origin === this || !this.connected || !this.ws) return;
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MSG_SYNC);
      syncProtocol.writeUpdate(encoder, update);
      this._send(encoding.toUint8Array(encoder));
    };
    this._onAwarenessUpdate = (changes, origin) => {
      if (origin === this || !this.connected || !this.ws) return;
      const clients = [...changes.added, ...changes.updated];
      if (!clients.length) return;
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MSG_AWARENESS);
      encoding.writeVarUint8Array(encoder, awarenessProtocol.encodeAwarenessUpdate(this.awareness, clients));
      this._send(encoding.toUint8Array(encoder));
    };
    this.doc.on('update', this._onDocUpdate);
    this.awareness.on('update', this._onAwarenessUpdate);
    // 浏览器离线时主动收掉旧 WebSocket，避免半开连接让界面误以为仍在线；本地 Y.Doc/IndexedDB 照常接收编辑。
    this._onWindowOffline = () => { if (this.destroyed || loopback) return; this.offline = true; this.disconnect(); };
    this._onWindowOnline = () => {
      if (this.destroyed || loopback) return;
      this.offline = false;
      clearTimeout(this._retryTimer); this._retryTimer = null;
      this.retryMs = 600;
      this.connect();
    };
    window.addEventListener('offline', this._onWindowOffline);
    window.addEventListener('online', this._onWindowOnline);
    this._connect();
  }

  on(event, callback) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(callback);
  }

  off(event, callback) { this.listeners.get(event)?.delete(callback); }

  emit(event, payload) { for (const cb of [...(this.listeners.get(event) || [])]) { try { cb(payload); } catch (error) { console.error(error); } } }

  _send(bytes) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try { this.ws.send(bytes); } catch { /* 断线后由重连恢复 */ }
    }
  }

  /** 请求服务端立即落盘；'flushed' 表示已写入本地存储。 */
  flush(timeoutMs = 2500) {
    if (!this.connected || !this.ws || this.ws.readyState !== WebSocket.OPEN) return Promise.resolve(false);
    return new Promise((resolve) => {
      const waiter = {
        resolve: (value) => { clearTimeout(timer); this._flushWaiters.delete(waiter); resolve(value); }
      };
      // Keep the FIFO slot after timeout: a late reply belongs to this request.
      const timer = setTimeout(() => resolve(false), timeoutMs);
      this._flushWaiters.add(waiter);
      try { this.ws.send('flush'); } catch { waiter.resolve(false); }
    });
  }

  _connect() {
    if (this.destroyed || this.offline) return;
    const absolute = new URL(this.url, window.location.href);
    absolute.protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    this.emit('status', { status: 'connecting' });
    let ws;
    try { ws = new WebSocket(absolute.href); } catch (error) { this.emit('connection-error', error); this._scheduleReconnect(); return; }
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws || this.destroyed) return;
      this.connected = true;
      this.retryMs = 600;
      this.emit('status', { status: 'connected' });
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MSG_SYNC);
      syncProtocol.writeSyncStep1(encoder, this.doc);
      this._send(encoding.toUint8Array(encoder));
      const aw = encoding.createEncoder();
      encoding.writeVarUint(aw, MSG_AWARENESS);
      encoding.writeVarUint8Array(aw, awarenessProtocol.encodeAwarenessUpdate(this.awareness, [this.doc.clientID]));
      this._send(encoding.toUint8Array(aw));
    };
    ws.onmessage = (event) => {
      if (this.ws !== ws) return;
      if (typeof event.data === 'string') {
        if (event.data === 'flushed' || event.data === 'flush-error') {
          this._flushWaiters.values().next().value?.resolve(event.data === 'flushed');
        }
        return;
      }
      try {
        const decoder = decoding.createDecoder(new Uint8Array(event.data));
        const type = decoding.readVarUint(decoder);
        if (type === MSG_SYNC) {
          const encoder = encoding.createEncoder();
          encoding.writeVarUint(encoder, MSG_SYNC);
          const syncType = syncProtocol.readSyncMessage(decoder, encoder, this.doc, this);
          if (encoding.length(encoder) > 1) this._send(encoding.toUint8Array(encoder));
          if (!this.synced && syncType === syncProtocol.messageYjsSyncStep2) { this.synced = true; this.emit('sync', { synced: true }); }
        } else if (type === MSG_AWARENESS) {
          awarenessProtocol.applyAwarenessUpdate(this.awareness, decoding.readVarUint8Array(decoder), this);
        }
      } catch (error) { console.error('[collab] 消息解析失败', error); }
    };
    ws.onerror = () => { /* onclose 会负责重连并更新状态 */ };
    ws.onclose = (event) => {
      if (this.ws !== ws) return;
      const wasConnected = this.connected;
      this.connected = false;
      this.synced = false;
      for (const waiter of [...this._flushWaiters]) waiter.resolve(false);
      if (wasConnected) {
        for (const clientId of [...this.awareness.getStates().keys()]) if (clientId !== this.doc.clientID) awarenessProtocol.removeAwarenessStates(this.awareness, [clientId], this);
      }
      if (this.destroyed) return;
      // 服务端在历史回滚/格式转换后要求客户端丢弃旧文档。若这里自动重连，
      // 本地旧的 Y.Doc 会把刚被撤销的内容当成新修改重新合并回房间。
      if (event?.code === 4100) {
        this.emit('status', { status: 'reset-required', reason: event.reason || '章节已在别处更新' });
        return;
      }
      // 鉴权或权限变化后不能带着旧 Y.Doc 自动重连：未获服务端接受的编辑
      // 仍留在本地状态里，重连后可能把越权内容或过期视图合并回房间。
      // 交还应用层提示并重新载入，让 REST 返回的最新会话/角色决定下一步。
      if (event?.code === 4401) {
        this.emit('status', { status: 'auth-required', reason: event.reason || '登录状态已失效，请重新登录' });
        return;
      }
      if (event?.code === 4403) {
        this.emit('status', { status: 'access-revoked', reason: event.reason || '你已无权访问此章节' });
        return;
      }
      if (event?.code === 4404) {
        this.emit('status', { status: 'access-downgraded', reason: event.reason || '你的权限已变更，请重新打开章节' });
        return;
      }
      this.emit('status', { status: 'disconnected' });
      this._scheduleReconnect();
    };
  }

  _scheduleReconnect() {
    if (this.destroyed || this.offline) return;
    const wait = this.retryMs;
    this.retryMs = Math.min(this.retryMs * 1.7, 8000);
    clearTimeout(this._retryTimer);
    this._retryTimer = setTimeout(() => { this._retryTimer = null; this._connect(); }, wait);
  }

  connect() { if (!this.destroyed && !this.connected && !this._retryTimer) this._connect(); }

  disconnect() {
    clearTimeout(this._retryTimer); this._retryTimer = null;
    this.connected = false;
    this.synced = false;
    for (const waiter of [...this._flushWaiters]) waiter.resolve(false);
    for (const clientId of [...this.awareness.getStates().keys()]) if (clientId !== this.doc.clientID) awarenessProtocol.removeAwarenessStates(this.awareness, [clientId], this);
    if (this.ws) { const ws = this.ws; this.ws = null; try { ws.close(); } catch { /* ignore */ } }
    this.emit('status', { status: 'disconnected' });
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    clearTimeout(this._retryTimer);
    this._retryTimer = null;
    window.removeEventListener('offline', this._onWindowOffline);
    window.removeEventListener('online', this._onWindowOnline);
    this.doc.off('update', this._onDocUpdate);
    this.awareness.off('update', this._onAwarenessUpdate);
    try { awarenessProtocol.removeAwarenessStates(this.awareness, [this.doc.clientID], this); } catch { /* ignore */ }
    if (this.ws) { const ws = this.ws; this.ws = null; try { ws.close(); } catch { /* ignore */ } }
    this.awareness.destroy();
    this.listeners.clear();
  }
}

function colorForUser(user) {
  const palette = ['#c15f3c', '#2f8267', '#a27327', '#4a6fae', '#92569a', '#b34b5e', '#547a39', '#7b5d3b'];
  let hash = 0;
  for (const ch of String(user?.id || user?.name || 'ling')) hash = ((hash << 5) - hash + ch.codePointAt(0)) | 0;
  return palette[Math.abs(hash) % palette.length];
}

function markdownToolbarSpec(readOnly) {
  const items = [
    ['bold', 'B', '加粗 (Ctrl+B)', 'bold'], ['italic', 'I', '斜体', 'italic'], ['strike', 'S', '删除线', 'strike'], ['code', '`', '行内代码', 'code'],
    null, ['h1', 'H1', '一级标题', 'heading'], ['h2', 'H2', '二级标题', 'heading'], ['quote', '❝', '引用', 'quote'], ['bullet', '•', '无序列表', 'bullet'], ['ordered', '1.', '有序列表', 'ordered'], ['codeblock', '⌘', '代码块', 'codeblock'], ['rule', '—', '分隔线', 'rule'],
    null, ['link', '链接', '插入链接', 'link'], ['image', '图片', '插入图片', 'image'], ['undo', '↶', '撤销', 'undo'], ['redo', '↷', '重做', 'redo']
  ];
  return items;
}

function richToolbarSpec() {
  const items = [
    ['bold', 'B', '加粗 (Ctrl+B)', 'bold'], ['italic', 'I', '斜体 (Ctrl+I)', 'italic'], ['underline', 'U', '下划线 (Ctrl+U)', 'underline'], ['strike', 'S', '删除线', 'strike'], ['code', '`', '行内代码', 'code'],
    null, ['h1', 'H1', '一级标题', 'heading'], ['h2', 'H2', '二级标题', 'heading'], ['h3', 'H3', '三级标题', 'heading'], ['quote', '❝', '引用', 'quote'], ['bullet', '•', '无序列表', 'bullet'], ['ordered', '1.', '有序列表', 'ordered'], ['codeblock', '⌘', '代码块', 'codeblock'], ['rule', '—', '分隔线', 'rule'],
    null, ['highlight', '高亮', '文字高亮', 'highlight'], ['color', '颜色', '文字颜色', 'color'], ['font', '字体', '字体', 'font'], ['fontSize', '字号', '所选文字字号', 'fontSize'], ['link', '链接', '插入链接', 'link'], ['image', '图片', '插入图片', 'image'], ['table', '表格', '插入 3×3 表格', 'table'], ['undo', '↶', '撤销', 'undo'], ['redo', '↷', '重做', 'redo']
  ];
  return items;
}

/**
 * 为当前章节创建编辑器。
 * @param {{chapter:any, mount:HTMLElement, user:any, readOnly?:boolean, onStatus?:Function, onSync?:Function, onPeers?:Function, onError?:Function, contributions?:any}} opts
 *   contributions 由应用注入：getSelectionActions/getSlashCommands/getEditorBlocks 返回当前已启用插件的贡献，
 *   app() 返回受控的插件门面，onError(error, action) 报告插件错误。每次打开浮层时动态读取，插件重载后自动生效。
 */
export async function createEditorRuntime({ chapter, mount, user, desktop = false, readOnly = false, onStatus, onSync, onChange, onPeers, onError, contributions = null, engine = null, cacheScope = null }) {
  const type = ['plain', 'markdown', 'rich'].includes(engine) ? engine : (['plain', 'markdown', 'rich'].includes(chapter.docType) ? chapter.docType : 'markdown');
  const ydoc = new Y.Doc();
  const origin = `editor-${chapter.id}-${Date.now()}`;
  const provider = new CollabProvider(`/collab?chapter=${encodeURIComponent(chapter.id)}`, ydoc, {
    desktop,
    user: { name: user?.displayName || user?.username || '作者', color: colorForUser(user), id: user?.id || null, username: user?.username || '' }
  });
  let idb = null;
  try {
    idb = new IndexeddbPersistence(chapterCacheName(chapter.id, cacheScope), ydoc);
    idb.on('synced', () => { /* 本地离线副本已载入，Yjs 会与服务端合并 */ });
  } catch (error) { console.warn('[collab] IndexedDB 不可用，离线缓存已跳过', error); onError?.('浏览器离线缓存不可用，本次编辑仍会实时同步。'); }

  // 状态既可能是 'connected' 等简单字符串，也可能带关闭码原因的扩展对象
  // （reset-required / auth-required / access-revoked / access-downgraded）。
  // 必须完整透传，不能只取 status 后把 reason 丢掉。
  provider.on('status', (payload) => { onStatus?.(payload); });
  let pendingTextMatch = '';
  provider.on('sync', () => {
    onSync?.(true);
    const query = pendingTextMatch;
    pendingTextMatch = '';
    if (query && mount.isConnected && (mount.contains(document.activeElement) || document.activeElement === document.body)) revealTextMatch(query);
  });
  const awareness = provider.awareness;
  const emitPeers = () => {
    const list = [];
    for (const [clientId, st] of awareness.getStates()) if (clientId !== ydoc.clientID && st?.user?.name) list.push({ clientId, id: st.user.id || null, username: st.user.username || '', name: st.user.name, color: st.user.color || '#c15f3c' });
    onPeers?.(list);
  };
  awareness.on('change', emitPeers);
  // 广播本端状态、顺便让远端看到在线成员
  const keepalive = setInterval(() => { try { awareness.setLocalStateField('ts', Date.now()); } catch { /* ignore */ } }, 30000);
  const localUpdates = [];
  const trackLocalChange = (update, source, _doc, transaction) => {
    if (readOnly || source === provider || (!transaction.local && source !== idb)) return;
    if (source !== idb) localUpdates.push(update);
    onChange?.();
  };
  ydoc.on('update', trackLocalChange);

  let disposeEditor = () => {};
  let undoManager = null;
  let editor = null;
  let view = null;
  let currentType = type;
  let assistDisposed = false;
  let assistFrame = 0;
  let slashState = null;
  let selectionSignature = '';
  const escapeAssist = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const contributionList = (name) => {
    try { return contributions && typeof contributions[name] === 'function' ? [...contributions[name]() || []] : []; }
    catch (error) { console.error('[editor] 读取插件贡献失败：', error); return []; }
  };
  const acceptsType = (item, typeNow = currentType) => Array.isArray(item?.docTypes) ? item.docTypes.includes(typeNow) : true;
  const pluginApp = () => contributions?.app?.() || null;
  const reportPluginError = (label, error) => {
    console.error(`[editor] 插件贡献执行失败（${label}）：`, error);
    const message = `插件动作失败：${error?.message || error || '未知错误'}`;
    if (typeof contributions?.onError === 'function') { try { contributions.onError(message, { label, error }); } catch { /* ignore */ } }
    else onError?.(message);
  };

  /* ---------- 选中文字时的浮动格式条 + 行首斜杠命令菜单 ---------- */
  const selectionBar = document.createElement('div');
  selectionBar.className = 'selection-toolbar';
  selectionBar.setAttribute('role', 'toolbar');
  selectionBar.setAttribute('aria-label', '选中文字的格式');
  selectionBar.hidden = true;
  const selectionTools = currentType === 'plain' ? [] : [
    ['bold', 'B', '加粗 (Ctrl+B)'], ['italic', 'I', '斜体 (Ctrl+I)'],
    ...(currentType === 'rich' ? [['underline', 'U', '下划线 (Ctrl+U)'], ['highlight', '高亮', '高亮所选文字']] : []),
    ['strike', 'S', '删除线'], ['code', '</>', '行内代码']
  ];
  function renderSelectionBarButtons() {
    const pluginActions = readOnly ? [] : contributionList('getSelectionActions').filter((item) => item && acceptsType(item) && (item.allowReadOnly || !readOnly));
    const readOnlyActions = readOnly ? contributionList('getSelectionActions').filter((item) => item && acceptsType(item) && item.allowReadOnly) : [];
    const menus = readOnly ? readOnlyActions : pluginActions;
    const signature = `${currentType}:${readOnly}:${menus.map((item) => `${item.key}:${item.label}:${item.title || ''}`).join('|')}`;
    if (signature === selectionSignature) return menus;
    selectionSignature = signature;
    const main = readOnly ? '' : selectionTools.map(([name, label, title]) => `<button type="button" class="selection-tool" data-selection-tool="${name}" title="${escapeAssist(title)}" aria-label="${escapeAssist(title)}">${escapeAssist(label)}</button>`).join('');
    const extra = menus.map((item) => `<button type="button" class="selection-tool selection-plugin-tool" data-selection-plugin="${escapeAssist(item.key)}" title="${escapeAssist(item.title || item.label)}">${escapeAssist(item.label)}</button>`).join('');
    selectionBar.innerHTML = main + (main && menus.length ? '<span class="selection-divider" aria-hidden="true"></span>' : '') + extra;
    return menus;
  }
  const slashMenu = document.createElement('div');
  slashMenu.className = 'slash-menu';
  slashMenu.setAttribute('role', 'listbox');
  slashMenu.setAttribute('aria-label', '斜杠插入命令');
  slashMenu.hidden = true;
  const builtinSlashCatalog = currentType === 'plain' ? [] : [
    ...(currentType === 'rich' ? [{ command: 'paragraph', label: '正文', hint: '普通段落', glyph: 'P', keywords: 'paragraph text 正文 段落' }] : []),
    { command: 'h1', label: '一级标题', hint: '大标题', glyph: 'H1', keywords: 'heading h1 标题 大标题' },
    { command: 'h2', label: '二级标题', hint: '小节标题', glyph: 'H2', keywords: 'heading h2 标题 小节' },
    { command: 'h3', label: '三级标题', hint: '更小的标题', glyph: 'H3', keywords: 'heading h3 标题 小标题' },
    { command: 'bullet', label: '无序列表', hint: '用圆点列出要点', glyph: '•', keywords: 'list bullet ul 列表 无序' },
    { command: 'ordered', label: '有序列表', hint: '按顺序编号', glyph: '1.', keywords: 'list ordered ol 列表 有序 编号' },
    { command: 'quote', label: '引用', hint: '摘录一句话或一段话', glyph: '❝', keywords: 'quote 引用 引文' },
    { command: 'codeblock', label: '代码块', hint: '保留等宽排版', glyph: '{ }', keywords: 'code block 代码 代码块' },
    ...(currentType === 'rich' ? [{ command: 'highlight', label: '高亮', hint: '荧光笔标出这一段', glyph: '▣', keywords: 'highlight 高亮 标记' }] : []),
    { command: 'rule', label: '分隔线', hint: '在场景之间留一道线', glyph: '—', keywords: 'divider rule hr 分隔线 分割线 横线' },
    ...(currentType === 'rich' ? [{ command: 'table', label: '表格', hint: '插入 3×3 表格', glyph: '⊞', keywords: 'table 表格' }] : [])
  ];
  function currentSlashCatalog() {
    const commands = contributionList('getSlashCommands').filter((item) => item && typeof item.run === 'function' && acceptsType(item))
      .map((item) => ({ pluginRun: item, label: item.label, hint: item.description || '来自插件', glyph: item.glyph || '✦', keywords: [item.label, ...(item.keywords || [])].join(' ') }));
    const blocks = currentType === 'rich' ? contributionList('getEditorBlocks').filter(Boolean)
      .map((item) => ({ pluginBlock: item, label: `插入${item.label}`, hint: item.description || '插件内容块', glyph: item.glyph || '▣', keywords: [item.label, item.description || '', 'block 内容块 插件'].join(' ') })) : [];
    return [...builtinSlashCatalog, ...commands, ...blocks];
  }
  document.body.append(selectionBar, slashMenu);

  function hideSelectionBar() { selectionBar.hidden = true; }
  function hideSlash() { slashMenu.hidden = true; slashState = null; }

  function refreshSelectionBar() {
    if (assistDisposed || !mount.isConnected) { hideSelectionBar(); return; }
    const menus = renderSelectionBarButtons();
    if ((readOnly && !menus.length) || (!readOnly && !menus.length && !selectionBar.querySelector('[data-selection-tool]'))) { hideSelectionBar(); return; }
    const selection = window.getSelection();
    if (!selection || !selection.rangeCount || selection.isCollapsed) { hideSelectionBar(); return; }
    const range = selection.getRangeAt(0);
    if (!mount.contains(range.commonAncestorContainer) || !String(range.toString()).trim()) { hideSelectionBar(); return; }
    const rect = range.getBoundingClientRect();
    if (!rect || (!rect.width && !rect.height)) { hideSelectionBar(); return; }
    selectionBar.hidden = false;
    const width = selectionBar.offsetWidth;
    const height = selectionBar.offsetHeight;
    const viewportHeight = window.visualViewport?.height || window.innerHeight;
    const left = Math.max(8, Math.min(window.innerWidth - width - 8, rect.left + rect.width / 2 - width / 2));
    let top = rect.top - height - 10;
    if (top < 8) top = rect.bottom + 10;
    if (top + height > viewportHeight - 8) top = Math.max(8, Math.min(rect.top - height - 10, viewportHeight - height - 8));
    selectionBar.style.left = `${Math.round(left)}px`;
    selectionBar.style.top = `${Math.round(top)}px`;
  }

  function refreshSlash() {
    if (assistDisposed || readOnly) { hideSlash(); return; }
    let before = '';
    let start = 0;
    let end = 0;
    let coords = null;
    if (currentType !== 'rich') {
      if (!view) { hideSlash(); return; }
      const sel = view.state.selection.main;
      if (!sel.empty) { hideSlash(); return; }
      const line = view.state.doc.lineAt(sel.head);
      before = line.text.slice(0, sel.head - line.from);
      const match = before.match(/^\s*\/([\p{L}\p{N}_-]*)$/u);
      if (!match) { hideSlash(); return; }
      start = line.from + before.indexOf('/');
      end = sel.head;
      coords = view.coordsAtPos(sel.head);
      var query = match[1];
    } else {
      if (!editor) { hideSlash(); return; }
      const sel = editor.state.selection;
      if (!sel.empty || !sel.$from.parent.isTextblock) { hideSlash(); return; }
      before = sel.$from.parent.textBetween(0, sel.$from.parentOffset, '\n', '\n');
      const match = before.match(/^\s*\/([\p{L}\p{N}_-]*)$/u);
      if (!match) { hideSlash(); return; }
      start = sel.from - (before.length - before.indexOf('/'));
      end = sel.from;
      coords = editor.view.coordsAtPos(sel.from);
      var query = match[1];
    }
    const q = query.toLowerCase();
    const items = currentSlashCatalog().filter((item) => !q || `${item.label} ${item.keywords}`.toLowerCase().includes(q));
    const key = `${start}:${end}:${q}`;
    const previousIndex = slashState?.key === key ? slashState.index : 0;
    slashState = { key, start, end, items, index: Math.min(previousIndex, Math.max(0, items.length - 1)) };
    slashMenu.innerHTML = `<div class="slash-menu-head"><span>插入块</span><small>↑↓ 选择 · Enter 确认</small></div>` + (items.length
      ? items.map((item, index) => `<button type="button" class="slash-item${index === slashState.index ? ' is-active' : ''}" role="option" aria-selected="${index === slashState.index}" data-slash-index="${index}"><span class="slash-glyph" aria-hidden="true">${item.glyph}</span><span class="slash-label"><strong>${item.label}</strong><small>${item.hint}</small></span></button>`).join('')
      : '<div class="slash-empty">没有匹配的块命令</div>');
    slashMenu.hidden = false;
    if (!coords) { hideSlash(); return; }
    const width = slashMenu.offsetWidth;
    const height = slashMenu.offsetHeight;
    const left = Math.max(8, Math.min(window.innerWidth - width - 8, Math.round(coords.left)));
    let top = Math.round(coords.bottom + 8);
    const viewportHeight = window.visualViewport?.height || window.innerHeight;
    if (top + height > viewportHeight - 8) top = Math.max(8, Math.round(coords.top - height - 8));
    slashMenu.style.left = `${left}px`;
    slashMenu.style.top = `${top}px`;
  }

  function updateSlashSelection() {
    if (!slashState) return;
    for (const button of slashMenu.querySelectorAll('[data-slash-index]')) {
      const on = Number(button.dataset.slashIndex) === slashState.index;
      button.classList.toggle('is-active', on);
      button.setAttribute('aria-selected', on ? 'true' : 'false');
      if (on) button.scrollIntoView({ block: 'nearest' });
    }
  }

  function slashMove(delta) {
    if (!slashState || !slashState.items.length) return false;
    const count = slashState.items.length;
    slashState.index = (slashState.index + delta + count) % count;
    updateSlashSelection();
    return true;
  }

  /**
   * 提供给插件动作的受限编辑门面。插件只能通过这里影响正文，不直接接触 Y.Doc / provider。
   * 所有写入仍受当前编辑器只读状态约束；返回 Promise 的动作由调用处统一捕获报告。
   */
  function pluginEditorApi(pluginId) {
    return {
      insertText(text) { return insertTextAtSelection(String(text ?? '')); },
      replaceSelection(text) { return insertTextAtSelection(String(text ?? '')); },
      runCommand(name, value) { return runCommand(name, value); },
      insertBlock(blockId, values = {}) {
        if (currentType !== 'rich') throw new Error('自定义内容块目前仅支持富文本章节');
        const definition = contributionList('getEditorBlocks').find((item) => item && item.pluginId === pluginId && item.id === blockId);
        if (!definition) throw new Error(`没有找到插件内容块 ${pluginId}:${blockId}`);
        return insertPluginBlock(definition, values);
      }
    };
  }

  function insertPluginBlock(definition, values = {}) {
    if (currentType !== 'rich' || !editor || readOnly) return false;
    const attrs = {
      pluginId: String(definition.pluginId),
      blockId: String(definition.id),
      title: String(values?.title ?? definition.template?.title ?? definition.label ?? '').slice(0, 120),
      body: String(values?.body ?? definition.template?.body ?? '').slice(0, 2000)
    };
    const inserted = editor.chain().focus().insertContent({ type: 'pluginBlock', attrs }).run();
    scheduleAssist();
    return Boolean(inserted);
  }

  async function runPluginAction(kind, item, payload = {}) {
    if (readOnly && !item.allowReadOnly) return false;
    try {
      const result = await item.run({
        ...payload,
        app: pluginApp(),
        plugin: item.pluginId,
        docType: currentType,
        editor: pluginEditorApi(item.pluginId)
      });
      return result !== false;
    } catch (error) {
      reportPluginError(`${kind}:${item.pluginId}:${item.id}`, error);
      return false;
    }
  }

  async function slashAccept(index) {
    if (!slashState) return false;
    // 接受前按编辑器此刻的真实状态重算一次范围，避免连续输入后仍用上一帧的 end。
    refreshSlash();
    if (!slashState || !slashState.items.length) return false;
    const chosen = index === undefined ? slashState.index : index;
    const item = slashState.items[chosen];
    if (!item) return false;
    const { start, end } = slashState;
    hideSlash();
    if (currentType !== 'rich' && view) {
      view.dispatch({ changes: { from: start, to: end, insert: '' }, selection: { anchor: start } });
      view.focus();
      if (item.pluginBlock) return insertPluginBlock(item.pluginBlock);
      if (item.pluginRun) return runPluginAction('slash', item.pluginRun);
      runCommand(item.command);
      return true;
    }
    if (editor) {
      editor.chain().focus().deleteRange({ from: start, to: end }).run();
      editor.commands.focus();
      if (item.pluginBlock) return insertPluginBlock(item.pluginBlock);
      if (item.pluginRun) return runPluginAction('slash', item.pluginRun);
      runCommand(item.command);
      return true;
    }
    return false;
  }

  function scheduleAssist() {
    if (assistDisposed || assistFrame) return;
    assistFrame = requestAnimationFrame(() => {
      assistFrame = 0;
      refreshSelectionBar();
      refreshSlash();
    });
  }
  function onAssistKeydown(event) {
    if (event.isComposing || event.keyCode === 229) return;
    if (slashState) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault(); event.stopPropagation(); slashMove(event.key === 'ArrowDown' ? 1 : -1); return;
      }
      if ((event.key === 'Enter' || event.key === 'Tab') && slashState.items.length) {
        event.preventDefault(); event.stopPropagation(); slashAccept(); return;
      }
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); hideSlash(); return; }
    }
    if (event.key === 'Escape' && !selectionBar.hidden) hideSelectionBar();
  }
  function onViewportAssist() {
    if (assistDisposed) return;
    hideSelectionBar();
    if (slashState) hideSlash();
  }
  const onSelectionAssist = () => scheduleAssist();
  const onInputAssist = () => scheduleAssist();
  selectionBar.addEventListener('mousedown', (event) => event.preventDefault());
  // 触屏上不要等兼容 mousedown：在 pointerdown 就阻止按钮抢走焦点，避免原生选区先被收起，click 到达时已无从格式化。
  selectionBar.addEventListener('pointerdown', (event) => event.preventDefault());
  selectionBar.addEventListener('click', (event) => {
    const pluginButton = event.target.closest('[data-selection-plugin]');
    if (pluginButton) {
      const value = pluginButton.dataset.selectionPlugin;
      const item = contributionList('getSelectionActions').find((entry) => entry && entry.key === value);
      if (!item) { hideSelectionBar(); return; }
      const text = currentType !== 'rich' && view ? view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to)
        : editor ? editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to, '\n') : '';
      Promise.resolve(runPluginAction('menu', item, { text })).finally(() => { scheduleAssist(); });
      hideSelectionBar();
      return;
    }
    const button = event.target.closest('[data-selection-tool]');
    if (!button || readOnly) return;
    runCommand(button.dataset.selectionTool);
    hideSelectionBar();
  });
  slashMenu.addEventListener('mousedown', (event) => event.preventDefault());
  slashMenu.addEventListener('pointerdown', (event) => event.preventDefault());
  slashMenu.addEventListener('click', (event) => {
    const button = event.target.closest('[data-slash-index]');
    if (button) slashAccept(Number(button.dataset.slashIndex));
  });
  document.addEventListener('selectionchange', onSelectionAssist);
  mount.addEventListener('input', onInputAssist, true);
  mount.addEventListener('keydown', onAssistKeydown, true);
  window.addEventListener('resize', onViewportAssist);
  document.addEventListener('scroll', onViewportAssist, true);
  window.visualViewport?.addEventListener('resize', onViewportAssist);
  window.visualViewport?.addEventListener('scroll', onViewportAssist, { passive: true });

  function createPluginBlockExtension() {
    return TiptapNode.create({
      name: 'pluginBlock',
      group: 'block',
      atom: true,
      selectable: true,
      draggable: false,
      addAttributes() {
        return {
          pluginId: { default: '', parseHTML: (element) => element.getAttribute('data-plugin-id') || '' },
          blockId: { default: '', parseHTML: (element) => element.getAttribute('data-block-id') || '' },
          title: { default: '', parseHTML: (element) => element.getAttribute('data-title') || '' },
          body: { default: '', parseHTML: (element) => element.getAttribute('data-body') || '' }
        };
      },
      parseHTML() { return [{ tag: 'div[data-ling-plugin-block]' }]; },
      renderHTML({ node }) {
        const { pluginId, blockId, title, body } = node.attrs;
        return ['div', mergeAttributes({
          'data-ling-plugin-block': `${pluginId}:${blockId}`, 'data-plugin-id': pluginId, 'data-block-id': blockId,
          'data-title': title, 'data-body': body, class: 'ling-plugin-block'
        }), ['strong', title], ['p', body]];
      },
      addNodeView() {
        return ({ node, getPos }) => {
          const dom = document.createElement('div');
          dom.className = 'ling-plugin-block';
          dom.contentEditable = 'false';
          const identityText = (attrs) => `${attrs.pluginId}:${attrs.blockId}`;
          const nodePosition = () => {
            try { const pos = typeof getPos === 'function' ? getPos() : null; return typeof pos === 'number' ? pos : null; }
            catch { return null; }
          };
          let cleanup = null;
          const draw = (current) => {
            if (typeof cleanup === 'function') { try { cleanup(); } catch { /* ignore */ } cleanup = null; }
            dom.replaceChildren();
            dom.dataset.pluginBlock = identityText(current.attrs);
            dom.dataset.state = 'ready';
            const definition = contributionList('getEditorBlocks').find((item) => item && item.pluginId === current.attrs.pluginId && item.id === current.attrs.blockId);
            const meta = document.createElement('div');
            meta.className = 'ling-plugin-block-meta';
            const badge = document.createElement('span');
            badge.className = 'ling-plugin-block-badge';
            badge.textContent = definition ? `插件内容块 · ${definition.label}` : '插件内容块 · 只读保留';
            meta.appendChild(badge);
            dom.appendChild(meta);
            if (!definition) {
              dom.dataset.state = 'missing';
              const title = document.createElement('strong'); title.className = 'ling-plugin-block-title'; title.textContent = current.attrs.title || '来自已停用插件的内容块';
              const body = document.createElement('p'); body.className = 'ling-plugin-block-body'; body.textContent = current.attrs.body || '';
              const note = document.createElement('p'); note.className = 'ling-plugin-block-note'; note.textContent = '提供此块的插件当前未运行；原内容已保留，本块只读。重新启用插件后会恢复它的显示方式。';
              dom.append(title, body, note);
              return;
            }
            const update = (patch = {}) => {
              if (!editor || readOnly) return false;
              const pos = nodePosition(); if (pos === null) return false;
              const target = editor.state.doc.nodeAt(pos);
              if (!target || target.type.name !== 'pluginBlock') return false;
              try { editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...target.attrs, ...patch })); return true; }
              catch (error) { reportPluginError(`block:${definition.pluginId}:${definition.id}`, error); return false; }
            };
            const remove = () => {
              if (!editor || readOnly) return false;
              const pos = nodePosition(); if (pos === null) return false;
              const target = editor.state.doc.nodeAt(pos); if (!target) return false;
              try { editor.view.dispatch(editor.state.tr.delete(pos, pos + target.nodeSize)); editor.commands.focus(); return true; }
              catch { return false; }
            };
            const attrs = { pluginId: current.attrs.pluginId, blockId: current.attrs.blockId, title: current.attrs.title, body: current.attrs.body };
            if (typeof definition.render === 'function') {
              try {
                const result = definition.render(dom, { attrs, update, remove, app: pluginApp(), plugin: definition.pluginId, editor: pluginEditorApi(definition.pluginId) });
                if (typeof result === 'function') cleanup = result;
                return;
              } catch (error) {
                console.error(`[editor] 插件内容块渲染失败（${definition.key}）：`, error);
                dom.replaceChildren(); dom.dataset.state = 'error';
                const fallback = document.createElement('p'); fallback.className = 'ling-plugin-block-note';
                fallback.textContent = `插件内容块「${definition.label}」暂时无法显示，原数据仍保留。`;
                dom.appendChild(fallback);
                return;
              }
            }
            const title = document.createElement('strong'); title.className = 'ling-plugin-block-title'; title.textContent = current.attrs.title || definition.label;
            const body = document.createElement('p'); body.className = 'ling-plugin-block-body'; body.textContent = current.attrs.body || '';
            if (current.attrs.body) dom.append(title, body); else dom.append(title);
            if (!readOnly) {
              const removeButton = document.createElement('button');
              removeButton.type = 'button'; removeButton.className = 'ling-plugin-block-remove'; removeButton.textContent = '移除内容块';
              removeButton.addEventListener('click', (event) => { event.preventDefault(); event.stopPropagation(); remove(); });
              dom.appendChild(removeButton);
            }
          };
          draw(node);
          return {
            dom,
            update(updated) { if (updated.type.name !== 'pluginBlock') return false; draw(updated); return true; },
            stopEvent() { return true; },
            ignoreMutation() { return true; },
            destroy() { if (typeof cleanup === 'function') { try { cleanup(); } catch { /* ignore */ } } }
          };
        };
      }
    });
  }

  if (type !== 'rich') {
    mount.replaceChildren();
    const ytext = ydoc.getText('content');
    undoManager = new Y.UndoManager(ytext);
    const state = EditorState.create({
      doc: '',
      extensions: [
        lineNumbers(), highlightSpecialChars(), drawSelection(), highlightActiveLine(), highlightSelectionMatches(),
        ...(currentType === 'markdown' ? [markdown({ base: markdownLanguage }), syntaxHighlighting(defaultHighlightStyle, { fallback: true })] : []),
        EditorView.lineWrapping,
        EditorState.readOnly.of(Boolean(readOnly)),
        EditorView.editable.of(!readOnly),
        EditorView.contentAttributes.of({ 'aria-label': currentType === 'plain' ? '纯文本正文' : '章节正文', spellcheck: currentType === 'plain' ? 'true' : 'false' }),
        EditorView.theme({ '&': { minHeight: '62vh' }, '.cm-scroller': { overflow: 'visible' } }),
        // 协作编辑的撤销栈由 Y.UndoManager 统一管理，不能混用 CodeMirror 自己的 history()。
        keymap.of([
          ...(currentType === 'markdown' ? [
          { key: 'Mod-b', run: () => { if (readOnly) return false; return runCommand('bold'); } },
          { key: 'Mod-i', run: () => { if (readOnly) return false; return runCommand('italic'); } },
          { key: 'Mod-e', run: () => { if (readOnly) return false; return runCommand('code'); } },
          { key: 'Mod-Shift-x', run: () => { if (readOnly) return false; return runCommand('strike'); } },
          { key: 'Mod-Alt-1', run: () => { if (readOnly) return false; return runCommand('h1'); } },
          { key: 'Mod-Alt-2', run: () => { if (readOnly) return false; return runCommand('h2'); } },
          { key: 'Mod-Alt-3', run: () => { if (readOnly) return false; return runCommand('h3'); } }, ] : []),
          ...defaultKeymap, ...yUndoManagerKeymap, ...searchKeymap, indentWithTab
        ]),
        yCollab(ytext, awareness, { undoManager })
      ]
    });
    view = new EditorView({ state, parent: mount });
    disposeEditor = () => { try { view.destroy(); } catch { /* ignore */ } view = null; };
  } else {
    mount.replaceChildren();
    const extensions = [
      StarterKit.configure({ history: false }),
      Underline, Link.configure({ openOnClick: false, autolink: true, HTMLAttributes: { rel: 'noopener noreferrer', target: '_blank' } }),
      Highlight.configure({ multicolor: true }), TextStyle, Color, FontFamily, FontSize, Image.configure({ inline: false, allowBase64: true }),
      Table.configure({ resizable: true }), TableRow, TableHeader, TableCell,
      Placeholder.configure({ placeholder: '从这里开始，把故事写下去…' }),
      createPluginBlockExtension(),
      Collaboration.configure({ document: ydoc, field: 'default' }),
      CollaborationCursor.configure({ provider, user: { name: user?.displayName || user?.username || '作者', color: colorForUser(user) } })
    ];
    editor = new Editor({
      element: mount, editable: !readOnly, extensions,
      editorProps: {
        attributes: { 'aria-label': '富文本正文', spellcheck: 'false' },
        handleKeyDown(editorView, event) {
          if (readOnly || event.isComposing) return false;
          if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'h') {
            event.preventDefault();
            return runCommand('highlight');
          }
          return false;
        }
      }
    });
    disposeEditor = () => { try { editor?.destroy(); } catch { /* ignore */ } editor = null; };
  }

  function runCommand(name, value) {
    if (readOnly && !['undo', 'redo'].includes(name)) return false;
    if (currentType === 'plain' && !['undo', 'redo'].includes(name)) return false;
    if (currentType !== 'rich') {
      if (!view) return false;
      const state = view.state;
      const sel = state.selection.main;
      const selected = state.sliceDoc(sel.from, sel.to);
      const insert = (text, selectFrom = sel.from, selectTo = null) => {
        view.dispatch({ changes: { from: sel.from, to: sel.to, insert: text }, selection: { anchor: selectFrom, head: selectTo ?? selectFrom } });
        view.focus();
      };
      const wrap = (before, after, fallback) => {
        if (selected) insert(before + selected + after, sel.from + before.length, sel.from + before.length + selected.length);
        else { const text = fallback || '文字'; insert(before + text + after, sel.from + before.length, sel.from + before.length + text.length); }
      };
      const prefixLine = (prefix) => {
        const line = state.doc.lineAt(sel.from);
        const text = line.text;
        const stripped = text.startsWith(prefix) ? text.slice(prefix.length) : prefix + text;
        view.dispatch({ changes: { from: line.from, to: line.to, insert: stripped }, selection: { anchor: line.from + Math.min(stripped.length, sel.from - line.from + (stripped.startsWith(prefix) ? prefix.length : 0) + (text.startsWith(prefix) ? -prefix.length : 0)) } });
        view.focus();
      };
      switch (name) {
        case 'bold': wrap('**', '**', '加粗文字'); return true;
        case 'italic': wrap('*', '*', '斜体文字'); return true;
        case 'strike': wrap('~~', '~~', '删除文字'); return true;
        case 'code': wrap('`', '`', '代码'); return true;
        case 'h1': prefixLine('# '); return true;
        case 'h2': prefixLine('## '); return true;
        case 'h3': prefixLine('### '); return true;
        case 'quote': prefixLine('> '); return true;
        case 'bullet': prefixLine('- '); return true;
        case 'ordered': prefixLine('1. '); return true;
        case 'rule': insert('\n---\n'); return true;
        case 'codeblock': { const text = selected || '代码'; insert('```\n' + text + '\n```\n', sel.from + 4, sel.from + 4 + text.length); return true; }
        case 'link': { const href = value || ''; const label = selected || '链接文字'; insert(`[${label}](${href})`); return true; }
        case 'image': { const src = value || ''; insert(`![图片描述](${src})`); return true; }
        case 'undo': undoManager?.undo(); view.focus(); return true;
        case 'redo': undoManager?.redo(); view.focus(); return true;
        default: return false;
      }
    }
    if (!editor) return false;
    const chain = () => editor.chain().focus();
    switch (name) {
      case 'bold': chain().toggleBold().run(); return true;
      case 'italic': chain().toggleItalic().run(); return true;
      case 'underline': chain().toggleUnderline().run(); return true;
      case 'strike': chain().toggleStrike().run(); return true;
      case 'code': chain().toggleCode().run(); return true;
      case 'h1': chain().toggleHeading({ level: 1 }).run(); return true;
      case 'h2': chain().toggleHeading({ level: 2 }).run(); return true;
      case 'h3': chain().toggleHeading({ level: 3 }).run(); return true;
      case 'quote': chain().toggleBlockquote().run(); return true;
      case 'bullet': chain().toggleBulletList().run(); return true;
      case 'ordered': chain().toggleOrderedList().run(); return true;
      case 'codeblock': chain().toggleCodeBlock().run(); return true;
      case 'rule': chain().setHorizontalRule().run(); return true;
      case 'highlight': chain().toggleHighlight({ color: '#f6e3a1' }).run(); return true;
      case 'color': if (value) chain().setColor(value).run(); else chain().unsetColor().run(); return true;
      case 'font': if (value) chain().setFontFamily(value).run(); else chain().unsetFontFamily().run(); return true;
      case 'fontSize': if (value) chain().setFontSize(value).run(); else chain().unsetFontSize().run(); return true;
      case 'link': if (value) chain().extendMarkRange('link').setLink({ href: value }).run(); else chain().extendMarkRange('link').unsetLink().run(); return true;
      case 'image': if (value) chain().setImage({ src: value, alt: '插图' }).run(); return true;
      case 'table': chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(); return true;
      case 'undo': editor.commands.undo(); editor.commands.focus(); return true;
      case 'redo': editor.commands.redo(); editor.commands.focus(); return true;
      case 'paragraph': chain().setParagraph().run(); return true;
      default: return false;
    }
  }

  function activeStates() {
    const map = {};
    if (currentType !== 'rich' || !editor) return map;
    try {
      for (const key of ['bold', 'italic', 'underline', 'strike', 'code', 'blockquote', 'bulletList', 'orderedList', 'codeBlock', 'highlight']) {
        if (editor.isActive(key)) map[key === 'blockquote' ? 'quote' : key === 'bulletList' ? 'bullet' : key === 'orderedList' ? 'ordered' : key === 'codeBlock' ? 'codeblock' : key] = true;
      }
      for (const level of [1, 2, 3]) if (editor.isActive('heading', { level })) map['h' + level] = true;
      if (editor.isActive('link')) map.link = true;
    } catch { /* ignore */ }
    return map;
  }

  function insertTextAtSelection(text) {
    if (readOnly || !text) return false;
    if (currentType !== 'rich') {
      if (!view) return false;
      const sel = view.state.selection.main;
      view.dispatch({ changes: { from: sel.from, to: sel.to, insert: text }, selection: { anchor: sel.from + text.length } });
      view.focus();
      return true;
    }
    if (!editor) return false;
    const done = editor.chain().focus().insertContent(text).run();
    return Boolean(done);
  }

  /**
   * 软键盘缩小可视区域后，把当前光标重新带回可读区域。
   * 只滚动已经存在的 .main 容器，不改变正文、选区或 Yjs 状态。
   */
  function ensureCaretVisible() {
    const scroller = mount.closest('.main');
    if (!scroller) return false;
    let coords = null;
    try {
      coords = currentType === 'rich'
        ? editor?.view?.coordsAtPos(editor.state.selection.from)
        : view?.coordsAtPos(view.state.selection.main.head);
    } catch { /* 编辑器销毁中或节点已卸载 */ }
    if (!coords) return false;
    const rect = scroller.getBoundingClientRect();
    const viewport = window.visualViewport;
    const visibleBottom = viewport ? Math.min(rect.bottom, viewport.offsetTop + viewport.height) : Math.min(rect.bottom, window.innerHeight);
    const toolbar = mount.closest('.editor-view')?.querySelector('.editor-toolbar');
    const toolbarRect = toolbar?.getBoundingClientRect();
    const stickyToolbarInset = toolbarRect && toolbarRect.height > 0 && toolbarRect.bottom <= rect.top + 96 ? toolbarRect.bottom : rect.top;
    const safeTop = Math.max(rect.top + 16, stickyToolbarInset + 18);
    const safeBottom = visibleBottom - 30;
    if (safeBottom <= safeTop) return false;
    let delta = 0;
    if (coords.bottom > safeBottom) delta = coords.bottom - safeBottom;
    else if (coords.top < safeTop) delta = coords.top - safeTop;
    if (delta) scroller.scrollTop += delta;
    return true;
  }

  async function flushLocal(timeoutMs = 2500) {
    if (!idb) return false;
    let timer;
    let transaction;
    let timedOut = false;
    try {
      const timeout = new Promise(resolve => {
        timer = setTimeout(() => {
          timedOut = true;
          try { transaction?.abort(); } catch { /* already complete */ }
          resolve(false);
        }, timeoutMs);
      });
      const committed = idb.whenSynced.then(() => {
        if (timedOut || !idb.db) return false;
        transaction = idb.db.transaction('updates', 'readwrite');
        const count = localUpdates.length;
        const update = count ? Y.mergeUpdates(localUpdates.slice(0, count)) : Y.encodeStateAsUpdate(ydoc);
        return new Promise(resolve => {
          transaction.oncomplete = () => { localUpdates.splice(0, count); resolve(true); };
          transaction.onabort = () => resolve(false);
          transaction.objectStore('updates').add(update);
        });
      });
      return await Promise.race([timeout, committed]);
    } catch { return false; }
    finally { clearTimeout(timer); }
  }

  function revealTextMatch(query) {
    if (!query) return false;
    pendingTextMatch = '';
    const literal = [...query].map(char => '\\^$.*+?()[]{}|'.includes(char) ? '\\' + char : char).join('');
    const matcher = new RegExp(literal, 'iu');
    if (view) {
      const match = matcher.exec(view.state.doc.toString());
      if (!match) {
        if (!provider.synced) pendingTextMatch = query;
        return false;
      }
      view.dispatch({ selection: { anchor: match.index, head: match.index + match[0].length }, scrollIntoView: true });
    } else if (editor) {
      let selection;
      editor.state.doc.descendants((node, pos) => {
        if (selection) return false;
        if (!node.isTextblock) return true;
        let text = '';
        const positions = [];
        node.forEach((child, offset) => {
          const value = child.isText ? child.text : '\uFFFC';
          for (let index = 0; index < value.length; index += 1) positions.push(pos + 1 + offset + index);
          text += value;
        });
        const match = matcher.exec(text);
        if (match) selection = TextSelection.create(editor.state.doc, positions[match.index], positions[match.index + match[0].length - 1] + 1);
        return false;
      });
      if (!selection) {
        if (!provider.synced) pendingTextMatch = query;
        return false;
      }
      editor.view.dispatch(editor.state.tr.setSelection(selection).scrollIntoView());
    } else return false;
    ensureCaretVisible();
    return true;
  }

  return {
    type: currentType,
    toolbarSpec: () => (currentType === 'plain' ? [] : currentType === 'markdown' ? markdownToolbarSpec(readOnly) : richToolbarSpec()),
    hasMarkdownToolbar: currentType === 'markdown',
    runCommand,
    activeStates,
    async flush(timeoutMs) {
      if (!provider.synced) return false;
      const count = localUpdates.length;
      const saved = await provider.flush(timeoutMs);
      if (saved) localUpdates.splice(0, count);
      return saved;
    },
    flushLocal,
    insertText: insertTextAtSelection,
    getDocumentText() {
      if (currentType !== 'rich') return view ? view.state.doc.toString() : '';
      return editor ? editor.getText() : '';
    },
    replaceDocumentText(nextText) {
      if (readOnly || currentType === 'rich' || !view) return false;
      const value = String(nextText ?? '');
      if (value === view.state.doc.toString()) return false;
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } });
      view.focus();
      return true;
    },
    centerCaretInViewport() {
      let rect = null;
      try {
        if (currentType !== 'rich' && view) rect = view.coordsAtPos(view.state.selection.main.head);
        else if (editor) rect = editor.view.coordsAtPos(editor.state.selection.head);
      } catch { rect = null; }
      if (!rect || !Number.isFinite(rect.top)) return false;
      const scroller = mount.closest('.main') || document.scrollingElement;
      if (!scroller) return false;
      const box = scroller === document.scrollingElement
        ? { top: 0, height: window.innerHeight }
        : scroller.getBoundingClientRect();
      const targetY = box.top + box.height * 0.45;
      const delta = rect.top - targetY;
      if (Math.abs(delta) < 32) return false;
      scroller.scrollBy({ top: delta, behavior: 'smooth' });
      return true;
    },
    getSelectionText() {
      if (currentType !== 'rich') return view ? view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to) : '';
      return editor ? editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to, '\n') : '';
    },
    getWritingPosition() {
      return currentType === 'rich' ? editor?.state.selection.head : view?.state.selection.main.head;
    },
    restoreWritingPosition(caret) {
      if (!Number.isSafeInteger(caret) || caret < 0) return;
      if (view) {
        if (caret > view.state.doc.length && !provider.synced) return false;
        view.dispatch({ selection: { anchor: Math.min(caret, view.state.doc.length) } });
      } else if (editor) {
        const { doc, tr } = editor.state;
        if (caret > doc.content.size && !provider.synced) return false;
        const position = doc.resolve(Math.min(caret, doc.content.size));
        editor.view.dispatch(tr.setSelection(TextSelection.near(position)));
      }
    },
    revealTextMatch,
    ensureCaretVisible,
    focus() { if (currentType !== 'rich') view?.focus(); else editor?.commands.focus(); },
    setEditable(value) { readOnly = !value; if (currentType !== 'rich') { view?.dispatch({ effects: [] }); } else editor?.setEditable(Boolean(value)); },
    destroy() {
      assistDisposed = true;
      if (assistFrame) { cancelAnimationFrame(assistFrame); assistFrame = 0; }
      document.removeEventListener('selectionchange', onSelectionAssist);
      mount.removeEventListener('input', onInputAssist, true);
      mount.removeEventListener('keydown', onAssistKeydown, true);
      window.removeEventListener('resize', onViewportAssist);
      document.removeEventListener('scroll', onViewportAssist, true);
      window.visualViewport?.removeEventListener('resize', onViewportAssist);
      window.visualViewport?.removeEventListener('scroll', onViewportAssist);
      selectionBar.remove();
      slashMenu.remove();
      slashState = null;
      clearInterval(keepalive);
      ydoc.off('update', trackLocalChange);
      awareness.off('change', emitPeers);
      try { disposeEditor(); } catch { /* ignore */ }
      try { undoManager?.destroy(); } catch { /* ignore */ }
      try { provider.destroy(); } catch { /* ignore */ }
      let closing = Promise.resolve();
      try { closing = idb?.destroy?.() || Promise.resolve(); } catch { /* ignore */ }
      try { ydoc.destroy(); } catch { /* ignore */ }
      return Promise.resolve(closing).catch(() => {});
    }
  };
}

/** 删除浏览器端该章节的 Yjs 离线日志。历史恢复/格式转换后必须调用，否则旧 CRDT 更新会与新正文合并。 */
export function clearChapterOfflineCache(chapterId, cacheScope = null) {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') { resolve(false); return; }
      const request = indexedDB.deleteDatabase(chapterCacheName(chapterId, cacheScope));
      request.onsuccess = () => resolve(true);
      request.onerror = () => { console.warn('[collab] 清理离线缓存失败', request.error); resolve(false); };
      request.onblocked = () => { console.warn('[collab] 清理离线缓存被其他标签页阻塞'); resolve(false); };
    } catch (error) { console.warn('[collab] 清理离线缓存异常', error); resolve(false); }
  });
}
