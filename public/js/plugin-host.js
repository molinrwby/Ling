import { api } from './api.js';
import { projectCloudPlugins } from '../src/cloud-plugin-assets.mjs';

const SIMPLE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
export const PLUGIN_LAYOUT_FIELDS = Object.freeze([
  'accent', 'bg', 'surface', 'paper', 'text', 'fontFamily', 'fontSize', 'lineHeight', 'radius',
  'editorWidth', 'sidebarWidth', 'sidebarCollapsed', 'panelPosition',
  'topbarOrder', 'topbarHidden', 'toolbarOrder', 'toolbarHidden', 'statusOrder', 'statusHidden'
]);
const PLUGIN_LAYOUT_NUMBERS = {
  fontSize: [13, 32], lineHeight: [1.3, 2.8], radius: [0, 28],
  editorWidth: [560, 1200], sidebarWidth: [230, 400]
};
const PLUGIN_LAYOUT_INTEGERS = new Set(['fontSize', 'radius', 'editorWidth', 'sidebarWidth']);
const PLUGIN_LAYOUT_LISTS = new Set(['topbarOrder', 'topbarHidden', 'toolbarOrder', 'toolbarHidden', 'statusOrder', 'statusHidden']);
const UNSAFE_LAYOUT_VALUE = /[;{}<>\\\u0000-\u001f]|url\s*\(/i;

/** 插件布局只接受外观/排版/栏位偏好；不接收脚本、CSS、快捷键、主题方案或书稿字段。 */
function normalizeLayoutPreferences(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('layout.preferences 必须是对象');
  const entries = Object.entries(raw);
  if (!entries.length) throw new Error('layout.preferences 至少需要一个布局字段');
  const result = {};
  for (const [key, original] of entries) {
    if (!PLUGIN_LAYOUT_FIELDS.includes(key)) throw new Error(`layout.preferences 不支持字段：${key}`);
    if (Object.prototype.hasOwnProperty.call(PLUGIN_LAYOUT_NUMBERS, key)) {
      const [min, max] = PLUGIN_LAYOUT_NUMBERS[key];
      if (typeof original !== 'number' || !Number.isFinite(original) || original < min || original > max || (PLUGIN_LAYOUT_INTEGERS.has(key) && !Number.isInteger(original))) throw new Error(`layout.preferences.${key} 必须是 ${min}–${max} 之间的${PLUGIN_LAYOUT_INTEGERS.has(key) ? '整数' : '数字'}`);
      result[key] = original;
      continue;
    }
    if (key === 'sidebarCollapsed') {
      if (typeof original !== 'boolean') throw new Error('layout.preferences.sidebarCollapsed 必须是布尔值');
      result[key] = original;
      continue;
    }
    if (key === 'panelPosition') {
      if (!['right', 'left', 'bottom'].includes(original)) throw new Error('layout.preferences.panelPosition 只能是 right、left 或 bottom');
      result[key] = original;
      continue;
    }
    if (PLUGIN_LAYOUT_LISTS.has(key)) {
      if (!Array.isArray(original) || original.length > 64) throw new Error(`layout.preferences.${key} 必须是不超过 64 项的字符串数组`);
      const list = [];
      for (const value of original) {
        if (typeof value !== 'string' || !value.trim() || value.length > 80 || /[\u0000-\u001f]/.test(value)) throw new Error(`layout.preferences.${key} 只能包含非空短字符串`);
        if (!list.includes(value.trim())) list.push(value.trim());
      }
      result[key] = list;
      continue;
    }
    // 颜色与字体是文本偏好：拒绝可破坏样式表的值，同时允许字体列表中的逗号和引号。
    if (typeof original !== 'string' || original.length > (key === 'fontFamily' ? 160 : 64)) throw new Error(`layout.preferences.${key} 必须是短字符串`);
    const value = original.trim();
    if (UNSAFE_LAYOUT_VALUE.test(value) || (key === 'fontFamily' && /@import/i.test(value))) throw new Error(`layout.preferences.${key} 含有不安全的字符`);
    result[key] = value;
  }
  return result;
}

function pluginApiUrl(pluginId, path, query) {
  if (typeof path !== 'string' || !path.startsWith('/')) {
    throw new Error('ctx.api 的路径必须以 / 开头');
  }
  let url = `/api/ext/${encodeURIComponent(pluginId)}${path}`;
  if (query === undefined || query === null) return url;
  if (typeof query === 'string') return query ? `${url}?${query}` : url;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null) continue;
    params.set(key, String(value));
  }
  const serialized = params.toString();
  return serialized ? `${url}?${serialized}` : url;
}

function assertDefinitionId(kind, value) {
  if (typeof value !== 'string' || !SIMPLE_ID_PATTERN.test(value)) {
    throw new Error(`${kind}.id 只能使用字母、数字、下划线和连字符，长度 1–64`);
  }
}

export class ClientPluginHost {
  constructor(app, { readCloudPlugins = null, readLocalPlugins = null } = {}) {
    this.app = app;
    if (readCloudPlugins && !readLocalPlugins) throw new Error('云端插件目录需要本机资源清单');
    this.readCloudPlugins = readCloudPlugins;
    this.readLocalPlugins = readLocalPlugins;
    this.plugins = [];
    this.slots = { header: [], status: [], sidebarItems: [], inspectors: [], menus: [], panels: [], commands: [], editors: [], editorActions: [], editorMenus: [], editorCommands: [], editorBlocks: [], settingsPages: [], themes: [], views: [], layouts: [] };
    this.clientErrors = new Map();
    this.contexts = [];
    this.cleanups = [];
    this.styles = [];
    this.slotCleanups = [];
    this.loadCounter = 0;
    this.loaded = false;
    this.modules = new Map();
    this.catalogKey = null;
    this.hostInfo = null;
    this.archivedPlugins = [];
  }

  async load({ force = !this.readCloudPlugins, onUnload } = {}) {
    const loadId = ++this.loadCounter;
    let catalog, archived, host;
    try {
      const result = this.readCloudPlugins ? await this.readCloudPlugins() : await api.get('/api/plugins');
      const { plugins, archived: archives = [], host: info = null } = result;
      if (!Array.isArray(plugins)) throw new Error('未获得有效的插件状态');
      catalog = this.readCloudPlugins ? projectCloudPlugins(plugins, await this.readLocalPlugins()) : plugins;
      archived = archives; host = info;
    } catch (error) {
      if (loadId !== this.loadCounter) return false;
      const cleanup = this._unload();
      onUnload?.();
      await cleanup;
      if (loadId !== this.loadCounter) return false;
      throw error;
    }
    if (loadId !== this.loadCounter) return false;
    const key = JSON.stringify([catalog, archived, host]);
    if (!force && this.loaded && this.catalogKey === key) return false;
    const cleanup = this._unload();
    onUnload?.(catalog);
    await cleanup;
    if (loadId !== this.loadCounter) return false;
    this.plugins = catalog;
    this.archivedPlugins = archived;
    this.hostInfo = host;

    for (const plugin of catalog) {
      if (loadId !== this.loadCounter) return false;
      if (plugin.localClientUnavailable && plugin.active) {
        this.clientErrors.set(plugin.id, '本机未安装与云端匹配的插件界面');
      }
      if (!plugin.active || !plugin.clientUrl || plugin.compatibility?.ok === false) continue;
      const links = [];
      for (const href of plugin.styles || []) {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = href;
        link.dataset.pluginStyle = plugin.id;
        document.head.appendChild(link);
        this.styles.push(link);
        links.push(link);
      }
      try {
        await this._activate(plugin, loadId);
      } catch (error) {
        if (loadId !== this.loadCounter) return false;
        for (const link of links) {
          link.remove();
          this.styles.splice(this.styles.indexOf(link), 1);
        }
        console.error(`[plugin:${plugin.id}] 界面加载失败：`, error);
        this.clientErrors.set(plugin.id, error.message || '界面加载失败');
      }
    }
    if (loadId !== this.loadCounter) return false;
    this.loaded = true;
    this.catalogKey = key;
    return true;
  }

  unload() {
    ++this.loadCounter;
    return this._unload();
  }

  _unload() {
    const pending = [];
    for (const context of this.contexts.splice(0).reverse()) {
      pending.push(context._deactivate());
    }
    for (const cleanup of this.cleanups.splice(0).reverse()) {
      try {
        pending.push(Promise.resolve(cleanup()).catch(error => console.error('[plugin] 清理失败：', error)));
      } catch (error) {
        console.error('[plugin] 清理失败：', error);
      }
    }
    this.unmountSlots();
    for (const link of this.styles.splice(0)) link.remove();
    this.slots = { header: [], status: [], sidebarItems: [], inspectors: [], menus: [], panels: [], commands: [], editors: [], editorActions: [], editorMenus: [], editorCommands: [], editorBlocks: [], settingsPages: [], themes: [], views: [], layouts: [] };
    this.clientErrors = new Map();
    this.modules.clear();
    this.plugins = [];
    this.archivedPlugins = [];
    this.hostInfo = null;
    this.catalogKey = null;
    this.loaded = false;
    // Concurrent refreshes must also await the previous generation's registered cleanup.
    this.cleanupBarrier = Promise.all([this.cleanupBarrier, ...pending]).then(() => {});
    return this.cleanupBarrier;
  }

  async _activate(plugin, loadId) {
    const url = new URL(plugin.clientUrl, window.location.origin);
    url.searchParams.set('v', plugin.version);
    url.searchParams.set('load', String(loadId));
    url.searchParams.set('t', String(Date.now()));
    const mod = await this._importClient(url.href);
    if (loadId !== this.loadCounter) return;
    const activate = typeof mod.activate === 'function'
      ? mod.activate
      : mod.default && typeof mod.default.activate === 'function'
        ? mod.default.activate
        : null;
    if (!activate) throw new Error('client 入口没有导出 activate(ctx)');
    const context = this._createContext(plugin);
    this.contexts.push(context);
    let result;
    try { result = await activate(context); }
    catch (error) { await context._deactivate(); throw error; }
    const addCleanup = typeof result === 'function'
      ? result
      : result && typeof result.dispose === 'function'
        ? () => result.dispose()
        : null;

    if (loadId !== this.loadCounter || !context._isActive()) {
      if (addCleanup) {
        try {
          await addCleanup();
        } catch (error) {
          console.error('[plugin] 清理失败：', error);
        }
      }
      return;
    }
    if (addCleanup) context._disposers.push(addCleanup);
    this.modules.set(plugin.id, mod);
  }

  _importClient(url) { return import(url); }

  getClientModule(pluginId) { return this.modules.get(pluginId); }

  _createContext(plugin) {
    const host = this;
    const disposers = [];
    let active = true;
    const abort = new AbortController();
    const optionsFor = (options = {}) => ({ ...options, signal: options.signal
      ? (AbortSignal.any?.([abort.signal, options.signal]) || options.signal) : abort.signal });

    const context = {
      plugin: Object.freeze({ id: plugin.id, name: plugin.name, version: plugin.version }),
      _disposers: disposers,
      _isActive: () => active,
      _deactivate() {
        if (!active) return;
        active = false;
        abort.abort();
        return Promise.all(disposers.splice(0).reverse().map(dispose => {
          try { return Promise.resolve(dispose()).catch(error => console.error('[plugin] 停用清理失败：', error)); }
          catch (error) { console.error('[plugin] 停用清理失败：', error); }
        }));
      },
      ui: {
        addHeaderAction(definition) {
          assertDefinitionId('headerAction', definition && definition.id);
          if (typeof definition.label !== 'string' || !definition.label.trim()) {
            throw new Error('headerAction.label 不能为空');
          }
          if (typeof definition.onClick !== 'function') {
            throw new Error('headerAction.onClick 必须是函数');
          }
          const item = { ...definition, pluginId: plugin.id };
          host.slots.header.push(item);
          return () => {
            const index = host.slots.header.indexOf(item);
            if (index !== -1) host.slots.header.splice(index, 1);
          };
        },
        addStatusItem(definition) {
          assertDefinitionId('statusItem', definition && definition.id);
          if (typeof definition.render !== 'function') {
            throw new Error('statusItem.render 必须是函数');
          }
          const item = { ...definition, pluginId: plugin.id };
          host.slots.status.push(item);
          return () => {
            const index = host.slots.status.indexOf(item);
            if (index !== -1) host.slots.status.splice(index, 1);
          };
        },
        addDashboardCard(definition) {
          assertDefinitionId('dashboardCard', definition?.id);
          if (typeof definition.title !== 'string' || !definition.title.trim() || typeof definition.mount !== 'function') throw Error('首页卡片需要 title 和 mount');
          const key = `${plugin.id}:${definition.id}`;
          if (host.slots.panels.some(item => item.dashboard && item.key === key)) throw Error('首页卡片 ID 重复');
          const item = { key, pluginId: plugin.id, dashboard: true, title: definition.title.trim().slice(0, 80), mount: definition.mount };
          host.slots.panels.push(item);
          return () => { const i = host.slots.panels.indexOf(item); if (i !== -1) host.slots.panels.splice(i, 1); };
        },
        addPanel(definition) {
          assertDefinitionId('panel', definition && definition.id);
          if (typeof definition.title !== 'string' || !definition.title.trim()) {
            throw new Error('panel.title 不能为空');
          }
          if (typeof definition.mount !== 'function') {
            throw new Error('panel.mount 必须是函数');
          }
          const item = {
            description: '',
            icon: 'spark',
            ...definition,
            pluginId: plugin.id,
            key: `${plugin.id}:${definition.id}`
          };
          host.slots.panels.push(item);
          return () => {
            const index = host.slots.panels.indexOf(item);
            if (index !== -1) host.slots.panels.splice(index, 1);
          };
        },
        addCommand(definition) {
          assertDefinitionId('command', definition && definition.id);
          if (typeof definition.title !== 'string' || !definition.title.trim()) {
            throw new Error('command.title 不能为空');
          }
          if (typeof definition.run !== 'function') {
            throw new Error('command.run 必须是函数');
          }
          const item = {
            hint: '',
            keywords: [],
            ...definition,
            pluginId: plugin.id,
            key: `${plugin.id}:${definition.id}`
          };
          host.slots.commands.push(item);
          return () => {
            const index = host.slots.commands.indexOf(item);
            if (index !== -1) host.slots.commands.splice(index, 1);
            };
        },
        /**
         * 在左侧栏的「插件工具」区加入一个入口。
         * definition: { id, label, title?, icon?, order?, onClick({ event, app, plugin }) }
         */
        addSidebarItem(definition) {
          assertDefinitionId('sidebarItem', definition && definition.id);
          if (typeof definition.label !== 'string' || !definition.label.trim()) throw new Error('sidebarItem.label 不能为空');
          if (definition.label.length > 30) throw new Error('sidebarItem.label 最多 30 个字符');
          if (definition.icon !== undefined && (typeof definition.icon !== 'string' || definition.icon.length > 12)) throw new Error('sidebarItem.icon 最多 12 个字符');
          if (typeof definition.onClick !== 'function') throw new Error('sidebarItem.onClick 必须是函数');
          if (definition.order !== undefined && !Number.isFinite(Number(definition.order))) throw new Error('sidebarItem.order 必须是数字');
          const item = { title: '', icon: '', order: 100, ...definition, label: definition.label.trim(), pluginId: plugin.id, key: `${plugin.id}:${definition.id}` };
          host.slots.sidebarItems.push(item);
          return () => {
            const index = host.slots.sidebarItems.indexOf(item);
            if (index !== -1) host.slots.sidebarItems.splice(index, 1);
          };
        },
        /**
         * 注册右侧上下文面板。面板在桌面端与正文并排，在窄屏以覆盖层显示。
         * definition: { id, title, description?, icon?, order?, mount(root, { app, plugin, close }) }
         * mount 可以返回清理函数；关闭面板、停用插件或切换贡献时都会调用清理。
         */
        addInspectorPanel(definition) {
          assertDefinitionId('inspectorPanel', definition && definition.id);
          if (typeof definition.title !== 'string' || !definition.title.trim()) throw new Error('inspectorPanel.title 不能为空');
          if (definition.title.length > 40) throw new Error('inspectorPanel.title 最多 40 个字符');
          if (definition.description !== undefined && (typeof definition.description !== 'string' || definition.description.length > 160)) throw new Error('inspectorPanel.description 最多 160 个字符');
          if (definition.icon !== undefined && (typeof definition.icon !== 'string' || definition.icon.length > 12)) throw new Error('inspectorPanel.icon 最多 12 个字符');
          if (typeof definition.mount !== 'function') throw new Error('inspectorPanel.mount 必须是函数');
          if (definition.order !== undefined && !Number.isFinite(Number(definition.order))) throw new Error('inspectorPanel.order 必须是数字');
          const item = { description: '', icon: '', order: 100, ...definition, title: definition.title.trim(), pluginId: plugin.id, key: `${plugin.id}:${definition.id}` };
          host.slots.inspectors.push(item);
          return () => {
            const index = host.slots.inspectors.indexOf(item);
            if (index !== -1) host.slots.inspectors.splice(index, 1);
          };
        },
        /**
         * 向顶栏「更多」菜单加入一个插件动作。
         * definition: { id, label, group?, description?, icon?, order?, onClick({ event, app, plugin }) }
         */
        addMenuItem(definition) {
          assertDefinitionId('menuItem', definition && definition.id);
          if (typeof definition.label !== 'string' || !definition.label.trim()) throw new Error('menuItem.label 不能为空');
          if (definition.label.length > 30) throw new Error('menuItem.label 最多 30 个字符');
          if (definition.description !== undefined && (typeof definition.description !== 'string' || definition.description.length > 100)) throw new Error('menuItem.description 最多 100 个字符');
          if (definition.group !== undefined && (typeof definition.group !== 'string' || definition.group.length > 20)) throw new Error('menuItem.group 最多 20 个字符');
          if (definition.icon !== undefined && (typeof definition.icon !== 'string' || definition.icon.length > 12)) throw new Error('menuItem.icon 最多 12 个字符');
          if (typeof definition.onClick !== 'function') throw new Error('menuItem.onClick 必须是函数');
          if (definition.order !== undefined && !Number.isFinite(Number(definition.order))) throw new Error('menuItem.order 必须是数字');
          const item = { group: '插件', description: '', icon: '', order: 100, ...definition, label: definition.label.trim(), pluginId: plugin.id, key: `${plugin.id}:${definition.id}` };
          host.slots.menus.push(item);
          return () => {
            const index = host.slots.menus.indexOf(item);
            if (index !== -1) host.slots.menus.splice(index, 1);
          };
        },
        /**
         * 注册可替换的章节编辑器。docType 为 plain / markdown / rich；create(options) 返回编辑器运行时。
         * options: { chapter, mount, user, readOnly, onStatus, onSync, onPeers, onError, contributions }。
         * 返回的运行时须提供 type、flush()、insertText()、focus()、setEditable()、destroy()，可选 toolbarSpec 等。
         * 同一 docType 有多个提供者时，按插件清单顺序使用第一个；停用提供者后该格式的章节进入只读保护。
         */
        addEditor(definition) {
          assertDefinitionId('editor', definition && definition.id);
          if (!definition || !['plain', 'markdown', 'rich'].includes(definition.docType)) {
            throw new Error('editor.docType 只能是 plain、markdown 或 rich');
          }
          if (typeof definition.label !== 'string' || !definition.label.trim()) {
            throw new Error('editor.label 不能为空');
          }
          if (definition.label.length > 30) throw new Error('editor.label 最多 30 个字符');
          if (definition.description !== undefined && (typeof definition.description !== 'string' || definition.description.length > 120)) {
            throw new Error('editor.description 最多 120 个字符');
          }
          if (typeof definition.create !== 'function') throw new Error('editor.create 必须是函数');
          const item = { description: '', ...definition, pluginId: plugin.id, key: `${plugin.id}:${definition.id}` };
          host.slots.editors.push(item);
          return () => {
            const index = host.slots.editors.indexOf(item);
            if (index !== -1) host.slots.editors.splice(index, 1);
          };
        },
        /**
         * 在编辑器的格式工具栏末尾加入一个按钮。
         * definition: { id, label, title?, docTypes?: ['markdown'|'rich'], allowReadOnly?: boolean, run({ event, app, plugin }) }
         * 会写入正文的动作在只读章节默认禁用；只打开面板/查看信息的动作可设 allowReadOnly: true。
         * run 内应通过 app.insertText / app.saveCurrent 等门面操作，不直接访问编辑器实例。
         */
        addEditorAction(definition) {
          assertDefinitionId('editorAction', definition && definition.id);
          if (typeof definition.label !== 'string' || !definition.label.trim()) {
            throw new Error('editorAction.label 不能为空');
          }
          if (definition.label.length > 24) throw new Error('editorAction.label 最多 24 个字符');
          if (definition.location !== undefined && !['toolbar', 'chapter-menu'].includes(definition.location)) throw new Error('editorAction.location 必须是 toolbar 或 chapter-menu');
          if (definition.docTypes !== undefined) {
            if (!Array.isArray(definition.docTypes) || definition.docTypes.some((type) => !['plain', 'markdown', 'rich'].includes(type))) {
              throw new Error('editorAction.docTypes 只能包含 plain、markdown 或 rich');
            }
          }
          if (typeof definition.run !== 'function') throw new Error('editorAction.run 必须是函数');
          const item = {
            title: '',
            docTypes: ['plain', 'markdown', 'rich'],
            allowReadOnly: false,
            ...definition,
            pluginId: plugin.id,
            key: `${plugin.id}:${definition.id}`
          };
          host.slots.editorActions.push(item);
          return () => {
            const index = host.slots.editorActions.indexOf(item);
            if (index !== -1) host.slots.editorActions.splice(index, 1);
          };
        },
        /**
         * 选中文字时在浮动格式条里追加一个动作（适合“润色所选文字”“查询同义词”等小工具）。
         * definition: { id, label, title?, docTypes?: ['markdown'|'rich'], allowReadOnly?: boolean,
         *   run({ text, app, plugin, docType, editor }) }
         * editor 是受限的编辑门面：insertText / replaceSelection / runCommand / insertBlock。
         * run 可以是同步或 async 函数；抛出错误会由应用提示，不影响正文。
         */
        addEditorMenu(definition) {
          assertDefinitionId('editorMenu', definition && definition.id);
          if (typeof definition.label !== 'string' || !definition.label.trim()) throw new Error('editorMenu.label 不能为空');
          if (definition.label.length > 20) throw new Error('editorMenu.label 最多 20 个字符');
          if (definition.title !== undefined && (typeof definition.title !== 'string' || definition.title.length > 100)) throw new Error('editorMenu.title 最多 100 个字符');
          if (definition.docTypes !== undefined) {
            if (!Array.isArray(definition.docTypes) || definition.docTypes.length === 0 || definition.docTypes.some((type) => !['plain', 'markdown', 'rich'].includes(type))) {
              throw new Error('editorMenu.docTypes 只能包含 plain、markdown 或 rich');
            }
          }
          if (definition.allowReadOnly !== undefined && typeof definition.allowReadOnly !== 'boolean') throw new Error('editorMenu.allowReadOnly 必须是布尔值');
          if (typeof definition.run !== 'function') throw new Error('editorMenu.run 必须是函数');
          const item = { title: '', docTypes: ['plain', 'markdown', 'rich'], allowReadOnly: false, ...definition, pluginId: plugin.id, key: `${plugin.id}:${definition.id}` };
          host.slots.editorMenus.push(item);
          return () => {
            const index = host.slots.editorMenus.indexOf(item);
            if (index !== -1) host.slots.editorMenus.splice(index, 1);
          };
        },
        /**
         * 在 Markdown / 富文本编辑器的斜杠菜单中追加命令。
         * definition: { id, label, description?, glyph?, keywords?: string[], docTypes?, run({ app, plugin, docType, editor }) }
         * 用户确认命令后，编辑器会先移除已经输入的 /查询 文本，再调用 run。
         */
        addEditorCommand(definition) {
          assertDefinitionId('editorCommand', definition && definition.id);
          if (typeof definition.label !== 'string' || !definition.label.trim()) throw new Error('editorCommand.label 不能为空');
          if (definition.label.length > 30) throw new Error('editorCommand.label 最多 30 个字符');
          if (definition.description !== undefined && (typeof definition.description !== 'string' || definition.description.length > 80)) throw new Error('editorCommand.description 最多 80 个字符');
          if (definition.glyph !== undefined && (typeof definition.glyph !== 'string' || definition.glyph.length > 6)) throw new Error('editorCommand.glyph 最多 6 个字符');
          if (definition.keywords !== undefined && (!Array.isArray(definition.keywords) || definition.keywords.some((word) => typeof word !== 'string'))) throw new Error('editorCommand.keywords 必须是字符串数组');
          if (definition.docTypes !== undefined) {
            if (!Array.isArray(definition.docTypes) || definition.docTypes.length === 0 || definition.docTypes.some((type) => !['plain', 'markdown', 'rich'].includes(type))) throw new Error('editorCommand.docTypes 只能包含 plain、markdown 或 rich');
          }
          if (typeof definition.run !== 'function') throw new Error('editorCommand.run 必须是函数');
          const item = { description: '', glyph: '✦', keywords: [], docTypes: ['plain', 'markdown', 'rich'], ...definition, pluginId: plugin.id, key: `${plugin.id}:${definition.id}` };
          host.slots.editorCommands.push(item);
          return () => {
            const index = host.slots.editorCommands.indexOf(item);
            if (index !== -1) host.slots.editorCommands.splice(index, 1);
          };
        },
        /**
         * 注册富文本自定义内容块（在斜杠菜单里出现，随 Yjs 持久化；没有该块定义时只读保留原属性）。
         * definition: { id, label, description?, glyph?, template?: { title?, body? },
         *   render?(root, { attrs, update, remove, app, plugin, editor }) }
         * 不提供 render 时渲染为应用内置的带标题/正文的卡片。插件停用后，已插入的块会保留并显示占位说明。
         */
        addEditorBlock(definition) {
          assertDefinitionId('editorBlock', definition && definition.id);
          if (typeof definition.label !== 'string' || !definition.label.trim()) throw new Error('editorBlock.label 不能为空');
          if (definition.label.length > 30) throw new Error('editorBlock.label 最多 30 个字符');
          if (definition.description !== undefined && (typeof definition.description !== 'string' || definition.description.length > 80)) throw new Error('editorBlock.description 最多 80 个字符');
          if (definition.glyph !== undefined && (typeof definition.glyph !== 'string' || definition.glyph.length > 6)) throw new Error('editorBlock.glyph 最多 6 个字符');
          if (definition.template !== undefined) {
            if (!definition.template || typeof definition.template !== 'object') throw new Error('editorBlock.template 必须是对象');
            if (definition.template.title !== undefined && (typeof definition.template.title !== 'string' || definition.template.title.length > 120)) throw new Error('editorBlock.template.title 必须是不超过 120 字的字符串');
            if (definition.template.body !== undefined && (typeof definition.template.body !== 'string' || definition.template.body.length > 2000)) throw new Error('editorBlock.template.body 必须是不超过 2000 字的字符串');
          }
          if (definition.render !== undefined && typeof definition.render !== 'function') throw new Error('editorBlock.render 必须是函数');
          const template = { title: definition.label.trim(), body: '', ...(definition.template || {}) };
          const item = { description: '', glyph: '▣', ...definition, template, pluginId: plugin.id, key: `${plugin.id}:${definition.id}` };
          host.slots.editorBlocks.push(item);
          return () => {
            const index = host.slots.editorBlocks.indexOf(item);
            if (index !== -1) host.slots.editorBlocks.splice(index, 1);
          };
        },
        /**
         * 注册插件自己的设置界面（比声明式 schema 更灵活）。
         * definition: { id, title?, render(root, { plugin, app, pluginHost }) }
         * 插件也可直接导出 renderSettings(root, options)，两者都受支持。
         */
        addSettingsPage(definition) {
          assertDefinitionId('settingsPage', definition && definition.id);
          if (typeof definition.render !== 'function') throw new Error('settingsPage.render 必须是函数');
          const item = {
            title: '',
            ...definition,
            pluginId: plugin.id,
            key: `${plugin.id}:${definition.id}`
          };
          host.slots.settingsPages.push(item);
          return () => {
            const index = host.slots.settingsPages.indexOf(item);
            if (index !== -1) host.slots.settingsPages.splice(index, 1);
          };
        },
        /** 提供一套完整主题：{ id, name, description?, mode?: 'light'|'dark', tokens: { accent, paper, ... } }。 */
        addTheme(definition) {
          assertDefinitionId('theme', definition && definition.id);
          if (typeof definition.name !== 'string' || !definition.name.trim() || definition.name.length > 40) throw new Error('theme.name 必须是 1–40 个字符');
          if (definition.description !== undefined && (typeof definition.description !== 'string' || definition.description.length > 200)) throw new Error('theme.description 最多 200 个字符');
          if (definition.mode !== undefined && !['light', 'dark'].includes(definition.mode)) throw new Error('theme.mode 只能是 light 或 dark');
          if (!definition.tokens || typeof definition.tokens !== 'object' || Array.isArray(definition.tokens)) throw new Error('theme.tokens 必须是对象');
          const tokens = {};
          for (const [key, value] of Object.entries(definition.tokens)) {
            if (!/^[a-zA-Z][a-zA-Z0-9]{0,30}$/.test(key)) throw new Error(`theme.tokens 的键不合法：${key}`);
            if (typeof value !== 'string' || !value.trim() || value.length > 120) throw new Error(`theme.tokens.${key} 必须是 1–120 字符的颜色值`);
            if (/[;{}<>\\]/.test(value) || /url\s*\(/i.test(value)) throw new Error(`theme.tokens.${key} 含有不安全的字符`);
            tokens[key] = value.trim();
          }
          if (!Object.keys(tokens).length) throw new Error('theme.tokens 至少需要一个颜色值');
          const item = { description: '', mode: 'light', ...definition, name: definition.name.trim(), tokens, pluginId: plugin.id, key: `${plugin.id}:${definition.id}` };
          host.slots.themes.push(item);
          return () => {
            const index = host.slots.themes.indexOf(item);
            if (index !== -1) host.slots.themes.splice(index, 1);
          };
        },
        /**
         * 注册一套可选的扩展布局，用户可在「界面与快捷键 → 布局与主题」或命令面板中套用。
         * definition: { id, name, description?, icon?, order?, preferences: { accent?, bg?, surface?, paper?, text?,
         *   fontFamily?, fontSize?, lineHeight?, radius?, editorWidth?, sidebarWidth?, sidebarCollapsed?, panelPosition?,
         *   topbarOrder?, topbarHidden?, toolbarOrder?, toolbarHidden?, statusOrder?, statusHidden? } }
         * 只调整外观、排版与栏位；不接收自定义 CSS、快捷键、主题方案或书稿内容。停用/卸载插件时恢复套用前的用户布局。
         */
        addLayout(definition) {
          assertDefinitionId('layout', definition && definition.id);
          if (typeof definition.name !== 'string' || !definition.name.trim() || definition.name.length > 40) throw new Error('layout.name 必须是 1–40 个字符');
          if (definition.description !== undefined && (typeof definition.description !== 'string' || definition.description.length > 200)) throw new Error('layout.description 最多 200 个字符');
          if (definition.icon !== undefined && (typeof definition.icon !== 'string' || definition.icon.length > 12)) throw new Error('layout.icon 最多 12 个字符');
          if (definition.order !== undefined && !Number.isFinite(Number(definition.order))) throw new Error('layout.order 必须是数字');
          const item = {
            order: 100, ...definition, name: definition.name.trim(),
            description: (definition.description || '').trim(), icon: (definition.icon || '').trim(), preferences: normalizeLayoutPreferences(definition.preferences),
            pluginId: plugin.id, key: `${plugin.id}:${definition.id}`
          };
          host.slots.layouts.push(item);
          return () => {
            const index = host.slots.layouts.indexOf(item);
            if (index !== -1) host.slots.layouts.splice(index, 1);
          };
        },
        /**
         * 注册独立工作视图：{ id, title, description?, icon?, html? | src? }。
         * 视图在无同源权限的沙箱 iframe 中运行，不能直接读取应用页面或登录凭证。
         */
        addView(definition) {
          assertDefinitionId('view', definition && definition.id);
          if (typeof definition.title !== 'string' || !definition.title.trim() || definition.title.length > 60) throw new Error('view.title 必须是 1–60 个字符');
          if (definition.description !== undefined && (typeof definition.description !== 'string' || definition.description.length > 240)) throw new Error('view.description 最多 240 个字符');
          if (definition.icon !== undefined && (typeof definition.icon !== 'string' || definition.icon.length > 12)) throw new Error('view.icon 最多 12 个字符');
          const hasHtml = definition.html !== undefined;
          const hasSrc = definition.src !== undefined;
          if (hasHtml === hasSrc) throw new Error('view 必须且只能提供 html 或 src 其中一个');
          let viewUrl = null;
          if (hasHtml) {
            if (typeof definition.html !== 'string' || !definition.html.trim() || definition.html.length > 300000) throw new Error('view.html 必须是 1–300000 字符的 HTML 字符串');
          } else {
            if (typeof definition.src !== 'string' || !definition.src) throw new Error('view.src 必须是本站插件资源路径');
            const parsed = new URL(definition.src, window.location.origin);
            const prefix = `/plugin-assets/${encodeURIComponent(plugin.id)}/`;
            if (parsed.origin !== window.location.origin || !parsed.pathname.startsWith(prefix) || definition.src.includes('\\')) throw new Error(`view.src 只能指向本插件自己的 /plugin-assets/${plugin.id}/ 资源`);
            viewUrl = parsed.href;
          }
          const item = {
            description: '', icon: '', ...definition, title: definition.title.trim(),
            html: hasHtml ? definition.html : undefined, src: hasSrc ? viewUrl : undefined,
            pluginId: plugin.id, key: `${plugin.id}:${definition.id}`
          };
          host.slots.views.push(item);
          return () => {
            const index = host.slots.views.indexOf(item);
            if (index !== -1) host.slots.views.splice(index, 1);
          };
        },
        openPanel(panelId) {
          host.app.openExtensions('tools', `${plugin.id}:${panelId}`);
        },
        closePanel() {
          host.app.closeExtensions();
        }
      },
      on(event, handler) {
        if (typeof handler !== 'function') throw new Error('事件处理函数必须是函数');
        if (!active) return () => {};
        const dispose = host.app.events.on(event, (payload) => {
          if (active) return handler(payload, context);
        });
        const wrapped = () => {
          dispose();
          const index = disposers.indexOf(wrapped);
          if (index !== -1) disposers.splice(index, 1);
        };
        disposers.push(wrapped);
        return wrapped;
      },
      onState(handler) {
        if (typeof handler !== 'function') throw new Error('onState 的处理函数必须是函数');
        return context.on('state:changed', (state) => handler(state, context));
      },
      api: {
        get: (path, options = {}) => api.get(pluginApiUrl(plugin.id, path, options.query), optionsFor(options)),
        post: (path, body = {}, options = {}) => api.post(pluginApiUrl(plugin.id, path, options.query), body, optionsFor(options)),
        put: (path, body = {}, options = {}) => api.put(pluginApiUrl(plugin.id, path, options.query), body, optionsFor(options)),
        patch: (path, body = {}, options = {}) => api.patch(pluginApiUrl(plugin.id, path, options.query), body, optionsFor(options)),
        delete: (path, options = {}) => api.delete(pluginApiUrl(plugin.id, path, options.query), optionsFor(options))
      },
      library: {
        async getLibrary() {
          return api.get('/api/library', optionsFor());
        },
        async getChapter(chapterId) {
          return api.get(`/api/chapters/${encodeURIComponent(chapterId)}`, optionsFor());
        }
      },
      app: {
        getState: () => host.app.getState(),
        getActiveChapter: () => host.app.getActiveChapter(),
        saveCurrent: () => host.app.saveCurrent(),
        insertText: (text, options) => host.app.insertText(text, options),
        notify: (message, options) => host.app.notify(message, options),
        openExtensions: (tab, panelKey) => host.app.openExtensions(tab, panelKey),
        closeExtensions: () => host.app.closeExtensions(),
        showCommandPalette: () => host.app.showCommandPalette(),
        getPreferences: () => host.app.getPreferences?.(),
        openSettings: () => host.app.openPluginSettings?.(plugin.id)
      },
      log: (...args) => console.info(`[plugin:${plugin.id}]`, ...args)
    };
    // A suspended activate() or cached UI callback cannot contribute after deactivation.
    for (const [name, register] of Object.entries(context.ui)) {
      context.ui[name] = (...args) => {
        if (!active) return name.startsWith('add') ? () => {} : undefined;
        if (!name.startsWith('add')) return register(...args);
        const [definition] = args;
        const guarded = { ...definition };
        for (const key of ['run', 'onClick', 'render', 'mount', 'create', 'isVisible', 'visible', 'enabled', 'when', 'availableInTools']) {
          if (typeof guarded[key] === 'function') {
            const callback = guarded[key];
            guarded[key] = function (...params) { if (active) return callback.apply(this, params); };
          }
        }
        const unregister = register(guarded);
        const dispose = () => {
          const index = disposers.indexOf(dispose);
          if (index !== -1) disposers.splice(index, 1);
          unregister();
        };
        disposers.push(dispose);
        return dispose;
      };
    }
    for (const [name, method] of Object.entries(context.app)) {
      context.app[name] = (...args) => { if (active) return method(...args); };
    }
    return context;
  }

  mountSlots(headerElement, statusElement) {
    this.unmountSlots();
    if (headerElement) headerElement.replaceChildren();
    if (statusElement) statusElement.replaceChildren();

    if (headerElement) {
      for (const action of this.slots.header) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'top-btn plugin-header-btn';
        button.title = action.title || action.label;
        button.dataset.pluginAction = `${action.pluginId}:${action.id}`;
        if (action.icon) {
          const icon = document.createElement('span');
          icon.className = 'plugin-header-icon';
          icon.setAttribute('aria-hidden', 'true');
          icon.textContent = action.icon;
          button.appendChild(icon);
        }
        const label = document.createElement('span');
        label.className = 'top-btn-label';
        label.textContent = action.label;
        button.appendChild(label);
        button.addEventListener('click', (event) => {
          Promise.resolve()
            .then(() => action.onClick({ event, app: this.app, plugin: action.pluginId }))
            .catch((error) => {
              console.error(`[plugin:${action.pluginId}] 操作失败：`, error);
              this.app.notify(error.message || '插件操作失败。', { type: 'error' });
            });
        });
        headerElement.appendChild(button);
      }
    }

    if (statusElement) {
      for (const item of this.slots.status) {
        const wrapper = document.createElement('div');
        wrapper.className = 'plugin-status-item';
        wrapper.dataset.pluginStatus = `${item.pluginId}:${item.id}`;
        statusElement.appendChild(wrapper);
        try {
          const cleanup = item.render(wrapper, { app: this.app, plugin: item.pluginId });
          if (typeof cleanup === 'function') this.slotCleanups.push(cleanup);
        } catch (error) {
          console.error(`[plugin:${item.pluginId}] 状态栏组件渲染失败：`, error);
          wrapper.textContent = '插件组件加载失败';
        }
      }
    }
  }

  unmountSlots() {
    for (const cleanup of this.slotCleanups.splice(0).reverse()) {
      try {
        cleanup();
      } catch (error) {
        console.error('[plugin] 状态栏组件清理失败：', error);
      }
    }
  }

  getPanels() {
    return this.slots.panels.filter(item => !item.dashboard);
  }

  getDashboardCards() { return this.slots.panels.filter(item => item.dashboard); }

  getSidebarItems() {
    return [...this.slots.sidebarItems].sort((a, b) => Number(a.order) - Number(b.order));
  }

  getInspectorPanels() {
    return [...this.slots.inspectors].sort((a, b) => Number(a.order) - Number(b.order));
  }

  getMenuItems() {
    return [...this.slots.menus].sort((a, b) => Number(a.order) - Number(b.order));
  }

  getCommands() {
    return this.slots.commands.map((command) => ({
      ...command,
      pluginName: this.plugins.find((plugin) => plugin.id === command.pluginId)?.name || command.pluginId
    }));
  }

  /** 某个插件注册的第一个自定义设置页；没有时返回 null，由应用回退到 schema/模块导出。 */
  getSettingsPage(pluginId) {
    return this.slots.settingsPages.find((page) => page.pluginId === pluginId) || null;
  }

  getThemes() {
    return [...this.slots.themes];
  }

  /** 所有已启用插件注册的布局方案，按 order 升序；返回副本以免外部改写宿主数据。 */
  getLayouts() {
    return [...this.slots.layouts]
      .sort((a, b) => Number(a.order) - Number(b.order))
      .map((item) => ({
        ...item,
        preferences: Object.fromEntries(Object.entries(item.preferences).map(([key, value]) => [key, Array.isArray(value) ? [...value] : value])),
        pluginName: this.plugins.find((plugin) => plugin.id === item.pluginId)?.name || item.pluginId
      }));
  }

  getViews() {
    return [...this.slots.views];
  }

  getEditorSelectionActions() {
    return [...this.slots.editorMenus];
  }

  getEditorSlashCommands() {
    return [...this.slots.editorCommands];
  }

  getEditorBlocks() {
    return [...this.slots.editorBlocks];
  }

  /** 当前已加载的编辑器提供者；应用按 docType 选择第一个。 */
  getEditors() {
    return [...this.slots.editors];
  }

  getClientError(pluginId) {
    return this.clientErrors.get(pluginId) || null;
  }
}
