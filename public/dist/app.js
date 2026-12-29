// public/js/api.js
var ApiError = class extends Error {
  constructor(message, { status = 0, code = "UNKNOWN", details = null } = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
};
async function request(path, { method = "GET", body, headers = {}, signal } = {}) {
  let response;
  try {
    response = await fetch(path, {
      method,
      headers: {
        Accept: "application/json",
        ...body !== void 0 ? { "Content-Type": "application/json" } : {},
        ...headers
      },
      body: body !== void 0 ? JSON.stringify(body) : void 0,
      signal
    });
  } catch (error) {
    if (error && error.name === "AbortError") throw error;
    throw new ApiError("\u65E0\u6CD5\u8FDE\u63A5\u5230\u672C\u5730\u670D\u52A1\uFF0C\u8BF7\u786E\u8BA4\u7FCE\u4ECD\u5728\u8FD0\u884C\u3002", { code: "NETWORK_ERROR" });
  }
  let payload = null;
  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
  }
  if (!response.ok) {
    const info = payload && payload.error ? payload.error : {};
    throw new ApiError(info.message || `\u8BF7\u6C42\u5931\u8D25\uFF08${response.status}\uFF09`, {
      status: response.status,
      code: info.code || "HTTP_ERROR",
      details: info.details || null
    });
  }
  return payload;
}
var api = {
  get: (path, options = {}) => request(path, { ...options, method: "GET" }),
  post: (path, body = {}, options = {}) => request(path, { ...options, method: "POST", body }),
  put: (path, body = {}, options = {}) => request(path, { ...options, method: "PUT", body }),
  patch: (path, body = {}, options = {}) => request(path, { ...options, method: "PATCH", body }),
  delete: (path, options = {}) => request(path, { ...options, method: "DELETE" }),
  request
};

// public/src/cloud-plugin-assets.mjs
function projectCloudPlugins(remote, local) {
  const installed = new Map(local.map((plugin) => [plugin.id, plugin]));
  const counts = /* @__PURE__ */ new Map();
  for (const plugin of remote) counts.set(plugin?.id, (counts.get(plugin?.id) || 0) + 1);
  return remote.filter((plugin) => typeof plugin?.id === "string" && /^[a-z0-9][a-z0-9-]{0,48}$/.test(plugin.id) && counts.get(plugin.id) === 1).map((plugin) => {
    const trusted = installed.get(plugin.id);
    const enabled = plugin.enabled === true;
    const active = enabled && plugin.active === true && plugin.compatibility?.ok !== false;
    const compatible = trusted && typeof trusted.version === "string" && trusted.version !== "" && trusted.version === plugin.version && trusted.compatibility?.ok !== false;
    const expectedPrefix = `/plugin-assets/${encodeURIComponent(plugin.id)}/`;
    const localPath = (path) => typeof path === "string" && path.startsWith(expectedPrefix) && !/[?#\\\x00-\x20\x7f]/.test(path) && path.slice(expectedPrefix.length).split("/").every((segment) => {
      try {
        const decoded = decodeURIComponent(segment);
        return decoded && decoded !== "." && decoded !== ".." && !/[/\\%\x00-\x1f\x7f]/.test(decoded);
      } catch {
        return false;
      }
    });
    const hasClient = Boolean(plugin.clientUrl);
    const clientUrl = active && hasClient && compatible && localPath(trusted.clientUrl) ? trusted.clientUrl : null;
    return {
      ...plugin,
      enabled,
      active,
      clientUrl,
      styles: clientUrl && Array.isArray(trusted.styles) ? trusted.styles.filter(localPath) : [],
      localClientUnavailable: Boolean(active && hasClient && !clientUrl)
    };
  });
}

// public/js/plugin-host.js
var SIMPLE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
var PLUGIN_LAYOUT_FIELDS = Object.freeze([
  "accent",
  "bg",
  "surface",
  "paper",
  "text",
  "fontFamily",
  "fontSize",
  "lineHeight",
  "radius",
  "editorWidth",
  "sidebarWidth",
  "sidebarCollapsed",
  "panelPosition",
  "topbarOrder",
  "topbarHidden",
  "toolbarOrder",
  "toolbarHidden",
  "statusOrder",
  "statusHidden"
]);
var PLUGIN_LAYOUT_NUMBERS = {
  fontSize: [13, 32],
  lineHeight: [1.3, 2.8],
  radius: [0, 28],
  editorWidth: [560, 1200],
  sidebarWidth: [230, 400]
};
var PLUGIN_LAYOUT_INTEGERS = /* @__PURE__ */ new Set(["fontSize", "radius", "editorWidth", "sidebarWidth"]);
var PLUGIN_LAYOUT_LISTS = /* @__PURE__ */ new Set(["topbarOrder", "topbarHidden", "toolbarOrder", "toolbarHidden", "statusOrder", "statusHidden"]);
var UNSAFE_LAYOUT_VALUE = /[;{}<>\\\u0000-\u001f]|url\s*\(/i;
function normalizeLayoutPreferences(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("layout.preferences \u5FC5\u987B\u662F\u5BF9\u8C61");
  const entries = Object.entries(raw);
  if (!entries.length) throw new Error("layout.preferences \u81F3\u5C11\u9700\u8981\u4E00\u4E2A\u5E03\u5C40\u5B57\u6BB5");
  const result = {};
  for (const [key, original] of entries) {
    if (!PLUGIN_LAYOUT_FIELDS.includes(key)) throw new Error(`layout.preferences \u4E0D\u652F\u6301\u5B57\u6BB5\uFF1A${key}`);
    if (Object.prototype.hasOwnProperty.call(PLUGIN_LAYOUT_NUMBERS, key)) {
      const [min, max] = PLUGIN_LAYOUT_NUMBERS[key];
      if (typeof original !== "number" || !Number.isFinite(original) || original < min || original > max || PLUGIN_LAYOUT_INTEGERS.has(key) && !Number.isInteger(original)) throw new Error(`layout.preferences.${key} \u5FC5\u987B\u662F ${min}\u2013${max} \u4E4B\u95F4\u7684${PLUGIN_LAYOUT_INTEGERS.has(key) ? "\u6574\u6570" : "\u6570\u5B57"}`);
      result[key] = original;
      continue;
    }
    if (key === "sidebarCollapsed") {
      if (typeof original !== "boolean") throw new Error("layout.preferences.sidebarCollapsed \u5FC5\u987B\u662F\u5E03\u5C14\u503C");
      result[key] = original;
      continue;
    }
    if (key === "panelPosition") {
      if (!["right", "left", "bottom"].includes(original)) throw new Error("layout.preferences.panelPosition \u53EA\u80FD\u662F right\u3001left \u6216 bottom");
      result[key] = original;
      continue;
    }
    if (PLUGIN_LAYOUT_LISTS.has(key)) {
      if (!Array.isArray(original) || original.length > 64) throw new Error(`layout.preferences.${key} \u5FC5\u987B\u662F\u4E0D\u8D85\u8FC7 64 \u9879\u7684\u5B57\u7B26\u4E32\u6570\u7EC4`);
      const list = [];
      for (const value2 of original) {
        if (typeof value2 !== "string" || !value2.trim() || value2.length > 80 || /[\u0000-\u001f]/.test(value2)) throw new Error(`layout.preferences.${key} \u53EA\u80FD\u5305\u542B\u975E\u7A7A\u77ED\u5B57\u7B26\u4E32`);
        if (!list.includes(value2.trim())) list.push(value2.trim());
      }
      result[key] = list;
      continue;
    }
    if (typeof original !== "string" || original.length > (key === "fontFamily" ? 160 : 64)) throw new Error(`layout.preferences.${key} \u5FC5\u987B\u662F\u77ED\u5B57\u7B26\u4E32`);
    const value = original.trim();
    if (UNSAFE_LAYOUT_VALUE.test(value) || key === "fontFamily" && /@import/i.test(value)) throw new Error(`layout.preferences.${key} \u542B\u6709\u4E0D\u5B89\u5168\u7684\u5B57\u7B26`);
    result[key] = value;
  }
  return result;
}
function pluginApiUrl(pluginId, path, query) {
  if (typeof path !== "string" || !path.startsWith("/")) {
    throw new Error("ctx.api \u7684\u8DEF\u5F84\u5FC5\u987B\u4EE5 / \u5F00\u5934");
  }
  let url = `/api/ext/${encodeURIComponent(pluginId)}${path}`;
  if (query === void 0 || query === null) return url;
  if (typeof query === "string") return query ? `${url}?${query}` : url;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === void 0 || value === null) continue;
    params.set(key, String(value));
  }
  const serialized = params.toString();
  return serialized ? `${url}?${serialized}` : url;
}
function assertDefinitionId(kind, value) {
  if (typeof value !== "string" || !SIMPLE_ID_PATTERN.test(value)) {
    throw new Error(`${kind}.id \u53EA\u80FD\u4F7F\u7528\u5B57\u6BCD\u3001\u6570\u5B57\u3001\u4E0B\u5212\u7EBF\u548C\u8FDE\u5B57\u7B26\uFF0C\u957F\u5EA6 1\u201364`);
  }
}
var ClientPluginHost = class {
  constructor(app, { readCloudPlugins = null, readLocalPlugins = null } = {}) {
    this.app = app;
    if (readCloudPlugins && !readLocalPlugins) throw new Error("\u4E91\u7AEF\u63D2\u4EF6\u76EE\u5F55\u9700\u8981\u672C\u673A\u8D44\u6E90\u6E05\u5355");
    this.readCloudPlugins = readCloudPlugins;
    this.readLocalPlugins = readLocalPlugins;
    this.plugins = [];
    this.slots = { header: [], status: [], sidebarItems: [], inspectors: [], menus: [], panels: [], commands: [], editors: [], editorActions: [], editorMenus: [], editorCommands: [], editorBlocks: [], settingsPages: [], themes: [], views: [], layouts: [] };
    this.clientErrors = /* @__PURE__ */ new Map();
    this.contexts = [];
    this.cleanups = [];
    this.styles = [];
    this.slotCleanups = [];
    this.loadCounter = 0;
    this.loaded = false;
    this.modules = /* @__PURE__ */ new Map();
    this.catalogKey = null;
    this.hostInfo = null;
    this.archivedPlugins = [];
  }
  async load({ force = !this.readCloudPlugins, onUnload } = {}) {
    const loadId = ++this.loadCounter;
    let catalog, archived, host;
    try {
      const result = this.readCloudPlugins ? await this.readCloudPlugins() : await api.get("/api/plugins");
      const { plugins, archived: archives = [], host: info = null } = result;
      if (!Array.isArray(plugins)) throw new Error("\u672A\u83B7\u5F97\u6709\u6548\u7684\u63D2\u4EF6\u72B6\u6001");
      catalog = this.readCloudPlugins ? projectCloudPlugins(plugins, await this.readLocalPlugins()) : plugins;
      archived = archives;
      host = info;
    } catch (error) {
      if (loadId !== this.loadCounter) return false;
      const cleanup2 = this._unload();
      onUnload?.();
      await cleanup2;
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
        this.clientErrors.set(plugin.id, "\u672C\u673A\u672A\u5B89\u88C5\u4E0E\u4E91\u7AEF\u5339\u914D\u7684\u63D2\u4EF6\u754C\u9762");
      }
      if (!plugin.active || !plugin.clientUrl || plugin.compatibility?.ok === false) continue;
      const links = [];
      for (const href of plugin.styles || []) {
        const link = document.createElement("link");
        link.rel = "stylesheet";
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
        console.error(`[plugin:${plugin.id}] \u754C\u9762\u52A0\u8F7D\u5931\u8D25\uFF1A`, error);
        this.clientErrors.set(plugin.id, error.message || "\u754C\u9762\u52A0\u8F7D\u5931\u8D25");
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
        pending.push(Promise.resolve(cleanup()).catch((error) => console.error("[plugin] \u6E05\u7406\u5931\u8D25\uFF1A", error)));
      } catch (error) {
        console.error("[plugin] \u6E05\u7406\u5931\u8D25\uFF1A", error);
      }
    }
    this.unmountSlots();
    for (const link of this.styles.splice(0)) link.remove();
    this.slots = { header: [], status: [], sidebarItems: [], inspectors: [], menus: [], panels: [], commands: [], editors: [], editorActions: [], editorMenus: [], editorCommands: [], editorBlocks: [], settingsPages: [], themes: [], views: [], layouts: [] };
    this.clientErrors = /* @__PURE__ */ new Map();
    this.modules.clear();
    this.plugins = [];
    this.archivedPlugins = [];
    this.hostInfo = null;
    this.catalogKey = null;
    this.loaded = false;
    this.cleanupBarrier = Promise.all([this.cleanupBarrier, ...pending]).then(() => {
    });
    return this.cleanupBarrier;
  }
  async _activate(plugin, loadId) {
    const url = new URL(plugin.clientUrl, window.location.origin);
    url.searchParams.set("v", plugin.version);
    url.searchParams.set("load", String(loadId));
    url.searchParams.set("t", String(Date.now()));
    const mod = await this._importClient(url.href);
    if (loadId !== this.loadCounter) return;
    const activate = typeof mod.activate === "function" ? mod.activate : mod.default && typeof mod.default.activate === "function" ? mod.default.activate : null;
    if (!activate) throw new Error("client \u5165\u53E3\u6CA1\u6709\u5BFC\u51FA activate(ctx)");
    const context = this._createContext(plugin);
    this.contexts.push(context);
    let result;
    try {
      result = await activate(context);
    } catch (error) {
      await context._deactivate();
      throw error;
    }
    const addCleanup = typeof result === "function" ? result : result && typeof result.dispose === "function" ? () => result.dispose() : null;
    if (loadId !== this.loadCounter || !context._isActive()) {
      if (addCleanup) {
        try {
          await addCleanup();
        } catch (error) {
          console.error("[plugin] \u6E05\u7406\u5931\u8D25\uFF1A", error);
        }
      }
      return;
    }
    if (addCleanup) context._disposers.push(addCleanup);
    this.modules.set(plugin.id, mod);
  }
  _importClient(url) {
    return import(url);
  }
  getClientModule(pluginId) {
    return this.modules.get(pluginId);
  }
  _createContext(plugin) {
    const host = this;
    const disposers = [];
    let active = true;
    const abort = new AbortController();
    const optionsFor = (options = {}) => ({ ...options, signal: options.signal ? AbortSignal.any?.([abort.signal, options.signal]) || options.signal : abort.signal });
    const context = {
      plugin: Object.freeze({ id: plugin.id, name: plugin.name, version: plugin.version }),
      _disposers: disposers,
      _isActive: () => active,
      _deactivate() {
        if (!active) return;
        active = false;
        abort.abort();
        return Promise.all(disposers.splice(0).reverse().map((dispose) => {
          try {
            return Promise.resolve(dispose()).catch((error) => console.error("[plugin] \u505C\u7528\u6E05\u7406\u5931\u8D25\uFF1A", error));
          } catch (error) {
            console.error("[plugin] \u505C\u7528\u6E05\u7406\u5931\u8D25\uFF1A", error);
          }
        }));
      },
      ui: {
        addHeaderAction(definition) {
          assertDefinitionId("headerAction", definition && definition.id);
          if (typeof definition.label !== "string" || !definition.label.trim()) {
            throw new Error("headerAction.label \u4E0D\u80FD\u4E3A\u7A7A");
          }
          if (typeof definition.onClick !== "function") {
            throw new Error("headerAction.onClick \u5FC5\u987B\u662F\u51FD\u6570");
          }
          const item = { ...definition, pluginId: plugin.id };
          host.slots.header.push(item);
          return () => {
            const index = host.slots.header.indexOf(item);
            if (index !== -1) host.slots.header.splice(index, 1);
          };
        },
        addStatusItem(definition) {
          assertDefinitionId("statusItem", definition && definition.id);
          if (typeof definition.render !== "function") {
            throw new Error("statusItem.render \u5FC5\u987B\u662F\u51FD\u6570");
          }
          const item = { ...definition, pluginId: plugin.id };
          host.slots.status.push(item);
          return () => {
            const index = host.slots.status.indexOf(item);
            if (index !== -1) host.slots.status.splice(index, 1);
          };
        },
        addDashboardCard(definition) {
          assertDefinitionId("dashboardCard", definition?.id);
          if (typeof definition.title !== "string" || !definition.title.trim() || typeof definition.mount !== "function") throw Error("\u9996\u9875\u5361\u7247\u9700\u8981 title \u548C mount");
          const key = `${plugin.id}:${definition.id}`;
          if (host.slots.panels.some((item2) => item2.dashboard && item2.key === key)) throw Error("\u9996\u9875\u5361\u7247 ID \u91CD\u590D");
          const item = { key, pluginId: plugin.id, dashboard: true, title: definition.title.trim().slice(0, 80), mount: definition.mount };
          host.slots.panels.push(item);
          return () => {
            const i = host.slots.panels.indexOf(item);
            if (i !== -1) host.slots.panels.splice(i, 1);
          };
        },
        addPanel(definition) {
          assertDefinitionId("panel", definition && definition.id);
          if (typeof definition.title !== "string" || !definition.title.trim()) {
            throw new Error("panel.title \u4E0D\u80FD\u4E3A\u7A7A");
          }
          if (typeof definition.mount !== "function") {
            throw new Error("panel.mount \u5FC5\u987B\u662F\u51FD\u6570");
          }
          const item = {
            description: "",
            icon: "spark",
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
          assertDefinitionId("command", definition && definition.id);
          if (typeof definition.title !== "string" || !definition.title.trim()) {
            throw new Error("command.title \u4E0D\u80FD\u4E3A\u7A7A");
          }
          if (typeof definition.run !== "function") {
            throw new Error("command.run \u5FC5\u987B\u662F\u51FD\u6570");
          }
          const item = {
            hint: "",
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
          assertDefinitionId("sidebarItem", definition && definition.id);
          if (typeof definition.label !== "string" || !definition.label.trim()) throw new Error("sidebarItem.label \u4E0D\u80FD\u4E3A\u7A7A");
          if (definition.label.length > 30) throw new Error("sidebarItem.label \u6700\u591A 30 \u4E2A\u5B57\u7B26");
          if (definition.icon !== void 0 && (typeof definition.icon !== "string" || definition.icon.length > 12)) throw new Error("sidebarItem.icon \u6700\u591A 12 \u4E2A\u5B57\u7B26");
          if (typeof definition.onClick !== "function") throw new Error("sidebarItem.onClick \u5FC5\u987B\u662F\u51FD\u6570");
          if (definition.order !== void 0 && !Number.isFinite(Number(definition.order))) throw new Error("sidebarItem.order \u5FC5\u987B\u662F\u6570\u5B57");
          const item = { title: "", icon: "", order: 100, ...definition, label: definition.label.trim(), pluginId: plugin.id, key: `${plugin.id}:${definition.id}` };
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
          assertDefinitionId("inspectorPanel", definition && definition.id);
          if (typeof definition.title !== "string" || !definition.title.trim()) throw new Error("inspectorPanel.title \u4E0D\u80FD\u4E3A\u7A7A");
          if (definition.title.length > 40) throw new Error("inspectorPanel.title \u6700\u591A 40 \u4E2A\u5B57\u7B26");
          if (definition.description !== void 0 && (typeof definition.description !== "string" || definition.description.length > 160)) throw new Error("inspectorPanel.description \u6700\u591A 160 \u4E2A\u5B57\u7B26");
          if (definition.icon !== void 0 && (typeof definition.icon !== "string" || definition.icon.length > 12)) throw new Error("inspectorPanel.icon \u6700\u591A 12 \u4E2A\u5B57\u7B26");
          if (typeof definition.mount !== "function") throw new Error("inspectorPanel.mount \u5FC5\u987B\u662F\u51FD\u6570");
          if (definition.order !== void 0 && !Number.isFinite(Number(definition.order))) throw new Error("inspectorPanel.order \u5FC5\u987B\u662F\u6570\u5B57");
          const item = { description: "", icon: "", order: 100, ...definition, title: definition.title.trim(), pluginId: plugin.id, key: `${plugin.id}:${definition.id}` };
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
          assertDefinitionId("menuItem", definition && definition.id);
          if (typeof definition.label !== "string" || !definition.label.trim()) throw new Error("menuItem.label \u4E0D\u80FD\u4E3A\u7A7A");
          if (definition.label.length > 30) throw new Error("menuItem.label \u6700\u591A 30 \u4E2A\u5B57\u7B26");
          if (definition.description !== void 0 && (typeof definition.description !== "string" || definition.description.length > 100)) throw new Error("menuItem.description \u6700\u591A 100 \u4E2A\u5B57\u7B26");
          if (definition.group !== void 0 && (typeof definition.group !== "string" || definition.group.length > 20)) throw new Error("menuItem.group \u6700\u591A 20 \u4E2A\u5B57\u7B26");
          if (definition.icon !== void 0 && (typeof definition.icon !== "string" || definition.icon.length > 12)) throw new Error("menuItem.icon \u6700\u591A 12 \u4E2A\u5B57\u7B26");
          if (typeof definition.onClick !== "function") throw new Error("menuItem.onClick \u5FC5\u987B\u662F\u51FD\u6570");
          if (definition.order !== void 0 && !Number.isFinite(Number(definition.order))) throw new Error("menuItem.order \u5FC5\u987B\u662F\u6570\u5B57");
          const item = { group: "\u63D2\u4EF6", description: "", icon: "", order: 100, ...definition, label: definition.label.trim(), pluginId: plugin.id, key: `${plugin.id}:${definition.id}` };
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
          assertDefinitionId("editor", definition && definition.id);
          if (!definition || !["plain", "markdown", "rich"].includes(definition.docType)) {
            throw new Error("editor.docType \u53EA\u80FD\u662F plain\u3001markdown \u6216 rich");
          }
          if (typeof definition.label !== "string" || !definition.label.trim()) {
            throw new Error("editor.label \u4E0D\u80FD\u4E3A\u7A7A");
          }
          if (definition.label.length > 30) throw new Error("editor.label \u6700\u591A 30 \u4E2A\u5B57\u7B26");
          if (definition.description !== void 0 && (typeof definition.description !== "string" || definition.description.length > 120)) {
            throw new Error("editor.description \u6700\u591A 120 \u4E2A\u5B57\u7B26");
          }
          if (typeof definition.create !== "function") throw new Error("editor.create \u5FC5\u987B\u662F\u51FD\u6570");
          const item = { description: "", ...definition, pluginId: plugin.id, key: `${plugin.id}:${definition.id}` };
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
          assertDefinitionId("editorAction", definition && definition.id);
          if (typeof definition.label !== "string" || !definition.label.trim()) {
            throw new Error("editorAction.label \u4E0D\u80FD\u4E3A\u7A7A");
          }
          if (definition.label.length > 24) throw new Error("editorAction.label \u6700\u591A 24 \u4E2A\u5B57\u7B26");
          if (definition.location !== void 0 && !["toolbar", "chapter-menu"].includes(definition.location)) throw new Error("editorAction.location \u5FC5\u987B\u662F toolbar \u6216 chapter-menu");
          if (definition.docTypes !== void 0) {
            if (!Array.isArray(definition.docTypes) || definition.docTypes.some((type) => !["plain", "markdown", "rich"].includes(type))) {
              throw new Error("editorAction.docTypes \u53EA\u80FD\u5305\u542B plain\u3001markdown \u6216 rich");
            }
          }
          if (typeof definition.run !== "function") throw new Error("editorAction.run \u5FC5\u987B\u662F\u51FD\u6570");
          const item = {
            title: "",
            docTypes: ["plain", "markdown", "rich"],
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
          assertDefinitionId("editorMenu", definition && definition.id);
          if (typeof definition.label !== "string" || !definition.label.trim()) throw new Error("editorMenu.label \u4E0D\u80FD\u4E3A\u7A7A");
          if (definition.label.length > 20) throw new Error("editorMenu.label \u6700\u591A 20 \u4E2A\u5B57\u7B26");
          if (definition.title !== void 0 && (typeof definition.title !== "string" || definition.title.length > 100)) throw new Error("editorMenu.title \u6700\u591A 100 \u4E2A\u5B57\u7B26");
          if (definition.docTypes !== void 0) {
            if (!Array.isArray(definition.docTypes) || definition.docTypes.length === 0 || definition.docTypes.some((type) => !["plain", "markdown", "rich"].includes(type))) {
              throw new Error("editorMenu.docTypes \u53EA\u80FD\u5305\u542B plain\u3001markdown \u6216 rich");
            }
          }
          if (definition.allowReadOnly !== void 0 && typeof definition.allowReadOnly !== "boolean") throw new Error("editorMenu.allowReadOnly \u5FC5\u987B\u662F\u5E03\u5C14\u503C");
          if (typeof definition.run !== "function") throw new Error("editorMenu.run \u5FC5\u987B\u662F\u51FD\u6570");
          const item = { title: "", docTypes: ["plain", "markdown", "rich"], allowReadOnly: false, ...definition, pluginId: plugin.id, key: `${plugin.id}:${definition.id}` };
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
          assertDefinitionId("editorCommand", definition && definition.id);
          if (typeof definition.label !== "string" || !definition.label.trim()) throw new Error("editorCommand.label \u4E0D\u80FD\u4E3A\u7A7A");
          if (definition.label.length > 30) throw new Error("editorCommand.label \u6700\u591A 30 \u4E2A\u5B57\u7B26");
          if (definition.description !== void 0 && (typeof definition.description !== "string" || definition.description.length > 80)) throw new Error("editorCommand.description \u6700\u591A 80 \u4E2A\u5B57\u7B26");
          if (definition.glyph !== void 0 && (typeof definition.glyph !== "string" || definition.glyph.length > 6)) throw new Error("editorCommand.glyph \u6700\u591A 6 \u4E2A\u5B57\u7B26");
          if (definition.keywords !== void 0 && (!Array.isArray(definition.keywords) || definition.keywords.some((word) => typeof word !== "string"))) throw new Error("editorCommand.keywords \u5FC5\u987B\u662F\u5B57\u7B26\u4E32\u6570\u7EC4");
          if (definition.docTypes !== void 0) {
            if (!Array.isArray(definition.docTypes) || definition.docTypes.length === 0 || definition.docTypes.some((type) => !["plain", "markdown", "rich"].includes(type))) throw new Error("editorCommand.docTypes \u53EA\u80FD\u5305\u542B plain\u3001markdown \u6216 rich");
          }
          if (typeof definition.run !== "function") throw new Error("editorCommand.run \u5FC5\u987B\u662F\u51FD\u6570");
          const item = { description: "", glyph: "\u2726", keywords: [], docTypes: ["plain", "markdown", "rich"], ...definition, pluginId: plugin.id, key: `${plugin.id}:${definition.id}` };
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
          assertDefinitionId("editorBlock", definition && definition.id);
          if (typeof definition.label !== "string" || !definition.label.trim()) throw new Error("editorBlock.label \u4E0D\u80FD\u4E3A\u7A7A");
          if (definition.label.length > 30) throw new Error("editorBlock.label \u6700\u591A 30 \u4E2A\u5B57\u7B26");
          if (definition.description !== void 0 && (typeof definition.description !== "string" || definition.description.length > 80)) throw new Error("editorBlock.description \u6700\u591A 80 \u4E2A\u5B57\u7B26");
          if (definition.glyph !== void 0 && (typeof definition.glyph !== "string" || definition.glyph.length > 6)) throw new Error("editorBlock.glyph \u6700\u591A 6 \u4E2A\u5B57\u7B26");
          if (definition.template !== void 0) {
            if (!definition.template || typeof definition.template !== "object") throw new Error("editorBlock.template \u5FC5\u987B\u662F\u5BF9\u8C61");
            if (definition.template.title !== void 0 && (typeof definition.template.title !== "string" || definition.template.title.length > 120)) throw new Error("editorBlock.template.title \u5FC5\u987B\u662F\u4E0D\u8D85\u8FC7 120 \u5B57\u7684\u5B57\u7B26\u4E32");
            if (definition.template.body !== void 0 && (typeof definition.template.body !== "string" || definition.template.body.length > 2e3)) throw new Error("editorBlock.template.body \u5FC5\u987B\u662F\u4E0D\u8D85\u8FC7 2000 \u5B57\u7684\u5B57\u7B26\u4E32");
          }
          if (definition.render !== void 0 && typeof definition.render !== "function") throw new Error("editorBlock.render \u5FC5\u987B\u662F\u51FD\u6570");
          const template = { title: definition.label.trim(), body: "", ...definition.template || {} };
          const item = { description: "", glyph: "\u25A3", ...definition, template, pluginId: plugin.id, key: `${plugin.id}:${definition.id}` };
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
          assertDefinitionId("settingsPage", definition && definition.id);
          if (typeof definition.render !== "function") throw new Error("settingsPage.render \u5FC5\u987B\u662F\u51FD\u6570");
          const item = {
            title: "",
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
          assertDefinitionId("theme", definition && definition.id);
          if (typeof definition.name !== "string" || !definition.name.trim() || definition.name.length > 40) throw new Error("theme.name \u5FC5\u987B\u662F 1\u201340 \u4E2A\u5B57\u7B26");
          if (definition.description !== void 0 && (typeof definition.description !== "string" || definition.description.length > 200)) throw new Error("theme.description \u6700\u591A 200 \u4E2A\u5B57\u7B26");
          if (definition.mode !== void 0 && !["light", "dark"].includes(definition.mode)) throw new Error("theme.mode \u53EA\u80FD\u662F light \u6216 dark");
          if (!definition.tokens || typeof definition.tokens !== "object" || Array.isArray(definition.tokens)) throw new Error("theme.tokens \u5FC5\u987B\u662F\u5BF9\u8C61");
          const tokens = {};
          for (const [key, value] of Object.entries(definition.tokens)) {
            if (!/^[a-zA-Z][a-zA-Z0-9]{0,30}$/.test(key)) throw new Error(`theme.tokens \u7684\u952E\u4E0D\u5408\u6CD5\uFF1A${key}`);
            if (typeof value !== "string" || !value.trim() || value.length > 120) throw new Error(`theme.tokens.${key} \u5FC5\u987B\u662F 1\u2013120 \u5B57\u7B26\u7684\u989C\u8272\u503C`);
            if (/[;{}<>\\]/.test(value) || /url\s*\(/i.test(value)) throw new Error(`theme.tokens.${key} \u542B\u6709\u4E0D\u5B89\u5168\u7684\u5B57\u7B26`);
            tokens[key] = value.trim();
          }
          if (!Object.keys(tokens).length) throw new Error("theme.tokens \u81F3\u5C11\u9700\u8981\u4E00\u4E2A\u989C\u8272\u503C");
          const item = { description: "", mode: "light", ...definition, name: definition.name.trim(), tokens, pluginId: plugin.id, key: `${plugin.id}:${definition.id}` };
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
          assertDefinitionId("layout", definition && definition.id);
          if (typeof definition.name !== "string" || !definition.name.trim() || definition.name.length > 40) throw new Error("layout.name \u5FC5\u987B\u662F 1\u201340 \u4E2A\u5B57\u7B26");
          if (definition.description !== void 0 && (typeof definition.description !== "string" || definition.description.length > 200)) throw new Error("layout.description \u6700\u591A 200 \u4E2A\u5B57\u7B26");
          if (definition.icon !== void 0 && (typeof definition.icon !== "string" || definition.icon.length > 12)) throw new Error("layout.icon \u6700\u591A 12 \u4E2A\u5B57\u7B26");
          if (definition.order !== void 0 && !Number.isFinite(Number(definition.order))) throw new Error("layout.order \u5FC5\u987B\u662F\u6570\u5B57");
          const item = {
            order: 100,
            ...definition,
            name: definition.name.trim(),
            description: (definition.description || "").trim(),
            icon: (definition.icon || "").trim(),
            preferences: normalizeLayoutPreferences(definition.preferences),
            pluginId: plugin.id,
            key: `${plugin.id}:${definition.id}`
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
          assertDefinitionId("view", definition && definition.id);
          if (typeof definition.title !== "string" || !definition.title.trim() || definition.title.length > 60) throw new Error("view.title \u5FC5\u987B\u662F 1\u201360 \u4E2A\u5B57\u7B26");
          if (definition.description !== void 0 && (typeof definition.description !== "string" || definition.description.length > 240)) throw new Error("view.description \u6700\u591A 240 \u4E2A\u5B57\u7B26");
          if (definition.icon !== void 0 && (typeof definition.icon !== "string" || definition.icon.length > 12)) throw new Error("view.icon \u6700\u591A 12 \u4E2A\u5B57\u7B26");
          const hasHtml = definition.html !== void 0;
          const hasSrc = definition.src !== void 0;
          if (hasHtml === hasSrc) throw new Error("view \u5FC5\u987B\u4E14\u53EA\u80FD\u63D0\u4F9B html \u6216 src \u5176\u4E2D\u4E00\u4E2A");
          let viewUrl = null;
          if (hasHtml) {
            if (typeof definition.html !== "string" || !definition.html.trim() || definition.html.length > 3e5) throw new Error("view.html \u5FC5\u987B\u662F 1\u2013300000 \u5B57\u7B26\u7684 HTML \u5B57\u7B26\u4E32");
          } else {
            if (typeof definition.src !== "string" || !definition.src) throw new Error("view.src \u5FC5\u987B\u662F\u672C\u7AD9\u63D2\u4EF6\u8D44\u6E90\u8DEF\u5F84");
            const parsed = new URL(definition.src, window.location.origin);
            const prefix = `/plugin-assets/${encodeURIComponent(plugin.id)}/`;
            if (parsed.origin !== window.location.origin || !parsed.pathname.startsWith(prefix) || definition.src.includes("\\")) throw new Error(`view.src \u53EA\u80FD\u6307\u5411\u672C\u63D2\u4EF6\u81EA\u5DF1\u7684 /plugin-assets/${plugin.id}/ \u8D44\u6E90`);
            viewUrl = parsed.href;
          }
          const item = {
            description: "",
            icon: "",
            ...definition,
            title: definition.title.trim(),
            html: hasHtml ? definition.html : void 0,
            src: hasSrc ? viewUrl : void 0,
            pluginId: plugin.id,
            key: `${plugin.id}:${definition.id}`
          };
          host.slots.views.push(item);
          return () => {
            const index = host.slots.views.indexOf(item);
            if (index !== -1) host.slots.views.splice(index, 1);
          };
        },
        openPanel(panelId) {
          host.app.openExtensions("tools", `${plugin.id}:${panelId}`);
        },
        closePanel() {
          host.app.closeExtensions();
        }
      },
      on(event, handler) {
        if (typeof handler !== "function") throw new Error("\u4E8B\u4EF6\u5904\u7406\u51FD\u6570\u5FC5\u987B\u662F\u51FD\u6570");
        if (!active) return () => {
        };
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
        if (typeof handler !== "function") throw new Error("onState \u7684\u5904\u7406\u51FD\u6570\u5FC5\u987B\u662F\u51FD\u6570");
        return context.on("state:changed", (state2) => handler(state2, context));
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
          return api.get("/api/library", optionsFor());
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
    for (const [name, register] of Object.entries(context.ui)) {
      context.ui[name] = (...args) => {
        if (!active) return name.startsWith("add") ? () => {
        } : void 0;
        if (!name.startsWith("add")) return register(...args);
        const [definition] = args;
        const guarded = { ...definition };
        for (const key of ["run", "onClick", "render", "mount", "create", "isVisible", "visible", "enabled", "when", "availableInTools"]) {
          if (typeof guarded[key] === "function") {
            const callback = guarded[key];
            guarded[key] = function(...params) {
              if (active) return callback.apply(this, params);
            };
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
      context.app[name] = (...args) => {
        if (active) return method(...args);
      };
    }
    return context;
  }
  mountSlots(headerElement, statusElement) {
    this.unmountSlots();
    if (headerElement) headerElement.replaceChildren();
    if (statusElement) statusElement.replaceChildren();
    if (headerElement) {
      for (const action of this.slots.header) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "top-btn plugin-header-btn";
        button.title = action.title || action.label;
        button.dataset.pluginAction = `${action.pluginId}:${action.id}`;
        if (action.icon) {
          const icon = document.createElement("span");
          icon.className = "plugin-header-icon";
          icon.setAttribute("aria-hidden", "true");
          icon.textContent = action.icon;
          button.appendChild(icon);
        }
        const label = document.createElement("span");
        label.className = "top-btn-label";
        label.textContent = action.label;
        button.appendChild(label);
        button.addEventListener("click", (event) => {
          Promise.resolve().then(() => action.onClick({ event, app: this.app, plugin: action.pluginId })).catch((error) => {
            console.error(`[plugin:${action.pluginId}] \u64CD\u4F5C\u5931\u8D25\uFF1A`, error);
            this.app.notify(error.message || "\u63D2\u4EF6\u64CD\u4F5C\u5931\u8D25\u3002", { type: "error" });
          });
        });
        headerElement.appendChild(button);
      }
    }
    if (statusElement) {
      for (const item of this.slots.status) {
        const wrapper = document.createElement("div");
        wrapper.className = "plugin-status-item";
        wrapper.dataset.pluginStatus = `${item.pluginId}:${item.id}`;
        statusElement.appendChild(wrapper);
        try {
          const cleanup = item.render(wrapper, { app: this.app, plugin: item.pluginId });
          if (typeof cleanup === "function") this.slotCleanups.push(cleanup);
        } catch (error) {
          console.error(`[plugin:${item.pluginId}] \u72B6\u6001\u680F\u7EC4\u4EF6\u6E32\u67D3\u5931\u8D25\uFF1A`, error);
          wrapper.textContent = "\u63D2\u4EF6\u7EC4\u4EF6\u52A0\u8F7D\u5931\u8D25";
        }
      }
    }
  }
  unmountSlots() {
    for (const cleanup of this.slotCleanups.splice(0).reverse()) {
      try {
        cleanup();
      } catch (error) {
        console.error("[plugin] \u72B6\u6001\u680F\u7EC4\u4EF6\u6E05\u7406\u5931\u8D25\uFF1A", error);
      }
    }
  }
  getPanels() {
    return this.slots.panels.filter((item) => !item.dashboard);
  }
  getDashboardCards() {
    return this.slots.panels.filter((item) => item.dashboard);
  }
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
    return [...this.slots.layouts].sort((a, b) => Number(a.order) - Number(b.order)).map((item) => ({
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
};

// src/release-version.json
var version = "0.3.4";

// public/src/extension-catalog.mjs
var collator = new Intl.Collator("zh-CN", { numeric: true });
var extensionSorts = [["default", "\u9ED8\u8BA4\u987A\u5E8F"], ["name", "\u540D\u79F0\u5347\u5E8F"], ["name-desc", "\u540D\u79F0\u964D\u5E8F"], ["enabled", "\u5DF2\u542F\u7528\u4F18\u5148"]];
function catalogTags(plugin) {
  if (Array.isArray(plugin.tags)) return plugin.tags.length ? plugin.tags : ["\u672A\u5206\u7C7B"];
  return [typeof plugin.tag === "string" && plugin.tag.trim() || "\u672A\u5206\u7C7B"];
}
function filterExtensions(plugins, { query = "", tag = "", sort = "default", status = "" } = {}) {
  const terms = query.normalize("NFKC").toLowerCase().trim().split(/\s+/).filter(Boolean);
  const results = plugins.filter((plugin) => {
    const tags = catalogTags(plugin);
    if (tag && !tags.includes(tag)) return false;
    const hasError = Boolean(plugin.error || plugin.clientError || plugin.compatibility?.ok === false);
    if (status === "active" && (!plugin.active || hasError)) return false;
    if (status === "disabled" && plugin.enabled) return false;
    if (status === "error" && !hasError) return false;
    if (!terms.length) return true;
    const text = [plugin.name, plugin.pluginName, plugin.id, plugin.description, plugin.author, plugin.keywords, ...tags].join(" ").normalize("NFKC").toLowerCase();
    return terms.every((term) => text.includes(term));
  });
  const byName = (a, b) => collator.compare(a.name, b.name) || collator.compare(a.id, b.id);
  if (sort === "name") results.sort(byName);
  if (sort === "name-desc") results.sort((a, b) => byName(b, a));
  if (sort === "enabled") results.sort((a, b) => Number(Boolean(b.enabled)) - Number(Boolean(a.enabled)) || byName(a, b));
  return results;
}
function extensionTags(plugins) {
  return [...new Set(plugins.flatMap(catalogTags))].sort(collator.compare);
}

// public/src/bookshelf.mjs
function shelfIds(ids, books) {
  const allowed = new Set(books.map((book) => book.id));
  return Array.isArray(ids) ? [...new Set(ids.filter((id2) => allowed.has(id2)))].slice(0, 4) : [];
}
function rememberBook(ids, id2, books) {
  return shelfIds([id2, ...Array.isArray(ids) ? ids : []], books);
}

// public/src/password-reset-ui.mjs
function createPasswordResetFlow(api2) {
  let application = null;
  const prefix = "/api/auth/password-reset";
  return {
    current: () => application && { ...application, credential: void 0 },
    async request(username) {
      application = await api2.post(`${prefix}/request`, { username });
      return this.current();
    },
    async check() {
      if (!application) return null;
      const state2 = await api2.post(`${prefix}/status`, { credential: application.credential });
      application.status = state2.status;
      return this.current();
    },
    async complete(newPassword) {
      if (application?.status !== "approved") throw new Error("\u8BF7\u5148\u786E\u8BA4\u7533\u8BF7\u5DF2\u7ECF\u6279\u51C6\u3002");
      await api2.post(`${prefix}/complete`, { credential: application.credential, newPassword });
      application = null;
    }
  };
}

// public/src/release-notes.js
var ROOT = "/api/release-notes";
var nextDialogId = 0;
function showReleaseNotes({ doc, releases, lastConfirmedVersion, history, unavailable, onConfirm, onClose }) {
  const el = (tag, className, text) => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  };
  const dialog = el("dialog", "release-notes");
  const num = ++nextDialogId;
  const hero = el("header", "release-notes__hero");
  const eyebrow = el("div", "release-notes__eyebrow", "\u7FCE \xB7 \u66F4\u65B0\u516C\u544A");
  const heading = el("h2", "release-notes__heading", history ? "\u66F4\u65B0\u8BB0\u5F55" : "\u4E66\u623F\u66F4\u65B0\u4E86");
  heading.id = `release-notes-title-${num}`;
  dialog.setAttribute("aria-labelledby", heading.id);
  const summary = el("p", "release-notes__summary");
  summary.id = `release-notes-summary-${num}`;
  dialog.setAttribute("aria-describedby", summary.id);
  if (history) {
    summary.textContent = unavailable ? "\u6682\u65F6\u65E0\u6CD5\u8BFB\u53D6\u66F4\u65B0\u8BB0\u5F55\uFF0C\u8BF7\u7A0D\u540E\u518D\u8BD5\u3002" : releases.length ? "\u6309\u7248\u672C\u56DE\u770B\u7FCE\u7684\u6B63\u5F0F\u66F4\u65B0\u3002" : "\u6682\u65E0\u6B63\u5F0F\u53D1\u5E03\u8BB0\u5F55\u3002";
  } else if (lastConfirmedVersion) {
    summary.append("\u81EA\u4E0A\u6B21\u786E\u8BA4\u4EE5\u6765\uFF0C\u5171\u66F4\u65B0\u4E86 ", el("strong", "", `${releases.length} \u4E2A\u7248\u672C`), `\uFF1A${lastConfirmedVersion} \u2192 ${releases[0].version}`);
  } else {
    summary.append("\u5F53\u524D\u6B63\u5F0F\u53D1\u5E03\uFF1A", el("strong", "", releases[0].version));
  }
  hero.append(eyebrow, heading, summary);
  const content = el("div", "release-notes__content");
  content.tabIndex = 0;
  content.setAttribute("role", "region");
  content.setAttribute("aria-label", "\u7248\u672C\u5185\u5BB9");
  for (const { version: version2, title, changes, publishedAt } of releases) {
    const section = el("section", "release-notes__version");
    const label = el("h3", "release-notes__version-title");
    label.append(el("span", "release-notes__badge", version2), doc.createTextNode(title));
    const date = el("time", "release-notes__date", publishedAt.slice(0, 10));
    date.dateTime = publishedAt;
    const list = el("ul", "release-notes__changes");
    for (const item of changes) {
      const row = el("li", "release-notes__change");
      row.append(el("h4", "", item.title), el("p", "", item.description));
      list.append(row);
    }
    section.append(label, date, list);
    content.append(section);
  }
  const footer = el("footer", "release-notes__footer");
  const hint = el("small", "", history ? "" : "\u4EE5\u540E\u53EF\u5728\u300C\u5173\u4E8E\u7FCE \u2192 \u66F4\u65B0\u8BB0\u5F55\u300D\u56DE\u770B\u3002");
  const action = el("button", "release-notes__action", history ? "\u5173\u95ED" : "\u77E5\u9053\u4E86");
  action.type = "button";
  action.addEventListener("click", () => {
    dialog.close();
    onConfirm?.();
  });
  footer.append(hint, action);
  dialog.append(hero);
  if (releases.length) dialog.append(content);
  dialog.append(footer);
  const opener = doc.activeElement;
  dialog.addEventListener("close", () => {
    dialog.remove();
    onClose();
    if (opener?.isConnected && doc.activeElement === doc.body) opener.focus?.({ preventScroll: true });
  }, { once: true });
  doc.body.append(dialog);
  try {
    dialog.showModal();
    (releases.length ? content : action).focus({ preventScroll: true });
  } catch (error) {
    if (dialog.open) dialog.close();
    dialog.remove();
    throw error;
  }
  return () => {
    if (dialog.open) dialog.close();
  };
}
function createReleaseNotesController({ api: api2, getAccountId, doc = globalThis.document, show = showReleaseNotes }) {
  let ticket = 0;
  let active = null;
  function reset() {
    ticket++;
    const previous = active;
    active = null;
    previous?.close?.();
  }
  async function open(history) {
    const accountId = getAccountId();
    if (active && active.accountId !== accountId) reset();
    if (!accountId || active) return false;
    const current = ++ticket;
    const isCurrent = () => current === ticket && getAccountId() === accountId;
    let data;
    try {
      data = await api2.get(history ? ROOT : `${ROOT}/unread`);
    } catch {
      if (!history) return false;
    }
    if (!isCurrent() || data?.accountId && data.accountId !== accountId) return false;
    const unavailable = data?.accountId !== accountId || !Array.isArray(data?.releases);
    const releases = unavailable ? [] : data.releases;
    if (!history && !releases.length) return false;
    const entry = { accountId, close: null };
    active = entry;
    try {
      entry.close = show({
        doc,
        releases,
        lastConfirmedVersion: data?.lastConfirmedVersion,
        history,
        unavailable,
        onClose() {
          if (active === entry) active = null;
        },
        onConfirm: history ? void 0 : async () => {
          if (!isCurrent()) return;
          try {
            await api2.post(`${ROOT}/confirm`, { accountId, version: releases[0].version });
          } catch {
          }
        }
      });
      return true;
    } catch {
      if (active === entry) active = null;
      return false;
    }
  }
  return { check: () => open(false), openHistory: () => open(true), reset };
}

// public/src/admin-ui.mjs
function createAdminUi({
  api: api2,
  state: state2,
  els: els2,
  id: id2,
  $: $2,
  esc: esc2,
  busy: busy2,
  notify: notify2,
  getErrorMessage: getErrorMessage2,
  fmtDateTime: fmtDateTime2,
  bookroomRoleLabel: bookroomRoleLabel2,
  isAdmin: isAdmin2,
  canManageBookroom: canManageBookroom2,
  openModal: openModal2,
  closeModal: closeModal2,
  confirmDialog: confirmDialog2,
  setModalError: setModalError2,
  formToObject: formToObject2,
  hardReloadLibrary: hardReloadLibrary2
}) {
  async function openUserDispositionModal(user) {
    let data;
    try {
      data = await api2.get(`/api/auth/users/${encodeURIComponent(user.id)}/book-disposition`);
    } catch (error) {
      notify2(getErrorMessage2(error), { type: "error" });
      return;
    }
    const books = Array.isArray(data?.books) ? data.books : [];
    const recipients = Array.isArray(data?.recipients) ? data.recipients : [];
    const displayName = user.displayName || user.username || user.id;
    if (!books.length) {
      openModal2({
        title: `\u4E66\u7A3F\u5904\u7F6E \xB7 ${displayName}`,
        submitLabel: "\u8FD4\u56DE\u7528\u6237\u7BA1\u7406",
        cancelLabel: "\u5173\u95ED",
        body: `<p>\u505C\u7528\u8D26\u53F7 <strong>@${esc2(user.username || user.id)}</strong> \u540D\u4E0B\u5DF2\u6CA1\u6709\u4E66\u7A3F\uFF08\u542B\u56DE\u6536\u7AD9\uFF09\u3002</p><p class="hint-text">\u5982\u9700\u6E05\u7406\u8BE5\u8D26\u53F7\uFF0C\u53EF\u8FD4\u56DE\u300C\u7528\u6237\u4E0E\u89D2\u8272\u300D\u6267\u884C\u5220\u9664\u3002</p>`,
        onSubmit: async () => {
          await openAdminModal2("users");
          return false;
        }
      });
      return;
    }
    const canTransfer = recipients.length > 0;
    const bookRows = books.map((book) => `<label class="disposition-book-row"><input type="checkbox" data-disposition-book value="${esc2(book.id)}" checked><span class="disposition-book-meta"><strong>${esc2(book.title || "\u672A\u547D\u540D\u4E66\u7C4D")}${book.trashedAt ? ' <span class="role-pill">\u56DE\u6536\u7AD9</span>' : ""}</strong><small>\u534F\u4F5C\u8005 ${Number(book.collaboratorCount || 0)} \u4EBA \xB7 \u66F4\u65B0\u4E8E ${esc2(fmtDateTime2(book.updatedAt))}</small></span></label>`).join("");
    const recipientOptions = recipients.map((r) => `<option value="${esc2(r.id)}">${esc2(r.displayName || r.username)} (@${esc2(r.username)} \xB7 ${esc2(bookroomRoleLabel2(r.role))})</option>`).join("");
    openModal2({
      title: `\u4E66\u7A3F\u5904\u7F6E \xB7 ${displayName}`,
      wide: true,
      submitLabel: canTransfer ? "\u786E\u8BA4\u8F6C\u8BA9\u4E66\u4E3B" : "\u8FD4\u56DE\u7528\u6237\u7BA1\u7406",
      cancelLabel: "\u8FD4\u56DE",
      body: `<form id="disposition-form" class="form-stack">
        <p class="hint-text">\u539F\u4E66\u4E3B <strong>@${esc2(user.username || user.id)}</strong> \u540D\u4E0B\u5171\u6709 <strong>${books.length}</strong> \u672C\u4E66\u7A3F\uFF08\u542B\u56DE\u6536\u7AD9\uFF09\u3002\u6B64\u64CD\u4F5C\u4EC5\u8F6C\u8BA9\u6240\u6709\u6743\uFF0C\u4E0D\u4F1A\u66B4\u9732\u6B63\u6587\u3001\u4E0D\u4F1A\u5220\u9664\u7AE0\u8282\u6216\u5386\u53F2\u3001\u4E0D\u4F1A\u79FB\u51FA\u56DE\u6536\u7AD9\uFF0C\u4E14\u4F1A\u6E05\u9664\u539F\u4E66\u4E3B\u7684\u63D2\u4EF6\u6388\u6743\u3002</p>
        ${canTransfer ? `
        <label class="field-label">\u63A5\u6536\u65B0\u4E66\u4E3B<select name="targetUserId" required>${recipientOptions}</select></label>
        <label class="disposition-book-row"><input type="checkbox" name="transferAll" data-disposition-all><span>\u8F6C\u8BA9\u540D\u4E0B\u5168\u90E8 ${books.length} \u672C\u4E66\u7A3F\uFF08\u542B\u56DE\u6536\u7AD9\uFF09</span></label>
        <div class="plugin-access-chapters-head"><span data-disposition-count>\u5DF2\u9009 ${books.length} / ${books.length} \u672C</span><span class="plugin-access-chapter-btns"><button type="button" class="link-btn" data-disposition-select-all>\u5168\u9009</button><button type="button" class="link-btn" data-disposition-select-none>\u6E05\u7A7A</button></span></div>
        <div class="disposition-book-list" data-disposition-list>${bookRows}</div>
        <label class="field-label">\u8F6C\u8BA9\u539F\u56E0\uFF081\u2013160 \u5B57\uFF0C\u5C06\u8BB0\u5165\u4E66\u623F\u64CD\u4F5C\u65E5\u5FD7\uFF09<input name="reason" type="text" required maxlength="160" placeholder="\u4F8B\u5982\uFF1A\u505C\u7528\u8D26\u53F7\u4EA4\u63A5" autocomplete="off"></label>
        ` : '<div class="admin-warning">\u5F53\u524D\u6CA1\u6709\u53EF\u63A5\u6536\u4E66\u7A3F\u7684\u6D3B\u8DC3\u8D26\u53F7\uFF0C\u65E0\u6CD5\u6267\u884C\u8F6C\u8BA9\u3002\u8BF7\u5148\u786E\u4FDD\u5B58\u5728\u5176\u4ED6\u672A\u505C\u7528\u6210\u5458\u3002</div>'}
        <div class="form-error" hidden></div>
      </form>`,
      onSubmit: async () => {
        if (!canTransfer) {
          await openAdminModal2("users");
          return false;
        }
        setModalError2("");
        const form = id2("disposition-form");
        const targetUserId = form?.querySelector('[name="targetUserId"]')?.value || "";
        const transferAll = Boolean(form?.querySelector("[data-disposition-all]")?.checked);
        const reason = String(form?.querySelector('[name="reason"]')?.value || "").replace(/[\r\n]+/g, " ").trim();
        const bookIds = [...els2.modalBody.querySelectorAll("[data-disposition-book]:checked")].map((input) => input.value);
        if (!targetUserId) {
          setModalError2("\u8BF7\u9009\u62E9\u63A5\u6536\u4E66\u7A3F\u7684\u65B0\u4E66\u4E3B\u3002");
          return false;
        }
        if (!transferAll && !bookIds.length) {
          setModalError2("\u8BF7\u81F3\u5C11\u9009\u62E9 1 \u672C\u4E66\u7A3F\uFF0C\u6216\u52FE\u9009\u300C\u8F6C\u8BA9\u540D\u4E0B\u5168\u90E8\u4E66\u7A3F\u300D\u3002");
          return false;
        }
        if (!reason || reason.length > 160) {
          setModalError2("\u8BF7\u586B\u5199 1\u2013160 \u5B57\u7684\u8F6C\u8BA9\u539F\u56E0\u3002");
          return false;
        }
        const payload = transferAll ? { targetUserId, all: true, reason } : { targetUserId, bookIds, reason };
        try {
          const result = await api2.post(`/api/auth/users/${encodeURIComponent(user.id)}/book-disposition`, payload);
          const count = Array.isArray(result?.transferredIds) ? result.transferredIds.length : transferAll ? books.length : bookIds.length;
          const remaining = Number(result?.remainingCount || 0);
          notify2(`\u5DF2\u539F\u5B50\u8F6C\u8BA9 ${count} \u672C\u4E66\u7A3F${remaining > 0 ? `\uFF0C\u540D\u4E0B\u8FD8\u5269 ${remaining} \u672C\u3002` : "\uFF0C\u540D\u4E0B\u5DF2\u65E0\u4E66\u7A3F\u3002"}`);
          if (remaining > 0) await openUserDispositionModal(user);
          else await openAdminModal2("users");
          return false;
        } catch (error) {
          if (error?.status === 409) {
            notify2("\u4E66\u7A3F\u5F52\u5C5E\u5DF2\u53D8\u5316\uFF0C\u6B63\u5728\u5237\u65B0\u5217\u8868\u2026", { type: "error" });
            await openUserDispositionModal(user);
            return false;
          }
          throw error;
        }
      }
    });
    const syncCount = () => {
      const allChecked = Boolean(els2.modalBody.querySelector("[data-disposition-all]")?.checked);
      const inputs = [...els2.modalBody.querySelectorAll("[data-disposition-book]")];
      inputs.forEach((input) => {
        input.disabled = allChecked;
      });
      const count = allChecked ? books.length : inputs.filter((input) => input.checked).length;
      const badge = els2.modalBody.querySelector("[data-disposition-count]");
      if (badge) badge.textContent = allChecked ? `\u5DF2\u9009\u5168\u90E8 ${books.length} \u672C` : `\u5DF2\u9009 ${count} / ${books.length} \u672C`;
    };
    els2.modalBody.onchange = (event) => {
      if (event.target.closest("[data-disposition-all]") || event.target.closest("[data-disposition-book]")) {
        syncCount();
        setModalError2("");
      }
    };
    els2.modalBody.onclick = (event) => {
      const allBtn = event.target.closest("[data-disposition-select-all]");
      const noneBtn = event.target.closest("[data-disposition-select-none]");
      if (!allBtn && !noneBtn) return;
      const allToggle = els2.modalBody.querySelector("[data-disposition-all]");
      if (allToggle) allToggle.checked = false;
      els2.modalBody.querySelectorAll("[data-disposition-book]").forEach((input) => {
        input.checked = Boolean(allBtn);
        input.disabled = false;
      });
      syncCount();
      setModalError2("");
    };
  }
  async function openAdminModal2(tab = "users") {
    if (!isAdmin2()) {
      notify2("\u53EA\u6709\u4E66\u623F\u7BA1\u7406\u5458\u53EF\u4EE5\u6253\u5F00\u7BA1\u7406\u9762\u677F\u3002", { type: "error" });
      return;
    }
    const active = ["users", "invites", "backups", "library"].includes(tab) ? tab : "users";
    const multi = state2.authMode === "multi";
    const manages = canManageBookroom2();
    let users = [], invites = [], backups = [], registrations = [], resets = [], loadError = "";
    try {
      const [u, b] = await Promise.all([api2.get("/api/auth/users"), api2.get("/api/backups")]);
      users = u.users || [];
      backups = b.backups || [];
      state2.extra.backupInfo = { autoIntervalMs: b.autoIntervalMs ?? (b.autoIntervalHours ? b.autoIntervalHours * 36e5 : 0), autoIntervalHours: b.autoIntervalHours, keepAuto: b.keepAuto, lastError: b.lastError || "", lastAutoAt: b.lastAutoAt || null, nextAutoAt: b.nextAutoAt || null };
      if (multi && active === "invites") {
        const [i, r] = await Promise.all([api2.get("/api/auth/invites"), api2.get("/api/auth/registration-requests")]);
        invites = i.invites || [];
        registrations = r.requests || [];
      }
      if (multi && active === "users") resets = (await api2.get("/api/auth/password-resets")).requests || [];
    } catch (error) {
      loadError = getErrorMessage2(error);
    }
    const userRows = users.map((user) => {
      const isSelf = user.id === state2.user?.id;
      const canModify = multi && manages && !isSelf && user.role !== "owner" && (user.role !== "steward" || state2.user?.role === "owner");
      const roles = canModify ? ["member", "admin", ...state2.user?.role === "owner" ? ["steward"] : []] : [user.role];
      const actions = canModify ? `<span class="admin-row-actions"><button type="button" class="btn btn-outline btn-sm" data-user-toggle="${esc2(user.id)}" data-user-disabled="${user.disabled ? "0" : "1"}">${user.disabled ? "\u542F\u7528" : "\u505C\u7528"}</button>${user.disabled ? `<button type="button" class="btn btn-outline btn-sm" data-user-disposition="${esc2(user.id)}">\u4E66\u7A3F\u5904\u7F6E\u2026</button><button type="button" class="link-btn danger" data-user-delete="${esc2(user.id)}">\u5220\u9664\u7528\u6237\u2026</button>` : ""}</span>` : "";
      return `<div class="admin-row"><span class="user-avatar">${esc2([...user.displayName || user.username || "\u4F5C"][0])}</span><div class="admin-row-main"><strong>${esc2(user.displayName || user.username || "\u672A\u547D\u540D")} ${isSelf ? "<small>\uFF08\u4F60\uFF09</small>" : ""}</strong><small>@${esc2(user.username || "\u2014")} \xB7 ${user.disabled ? "\u5DF2\u505C\u7528" : "\u6B63\u5E38"} \xB7 \u52A0\u5165\u4E8E ${esc2(fmtDateTime2(user.createdAt))}</small></div><select data-user-role="${esc2(user.id)}" aria-label="\u7528\u6237\u89D2\u8272" ${canModify ? "" : "disabled"}>${roles.map((role) => `<option value="${role}" ${user.role === role ? "selected" : ""}>${esc2(bookroomRoleLabel2(role))}</option>`).join("")}</select>${actions}</div>`;
    }).join("") || '<p class="empty-line">\u8FD8\u6CA1\u6709\u7528\u6237\u3002</p>';
    const inviteRows = invites.map((invite) => `<div class="admin-row"><div class="admin-row-main"><strong><code class="invite-code">${esc2(invite.code || invite.id)}</code></strong><small>\u89D2\u8272\uFF1A${invite.role === "admin" ? "\u7BA1\u7406\u5458" : "\u6210\u5458"} \xB7 \u5DF2\u7528 ${invite.uses || 0}/${invite.maxUses || 1} \xB7 ${invite.revokedAt ? "\u5DF2\u64A4\u9500" : invite.expiresAt ? `\u6709\u6548\u81F3 ${esc2(fmtDateTime2(invite.expiresAt))}` : "\u957F\u671F\u6709\u6548"}${invite.expired ? " \xB7 \u5DF2\u8FC7\u671F" : ""}</small></div><button type="button" class="link-btn danger" data-invite-revoke="${esc2(invite.id)}" ${invite.revokedAt ? "disabled" : ""}>\u64A4\u9500</button></div>`).join("") || '<p class="empty-line">\u8FD8\u6CA1\u6709\u9080\u8BF7\u7801\u3002\u521B\u5EFA\u4E00\u4E2A\uFF0C\u53D1\u7ED9\u4FE1\u4EFB\u7684\u4EBA\u3002</p>';
    const backupRows = backups.map((backup) => `<div class="admin-row"><div class="admin-row-main"><strong>${esc2(backup.filename || backup.id)}</strong><small>${esc2(backup.kind === "auto" ? "\u81EA\u52A8\u5907\u4EFD" : backup.kind === "pre-restore" ? "\u6062\u590D\u524D\u5FEB\u7167" : "\u624B\u52A8\u5907\u4EFD")} \xB7 ${esc2(fmtDateTime2(backup.createdAt))} \xB7 ${(Number(backup.size ?? backup.sizeBytes ?? 0) / 1024).toFixed(1)} KB${backup.reason ? ` \xB7 ${esc2(backup.reason)}` : ""}</small></div><span class="admin-row-actions"><a class="btn btn-outline btn-sm" href="/api/backups/${encodeURIComponent(backup.id)}/download" download>\u4E0B\u8F7D</a>${state2.user?.role === "owner" ? `<button type="button" class="btn btn-outline btn-sm" data-backup-verify="${esc2(backup.id)}">\u68C0\u67E5\u5907\u4EFD</button><button type="button" class="btn btn-outline btn-sm" data-backup-restore="${esc2(backup.id)}">\u6062\u590D</button>` : ""}<button type="button" class="link-btn danger" data-backup-delete="${esc2(backup.id)}">\u5220\u9664</button></span></div>`).join("") || '<p class="empty-line">\u8FD8\u6CA1\u6709\u5907\u4EFD\u3002\u70B9\u51FB\u300C\u7ACB\u5373\u5907\u4EFD\u300D\u4FDD\u5B58\u4E00\u4EFD\u5B8C\u6574\u5FEB\u7167\u3002</p>';
    const tabs = `<div class="pref-tabs admin-tabs">${[["users", "\u7528\u6237\u4E0E\u89D2\u8272"], ["invites", "\u9080\u8BF7\u4E0E\u6CE8\u518C"], ["backups", "\u5907\u4EFD\u4E0E\u6062\u590D"], ["library", "\u6574\u5E93\u5BFC\u5165\u5BFC\u51FA"]].map(([key, label]) => `<button type="button" role="tab" class="pref-tab ${active === key ? "is-active" : ""}" data-admin-tab="${key}">${label}</button>`).join("")}</div>`;
    let pane = "";
    if (active === "users") pane = `<div class="pref-section"><h3>\u4E66\u623F\u6210\u5458</h3><p class="hint-text">${multi ? "\u53EA\u6709\u4E3B\u4EBA\u53EF\u4EE5\u4EFB\u514D\u4E66\u623F\u4E3B\u7406\u3002\u4E66\u623F\u89D2\u8272\u4E0D\u6539\u53D8\u4EFB\u4F55\u4E66\u7A3F\u7684\u6240\u6709\u6743\u6216\u534F\u4F5C\u6743\u9650\u3002" : "\u5F53\u524D\u4E3A\u672C\u5730\u517C\u5BB9\u6A21\u5F0F\uFF1A\u53EA\u6709\u4F60\u4E00\u4E2A\u672C\u5730\u4F5C\u8005\u3002"}</p><div class="admin-list">${userRows}</div></div>${multi ? `<div class="pref-section"><h3>\u5BC6\u7801\u91CD\u7F6E\u7533\u8BF7</h3><p class="hint-text">\u8BF7\u901A\u8FC7\u539F\u6709\u53EF\u4FE1\u8054\u7CFB\u65B9\u5F0F\u6838\u5BF9\u7533\u8BF7\u4EBA\u672C\u4EBA\uFF0C\u518D\u5411\u672C\u4EBA\u7D22\u53D6\u6838\u5BF9\u7801\u3002\u6279\u51C6\u540E\u7531\u7533\u8BF7\u4EBA\u81EA\u5DF1\u8BBE\u7F6E\u65B0\u5BC6\u7801\u3002</p><div class="admin-list">${resets.map((r) => `<div class="admin-row"><div class="admin-row-main"><strong>${esc2(r.displayName || r.username)}</strong><small>@${esc2(r.username)} \xB7 ${r.status === "approved" ? "\u5DF2\u6279\u51C6" : "\u5F85\u5BA1\u6279"} \xB7 ${esc2(fmtDateTime2(r.createdAt))}</small></div>${r.status === "pending" ? `<button class="btn btn-outline btn-sm" type="button" data-reset-approve="${esc2(r.id)}">\u6838\u5BF9\u5E76\u6279\u51C6</button>` : ""}<button class="link-btn danger" type="button" data-reset-reject="${esc2(r.id)}">\u62D2\u7EDD</button></div>`).join("") || '<p class="empty-line">\u6682\u65E0\u5BC6\u7801\u91CD\u7F6E\u7533\u8BF7\u3002</p>'}</div></div>` : ""}`;
    else if (active === "invites") {
      const open = state2.bootstrap?.registrationOpen !== false;
      const newInvite = state2.extra.newInvite;
      pane = `<div class="pref-section"><h3>\u6CE8\u518C\u5F00\u5173</h3><div class="admin-toggle-row"><div><strong>${open ? "\u5141\u8BB8\u51ED\u9080\u8BF7\u7801\u6CE8\u518C" : "\u5DF2\u6682\u505C\u65B0\u6CE8\u518C"}</strong><p class="hint-text">\u5373\u4F7F\u5173\u95ED\uFF0C\u5DF2\u767B\u5F55\u7528\u6237\u4E0E\u5DF2\u6709\u9080\u8BF7\u4ECD\u53EF\u4F7F\u7528\uFF1B\u5173\u95ED\u540E\u65B0\u8D26\u53F7\u6CE8\u518C\u4F1A\u88AB\u62D2\u7EDD\u3002</p></div><button type="button" class="btn ${open ? "btn-outline" : "btn-primary"} btn-sm" data-admin-registration="${open ? "close" : "open"}">${open ? "\u6682\u505C\u65B0\u6CE8\u518C" : "\u91CD\u65B0\u5F00\u653E\u6CE8\u518C"}</button></div></div>
        <div class="pref-section"><h3>\u521B\u5EFA\u9080\u8BF7\u7801</h3><form id="invite-create-form" class="invite-form"><label class="field-label">\u89D2\u8272<select name="role"><option value="member">\u6210\u5458\uFF08\u53EF\u88AB\u6388\u4E88\u4E66\u7A3F\u6743\u9650\uFF09</option><option value="admin">\u7BA1\u7406\u5458\uFF08\u53EF\u7BA1\u7406\u4E66\u623F\uFF09</option></select></label><label class="field-label">\u6700\u591A\u4F7F\u7528\u6B21\u6570<input name="maxUses" type="number" min="1" max="100" value="1"></label><label class="field-label">\u6709\u6548\u5C0F\u65F6\u6570<input name="expiresInHours" type="number" min="0.1" step="0.1" value="72"></label><button type="submit" class="btn btn-primary btn-sm">\u751F\u6210\u9080\u8BF7\u7801</button></form>${newInvite ? `<div class="invite-result"><strong>\u65B0\u9080\u8BF7\u7801\u5DF2\u751F\u6210</strong><code class="invite-code">${esc2(newInvite.code)}</code><span class="hint-text">\u53EA\u5728\u8FD9\u91CC\u5B8C\u6574\u663E\u793A\u4E00\u6B21\uFF0C\u8BF7\u590D\u5236\u5E76\u53D1\u9001\u7ED9\u5BF9\u65B9\uFF1B\u5BF9\u65B9\u5728\u767B\u5F55\u9875\u300C\u7528\u9080\u8BF7\u7801\u6CE8\u518C\u300D\u8F93\u5165\u3002</span><button type="button" class="btn btn-outline btn-sm" data-invite-copy="${esc2(newInvite.code)}">\u590D\u5236\u9080\u8BF7\u7801</button></div>` : ""}</div>
        ${multi ? `<div class="pref-section"><h3>\u65E0\u9080\u8BF7\u7801\u6CE8\u518C\u7533\u8BF7</h3><p class="hint-text">\u5F00\u542F\u540E\uFF0C\u6CA1\u6709\u9080\u8BF7\u7801\u7684\u4EBA\u53EF\u63D0\u4EA4\u7533\u8BF7\uFF0C\u6279\u51C6\u524D\u4E0D\u80FD\u767B\u5F55\u3002\u6279\u51C6\u540E\u83B7\u5F97\u666E\u901A\u6210\u5458\u8D26\u53F7\u3002</p>${manages ? `<button class="btn btn-outline btn-sm" type="button" data-reg-settings>${state2.bootstrap?.registrationApplicationsOpen ? "\u5173\u95ED\u65E0\u9080\u8BF7\u7801\u7533\u8BF7" : "\u5F00\u542F\u65E0\u9080\u8BF7\u7801\u7533\u8BF7"}</button>` : ""}<div class="admin-list">${registrations.filter((r) => r.status === "pending").map((r) => `<div class="admin-row"><div class="admin-row-main"><strong>${esc2(r.displayName || r.username)}</strong><small>@${esc2(r.username)} \xB7 ${esc2(fmtDateTime2(r.createdAt))}</small></div><button class="btn btn-outline btn-sm" type="button" data-reg-id="${esc2(r.id)}" data-reg-decision="approve">\u6279\u51C6</button><button class="link-btn danger" type="button" data-reg-id="${esc2(r.id)}" data-reg-decision="reject">\u62D2\u7EDD</button></div>`).join("") || '<p class="empty-line">\u6682\u65E0\u5F85\u5BA1\u6279\u7684\u6CE8\u518C\u7533\u8BF7\u3002</p>'}</div></div>` : ""}
        <div class="pref-section"><h3>\u5DF2\u6709\u9080\u8BF7</h3><div class="admin-list invite-scroll" tabindex="0" aria-label="\u5DF2\u6709\u9080\u8BF7">${inviteRows}</div></div>`;
    } else if (active === "backups") {
      const info = state2.extra.backupInfo || {};
      const autoPolicy = !info.autoIntervalMs ? "\u81EA\u52A8\u5B9A\u65F6\u5907\u4EFD\u5DF2\u5173\u95ED\u3002" : info.autoIntervalHours ? `\u81EA\u52A8\u5907\u4EFD\u95F4\u9694\uFF1A\u6BCF ${info.autoIntervalHours} \u5C0F\u65F6\uFF0C\u4FDD\u7559\u6700\u8FD1 ${info.keepAuto ?? "\u82E5\u5E72"} \u4EFD\u81EA\u52A8\u5907\u4EFD\u3002` : `\u81EA\u52A8\u5907\u4EFD\u95F4\u9694\uFF1A\u6BCF ${Math.round(info.autoIntervalMs / 1e3)} \u79D2\uFF0C\u4FDD\u7559\u6700\u8FD1 ${info.keepAuto ?? "\u82E5\u5E72"} \u4EFD\u81EA\u52A8\u5907\u4EFD\u3002`;
      const autoState = info.autoIntervalMs ? `<p class="hint-text">\u81EA\u52A8\u5907\u4EFD\u72B6\u6001\uFF1A${info.lastAutoAt ? `\u4E0A\u6B21\u6210\u529F ${esc2(fmtDateTime2(info.lastAutoAt))}` : "\u5C1A\u65E0\u81EA\u52A8\u5907\u4EFD\u8BB0\u5F55"}${info.nextAutoAt ? ` \xB7 \u4E0B\u6B21\u68C0\u67E5 ${esc2(fmtDateTime2(info.nextAutoAt))}` : ""}\u3002\u53EA\u5728\u4E66\u7A3F\u5185\u5BB9\u6709\u53D8\u5316\u65F6\u65B0\u589E\u5907\u4EFD\uFF0C\u5185\u5BB9\u672A\u53D8\u4F1A\u8DF3\u8FC7\u3002</p>` : "";
      pane = `<div class="pref-section"><div class="admin-head-row"><div><h3>\u5B8C\u6574\u5907\u4EFD</h3><p class="hint-text">\u6BCF\u4EFD\u5907\u4EFD\u5305\u542B\u4E66\u7A3F\u3001\u5386\u53F2\u3001\u8D26\u53F7\uFF08\u5BC6\u7801\u54C8\u5E0C\uFF09\u3001\u534F\u4F5C\u72B6\u6001\u3001\u63D2\u4EF6\u6570\u636E\u4E0E\u8BBE\u7F6E\u3002${autoPolicy}</p>${autoState}</div><button type="button" class="btn btn-primary btn-sm" data-backup-now>\u7ACB\u5373\u5907\u4EFD</button></div>${info.lastError ? `<p class="error-text">\u4E0A\u6B21\u81EA\u52A8\u5907\u4EFD\u5931\u8D25\uFF1A${esc2(info.lastError)}</p>` : ""}<div class="admin-warning">\u6062\u590D\u5907\u4EFD\u4F1A\u66FF\u6362\u5F53\u524D\u5168\u90E8\u6570\u636E\uFF0C\u6240\u6709\u5728\u7EBF\u6210\u5458\u4F1A\u91CD\u65B0\u8F7D\u5165\u4E66\u7A3F\uFF1B\u6062\u590D\u524D\u7CFB\u7EDF\u4F1A\u81EA\u52A8\u518D\u4FDD\u5B58\u4E00\u4EFD\u5F53\u524D\u5FEB\u7167\u3002\u5EFA\u8BAE\u5148\u4E0B\u8F7D\u4E00\u4EFD\u5907\u4EFD\u5230\u5B89\u5168\u7684\u4F4D\u7F6E\u3002</div></div><div class="pref-section"><h3>\u5907\u4EFD\u8BB0\u5F55</h3><div class="admin-list">${backupRows}</div></div>`;
    } else pane = `<div class="pref-section"><h3>\u5BFC\u51FA\u6574\u5E93</h3><p class="hint-text">\u5BFC\u51FA\u4E3A\u4E00\u672C\u53EF\u8FC1\u79FB\u7684 JSON \u6587\u4EF6\uFF0C\u5305\u542B\u4E66\u7A3F\u3001\u7AE0\u8282\u3001\u5386\u53F2\u5FEB\u7167\u3001\u5927\u7EB2\u4E0E\u6807\u7B7E\uFF08\u4E0D\u5305\u542B\u8D26\u53F7\u5BC6\u7801\u4E0E\u63D2\u4EF6\u6570\u636E\uFF09\u3002\u9002\u5408\u8FC1\u79FB\u5230\u53E6\u4E00\u53F0\u670D\u52A1\u5668\u6216\u505A\u79BB\u7EBF\u7559\u6863\u3002</p><a class="btn btn-outline btn-sm" href="/api/library/export" download>\u4E0B\u8F7D\u6574\u5E93 JSON</a></div><div class="pref-section"><h3>\u5BFC\u5165\u6574\u5E93</h3><p class="hint-text">\u5BFC\u5165\u4F1A\u628A\u6587\u4EF6\u91CC\u7684\u4E66\u7A3F\u52A0\u5165\u5F53\u524D\u4E66\u623F\uFF0C\u5E76\u4E3A\u540C\u540D\u4E66\u7C4D\u81EA\u52A8\u52A0\u300C\uFF08\u5BFC\u5165\uFF09\u300D\u540E\u7F00\uFF0C\u4E0D\u4F1A\u8986\u76D6\u5DF2\u6709\u4E66\u7A3F\u3002\u8BF7\u53EA\u5BFC\u5165\u4F60\u81EA\u5DF1\u4FE1\u4EFB\u7684 JSON\u3002</p><button type="button" class="btn btn-primary btn-sm" data-library-import>\u9009\u62E9 JSON \u6587\u4EF6\u5E76\u5BFC\u5165</button></div>`;
    openModal2({ title: "\u4E66\u623F\u7BA1\u7406", wide: true, hideActions: true, body: `<div class="admin-shell">${tabs}<div class="admin-pane">${loadError ? `<p class="error-text">${esc2(loadError)}</p>` : ""}${pane}</div></div>` });
    els2.modalBody.onclick = async (event) => {
      const tabBtn = event.target.closest("[data-admin-tab]");
      if (tabBtn) {
        openAdminModal2(tabBtn.dataset.adminTab);
        return;
      }
      const dispositionBtn = event.target.closest("[data-user-disposition]");
      if (dispositionBtn) {
        const user = users.find((entry) => entry.id === dispositionBtn.dataset.userDisposition);
        if (user?.disabled) await openUserDispositionModal(user);
        return;
      }
      const deleteUserBtn = event.target.closest("[data-user-delete]");
      if (deleteUserBtn) {
        const user = users.find((entry) => entry.id === deleteUserBtn.dataset.userDelete);
        if (!user?.disabled) return;
        confirmDialog2({
          title: "\u6C38\u4E45\u5220\u9664\u7528\u6237",
          confirmLabel: "\u5220\u9664\u7528\u6237",
          message: `\u786E\u5B9A\u5220\u9664 @${user.username} \u5417\uFF1F\u8D26\u53F7\u548C\u767B\u5F55\u8BB0\u5F55\u5C06\u88AB\u5220\u9664\uFF0C\u6B64\u64CD\u4F5C\u65E0\u6CD5\u64A4\u9500\u3002\u4E66\u7A3F\u4E0E\u534F\u4F5C\u5386\u53F2\u4F1A\u4FDD\u7559\uFF1B\u5982\u679C\u8BE5\u7528\u6237\u4ECD\u62E5\u6709\u4E66\u7A3F\uFF0C\u9700\u5148\u8F6C\u8BA9\u4E66\u4E3B\u3002`,
          onConfirm: async () => {
            await api2.delete(`/api/auth/users/${encodeURIComponent(user.id)}`);
            notify2("\u7528\u6237\u5DF2\u5220\u9664\u3002");
            await openAdminModal2("users");
          }
        });
        return;
      }
      const regSetting = event.target.closest("[data-reg-settings]");
      if (regSetting) {
        busy2(regSetting, true);
        try {
          const { registrationApplicationsOpen } = await api2.put("/api/auth/registration-requests/settings", { open: !state2.bootstrap?.registrationApplicationsOpen });
          state2.bootstrap = { ...state2.bootstrap, registrationApplicationsOpen };
          await openAdminModal2("invites");
        } catch (error) {
          notify2(getErrorMessage2(error), { type: "error" });
        } finally {
          busy2(regSetting, false);
        }
        return;
      }
      const regDecision = event.target.closest("[data-reg-decision]");
      if (regDecision) {
        busy2(regDecision, true);
        try {
          await api2.patch(`/api/auth/registration-requests/${encodeURIComponent(regDecision.dataset.regId)}`, { decision: regDecision.dataset.regDecision });
          await openAdminModal2("invites");
        } catch (error) {
          notify2(getErrorMessage2(error), { type: "error" });
        } finally {
          busy2(regDecision, false);
        }
        return;
      }
      const resetApprove = event.target.closest("[data-reset-approve]");
      const resetReject = event.target.closest("[data-reset-reject]");
      if (resetApprove || resetReject) {
        const approving = Boolean(resetApprove);
        const resetId = resetApprove?.dataset.resetApprove || resetReject.dataset.resetReject;
        openModal2({ title: approving ? "\u6838\u5BF9\u5BC6\u7801\u91CD\u7F6E\u7533\u8BF7" : "\u62D2\u7EDD\u5BC6\u7801\u91CD\u7F6E\u7533\u8BF7", submitLabel: approving ? "\u6279\u51C6\u91CD\u7F6E" : "\u62D2\u7EDD\u7533\u8BF7", body: `${approving ? `<form id="reset-approval-form" class="form-stack"><small>\u7533\u8BF7\u7F16\u53F7\uFF1A${esc2(resetId)}</small><label class="field-label">\u7533\u8BF7\u4EBA\u63D0\u4F9B\u7684\u6838\u5BF9\u7801<input name="verificationCode" required maxlength="16" autocomplete="off" spellcheck="false"></label><label><input name="identityVerified" required type="checkbox"> \u6211\u5DF2\u901A\u8FC7\u539F\u6709\u53EF\u4FE1\u8054\u7CFB\u65B9\u5F0F\u786E\u8BA4\u662F\u8D26\u53F7\u672C\u4EBA</label></form>` : "<p>\u62D2\u7EDD\u540E\uFF0C\u6B64\u7533\u8BF7\u4E0D\u80FD\u7528\u6765\u8BBE\u7F6E\u65B0\u5BC6\u7801\u3002</p>"}<div class="form-error" hidden></div>`, onSubmit: async () => {
          const form = id2("reset-approval-form");
          if (approving && !form?.reportValidity()) return false;
          const values = approving ? new FormData(form) : null;
          await api2.patch(`/api/auth/password-resets/${encodeURIComponent(resetId)}`, approving ? { decision: "approve", verificationCode: values.get("verificationCode"), identityVerified: values.has("identityVerified") } : { decision: "reject" });
          await openAdminModal2("users");
          return false;
        } });
        return;
      }
      const regBtn = event.target.closest("[data-admin-registration]");
      if (regBtn) {
        try {
          const next = regBtn.dataset.adminRegistration === "open";
          const result = await api2.put("/api/auth/registration", { open: next });
          state2.bootstrap = { ...state2.bootstrap || {}, registrationOpen: result.registrationOpen ?? result.open ?? next };
          notify2(next ? "\u5DF2\u5F00\u653E\u9080\u8BF7\u7801\u6CE8\u518C\u3002" : "\u5DF2\u6682\u505C\u65B0\u6CE8\u518C\u3002");
          openAdminModal2("invites");
        } catch (error) {
          notify2(getErrorMessage2(error), { type: "error" });
        }
        return;
      }
      const revokeBtn = event.target.closest("[data-invite-revoke]");
      if (revokeBtn) {
        try {
          await api2.delete(`/api/auth/invites/${encodeURIComponent(revokeBtn.dataset.inviteRevoke)}`);
          notify2("\u9080\u8BF7\u7801\u5DF2\u64A4\u9500\u3002");
          openAdminModal2("invites");
        } catch (error) {
          notify2(getErrorMessage2(error), { type: "error" });
        }
        return;
      }
      const copyBtn = event.target.closest("[data-invite-copy]");
      if (copyBtn) {
        try {
          await navigator.clipboard.writeText(copyBtn.dataset.inviteCopy);
          notify2("\u9080\u8BF7\u7801\u5DF2\u590D\u5236\u3002");
        } catch {
          notify2("\u590D\u5236\u5931\u8D25\uFF0C\u8BF7\u624B\u52A8\u9009\u4E2D\u9080\u8BF7\u7801\u590D\u5236\u3002", { type: "error" });
        }
        return;
      }
      const backupNow = event.target.closest("[data-backup-now]");
      if (backupNow) {
        busy2(backupNow, true);
        try {
          const result = await api2.post("/api/backups", { reason: "manual" });
          state2.extra.newInvite = null;
          notify2(`\u5DF2\u521B\u5EFA\u5907\u4EFD${result.backup?.filename ? `\uFF1A${result.backup.filename}` : ""}\u3002`);
          await openAdminModal2("backups");
        } catch (error) {
          notify2(getErrorMessage2(error), { type: "error" });
          busy2(backupNow, false);
        }
        return;
      }
      const backupVerify = event.target.closest("[data-backup-verify]");
      if (backupVerify) {
        busy2(backupVerify, true);
        try {
          const result = await api2.post(`/api/backups/${encodeURIComponent(backupVerify.dataset.backupVerify)}/verify`, {});
          notify2(`\u5907\u4EFD\u68C0\u67E5\u901A\u8FC7\uFF1A${result.fileCount} \u4E2A\u6587\u4EF6\uFF0C\u672A\u6267\u884C\u6062\u590D\u3002`, { type: "success" });
        } catch (error) {
          notify2(`\u5907\u4EFD\u68C0\u67E5\u672A\u901A\u8FC7\uFF1A${getErrorMessage2(error)}`, { type: "error" });
        } finally {
          busy2(backupVerify, false);
        }
        return;
      }
      const backupDelete = event.target.closest("[data-backup-delete]");
      if (backupDelete) {
        confirmDialog2({ title: "\u5220\u9664\u5907\u4EFD", message: "\u5220\u9664\u540E\u8FD9\u4EFD\u5907\u4EFD\u65E0\u6CD5\u6062\u590D\uFF1B\u73B0\u6709\u4E66\u7A3F\u4E0D\u4F1A\u53D7\u5F71\u54CD\u3002", confirmLabel: "\u5220\u9664\u5907\u4EFD", onConfirm: async () => {
          await api2.delete(`/api/backups/${encodeURIComponent(backupDelete.dataset.backupDelete)}`);
          notify2("\u5907\u4EFD\u5DF2\u5220\u9664\u3002");
          openAdminModal2("backups");
          return false;
        } });
        return;
      }
      const backupRestore = event.target.closest("[data-backup-restore]");
      if (backupRestore) {
        confirmDialog2({ title: "\u4ECE\u5907\u4EFD\u6062\u590D\u5168\u90E8\u6570\u636E", message: "\u8FD9\u4F1A\u7528\u6240\u9009\u5907\u4EFD\u66FF\u6362\u670D\u52A1\u5668\u5F53\u524D\u7684\u5168\u90E8\u4E66\u7A3F\u3001\u5386\u53F2\u4E0E\u8BBE\u7F6E\uFF0C\u6240\u6709\u5728\u7EBF\u6210\u5458\u90FD\u4F1A\u91CD\u65B0\u8F7D\u5165\u3002\u6062\u590D\u524D\u4F1A\u81EA\u52A8\u4E3A\u5F53\u524D\u72B6\u6001\u518D\u4FDD\u5B58\u4E00\u4EFD\u5FEB\u7167\u3002\u786E\u5B9A\u7EE7\u7EED\u5417\uFF1F", confirmLabel: "\u6062\u590D\u8FD9\u4EFD\u5907\u4EFD", onConfirm: async () => {
          notify2("\u6B63\u5728\u6062\u590D\u5907\u4EFD\uFF0C\u8BF7\u7A0D\u5019\u2026", { type: "info" });
          try {
            await api2.post(`/api/backups/${encodeURIComponent(backupRestore.dataset.backupRestore)}/restore`, {});
            closeModal2();
            notify2("\u5907\u4EFD\u5DF2\u6062\u590D\uFF0C\u6B63\u5728\u91CD\u65B0\u8F7D\u5165\u4E66\u7A3F\u2026");
            await hardReloadLibrary2({ reloadPreferences: true });
          } catch (error) {
            notify2(getErrorMessage2(error), { type: "error" });
          }
          return false;
        } });
        return;
      }
      if (event.target.closest("[data-library-import]")) {
        closeModal2();
        els2.fileInput.value = "";
        els2.fileInput.click();
      }
    };
    els2.modalBody.onchange = async (event) => {
      const roleSelect = event.target.closest("[data-user-role]");
      if (roleSelect) {
        try {
          await api2.patch(`/api/auth/users/${encodeURIComponent(roleSelect.dataset.userRole)}`, { role: roleSelect.value });
          notify2("\u7528\u6237\u89D2\u8272\u5DF2\u66F4\u65B0\u3002");
          await openAdminModal2("users");
        } catch (error) {
          notify2(getErrorMessage2(error), { type: "error" });
          await openAdminModal2("users");
        }
      }
    };
    els2.modalBody.onsubmit = async (event) => {
      if (event.target.id !== "invite-create-form") return;
      event.preventDefault();
      const form = event.target;
      const button = $2("button[type=submit]", form);
      busy2(button, true);
      try {
        const data = formToObject2(form);
        const result = await api2.post("/api/auth/invites", { role: data.role, maxUses: Number(data.maxUses), expiresInHours: Number(data.expiresInHours) });
        state2.extra.newInvite = result.invite;
        notify2("\u9080\u8BF7\u7801\u5DF2\u751F\u6210\u3002");
        await openAdminModal2("invites");
      } catch (error) {
        notify2(getErrorMessage2(error), { type: "error" });
        busy2(button, false);
      }
    };
    els2.modalBody.querySelectorAll("[data-user-toggle]").forEach((button) => button.addEventListener("click", async () => {
      busy2(button, true);
      try {
        await api2.patch(`/api/auth/users/${encodeURIComponent(button.dataset.userToggle)}`, { disabled: button.dataset.userDisabled === "1" });
        notify2(button.dataset.userDisabled === "1" ? "\u7528\u6237\u5DF2\u505C\u7528\u3002" : "\u7528\u6237\u5DF2\u91CD\u65B0\u542F\u7528\u3002");
        await openAdminModal2("users");
      } catch (error) {
        notify2(getErrorMessage2(error), { type: "error" });
        busy2(button, false);
      }
    }));
  }
  return { openAdminModal: openAdminModal2, openUserDispositionModal };
}

// public/src/writing-tools.mjs
var AUTO_HEADING_RE = /^(?:[ \t\u3000]*)(?:(?:第[零一二三四五六七八九十百千万两〇0-9]{1,9}[章节回卷节集部话])(?:[\s：:·—\-、.，,].{0,80})?|(?:序章|楔子|引子|前言|尾声|终章|后记|番外(?:\s*[一二三四五六七八九十0-9]*)?)(?:[\s：:·—\-].{0,60})?|(?:Chapter|Prologue|Epilogue)\s*[0-9IVXLC]*(?:[\s：:.\-].{0,80})?)[ \t\u3000]*$/i;
var MD_HEADING_RE = /^#{1,2}\s+(.+?)\s*#*\s*$/;
var MAX_IMPORT_CHAPTERS = 500;
function countDraftWords(text) {
  const s = String(text || "");
  const cjk = (s.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g) || []).length;
  const latin = (s.replace(/[\u4e00-\u9fff\u3400-\u4dbf]/g, " ").match(/[A-Za-z0-9_]+/g) || []).length;
  return cjk + latin;
}
function normalizeNewlines(raw) {
  return String(raw || "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
}
function cleanTitle(line, fallback) {
  const cleaned = String(line || "").replace(/^#{1,6}\s+/, "").replace(/\s*#+\s*$/, "").trim().slice(0, 120);
  return cleaned || fallback;
}
function splitManuscriptIntoChapters(rawText, { mode = "auto", customPattern = "", defaultTitle = "\u5BFC\u5165\u7AE0\u8282" } = {}) {
  const text = normalizeNewlines(rawText);
  if (!text.trim()) return { chapters: [], warning: "\u6587\u4EF6\u5185\u5BB9\u4E3A\u7A7A\u3002" };
  const fallbackTitle = cleanTitle(defaultTitle, "\u5BFC\u5165\u7AE0\u8282");
  if (mode === "single") {
    const content = text.trim();
    return { chapters: [{ title: fallbackTitle, content, wordCount: countDraftWords(content) }], warning: "" };
  }
  let customRe = null;
  if (mode === "regex") {
    const pattern2 = String(customPattern || "").trim();
    if (!pattern2) return { chapters: [], warning: "\u8BF7\u8F93\u5165\u7528\u4E8E\u8BC6\u522B\u7AE0\u8282\u6807\u9898\u7684\u6B63\u5219\u8868\u8FBE\u5F0F\u3002" };
    try {
      customRe = new RegExp(pattern2, "i");
    } catch (error) {
      return { chapters: [], warning: `\u6B63\u5219\u8868\u8FBE\u5F0F\u65E0\u6548\uFF1A${error.message}` };
    }
  }
  const lines = text.split("\n");
  const buildFromIndices = (matches) => {
    if (!matches.length) {
      const content = text.trim();
      return { chapters: [{ title: fallbackTitle, content, wordCount: countDraftWords(content) }], warning: "\u672A\u68C0\u6D4B\u5230\u7AE0\u8282\u6807\u9898\uFF0C\u5DF2\u5408\u5E76\u4E3A\u5355\u7AE0\u3002" };
    }
    const chapters = [];
    const preface = lines.slice(0, matches[0].line).join("\n").trim();
    if (preface) {
      chapters.push({ title: "\u5E8F\u8A00", content: preface, wordCount: countDraftWords(preface) });
    }
    for (let i = 0; i < matches.length; i += 1) {
      const start = matches[i].line + 1;
      const end = i + 1 < matches.length ? matches[i + 1].line : lines.length;
      const title = cleanTitle(matches[i].title, `\u7B2C ${chapters.length + 1} \u7AE0`);
      const content = lines.slice(start, end).join("\n").trim();
      chapters.push({ title, content, wordCount: countDraftWords(content) });
    }
    if (chapters.length > MAX_IMPORT_CHAPTERS) {
      return {
        chapters: chapters.slice(0, MAX_IMPORT_CHAPTERS),
        warning: `\u68C0\u6D4B\u5230 ${chapters.length} \u7AE0\uFF0C\u5DF2\u622A\u53D6\u524D ${MAX_IMPORT_CHAPTERS} \u7AE0\u3002`
      };
    }
    return { chapters, warning: "" };
  };
  const scan = (matcher, respectFences = false) => {
    const hits = [];
    let inFence = false;
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (respectFences && /^\s*(```|~~~)/.test(line)) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      const title = matcher(line);
      if (title != null) hits.push({ line: i, title });
    }
    return hits;
  };
  if (mode === "markdown") {
    const hits = scan((line) => {
      const m = line.match(MD_HEADING_RE);
      return m ? m[1] : null;
    }, true);
    return buildFromIndices(hits);
  }
  if (mode === "regex") {
    const hits = scan((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.length > 140) return null;
      return customRe.test(trimmed) ? trimmed : null;
    }, false);
    return buildFromIndices(hits);
  }
  const autoHits = scan((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.length > 100) return null;
    return AUTO_HEADING_RE.test(trimmed) ? trimmed : null;
  }, true);
  if (autoHits.length) return buildFromIndices(autoHits);
  const mdHits = scan((line) => {
    const m = line.match(MD_HEADING_RE);
    return m ? m[1] : null;
  }, true);
  return buildFromIndices(mdHits);
}
function fixChinesePunctuationLine(line) {
  return line.replace(/\.{6}/g, "\u2026\u2026").replace(/\.{3}/g, "\u2026\u2026").replace(/--+/g, "\u2014\u2014");
}
function typesetChineseText(rawText, { docType = "plain", indent = true, normalizeBlankLines = true, fixPunctuation = false } = {}) {
  const original = String(rawText ?? "");
  const normalized = normalizeNewlines(original);
  const lines = normalized.split("\n");
  const out = [];
  let inFence = false;
  let blankRun = 0;
  for (let i = 0; i < lines.length; i += 1) {
    let line = lines[i].replace(/[ \t\u3000]+$/g, "");
    if (docType === "markdown" && /^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      blankRun = 0;
      out.push(line);
      continue;
    }
    if (inFence) {
      out.push(lines[i]);
      continue;
    }
    if (!line.trim()) {
      blankRun += 1;
      if (!normalizeBlankLines || blankRun <= 1) out.push("");
      continue;
    }
    blankRun = 0;
    if (docType === "markdown") {
      const isStructural = /^\s*(?:#{1,6}\s|>\s?|[-*+]\s|\d+\.\s|[-*_]{3,}\s*$|\|)/.test(line);
      if (!isStructural && fixPunctuation) line = fixChinesePunctuationLine(line);
      out.push(line);
    } else {
      let body = line.replace(/^[ \t\u3000]+/g, "");
      if (fixPunctuation) body = fixChinesePunctuationLine(body);
      out.push(indent ? `\u3000\u3000${body}` : body);
    }
  }
  while (out.length && out[0] === "") out.shift();
  while (out.length && out[out.length - 1] === "") out.pop();
  const text = out.join("\n");
  return {
    text,
    changed: text !== original
  };
}

// public/src/writing-modals.mjs
function createWritingModals({
  api: api2,
  state: state2,
  els: els2,
  id: id2,
  esc: esc2,
  notify: notify2,
  getErrorMessage: getErrorMessage2,
  canEdit: canEdit2,
  openModal: openModal2,
  setModalError: setModalError2,
  refreshLibrary: refreshLibrary2,
  openChapter: openChapter2
}) {
  async function openBookPluginAccessModal2(bookId) {
    const book = state2.books.find((item) => item.id === bookId);
    if (!book) return;
    let data;
    try {
      data = await api2.get(`/api/books/${encodeURIComponent(bookId)}/plugin-access`);
    } catch (error) {
      if (error?.status === 404) await refreshLibrary2({ keepEditor: true });
      notify2(getErrorMessage2(error), { type: "error" });
      return;
    }
    const grants = Array.isArray(data?.grants) ? data.grants : [];
    const byId = new Map(grants.map((grant) => [String(grant.pluginId), grant]));
    const known = state2.plugins.filter((plugin) => plugin.capabilities?.manuscripts === true);
    const knownIds = new Set(known.map((plugin) => plugin.id));
    const entries = [
      ...known.map((plugin) => ({ id: plugin.id, name: plugin.name || plugin.id, status: plugin.enabled ? "" : "\u5DF2\u505C\u7528" })),
      ...grants.filter((grant) => !knownIds.has(String(grant.pluginId))).map((grant) => ({ id: String(grant.pluginId), name: String(grant.pluginId), status: "\u672A\u52A0\u8F7D" }))
    ];
    const chapters = (book.chapters || []).filter((chapter) => !chapter.trashedAt);
    const validChapterIds = new Set(chapters.map((chapter) => chapter.id));
    const choices = entries.map((entry) => {
      const grant = byId.get(entry.id) || {};
      const audience = grant.audience === "members" ? "members" : "self";
      const access = ["metadata", "preview", "read"].includes(grant.access) ? grant.access : "";
      const selectedSet = new Set((Array.isArray(grant.chapterIds) ? grant.chapterIds : []).filter((chapterId) => validChapterIds.has(chapterId)));
      const needsChapters = access === "preview" || access === "read";
      const chapterList = chapters.length ? chapters.map((chapter, index) => `<label class="plugin-access-chapter"><input type="checkbox" data-plugin-access-chapter="${esc2(entry.id)}" value="${esc2(chapter.id)}" ${selectedSet.has(chapter.id) ? "checked" : ""}><span>${index + 1}. ${esc2(chapter.title || "\u672A\u547D\u540D\u7AE0\u8282")}</span></label>`).join("") : '<p class="hint-text">\u5F53\u524D\u4E66\u7A3F\u8FD8\u6CA1\u6709\u53EF\u9009\u7AE0\u8282\uFF0C\u8BF7\u5148\u521B\u5EFA\u7AE0\u8282\u6216\u9009\u62E9\u300C\u4EC5\u4E66\u7C4D/\u7AE0\u8282\u5143\u6570\u636E\u300D\u3002</p>';
      return `<fieldset class="plugin-access-row" data-plugin-access-item="${esc2(entry.id)}"><legend>${esc2(entry.name)} <small>${esc2(entry.id)}${entry.status ? ` \xB7 ${esc2(entry.status)}` : ""}</small></legend><label class="field-label">\u53EF\u8BBF\u95EE\u8303\u56F4<select name="audience" data-plugin-access-audience="${esc2(entry.id)}"><option value="self" ${audience === "self" ? "selected" : ""}>\u4EC5\u6211\uFF08\u4E66\u4E3B\uFF09</option><option value="members" ${audience === "members" ? "selected" : ""}>\u672C\u4E66\u534F\u4F5C\u6210\u5458</option></select></label><label class="field-label">\u8BBF\u95EE\u7EA7\u522B<select name="access" data-plugin-access-level="${esc2(entry.id)}"><option value="" ${!access ? "selected" : ""}>\u62D2\u7EDD\u8BBF\u95EE</option><option value="metadata" ${access === "metadata" ? "selected" : ""}>\u4EC5\u4E66\u7C4D/\u7AE0\u8282\u5143\u6570\u636E</option><option value="preview" ${access === "preview" ? "selected" : ""}>\u6B63\u6587\u6458\u8981\u9884\u89C8\uFF08\u9700\u9009\u7AE0\u8282\uFF09</option><option value="read" ${access === "read" ? "selected" : ""}>\u8BFB\u53D6\u5B8C\u6574\u6B63\u6587\uFF08\u9700\u9009\u7AE0\u8282\uFF09</option></select></label><div class="plugin-access-chapters" data-plugin-access-chapters="${esc2(entry.id)}" ${needsChapters ? "" : "hidden"}><div class="plugin-access-chapters-head"><span data-plugin-access-count="${esc2(entry.id)}">\u5DF2\u9009 ${selectedSet.size} / ${chapters.length} \u7AE0</span>${chapters.length ? `<span class="plugin-access-chapter-btns"><button type="button" class="link-btn" data-plugin-chapters-all="${esc2(entry.id)}">\u5168\u9009</button><button type="button" class="link-btn" data-plugin-chapters-none="${esc2(entry.id)}">\u6E05\u7A7A</button></span>` : ""}</div><div class="plugin-access-chapter-list">${chapterList}</div><p class="hint-text">\u65B0\u589E\u7AE0\u8282\u4E0D\u4F1A\u81EA\u52A8\u83B7\u5F97\u6388\u6743\uFF1B\u6BCF\u6761\u6388\u6743\u6700\u591A\u9009\u62E9 500 \u4E2A\u7AE0\u8282\u3002</p></div></fieldset>`;
    }).join("");
    let revokeConfirmed = false;
    const resetConfirm = () => {
      revokeConfirmed = false;
      const warn = els2.modalBody.querySelector("[data-plugin-access-warn]");
      if (warn) {
        warn.hidden = true;
        warn.textContent = "";
      }
      const submitBtn = els2.modalActions.querySelector("[data-modal-submit]");
      if (submitBtn) submitBtn.textContent = "\u4FDD\u5B58\u6388\u6743";
      setModalError2("");
    };
    const updateCount = (pluginId) => {
      const count = els2.modalBody.querySelectorAll(`[data-plugin-access-chapter="${CSS.escape(pluginId)}"]:checked`).length;
      const badge = els2.modalBody.querySelector(`[data-plugin-access-count="${CSS.escape(pluginId)}"]`);
      if (badge) badge.textContent = `\u5DF2\u9009 ${count} / ${chapters.length} \u7AE0`;
    };
    openModal2({
      title: `\u63D2\u4EF6\u8BBF\u95EE\u6388\u6743 \xB7 ${book.title || "\u672A\u547D\u540D\u4E66\u7C4D"}`,
      wide: true,
      submitLabel: "\u4FDD\u5B58\u6388\u6743",
      body: `${choices || '<p class="empty-line">\u5F53\u524D\u6CA1\u6709\u53EF\u6388\u6743\u7684\u63D2\u4EF6\u3002\u8BF7\u5728\u63D2\u4EF6\u6E05\u5355\u4E2D\u5B89\u88C5\u6216\u542F\u7528\uFF0C\u5E76\u5728 plugin.json \u58F0\u660E manuscriptAccess: true\u3002</p>'}<p class="hint-text">\u9ED8\u8BA4\u62D2\u7EDD\u8BBF\u95EE\u3002\u672A\u4FEE\u6539\u7684\u5DF2\u6709\u6388\u6743\uFF08\u542B\u5DF2\u505C\u7528\u63D2\u4EF6\uFF09\u4F1A\u4FDD\u7559\uFF1B\u6539\u4E3A\u300C\u62D2\u7EDD\u8BBF\u95EE\u300D\u53EF\u64A4\u9500\u6388\u6743\u3002</p><div class="admin-warning" data-plugin-access-warn hidden></div><div class="form-error" hidden></div>`,
      onSubmit: async () => {
        setModalError2("");
        const out = [];
        const revokedNames = [];
        for (const entry of entries) {
          const access = els2.modalBody.querySelector(`[data-plugin-access-level="${CSS.escape(entry.id)}"]`)?.value || "";
          if (!access) {
            if (byId.has(entry.id)) revokedNames.push(entry.name);
            continue;
          }
          const audience = els2.modalBody.querySelector(`[data-plugin-access-audience="${CSS.escape(entry.id)}"]`)?.value === "members" ? "members" : "self";
          const needsChapters = access === "preview" || access === "read";
          const chapterIds = needsChapters ? [...els2.modalBody.querySelectorAll(`[data-plugin-access-chapter="${CSS.escape(entry.id)}"]:checked`)].map((input) => input.value) : [];
          if (needsChapters && chapterIds.length === 0) {
            setModalError2(`\u8BF7\u4E3A\u300C${entry.name}\u300D\u81F3\u5C11\u52FE\u9009 1 \u4E2A\u7AE0\u8282\uFF0C\u6216\u5C06\u8BBF\u95EE\u7EA7\u522B\u6539\u4E3A\u300C\u4EC5\u4E66\u7C4D/\u7AE0\u8282\u5143\u6570\u636E\u300D/\u300C\u62D2\u7EDD\u8BBF\u95EE\u300D\u3002`);
            return false;
          }
          if (chapterIds.length > 500) {
            setModalError2(`\u300C${entry.name}\u300D\u9009\u62E9\u7684\u7AE0\u8282\u6570\u8D85\u8FC7 500 \u7AE0\u4E0A\u9650\u3002`);
            return false;
          }
          out.push({ pluginId: entry.id, audience, access, chapterIds });
        }
        if (revokedNames.length > 0 && !revokeConfirmed) {
          revokeConfirmed = true;
          const warn = els2.modalBody.querySelector("[data-plugin-access-warn]");
          if (warn) {
            warn.textContent = `\u5373\u5C06\u64A4\u9500\u300C${revokedNames.join("\u3001")}\u300D\u7684\u4E66\u7A3F\u8BBF\u95EE\u6388\u6743\uFF08\u64A4\u9500\u540E\u5BF9\u540E\u7EED\u8BFB\u53D6\u7ACB\u5373\u751F\u6548\uFF0C\u4E0D\u4F1A\u8FFD\u56DE\u5DF2\u9001\u8FBE\u7684\u5185\u5BB9\uFF09\u3002\u8BF7\u518D\u6B21\u70B9\u51FB\u300C\u786E\u8BA4\u4FDD\u5B58\u6388\u6743\u300D\u7EE7\u7EED\u3002`;
            warn.hidden = false;
          }
          const submitBtn = els2.modalActions.querySelector("[data-modal-submit]");
          if (submitBtn) submitBtn.textContent = "\u786E\u8BA4\u4FDD\u5B58\u6388\u6743";
          return false;
        }
        try {
          await api2.put(`/api/books/${encodeURIComponent(bookId)}/plugin-access`, { grants: out });
        } catch (error) {
          if (error?.status === 404) await refreshLibrary2({ keepEditor: true });
          throw error;
        }
        notify2("\u63D2\u4EF6\u8BBF\u95EE\u6388\u6743\u5DF2\u4FDD\u5B58\u3002");
      }
    });
    els2.modalBody.onchange = (event) => {
      const levelSelect = event.target.closest("[data-plugin-access-level]");
      if (levelSelect) {
        const pluginId = levelSelect.dataset.pluginAccessLevel;
        const box = els2.modalBody.querySelector(`[data-plugin-access-chapters="${CSS.escape(pluginId)}"]`);
        if (box) box.hidden = !(levelSelect.value === "preview" || levelSelect.value === "read");
        resetConfirm();
        return;
      }
      const chapterInput = event.target.closest("[data-plugin-access-chapter]");
      if (chapterInput) {
        updateCount(chapterInput.dataset.pluginAccessChapter);
        resetConfirm();
        return;
      }
      if (event.target.closest("[data-plugin-access-audience]")) resetConfirm();
    };
    els2.modalBody.onclick = (event) => {
      const allBtn = event.target.closest("[data-plugin-chapters-all]");
      const noneBtn = event.target.closest("[data-plugin-chapters-none]");
      if (!allBtn && !noneBtn) return;
      const pluginId = allBtn ? allBtn.dataset.pluginChaptersAll : noneBtn.dataset.pluginChaptersNone;
      const checked = Boolean(allBtn);
      const inputs = [...els2.modalBody.querySelectorAll(`[data-plugin-access-chapter="${CSS.escape(pluginId)}"]`)];
      inputs.forEach((input, idx) => {
        input.checked = checked && idx < 500;
      });
      updateCount(pluginId);
      resetConfirm();
    };
  }
  function openTypesetModal2() {
    if (!state2.chapter || !state2.editorRuntime) {
      notify2("\u8BF7\u5148\u6253\u5F00\u4E00\u4E2A\u7AE0\u8282\u3002");
      return;
    }
    if (!canEdit2() || state2.editorReadOnly) {
      notify2("\u5F53\u524D\u7AE0\u8282\u4E3A\u53EA\u8BFB\u72B6\u6001\uFF0C\u4E0D\u80FD\u6392\u7248\u3002", { type: "error" });
      return;
    }
    const docType = state2.chapter.docType || "markdown";
    if (docType === "rich") {
      notify2("\u5BCC\u6587\u672C\u7AE0\u8282\u4FDD\u7559\u53EF\u89C6\u5316\u6392\u7248\uFF0C\u8BF7\u4F7F\u7528\u5BCC\u6587\u672C\u5DE5\u5177\u680F\u8C03\u6574\u683C\u5F0F\u3002", { type: "info" });
      return;
    }
    const isPlain = docType === "plain";
    openModal2({
      title: `\u4E2D\u6587\u4E00\u952E\u6392\u7248 \xB7 ${state2.chapter.title || "\u5F53\u524D\u7AE0\u8282"}`,
      submitLabel: "\u5E94\u7528\u6392\u7248",
      body: `<form id="typeset-form" class="form-stack">
        <p class="hint-text">\u6574\u7406\u5F53\u524D${isPlain ? "\u7EAF\u6587\u672C" : " Markdown "}\u7AE0\u8282\u7684\u6BB5\u843D\u4E0E\u7A7A\u884C\uFF1B\u652F\u6301\u6309 <kbd>Ctrl+Z</kbd> \u4E00\u952E\u64A4\u9500\u3002</p>
        ${isPlain ? '<label class="disposition-book-row"><input type="checkbox" name="indent" checked><span>\u6BB5\u9996\u81EA\u52A8\u52A0\u4E24\u4E2A\u5168\u89D2\u7A7A\u683C\uFF08\u3000\u3000\uFF09</span></label>' : '<p class="hint-text">Markdown \u6A21\u5F0F\u4F1A\u81EA\u52A8\u4FDD\u62A4\u4EE3\u7801\u5757\u3001\u6807\u9898\u3001\u5F15\u7528\u548C\u5217\u8868\u7ED3\u6784\u3002</p>'}
        <label class="disposition-book-row"><input type="checkbox" name="normalizeBlankLines" checked><span>\u6E05\u7406\u884C\u5C3E\u591A\u4F59\u7A7A\u683C\uFF0C\u5E76\u5C06\u8FDE\u7EED\u7A7A\u884C\u5408\u5E76\u4E3A\u5355\u4E2A\u7A7A\u884C</span></label>
        <label class="disposition-book-row"><input type="checkbox" name="fixPunctuation"><span>\u6807\u70B9\u89C4\u8303\uFF08<code>...</code> \u2192 <code>\u2026\u2026</code>\uFF0C<code>--</code> \u2192 <code>\u2014\u2014</code>\uFF09</span></label>
        <div class="form-error" hidden></div>
      </form>`,
      onSubmit: async () => {
        const form = id2("typeset-form");
        const currentText = state2.editorRuntime?.getDocumentText?.() ?? "";
        const result = typesetChineseText(currentText, {
          docType,
          indent: isPlain && Boolean(form?.querySelector('[name="indent"]')?.checked),
          normalizeBlankLines: Boolean(form?.querySelector('[name="normalizeBlankLines"]')?.checked),
          fixPunctuation: Boolean(form?.querySelector('[name="fixPunctuation"]')?.checked)
        });
        if (!result.changed) {
          notify2("\u5F53\u524D\u7AE0\u8282\u6392\u7248\u5DF2\u7ECF\u5F88\u6574\u6D01\uFF0C\u65E0\u9700\u6539\u52A8\u3002");
          return;
        }
        state2.editorRuntime.replaceDocumentText(result.text);
        notify2("\u5DF2\u5B8C\u6210\u4E00\u952E\u6392\u7248\uFF08\u53EF\u6309 Ctrl+Z \u64A4\u9500\uFF09\u3002");
      }
    });
  }
  function openImportManuscriptModal2(bookId) {
    const book = state2.books.find((item) => item.id === bookId);
    if (!book) return;
    if (!["owner", "editor"].includes(book.role)) {
      notify2("\u53EA\u6709\u4E66\u4E3B\u548C\u7F16\u8F91\u8005\u53EF\u4EE5\u5BFC\u5165\u6587\u7A3F\u3002", { type: "error" });
      return;
    }
    let rawText = "";
    let fileName = "";
    let parsed = { chapters: [], warning: "" };
    const defaultDocType = book.defaultDocType === "plain" ? "plain" : "markdown";
    const volumes = (book.volumes || []).map((v) => `<option value="${esc2(v.id)}">${esc2(v.title)}</option>`).join("");
    openModal2({
      title: `\u5BFC\u5165\u6587\u7A3F\uFF08\u81EA\u52A8\u5206\u7AE0\uFF09 \xB7 ${book.title || "\u672A\u547D\u540D\u4E66\u7C4D"}`,
      wide: true,
      submitLabel: "\u5F00\u59CB\u5BFC\u5165",
      body: `<form id="import-manuscript-form" class="form-stack">
        <p class="hint-text">\u9009\u62E9\u672C\u5730 <code>.txt</code> \u6216 <code>.md</code> \u6587\u7A3F\uFF0C\u81EA\u52A8\u8BC6\u522B\u7AE0\u56DE\u6807\u9898\u5E76\u6279\u91CF\u521B\u5EFA\u7AE0\u8282\uFF08\u5355\u6B21\u6700\u591A 500 \u7AE0\uFF09\u3002</p>
        <label class="field-label">\u9009\u62E9\u6587\u7A3F\u6587\u4EF6<input type="file" name="file" accept=".txt,.md,.markdown,text/plain,text/markdown" required></label>
        <div class="plugin-access-row" style="margin:0">
          <label class="field-label">\u5206\u7AE0\u65B9\u5F0F<select name="mode">
            <option value="auto" selected>\u667A\u80FD\u8BC6\u522B\uFF08\u7B2CX\u7AE0/\u56DE/\u8282\u3001\u5E8F\u7AE0\u3001Chapter \u7B49\uFF09</option>
            <option value="markdown">\u6309 Markdown \u4E00/\u4E8C\u7EA7\u6807\u9898\uFF08# / ##\uFF09</option>
            <option value="single">\u6574\u7BC7\u5408\u5E76\u4E3A\u5355\u4E2A\u7AE0\u8282</option>
            <option value="regex">\u81EA\u5B9A\u4E49\u6807\u9898\u6B63\u5219</option>
          </select></label>
          <label class="field-label">\u7AE0\u8282\u683C\u5F0F<select name="docType">
            <option value="plain" ${defaultDocType === "plain" ? "selected" : ""}>\u7EAF\u6587\u672C</option>
            <option value="markdown" ${defaultDocType === "markdown" ? "selected" : ""}>Markdown</option>
          </select></label>
          <label class="field-label" data-import-regex-wrap hidden style="grid-column:1 / -1">\u81EA\u5B9A\u4E49\u6B63\u5219\uFF08\u5339\u914D\u6574\u884C\u4F5C\u4E3A\u7AE0\u8282\u6807\u9898\uFF09<input type="text" name="customPattern" placeholder="\u4F8B\u5982\uFF1A^\u7B2C[0-9]+\u8BDD"></label>
          <label class="field-label" style="grid-column:1 / -1">\u5BFC\u5165\u5230\u5206\u5377<select name="volumeId"><option value="">\u672A\u5206\u5377</option>${volumes}</select></label>
        </div>
        <div data-import-summary class="hint-text">\u5C1A\u672A\u9009\u62E9\u6587\u4EF6\u3002</div>
        <div data-import-preview class="import-preview-list" hidden></div>
        <div class="form-error" hidden></div>
      </form>`,
      onSubmit: async () => {
        setModalError2("");
        if (!rawText.trim()) {
          setModalError2("\u8BF7\u5148\u9009\u62E9\u4E00\u4E2A\u975E\u7A7A\u7684 TXT \u6216 Markdown \u6587\u4EF6\u3002");
          return false;
        }
        if (!parsed.chapters.length) {
          setModalError2(parsed.warning || "\u672A\u80FD\u89E3\u6790\u51FA\u6709\u6548\u7AE0\u8282\u3002");
          return false;
        }
        const form = id2("import-manuscript-form");
        const docType = form?.querySelector('[name="docType"]')?.value === "plain" ? "plain" : "markdown";
        const volumeId = form?.querySelector('[name="volumeId"]')?.value || null;
        const summaryEl = els2.modalBody.querySelector("[data-import-summary]");
        let firstCreatedId = null;
        let created = 0;
        for (const ch of parsed.chapters) {
          if (summaryEl) summaryEl.textContent = `\u6B63\u5728\u5BFC\u5165 ${created + 1} / ${parsed.chapters.length}\uFF1A${ch.title}\u2026`;
          const res = await api2.post(`/api/books/${encodeURIComponent(bookId)}/chapters`, {
            title: ch.title,
            content: ch.content,
            docType,
            volumeId
          });
          if (!firstCreatedId && res?.chapter?.id) firstCreatedId = res.chapter.id;
          created += 1;
        }
        await refreshLibrary2({ bookId, keepEditor: true });
        if (firstCreatedId) await openChapter2(bookId, firstCreatedId);
        notify2(`\u5DF2\u6210\u529F\u5BFC\u5165 ${created} \u4E2A\u7AE0\u8282\u3002`);
      }
    });
    const refreshPreview = () => {
      const form = id2("import-manuscript-form");
      const mode = form?.querySelector('[name="mode"]')?.value || "auto";
      const customPattern = form?.querySelector('[name="customPattern"]')?.value || "";
      const regexWrap = els2.modalBody.querySelector("[data-import-regex-wrap]");
      if (regexWrap) regexWrap.hidden = mode !== "regex";
      const summaryEl = els2.modalBody.querySelector("[data-import-summary]");
      const previewEl = els2.modalBody.querySelector("[data-import-preview]");
      if (!rawText) {
        if (summaryEl) summaryEl.textContent = "\u5C1A\u672A\u9009\u62E9\u6587\u4EF6\u3002";
        if (previewEl) previewEl.hidden = true;
        return;
      }
      const baseTitle = fileName.replace(/\.(txt|md|markdown)$/i, "") || "\u5BFC\u5165\u7AE0\u8282";
      parsed = splitManuscriptIntoChapters(rawText, { mode, customPattern, defaultTitle: baseTitle });
      const totalWords = parsed.chapters.reduce((sum, ch) => sum + (ch.wordCount || 0), 0);
      if (summaryEl) {
        summaryEl.textContent = parsed.chapters.length ? `\u8BC6\u522B\u5230 ${parsed.chapters.length} \u7AE0\uFF0C\u7EA6 ${totalWords.toLocaleString()} \u5B57${parsed.warning ? `\uFF08${parsed.warning}\uFF09` : ""}` : parsed.warning || "\u672A\u89E3\u6790\u5230\u7AE0\u8282\u3002";
      }
      if (previewEl) {
        if (!parsed.chapters.length) {
          previewEl.hidden = true;
          previewEl.innerHTML = "";
        } else {
          previewEl.hidden = false;
          previewEl.innerHTML = parsed.chapters.slice(0, 60).map((ch, idx) => `<div class="import-preview-row"><span>${idx + 1}. ${esc2(ch.title)}</span><small>${ch.wordCount} \u5B57</small></div>`).join("") + (parsed.chapters.length > 60 ? `<div class="import-preview-row"><span>\u2026 \u5176\u4F59 ${parsed.chapters.length - 60} \u7AE0</span><small></small></div>` : "");
        }
      }
      setModalError2("");
    };
    els2.modalBody.onchange = async (event) => {
      const fileInput = event.target.closest('input[type="file"]');
      if (fileInput) {
        const file = fileInput.files?.[0];
        if (!file) {
          rawText = "";
          fileName = "";
          refreshPreview();
          return;
        }
        if (file.size > 20 * 1024 * 1024) {
          setModalError2("\u5355\u4E2A\u6587\u7A3F\u6587\u4EF6\u4E0D\u80FD\u8D85\u8FC7 20 MB\u3002");
          return;
        }
        fileName = file.name || "";
        rawText = await file.text();
        const docTypeSelect = els2.modalBody.querySelector('[name="docType"]');
        if (docTypeSelect && /\.(md|markdown)$/i.test(fileName)) docTypeSelect.value = "markdown";
        refreshPreview();
        return;
      }
      if (event.target.closest('[name="mode"]')) refreshPreview();
    };
    els2.modalBody.oninput = (event) => {
      if (event.target.closest('[name="customPattern"]')) refreshPreview();
    };
  }
  return { openBookPluginAccessModal: openBookPluginAccessModal2, openTypesetModal: openTypesetModal2, openImportManuscriptModal: openImportManuscriptModal2 };
}

// public/src/snapshot-sync.mjs
var pattern = /^ling-([a-f0-9]{64})\.json$/;
var indexPattern = /^ling-index-([a-f0-9]{64})\.json$/;
var limit = 10 * 1024 * 1024;
var maxChapters = 5e3;
function validChapter(chapter) {
  return chapter && typeof chapter.title === "string" && typeof chapter.content === "string" && ["plain", "markdown", "rich"].includes(chapter.docType) && Array.isArray(chapter.tags || []);
}
function validateChapters(chapters) {
  if (chapters.length > maxChapters) throw Error("\u7AE0\u8282\u6570\u8D85\u8FC7 5000");
  const invalid = chapters.findIndex((chapter) => !validChapter(chapter));
  if (invalid !== -1) throw Error(`\u5FEB\u7167\u5305\u542B\u65E0\u6548\u7AE0\u8282\uFF1A\u7B2C ${invalid + 1} \u7AE0`);
}
function validateChapterHashes(hashes) {
  if (hashes.length > maxChapters) throw Error("\u7AE0\u8282\u6570\u8D85\u8FC7 5000");
  if (hashes.some((hash) => typeof hash !== "string" || !/^[a-f0-9]{64}$/.test(hash))) throw Error("\u65E0\u6548\u7684\u7AE0\u8282\u7D22\u5F15");
}
async function digest(value) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}
async function fingerprint(payload) {
  if (payload?.format !== "ling-library-export" || payload.version !== 2 || !Array.isArray(payload.books) || payload.books.length !== 1 || typeof payload.books[0]?.title !== "string" || !payload.books[0].title.trim() || !Array.isArray(payload.books[0].chapters)) {
    throw Error("\u9700\u8981\u4E00\u4EFD\u6709\u6548\u7684\u5355\u4E66\u5FEB\u7167");
  }
  return digest(payload.books);
}
async function readFile(handle, label) {
  try {
    return await handle.getFile();
  } catch (cause) {
    throw new Error(`${label}\u5C1A\u672A\u540C\u6B65\u6216\u4E0D\u53EF\u8BFB\uFF0C\u8BF7\u786E\u8BA4\u6587\u4EF6\u5DF2\u4E0B\u8F7D\u5230\u672C\u5730\u3002`, { cause });
  }
}
async function readJson(file, label) {
  let text;
  try {
    text = await file.text();
  } catch (cause) {
    throw new Error(`${label}\u5C1A\u672A\u540C\u6B65\u6216\u4E0D\u53EF\u8BFB\uFF0C\u8BF7\u786E\u8BA4\u6587\u4EF6\u5DF2\u4E0B\u8F7D\u5230\u672C\u5730\u3002`, { cause });
  }
  try {
    return JSON.parse(text);
  } catch (cause) {
    throw new Error(`${label}\u683C\u5F0F\u4E0D\u5B8C\u6574\u6216\u5DF2\u635F\u574F\uFF0C\u8BF7\u7B49\u5F85\u7F51\u76D8\u540C\u6B65\u540E\u91CD\u8BD5\u3002`, { cause });
  }
}
async function readManifest(handle) {
  const file = await readFile(handle, "\u5FEB\u7167\u6587\u4EF6");
  if (file.size > limit) throw Error("\u5FEB\u7167\u8D85\u8FC7 10 MB");
  const data = await readJson(file, "\u5FEB\u7167\u6587\u4EF6");
  const incremental = indexPattern.exec(handle.name);
  const expected = (pattern.exec(handle.name) || incremental)?.[1];
  if (expected !== await fingerprint(data)) throw Error("\u5FEB\u7167\u5185\u5BB9\u6821\u9A8C\u5931\u8D25\uFF0C\u8BF7\u7B49\u5F85\u7F51\u76D8\u5B8C\u6210\u540C\u6B65");
  const chapters = data.books[0].chapters;
  if (incremental) validateChapterHashes(chapters);
  else validateChapters(chapters);
  return data;
}
async function readPart(handle, hash, remaining, label = "\u7AE0\u8282\u6587\u4EF6") {
  const file = await readFile(handle, label);
  if (file.size > remaining) throw Error("\u91CD\u7EC4\u540E\u7684\u5FEB\u7167\u8D85\u8FC7 10 MB");
  const chapter = await readJson(file, label);
  if (await digest(chapter) !== hash) throw Error(`${label}\u6821\u9A8C\u5931\u8D25\uFF0C\u8BF7\u7B49\u5F85\u7F51\u76D8\u5B8C\u6210\u540C\u6B65`);
  if (!validChapter(chapter)) throw Error(`${label}\u683C\u5F0F\u65E0\u6548\uFF0C\u65E0\u6CD5\u63A5\u6536`);
  return { chapter, size: file.size };
}
async function readSnapshot(handle, directory) {
  const data = await readManifest(handle);
  if (!indexPattern.test(handle.name)) return data;
  const book = data.books[0];
  const hashes = book.chapters;
  book.chapters = [];
  let remaining = limit - new Blob([JSON.stringify(data)]).size;
  for (const hash of hashes) {
    let part;
    try {
      part = await directory.getFileHandle(`ling-part-${hash}.json`);
    } catch {
      throw Error(`\u7B2C ${book.chapters.length + 1} \u7AE0\u5C1A\u672A\u540C\u6B65\u6216\u4E0D\u53EF\u8BFB\uFF0C\u672A\u5BFC\u5165\u4EFB\u4F55\u5185\u5BB9`);
    }
    const separator = book.chapters.length ? 1 : 0;
    const { chapter, size } = await readPart(part, hash, remaining - separator, `\u7B2C ${book.chapters.length + 1} \u7AE0`);
    book.chapters.push(chapter);
    remaining -= size + separator;
  }
  return data;
}
async function writeOnce(directory, name, data, verify) {
  const text = JSON.stringify(data);
  if (new Blob([text]).size > limit) throw Error("\u5FEB\u7167\u8D85\u8FC7 10 MB");
  let handle;
  try {
    handle = await directory.getFileHandle(name);
  } catch (e) {
    if (e.name !== "NotFoundError") throw e;
  }
  if (handle) {
    await verify(handle);
    return false;
  }
  handle = await directory.getFileHandle(name, { create: true });
  const stream = await handle.createWritable();
  try {
    await stream.write(text);
    await stream.close();
  } catch (e) {
    try {
      await stream.abort();
    } catch {
    }
    throw e;
  }
  await verify(handle);
  return true;
}
async function publishSnapshot(directory, data) {
  const hash = await fingerprint(data);
  validateChapters(data.books[0].chapters);
  return writeOnce(directory, `ling-${hash}.json`, data, readManifest);
}
async function publishIncremental(directory, data) {
  await fingerprint(data);
  const book = data.books[0];
  validateChapters(book.chapters);
  if (new Blob([JSON.stringify(data)]).size > limit) throw Error("\u5FEB\u7167\u8D85\u8FC7 10 MB");
  const hashes = [];
  let added = 0;
  for (const chapter of book.chapters) {
    const hash = await digest(chapter);
    if (await writeOnce(directory, `ling-part-${hash}.json`, chapter, (h) => readPart(h, hash, limit))) added++;
    hashes.push(hash);
  }
  const index = { ...data, books: [{ ...book, chapters: hashes }] };
  const written = await writeOnce(directory, `ling-index-${await fingerprint(index)}.json`, index, readManifest);
  return { added, reused: hashes.length - added, written };
}
async function listSnapshots(directory) {
  const rows = [];
  let skipped = 0;
  for await (const h of directory.values()) {
    if (h.kind !== "file" || !(pattern.test(h.name) || indexPattern.test(h.name))) continue;
    try {
      const data = await readManifest(h);
      rows.push({
        handle: h,
        incremental: indexPattern.test(h.name),
        title: data.books[0].title,
        count: data.books[0].chapters.length,
        time: Date.parse(data.exportedAt) || 0
      });
    } catch {
      skipped++;
    }
  }
  return { rows: rows.sort((a, b) => b.time - a.time), skipped };
}

// public/src/app.js
var EDITOR_ENGINE_URL = "/dist/editor-engines.js";
var editorEngineModule = null;
var loadEditorEngines = () => editorEngineModule ||= import(EDITOR_ENGINE_URL);
async function clearChapterOfflineCache(chapterId) {
  const engines = await loadEditorEngines().catch(() => null);
  return engines?.clearChapterOfflineCache ? engines.clearChapterOfflineCache(chapterId, editorCacheScope()) : false;
}
var cloudBookroomInfo = null;
var cloudPluginGoverned = () => Boolean(cloudBookroomInfo || state.authMode === "multi" && !state.bootstrap?.desktop);
function editorCacheScope() {
  return cloudBookroomInfo ? { bookroom: cloudBookroomInfo.address, account: state.user?.id } : null;
}
var DOC_TYPE_LABELS = { plain: "\u7EAF\u6587\u672C", markdown: "Markdown", rich: "\u5BCC\u6587\u672C" };
var docTypeLabel = (value) => DOC_TYPE_LABELS[value] || "Markdown";
function editorProviderFor(docType) {
  if (docType === "rich" && state.prefs.richEditorEnabled === false) return null;
  return (state.pluginHost?.getEditors?.() || []).find((provider) => provider.docType === docType) || null;
}
var $ = (selector, root = document) => root.querySelector(selector);
var $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
var esc = (value) => String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
var id = (value) => document.getElementById(value);
var clamp = (value, min, max) => Math.min(max, Math.max(min, Number(value)));
var nowIso = () => (/* @__PURE__ */ new Date()).toISOString();
var fmtTime = (iso) => {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
};
var fmtDateTime = (iso) => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "\u2014";
  return date.toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
};
var parseLines = (value) => [...new Set(String(value || "").split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean))];
var debounce = (fn, delay) => {
  let timer = null;
  const wrapped = (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      Promise.resolve(fn(...args)).catch((error) => notify(error.message || "\u64CD\u4F5C\u5931\u8D25", { type: "error" }));
    }, delay);
  };
  wrapped.flush = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };
  wrapped.cancel = () => {
    clearTimeout(timer);
    timer = null;
  };
  return wrapped;
};
var THEMES = { light: "\u6D45\u8272", dark: "\u6DF1\u8272", sepia: "\u6696\u7EB8", contrast: "\u9AD8\u5BF9\u6BD4" };
var PLUGIN_THEME_TOKENS = {
  bg: "--bg",
  bg2: "--bg-2",
  surface: "--surface",
  surface2: "--surface-2",
  paper: "--paper",
  text: "--text",
  textSoft: "--text-soft",
  muted: "--muted",
  faint: "--faint",
  border: "--border",
  borderStrong: "--border-strong",
  sidebar: "--sidebar",
  sidebar2: "--sidebar-2",
  sidebarText: "--sidebar-text",
  sidebarMuted: "--sidebar-muted",
  accent: "--accent",
  accentStrong: "--accent-strong",
  accentSoft: "--accent-soft",
  gold: "--gold",
  success: "--success",
  successSoft: "--success-soft",
  danger: "--danger",
  dangerSoft: "--danger-soft",
  warning: "--warning",
  warningSoft: "--warning-soft",
  editorColor: "--editor-color",
  editorBg: "--editor-bg",
  seal: "--seal"
};
var TOPBAR_DEFAULT = ["plugin-header-actions", "search-btn", "outline-btn", "members-btn", "trash-btn", "admin-btn", "theme-btn", "layout-btn", "focus-btn", "extensions-btn", "workspace-more-btn"];
var STATUS_DEFAULT = ["book", "chapter", "plugins", "sync", "saved", "palette"];
var TOOLBAR_META = {
  bold: ["\u7C97\u4F53", "B"],
  italic: ["\u659C\u4F53", "I"],
  underline: ["\u4E0B\u5212\u7EBF", "U"],
  strike: ["\u5220\u9664\u7EBF", "S"],
  code: ["\u884C\u5185\u4EE3\u7801", "</>"],
  h1: ["\u4E00\u7EA7\u6807\u9898", "H1"],
  h2: ["\u4E8C\u7EA7\u6807\u9898", "H2"],
  h3: ["\u4E09\u7EA7\u6807\u9898", "H3"],
  quote: ["\u5F15\u7528", "\u275D"],
  bullet: ["\u65E0\u5E8F\u5217\u8868", "\u2022"],
  ordered: ["\u6709\u5E8F\u5217\u8868", "1."],
  codeblock: ["\u4EE3\u7801\u5757", "{ }"],
  rule: ["\u5206\u9694\u7EBF", "\u2014"],
  link: ["\u94FE\u63A5", "\u2197"],
  image: ["\u56FE\u7247", "\u25A7"],
  color: ["\u6587\u5B57\u989C\u8272", "A"],
  highlight: ["\u9AD8\u4EAE", "\u25A3"],
  font: ["\u5B57\u4F53", "Aa"],
  fontSize: ["\u5B57\u53F7", "\u5B57"],
  table: ["\u8868\u683C", "\u229E"],
  undo: ["\u64A4\u9500", "\u21B6"],
  redo: ["\u91CD\u505A", "\u21B7"]
};
var SHORTCUT_ACTIONS = [
  ["palette", "\u6253\u5F00\u547D\u4EE4\u9762\u677F"],
  ["search", "\u8DE8\u7AE0\u641C\u7D22"],
  ["focus", "\u8FDB\u5165 / \u9000\u51FA\u4E13\u6CE8\u6A21\u5F0F"],
  ["extensions", "\u6253\u5F00\u6269\u5C55\u4E2D\u5FC3"],
  ["save", "\u4FDD\u5B58\u5F53\u524D\u7AE0\u8282"],
  ["newChapter", "\u65B0\u5EFA\u7AE0\u8282"],
  ["newBook", "\u65B0\u5EFA\u4E66\u7C4D"]
];
var DEFAULT_SHORTCUTS = { palette: "Ctrl+K", search: "Ctrl+Shift+F", focus: "Ctrl+Shift+M", extensions: "Ctrl+Shift+E", save: "Ctrl+S", newChapter: "Alt+N", newBook: "Alt+B" };
var PANE_SETTINGS = {
  sidebar: { key: "sidebarWidth", cssVar: "--sidebar-width", min: 230, max: 400, defaultValue: 292, coarse: 10, fine: 2 },
  editor: { key: "editorWidth", cssVar: "--editor-width", min: 560, max: 1200, defaultValue: 820, coarse: 20, fine: 10 }
};
function uniqueKnownKeys(value, known) {
  const result = [];
  if (Array.isArray(value)) {
    for (const item of value) if (known.includes(item) && !result.includes(item)) result.push(item);
  }
  return result;
}
function completeOrder(value, known, fallback = known) {
  const result = uniqueKnownKeys(value, known);
  for (const key of fallback) if (!result.includes(key)) result.push(key);
  return result;
}
function defaultPreferences() {
  return {
    theme: "light",
    themeFallback: "light",
    pluginTheme: "",
    accent: "",
    bg: "",
    surface: "",
    paper: "",
    text: "",
    fontFamily: "",
    fontSize: 19,
    lineHeight: 1.95,
    radius: 14,
    editorWidth: 820,
    sidebarWidth: 292,
    sidebarCollapsed: false,
    panelPosition: "right",
    topbarOrder: [...TOPBAR_DEFAULT],
    topbarHidden: [],
    toolbarHidden: [],
    toolbarOrder: [],
    statusOrder: [...STATUS_DEFAULT],
    statusHidden: [],
    shortcuts: { ...DEFAULT_SHORTCUTS },
    pluginShortcuts: {},
    pluginLayout: "",
    pluginLayoutBase: null,
    savedLayouts: [],
    language: "zh",
    pinnedTools: [],
    customCss: "",
    welcomeTitle: "\u628A\u6545\u4E8B\uFF0C\u4E00\u5B57\u4E00\u53E5\u5199\u4E0B\u53BB\u3002",
    welcomeSubtitle: "\u7FCE\u662F\u4E00\u95F4\u53EA\u5C5E\u4E8E\u4F60\u7684\u5B89\u9759\u4E66\u623F\u3002\u4E00\u672C\u4E66\uFF0C\u4E00\u7AE0\u4E00\u7AE0\uFF0C\u6162\u6162\u5199\u3002",
    welcomeNote: "\u6545\u4E8B\uFF0C\u4ECE\u7B2C\u4E00\u53E5\u5F00\u59CB\u3002",
    editorDefault: "markdown",
    richEditorEnabled: true,
    autosaveDelay: 900
  };
}
function mergePreferences(raw) {
  const base = defaultPreferences();
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const result = { ...base, ...src };
  result.shortcuts = { ...base.shortcuts, ...src.shortcuts && typeof src.shortcuts === "object" ? src.shortcuts : {} };
  result.pluginShortcuts = {};
  result.pinnedTools = Array.isArray(src.pinnedTools) ? [...new Set(src.pinnedTools.filter((key) => typeof key === "string" && /^(panel|view|command):[\w-]{1,64}:[\w-]{1,64}$/.test(key)))].slice(0, 2) : [];
  if (src.pluginShortcuts && typeof src.pluginShortcuts === "object" && !Array.isArray(src.pluginShortcuts)) {
    for (const [key, combo] of Object.entries(src.pluginShortcuts)) {
      if (/^[A-Za-z0-9_-]{1,64}:[A-Za-z0-9_-]{1,64}$/.test(key) && typeof combo === "string" && combo.length <= 40) result.pluginShortcuts[key] = combo;
    }
  }
  for (const key of ["topbarOrder", "topbarHidden", "toolbarHidden", "toolbarOrder", "statusOrder", "statusHidden", "savedLayouts"]) if (!Array.isArray(result[key])) result[key] = [...base[key]];
  const toolbarKeys = Object.keys(TOOLBAR_META);
  result.topbarOrder = completeOrder(result.topbarOrder, TOPBAR_DEFAULT);
  result.topbarHidden = uniqueKnownKeys(result.topbarHidden, TOPBAR_DEFAULT);
  result.toolbarHidden = uniqueKnownKeys(result.toolbarHidden, toolbarKeys);
  result.toolbarOrder = uniqueKnownKeys(result.toolbarOrder, toolbarKeys);
  result.statusOrder = completeOrder(result.statusOrder, STATUS_DEFAULT);
  result.statusHidden = uniqueKnownKeys(result.statusHidden, STATUS_DEFAULT);
  for (const key of ["fontSize", "lineHeight", "radius", "editorWidth", "sidebarWidth", "autosaveDelay"]) if (!Number.isFinite(Number(result[key]))) result[key] = base[key];
  result.fontSize = clamp(result.fontSize, 13, 32);
  result.lineHeight = clamp(result.lineHeight, 1.3, 2.8);
  result.radius = clamp(result.radius, 0, 28);
  result.editorWidth = clamp(result.editorWidth, 560, 1200);
  result.sidebarWidth = clamp(result.sidebarWidth, 230, 400);
  result.autosaveDelay = clamp(result.autosaveDelay, 300, 5e3);
  result.customCss = String(result.customCss || "").slice(0, 2e4);
  for (const key of ["theme"]) if (!THEMES[result.theme]) result.theme = "light";
  if (!THEMES[result.themeFallback]) result.themeFallback = "light";
  result.pluginTheme = typeof result.pluginTheme === "string" && /^[A-Za-z0-9_-]{1,64}:[A-Za-z0-9_-]{1,64}$/.test(result.pluginTheme) ? result.pluginTheme : "";
  result.richEditorEnabled = result.richEditorEnabled !== false;
  result.pluginLayout = typeof result.pluginLayout === "string" && /^[A-Za-z0-9_-]{1,64}:[A-Za-z0-9_-]{1,64}$/.test(result.pluginLayout) ? result.pluginLayout : "";
  const rawLayoutBase = src.pluginLayoutBase;
  result.pluginLayoutBase = result.pluginLayout && rawLayoutBase && typeof rawLayoutBase === "object" && !Array.isArray(rawLayoutBase) ? Object.fromEntries(PLUGIN_LAYOUT_FIELDS.filter((key) => Object.prototype.hasOwnProperty.call(rawLayoutBase, key)).map((key) => [key, Array.isArray(rawLayoutBase[key]) ? [...rawLayoutBase[key]] : rawLayoutBase[key]])) : null;
  if (!result.pluginLayout || !result.pluginLayoutBase) {
    result.pluginLayout = "";
    result.pluginLayoutBase = null;
  }
  return result;
}
var state = {
  authMode: "multi",
  user: null,
  bootstrap: null,
  books: [],
  currentBookId: null,
  activeChapterId: null,
  chapter: null,
  access: null,
  prefs: defaultPreferences(),
  prefsDirty: false,
  editor: null,
  editorRuntime: null,
  editorFallback: null,
  pluginHost: null,
  plugins: [],
  archivedPlugins: [],
  pluginErrors: {},
  activePluginView: null,
  activeInspectorKey: null,
  drawerOpen: false,
  drawerTab: "tools",
  drawerPanelKey: null,
  paletteOpen: false,
  paletteItems: [],
  paletteIndex: 0,
  modalOpen: false,
  modalSubmit: null,
  focusMode: false,
  typewriterMode: (() => {
    try {
      return localStorage.getItem("ling.typewriterMode") === "1";
    } catch {
      return false;
    }
  })(),
  sidebarOpen: false,
  outlineOpen: false,
  saveTimer: null,
  saving: false,
  connection: "disconnected",
  dirty: false,
  lastSavedAt: null,
  eventSource: null,
  trash: { books: [], chapters: [] },
  extra: {},
  checkedChapters: /* @__PURE__ */ new Set(),
  paletteQuery: ""
};
var els = {};
function cacheEls() {
  for (const node of $$("[id]")) els[node.id.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase())] = node;
}
function createEmitter() {
  const listeners = /* @__PURE__ */ new Map();
  return {
    on(event, handler) {
      if (!listeners.has(event)) listeners.set(event, /* @__PURE__ */ new Set());
      listeners.get(event).add(handler);
      return () => listeners.get(event)?.delete(handler);
    },
    off(event, handler) {
      listeners.get(event)?.delete(handler);
    },
    emit(event, payload) {
      for (const handler of [...listeners.get(event) || []]) {
        try {
          handler(payload);
        } catch (error) {
          console.error(`[event:${event}]`, error);
        }
      }
    }
  };
}
var events = createEmitter();
var appEvents = createEmitter();
function emitAppEvent(name, payload) {
  appEvents.emit(name, payload);
}
function notify(message, options = {}) {
  const { type = "success", duration = 3400 } = options;
  if (!els.toastStack) return;
  const toast = document.createElement("div");
  toast.className = `toast ${type}`;
  toast.setAttribute("role", type === "error" ? "alert" : "status");
  toast.innerHTML = `<span class="toast-mark" aria-hidden="true">${type === "error" ? "!" : "\u2713"}</span><span>${esc(message)}</span>`;
  els.toastStack.appendChild(toast);
  while (els.toastStack.children.length > 4) els.toastStack.firstElementChild.remove();
  setTimeout(() => {
    toast.classList.add("leaving");
    setTimeout(() => toast.remove(), 280);
  }, duration);
}
function handleSessionInvalid(reason = "\u767B\u5F55\u72B6\u6001\u5DF2\u5931\u6548\uFF0C\u8BF7\u91CD\u65B0\u767B\u5F55\u3002") {
  if (state.extra.authReloading) return;
  state.extra.authReloading = true;
  state.connection = "offline";
  if (cloudPluginGoverned()) {
    void state.pluginHost?.unload();
    clearCloudPluginContributions();
  }
  notify(reason, { type: "error", duration: 2600 });
  setTimeout(() => {
    window.location.reload();
  }, 1200);
}
function getErrorMessage(error) {
  return error instanceof Error ? error.message : String(error || "\u64CD\u4F5C\u5931\u8D25");
}
function showAuthError(message) {
  const box = id("auth-error");
  if (!box) return;
  box.textContent = message || "";
  box.hidden = !message;
}
function busy(button, flag) {
  if (button) {
    button.disabled = !!flag;
    button.classList.toggle("is-busy", !!flag);
  }
}
async function init() {
  cacheEls();
  bindAuthEvents();
  bindGlobalEvents();
  applyPreferences();
  try {
    const boot = await api.get("/api/auth/bootstrap");
    state.bootstrap = boot;
    state.authMode = boot.authMode || "multi";
    if (boot.online === false) notify("\u5F53\u524D\u79BB\u7EBF\uFF1A\u4ECD\u53EF\u7EE7\u7EED\u7F16\u8F91\u5DF2\u7F13\u5B58\u7684\u7AE0\u8282\uFF0C\u8054\u7F51\u540E\u4F1A\u81EA\u52A8\u540C\u6B65\u3002", { type: "info", duration: 4600 });
    if (!boot.user) showAuth("login");
    else await enterApp(boot.user);
    if (boot.desktop) void api.post("/api/desktop/ready", {}).catch(() => {
    });
  } catch (error) {
    showAuth("login");
    showAuthError(`\u65E0\u6CD5\u8FDE\u63A5\u7FCE\u670D\u52A1\uFF1A${getErrorMessage(error)}`);
  }
}
var passwordReset = createPasswordResetFlow(api);
var releaseNotes = createReleaseNotesController({ api, getAccountId: () => state.authOpen ? null : state.user?.id });
var deviceAccountsAvailable = () => state.bootstrap?.deviceAccountsAvailable === true;
var rememberAccountField = () => deviceAccountsAvailable() ? '<label class="remember-account"><input name="remember" type="checkbox"> \u5728\u6B64\u8BBE\u5907\u8BB0\u4F4F\u8D26\u53F7\uFF0830 \u5929\uFF1B\u516C\u7528\u8BBE\u5907\u8BF7\u52FF\u52FE\u9009\uFF09</label>' : "";
var loadDeviceAccounts = async () => deviceAccountsAvailable() ? (await api.get("/api/auth/device-accounts")).accounts || [] : [];
var deviceAccountRows = (accounts) => accounts.map((a) => `<div class="account-session"><div class="account-session-main"><strong>${esc(a.displayName || a.username)}${a.current ? "\uFF08\u5F53\u524D\uFF09" : ""}</strong><small>@${esc(a.username)}</small></div>${a.current ? "" : `<button type="button" class="btn btn-outline btn-sm" data-device-switch="${esc(a.id)}">\u5207\u6362</button>`}<button type="button" class="link-btn" data-device-forget="${esc(a.id)}">\u5FD8\u8BB0</button></div>`).join("");
async function prepareAccountSwitch() {
  if (state.editorRuntime && state.access?.canWrite !== false && !await saveCurrent({ silent: true })) throw new Error("\u5F53\u524D\u7AE0\u8282\u5C1A\u672A\u4FDD\u5B58\uFF0C\u6682\u4E0D\u80FD\u5207\u6362\u8D26\u53F7\u3002");
  if (state.prefsDirty) await persistPreferencesNow();
}
function reloadForAccount() {
  releaseNotes.reset();
  for (const key of ["ling.lastPlace", "ling.lastBook", "ling.theme"]) localStorage.removeItem(key);
  location.reload();
}
async function fillDeviceAccounts(container) {
  try {
    const accounts = await loadDeviceAccounts();
    if (container?.isConnected) {
      container.innerHTML = deviceAccountRows(accounts);
      container.hidden = !accounts.length;
    }
  } catch {
    if (container?.isConnected) {
      container.textContent = "\u6682\u65F6\u65E0\u6CD5\u8BFB\u53D6\u6B64\u8BBE\u5907\u8BB0\u4F4F\u7684\u8D26\u53F7\u3002";
      container.hidden = false;
    }
  }
}
async function handleDeviceAccountClick(event, onError, container) {
  const switchButton = event.target.closest("[data-device-switch]");
  const forgetButton = event.target.closest("[data-device-forget]");
  const button = switchButton || forgetButton;
  if (!button) return false;
  const panel = button.closest(".auth-card, .account-grid");
  if (panel?.dataset.switchPending) return true;
  if (panel) panel.dataset.switchPending = "1";
  busy(button, true);
  try {
    if (switchButton) {
      if (!state.authOpen) await prepareAccountSwitch();
      await api.post("/api/auth/device-accounts/switch", { accountId: button.dataset.deviceSwitch });
      reloadForAccount();
    } else {
      await api.delete(`/api/auth/device-accounts/${encodeURIComponent(button.dataset.deviceForget)}`);
      await fillDeviceAccounts(container);
    }
  } catch (error) {
    onError(getErrorMessage(error));
  } finally {
    if (panel) delete panel.dataset.switchPending;
    busy(button, false);
  }
  return true;
}
function showPasswordReset() {
  showAuth("login");
  const current = passwordReset.current();
  id("auth-login-form").hidden = true;
  id("auth-lead").textContent = "\u8BF7\u5728\u8FD9\u53F0\u8BBE\u5907\u4E0A\u4FDD\u7559\u539F\u7533\u8BF7\u3002\u5173\u95ED\u6216\u5237\u65B0\u9875\u9762\u540E\uFF0C\u9700\u8981\u91CD\u65B0\u7533\u8BF7\u3002";
  id("auth-lead").insertAdjacentHTML("afterend", `
    ${!current || current.status === "unavailable" ? `<form id="auth-reset-request" class="form-stack"><label class="field-label">\u7528\u6237\u540D<input name="username" autocomplete="username" required maxlength="32"></label><button class="btn btn-primary" type="submit">\u7533\u8BF7\u91CD\u7F6E\u5BC6\u7801</button></form>` : ""}
    ${current?.status === "pending" ? `<div class="form-stack"><p>\u7533\u8BF7\u5DF2\u63D0\u4EA4\u3002\u8BF7\u901A\u8FC7\u4F60\u548C\u7BA1\u7406\u8005\u5E73\u65F6\u4F7F\u7528\u7684\u8054\u7CFB\u65B9\u5F0F\u786E\u8BA4\u8EAB\u4EFD\uFF0C\u5E76\u62A5\u51FA\u6838\u5BF9\u7801 <strong>${esc(current.verificationCode)}</strong>\u3002\u7BA1\u7406\u8005\u6279\u51C6\u540E\uFF0C\u56DE\u5230\u8FD9\u91CC\u7EE7\u7EED\u3002</p><small>\u7533\u8BF7\u7F16\u53F7\uFF1A${esc(current.id)}</small><button class="btn btn-primary" type="button" data-reset-check>\u67E5\u770B\u662F\u5426\u5DF2\u6279\u51C6</button></div>` : ""}
    ${current?.status === "approved" ? `<form id="auth-reset-complete" class="form-stack"><label class="field-label">\u65B0\u5BC6\u7801<input name="newPassword" type="password" autocomplete="new-password" required minlength="8" maxlength="128"></label><button class="btn btn-primary" type="submit">\u8BBE\u7F6E\u65B0\u5BC6\u7801</button></form>` : ""}
    <p><button class="link-btn" type="button" data-auth-tab="login">\u8FD4\u56DE\u767B\u5F55</button></p>`);
  if (current?.status === "unavailable") showAuthError("\u539F\u7533\u8BF7\u5DF2\u5931\u6548\uFF0C\u8BF7\u91CD\u65B0\u63D0\u4EA4\u3002");
}
function showAuth(mode) {
  releaseNotes.reset();
  const authView = id("auth-view");
  const appView = id("app-view");
  if (appView) {
    appView.hidden = true;
    appView.classList.remove("is-ready");
  }
  if (authView) authView.hidden = false;
  state.authOpen = true;
  const setup = state.authMode === "multi" && state.bootstrap?.needsSetup;
  const isRegister = state.authMode === "local" ? false : mode === "register" || setup;
  const local = state.authMode === "local";
  const applicationsOpen = state.bootstrap?.registrationApplicationsOpen === true;
  const registrationOpen = state.bootstrap?.registrationOpen === true;
  const inviteHint = applicationsOpen ? "\u6CA1\u6709\u9080\u8BF7\u7801\u53EF\u7559\u7A7A\uFF0C\u63D0\u4EA4\u540E\u7B49\u5F85\u5BA1\u6279" : registrationOpen ? "\u6CA1\u6709\u9080\u8BF7\u7801\u53EF\u7559\u7A7A" : "\u4E66\u623F\u672A\u5F00\u653E\u65E0\u9080\u8BF7\u7801\u7533\u8BF7\uFF0C\u8BF7\u5411\u7BA1\u7406\u5458\u7D22\u53D6\u9080\u8BF7\u7801";
  if (authView) authView.innerHTML = `<div class="auth-card"><div class="auth-brand"><span class="seal" aria-hidden="true">\u7FCE</span><div><h1>\u7FCE</h1><p>\u628A\u6545\u4E8B\u5199\u4E0B\u53BB \xB7 \u591A\u4EBA\u534F\u4F5C\u5199\u4F5C\u5DE5\u4F5C\u53F0</p></div></div><h2>${setup ? "\u521B\u5EFA\u4F60\u7684\u4E66\u623F" : isRegister ? "\u6CE8\u518C\u65B0\u8D26\u53F7" : local ? "\u8FDB\u5165\u672C\u5730\u4E66\u623F" : "\u56DE\u5230\u4E66\u623F"}</h2><p id="auth-lead"></p>
    ${local ? `<form id="auth-local-form" class="form-stack"><p class="hint-text">\u5F53\u524D\u670D\u52A1\u4EE5\u5355\u7528\u6237\u672C\u5730\u517C\u5BB9\u6A21\u5F0F\u8FD0\u884C\u3002\u4F60\u7684\u4E66\u7A3F\u3001\u63D2\u4EF6\u4E0E\u5907\u4EFD\u90FD\u4FDD\u5B58\u5728\u8FD9\u53F0\u7535\u8111\u7684 data \u76EE\u5F55\u4E2D\u3002</p><button class="btn btn-primary" id="auth-local-enter" type="button">\u8FDB\u5165\u5199\u4F5C\u53F0</button></form>` : ""}
    <form id="auth-login-form" class="form-stack" ${local || isRegister ? "hidden" : ""}><div id="auth-device-accounts" class="account-session-list" aria-label="\u6B64\u8BBE\u5907\u8BB0\u4F4F\u7684\u8D26\u53F7" hidden></div><label class="field-label">\u7528\u6237\u540D<input name="username" type="text" autocomplete="username" required maxlength="32" placeholder="\u4F60\u7684\u7528\u6237\u540D"></label><label class="field-label">\u5BC6\u7801<input name="password" type="password" autocomplete="current-password" required maxlength="256" placeholder="\u8F93\u5165\u5BC6\u7801"></label>${rememberAccountField()}<button class="btn btn-primary" type="submit">\u8FDB\u5165\u4E66\u623F</button><div class="auth-alt"><button class="link-btn" id="auth-switch-register" type="button" data-auth-tab="register">\u6CE8\u518C\u8D26\u53F7</button><button class="link-btn" type="button" data-auth-tab="reset">\u5FD8\u8BB0\u5BC6\u7801\uFF1F</button></div></form>
    <form id="auth-register-form" class="form-stack" ${local || !isRegister ? "hidden" : ""}><label class="field-label">\u7528\u6237\u540D<input name="username" type="text" autocomplete="username" required minlength="3" maxlength="32" placeholder="3\u201332 \u4F4D\u5B57\u6BCD\u3001\u6570\u5B57\u3001\u4E0B\u5212\u7EBF\u6216\u77ED\u6A2A\u7EBF"></label><label class="field-label">\u663E\u793A\u540D\u79F0 <small>\u9009\u586B</small><input name="displayName" type="text" autocomplete="nickname" maxlength="30" placeholder="\u522B\u4EBA\u5728\u534F\u4F5C\u65F6\u770B\u5230\u7684\u540D\u5B57"></label><label class="field-label">\u5BC6\u7801<input name="password" type="password" autocomplete="new-password" required minlength="8" maxlength="128" placeholder="\u81F3\u5C11 8 \u4F4D\uFF0C\u5EFA\u8BAE\u6DF7\u5408\u5B57\u6BCD\u4E0E\u6570\u5B57"></label>${setup ? "" : `<label class="field-label">\u9080\u8BF7\u7801${applicationsOpen || registrationOpen ? " <small>\u9009\u586B</small>" : ""}<input name="inviteCode" type="text" autocomplete="off" placeholder="${inviteHint}"></label>`}<button class="btn btn-primary" type="submit">${setup ? "\u521B\u5EFA\u4E66\u623F\u5E76\u8FDB\u5165" : applicationsOpen ? "\u63D0\u4EA4\u6CE8\u518C" : "\u6CE8\u518C\u5E76\u8FDB\u5165"}</button>${setup ? "" : '<div class="auth-alt">\u5DF2\u7ECF\u6709\u8D26\u53F7\u4E86\uFF1F<button class="link-btn" id="auth-switch-login" type="button" data-auth-tab="login">\u8FD4\u56DE\u767B\u5F55</button></div>'}</form>
    <div id="auth-error" class="auth-error" hidden></div><p class="auth-foot">${local ? "\u4E66\u7A3F\u53EA\u4FDD\u5B58\u5728\u8FD9\u53F0\u7535\u8111\u3002" : "\u4E66\u7A3F\u4FDD\u5B58\u5728\u4E66\u623F\u670D\u52A1\u5668\u4E0A\u3002"}</p></div>`;
  id("auth-lead").textContent = setup ? "\u7B2C\u4E00\u6B21\u4F7F\u7528\uFF1A\u5148\u4E3A\u4F60\u7684\u4E66\u623F\u521B\u5EFA\u4E00\u4E2A\u4E3B\u4EBA\u8D26\u53F7\u3002" : isRegister ? applicationsOpen ? "\u6709\u9080\u8BF7\u7801\u53EF\u4EE5\u76F4\u63A5\u6CE8\u518C\uFF1B\u6CA1\u6709\u9080\u8BF7\u7801\u5219\u63D0\u4EA4\u7533\u8BF7\uFF0C\u5BA1\u6279\u901A\u8FC7\u540E\u624D\u80FD\u767B\u5F55\u3002" : registrationOpen ? "\u6B64\u4E66\u623F\u5F00\u653E\u76F4\u63A5\u6CE8\u518C\uFF0C\u9080\u8BF7\u7801\u53EF\u7559\u7A7A\u3002" : "\u8BF7\u4F7F\u7528\u4E66\u623F\u53D1\u7ED9\u4F60\u7684\u9080\u8BF7\u7801\u3002" : local ? "\u672C\u5730\u6A21\u5F0F\uFF0C\u4E0D\u9700\u8981\u8D26\u53F7\uFF0C\u5185\u5BB9\u53EA\u4FDD\u5B58\u5728\u8FD9\u53F0\u7535\u8111\u3002" : "\u56DE\u5230\u4F60\u7684\u4E66\u623F\uFF0C\u7EE7\u7EED\u4E0A\u6B21\u505C\u4E0B\u7684\u90A3\u4E00\u53E5\u3002";
  showAuthError("");
  if (!local && !isRegister && deviceAccountsAvailable()) void fillDeviceAccounts(id("auth-device-accounts"));
  setTimeout(() => {
    $("input:not([type=hidden])", authView)?.focus();
  }, 30);
}
function bindAuthEvents() {
  const view = id("auth-view");
  if (!view || view.dataset.authBound === "1") return;
  view.dataset.authBound = "1";
  view.addEventListener("click", async (event) => {
    if (await handleDeviceAccountClick(event, showAuthError, id("auth-device-accounts"))) return;
    const tab = event.target.closest("[data-auth-tab]");
    if (tab) {
      event.preventDefault();
      if (tab.dataset.authTab === "reset") showPasswordReset();
      else showAuth(tab.dataset.authTab);
      return;
    }
    const check = event.target.closest("[data-reset-check]");
    if (check) {
      busy(check, true);
      showAuthError("");
      try {
        const result = await passwordReset.check();
        if (!check.isConnected) return;
        if (result?.status === "pending") showAuthError("\u8FD8\u5728\u7B49\u5F85\u5BA1\u6279\uFF0C\u8BF7\u7A0D\u540E\u518D\u67E5\u770B\u3002");
        else showPasswordReset();
      } catch (error) {
        if (check.isConnected) showAuthError(getErrorMessage(error));
      } finally {
        busy(check, false);
      }
      return;
    }
    const localButton = event.target.closest("#auth-local-enter");
    if (!localButton) return;
    busy(localButton, true);
    showAuthError("");
    try {
      const { user } = await api.post("/api/auth/local", {});
      await enterApp(user);
    } catch (error) {
      showAuthError(getErrorMessage(error));
    } finally {
      busy(localButton, false);
    }
  });
  view.addEventListener("submit", async (event) => {
    const form = event.target;
    if (!["auth-login-form", "auth-register-form", "auth-reset-request", "auth-reset-complete"].includes(form.id)) return;
    event.preventDefault();
    const button = $("button[type=submit]", form);
    showAuthError("");
    busy(button, true);
    try {
      const fd = new FormData(form);
      if (form.id === "auth-reset-request") {
        await passwordReset.request(fd.get("username"));
        if (form.isConnected) showPasswordReset();
        return;
      }
      if (form.id === "auth-reset-complete") {
        await passwordReset.complete(fd.get("newPassword"));
        if (form.isConnected) {
          showAuth("login");
          id("auth-lead").textContent = "\u5BC6\u7801\u5DF2\u91CD\u7F6E\uFF0C\u8BF7\u4F7F\u7528\u65B0\u5BC6\u7801\u767B\u5F55\u3002";
        }
        return;
      }
      if (form.id === "auth-login-form") {
        const { user } = await api.post("/api/auth/login", { username: fd.get("username"), password: fd.get("password"), remember: fd.has("remember") });
        form.reset();
        await enterApp(user);
      } else {
        const payload = { username: fd.get("username"), password: fd.get("password"), displayName: fd.get("displayName") || String(fd.get("username") || "") };
        const inviteCode = String(fd.get("inviteCode") ?? "").trim();
        if (inviteCode) payload.inviteCode = inviteCode;
        const { user, pending } = await api.post("/api/auth/register", payload);
        if (pending) {
          showAuth("login");
          id("auth-lead").textContent = "\u6CE8\u518C\u7533\u8BF7\u5DF2\u63D0\u4EA4\u3002\u7BA1\u7406\u5458\u5BA1\u6279\u901A\u8FC7\u540E\uFF0C\u5373\u53EF\u7528\u521A\u8BBE\u7F6E\u7684\u5BC6\u7801\u767B\u5F55\u3002";
          return;
        }
        form.reset();
        state.bootstrap = { ...state.bootstrap || {}, needsSetup: false };
        await enterApp(user);
        notify("\u6B22\u8FCE\u6765\u5230\u7FCE\u3002\u4F60\u7684\u4E66\u623F\u5DF2\u7ECF\u51C6\u5907\u597D\u4E86\u3002");
      }
    } catch (error) {
      showAuthError(getErrorMessage(error));
    } finally {
      busy(button, false);
    }
  });
}
async function enterApp(user) {
  await state.pluginHost?.unload();
  state.user = user;
  state.authOpen = false;
  state.prefs = mergePreferences(user.preferences);
  const remembered = user.preferences?.theme || localStorage.getItem("ling.theme");
  if (!user.preferences?.theme && THEMES[remembered]) state.prefs.theme = remembered;
  id("auth-view").hidden = true;
  id("app-view").hidden = false;
  id("app-view").classList.add("is-ready");
  renderUserChip();
  applyPreferences();
  state.pluginHost = new ClientPluginHost(pluginAppFacade(), cloudBookroomInfo ? {
    readCloudPlugins: () => api.get("/api/plugins", { signal: AbortSignal.timeout(6e3) }),
    readLocalPlugins: async () => (await api.get("/api/desktop/local-plugins")).plugins
  } : void 0);
  setupEditorBridge();
  bindAppEvents();
  await loadPlugins();
  const initialBookId = lastWritingPlace()?.bookId || null;
  await refreshLibrary({ bookId: initialBookId });
  connectEvents();
  emitAppEvent("auth:ready", user);
  void releaseNotes.check();
}
function renderUserChip() {
  if (!els.userChip || !state.user) return;
  const name = state.user.displayName || state.user.username || "\u672C\u5730\u4F5C\u8005";
  els.userChip.innerHTML = `<span class="user-avatar">${esc([...name][0] || "\u7FCE")}</span><span class="user-meta"><strong>${esc(name)}</strong><small>${state.authMode === "local" ? "\u672C\u5730\u6A21\u5F0F" : esc(bookroomRoleLabel(state.user.role))}</small></span><span class="user-chip-caret">\u2304</span>`;
  els.userChip.title = "\u8D26\u53F7\u4E0E\u504F\u597D";
}
function applyPreferences() {
  const P = state.prefs;
  const root = document.documentElement;
  const style = root.style;
  const pluginTheme = getPluginTheme(P.pluginTheme);
  const effectiveTheme = pluginTheme?.mode || (P.pluginTheme ? THEMES[P.themeFallback] ? P.themeFallback : "light" : P.theme);
  root.dataset.theme = effectiveTheme;
  root.lang = P.language === "en" ? "en" : "zh-CN";
  for (const key of ["--accent", "--accent-strong", "--accent-soft", "--bg", "--surface", "--paper", "--text", "--text-soft", "--editor-color", "--editor-font", "--editor-size", "--editor-line", "--radius", "--editor-width", "--sidebar-width"]) style.removeProperty(key);
  for (const cssVar of Object.values(PLUGIN_THEME_TOKENS)) style.removeProperty(cssVar);
  if (pluginTheme) {
    for (const [key, value] of Object.entries(pluginTheme.tokens || {})) {
      const cssVar = PLUGIN_THEME_TOKENS[key];
      if (cssVar && typeof value === "string" && !/[;{}<>\\]/.test(value) && !/url\s*\(/i.test(value)) style.setProperty(cssVar, value);
    }
  }
  style.setProperty("--sidebar-width", `${P.sidebarWidth}px`);
  style.setProperty("--editor-width", `${P.editorWidth}px`);
  style.setProperty("--radius", `${P.radius}px`);
  if (P.fontFamily) style.setProperty("--editor-font", P.fontFamily);
  style.setProperty("--editor-size", `${P.fontSize}px`);
  style.setProperty("--editor-line", String(P.lineHeight));
  if (P.accent) {
    style.setProperty("--accent", P.accent);
    style.setProperty("--accent-strong", P.accent);
    style.setProperty("--accent-soft", `color-mix(in srgb, ${P.accent} 16%, var(--paper))`);
  }
  for (const [key, cssVar] of [["bg", "--bg"], ["surface", "--surface"], ["paper", "--paper"], ["text", "--text"], ["text", "--text-soft"]]) if (P[key]) style.setProperty(cssVar, P[key]);
  if (P.paper) style.setProperty("--editor-bg", P.paper);
  if (!els.appView) return;
  els.appView.classList.toggle("focus-mode", !!state.focusMode);
  els.appView.classList.toggle("typewriter-mode", !!state.typewriterMode);
  els.appView.classList.toggle("sidebar-collapsed", !!P.sidebarCollapsed);
  els.appView.classList.toggle("sidebar-open", !!state.sidebarOpen);
  const directoryOpen = !state.focusMode && (isMobileViewport() ? state.sidebarOpen : !P.sidebarCollapsed);
  if (els.sidebar) els.sidebar.inert = !directoryOpen;
  els.menuBtn?.setAttribute("aria-expanded", String(directoryOpen));
  els.chapterOutlineBtn?.setAttribute("aria-expanded", String(state.outlineOpen));
  els.appView.dataset.panelPosition = P.panelPosition || "right";
  els.appView.dataset.language = P.language || "zh";
  applyTopbarPreferences();
  applyStatusPreferences();
  applyCustomCss();
  applyStaticLanguage();
  syncResizeControls();
  if (state.editorRuntime && state.editorRuntime.type) renderEditorToolbar();
  if (pluginTheme?.mode) localStorage.setItem("ling.theme", pluginTheme.mode);
  queueMicrotask(() => {
    const frame = els.pluginView?.querySelector("iframe.plugin-view-frame");
    if (state.activePluginView && frame?.contentWindow) {
      try {
        frame.contentWindow.postMessage({ type: "ling:theme", theme: { mode: root.dataset.theme, accent: getComputedStyle(root).getPropertyValue("--accent").trim() } }, "*");
      } catch {
      }
    }
  });
}
function applyTopbarPreferences() {
  const box = els.topActions;
  if (!box) return;
  const P = state.prefs;
  const order = P.topbarOrder?.length ? P.topbarOrder : TOPBAR_DEFAULT;
  const known = new Set(TOPBAR_DEFAULT);
  const items = [...order.filter((key) => known.has(key)), ...TOPBAR_DEFAULT.filter((key) => !order.includes(key))];
  for (const key of items) {
    const node = id(key);
    if (node) box.appendChild(node);
  }
  for (const key of TOPBAR_DEFAULT) {
    const node = id(key);
    if (node) {
      node.classList.toggle("pref-hidden", P.topbarHidden.includes(key));
      node.dataset.prefKey = key;
    }
  }
}
function applyStatusPreferences() {
  const P = state.prefs;
  const order = completeOrder(P.statusOrder, STATUS_DEFAULT);
  const nodes = new Map($$("#status-items [data-status-key]").map((node) => [node.dataset.statusKey, node]));
  const hidden = new Set(P.statusHidden);
  const anchor = order.find((key) => !hidden.has(key) && ["sync", "saved", "palette"].includes(key)) || "";
  order.forEach((key, index) => {
    const node = nodes.get(key);
    if (!node) return;
    node.style.order = String(index);
    node.classList.toggle("pref-hidden", hidden.has(key));
    node.style.marginLeft = key === anchor ? "auto" : "";
  });
}
function positionEditorResizer() {
  const handle = id("editor-resizer");
  if (!handle) return;
  const active = Boolean(state.chapter) && !state.activePluginView && els.editorView && !els.editorView.hidden && !state.focusMode;
  const stage = els.editorShell?.closest(".editor-stage");
  const stageRect = stage?.getBoundingClientRect();
  const rect = els.editorShell?.getBoundingClientRect();
  if (!active || !rect || !stageRect || rect.width < 1 || rect.height < 1) {
    handle.hidden = true;
    return;
  }
  handle.hidden = false;
  handle.style.left = `${Math.round(rect.right - stageRect.left)}px`;
  handle.style.top = `${Math.round(rect.top - stageRect.top)}px`;
  handle.style.height = `${Math.round(rect.height)}px`;
}
var editorResizerFrame = null;
function scheduleEditorResizerPosition() {
  if (editorResizerFrame) return;
  const run = () => {
    editorResizerFrame = null;
    positionEditorResizer();
  };
  editorResizerFrame = typeof requestAnimationFrame === "function" ? requestAnimationFrame(run) : setTimeout(run, 0);
}
function syncResizeControls() {
  for (const [kind, config] of Object.entries(PANE_SETTINGS)) {
    const handle = id(`${kind}-resizer`);
    if (!handle) continue;
    const width = Number(state.prefs[config.key]);
    handle.setAttribute("aria-valuenow", String(width));
    handle.setAttribute("aria-valuetext", `${width} \u50CF\u7D20`);
    if (!handle.classList.contains("is-dragging")) handle.dataset.width = `${width} px`;
  }
  scheduleEditorResizerPosition();
}
function previewPaneWidth(kind, width) {
  const config = PANE_SETTINGS[kind];
  if (!config) return;
  document.documentElement.style.setProperty(config.cssVar, `${width}px`);
  const handle = id(`${kind}-resizer`);
  if (handle) {
    handle.setAttribute("aria-valuenow", String(width));
    handle.setAttribute("aria-valuetext", `${width} \u50CF\u7D20`);
    handle.dataset.width = `${width} px`;
  }
  scheduleEditorResizerPosition();
}
function setPaneWidth(kind, width) {
  const config = PANE_SETTINGS[kind];
  if (!config) return;
  const next = clamp(width, config.min, config.max);
  if (Number(state.prefs[config.key]) === next) return;
  commitPreferences({ [config.key]: next });
}
function startPaneResize(kind, event, handle) {
  const config = PANE_SETTINGS[kind];
  if (!config || !handle) return;
  if (event.pointerType === "mouse" && event.button !== 0) return;
  event.preventDefault();
  const startX = event.clientX;
  const startWidth = Number(state.prefs[config.key]) || config.defaultValue;
  let current = startWidth;
  try {
    handle.focus({ preventScroll: true });
  } catch {
  }
  handle.classList.add("is-dragging");
  els.appView?.classList.add("is-resizing");
  document.body.classList.add("is-pane-resizing");
  const onMove = (moveEvent) => {
    if (moveEvent.pointerId !== event.pointerId) return;
    moveEvent.preventDefault();
    const next = clamp(Math.round((startWidth + moveEvent.clientX - startX) / config.fine) * config.fine, config.min, config.max);
    if (next === current) return;
    current = next;
    previewPaneWidth(kind, current);
  };
  const finish = (endEvent, cancelled = false) => {
    if (endEvent && endEvent.pointerId !== void 0 && endEvent.pointerId !== event.pointerId) return;
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onCancel);
    handle.classList.remove("is-dragging");
    els.appView?.classList.remove("is-resizing");
    document.body.classList.remove("is-pane-resizing");
    if (cancelled) {
      if (current !== startWidth) previewPaneWidth(kind, startWidth);
      syncResizeControls();
      return;
    }
    if (current !== startWidth) commitPreferences({ [config.key]: current });
    else syncResizeControls();
  };
  const onUp = (upEvent) => finish(upEvent);
  const onCancel = (cancelEvent) => finish(cancelEvent, true);
  window.addEventListener("pointermove", onMove, { passive: false });
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onCancel);
}
function bindPaneResizers() {
  for (const [kind, config] of Object.entries(PANE_SETTINGS)) {
    const handle = id(`${kind}-resizer`);
    if (!handle) continue;
    handle.addEventListener("pointerdown", (event) => startPaneResize(kind, event, handle));
    handle.addEventListener("dblclick", () => setPaneWidth(kind, config.defaultValue));
    handle.addEventListener("keydown", (event) => {
      const current = Number(state.prefs[config.key]);
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        setPaneWidth(kind, current + (event.key === "ArrowRight" ? 1 : -1) * (event.shiftKey ? config.fine : config.coarse));
      } else if (event.key === "Home") {
        event.preventDefault();
        setPaneWidth(kind, config.min);
      } else if (event.key === "End") {
        event.preventDefault();
        setPaneWidth(kind, config.max);
      }
    });
  }
}
function applyCustomCss() {
  let node = id("ling-user-css");
  if (!node) {
    node = document.createElement("style");
    node.id = "ling-user-css";
    document.head.appendChild(node);
  }
  node.textContent = state.prefs.customCss || "";
  let prefStyle = id("ling-pref-style");
  if (!prefStyle) {
    prefStyle = document.createElement("style");
    prefStyle.id = "ling-pref-style";
    document.head.appendChild(prefStyle);
  }
  prefStyle.textContent = [
    "#drawer.drawer-bottom{top:auto;bottom:0;left:0;width:100%;max-width:none;height:min(64vh,640px);border-left:0;border-top:1px solid var(--border);transform:translateY(105%);}",
    "#drawer.drawer-bottom.is-open{transform:none;}",
    "#drawer.drawer-bottom .drawer-body{width:min(920px,100%);margin:0 auto;}",
    "#drawer.drawer-bottom .drawer-head{width:min(920px,100%);margin:0 auto;}",
    "#drawer.drawer-left{right:auto;left:0;border-left:0;border-right:1px solid var(--border);box-shadow:18px 0 50px rgba(18,26,20,.18);transform:translateX(-102%);}",
    "#drawer.drawer-left.is-open{transform:translateX(0);}",
    ".pref-hidden{display:none !important;}",
    ".app-view.sidebar-collapsed:not(.sidebar-open) .sidebar{transform:translateX(-102%);}",
    ".app-view.sidebar-collapsed.sidebar-open .sidebar{transform:none!important;box-shadow:18px 0 42px rgba(0,0,0,.32);}",
    ".sidebar-collapsed .workspace{margin-left:0;}",
    ".focus-mode #topbar{display:none;}",
    ".focus-mode .editor-toolbar{opacity:.25;}",
    ".focus-mode .editor-toolbar:hover{opacity:1;}"
  ].join("\n");
  els.drawer?.classList.toggle("drawer-bottom", state.prefs.panelPosition === "bottom");
  els.drawer?.classList.toggle("drawer-left", state.prefs.panelPosition === "left");
}
function L(zh, en) {
  return state.prefs?.language === "en" ? en || zh : zh;
}
function applyStaticLanguage() {
  const en = state.prefs.language === "en";
  const text = (selector, zh, english) => {
    const node = $(selector);
    if (node) node.textContent = en ? english : zh;
  };
  text("#new-book-btn", "\uFF0B \u65B0\u5EFA", "\uFF0B New");
  text(".sidebar-library-label", "LIBRARY", "LIBRARY");
  text(".sidebar-library-title", "\u6211\u7684\u4E66\u67B6", "My library");
  const searchLabel = $(".top-btn-label", els.searchBtn);
  if (searchLabel) searchLabel.textContent = en ? "Search" : "\u641C\u7D22";
  const outlineLabel = $(".top-btn-label", els.outlineBtn);
  if (outlineLabel) outlineLabel.textContent = en ? "Outline" : "\u5927\u7EB2";
  const themeTitle = els.themeBtn;
  if (themeTitle) themeTitle.title = en ? "Switch theme" : "\u5207\u6362\u4E3B\u9898";
  const layoutTitle = els.layoutBtn;
  if (layoutTitle) layoutTitle.title = en ? "Appearance & layout" : "\u5916\u89C2\u4E0E\u5E03\u5C40";
  const focusTitle = els.focusBtn;
  if (focusTitle) focusTitle.title = en ? "Focus mode" : "\u4E13\u6CE8\u6A21\u5F0F";
  const extLabel = $(".top-btn-label", els.extensionsBtn);
  if (extLabel) extLabel.textContent = en ? "Extensions" : "\u6269\u5C55";
  const paletteLabel = $(".top-btn-label", els.statusPaletteBtn);
  if (paletteLabel) paletteLabel.textContent = en ? "Commands" : "\u547D\u4EE4";
  if (els.pluginStatus) {
  }
}
function activeBook() {
  return state.books.find((book) => book.id === state.currentBookId) || null;
}
function activeChapterMeta() {
  return activeBook()?.chapters?.find((chapter) => chapter.id === state.activeChapterId) || null;
}
function myRole(book = activeBook()) {
  return book?.role || state.access?.role || "viewer";
}
var canEdit = () => ["owner", "editor"].includes(myRole());
var isOwner = () => myRole() === "owner";
var bookroomRoleLabel = (role) => ({ owner: "\u4E3B\u4EBA", steward: "\u4E66\u623F\u4E3B\u7406", admin: "\u7BA1\u7406\u5458", member: "\u6210\u5458" })[role] || "\u6210\u5458";
var canManageBookroom = () => ["owner", "steward"].includes(state.user?.role);
var isAdmin = () => canManageBookroom() || state.user?.role === "admin";
function getPluginTheme(key = state.prefs.pluginTheme) {
  return key ? (state.pluginHost?.getThemes?.() || []).find((theme) => theme.key === key) || null : null;
}
function getPluginLayouts() {
  return state.pluginHost?.getLayouts?.() || [];
}
function getPluginLayout(key = state.prefs.pluginLayout) {
  return key ? getPluginLayouts().find((layout) => layout.key === key) || null : null;
}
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
function expectedPluginLayoutPreferences(layout, base) {
  return mergePreferences({ ...base, ...layout.preferences });
}
function getPluginViews() {
  return state.pluginHost?.getViews?.() || [];
}
function currentPluginView() {
  return state.activePluginView ? getPluginViews().find((view) => view.key === state.activePluginView) || null : null;
}
function getPluginSidebarItems() {
  return state.pluginHost?.getSidebarItems?.() || [];
}
function getPluginInspectorPanels() {
  return state.pluginHost?.getInspectorPanels?.() || [];
}
function getPluginMenuItems() {
  return state.pluginHost?.getMenuItems?.() || [];
}
function currentInspectorPanel() {
  return state.activeInspectorKey ? getPluginInspectorPanels().find((panel) => panel.key === state.activeInspectorKey) || null : null;
}
function renderPluginNav() {
  if (!els.pluginNav) return;
  const views = getPluginViews();
  const items = getPluginSidebarItems();
  els.pluginNav.hidden = !views.length && !items.length;
  if (els.pluginNav.hidden) {
    els.pluginNav.innerHTML = "";
    return;
  }
  els.pluginNav.innerHTML = `<div class="plugin-nav-head">\u63D2\u4EF6\u5DE5\u5177</div><div class="plugin-nav-list">${views.map((view) => `<button type="button" class="plugin-nav-item ${state.activePluginView === view.key ? "is-active" : ""}" data-plugin-view="${esc(view.key)}" title="${esc(view.description || view.title)}"><span class="plugin-nav-glyph" aria-hidden="true">${pluginIcon(view.icon, "\u25C7")}</span><span class="plugin-nav-name">${esc(view.title)}</span></button>`).join("")}${items.map((item) => `<button type="button" class="plugin-nav-item plugin-sidebar-item" data-plugin-sidebar-action="${esc(item.key)}" title="${esc(item.title || item.description || item.label)}"><span class="plugin-nav-glyph" aria-hidden="true">${pluginIcon(item.icon, "\u2726")}</span><span class="plugin-nav-name">${esc(item.label)}</span></button>`).join("")}</div>`;
}
function teardownInspector() {
  const cleanup = state.extra.inspectorCleanup;
  state.extra.inspectorCleanup = null;
  if (typeof cleanup === "function") {
    try {
      cleanup();
    } catch (error) {
      console.error("[plugin inspector cleanup]", error);
    }
  }
  if (els.pluginInspector) {
    els.pluginInspector.hidden = true;
    els.pluginInspector.innerHTML = "";
    els.pluginInspector.removeAttribute("data-panel-key");
  }
}
function syncInspectorMount() {
  if (!els.pluginInspector) return;
  const panel = currentInspectorPanel();
  const shouldShow = Boolean(panel && state.chapter && state.activePluginView === null);
  if (!shouldShow) {
    if (els.pluginInspector.dataset.panelKey || state.extra.inspectorCleanup) teardownInspector();
    else {
      els.pluginInspector.hidden = true;
      els.pluginInspector.innerHTML = "";
    }
    return;
  }
  if (els.pluginInspector.dataset.panelKey === panel.key && !els.pluginInspector.hidden) return;
  const cleanup = state.extra.inspectorCleanup;
  state.extra.inspectorCleanup = null;
  if (typeof cleanup === "function") {
    try {
      cleanup();
    } catch (error) {
      console.error("[plugin inspector cleanup]", error);
    }
  }
  els.pluginInspector.hidden = false;
  els.pluginInspector.dataset.panelKey = panel.key;
  els.pluginInspector.innerHTML = `<header class="plugin-inspector-head"><div class="plugin-inspector-title"><span class="plugin-inspector-glyph" aria-hidden="true">${pluginIcon(panel.icon, "\u2726")}</span><div><h2 tabindex="-1">${esc(panel.title)}</h2>${panel.description ? `<p>${esc(panel.description)}</p>` : ""}</div></div><button type="button" class="ghost icon-btn" data-plugin-inspector-close title="\u6536\u8D77\u63D2\u4EF6\u9762\u677F" aria-label="\u6536\u8D77\u63D2\u4EF6\u9762\u677F">\u2715</button></header><div class="plugin-inspector-body"></div>`;
  const body = els.pluginInspector.querySelector(".plugin-inspector-body");
  try {
    const result = panel.mount(body, {
      app: pluginAppFacade(),
      plugin: state.plugins.find((plugin) => plugin.id === panel.pluginId) || { id: panel.pluginId },
      close: () => {
        if (state.activeInspectorKey === panel.key) void toggleInspectorPanel(panel.key);
      }
    });
    if (typeof result === "function") state.extra.inspectorCleanup = result;
  } catch (error) {
    console.error("[plugin inspector mount]", error);
    if (body) body.innerHTML = '<div class="plugin-inspector-error">\u63D2\u4EF6\u9762\u677F\u52A0\u8F7D\u5931\u8D25\u3002\u539F\u7A3F\u4E0D\u53D7\u5F71\u54CD\uFF0C\u53EF\u4EE5\u5173\u95ED\u9762\u677F\u540E\u91CD\u8BD5\u3002</div>';
    notify(`\u63D2\u4EF6\u9762\u677F\u52A0\u8F7D\u5931\u8D25\uFF1A${getErrorMessage(error)}`, { type: "error" });
  }
}
async function toggleInspectorPanel(key) {
  const panel = getPluginInspectorPanels().find((item) => item.key === key);
  if (!panel) {
    notify("\u8FD9\u4E2A\u63D2\u4EF6\u9762\u677F\u5F53\u524D\u4E0D\u53EF\u7528\u3002", { type: "info" });
    return;
  }
  if (!state.chapter || state.activePluginView) {
    notify("\u5148\u6253\u5F00\u4E00\u4E2A\u7AE0\u8282\uFF0C\u518D\u4F7F\u7528\u63D2\u4EF6\u4FA7\u9762\u677F\u3002", { type: "info" });
    return;
  }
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
    if (state.outlineOpen) {
      state.outlineOpen = false;
      if (els.outlinePanel) els.outlinePanel.hidden = true;
    }
    state.activeInspectorKey = key;
    syncInspectorMount();
    els.pluginInspector?.querySelector("h2")?.focus({ preventScroll: true });
  }
  updateChrome();
  emitAppEvent("state:changed", getStateForPlugins());
}
function closePluginMenu() {
  if (els.pluginMenu) els.pluginMenu.hidden = true;
  els.pluginMenuBtn?.setAttribute("aria-expanded", "false");
}
function togglePluginMenu() {
  if (!els.pluginMenu || !els.pluginMenuBtn) return;
  if (!els.pluginMenu.hidden) {
    closePluginMenu();
    return;
  }
  const items = getPluginMenuItems();
  if (!items.length) {
    closePluginMenu();
    return;
  }
  closeContextMenu();
  const groups = /* @__PURE__ */ new Map();
  for (const item of items) {
    const group = item.group || "\u63D2\u4EF6";
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(item);
  }
  els.pluginMenu.innerHTML = `<div class="plugin-menu-caption">\u6269\u5C55\u52A8\u4F5C <span>${items.length}</span></div>${[...groups.entries()].map(([group, entries]) => `<div class="plugin-menu-group"><div class="plugin-menu-group-name">${esc(group)}</div>${entries.map((item) => `<button type="button" class="plugin-menu-item" role="menuitem" data-plugin-menu-key="${esc(item.key)}"><span class="plugin-menu-glyph" aria-hidden="true">${pluginIcon(item.icon, "\u2726")}</span><span class="plugin-menu-copy"><strong>${esc(item.label)}</strong>${item.description ? `<small>${esc(item.description)}</small>` : ""}</span></button>`).join("")}</div>`).join("")}`;
  els.pluginMenu.hidden = false;
  els.pluginMenuBtn.setAttribute("aria-expanded", "true");
  const rect = els.pluginMenuBtn.getBoundingClientRect();
  const width = Math.min(300, Math.max(220, window.innerWidth - 16));
  els.pluginMenu.style.width = `${width}px`;
  els.pluginMenu.style.top = `${Math.round(rect.bottom + 8)}px`;
  els.pluginMenu.style.left = `${Math.max(8, Math.min(window.innerWidth - width - 8, rect.right - width))}px`;
  els.pluginMenu.style.maxHeight = `${Math.max(140, window.innerHeight - rect.bottom - 22)}px`;
}
function pluginViewInitMessage(view) {
  const pluginTheme = getPluginTheme(state.prefs.pluginTheme);
  return { type: "ling:init", pluginId: view.pluginId, theme: { mode: pluginTheme?.mode || state.prefs.theme, accent: state.prefs.accent || pluginTheme?.tokens?.accent || "#b55335" }, language: state.prefs.language || "zh" };
}
function renderPluginView() {
  if (!els.pluginView) return;
  const view = currentPluginView();
  if (!view) {
    els.pluginView.hidden = true;
    els.pluginView.innerHTML = "";
    return;
  }
  els.pluginView.hidden = false;
  els.pluginView.innerHTML = `<div class="plugin-view-shell"><header class="plugin-view-bar"><div class="plugin-view-heading"><span class="eyebrow">PLUGIN WORKSPACE</span><h2>${esc(view.title)}</h2>${view.description ? `<p>${esc(view.description)}</p>` : ""}</div><button type="button" class="btn btn-outline btn-sm" data-plugin-view-back>\u2190 \u8FD4\u56DE\u5199\u4F5C</button></header><div class="plugin-view-frame-wrap"><iframe class="plugin-view-frame" title="${esc(view.title)}" sandbox="allow-scripts allow-forms allow-downloads allow-modals allow-popups"></iframe></div></div>`;
  const frame = els.pluginView.querySelector("iframe");
  if (!frame) return;
  const sendInit = () => {
    try {
      frame.contentWindow?.postMessage(pluginViewInitMessage(view), "*");
    } catch {
    }
  };
  frame.addEventListener("load", sendInit);
  if (typeof view.html === "string") frame.srcdoc = view.html;
  else frame.src = view.src;
  setTimeout(sendInit, 80);
}
async function openPluginView(key) {
  const view = getPluginViews().find((item) => item.key === key);
  if (!view) {
    notify("\u8FD9\u4E2A\u63D2\u4EF6\u89C6\u56FE\u5F53\u524D\u4E0D\u53EF\u7528\u3002", { type: "info" });
    return;
  }
  if (state.activePluginView === key) {
    if (isMobileViewport()) toggleSidebar(false);
    return;
  }
  if (state.editorRuntime) await saveCurrent({ silent: true }).catch(() => {
  });
  closeDrawer();
  closeContextMenu();
  closePalette({ restoreFocus: false });
  closePluginMenu();
  state.activePluginView = key;
  renderSidebar();
  renderWelcome();
  renderPluginView();
  updateChrome();
  emitAppEvent("state:changed", getStateForPlugins());
  if (isMobileViewport()) toggleSidebar(false);
}
function closePluginView() {
  if (!state.activePluginView) return;
  state.activePluginView = null;
  renderSidebar();
  renderWelcome();
  renderPluginView();
  updateChrome();
  emitAppEvent("state:changed", getStateForPlugins());
  if (state.editorRuntime?.focus) {
    try {
      state.editorRuntime.focus();
    } catch {
    }
  }
}
function syncPluginContributions({ persistMissing = true } = {}) {
  state.pluginHost?.mountSlots(els.pluginHeaderActions, els.pluginStatus);
  renderPinnedTools();
  if (persistMissing && state.prefs.pluginTheme && !getPluginTheme(state.prefs.pluginTheme)) {
    state.prefs.pluginTheme = "";
    state.prefs.theme = THEMES[state.prefs.themeFallback] ? state.prefs.themeFallback : "light";
    state.prefsDirty = true;
    schedulePrefsSave();
  }
  if (state.prefs.pluginLayout) {
    const layout = getPluginLayout(state.prefs.pluginLayout);
    const layoutBase = state.prefs.pluginLayoutBase ? snapshotLayoutPreferences(state.prefs.pluginLayoutBase) : null;
    let refreshed;
    if (layout && layoutBase) refreshed = mergePreferences({ ...state.prefs, ...layoutBase, ...layout.preferences, pluginLayout: layout.key, pluginLayoutBase: layoutBase });
    else if (persistMissing) refreshed = mergePreferences({ ...state.prefs, ...layoutBase || {}, pluginLayout: "", pluginLayoutBase: null });
    if (refreshed && JSON.stringify(refreshed) !== JSON.stringify(state.prefs)) {
      state.prefs = refreshed;
      state.prefsDirty = true;
      schedulePrefsSave();
    }
  }
  if (state.activePluginView && !currentPluginView()) {
    state.activePluginView = null;
    renderWelcome();
  }
  if (state.activeInspectorKey && !currentInspectorPanel()) {
    state.activeInspectorKey = null;
    teardownInspector();
  }
  renderPluginNav();
  renderPluginView();
  applyPreferences();
  updateChrome();
  if (state.editorRuntime) renderEditorToolbar();
  emitAppEvent("state:changed", getStateForPlugins());
}
function getStateForPlugins() {
  const book = activeBook();
  return {
    userId: state.user?.id || null,
    user: state.user,
    authMode: state.authMode,
    books: state.books,
    activeBookId: book?.id || null,
    activeBookTitle: book?.title || "",
    activeBookWordCount: book?.wordCount || 0,
    activeChapterCount: book?.chapters?.length || 0,
    activeChapterId: state.activeChapterId,
    activeChapterTitle: state.chapter?.title || "",
    activeChapterDocType: state.chapter?.docType || null,
    activeChapterWordCount: activeChapterMeta()?.wordCount || 0,
    editorMode: state.editorFallback ? `${state.chapter?.docType === "markdown" ? "markdown" : state.chapter?.docType === "plain" ? "plain" : "rich"}-readonly` : state.editorRuntime?.type || null,
    richEditorEnabled: state.prefs.richEditorEnabled !== false,
    activeBook,
    access: state.access,
    drawerOpen: state.drawerOpen,
    drawerTab: state.drawerTab,
    focusMode: state.focusMode,
    sidebarOpen: state.sidebarOpen,
    outlineOpen: state.outlineOpen,
    plugins: state.plugins,
    archivedPlugins: state.archivedPlugins,
    theme: state.prefs.theme,
    pluginTheme: state.prefs.pluginTheme || "",
    activePluginView: state.activePluginView,
    activeInspectorKey: state.activeInspectorKey,
    language: state.prefs.language
  };
}
function pluginAppFacade() {
  return {
    events: appEvents,
    getState: getStateForPlugins,
    getPreferences: () => JSON.parse(JSON.stringify(state.prefs)),
    getActiveChapter: () => state.chapter ? { ...state.chapter, access: state.access } : null,
    saveCurrent: () => saveCurrent(),
    getEditorSelectionText: () => state.editorRuntime?.getSelectionText?.() || "",
    insertText: (text, options) => insertIntoEditor(text, options),
    notify: (message, options) => notify(message, options),
    openExtensions: (tab = "tools", panelKey = null) => openDrawer(tab, panelKey),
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
window.lingApp = pluginAppFacade();
var appEventsBound = false;
function bindAppEvents() {
  if (appEventsBound) return;
  appEventsBound = true;
  els.topActions?.addEventListener("click", (event) => {
    if (event.target.closest("#plugin-menu-btn")) {
      togglePluginMenu();
      return;
    }
    const pinned = event.target.closest("[data-pinned-tool]");
    if (pinned) void openDrawerTool(pinned.dataset.pinnedTool, event);
  });
  document.addEventListener("click", (event) => {
    if (els.pluginMenu?.hidden) return;
    if (event.target.closest("#plugin-menu") || event.target.closest("#plugin-menu-btn")) return;
    closePluginMenu();
  });
}
function setupEditorBridge() {
}
function setSaveState(label, kind = "saved") {
  if (!els.syncStatus) return;
  if (els.syncStatus.textContent !== label) els.syncStatus.textContent = label;
  els.syncStatus.dataset.state = kind;
  if (els.savedAt) els.savedAt.textContent = "";
  const retry = id("retry-save-btn");
  if (retry) retry.hidden = !state.editorRuntime || !["error", "offline-error"].includes(kind);
}
function renderChapterSaveState(session = state.editor?.save) {
  if (!session) return;
  if (session.readOnly) {
    setSaveState("\u53EA\u8BFB\u67E5\u770B", "readonly");
    return;
  }
  if (session.saving) {
    setSaveState("\u4FDD\u5B58\u4E2D\u2026", "syncing");
    return;
  }
  const dirty = session.revision > session.serverRevision;
  const local = dirty && session.localRevision >= session.revision;
  if (session.titleFailed) {
    setSaveState("\u6807\u9898\u4FDD\u5B58\u672A\u786E\u8BA4", "error");
  } else if (session.failed) {
    setSaveState(local ? "\u672C\u673A\u8349\u7A3F\u5F85\u540C\u6B65" : "\u4FDD\u5B58\u672A\u786E\u8BA4", local ? "offline" : "error");
  } else if (session.connection === "offline") {
    setSaveState(local ? "\u672C\u673A\u8349\u7A3F\u5F85\u540C\u6B65" : "\u79BB\u7EBF \xB7 \u53EF\u7EE7\u7EED\u5199", "offline");
  } else if (session.connection !== "ready") {
    setSaveState("\u8FDE\u63A5\u4E66\u623F\u4E2D\u2026", "syncing");
  } else if (dirty || session.titleDirty) {
    setSaveState("\u7B49\u5F85\u4FDD\u5B58\u2026", "syncing");
  } else {
    const time = state.lastSavedAt ? ` \xB7 ${fmtTime(state.lastSavedAt)}` : "";
    setSaveState(`\u5DF2\u4FDD\u5B58\u5230\u4E66\u623F${time}`, "saved");
  }
  if (session.failed && local && !session.titleFailed) id("retry-save-btn")?.removeAttribute("hidden");
}
function scheduleChapterSave(session = state.editor?.save) {
  if (!session || session.readOnly) return;
  clearTimeout(session.timer);
  session.timer = setTimeout(() => {
    if (state.editor?.save === session) void saveCurrent({ silent: true });
  }, state.prefs.autosaveDelay);
}
function updateStats() {
  const book = activeBook();
  const total = book?.wordCount || 0;
  if (els.bookStat) els.bookStat.textContent = book ? `\u5168\u4E66 ${total.toLocaleString()} \u5B57` : "\u5168\u4E66 0 \u5B57";
  if (els.chapterStat) els.chapterStat.textContent = state.chapter ? `\u672C\u7AE0 ${(activeChapterMeta()?.wordCount || 0).toLocaleString()} \u5B57` : "\u672C\u7AE0 0 \u5B57";
  if (els.extensionsCount) els.extensionsCount.textContent = String(state.plugins.filter((plugin) => plugin.active).length);
}
function updateChrome() {
  const book = activeBook();
  const chapter = state.chapter;
  const activeView = currentPluginView();
  const hasChapter = Boolean(chapter && !activeView);
  if (id("bookshelf-home")) id("bookshelf-home").hidden = !chapter && !activeView;
  if (els.breadcrumb) {
    els.breadcrumb.innerHTML = activeView ? `<span class="crumb-book">${esc(book?.title || "\u63D2\u4EF6\u5DE5\u4F5C\u53F0")}</span><span class="crumb-sep">/</span><span class="crumb-chapter">${esc(activeView.title)}</span>` : book ? `<span class="crumb-book">${esc(book.title || "\u672A\u547D\u540D\u4E66\u7C4D")}</span>${hasChapter ? `<span class="crumb-sep">/</span><span class="crumb-chapter">${esc(chapter.title || "\u672A\u547D\u540D\u7AE0\u8282")}</span>` : ""}` : "\u7FCE \xB7 \u5199\u4F5C\u5DE5\u4F5C\u53F0";
  }
  const role = myRole();
  const writable = !chapter || state.access?.canWrite !== false;
  const show = (node, flag) => {
    if (node) node.hidden = !flag;
  };
  show(els.returnSearchBtn, hasChapter && state.extra.searchReturn?.chapterId === state.activeChapterId);
  show(els.membersBtn, Boolean(book));
  show(els.trashBtn, Boolean(state.user));
  show(els.adminBtn, Boolean(isAdmin()));
  show(els.outlineBtn, Boolean(book) && !activeView);
  show(els.searchBtn, Boolean(state.books.length));
  const pluginMenuItems = getPluginMenuItems();
  show(els.pluginMenuBtn, pluginMenuItems.length > 0);
  if (!pluginMenuItems.length) closePluginMenu();
  syncInspectorMount();
  show(els.chapterOutlineBtn, hasChapter);
  show(els.historyBtn, hasChapter);
  show(els.convertBtn, hasChapter);
  if (els.convertBtn) {
    els.convertBtn.disabled = !writable || state.editorFallback !== null;
    els.convertBtn.title = !writable ? "\u53EA\u8BFB\u6210\u5458\u4E0D\u80FD\u8F6C\u6362\u683C\u5F0F" : state.editorFallback ? "\u5F53\u524D\u7F16\u8F91\u5668\u4E0D\u53EF\u7528\uFF0C\u7AE0\u8282\u53EA\u8BFB\u4FDD\u62A4\uFF1B\u6062\u590D\u7F16\u8F91\u5668\u540E\u518D\u8F6C\u6362\u683C\u5F0F" : "\u8F6C\u6362\u7AE0\u8282\u683C\u5F0F\uFF08\u7EAF\u6587\u672C / Markdown / \u5BCC\u6587\u672C\uFF09";
  }
  if (els.historyBtn) els.historyBtn.disabled = !writable;
  if (els.historyBtn) els.historyBtn.title = writable ? "\u5386\u53F2\u7248\u672C\u4E0E\u6062\u590D" : "\u53EA\u8BFB\u6210\u5458\u53EF\u67E5\u770B\uFF1F\u4EC5\u7F16\u8F91\u8005\u4EE5\u4E0A\u53EF\u7528";
  if (els.docBadge) els.docBadge.textContent = hasChapter ? docTypeLabel(chapter.docType) : "";
  if (els.publishBadge) {
    const protectedView = Boolean(hasChapter && state.editorFallback);
    els.publishBadge.hidden = !hasChapter || writable && !protectedView;
    els.publishBadge.textContent = protectedView ? "\u53EA\u8BFB\u4FDD\u62A4" : "\u53EA\u8BFB";
    els.publishBadge.title = protectedView ? "\u5BF9\u5E94\u683C\u5F0F\u7684\u7F16\u8F91\u5668\u4E0D\u53EF\u7528\uFF1A\u4EC5\u53EA\u8BFB\u67E5\u770B\u4E0E\u5BFC\u51FA\uFF0C\u539F\u7A3F\u4E0D\u4F1A\u964D\u7EA7\u4FDD\u5B58" : "\u4F60\u5728\u672C\u4E66\u7684\u89D2\u8272\u662F\u67E5\u770B\u8005";
  }
  if (els.chapterTitle) {
    const title = els.chapterTitle;
    const chapterId = hasChapter ? chapter.id : "";
    if (title.dataset.chapterId !== chapterId || !state.editor?.save?.titleDirty && document.activeElement !== title) {
      title.value = chapter?.title || "";
    }
    title.dataset.chapterId = chapterId;
    title.disabled = !writable || !hasChapter || Boolean(state.editorFallback);
    title.placeholder = hasChapter ? "\u7AE0\u8282\u6807\u9898" : "";
  }
  if (els.extensionsBtn) els.extensionsBtn.title = state.prefs.language === "en" ? "Extensions" : "\u6269\u5C55\u4E2D\u5FC3";
  updateStats();
}
var scheduleLibraryRefresh = debounce(async () => {
  try {
    await refreshLibrary({ keepEditor: true });
  } catch (error) {
    console.error(error);
  }
}, 220);
function connectEvents() {
  if (state.eventSource) state.eventSource.close();
  const es = new EventSource("/api/events");
  state.eventSource = es;
  const syncCloudPlugins = () => {
    if (cloudPluginGoverned() && state.eventSource === es) void loadPlugins({ quiet: true });
  };
  es.addEventListener("ready", () => {
    if (state.eventSource !== es) return;
    state.connection = "connected";
    if (!state.chapter) setSaveState("\u5728\u7EBF", "saved");
    syncCloudPlugins();
  });
  es.addEventListener("plugins.changed", syncCloudPlugins);
  clearInterval(state.extra.cloudPluginSyncTimer);
  if (cloudBookroomInfo) state.extra.cloudPluginSyncTimer = setInterval(syncCloudPlugins, 3e4);
  es.addEventListener("library:changed", scheduleLibraryRefresh);
  es.addEventListener("library:reset", async () => {
    notify("\u670D\u52A1\u5668\u5DF2\u4ECE\u5907\u4EFD\u6062\u590D\uFF0C\u6B63\u5728\u91CD\u65B0\u8F7D\u5165\u4E66\u7A3F\u2026", { type: "info" });
    await hardReloadLibrary({ reloadPreferences: true });
  });
  for (const name of ["book.created", "book.updated", "book.deleted", "book.restored", "book.purged", "chapter.created", "chapter.updated", "chapter.deleted", "chapter.restored", "chapter.converted", "chapter.purged", "chapters.reordered", "volume.created", "volume.updated", "volume.deleted", "outline.updated", "chapter.restored-version", "trash.changed"]) {
    es.addEventListener(name, (event) => {
      let payload = null;
      try {
        payload = JSON.parse(event.data);
      } catch {
      }
      scheduleLibraryRefresh();
      if (name === "chapter.updated" && payload?.chapter?.id === state.activeChapterId && payload.chapter.title && !state.editor?.save?.titleDirty && document.activeElement !== els.chapterTitle) {
        state.chapter.title = payload.chapter.title;
        updateChrome();
      }
      if ((name === "chapter.deleted" || name === "chapter.purged") && payload?.chapterId === state.activeChapterId) {
        closeDrawer();
        showWelcome().catch(console.error);
      }
      if ((name === "book.deleted" || name === "book.purged") && payload?.bookId === state.currentBookId && state.activeChapterId) {
        closeDrawer();
        showWelcome().catch(console.error);
      }
    });
  }
  es.addEventListener("chapter.saved", (event) => {
    let payload = null;
    try {
      payload = JSON.parse(event.data);
    } catch {
    }
    scheduleLibraryRefresh();
    if (payload?.chapter?.id === state.activeChapterId) {
      if (payload.chapter.title && !state.editor?.save?.titleDirty && document.activeElement !== els.chapterTitle) state.chapter.title = payload.chapter.title;
    }
    emitAppEvent("chapter:saved", { chapterId: payload?.chapter?.id, delta: payload?.delta, actorId: payload?.actorId });
  });
  es.addEventListener("users.changed", scheduleLibraryRefresh);
  es.onerror = () => {
    if (state.eventSource !== es) return;
    state.connection = "offline";
    if (!state.chapter) setSaveState("\u5B9E\u65F6\u8FDE\u63A5\u4E2D\u65AD\uFF0C\u6B63\u5728\u91CD\u8BD5\u2026", "offline");
    if (!state.extra.authProbeTimer) {
      state.extra.authProbeTimer = setTimeout(() => {
        state.extra.authProbeTimer = null;
        api.get("/api/auth/me").catch((error) => {
          if (error instanceof ApiError && error.status === 401) handleSessionInvalid();
        });
      }, 450);
    }
  };
}
async function refreshLibrary(options = {}) {
  const { bookId = null, chapterId = null } = options;
  const { books } = await api.get("/api/library");
  state.books = books;
  const book = books.find((item) => item.id === (bookId || state.currentBookId)) || books[0] || null;
  const activeBookEntry = state.activeChapterId && books.find((item) => item.chapters.some((chapter) => chapter.id === state.activeChapterId));
  if (!activeBookEntry && state.activeChapterId) {
    void destroyEditor();
    state.activeChapterId = null;
    state.chapter = null;
    state.access = null;
  }
  if (activeBookEntry) state.currentBookId = activeBookEntry.id;
  else if (!state.activeChapterId) state.currentBookId = book?.id || null;
  renderSidebar();
  renderWelcome();
  updateChrome();
  if (chapterId && book?.chapters.some((chapter) => chapter.id === chapterId)) await openChapter(book.id, chapterId);
  else if (!state.activeChapterId && (state.activePluginView || state.editorRuntime)) await showWelcome();
  if (state.currentBookId) localStorage.setItem("ling.lastBook", state.currentBookId);
  if (state.outlineOpen) renderOutlinePanel();
  if (state.drawerOpen) renderDrawer();
  if (state.paletteOpen) openPalette(els.paletteInput?.value || "");
}
async function reloadPreferencesAfterRestore() {
  try {
    const result = await api.get("/api/user/preferences");
    if (result?.preferences) {
      state.prefs = mergePreferences(result.preferences);
      state.prefsDirty = false;
      if (state.user) state.user.preferences = result.preferences;
      syncPluginContributions();
      renderWelcome();
    }
  } catch (error) {
    console.warn("\u6062\u590D\u540E\u8BFB\u53D6\u8D26\u53F7\u504F\u597D\u5931\u8D25\uFF0C\u8BF7\u5237\u65B0\u9875\u9762\u3002", error);
  }
}
async function hardReloadLibrary({ reloadPreferences = false } = {}) {
  if (reloadPreferences) await reloadPreferencesAfterRestore();
  const current = state.activeChapterId;
  const bookId = state.currentBookId;
  destroyEditor();
  state.activeChapterId = null;
  state.chapter = null;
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
    els.bookList.innerHTML = '<div class="book-empty"><strong>\u4E66\u67B6\u8FD8\u662F\u7A7A\u7684</strong><p>\u70B9\u4E0A\u9762\u7684\u300C\u65B0\u5EFA\u300D\uFF0C\u4E3A\u7B2C\u4E00\u672C\u4E66\u8D77\u4E2A\u540D\u5B57\u3002</p></div>';
    return;
  }
  if (state.extra.batchBookId !== state.currentBookId) {
    state.extra.batchBookId = null;
    state.checkedChapters = /* @__PURE__ */ new Set();
  }
  const checked = state.checkedChapters || /* @__PURE__ */ new Set();
  els.bookList.innerHTML = state.books.map((book) => {
    const active = book.id === state.currentBookId;
    const editable = ["owner", "editor"].includes(book.role);
    const selecting = editable && state.extra.batchBookId === book.id;
    const roleLabel = { owner: "\u4E66\u4E3B", editor: "\u7F16\u8F91", viewer: "\u53EA\u8BFB" }[book.role] || "";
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
      const name = esc(chapter.title || "\u672A\u547D\u540D\u7AE0\u8282");
      return `<div class="chapter-row ${isActive ? "is-active" : ""}" data-book-id="${esc(book.id)}" data-chapter-id="${esc(chapter.id)}" draggable="${editable && !selecting}" title="${name}">
        ${selecting ? `<input type="checkbox" class="chapter-check" data-action="check-chapter" data-chapter-id="${esc(chapter.id)}" aria-label="\u9009\u62E9\u7AE0\u8282 ${name}" ${checked.has(chapter.id) ? "checked" : ""}>` : ""}
        <button class="chapter-select" type="button" data-action="select-chapter" data-book-id="${esc(book.id)}" data-chapter-id="${esc(chapter.id)}" ${isActive ? 'aria-current="page"' : ""} aria-label="${name}"><span class="chapter-name">${name}</span><span class="chapter-meta" aria-hidden="true"><span class="chapter-wordcount">${Number(chapter.wordCount || 0).toLocaleString()}</span>${chapter.docType === "rich" ? '<span class="doc-dot" title="\u5BCC\u6587\u672C\u7AE0\u8282">\u5BCC</span>' : ""}${(chapter.tags || []).slice(0, 2).map((tag) => `<span class="tag-dot">#${esc(tag)}</span>`).join("")}</span></button>
        <button class="chapter-menu" type="button" data-action="chapter-menu" data-book-id="${esc(book.id)}" data-chapter-id="${esc(chapter.id)}" title="\u7AE0\u8282\u64CD\u4F5C" aria-label="\u7AE0\u8282\u64CD\u4F5C\uFF1A${esc(chapter.title || "\u672A\u547D\u540D\u7AE0\u8282")}">\u22EF</button>
      </div>`;
    };
    const groupsHtml = groups.map(({ volume, chapters: list }) => volume ? `<div class="volume-block" data-volume-id="${esc(volume.id)}"><div class="volume-head"><span class="volume-name">\u25BE ${esc(volume.title)}</span><button type="button" class="volume-menu" data-action="volume-menu" data-book-id="${esc(book.id)}" data-volume-id="${esc(volume.id)}" title="\u5206\u5377\u64CD\u4F5C">\u22EF</button></div>${list.map(chapterHtml).join("") || '<div class="volume-empty">\u8FD9\u4E00\u5377\u8FD8\u6CA1\u6709\u7AE0\u8282</div>'}</div>` : `<div class="chapter-list" data-book-id="${esc(book.id)}">${list.map(chapterHtml).join("")}</div>`).join("");
    return `<section class="book-card ${active ? "is-active" : ""}" data-book-id="${esc(book.id)}">
      <div class="book-head">
        <button class="book-select" type="button" data-action="open-book" data-book-id="${esc(book.id)}" aria-expanded="${active}" aria-controls="book-tree-${esc(book.id)}" title="\u6253\u5F00\u300A${esc(book.title || "\u672A\u547D\u540D\u4E66\u7C4D")}\u300B"><span class="book-title">${esc(book.title || "\u672A\u547D\u540D\u4E66\u7C4D")}</span><span class="book-sub">${chapters.length} \u7AE0 \xB7 ${Number(book.wordCount || 0).toLocaleString()} \u5B57 \xB7 ${roleLabel}</span></button>
        <button class="book-menu" type="button" data-action="book-menu" data-book-id="${esc(book.id)}" title="\u4E66\u7C4D\u64CD\u4F5C" aria-label="\u4E66\u7C4D\u64CD\u4F5C\uFF1A${esc(book.title || "\u672A\u547D\u540D\u4E66\u7C4D")}">\u22EF</button>
      </div>
      <div class="book-body" id="book-tree-${esc(book.id)}" ${active ? "" : "hidden"}>${groupsHtml}
        ${editable ? `<div class="tree-add-row"><button class="tree-add" type="button" data-action="new-chapter" data-book-id="${esc(book.id)}">\uFF0B \u65B0\u5EFA\u7AE0\u8282</button><button class="tree-add" type="button" data-action="new-volume" data-book-id="${esc(book.id)}">\uFF0B \u5206\u5377</button>${chapters.length && !selecting ? `<button class="tree-add" type="button" data-action="batch-start" data-book-id="${esc(book.id)}">\u6279\u91CF\u9009\u62E9</button>` : ""}</div>` : ""}
      </div>
    </section>`;
  }).join("");
  if (state.extra.batchBookId) {
    const bar = document.createElement("div");
    bar.className = "batch-bar";
    bar.innerHTML = `<span role="status">\u5DF2\u9009 ${checked.size} \u7AE0</span><button type="button" class="link-btn" data-action="batch-move" ${checked.size ? "" : "disabled"}>\u79FB\u52A8\u5230\u5206\u5377</button><button type="button" class="link-btn danger" data-action="batch-delete" ${checked.size ? "" : "disabled"}>\u79FB\u5165\u56DE\u6536\u7AD9</button><button type="button" class="link-btn" data-action="batch-clear">\u9000\u51FA</button>`;
    els.bookList.prepend(bar);
  }
  if (focused?.dataset.action) {
    const replacement = $$("[data-action]", els.bookList).find((item) => ["action", "bookId", "chapterId", "volumeId"].every((key) => item.dataset[key] === focused.dataset[key]));
    replacement?.focus({ preventScroll: true });
  }
}
function shelfRecentKey() {
  return `ling.shelf.recent:${state.user?.id || "local"}`;
}
function recentBookIds() {
  try {
    const saved = JSON.parse(localStorage.getItem(shelfRecentKey()) || "null");
    return shelfIds(saved ?? [JSON.parse(localStorage.getItem("ling.lastPlace") || "null")?.bookId], state.books);
  } catch {
    return [];
  }
}
function trackShelfBook(bookId) {
  try {
    localStorage.setItem(shelfRecentKey(), JSON.stringify(rememberBook(recentBookIds(), bookId, state.books)));
  } catch {
  }
}
function bookshelfMarkup() {
  const wood = state.prefs.bookshelfWood === true;
  const row = (heading, ids, action = "") => {
    const selected = ids.map((key) => state.books.find((book) => book.id === key));
    return `<div class="shelf-heading"><h3>${heading}</h3>${action}</div><div class="shelf-row${wood ? " shelf-wood" : ""}">${selected.map((book) => `<button type="button" class="shelf-book" data-action="shelf-book" data-book-id="${esc(book.id)}"><span class="shelf-cover"><strong>${esc(book.title)}</strong><small>${book.chapters.length} \u7AE0</small></span>${wood ? `<span class="shelf-preview" aria-hidden="true"><strong>${esc(book.title)}</strong><small data-preview>\u6682\u65E0\u9884\u89C8</small></span>` : ""}</button>`).join("") || '<p class="hint-text">\u8FD9\u91CC\u8FD8\u6CA1\u6709\u4E66\u3002</p>'}</div>`;
  };
  return `<section class="panel bookshelf"><div class="panel-head"><h2>\u6211\u7684\u4E66\u67B6</h2><div class="shelf-actions"><button class="shelf-toggle" type="button" role="switch" aria-checked="${wood}" aria-label="\u5F00\u542F\u7FFB\u4E66\u9884\u89C8" title="\u5207\u6362\u4E66\u67B6\u6837\u5F0F" data-action="shelf-mode"><span aria-hidden="true"></span></button><button class="btn btn-outline btn-sm" type="button" data-action="shelf-all">\u5168\u90E8\u4E66\u7C4D</button></div></div>${row("\u6700\u8FD1\u6253\u5F00", recentBookIds())}${row("\u6211\u7684\u9648\u5217", shelfIds(state.prefs.bookshelfPinned, state.books), '<button class="btn btn-outline btn-sm" type="button" data-action="shelf-pick">\u9009\u62E9\u4E66\u7C4D</button>')}</section>`;
}
async function openReviewExtras(chapterId, kind) {
  const root = document.createElement("section");
  const share = kind === "share";
  const route = share ? `/api/chapters/${encodeURIComponent(chapterId)}/shares` : "/api/review/operation-log";
  root.innerHTML = share ? '<form class="form-stack"><label>\u6709\u6548\u671F <select name="days"><option value="1">24 \u5C0F\u65F6</option><option value="7">7 \u5929</option><option value="30">30 \u5929</option></select></label><label>\u8BBF\u95EE\u5BC6\u7801\uFF08\u53EF\u9009\uFF09 <input name="password" type="password" autocomplete="new-password" minlength="8" maxlength="128"></label><p>\u5206\u4EAB\u53EA\u8BFB\u6587\u5B57\u5FEB\u7167\uFF0C\u4E0D\u8DDF\u968F\u6B63\u6587\u66F4\u65B0\u3002</p><button class="btn btn-primary">\u751F\u6210</button></form><label data-link hidden>\u590D\u5236\u8BD5\u8BFB\u94FE\u63A5 <input readonly></label><div data-rows></div>' : '<label>\u7B5B\u9009\u64CD\u4F5C <select data-event><option value="">\u5168\u90E8</option></select></label><div data-rows></div>';
  openModal({
    title: `\u534F\u4F5C\u5BA1\u9605 \xB7 ${share ? "\u53EA\u8BFB\u5206\u4EAB" : "\u64CD\u4F5C\u65E5\u5FD7"}`,
    body: root,
    submitLabel: "\u8FD4\u56DE\u6279\u6CE8",
    cancelLabel: "",
    onSubmit: () => openChapterComments()
  });
  const rows = $("[data-rows]", root);
  async function load() {
    const data = await api.get(route);
    if (!root.isConnected) return;
    if (share) {
      rows.innerHTML = data.shares.map((item) => `<p>${esc(fmtDateTime(item.expiresAt))} \u5230\u671F \xB7 ${item.passwordProtected ? "\u6709\u5BC6\u7801" : "\u65E0\u5BC6\u7801"} <button type="button" class="link-btn" data-revoke="${esc(item.id)}">\u64A4\u9500</button></p>`).join("") || "<p>\u6CA1\u6709\u6709\u6548\u5206\u4EAB\u3002</p>";
      return;
    }
    const labels = { "book.created": "\u65B0\u5EFA\u4E66\u7C4D", "book.deleted": "\u4E66\u7C4D\u79FB\u5165\u56DE\u6536\u7AD9", "book.restored": "\u6062\u590D\u4E66\u7C4D", "book.purged": "\u5F7B\u5E95\u5220\u9664\u4E66\u7C4D", "chapter.created": "\u65B0\u5EFA\u7AE0\u8282", "chapter.deleted": "\u7AE0\u8282\u79FB\u5165\u56DE\u6536\u7AD9", "chapter.restored": "\u6062\u590D\u7AE0\u8282", "chapter.purged": "\u5F7B\u5E95\u5220\u9664\u7AE0\u8282", "chapter.restored-version": "\u6062\u590D\u5386\u53F2\u7248\u672C", "chapter.converted": "\u8F6C\u6362\u683C\u5F0F", "member.added": "\u6DFB\u52A0\u6210\u5458", "member.updated": "\u4FEE\u6539\u6210\u5458\u6743\u9650", "member.removed": "\u79FB\u9664\u6210\u5458", "book.transferred": "\u8F6C\u8BA9\u4E66\u7C4D", "member.left": "\u9000\u51FA\u534F\u4F5C", "backup.restored": "\u6062\u590D\u5907\u4EFD", "share.created": "\u521B\u5EFA\u5206\u4EAB", "share.revoked": "\u64A4\u9500\u5206\u4EAB" };
    const filter = $("[data-event]", root);
    for (const event of new Set(data.entries.map((row) => row.event))) filter.add(new Option(labels[event] || event, event));
    const render = () => {
      rows.innerHTML = data.entries.filter((row) => !filter.value || row.event === filter.value).map((row) => `<p>${esc(fmtDateTime(row.at))} \xB7 ${esc(labels[row.event] || row.event)} \xB7 ${esc(row.actor || "\u64CD\u4F5C\u8005\u672A\u77E5")}</p>`).join("") || "<p>\u6682\u65E0\u8BB0\u5F55\u3002</p>";
    };
    filter.onchange = render;
    render();
  }
  let pending = false;
  async function run(action) {
    if (pending) return;
    pending = true;
    try {
      await action();
      await load();
    } catch (error) {
      if (root.isConnected) notify(getErrorMessage(error), { type: "error" });
    } finally {
      pending = false;
    }
  }
  if (share) {
    const form = $("form", root);
    const link = $("[data-link]", root);
    form.onsubmit = (event) => {
      event.preventDefault();
      const input = new FormData(form);
      void run(async () => {
        if (state.activeChapterId !== chapterId || state.editorRuntime && !await saveCurrent()) throw Error("\u8BF7\u5148\u786E\u8BA4\u5F53\u524D\u7A3F\u4EF6\u5DF2\u4FDD\u5B58\u3002");
        const { token } = await api.post(route, { days: Number(input.get("days")), password: input.get("password") });
        form.reset();
        $("input", link).value = `${cloudBookroomInfo ? new URL("read-share.html", cloudBookroomInfo.address).href : `${location.origin}/read-share.html`}#${token}`;
        link.hidden = false;
      });
    };
    rows.onclick = (event) => {
      const button = event.target.closest("[data-revoke]");
      if (button) void run(async () => {
        await api.delete(`${route}/${encodeURIComponent(button.dataset.revoke)}`);
        link.hidden = true;
        $("input", link).value = "";
      });
    };
  }
  await run(() => {
  });
}
async function openChapterRevisions(chapterId) {
  const root = document.createElement("section");
  root.textContent = "\u6B63\u5728\u8BFB\u53D6\u4FEE\u8BA2\u8BB0\u5F55\u2026";
  openModal({
    title: "\u534F\u4F5C\u5BA1\u9605 \xB7 \u4FEE\u8BA2\u8BB0\u5F55",
    body: root,
    submitLabel: "\u8FD4\u56DE\u6279\u6CE8",
    cancelLabel: "",
    onSubmit: () => openChapterComments()
  });
  try {
    const { revisions } = await api.get(`/api/chapters/${encodeURIComponent(chapterId)}/revisions`);
    if (!root.isConnected || state.activeChapterId !== chapterId) return;
    root.innerHTML = `<p class="hint-text">\u6700\u8FD1 100 \u6761\u6B63\u6587\u53D8\u66F4\u3002\u534F\u4F5C\u5408\u5E76\u65E0\u6CD5\u53EF\u9760\u786E\u5B9A\u4F5C\u8005\u65F6\u663E\u793A\u300C\u4F5C\u8005\u672A\u77E5\u300D\u3002\u8FD9\u91CC\u53EA\u67E5\u770B\uFF0C\u4E0D\u4F1A\u6062\u590D\u65E7\u7A3F\u3002</p>${revisions.map((item) => `<details class="review-thread"><summary>${esc(fmtDateTime(item.createdAt))} \xB7 ${esc(item.author || "\u4F5C\u8005\u672A\u77E5")} \xB7 \u7B2C ${Number(item.line)} \u884C\u9644\u8FD1</summary><strong>\u4FEE\u6539\u524D</strong><pre class="history-preview">${esc(item.before || "\uFF08\u65E0\u6587\u5B57\uFF09")}</pre><strong>\u4FEE\u6539\u540E</strong><pre class="history-preview">${esc(item.after || "\uFF08\u65E0\u6587\u5B57\uFF09")}</pre></details>`).join("") || "<p>\u8FD8\u6CA1\u6709\u4FEE\u8BA2\u8BB0\u5F55\u3002</p>"}`;
  } catch (error) {
    if (root.isConnected) root.textContent = getErrorMessage(error);
  }
}
async function openChapterComments(selectedText) {
  const chapterId = state.activeChapterId;
  if (!chapterId) return;
  const quote = String(selectedText ?? state.editorRuntime?.getSelectionText?.() ?? "").trim().slice(0, 500);
  const route = `/api/chapters/${encodeURIComponent(chapterId)}/comments`;
  let showResolved = false;
  const load = async () => {
    const { threads } = await api.get(route);
    if (state.activeChapterId !== chapterId || !root.isConnected) return;
    const list = $("[data-review-list]", root);
    list.innerHTML = threads.filter((thread) => showResolved || !thread.resolved).map((thread) => `<article class="review-thread"><strong>${esc(thread.author.name)}</strong><small> \xB7 ${esc(fmtDateTime(thread.createdAt))}${thread.resolved ? " \xB7 \u5DF2\u89E3\u51B3" : ""}</small><blockquote>${esc(thread.quote)}</blockquote><p>${esc(thread.text)}</p>${thread.replies.map((reply) => `<p><strong>${esc(reply.author.name)}\uFF1A</strong>${esc(reply.text)}</p>`).join("")}<form data-review-reply="${esc(thread.id)}" class="shelf-actions"><input name="text" aria-label="\u56DE\u590D\u5185\u5BB9" required maxlength="2000" placeholder="\u5199\u4E00\u6761\u56DE\u590D"><button class="btn btn-outline btn-sm">\u56DE\u590D</button></form>${thread.author.id === state.user?.id || state.access?.role === "owner" ? `<button class="link-btn" type="button" data-review-resolve="${esc(thread.id)}" data-resolved="${thread.resolved}">${thread.resolved ? "\u91CD\u65B0\u6253\u5F00" : "\u6807\u8BB0\u5DF2\u89E3\u51B3"}</button>` : ""}</article>`).join("") || '<p class="hint-text">\u6CA1\u6709\u5339\u914D\u7684\u6279\u6CE8\u3002</p>';
  };
  const root = document.createElement("section");
  root.innerHTML = `<form data-review-create class="form-stack"><label class="field-label">\u5F15\u7528\u6B63\u6587<textarea name="quote" maxlength="500" rows="2" required placeholder="\u53EF\u5148\u5212\u9009\u6B63\u6587\uFF0C\u6216\u5728\u6B64\u7C98\u8D34\u539F\u53E5">${esc(quote)}</textarea></label><label class="field-label">\u6279\u6CE8<textarea name="text" maxlength="2000" rows="3" required></textarea></label><button class="btn btn-primary">\u53D1\u8868\u6279\u6CE8</button></form><label class="shelf-choice"><input type="checkbox" data-review-filter>\u663E\u793A\u5DF2\u89E3\u51B3</label><div data-review-list><p class="hint-text">\u6B63\u5728\u8BFB\u53D6\u6279\u6CE8\u2026</p></div>`;
  openModal({ title: "\u534F\u4F5C\u5BA1\u9605 \xB7 \u8BC4\u8BBA\u6279\u6CE8", body: root, hideActions: true });
  const revisionsButton = document.createElement("button");
  revisionsButton.type = "button";
  revisionsButton.className = "btn btn-outline btn-sm";
  revisionsButton.textContent = "\u4FEE\u8BA2\u8BB0\u5F55";
  revisionsButton.onclick = () => {
    void openChapterRevisions(chapterId);
  };
  root.prepend(revisionsButton);
  for (const [kind, label, allowed] of [["share", "\u53EA\u8BFB\u5206\u4EAB", state.access?.role === "owner"], ["log", "\u64CD\u4F5C\u65E5\u5FD7", state.user?.role === "owner"]]) {
    if (!allowed) continue;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn btn-outline btn-sm";
    button.textContent = label;
    button.onclick = () => {
      void openReviewExtras(chapterId, kind);
    };
    revisionsButton.after(button);
  }
  let pending = false;
  const run = async (fn) => {
    if (pending || state.activeChapterId !== chapterId || !root.isConnected) return;
    pending = true;
    try {
      await fn();
      await load();
    } catch (error) {
      notify(getErrorMessage(error), { type: "error" });
    } finally {
      pending = false;
    }
  };
  root.addEventListener("change", (event) => {
    if (event.target.matches("[data-review-filter]")) {
      showResolved = event.target.checked;
      void run(() => {
      });
    }
  });
  root.addEventListener("submit", (event) => {
    event.preventDefault();
    const form = event.target;
    const data = Object.fromEntries(new FormData(form));
    const target = form.dataset.reviewReply ? `${route}/${encodeURIComponent(form.dataset.reviewReply)}` : route;
    void run(async () => {
      await api.post(target, data);
      form.elements.namedItem("text").value = "";
    });
  });
  root.addEventListener("click", (event) => {
    const button = event.target.closest("[data-review-resolve]");
    if (button) void run(() => api.patch(`${route}/${encodeURIComponent(button.dataset.reviewResolve)}`, { resolved: button.dataset.resolved !== "true" }));
  });
  await run(() => {
  });
}
function openShelfPicker(picking) {
  let selected = shelfIds(state.prefs.bookshelfPinned, state.books);
  const items = state.books.map((book) => picking ? `<label class="shelf-choice"><input type="checkbox" value="${esc(book.id)}" ${selected.includes(book.id) ? "checked" : ""}> ${esc(book.title)}</label>` : `<button class="btn btn-outline" type="button" data-modal-action="shelf-book" data-book-id="${esc(book.id)}">${esc(book.title)} \xB7 ${book.chapters.length} \u7AE0</button>`).join("");
  openModal({
    title: picking ? "\u9009\u62E9\u9648\u5217\u4E66\u7C4D" : "\u5168\u90E8\u4E66\u7C4D",
    body: `<div class="shelf-picker">${items || "<p>\u8FD8\u6CA1\u6709\u4E66\u7C4D\u3002</p>"}</div><p class="hint-text" data-shelf-count></p>`,
    hideActions: !picking,
    onAction: (action, button) => {
      if (action === "shelf-book") openShelfBook(button.dataset.bookId);
    },
    onSubmit: () => {
      state.prefs.bookshelfPinned = shelfIds(selected, state.books);
      state.prefsDirty = true;
      schedulePrefsSave();
      renderWelcome();
    }
  });
  if (!picking) return;
  const inputs = $$("input[type=checkbox]", els.modalBody);
  const sync = () => {
    for (const input of inputs) input.disabled = !input.checked && selected.length >= 4;
    $("[data-shelf-count]", els.modalBody).textContent = `\u5DF2\u9009 ${selected.length} / 4 \u672C \xB7 \u6309\u52FE\u9009\u987A\u5E8F\u6446\u653E`;
  };
  els.modalBody.onchange = (event) => {
    const input = event.target;
    if (!inputs.includes(input)) return;
    selected = input.checked ? [...selected, input.value] : selected.filter((key) => key !== input.value);
    sync();
  };
  sync();
}
function openShelfBook(bookId) {
  const book = state.books.find((item) => item.id === bookId);
  if (!book) return;
  trackShelfBook(book.id);
  renderWelcome();
  openModal({
    title: book.title,
    hideActions: true,
    body: `<div class="shelf-picker">${book.chapters.map((chapter) => `<button class="btn btn-outline" type="button" data-modal-action="shelf-chapter" data-chapter-id="${esc(chapter.id)}">${esc(chapter.title)}</button>`).join("") || "<p>\u8FD9\u672C\u4E66\u8FD8\u6CA1\u6709\u7AE0\u8282\u3002</p>"}</div>`,
    onAction: async (action, button) => {
      if (action === "shelf-chapter") {
        closeModal();
        await openChapter(book.id, button.dataset.chapterId);
      }
    }
  });
}
async function loadShelfPreview(button) {
  const target = $("[data-preview]", button);
  if (!target || target.dataset.loaded) return;
  const book = state.books.find((item) => item.id === button.dataset.bookId);
  const chapter = book?.chapters[0];
  if (!chapter) return;
  target.dataset.loaded = "pending";
  try {
    const { chapter: detail } = await api.get(`/api/chapters/${encodeURIComponent(chapter.id)}`);
    if (!target.isConnected || !state.books.some((item) => item.id === book.id)) return;
    const text = detail.content;
    const excerpt = Array.from(String(text || "").replace(/\s+/g, " ").trim());
    target.textContent = excerpt.length ? excerpt.slice(0, 65).join("") + (excerpt.length > 65 ? "\u2026" : "") : "\u6682\u65E0\u6B63\u6587";
    target.dataset.loaded = "true";
  } catch {
    target.textContent = "\u6682\u65F6\u65E0\u6CD5\u52A0\u8F7D\u9884\u89C8";
    delete target.dataset.loaded;
  }
}
function loadDashboardCards(view) {
  const pending = $("[data-dashboard-comments]", view);
  const today = $("[data-dashboard-today]", view);
  if (pending) void api.get("/api/review/pending-comments").then(({ count, items }) => {
    if (!pending.isConnected) return;
    pending.innerHTML = count ? `<p>${count} \u6761\u672A\u89E3\u51B3</p>${items.map((item) => `<button type="button" class="recent-item" data-action="open-review" data-book-id="${esc(item.bookId)}" data-chapter-id="${esc(item.chapterId)}"><span>${esc(item.bookTitle)}</span><strong>${esc(item.chapterTitle)}</strong></button>`).join("")}` : '<p class="hint-text">\u6CA1\u6709\u5F85\u5904\u7406\u6279\u6CE8\u3002</p>';
  }).catch(() => {
    if (pending.isConnected) pending.textContent = "\u6682\u65F6\u65E0\u6CD5\u8BFB\u53D6\u6279\u6CE8\u3002";
  });
  if (!today) return;
  if (!state.plugins.some((plugin) => plugin.id === "daily-goal" && plugin.active)) {
    today.textContent = "\u542F\u7528\u300C\u6BCF\u65E5\u76EE\u6807\u300D\u540E\u53EF\u67E5\u770B\u4ECA\u65E5\u8FDB\u5EA6\u3002";
    return;
  }
  void api.get("/api/ext/daily-goal/progress").then((result) => {
    if (!today.isConnected) return;
    const goal = Math.max(1, Number(result.goal) || 1);
    const added = Math.max(0, Number(result.added) || 0);
    today.innerHTML = `<p><strong>${added.toLocaleString()}</strong> / ${goal.toLocaleString()} \u5B57</p><progress aria-label="\u4ECA\u65E5\u5199\u4F5C\u8FDB\u5EA6" value="${Math.min(added, goal)}" max="${goal}"></progress>`;
  }).catch(() => {
    if (today.isConnected) today.textContent = "\u6682\u65F6\u65E0\u6CD5\u8BFB\u53D6\u5199\u4F5C\u8FDB\u5EA6\u3002";
  });
}
var dashboardCleanups = [];
function dashboardCards() {
  const available = [{ key: "comments", title: "\u5F85\u5904\u7406\u6279\u6CE8" }, { key: "today", title: "\u4ECA\u65E5\u5199\u4F5C" }, ...state.pluginHost?.getDashboardCards() || []];
  const order = Array.isArray(state.prefs.dashboardOrder) ? state.prefs.dashboardOrder : [];
  const hidden = Array.isArray(state.prefs.dashboardHidden) ? state.prefs.dashboardHidden : [];
  const byKey = new Map(available.map((card) => [card.key, card]));
  return [.../* @__PURE__ */ new Set([...order, ...byKey.keys()])].filter((key) => byKey.has(key)).map((key) => ({ ...byKey.get(key), visible: !hidden.includes(key) && (!byKey.get(key).mount || order.includes(key)) }));
}
function configureDashboard() {
  let draft = dashboardCards();
  const root = document.createElement("section");
  const render = () => {
    root.innerHTML = draft.map((card, index) => `<div class="shelf-actions"><label><input type="checkbox" data-card-visible="${index}" ${card.visible ? "checked" : ""}> ${esc(card.title)}</label><div><button type="button" class="btn btn-outline btn-sm" data-card-move="${index}" data-delta="-1" aria-label="\u4E0A\u79FB ${esc(card.title)}" ${index === 0 ? "disabled" : ""}>\u2191</button> <button type="button" class="btn btn-outline btn-sm" data-card-move="${index}" data-delta="1" aria-label="\u4E0B\u79FB ${esc(card.title)}" ${index === draft.length - 1 ? "disabled" : ""}>\u2193</button></div></div>`).join("") + '<button type="button" class="link-btn" data-card-reset>\u6062\u590D\u9ED8\u8BA4</button>';
  };
  root.onchange = (event) => {
    if (event.target.matches("[data-card-visible]")) draft[Number(event.target.dataset.cardVisible)].visible = event.target.checked;
  };
  root.onclick = (event) => {
    const btn = event.target.closest("[data-card-move]");
    if (btn) {
      const i = Number(btn.dataset.cardMove), j = i + Number(btn.dataset.delta);
      if (draft[j]) [draft[i], draft[j]] = [draft[j], draft[i]];
      render();
    } else if (event.target.closest("[data-card-reset]")) {
      draft = dashboardCards().sort((a, b) => ["comments", "today"].includes(a.key) && ["comments", "today"].includes(b.key) ? ["comments", "today"].indexOf(a.key) - ["comments", "today"].indexOf(b.key) : Number(Boolean(a.mount)) - Number(Boolean(b.mount)));
      draft.forEach((card) => {
        card.visible = !card.mount;
      });
      render();
    }
  };
  render();
  openModal({ title: "\u81EA\u5B9A\u4E49\u9996\u9875", body: root, onSubmit: () => {
    state.prefs.dashboardOrder = draft.map((card) => card.key);
    state.prefs.dashboardHidden = draft.filter((card) => !card.visible).map((card) => card.key);
    state.prefsDirty = true;
    schedulePrefsSave();
    renderWelcome();
  } });
}
function renderWelcome() {
  for (const cleanup of dashboardCleanups.splice(0)) {
    try {
      cleanup();
    } catch (error) {
      console.error(error);
    }
  }
  const activeView = currentPluginView();
  const hasChapter = Boolean(state.chapter && state.activeChapterId && !activeView);
  if (els.welcomeView) els.welcomeView.hidden = hasChapter || Boolean(activeView);
  if (els.editorView) els.editorView.hidden = !hasChapter;
  if (els.topbar) els.topbar.classList.toggle("editor-mode", hasChapter);
  scheduleEditorResizerPosition();
  if (hasChapter || activeView || !els.welcomeView) return;
  const P = state.prefs;
  const books = state.books;
  const totalWords = books.reduce((sum, book) => sum + (book.wordCount || 0), 0);
  const totalChapters = books.reduce((sum, book) => sum + (book.chapters?.length || 0), 0);
  const recent = books.flatMap((book) => (book.chapters || []).map((chapter) => ({ ...chapter, bookId: book.id, bookTitle: book.title }))).sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""))).slice(0, 4);
  const writable = books.filter((item) => ["owner", "editor"].includes(item.role));
  const target = writable.find((item) => item.id === state.currentBookId) || writable[0];
  const resume = continueWritingButton(recent);
  const newBook = `<button class="btn ${resume || target ? "btn-outline" : "btn-primary btn-lg"}" type="button" data-action="new-book">${books.length ? "\uFF0B \u65B0\u5EFA\u4E66\u7C4D" : "\uFF0B \u5F00\u59CB\u5199\u7B2C\u4E00\u672C\u4E66"}</button>`;
  const newChapter = target ? `<button class="btn ${resume ? "btn-outline" : "btn-primary btn-lg"}" type="button" data-action="new-chapter" data-book-id="${esc(target.id)}">\uFF0B ${target.chapters?.length ? "\u65B0\u5EFA\u7AE0\u8282" : "\u5199\u4E0B\u7B2C\u4E00\u7AE0"}</button>` : "";
  const defaults = defaultPreferences();
  const note = P.welcomeNote && P.welcomeNote !== defaults.welcomeNote ? `<p class="hero-sub">${esc(P.welcomeNote)}</p>` : "";
  els.welcomeView.innerHTML = `<section class="welcome-hero welcome-hero-compact">
      <div class="hero-copy"><h1>${esc(P.welcomeTitle || defaults.welcomeTitle)}</h1>${P.welcomeSubtitle ? `<p class="hero-sub">${esc(P.welcomeSubtitle)}</p>` : ""}${note}<div class="hero-actions">${resume}${newChapter}${newBook}</div></div>
    </section>
    ${bookshelfMarkup()}
    <div class="shelf-actions"><button class="btn btn-outline btn-sm" type="button" data-action="dashboard-config">\u81EA\u5B9A\u4E49\u9996\u9875</button></div>
    <section class="welcome-grid" aria-label="\u9A7E\u9A76\u8231\u6982\u89C8">${dashboardCards().filter((card) => card.visible).map((card) => `<article class="panel"><h2>${esc(card.title)}</h2><div ${card.key === "comments" ? "data-dashboard-comments" : card.key === "today" ? "data-dashboard-today" : `data-dashboard-card="${esc(card.key)}"`}>${card.mount ? "" : "\u6B63\u5728\u8BFB\u53D6\u2026"}</div></article>`).join("")}</section>
    <section class="welcome-stats" aria-label="\u4E66\u623F\u7EDF\u8BA1">
      <div class="stat-card"><span class="stat-label">\u4E66\u7C4D</span><strong>${books.length}</strong><small>\u6BCF\u4E00\u672C\u90FD\u662F\u4E00\u4E2A\u65B0\u7684\u4E16\u754C</small></div>
      <div class="stat-card"><span class="stat-label">\u7AE0\u8282</span><strong>${totalChapters}</strong><small>\u4E00\u7AE0\u4E00\u7AE0\uFF0C\u6162\u6162\u5199</small></div>
      <div class="stat-card"><span class="stat-label">\u7D2F\u8BA1\u5B57\u6570</span><strong>${totalWords.toLocaleString()}</strong><small>\u6240\u6709\u5199\u4E0B\u7684\u5B57\u90FD\u7B97\u6570</small></div>
      <div class="stat-card"><span class="stat-label">\u4ECA\u5929</span><strong>${(/* @__PURE__ */ new Date()).toLocaleDateString("zh-CN", { month: "long", day: "numeric" })}</strong><small>\u4ECE\u4ECA\u5929\u60F3\u5199\u7684\u90A3\u4E00\u53E5\u5F00\u59CB</small></div>
    </section>
    <section class="welcome-grid">
      <div class="panel welcome-recent"><div class="panel-head"><h2>\u6700\u8FD1\u5728\u5199</h2>${books.length ? '<button class="link-btn" data-action="open-search">\u67E5\u770B\u5168\u90E8\u7AE0\u8282</button>' : ""}</div>${recent.length ? recent.map((chapter) => `<button type="button" class="recent-item" data-action="open-chapter" data-book-id="${esc(chapter.bookId)}" data-chapter-id="${esc(chapter.id)}"><span class="recent-book">${esc(chapter.bookTitle || "\u672A\u547D\u540D\u4E66\u7C4D")}</span><strong>${esc(chapter.title || "\u672A\u547D\u540D\u7AE0\u8282")}</strong><small>${Number(chapter.wordCount || 0).toLocaleString()} \u5B57 \xB7 ${docTypeLabel(chapter.docType)} \xB7 ${fmtDateTime(chapter.updatedAt)}</small></button>`).join("") : `<div class="empty-note"><strong>\u8FD8\u6CA1\u6709\u5199\u4E0B\u7B2C\u4E00\u884C</strong><p>\u65B0\u5EFA\u4E00\u672C\u4E66\uFF0C\u4E3A\u5B83\u8D77\u4E2A\u540D\u5B57\uFF0C\u7136\u540E\u4ECE\u7B2C\u4E00\u7AE0\u5F00\u59CB\u3002</p></div>`}</div>
      <div class="panel welcome-guide"><div class="panel-head"><h2>\u5199\u4F5C\u4E4B\u5916\uFF0C\u4F60\u4E5F\u53EF\u4EE5</h2></div><ul class="feature-list">
        <li><span class="feat-dot"></span><div><strong>\u628A\u4E16\u754C\u642D\u8D77\u6765</strong><small>\u6BCF\u672C\u4E66\u90FD\u6709\u53EF\u7F16\u8F91\u7684\u5927\u7EB2\u5361\u7247\u548C\u7AE0\u8282\u6807\u7B7E\uFF0C\u601D\u8DEF\u4E0D\u518D\u6563\u843D\u3002</small></div></li>
        <li><span class="feat-dot"></span><div><strong>\u5199\u5F97\u66F4\u987A\u624B</strong><small>\u6309\u300C\u5916\u89C2\u4E0E\u5E03\u5C40\u300D\u8C03\u6574\u4E3B\u9898\u3001\u5B57\u4F53\u3001\u7F16\u8F91\u5BBD\u5EA6\uFF1B\u4E5F\u53EF\u4EE5\u8BA9\u6269\u5C55\u5E2E\u5FD9\u3002</small></div></li>
        <li><span class="feat-dot"></span><div><strong>\u4E0E\u4FE1\u4EFB\u7684\u4EBA\u4E00\u8D77\u5199</strong><small>\u628A\u4E00\u672C\u4E66\u9080\u8BF7\u7ED9\u7F16\u8F91\u6216\u8BFB\u8005\uFF0C\u540C\u4E00\u9875\u4E0A\u5B9E\u65F6\u76F8\u9047\u3002</small></div></li>
      </ul><div class="quick-links"><button class="chip" data-action="open-search">\u8DE8\u7AE0\u641C\u7D22</button><button class="chip" data-action="open-layout">\u5916\u89C2\u4E0E\u5E03\u5C40</button><button class="chip" data-action="open-extensions">\u6269\u5C55\u4E2D\u5FC3</button><button class="chip" data-action="open-shortcuts">\u5FEB\u6377\u952E</button></div></div>
    </section>`;
  loadDashboardCards(els.welcomeView);
  for (const card of dashboardCards().filter((item) => item.visible && item.mount)) {
    const mount = $(`[data-dashboard-card="${CSS.escape(card.key)}"]`, els.welcomeView);
    if (!mount) continue;
    try {
      const cleanup = card.mount(mount);
      if (typeof cleanup === "function") dashboardCleanups.push(cleanup);
    } catch (error) {
      mount.textContent = "\u5361\u7247\u52A0\u8F7D\u5931\u8D25\u3002";
      console.error(error);
    }
  }
}
function writingPlaceKey() {
  return `ling.writing-place:${encodeURIComponent(cloudBookroomInfo?.address || "")}:${state.user?.id || "local"}`;
}
function lastWritingPlace() {
  try {
    return JSON.parse(localStorage.getItem(writingPlaceKey()) || localStorage.getItem("ling.lastPlace") || "null");
  } catch {
    return null;
  }
}
function writingPositionKey(chapterId) {
  return `${writingPlaceKey()}:${chapterId}`;
}
var restoredWritingRuntimes = /* @__PURE__ */ new WeakSet();
function rememberWritingPosition() {
  const runtime = state.editorRuntime;
  const chapterId = state.activeChapterId;
  if (!runtime || !chapterId || els.editorView?.hidden || !restoredWritingRuntimes.has(runtime)) return;
  const caret = runtime.getWritingPosition?.();
  const scrollTop = Math.max(0, els.main?.scrollTop || 0);
  try {
    localStorage.setItem(writingPositionKey(chapterId), JSON.stringify({ caret, scrollTop, type: runtime.type }));
  } catch {
  }
}
function restoreWritingPosition(chapterId, runtime) {
  if (state.activeChapterId !== chapterId || state.editorRuntime !== runtime) return;
  let saved;
  try {
    localStorage.setItem(writingPlaceKey(), JSON.stringify({ bookId: state.chapter.bookId || state.currentBookId, chapterId }));
    saved = JSON.parse(localStorage.getItem(writingPositionKey(chapterId)) || "null");
  } catch {
    return;
  }
  if (restoredWritingRuntimes.has(runtime)) return;
  if (Number.isSafeInteger(saved?.caret) && saved.type === runtime.type && runtime.restoreWritingPosition?.(saved.caret) === false) return;
  restoredWritingRuntimes.add(runtime);
  if (els.main) els.main.scrollTop = Number.isFinite(saved?.scrollTop) ? Math.max(0, saved.scrollTop) : 0;
}
function continueWritingButton(recent) {
  const saved = lastWritingPlace();
  const book = state.books.find((item) => item.id === saved?.bookId);
  const chapter = book?.chapters.find((item) => item.id === saved?.chapterId) || recent[0];
  const bookId = chapter?.bookId || book?.id;
  return chapter && bookId ? `<button class="btn btn-primary btn-lg" type="button" data-action="resume-chapter" data-book-id="${esc(bookId)}" data-chapter-id="${esc(chapter.id)}">\u7EE7\u7EED\u5199\u4F5C \xB7 ${esc(chapter.title || "\u672A\u547D\u540D\u7AE0\u8282")}</button>` : "";
}
function sanitizeRichHtml(input) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(`<body>${String(input || "")}</body>`, "text/html");
  const allowed = /* @__PURE__ */ new Set(["p", "div", "br", "hr", "h1", "h2", "h3", "h4", "h5", "h6", "strong", "b", "em", "i", "u", "s", "del", "code", "pre", "mark", "span", "blockquote", "ul", "ol", "li", "a", "img", "table", "thead", "tbody", "tfoot", "tr", "th", "td", "caption"]);
  const drop = /* @__PURE__ */ new Set(["script", "style", "iframe", "object", "embed", "link", "meta", "base", "form", "input", "button", "textarea", "select", "option", "audio", "video", "source", "canvas", "svg", "math", "template", "noscript", "frame", "frameset"]);
  const safeUrl = (value, kind) => {
    const url = String(value || "").trim();
    if (!url) return "";
    if (kind === "link") return /^(https?:|mailto:|tel:|#|\/)/i.test(url) ? url : "";
    return /^(https?:\/\/|\/(?!\/))/i.test(url) || /^data:image\/(png|jpe?g|gif|webp);base64,[a-z0-9+/=\s]+$/i.test(url) ? url : "";
  };
  const safeStyle = (element) => {
    const styles = [];
    for (const prop of ["text-align", "color", "background-color", "font-family", "font-size", "font-weight", "font-style", "text-decoration", "line-height", "width"]) {
      const value = element.style.getPropertyValue(prop).trim();
      if (value && value.length <= 120 && !/url\s*\(|expression\s*\(|javascript:|@import|[<>{};\\]/i.test(value)) styles.push(`${prop}:${value}`);
    }
    return styles.join(";");
  };
  const walk = (parent) => {
    for (const node of [...parent.childNodes]) {
      if (node.nodeType === Node.TEXT_NODE) continue;
      if (node.nodeType !== Node.ELEMENT_NODE) {
        node.remove();
        continue;
      }
      const tag = node.tagName.toLowerCase();
      if (drop.has(tag)) {
        node.remove();
        continue;
      }
      if (!allowed.has(tag)) {
        walk(node);
        node.replaceWith(...node.childNodes);
        continue;
      }
      walk(node);
      const style = safeStyle(node);
      const keep = {};
      for (const attr of [...node.attributes]) {
        const name = attr.name.toLowerCase();
        if (name === "style") continue;
        if (tag === "a" && name === "href") {
          const href = safeUrl(attr.value, "link");
          if (href) keep.href = href;
        } else if (tag === "img" && name === "src") {
          const src = safeUrl(attr.value, "image");
          if (src) keep.src = src;
        } else if (["alt", "title"].includes(name) && ["img", "a"].includes(tag)) keep[name] = attr.value;
        else if (["colspan", "rowspan"].includes(name) && ["td", "th"].includes(tag) && /^\d{1,2}$/.test(attr.value)) keep[name] = attr.value;
        else if (name === "start" && tag === "ol" && /^\d{1,5}$/.test(attr.value)) keep.start = attr.value;
        else if (name === "class" && ["code", "pre"].includes(tag) && /^language-[a-z0-9_+-]+$/i.test(attr.value)) keep.class = attr.value;
        else if (name === "data-color" && tag === "mark" && /^#[0-9a-f]{3,8}$/i.test(attr.value)) keep["data-color"] = attr.value;
      }
      for (const attr of [...node.attributes]) node.removeAttribute(attr.name);
      for (const [name, value] of Object.entries(keep)) node.setAttribute(name, value);
      if (style) node.setAttribute("style", style);
      if (tag === "a") {
        node.setAttribute("target", "_blank");
        node.setAttribute("rel", "noopener noreferrer nofollow");
      }
      if (tag === "img") node.setAttribute("loading", "lazy");
    }
  };
  walk(doc.body);
  return doc.body.innerHTML;
}
function renderRichReadonlyFallback() {
  const fallback = state.editorFallback;
  const chapter = state.chapter;
  if (!fallback || !chapter || !els.editorShell) return;
  const kind = chapter.docType === "rich" ? "rich" : chapter.docType === "plain" ? "plain" : "markdown";
  const label = docTypeLabel(kind);
  const safe = kind === "rich" && chapter.html ? sanitizeRichHtml(chapter.html) : "";
  els.editorShell.innerHTML = safe ? `<article class="rich-readonly-view" tabindex="0" aria-label="\u5BCC\u6587\u672C\u539F\u7A3F\u53EA\u8BFB\u9884\u89C8">${safe}</article>` : `<article class="rich-readonly-view" tabindex="0" aria-label="${esc(label)}\u539F\u7A3F\u53EA\u8BFB\u9884\u89C8"><div class="rich-fallback-plain"><pre>${esc(chapter.content || "\uFF08\u8FD9\u4E00\u7AE0\u8FD8\u6CA1\u6709\u6B63\u6587\uFF09")}</pre></div></article>`;
  if (!els.editorToolbar) return;
  const reason = String(fallback.reason || "");
  const missing = reason.startsWith("editor-plugin-missing");
  const heading = reason === "rich-editor-disabled" ? "\u53EA\u8BFB\u4FDD\u62A4 \xB7 \u5BCC\u6587\u672C\u7F16\u8F91\u5668\u5DF2\u5728\u754C\u9762\u504F\u597D\u4E2D\u505C\u7528" : missing ? `\u53EA\u8BFB\u4FDD\u62A4 \xB7 ${esc(label)}\u7F16\u8F91\u5668\u63D2\u4EF6\u672A\u542F\u7528` : reason === "editor-runtime-error" ? `\u53EA\u8BFB\u4FDD\u62A4 \xB7 ${esc(label)}\u7F16\u8F91\u5668\u6682\u65F6\u65E0\u6CD5\u542F\u52A8` : `\u53EA\u8BFB\u4FDD\u62A4 \xB7 \u6CA1\u6709\u53EF\u7528\u7684${esc(label)}\u7F16\u8F91\u5668`;
  const detail = reason === "editor-runtime-error" ? `\u7F16\u8F91\u5668\u521D\u59CB\u5316\u5931\u8D25\uFF08${esc(fallback.message || "\u672A\u77E5\u9519\u8BEF")}\uFF09\u3002\u8FD9\u91CC\u4FDD\u7559\u670D\u52A1\u7AEF\u5DF2\u4FDD\u5B58\u7684\u539F\u7A3F\uFF0C\u53EF\u7EE7\u7EED\u67E5\u770B\u4E0E\u5BFC\u51FA\uFF1B\u4FEE\u590D\u540E\u91CD\u65B0\u6253\u5F00\u672C\u7AE0\u5373\u53EF\u6062\u590D\u7F16\u8F91\u3002` : `\u8FD9\u91CC\u663E\u793A\u670D\u52A1\u7AEF\u5DF2\u4FDD\u5B58\u7684\u539F\u7A3F\uFF0C\u53EF\u7EE7\u7EED\u67E5\u770B\u4E0E\u5BFC\u51FA\uFF1B\u4E0D\u4F1A\u7528\u5176\u4ED6\u683C\u5F0F\u8986\u76D6\u539F\u7A3F\u3002`;
  const htmlButton = kind === "rich" ? `<button type="button" class="btn btn-outline btn-sm" data-rich-fallback-export="html" ${chapter.html ? "" : 'disabled title="\u8FD9\u4EFD\u65E7\u7A3F\u6CA1\u6709\u6392\u7248\u7F13\u5B58\uFF0C\u53EF\u6539\u7528\u7EAF\u6587\u672C\u5BFC\u51FA"'}>\u5BFC\u51FA\u6392\u7248 HTML</button>` : "";
  els.editorToolbar.innerHTML = '<div class="rich-fallback-bar"><div class="rich-fallback-copy"><strong>' + heading + "</strong><span>" + detail + '</span></div><div class="rich-fallback-actions">' + htmlButton + '<button type="button" class="btn btn-outline btn-sm" data-rich-fallback-export="text">\u5BFC\u51FA\u7EAF\u6587\u672C</button><button type="button" class="btn btn-primary btn-sm" data-rich-fallback-settings>' + (missing ? "\u524D\u5F80\u63D2\u4EF6\u7BA1\u7406" : "\u91CD\u65B0\u542F\u7528\u7F16\u8F91\u5668") + "</button></div></div>";
}
function exportRichFallback(format) {
  const chapter = state.chapter;
  if (!chapter || !state.editorFallback) return;
  const title = chapter.title || "\u672A\u547D\u540D\u7AE0\u8282";
  const blob = format === "html" ? new Blob([`<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>body{max-width:780px;margin:48px auto;padding:0 24px;font-family:Georgia,"Noto Serif SC","Songti SC",serif;font-size:19px;line-height:1.9;color:#252421;background:#fffaf2}h1,h2,h3{line-height:1.35}blockquote{border-left:3px solid #b55335;margin-left:0;padding-left:18px;color:#5b574f}pre{background:#f2ebdf;padding:14px;border-radius:8px;overflow:auto}code{font-family:ui-monospace,Consolas,monospace}table{border-collapse:collapse;width:100%}td,th{border:1px solid #d9cdbd;padding:8px 10px;text-align:left}img{max-width:100%;height:auto}mark{padding:0 2px}hr{border:0;border-top:1px solid #d9cdbd;margin:28px 0}</style></head><body>${sanitizeRichHtml(chapter.html || "")}</body></html>`], { type: "text/html;charset=utf-8" }) : new Blob([chapter.content || ""], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${String(title).replace(/[\\/:*?"<>|]/g, "_")}.${format === "html" ? "html" : "txt"}`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  notify(format === "html" ? "\u5DF2\u5BFC\u51FA\u5BCC\u6587\u672C\u6392\u7248 HTML\uFF08\u539F\u7A3F\u4FDD\u6301\u4E0D\u53D8\uFF09\u3002" : "\u5DF2\u5BFC\u51FA\u7EAF\u6587\u672C\u526F\u672C\uFF08\u539F\u7A3F\u4FDD\u6301\u4E0D\u53D8\uFF09\u3002", { type: "success" });
}
var chapterNavigation = null;
function destroyEditor({ preserveNavigation = false } = {}) {
  if (!preserveNavigation) chapterNavigation = null;
  const runtime = state.editorRuntime;
  rememberWritingPosition();
  clearTimeout(state.editor?.save?.timer);
  state.extra.startingEditor = null;
  teardownInspector();
  state.editorRuntime = null;
  state.editor = null;
  state.editorFallback = null;
  state.editorReadOnly = false;
  state.peers = [];
  if (els.editorToolbar) els.editorToolbar.innerHTML = "";
  if (els.editorShell) els.editorShell.innerHTML = "";
  if (els.peerBar) els.peerBar.innerHTML = "";
  if (els.outlinePanel) els.outlinePanel.innerHTML = "";
  return disposeEditorRuntime(runtime);
}
function disposeEditorRuntime(runtime) {
  try {
    return Promise.resolve(runtime?.destroy()).catch(console.error);
  } catch (error) {
    console.error(error);
    return Promise.resolve();
  }
}
async function confirmEditorDeparture(current) {
  const editor = state.editor;
  if (!state.editorRuntime || state.access?.canWrite === false) return true;
  const saved = await saveCurrent({ silent: true }).catch(() => false);
  if (!current() || state.editor !== editor) return false;
  if (saved) return true;
  const status = els.syncStatus?.textContent;
  notify(status === "\u672C\u673A\u8349\u7A3F\u5F85\u540C\u6B65" ? "\u8349\u7A3F\u5DF2\u5B58\u5230\u672C\u673A\u3002\u6062\u590D\u8FDE\u63A5\u5E76\u540C\u6B65\u540E\uFF0C\u518D\u79BB\u5F00\u5F53\u524D\u7AE0\u8282\u3002" : "\u4FDD\u5B58\u5C1A\u672A\u786E\u8BA4\uFF0C\u5DF2\u4FDD\u7559\u5F53\u524D\u7AE0\u8282\u3002\u8BF7\u91CD\u8BD5\u4FDD\u5B58\u3002", { type: "error" });
  return false;
}
async function openChapter(bookId, chapterId, options = {}) {
  if (!chapterId) return false;
  const navigation = {};
  chapterNavigation = navigation;
  const current = () => chapterNavigation === navigation && !state.extra.authReloading;
  if (state.activeChapterId === chapterId && state.chapter && state.editorRuntime && !options.force) {
    state.currentBookId = state.chapter.bookId || bookId;
    state.activePluginView = null;
    renderPluginView();
    renderSidebar();
    renderWelcome();
    updateChrome();
    return true;
  }
  let runtime = null;
  let committed = false;
  try {
    const [{ chapter: detail }, { books }] = await Promise.all([
      api.get(`/api/chapters/${encodeURIComponent(chapterId)}`),
      api.get("/api/library")
    ]);
    if (!current()) return false;
    const book = books.find((item) => item.id === bookId && item.chapters.some((chapter) => chapter.id === chapterId)) || books.find((item) => item.chapters.some((chapter) => chapter.id === chapterId));
    if (!book || !detail) throw new Error("\u627E\u4E0D\u5230\u76EE\u6807\u7AE0\u8282\uFF0C\u6216\u4F60\u5DF2\u7ECF\u6CA1\u6709\u8BBF\u95EE\u6743\u9650\u3002");
    const provider = editorProviderFor(detail.docType);
    const fingerprint2 = currentEditorProviderFingerprint(detail.docType);
    const readOnly = detail.access?.canWrite === false;
    const session = {
      readOnly,
      connection: navigator.onLine === false ? "offline" : "connecting",
      revision: 0,
      titleRevision: 0,
      serverRevision: -1,
      localRevision: -1,
      saving: null,
      failed: false
    };
    const mount = els.editor.cloneNode(false);
    const active = () => state.editor?.mount === mount;
    let terminal = null;
    let peers = [];
    let fallback = provider ? null : {
      chapterId,
      docType: detail.docType,
      reason: detail.docType === "rich" && state.prefs.richEditorEnabled === false ? "rich-editor-disabled" : `editor-plugin-missing:${detail.docType}`
    };
    if (provider) {
      state.extra.startingEditor = navigation;
      navigation.pluginId = provider.pluginId;
      try {
        runtime = await provider.create({
          chapter: detail,
          mount,
          user: state.user,
          readOnly,
          cacheScope: editorCacheScope(),
          desktop: state.bootstrap?.desktop === true,
          contributions: {
            getSelectionActions: () => [{
              key: "ling:chapter-comment",
              label: "\u6279\u6CE8",
              allowReadOnly: true,
              run: ({ text }) => openChapterComments(text)
            }, ...state.pluginHost?.getEditorSelectionActions?.() || []],
            getSlashCommands: () => state.pluginHost?.getEditorSlashCommands?.() || [],
            getEditorBlocks: () => state.pluginHost?.getEditorBlocks?.() || [],
            app: () => pluginAppFacade(),
            onError: (message) => {
              if (active()) notify(message, { type: "error" });
            }
          },
          onStatus(status) {
            if (!active() && !current()) return;
            const name = typeof status === "string" ? status : status?.status;
            if (["reset-required", "auth-required", "access-revoked", "access-downgraded"].includes(name)) {
              terminal = status;
              if (!active()) return;
              if (name !== "reset-required") {
                handleSessionInvalid(status.reason || "\u767B\u5F55\u72B6\u6001\u6216\u7AE0\u8282\u6743\u9650\u5DF2\u53D8\u66F4\u3002");
                return;
              }
              if (state.extra.resetReloading === chapterId) return;
              state.extra.resetReloading = chapterId;
              void (async () => {
                try {
                  await destroyEditor();
                  await clearChapterOfflineCache(chapterId);
                  notify(status.reason || "\u7AE0\u8282\u5DF2\u5728\u522B\u5904\u66F4\u65B0\uFF0C\u6B63\u5728\u91CD\u65B0\u8F7D\u5165\u2026", { type: "info" });
                  await openChapter(book.id, chapterId, { force: true });
                } catch (error) {
                  notify(`\u7AE0\u8282\u91CD\u65B0\u8F7D\u5165\u5931\u8D25\uFF1A${getErrorMessage(error)}`, { type: "error" });
                } finally {
                  state.extra.resetReloading = null;
                }
              })();
              return;
            }
            session.connection = name === "disconnected" ? "offline" : "connecting";
            if (!active()) return;
            renderChapterSaveState(session);
            if (session.connection === "offline" && session.revision > session.serverRevision) scheduleChapterSave(session);
          },
          onSync() {
            if (!active() && !current()) return;
            session.connection = "ready";
            if (active()) {
              restoreWritingPosition(chapterId, runtime);
              renderChapterSaveState(session);
              scheduleChapterSave(session);
            }
          },
          onChange() {
            session.revision += 1;
            session.failed = false;
            if (active()) {
              renderChapterSaveState(session);
              scheduleChapterSave(session);
            }
          },
          onPeers(next) {
            peers = next;
            if (active()) {
              state.peers = next;
              renderPeers(next);
            }
          },
          onError(message) {
            if (active()) notify(message, { type: "info", duration: 4200 });
          }
        });
      } catch (error) {
        if (!current()) return false;
        if (state.editorRuntime) throw error;
        fallback = { chapterId, docType: detail.docType, reason: "editor-runtime-error", message: getErrorMessage(error) };
      }
      if (!current()) return false;
      if (terminal) throw new Error(terminal.reason || "\u76EE\u6807\u7AE0\u8282\u7684\u8FDE\u63A5\u6216\u6743\u9650\u53D1\u751F\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u6253\u5F00\u3002");
      if (currentEditorProviderFingerprint(detail.docType) !== fingerprint2) throw new Error("\u7F16\u8F91\u5668\u63D2\u4EF6\u5DF2\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u6253\u5F00\u7AE0\u8282\u3002");
    }
    if (!await confirmEditorDeparture(current) || !current()) return false;
    if (terminal) throw new Error(terminal.reason || "\u76EE\u6807\u7AE0\u8282\u7684\u8FDE\u63A5\u6216\u6743\u9650\u53D1\u751F\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u6253\u5F00\u3002");
    if (provider && currentEditorProviderFingerprint(detail.docType) !== fingerprint2) throw new Error("\u7F16\u8F91\u5668\u63D2\u4EF6\u5DF2\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u6253\u5F00\u7AE0\u8282\u3002");
    void destroyEditor({ preserveNavigation: true });
    closeDrawer();
    state.books = books;
    state.currentBookId = book.id;
    state.activeChapterId = chapterId;
    state.chapter = detail;
    state.access = { role: detail.access?.role || book.role, canWrite: !readOnly };
    state.editorFallback = fallback;
    state.editorReadOnly = readOnly || Boolean(fallback);
    state.activePluginView = null;
    state.lastSavedAt = detail.updatedAt || null;
    state.peers = peers;
    state.checkedChapters = /* @__PURE__ */ new Set();
    trackShelfBook(book.id);
    try {
      localStorage.setItem("ling.lastBook", book.id);
      localStorage.setItem("ling.lastPlace", JSON.stringify({ bookId: book.id, chapterId }));
    } catch {
    }
    if (runtime && !fallback) {
      state.editorRuntime = runtime;
      state.editor = { runtime, readOnly, chapterId, pluginId: provider.pluginId, mount, save: session };
      els.editor = mount;
      els.editorShell.replaceChildren(mount);
    }
    committed = true;
    renderSidebar();
    renderWelcome();
    renderPluginView();
    updateChrome();
    if (fallback) {
      renderRichReadonlyFallback();
      setSaveState("\u53EA\u8BFB\u4FDD\u62A4", "readonly");
    } else {
      renderEditorToolbar();
      renderPeers(peers);
      renderChapterSaveState(session);
      restoreWritingPosition(chapterId, runtime);
      if (session.connection === "ready" || session.revision > 0) scheduleChapterSave(session);
    }
    if (state.outlineOpen) void toggleOutlinePanel(true).catch(console.error);
    emitAppEvent("chapter:opened", { bookId: book.id, chapterId, readOnly: state.editorReadOnly, reason: fallback?.reason, resume: options.resume === true });
    return true;
  } catch (error) {
    if (current()) notify(`\u65E0\u6CD5\u6253\u5F00\u7AE0\u8282\uFF1A${getErrorMessage(error)}`, { type: "error" });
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
  void destroyEditor();
  state.activeChapterId = null;
  state.chapter = null;
  state.access = null;
  state.activePluginView = null;
  renderSidebar();
  renderWelcome();
  renderPluginView();
  updateChrome();
  setSaveState(state.connection === "connected" ? "\u5728\u7EBF" : "\u79BB\u7EBF", state.connection === "connected" ? "saved" : "offline");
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
    const revision2 = session.revision;
    const titleRevision2 = session.titleRevision;
    const chapter = state.chapter;
    task = (async () => {
      const [bodySaved, titleSaved] = await Promise.all([
        Promise.resolve().then(() => runtime.flush(2600)).catch(() => false),
        saveTitle(chapter, session)
      ]);
      session.titleFailed = !titleSaved;
      if (bodySaved) {
        session.serverRevision = revision2;
        if (state.editor?.save === session) state.lastSavedAt = nowIso();
      } else if (session.localRevision < revision2 && typeof runtime.flushLocal === "function") {
        const stored = await Promise.resolve().then(() => runtime.flushLocal()).catch(() => false);
        if (stored) session.localRevision = revision2;
      }
      session.failed = !bodySaved && (session.connection !== "offline" || session.localRevision < revision2);
      return { saved: bodySaved && titleSaved, revision: revision2, titleRevision: titleRevision2 };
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
    notify("\u4FDD\u5B58\u672A\u786E\u8BA4\u3002\u8BF7\u4FDD\u7559\u5F53\u524D\u9875\u9762\u5E76\u91CD\u8BD5\u4FDD\u5B58\u3002", { type: "error" });
  }
  return currentRevisionSaved;
}
function insertIntoEditor(text, options = {}) {
  if (!state.editorRuntime || state.access?.canWrite === false) return false;
  const value = String(text ?? "");
  if (!value) return false;
  try {
    const result = state.editorRuntime.insertText(value, options);
    state.editorRuntime.focus?.();
    return result !== false;
  } catch (error) {
    notify(getErrorMessage(error), { type: "error" });
    return false;
  }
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
    renderSidebar();
    updateChrome();
    return true;
  } catch {
    return false;
  }
}
var toolbarTick = null;
function renderEditorToolbar() {
  const runtime = state.editorRuntime;
  if (!els.editorToolbar) return;
  if (!runtime) {
    if (state.editorFallback) renderRichReadonlyFallback();
    else els.editorToolbar.innerHTML = "";
    return;
  }
  const P = state.prefs;
  const hidden = new Set(P.toolbarHidden || []);
  const spec = runtime.toolbarSpec().filter(Boolean);
  const order = P.toolbarOrder || [];
  const sorted = order.length ? [...spec].sort((a, b) => {
    const ai = order.indexOf(a[0]);
    const bi = order.indexOf(b[0]);
    return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
  }) : spec;
  const buttons = sorted.filter(([name]) => !hidden.has(name)).map(([name, label, title]) => `<button class="tool-btn" type="button" data-tool="${esc(name)}" title="${esc(title || TOOLBAR_META[name]?.[0] || name)}" aria-label="${esc(title || TOOLBAR_META[name]?.[0] || name)}" ${state.editorReadOnly ? "disabled" : ""}>${esc(label)}</button>`);
  const pluginActions = (state.pluginHost?.slots?.editorActions || []).filter((action) => {
    const types = action.docTypes || ["plain", "markdown", "rich"];
    return action.location !== "chapter-menu" && types.includes(runtime.type) && !hidden.has(`plugin:${action.pluginId}:${action.id}`);
  });
  const extra = pluginActions.map((action) => `<button class="tool-btn plugin-tool-btn" type="button" data-editor-plugin="${esc(`${action.pluginId}:${action.id}`)}" title="${esc(action.title || action.label)}" ${state.editorReadOnly && !action.allowReadOnly ? "disabled" : ""}>${esc(action.label)}</button>`).join("");
  els.editorToolbar.innerHTML = buttons.join("") + (extra ? `<span class="toolbar-divider" aria-hidden="true"></span>${extra}` : "") + '<span class="toolbar-spacer" aria-hidden="true"></span>';
  if (!state.editorReadOnly) {
    const order2 = order.length ? sorted.filter(([name]) => !hidden.has(name)).map(([name]) => name) : null;
    updateToolbarActive(order2);
    if (!toolbarTick) toolbarTick = setInterval(() => {
      if (state.editorRuntime) updateToolbarActive();
    }, 450);
  }
}
function updateToolbarActive() {
  if (!state.editorRuntime || !els.editorToolbar) return;
  const active = state.editorRuntime.activeStates?.() || {};
  for (const button of $$(".tool-btn[data-tool]", els.editorToolbar)) button.classList.toggle("is-active", Boolean(active[button.dataset.tool]));
}
function runEditorTool(tool) {
  if (!state.editorRuntime || state.editorReadOnly) return;
  let value;
  if (["link", "image"].includes(tool)) {
    value = window.prompt(tool === "link" ? "\u8F93\u5165\u94FE\u63A5\u5730\u5740\uFF08\u7559\u7A7A\u5219\u79FB\u9664\u9009\u533A\u94FE\u63A5\uFF09" : "\u8F93\u5165\u56FE\u7247\u5730\u5740", "https://");
    if (value === null) return;
    if (tool === "image" && !value.trim()) return;
  } else if (tool === "color") {
    value = window.prompt("\u8F93\u5165\u6587\u5B57\u989C\u8272\uFF08\u5982 #b23a1f\uFF09\uFF1B\u7559\u7A7A\u6062\u590D\u9ED8\u8BA4", "#b23a1f");
    if (value === null) return;
  } else if (tool === "font") {
    value = window.prompt("\u8F93\u5165\u5B57\u4F53\u540D\u79F0\uFF0C\u4F8B\u5982 \u9ED1\u4F53\u3001KaiTi \u6216 Georgia\uFF1B\u7559\u7A7A\u6062\u590D\u9ED8\u8BA4", "Kaiti SC");
    if (value === null) return;
  } else if (tool === "fontSize") {
    value = window.prompt("\u8F93\u5165\u6240\u9009\u6587\u5B57\u7684\u5B57\u53F7\uFF0812\u201348 px \u6574\u6570\uFF09\uFF1B\u7559\u7A7A\u6062\u590D\u9ED8\u8BA4", "20");
    if (value === null) return;
    if (String(value).trim() === "") value = "";
    else {
      const size = Number(value);
      if (!Number.isInteger(size) || size < 12 || size > 48) {
        notify("\u5B57\u53F7\u8BF7\u8F93\u5165 12 \u5230 48 \u7684\u6574\u6570\u3002", { type: "error" });
        return;
      }
      value = `${size}px`;
    }
  }
  try {
    state.editorRuntime.runCommand(tool, value);
    setTimeout(updateToolbarActive, 20);
  } catch (error) {
    notify(getErrorMessage(error), { type: "error" });
  }
}
function renderPeers(peers) {
  if (!els.peerBar) return;
  if (!peers || !peers.length) {
    els.peerBar.hidden = true;
    els.peerBar.innerHTML = "";
    return;
  }
  els.peerBar.hidden = false;
  els.peerBar.innerHTML = `<span class="peer-caption">\u6B64\u523B\u540C\u5728\u8FD9\u4E00\u7AE0</span>${peers.map((peer) => `<span class="peer-chip" title="\u5728\u7EBF\u6210\u5458 ${esc(peer.name)}"><span class="peer-avatar" style="background:${esc(peer.color || "#c15f3c")}">${esc([...String(peer.name || "\u4F5C")][0])}</span>${esc(peer.name)}</span>`).join("")}`;
  if (state.modalOpen && state.modalKind === "members") debounce(() => renderMembersModalBody().catch(() => {
  }), 100)();
}
async function toggleOutlinePanel(force) {
  if (!state.chapter || !activeBook()) {
    state.outlineOpen = false;
    els.outlinePanel.hidden = true;
    return;
  }
  const want = force === void 0 ? !state.outlineOpen : Boolean(force);
  if (want && isMobileViewport() && state.sidebarOpen) {
    state.sidebarOpen = false;
    if (els.mobileScrim) els.mobileScrim.hidden = true;
    els.appView?.classList.remove("sidebar-open");
  }
  if (want && state.activeInspectorKey) {
    state.activeInspectorKey = null;
    syncInspectorMount();
  }
  state.outlineOpen = want;
  if (!want) {
    els.outlinePanel.hidden = true;
    return;
  }
  const { book } = await api.get(`/api/books/${encodeURIComponent(state.currentBookId)}`);
  const existing = state.books.find((item) => item.id === book.id);
  if (existing) Object.assign(existing, book);
  const outline = book.outline || { summary: "", cards: [] };
  state.extra.outlineDraft = { summary: outline.summary || "", cards: (outline.cards || []).map((card) => ({ ...card })) };
  renderOutlinePanel();
}
function renderOutlinePanel() {
  if (!els.outlinePanel) return;
  const book = activeBook();
  if (!state.outlineOpen || !book) {
    els.outlinePanel.hidden = true;
    return;
  }
  const draft = state.extra.outlineDraft || { summary: "", cards: [] };
  const writable = canEdit();
  const chapters = book.chapters || [];
  els.outlinePanel.hidden = false;
  els.outlinePanel.innerHTML = `<div class="outline-card"><div class="outline-head"><div><span class="eyebrow">OUTLINE</span><strong>\u300A${esc(book.title || "\u672A\u547D\u540D\u4E66\u7C4D")}\u300B\u5927\u7EB2</strong></div><div class="outline-head-tools"><button class="outline-board-btn" type="button" data-outline="board" title="\u4EE5\u770B\u677F\u67E5\u770B\u5927\u7EB2\u5361\u7247">\u770B\u677F</button><button class="ghost icon-btn" type="button" data-outline="close" title="\u6536\u8D77\u5927\u7EB2">\u2715</button></div></div>
    <label class="field-label">\u6545\u4E8B\u6897\u6982<textarea id="outline-summary" rows="3" placeholder="\u8FD9\u4E2A\u6545\u4E8B\uFF0C\u5173\u4E8E\u4EC0\u4E48\uFF1F" ${writable ? "" : "disabled"}>${esc(draft.summary)}</textarea></label>
    <div class="outline-cards">${draft.cards.map((card, index) => `<div class="outline-item" data-outline-index="${index}"><div class="outline-item-head"><input type="text" data-outline-field="title" value="${esc(card.title || "")}" placeholder="\u5361\u7247\u6807\u9898\uFF08\u5982\uFF1A\u7B2C\u4E00\u7AE0\u7684\u8F6C\u6298\uFF09" aria-label="\u5927\u7EB2\u5361\u7247\u6807\u9898" ${writable ? "" : "disabled"}><select data-outline-field="status" aria-label="\u5361\u7247\u72B6\u6001" ${writable ? "" : "disabled"}>${[["idea", "\u7075\u611F"], ["planned", "\u5DF2\u89C4\u5212"], ["writing", "\u5199\u4F5C\u4E2D"], ["done", "\u5DF2\u5B8C\u6210"]].map(([value, label]) => `<option value="${value}" ${card.status === value ? "selected" : ""}>${label}</option>`).join("")}</select></div><textarea rows="3" data-outline-field="content" placeholder="\u53D1\u751F\u4E86\u4EC0\u4E48\uFF1F\u4EBA\u7269\u60F3\u8981\u4EC0\u4E48\uFF1F" ${writable ? "" : "disabled"}>${esc(card.content || "")}</textarea><div class="outline-item-foot"><select data-outline-field="chapterId" aria-label="\u5173\u8054\u7AE0\u8282" ${writable ? "" : "disabled"}><option value="">\u4E0D\u5173\u8054\u7AE0\u8282</option>${chapters.map((chapter) => `<option value="${esc(chapter.id)}" ${card.chapterId === chapter.id ? "selected" : ""}>${esc(chapter.title || "\u672A\u547D\u540D\u7AE0\u8282")}</option>`).join("")}</select><div class="outline-item-actions">${card.chapterId && chapters.some((chapter) => chapter.id === card.chapterId) ? `<button class="link-btn" type="button" data-outline="goto" data-chapter-id="${esc(card.chapterId)}">\u6253\u5F00\u7AE0\u8282</button>` : ""}${writable ? '<button class="link-btn danger" type="button" data-outline="remove">\u5220\u9664</button>' : ""}</div></div></div>`).join("") || '<div class="outline-empty">\u8FD8\u6CA1\u6709\u5927\u7EB2\u5361\u7247\u3002\u628A\u60F3\u5199\u7684\u60C5\u8282\u5199\u4E0B\u6765\uFF0C\u6545\u4E8B\u4F1A\u6162\u6162\u6210\u5F62\u3002</div>'}</div>
    ${writable ? '<div class="outline-actions"><button class="btn btn-outline btn-sm" type="button" data-outline="add">\uFF0B \u6DFB\u52A0\u5361\u7247</button><button class="btn btn-primary btn-sm" type="button" data-outline="save">\u4FDD\u5B58\u5927\u7EB2</button></div>' : '<p class="hint-text">\u53EA\u8BFB\u6210\u5458\u53EF\u67E5\u770B\u5927\u7EB2\u3002</p>'}</div>`;
}
function outlineInput(event) {
  const draft = state.extra.outlineDraft;
  if (!draft) return;
  if (event.target.id === "outline-summary") {
    draft.summary = event.target.value;
    return;
  }
  const item = event.target.closest("[data-outline-index]");
  if (!item) return;
  const card = draft.cards[Number(item.dataset.outlineIndex)];
  if (!card) return;
  const field = event.target.dataset.outlineField;
  if (field) card[field] = event.target.value;
}
async function saveOutlineDraft() {
  if (!canEdit() || !activeBook()) return;
  const draft = state.extra.outlineDraft;
  const bookId = state.currentBookId;
  try {
    const result = await api.put(`/api/books/${encodeURIComponent(bookId)}/outline`, { summary: draft.summary || "", cards: draft.cards });
    const book = result.book;
    const existing = state.books.find((item) => item.id === book.id);
    if (existing) Object.assign(existing, book);
    state.extra.outlineDraft = { summary: book.outline.summary || "", cards: (book.outline.cards || []).map((card) => ({ ...card })) };
    renderOutlinePanel();
    renderSidebar();
    updateChrome();
    if (state.modalOpen && state.modalKind === "board") renderStoryBoardBody();
    notify("\u5927\u7EB2\u5DF2\u4FDD\u5B58\u3002");
  } catch (error) {
    notify(getErrorMessage(error), { type: "error" });
  }
}
var OUTLINE_COLUMNS = [
  { id: "idea", label: "\u7075\u611F", hint: "\u5148\u8BB0\u4E0B\u6765" },
  { id: "planned", label: "\u5DF2\u89C4\u5212", hint: "\u51C6\u5907\u8FD9\u6837\u5199" },
  { id: "writing", label: "\u5199\u4F5C\u4E2D", hint: "\u6B63\u5728\u843D\u7B14" },
  { id: "done", label: "\u5DF2\u5B8C\u6210", hint: "\u8FD9\u4E00\u6BB5\u5DF2\u5199\u5B8C" }
];
var boardDragIndex = null;
function openStoryBoard() {
  if (!state.chapter || !activeBook()) return;
  if (!state.extra.outlineDraft) {
    notify("\u5927\u7EB2\u6B63\u5728\u52A0\u8F7D\uFF0C\u8BF7\u7A0D\u5019\u518D\u6253\u5F00\u770B\u677F\u3002", { type: "info" });
    return;
  }
  state.modalKind = "board";
  openModal({ title: `\u6545\u4E8B\u770B\u677F \xB7 ${activeBook().title || "\u672A\u547D\u540D\u4E66\u7C4D"}`, body: '<div id="story-board-body"></div>', wide: true, modalClass: "board-modal", hideActions: true, submitLabel: "" });
  renderStoryBoardBody();
}
function renderStoryBoardBody() {
  const host = els.modalBody?.querySelector("#story-board-body");
  if (!host) return;
  const book = activeBook();
  const draft = state.extra.outlineDraft;
  if (!book || !draft) return;
  const writable = canEdit();
  const cards = draft.cards || [];
  const chapters = book.chapters || [];
  const chapterTitle = (id2) => chapters.find((chapter) => chapter.id === id2)?.title || "";
  host.innerHTML = `<div class="story-board-intro"><p>${writable ? "\u62D6\u52A8\u5361\u7247\u5230\u53E6\u4E00\u5217\uFF0C\u6216\u7528\u5361\u7247\u5E95\u90E8\u7684\u300C\u79FB\u5230\u300D\u83DC\u5355\uFF1B\u6BCF\u6B21\u79FB\u52A8\u90FD\u4F1A\u81EA\u52A8\u4FDD\u5B58\u3002" : "\u53EA\u8BFB\u67E5\u770B\uFF1A\u8FD9\u91CC\u663E\u793A\u300A" + esc(book.title || "\u672A\u547D\u540D\u4E66\u7C4D") + "\u300B\u5F53\u524D\u4FDD\u5B58\u7684\u770B\u677F\u5206\u7EC4\u3002"}</p>${writable ? '<button class="btn btn-outline btn-sm" type="button" data-board-action="add">\uFF0B \u65B0\u5361\u7247</button>' : ""}</div>
    <div class="story-board" role="list" aria-label="\u300A${esc(book.title || "\u672A\u547D\u540D\u4E66\u7C4D")}\u300B\u6545\u4E8B\u770B\u677F">${OUTLINE_COLUMNS.map((column) => {
    const entries = cards.map((card, index) => ({ card, index })).filter(({ card }) => (OUTLINE_COLUMNS.some((item) => item.id === card.status) ? card.status : "idea") === column.id);
    return `<section class="board-column board-col-${column.id}" data-board-status="${column.id}" aria-label="${column.label}\u5217"><header class="board-column-head"><span class="board-column-title">${column.label}</span><span class="board-count">${entries.length}</span></header><p class="board-column-hint">${column.hint}</p><div class="board-cards">${entries.map(({ card, index }) => {
      const linkedTitle = card.chapterId ? chapterTitle(card.chapterId) : "";
      return `<article class="board-card" role="listitem" data-board-index="${index}" ${writable ? 'draggable="true"' : ""}><div class="board-card-top"><strong>${esc(card.title || "\u672A\u547D\u540D\u5361\u7247")}</strong><button class="link-btn board-card-edit" type="button" data-board-action="edit" data-board-index="${index}" title="\u56DE\u5230\u5927\u7EB2\u7F16\u8F91\u8FD9\u5F20\u5361\u7247">${writable ? "\u7F16\u8F91" : "\u67E5\u770B"}</button></div><p class="board-card-content">${esc(card.content || "\u8FD8\u6CA1\u6709\u586B\u5199\u5185\u5BB9\u3002")}</p>${linkedTitle ? `<div class="board-card-chapter"><span>\u5173\u8054\u7AE0\u8282</span><button class="link-btn" type="button" data-board-action="goto" data-chapter-id="${esc(card.chapterId)}">${esc(linkedTitle)}</button></div>` : ""}${writable ? `<label class="board-card-move"><span>\u79FB\u5230</span><select data-board-move="${index}" aria-label="\u79FB\u52A8\u300C${esc(card.title || "\u672A\u547D\u540D\u5361\u7247")}\u300D\u5230\u53E6\u4E00\u5217">${OUTLINE_COLUMNS.map((item) => `<option value="${item.id}" ${item.id === column.id ? "selected" : ""}>${item.label}</option>`).join("")}</select></label>` : ""}</article>`;
    }).join("") || `<div class="board-column-empty">${column.id === "idea" && writable ? "\u60F3\u5230\u4EC0\u4E48\uFF0C\u5148\u653E\u5230\u8FD9\u91CC\u3002" : "\u6682\u65F6\u6CA1\u6709\u5361\u7247"}</div>`}</div></section>`;
  }).join("")}</div><p class="story-board-foot">\u5171 ${cards.length} \u5F20\u5361\u7247\u3002\u5361\u7247\u6B63\u6587\u3001\u5173\u8054\u7AE0\u8282\u548C\u5220\u9664\u64CD\u4F5C\u8BF7\u56DE\u5230\u5927\u7EB2\u9762\u677F\uFF1B\u770B\u677F\u53EA\u8C03\u6574\u5B83\u4EEC\u6240\u5728\u7684\u5217\u3002</p>`;
  host.onclick = async (event) => {
    const button = event.target.closest("[data-board-action]");
    if (!button) return;
    const action = button.dataset.boardAction;
    const draftNow = state.extra.outlineDraft;
    if (!draftNow) return;
    if (action === "edit") {
      const index = Number(button.dataset.boardIndex);
      closeModal();
      renderOutlinePanel();
      if (isMobileViewport() && !state.outlineOpen) {
        await toggleOutlinePanel(true);
      }
      const input = els.outlinePanel?.querySelector(`.outline-item[data-outline-index="${index}"] input[data-outline-field="title"]`);
      if (input) {
        input.scrollIntoView({ block: "center", behavior: "smooth" });
        input.focus();
        input.select();
      }
      return;
    }
    if (action === "goto") {
      const chapterId = button.dataset.chapterId;
      if (!chapterId) return;
      await saveOutlineDraft();
      closeModal();
      await openChapter(state.currentBookId, chapterId);
      return;
    }
    if (action === "add") {
      if (!canEdit()) return;
      draftNow.cards.push({ title: "", content: "", status: "idea", chapterId: "" });
      closeModal();
      renderOutlinePanel();
      notify("\u5DF2\u6DFB\u52A0\u4E00\u5F20\u7075\u611F\u5361\u7247\uFF0C\u586B\u597D\u6807\u9898\u540E\u8BB0\u5F97\u70B9\u51FB\u300C\u4FDD\u5B58\u5927\u7EB2\u300D\u3002", { type: "info" });
      const input = els.outlinePanel?.querySelector(`.outline-item[data-outline-index="${draftNow.cards.length - 1}"] input[data-outline-field="title"]`);
      if (input) input.focus();
    }
  };
  host.onchange = async (event) => {
    const select = event.target.closest("[data-board-move]");
    if (!select || !canEdit()) return;
    const card = state.extra.outlineDraft?.cards?.[Number(select.dataset.boardMove)];
    if (!card || card.status === select.value) return;
    card.status = select.value;
    renderStoryBoardBody();
    await saveOutlineDraft();
  };
  host.ondragstart = (event) => {
    const card = event.target.closest(".board-card");
    if (!card || !canEdit()) return;
    boardDragIndex = Number(card.dataset.boardIndex);
    card.classList.add("is-dragging");
    event.dataTransfer.effectAllowed = "move";
    try {
      event.dataTransfer.setData("text/plain", String(boardDragIndex));
    } catch {
    }
  };
  host.ondragend = () => {
    boardDragIndex = null;
    host.querySelectorAll(".board-card.is-dragging").forEach((node) => node.classList.remove("is-dragging"));
    host.querySelectorAll(".board-column.is-drop-target").forEach((node) => node.classList.remove("is-drop-target"));
  };
  host.ondragover = (event) => {
    const column = event.target.closest("[data-board-status]");
    if (!column || boardDragIndex === null || !canEdit()) return;
    event.preventDefault();
    try {
      event.dataTransfer.dropEffect = "move";
    } catch {
    }
    host.querySelectorAll(".board-column.is-drop-target").forEach((node) => {
      if (node !== column) node.classList.remove("is-drop-target");
    });
    column.classList.add("is-drop-target");
  };
  host.ondrop = async (event) => {
    const column = event.target.closest("[data-board-status]");
    if (!column || boardDragIndex === null || !canEdit()) return;
    event.preventDefault();
    const index = boardDragIndex;
    boardDragIndex = null;
    const card = state.extra.outlineDraft?.cards?.[index];
    const status = column.dataset.boardStatus;
    if (!card || card.status === status) {
      renderStoryBoardBody();
      return;
    }
    card.status = status;
    renderStoryBoardBody();
    await saveOutlineDraft();
  };
}
function cleanupPanelMounts() {
  state.extra.drawerPanel = null;
  for (const cleanup of (state.panelCleanups || []).splice(0).reverse()) {
    try {
      cleanup();
    } catch (error) {
      console.error(error);
    }
  }
}
function setDrawerTab(tab) {
  state.drawerTab = tab === "plugins" ? "plugins" : "tools";
  state.drawerPanelKey = null;
  els.drawerBody.scrollTop = 0;
  renderDrawer();
  focusDrawerTab();
}
function focusDrawerTab() {
  $(".drawer-tab.is-active", els.drawer)?.focus({ preventScroll: true });
}
function openDrawer(tab = "tools", panelKey = null) {
  if (!state.user) return;
  if (panelKey && openPreferredInspector(state.pluginHost?.getPanels?.().find((panel) => panel.key === panelKey))) return;
  if (!state.drawerOpen) {
    state.extra.drawerOpener = document.activeElement;
    state.extra.drawerDirectoryScroll = 0;
  }
  state.drawerOpen = true;
  state.drawerTab = !panelKey && tab === "plugins" ? "plugins" : "tools";
  state.drawerPanelKey = panelKey;
  els.drawer.inert = false;
  els.appView.inert = true;
  id("extensions-btn")?.setAttribute("aria-expanded", "true");
  els.drawerMask.hidden = false;
  els.drawer.classList.add("is-open");
  els.drawer.setAttribute("aria-hidden", "false");
  renderDrawer();
  const initial = $("[data-tool-detail-title]", els.drawerBody) || !isMobileViewport() && $('[data-catalog-filter="query"]', els.drawerBody);
  if (initial) initial.focus({ preventScroll: true });
  else focusDrawerTab();
  emitAppEvent("state:changed", getStateForPlugins());
}
function closeDrawer({ restoreFocus = false } = {}) {
  if (!state.drawerOpen && els.drawer && !els.drawer.classList.contains("is-open")) return;
  const opener = state.extra.drawerOpener;
  state.extra.drawerOpener = null;
  state.drawerOpen = false;
  cleanupPanelMounts();
  state.drawerPanelKey = null;
  els.appView.inert = state.modalOpen;
  if (els.drawer) els.drawer.inert = true;
  els.drawer?.classList.remove("is-open");
  els.drawer?.setAttribute("aria-hidden", "true");
  id("extensions-btn")?.setAttribute("aria-expanded", "false");
  if (els.drawerMask) {
    clearTimeout(state.drawerMaskTimer);
    state.drawerMaskTimer = setTimeout(() => {
      if (!state.drawerOpen) els.drawerMask.hidden = true;
    }, 230);
  }
  if (restoreFocus) {
    const target = opener !== document.body && opener?.isConnected && opener.getClientRects?.().length ? opener : id("extensions-btn");
    target?.focus?.({ preventScroll: true });
  }
  emitAppEvent("state:changed", getStateForPlugins());
}
var PLUGIN_ICON_SVG = {
  target: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/></svg>',
  download: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/></svg>'
};
function pluginIcon(icon, fallback = "\u2726") {
  const name = String(icon || "").trim();
  if (PLUGIN_ICON_SVG[name]) return PLUGIN_ICON_SVG[name];
  if (!name || /^[a-z][a-z0-9-]*$/i.test(name)) return `<span aria-hidden="true">${esc(fallback)}</span>`;
  return esc(name);
}
var extensionFilters = { tools: {}, plugins: {} };
var extensionStatuses = [["", "\u5168\u90E8\u72B6\u6001"], ["active", "\u8FD0\u884C\u4E2D"], ["disabled", "\u5DF2\u505C\u7528"], ["error", "\u6709\u5F02\u5E38"]];
function catalogControls(items, filters, management = false) {
  const tags = extensionTags(items);
  const tag = tags.includes(filters.tag) ? filters.tag : "";
  filters.tag = tag;
  const preferred = ["\u5199\u4F5C\u6548\u7387", "\u7075\u611F\u7D20\u6750", "\u4E13\u6CE8", "\u534F\u4F5C", "\u5BFC\u51FA"];
  const ordered = [...preferred.filter((value) => tags.includes(value)), ...tags.filter((value) => !preferred.includes(value))];
  const chip = (value) => `<button type="button" class="extension-chip" data-catalog-tag="${esc(value)}" aria-pressed="${value === tag}">${esc(value || "\u5168\u90E8")}</button>`;
  return `<div class="extension-filters">
    <label>${management ? "\u641C\u7D22\u63D2\u4EF6" : "\u641C\u7D22\u5DE5\u5177"}<input type="search" data-catalog-filter="query" placeholder="\u540D\u79F0\u3001\u6807\u7B7E\u6216\u5173\u952E\u8BCD" value="${esc(filters.query || "")}"></label>
    ${management ? `<label>\u72B6\u6001<select data-catalog-filter="status">${extensionStatuses.map(([value, label]) => `<option value="${value}" ${value === (filters.status || "") ? "selected" : ""}>${label}</option>`).join("")}</select></label>` : ""}
    <label>\u6392\u5E8F<select data-catalog-filter="sort">${extensionSorts.filter(([value]) => management || value !== "enabled").map(([value, label]) => `<option value="${value}" ${value === (filters.sort || "default") ? "selected" : ""}>${label}</option>`).join("")}</select></label>
    <button type="button" class="btn btn-outline btn-sm" data-catalog-reset>\u6E05\u9664\u7B5B\u9009</button>
    <div class="extension-tag-picker" role="group" aria-label="\u529F\u80FD\u6807\u7B7E">${["", ...ordered.slice(0, 5)].map(chip).join("")}</div>
    ${ordered.length > 5 ? `<details class="extension-more-tags" ${ordered.indexOf(tag) >= 5 ? "open" : ""}><summary>\u66F4\u591A\u6807\u7B7E</summary><div class="extension-tag-picker">${ordered.slice(5).map(chip).join("")}</div></details>` : ""}
    <small data-catalog-count role="status"></small>
  </div>`;
}
function catalogBadges(item) {
  return `<div class="extension-tags">${catalogTags(item).map((tag) => `<span>${esc(tag)}</span>`).join("")}</div>`;
}
function bindCatalog(items, filters) {
  const root = els.drawerBody;
  const list = $("[data-catalog-list]", root);
  if (!list) return;
  const cards = new Map([...list.children].map((node) => [node.dataset.catalogKey, node]));
  const controls = $$("[data-catalog-filter]", root);
  const chips = $$("[data-catalog-tag]", root);
  const refresh = () => {
    const results = filterExtensions(items, filters);
    const shown = new Set(results.map((item) => item.key || item.id));
    for (const [key, card] of cards) card.hidden = !shown.has(key);
    results.forEach((item, index) => {
      const card = cards.get(item.key || item.id);
      const next = list.children[index];
      if (card !== next) list.insertBefore(card, next || null);
    });
    $("[data-catalog-count]", root).textContent = `\u663E\u793A ${results.length} / ${items.length} \u9879`;
    $("[data-catalog-empty]", root).hidden = results.length > 0;
    for (const chip of chips) chip.setAttribute("aria-pressed", String(chip.dataset.catalogTag === filters.tag));
  };
  for (const control of controls) control.addEventListener(control.tagName === "SELECT" ? "change" : "input", () => {
    filters[control.dataset.catalogFilter] = control.value;
    refresh();
  });
  for (const chip of chips) chip.onclick = () => {
    filters.tag = chip.dataset.catalogTag;
    refresh();
  };
  $("[data-catalog-reset]", root).onclick = () => {
    Object.assign(filters, { query: "", tag: "", sort: "default", status: "" });
    for (const control of controls) control.value = filters[control.dataset.catalogFilter];
    refresh();
  };
  refresh();
}
function renderDrawer() {
  if (!state.drawerOpen || !els.drawerBody) return;
  for (const tab of $$(".drawer-tab", els.drawer)) {
    const active = tab.dataset.tab === state.drawerTab;
    tab.classList.toggle("is-active", active);
    tab.setAttribute("aria-selected", String(active));
    tab.tabIndex = active ? 0 : -1;
    if (active) els.drawerBody.setAttribute("aria-labelledby", tab.id);
  }
  if (state.drawerTab === "plugins") {
    cleanupPanelMounts();
    renderPluginManager();
    return;
  }
  const panel = (state.pluginHost?.getPanels?.() || []).find((item) => item.key === state.drawerPanelKey);
  if (panel && state.extra.drawerPanel === panel) return;
  const returnFocus = els.drawerBody.contains(document.activeElement);
  cleanupPanelMounts();
  if (panel) {
    renderDrawerTool(panel);
    if (returnFocus) $("[data-tool-detail-title]", els.drawerBody)?.focus({ preventScroll: true });
  } else {
    state.drawerPanelKey = null;
    renderDrawerDirectory();
    if (returnFocus && !els.drawerBody.contains(document.activeElement)) {
      ($('[data-catalog-filter="query"]', els.drawerBody) || $(".drawer-tab.is-active", els.drawer))?.focus({ preventScroll: true });
    }
  }
}
function drawerTools() {
  const host = state.pluginHost;
  const items = [];
  const add = (item, kind, name, description, icon, keywords = []) => {
    const plugin = state.plugins.find((entry) => entry.id === item.pluginId);
    items.push({ ...plugin, id: item.pluginId, pluginName: plugin?.name, key: `${kind}:${item.key}`, item, kind, name, description, icon, keywords });
  };
  for (const panel of host?.getPanels?.() || []) add(panel, "panel", panel.title, panel.description, panel.icon);
  for (const view of host?.getViews?.() || []) add(view, "view", view.title, view.description, view.icon);
  for (const command of host?.getCommands?.() || []) {
    if (command.showInTools !== true) continue;
    try {
      if (command.availableInTools?.(getStateForPlugins()) === false) continue;
      add(command, "command", command.toolTitle || command.title, command.hint, command.icon, command.keywords);
    } catch (error) {
      console.error("[plugin tool availability]", error);
    }
  }
  return items;
}
function renderPinnedTools() {
  if (!els.pluginHeaderActions) return;
  els.pluginHeaderActions.querySelectorAll("[data-pinned-tool]").forEach((button) => button.remove());
  const tools = drawerTools();
  for (const key of state.prefs.pinnedTools) {
    const tool = tools.find((item) => item.key === key);
    if (!tool) continue;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "top-btn plugin-header-btn";
    button.dataset.pinnedTool = key;
    button.title = tool.name;
    button.textContent = tool.name;
    els.pluginHeaderActions.append(button);
  }
}
function togglePinnedTool(key, button) {
  const tools = drawerTools();
  const tool = tools.find((item) => item.key === key);
  if (!tool) return;
  const existing = state.prefs.pinnedTools;
  const nextPinned = !existing.includes(key);
  const pinned = nextPinned ? existing.filter((item) => tools.some((entry) => entry.key === item)) : existing;
  if (nextPinned && pinned.length >= 2) {
    notify("\u6700\u591A\u56FA\u5B9A\u4E24\u4E2A\u5DE5\u5177\u3002\u8BF7\u5148\u53D6\u6D88\u56FA\u5B9A\u4E00\u4E2A\u5DE5\u5177\u3002", { type: "info" });
    return;
  }
  commitPreferences({ pinnedTools: nextPinned ? [...pinned, key] : pinned.filter((item) => item !== key) });
  renderPinnedTools();
  button.setAttribute("aria-pressed", String(nextPinned));
  button.textContent = nextPinned ? "\u5DF2\u56FA\u5B9A" : "\u56FA\u5B9A";
}
function openPreferredInspector(panel) {
  const key = panel?.inspectorId && `${panel.pluginId}:${panel.inspectorId}`;
  if (!key || !state.activeChapterId || state.activePluginView || state.focusMode || !getPluginInspectorPanels().some((item) => item.key === key)) return false;
  closeDrawer({ restoreFocus: true });
  if (state.activeInspectorKey !== key) void toggleInspectorPanel(key);
  return true;
}
async function openDrawerTool(key, event) {
  const tool = drawerTools().find((item) => item.key === key);
  if (!tool) {
    renderDrawer();
    return;
  }
  if (tool.kind === "panel") {
    if (openPreferredInspector(tool.item)) return;
    if (!state.drawerOpen) {
      openDrawer("tools", tool.item.key);
      return;
    }
    state.extra.drawerDirectoryScroll = els.drawerBody.scrollTop;
    state.drawerPanelKey = tool.item.key;
    renderDrawer();
    $("[data-tool-detail-title]", els.drawerBody)?.focus({ preventScroll: true });
    return;
  }
  closeDrawer({ restoreFocus: true });
  try {
    if (tool.kind === "view") await openPluginView(tool.item.key);
    else await tool.item.run({ event, app: pluginAppFacade(), plugin: tool.item.pluginId });
  } catch (error) {
    notify(getErrorMessage(error), { type: "error" });
  }
}
function returnToDrawerTools() {
  const key = state.drawerPanelKey;
  state.drawerPanelKey = null;
  renderDrawer();
  els.drawerBody.scrollTop = state.extra.drawerDirectoryScroll || 0;
  const card = $(`[data-tool-key="${CSS.escape("panel:" + key)}"]`, els.drawerBody);
  const search = $('[data-catalog-filter="query"]', els.drawerBody);
  const target = card?.getClientRects().length ? card : search;
  if (target) target.focus();
  else focusDrawerTab();
}
function renderDrawerDirectory() {
  const items = drawerTools();
  els.drawerBody.className = "drawer-body extension-directory";
  if (!items.length) {
    els.drawerBody.innerHTML = '<div class="drawer-empty extension-empty"><strong>\u8FD8\u6CA1\u6709\u53EF\u7528\u7684\u5DE5\u5177</strong><p>\u542F\u7528\u5E26\u754C\u9762\u7684\u63D2\u4EF6\u540E\uFF0C\u5373\u53EF\u4ECE\u8FD9\u91CC\u6253\u5F00\u3002</p><button class="btn btn-outline btn-sm" type="button" data-drawer-action="open-manager">\u67E5\u770B\u63D2\u4EF6\u7BA1\u7406</button></div>';
    return;
  }
  const filters = extensionFilters.tools;
  els.drawerBody.innerHTML = catalogControls(items, filters) + `<div class="extension-list" data-catalog-list>${items.map((item) => `
    <article class="extension-tool-card" data-catalog-key="${esc(item.key)}">
      <button class="extension-tool-card-main" type="button" data-drawer-action="open-tool" data-tool-key="${esc(item.key)}" aria-label="${esc(item.name)}">
        <span class="plugin-icon" aria-hidden="true">${pluginIcon(item.icon)}</span>
        <span class="extension-tool-card-copy"><strong>${esc(item.name)}</strong>${item.description ? `<small>${esc(item.description)}</small>` : ""}</span>
        <span class="extension-tool-card-meta" aria-hidden="true">\u203A</span>
      </button>
      <button class="extension-tool-pin" type="button" data-drawer-action="pin-tool" data-tool-key="${esc(item.key)}" aria-label="\u56FA\u5B9A ${esc(item.name)}" aria-pressed="${state.prefs.pinnedTools.includes(item.key)}">${state.prefs.pinnedTools.includes(item.key) ? "\u5DF2\u56FA\u5B9A" : "\u56FA\u5B9A"}</button>
    </article>`).join("")}</div><div class="drawer-empty extension-empty" data-catalog-empty hidden>\u6CA1\u6709\u5339\u914D\u7684\u5DE5\u5177\u3002\u53EF\u4EE5\u6362\u4E2A\u5173\u952E\u8BCD\uFF0C\u6216\u6E05\u9664\u7B5B\u9009\u3002</div>`;
  bindCatalog(items, filters);
}
function renderDrawerTool(panel) {
  state.extra.drawerPanel = panel;
  els.drawerBody.className = "drawer-body extension-detail";
  els.drawerBody.innerHTML = `<div class="extension-detail-head">
    <button class="btn btn-outline btn-sm extension-back-btn" type="button" data-drawer-action="back-tools">\u2190 \u8FD4\u56DE\u5DE5\u5177</button>
    <h3 data-tool-detail-title tabindex="-1">${esc(panel.title)}</h3>
    ${panel.description ? `<p>${esc(panel.description)}</p>` : ""}
    </div><div class="extension-detail-body" data-panel-body></div>`;
  els.drawerBody.scrollTop = 0;
  const body = $("[data-panel-body]", els.drawerBody);
  try {
    const plugin = state.plugins.find((item) => item.id === panel.pluginId);
    const result = panel.mount(body, { app: pluginAppFacade(), plugin: { ...plugin, id: panel.pluginId } });
    const cleanup = typeof result === "function" ? result : result?.dispose?.bind(result);
    if (cleanup) {
      if (state.extra.drawerPanel === panel) state.panelCleanups = [cleanup];
      else cleanup();
    }
  } catch (error) {
    console.error(error);
    body.innerHTML = `<p class="error-text" role="alert">\u8FD9\u4E2A\u9762\u677F\u52A0\u8F7D\u5931\u8D25\uFF1A${esc(getErrorMessage(error))}</p><button class="btn btn-outline btn-sm" type="button" data-drawer-action="retry-tool">\u91CD\u8BD5</button>`;
  }
}
function renderPluginManager() {
  els.drawerBody.className = "drawer-body extension-manager";
  const plugins = state.plugins || [];
  const archived = state.archivedPlugins || [];
  const canManage = isAdmin();
  const focusBefore = document.activeElement;
  const previousToggle = els.drawerBody.contains(focusBefore) ? focusBefore.dataset?.pluginToggle : void 0;
  const caps = (plugin) => {
    const items = [];
    const c = plugin.capabilities || {};
    if (c.server) items.push("\u670D\u52A1\u7AEF");
    if (c.client) items.push("\u754C\u9762");
    if (c.routes?.length) items.push(`\u63A5\u53E3 ${c.routes.length}`);
    if (c.events?.length) items.push(`\u4E8B\u4EF6 ${c.events.length}`);
    if (plugin.clientError) items.push("\u754C\u9762\u5F02\u5E38");
    if (plugin.error) items.push("\u52A0\u8F7D\u5931\u8D25");
    return items.map((text) => `<span class="plugin-cap">${esc(text)}</span>`).join("");
  };
  const compatLine = (plugin) => {
    const info = plugin.compat || {};
    const ok = plugin.compatibility?.ok !== false;
    return `<p class="plugin-compat${ok ? "" : " is-bad"}"><span>${ok ? "\u517C\u5BB9\u58F0\u660E" : "\u4E0D\u517C\u5BB9"}</span> API v${esc(plugin.apiVersion || 1)} \xB7 \u4E66\u7A3F\u683C\u5F0F v${esc(info.formatVersion ?? "?")} \xB7 \u7FCE \u2265 ${esc(info.minAppVersion || "0.0.0")}</p>`;
  };
  const historyBlock = (plugin) => {
    const history = Array.isArray(plugin.history) ? plugin.history : [];
    if (history.length <= 1) return "";
    return `<details class="plugin-history"><summary><span>\u7248\u672C\u5FEB\u7167</span><small>${history.length} \u4E2A\u7248\u672C \xB7 \u53EF\u56DE\u6EDA\u5230\u65E7\u7248</small></summary><div class="plugin-history-list">${history.map((item) => `<div class="plugin-history-row${item.current ? " is-current" : ""}"><div class="plugin-history-info"><strong>v${esc(item.version || "?")}</strong>${item.current ? '<span class="badge green">\u5F53\u524D</span>' : ""}<small>${esc(fmtDateTime(item.savedAt))} \xB7 ${esc(String(item.hash || "").slice(0, 10))} \xB7 ${Number(item.files || 0)} \u4E2A\u6587\u4EF6</small></div>${item.current ? "" : canManage ? `<button class="btn btn-outline btn-sm" type="button" data-drawer-action="plugin-rollback" data-plugin-id="${esc(plugin.id)}" data-plugin-hash="${esc(item.hash)}">\u56DE\u6EDA\u5230\u6B64\u7248\u672C</button>` : '<span class="badge gray">\u5386\u53F2</span>'}</div>`).join("")}</div></details>`;
  };
  const archiveBlock = archived.length ? `<section class="plugin-archived"><div class="plugin-archived-head"><div><span class="eyebrow">ARCHIVE</span><h3>\u5DF2\u5378\u8F7D\u5F52\u6863</h3></div><span class="badge gray">${archived.length} \u4E2A</span></div><p class="hint-text">\u6E90\u7801\u5DF2\u79FB\u51FA\u63D2\u4EF6\u76EE\u5F55\u5E76\u4FDD\u5B58\u4E3A\u5FEB\u7167\uFF1B\u4E66\u7A3F\u3001\u504F\u597D\u3001\u63D2\u4EF6\u6570\u636E\u4E0E\u8BBE\u7F6E\u90FD\u6CA1\u6709\u88AB\u5220\u9664\u3002</p>${archived.map((item) => `<article class="plugin-manage-card plugin-archive-card" data-archived-plugin="${esc(item.id)}"><div class="plugin-manage-top"><div><h3>${esc(item.name)} <small>v${esc(item.version)}</small></h3><p>\u5378\u8F7D\u4E8E ${esc(fmtDateTime(item.uninstalledAt))} \xB7 \u5F52\u6863\u5FEB\u7167 ${esc(String(item.hash || "").slice(0, 10))}</p></div><span class="badge gray">\u5DF2\u5378\u8F7D</span></div><p class="plugin-archive-note">${item.dataFiles ? `\u4FDD\u7559\u4E86\u5FEB\u7167\u6E90\u7801\u4E0E ${Number(item.dataFiles)} \u4E2A\u63D2\u4EF6\u6570\u636E\u6587\u4EF6\uFF0C\u6062\u590D\u540E\u53EF\u7EE7\u7EED\u4F7F\u7528\u3002` : "\u4FDD\u7559\u4E86\u5FEB\u7167\u6E90\u7801\uFF1B\u4F60\u7684\u4E66\u7A3F\u548C\u63D2\u4EF6\u6570\u636E\u672A\u88AB\u6539\u52A8\u3002"}${Array.isArray(item.history) && item.history.length > 1 ? ` \u5F52\u6863\u5916\u53E6\u6709 ${item.history.length - 1} \u4E2A\u5386\u53F2\u7248\u672C\u3002` : ""}</p>${canManage ? `<div class="plugin-actions"><button class="btn btn-primary btn-sm" type="button" data-drawer-action="plugin-restore" data-plugin-id="${esc(item.id)}">\u6062\u590D\u6B64\u7248\u672C</button><span class="plugin-muted">\u82E5\u63D2\u4EF6\u76EE\u5F55\u5DF2\u5B58\u5728\uFF0C\u4E0D\u4F1A\u8986\u76D6\u73B0\u6709\u6587\u4EF6</span></div>` : '<p class="plugin-muted">\u4EC5\u7BA1\u7406\u5458\u53EF\u4EE5\u6062\u590D\u63D2\u4EF6</p>'}</article>`).join("")}</section>` : "";
  els.drawerBody.innerHTML = `<div class="drawer-manage-head"><span>\u5171 ${plugins.length} \u4E2A\u63D2\u4EF6 \xB7 \u5DF2\u542F\u7528 ${plugins.filter((p) => p.enabled).length} \u4E2A${archived.length ? ` \xB7 \u5DF2\u5378\u8F7D\u5F52\u6863 ${archived.length} \u4E2A` : ""}${state.authMode === "multi" && !canManage ? "\uFF08\u4EC5\u7BA1\u7406\u5458\u53EF\u7BA1\u7406\uFF09" : ""}</span>${canManage ? '<button class="btn btn-outline btn-sm" type="button" data-drawer-action="reload-plugins">\u91CD\u65B0\u52A0\u8F7D\u63D2\u4EF6</button>' : ""}</div>
    ${plugins.map((plugin) => `<article class="plugin-manage-card" data-plugin-card="${esc(plugin.id)}"><div class="plugin-manage-top"><div><h3>${esc(plugin.name)} <small>v${esc(plugin.version)} \xB7 API v${esc(plugin.apiVersion || 1)}</small></h3><p>${esc(plugin.description || "")}</p></div><label class="switch" title="${canManage ? "\u542F\u7528 / \u505C\u7528" : "\u4EC5\u7BA1\u7406\u5458\u53EF\u64CD\u4F5C"}"><input type="checkbox" data-plugin-toggle="${esc(plugin.id)}" ${plugin.enabled ? "checked" : ""} ${canManage ? "" : "disabled"} aria-label="\u542F\u7528\u63D2\u4EF6 ${esc(plugin.name)}"><span></span></label></div>${plugin.error ? `<p class="error-text">${plugin.compatibility?.ok === false ? "\u4E0D\u517C\u5BB9" : "\u52A0\u8F7D\u5931\u8D25"}\uFF1A${esc(plugin.error)}</p>` : ""}${plugin.clientError ? `<p class="error-text">\u754C\u9762\u811A\u672C\u5F02\u5E38\uFF1A${esc(plugin.clientError)}</p>` : ""}<div class="plugin-caps">${caps(plugin)}</div><div class="plugin-meta"><span>${plugin.error ? "\u4E0D\u53EF\u7528" : plugin.active ? "\u8FD0\u884C\u4E2D" : plugin.enabled ? "\u7B49\u5F85\u91CD\u8F7D" : "\u5DF2\u505C\u7528"}</span><span>\u4F5C\u8005\uFF1A${esc(plugin.author || "\u672A\u77E5")}</span></div>${compatLine(plugin)}${historyBlock(plugin)}${(plugin.settingsSchema?.length || state.pluginHost?.getSettingsPage?.(plugin.id)) && plugin.active ? `<button class="btn btn-outline btn-sm" type="button" data-drawer-action="plugin-settings" data-plugin-id="${esc(plugin.id)}">\u63D2\u4EF6\u8BBE\u7F6E</button>` : ""}${canManage ? `<div class="plugin-actions"><button class="btn btn-outline btn-sm danger" type="button" data-drawer-action="plugin-uninstall" data-plugin-id="${esc(plugin.id)}">\u5378\u8F7D\u63D2\u4EF6\u2026</button><span class="plugin-muted">\u5378\u8F7D\u524D\u81EA\u52A8\u4FDD\u5B58\u6E90\u7801\u5FEB\u7167\uFF0C\u53EF\u6062\u590D</span></div>` : ""}</article>`).join("") || '<div class="drawer-empty"><strong>\u6CA1\u6709\u53D1\u73B0\u63D2\u4EF6</strong><p>\u628A\u63D2\u4EF6\u6587\u4EF6\u5939\u653E\u5230\u9879\u76EE\u7684 plugins/ \u76EE\u5F55\uFF0C\u518D\u91CD\u65B0\u52A0\u8F7D\u3002</p></div>'}
    ${archiveBlock}
    <p class="hint-text">\u5199\u4E00\u4E2A\u81EA\u5DF1\u7684\u63D2\u4EF6\uFF1F\u628A\u6587\u4EF6\u5939\u653E\u8FDB <code>plugins/</code>\uFF0C\u7528 <code>plugin.json</code> \u58F0\u660E\u5165\u53E3\u5373\u53EF\u3002\u8BE6\u89C1 <code>docs/PLUGIN_GUIDE.md</code>\u3002</p>`;
  if (plugins.length) {
    const filters = extensionFilters.plugins;
    const controls = document.createElement("div");
    controls.innerHTML = catalogControls(plugins, filters, true);
    const list = document.createElement("div");
    list.className = "extension-list";
    list.setAttribute("data-catalog-list", "");
    const cards = $$("[data-plugin-card]", els.drawerBody);
    cards[0].before(controls.firstElementChild, list);
    for (const [index, card] of cards.entries()) {
      card.dataset.catalogKey = card.dataset.pluginCard;
      $(".plugin-caps", card).insertAdjacentHTML("beforebegin", catalogBadges(plugins[index]));
      list.appendChild(card);
    }
    list.insertAdjacentHTML("afterend", '<div class="drawer-empty" data-catalog-empty hidden>\u6CA1\u6709\u5339\u914D\u7684\u63D2\u4EF6\uFF0C\u8BD5\u8BD5\u6E05\u9664\u7B5B\u9009\u3002</div>');
    bindCatalog(plugins, filters);
  }
  if (previousToggle) {
    const next = $(`[data-plugin-toggle="${CSS.escape(previousToggle)}"]`, els.drawerBody);
    if (next?.getClientRects().length) next.focus({ preventScroll: true });
    else $('[data-catalog-filter="status"]', els.drawerBody)?.focus({ preventScroll: true });
  }
}
function clearCloudPluginContributions(next = []) {
  state.plugins = [];
  state.archivedPlugins = [];
  state.pluginHost?.mountSlots(els.pluginHeaderActions, els.pluginStatus);
  if (modalSession?.pluginId) closeModal();
  closePluginMenu();
  closeContextMenu();
  if (state.activePluginView) {
    state.activePluginView = null;
    renderPluginView();
  }
  if (state.activeInspectorKey) {
    state.activeInspectorKey = null;
    teardownInspector();
  }
  const editorPlugin = state.editor?.pluginId || state.extra.startingEditor?.pluginId;
  if (editorPlugin && state.chapter && !next.some((plugin) => plugin.id === editorPlugin && plugin.active && plugin.clientUrl)) {
    void destroyEditor();
    const { docType } = state.chapter;
    state.editorFallback = { chapterId: state.activeChapterId, docType, reason: `editor-plugin-missing:${docType}` };
    state.editorReadOnly = true;
    renderRichReadonlyFallback();
    setSaveState("\u53EA\u8BFB\u4FDD\u62A4", "readonly");
  }
  renderSidebar();
  renderWelcome();
  updateChrome();
  if (state.editorRuntime) renderEditorToolbar();
  if (state.drawerOpen) renderDrawer();
  if (state.paletteOpen) openPalette(els.paletteInput?.value || "");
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
    const changed = await host.load({ force: force ?? !cloud, onUnload: cloud ? clearCloudPluginContributions : void 0 });
    if (!changed || host !== state.pluginHost || state.extra.authReloading) return;
    state.plugins = host.plugins.map((plugin) => ({ ...plugin, clientError: host.getClientError(plugin.id) }));
    state.archivedPlugins = host.archivedPlugins || [];
    success = true;
  } catch (error) {
    if (host !== state.pluginHost || state.extra.authReloading) return;
    console.warn(error);
    state.plugins = [];
    state.archivedPlugins = [];
    if (!quiet) notify(`\u63D2\u4EF6\u52A0\u8F7D\u5931\u8D25\uFF1A${getErrorMessage(error)}`, { type: "error" });
  }
  try {
    syncPluginContributions({ persistMissing: !cloud || success });
  } catch (error) {
    console.error(error);
  }
  if (state.editorRuntime) renderEditorToolbar();
  if (cloud) renderWelcome();
  if (cloud && state.drawerOpen) renderDrawer();
  if (cloud && state.paletteOpen) openPalette(els.paletteInput?.value || "");
  updateStats();
  applyStatusPreferences();
  const after = docType && currentEditorProviderFingerprint(docType);
  if (cloud && chapterId && state.activeChapterId === chapterId && after && (before !== after || state.editorFallback || !state.editorRuntime && !state.extra.startingEditor)) {
    try {
      await openChapter(state.currentBookId, chapterId, { force: true });
    } catch (error) {
      console.warn(error);
    }
  }
}
async function togglePlugin(pluginId, enabled) {
  const chapterType = state.chapter?.docType || null;
  const hadProvider = Boolean(editorProviderFor(chapterType));
  try {
    await api.put(`/api/plugins/${encodeURIComponent(pluginId)}/enabled`, { enabled });
    await loadPlugins();
    if (state.drawerOpen) renderDrawer();
    else renderSidebar();
    const hasProvider = Boolean(editorProviderFor(chapterType));
    notify(enabled ? "\u63D2\u4EF6\u5DF2\u542F\u7528\u5E76\u91CD\u65B0\u52A0\u8F7D\u3002" : "\u63D2\u4EF6\u5DF2\u505C\u7528\uFF0C\u6570\u636E\u4ECD\u4F1A\u4FDD\u7559\u3002");
    emitAppEvent("state:changed", getStateForPlugins());
    if (!cloudPluginGoverned() && chapterType && state.activeChapterId && hadProvider !== hasProvider) await openChapter(state.currentBookId, state.activeChapterId, { force: true });
  } catch (error) {
    notify(getErrorMessage(error), { type: "error" });
    if (state.drawerOpen) renderDrawer();
  }
}
async function reloadPlugins() {
  const chapterType = state.chapter?.docType || null;
  const hadProvider = Boolean(editorProviderFor(chapterType));
  try {
    await api.post("/api/plugins/reload", {});
    await loadPlugins({ force: true });
    if (state.drawerOpen) renderDrawer();
    notify("\u5DF2\u91CD\u65B0\u52A0\u8F7D\u63D2\u4EF6\u3002");
    if (!cloudPluginGoverned() && chapterType && state.activeChapterId && state.editorFallback && editorProviderFor(chapterType)) await openChapter(state.currentBookId, state.activeChapterId, { force: true });
    else if (!cloudPluginGoverned() && chapterType && state.activeChapterId && !editorProviderFor(chapterType) && hadProvider) await openChapter(state.currentBookId, state.activeChapterId, { force: true });
  } catch (error) {
    notify(getErrorMessage(error), { type: "error" });
  }
}
function currentEditorProviderFingerprint(docType) {
  const provider = editorProviderFor(docType);
  if (!provider) return null;
  const plugin = state.plugins.find((item) => item.id === provider.pluginId);
  return `${provider.key}:${plugin?.packageHash || ""}`;
}
async function refreshAfterPluginLifecycle(message, beforeEditorFingerprint) {
  const wasDrawerOpen = state.drawerOpen;
  const drawerTab = state.drawerTab;
  const chapterType = state.chapter?.docType || null;
  await loadPlugins();
  if (wasDrawerOpen) openDrawer(drawerTab);
  else {
    renderSidebar();
    updateChrome();
  }
  notify(message);
  if (!cloudPluginGoverned() && chapterType && state.activeChapterId && state.currentBookId && beforeEditorFingerprint !== currentEditorProviderFingerprint(chapterType)) {
    await openChapter(state.currentBookId, state.activeChapterId, { force: true });
    if (wasDrawerOpen) openDrawer(drawerTab);
  }
}
async function rollbackPluginVersion(pluginId, hash) {
  const plugin = state.plugins.find((item) => item.id === pluginId);
  const snapshot = plugin?.history?.find((item) => item.hash === hash);
  if (!plugin || !snapshot) {
    notify("\u8FD9\u4E2A\u7248\u672C\u5FEB\u7167\u5DF2\u4E0D\u5B58\u5728\uFF0C\u8BF7\u91CD\u65B0\u52A0\u8F7D\u63D2\u4EF6\u5217\u8868\u3002", { type: "info" });
    return;
  }
  const before = currentEditorProviderFingerprint(state.chapter?.docType || null);
  await api.post(`/api/plugins/${encodeURIComponent(pluginId)}/rollback`, { hash });
  await refreshAfterPluginLifecycle(`\u300C${plugin.name}\u300D\u5DF2\u56DE\u6EDA\u5230 v${snapshot.version}\uFF0C\u672C\u4E66\u7A3F\u4E0E\u63D2\u4EF6\u6570\u636E\u5747\u4FDD\u6301\u4E0D\u53D8\u3002`, before);
}
async function uninstallPlugin(pluginId) {
  const plugin = state.plugins.find((item) => item.id === pluginId);
  if (!plugin) return;
  const before = currentEditorProviderFingerprint(state.chapter?.docType || null);
  await api.delete(`/api/plugins/${encodeURIComponent(pluginId)}`);
  await refreshAfterPluginLifecycle(`\u300C${plugin.name}\u300D\u5DF2\u5378\u8F7D\u5E76\u5F52\u6863\uFF0C\u53EF\u5728\u300C\u5DF2\u5378\u8F7D\u5F52\u6863\u300D\u4E2D\u6062\u590D\u3002`, before);
}
async function restorePlugin(pluginId) {
  const archive = state.archivedPlugins.find((item) => item.id === pluginId);
  if (!archive) {
    notify("\u8FD9\u4E2A\u5F52\u6863\u5DF2\u4E0D\u5B58\u5728\uFF0C\u8BF7\u91CD\u65B0\u52A0\u8F7D\u63D2\u4EF6\u5217\u8868\u3002", { type: "info" });
    return;
  }
  const before = currentEditorProviderFingerprint(state.chapter?.docType || null);
  await api.post(`/api/plugins/${encodeURIComponent(pluginId)}/restore`, {});
  await refreshAfterPluginLifecycle(`\u300C${archive.name}\u300Dv${archive.version} \u5DF2\u6062\u590D\u5E76\u91CD\u65B0\u542F\u7528\u3002`, before);
}
async function openPluginSettings(pluginId) {
  if (!state.plugins.some((item) => item.id === pluginId && item.active)) return;
  if (cloudPluginGoverned()) await loadPlugins();
  const fresh = state.plugins.find((item) => item.id === pluginId && item.active);
  if (!fresh) return;
  try {
    const page = state.pluginHost.getSettingsPage(pluginId);
    const render = page?.render || state.pluginHost.getClientModule(pluginId)?.renderSettings;
    if (typeof render === "function") {
      const body = document.createElement("div");
      body.className = "plugin-settings-body";
      const cleanup = render(body, page ? { plugin: fresh, app: pluginAppFacade(), pluginHost: state.pluginHost } : { plugin: fresh });
      openModal({ title: `${fresh.name} \xB7 \u8BBE\u7F6E`, body, wide: true, pluginId, cleanup });
      return;
    }
  } catch (error) {
    console.warn(error);
  }
  await openSchemaSettings(pluginId);
}
function formToObject(form) {
  const data = {};
  for (const [key, value] of new FormData(form).entries()) data[key] = typeof value === "string" ? value.trim() : value;
  return data;
}
function setModalError(message) {
  const box = els.modalBody?.querySelector(".form-error");
  if (box) {
    box.textContent = message || "";
    box.hidden = !message;
  }
  if (message) notify(message, { type: "error" });
}
var modalSession = null;
function disposeModalPlugin() {
  const cleanup = modalSession?.cleanup;
  if (typeof cleanup !== "function") return;
  modalSession.cleanup = null;
  try {
    Promise.resolve(cleanup()).catch(console.error);
  } catch (error) {
    console.error(error);
  }
}
function openModal({ title, body = "", submitLabel = "\u4FDD\u5B58", cancelLabel = "\u53D6\u6D88", onSubmit = null, onAction = null, wide = false, hideActions = false, submitClass = "btn-primary", modalClass = "", pluginId = null, cleanup = null }) {
  const opener = modalSession?.opener || document.activeElement;
  disposeModalPlugin();
  const session = { pending: false, pluginId, cleanup, opener };
  modalSession = session;
  state.modalOpen = true;
  state.modalSubmit = onSubmit;
  state.modalOnAction = onAction;
  els.modalTitle.textContent = title || "";
  els.modalBody.onclick = null;
  els.modalBody.oninput = null;
  els.modalBody.onchange = null;
  els.modalBody.onsubmit = null;
  if (body instanceof Node) els.modalBody.replaceChildren(body);
  else els.modalBody.innerHTML = body;
  els.modalBody.scrollTop = 0;
  els.modalActions.hidden = Boolean(hideActions || !submitLabel);
  els.modalActions.innerHTML = submitLabel ? `${cancelLabel ? `<button class="btn btn-outline" type="button" data-modal-action="cancel">${esc(cancelLabel)}</button>` : ""}<button class="btn ${submitClass}" type="button" data-modal-submit>${esc(submitLabel)}</button>` : "";
  els.modal.className = `modal${wide ? " wide" : ""}${modalClass ? ` ${modalClass}` : ""}`;
  els.modal.hidden = false;
  els.modalMask.hidden = false;
  els.appView.inert = true;
  if (state.drawerOpen) els.drawer.inert = true;
  requestAnimationFrame(() => {
    if (modalSession !== session) return;
    const first = overlayFocusables(els.modalBody).find((item) => item.matches("input, textarea, select"));
    (first || $('[data-modal-action="cancel"]', els.modal) || els.modalClose)?.focus({ preventScroll: true });
  });
}
function closeModal({ restoreFocus = true } = {}) {
  if (!state.modalOpen) return;
  const opener = modalSession?.opener;
  disposeModalPlugin();
  modalSession = null;
  state.modalOpen = false;
  state.modalSubmit = null;
  state.modalOnAction = null;
  els.modalOnClose = null;
  els.modal.hidden = true;
  els.modalMask.hidden = true;
  els.modalBody.onclick = null;
  els.modalBody.oninput = null;
  els.modalBody.onchange = null;
  els.modalBody.onsubmit = null;
  els.modalBody.innerHTML = "";
  els.modalActions.innerHTML = "";
  els.appView.inert = state.drawerOpen;
  if (state.drawerOpen) els.drawer.inert = false;
  if (!restoreFocus) return;
  if (opener !== document.body && opener?.isConnected && opener.getClientRects?.().length && !opener.closest("[inert]")) {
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
  return $$('button, input, select, textarea, a[href], [tabindex], [contenteditable="true"]', root).filter((element) => element.tabIndex >= 0 && !element.disabled && element.getClientRects().length && !element.closest('[inert], [aria-hidden="true"]'));
}
async function submitModal(event) {
  event?.preventDefault?.();
  const session = modalSession;
  if (!session || session.pending) return;
  if (!state.modalSubmit) {
    closeModal();
    return;
  }
  session.pending = true;
  const button = els.modalActions.querySelector("[data-modal-submit]");
  busy(button, true);
  try {
    const result = await state.modalSubmit({ event, modal: els.modal, form: els.modalBody.querySelector("form") });
    if (modalSession === session && result !== false) closeModal();
  } catch (error) {
    console.error(error);
    if (modalSession === session) setModalError(getErrorMessage(error));
    else notify(getErrorMessage(error), { type: "error" });
  } finally {
    session.pending = false;
    busy(button, false);
  }
}
function confirmDialog({ title = "\u8BF7\u786E\u8BA4", message, confirmLabel = "\u786E\u5B9A", danger = true, onConfirm }) {
  openModal({
    title,
    submitLabel: confirmLabel,
    submitClass: danger ? "btn-danger" : "btn-primary",
    body: `<p class="confirm-text">${esc(message || "\u786E\u5B9A\u8981\u6267\u884C\u8FD9\u4E2A\u64CD\u4F5C\u5417\uFF1F")}</p><div class="form-error" hidden></div>`,
    onSubmit: async (ctx) => {
      await onConfirm(ctx);
    }
  });
}
function closeContextMenu() {
  state.extra.contextMenuTrigger?.setAttribute("aria-expanded", "false");
  state.extra.contextMenuTrigger = null;
  if (state.menuEl) {
    state.menuEl.remove();
    state.menuEl = null;
  }
  document.removeEventListener("pointerdown", menuOutside, true);
}
function menuOutside(event) {
  if (state.menuEl && !state.menuEl.contains(event.target) && !state.extra.contextMenuTrigger?.contains(event.target)) closeContextMenu();
}
function openContextMenu(trigger, items) {
  if (state.menuEl && state.extra.contextMenuTrigger === trigger) {
    closeContextMenu();
    return;
  }
  closeContextMenu();
  closePluginMenu();
  const list = items.filter(Boolean);
  const menu = document.createElement("div");
  menu.className = "context-menu";
  menu.setAttribute("role", "menu");
  menu.innerHTML = list.map((item, index) => item.sep ? "<hr>" : `<button type="button" role="menuitem" class="${item.danger ? "danger" : ""}" data-menu-index="${index}">${esc(item.label)}</button>`).join("");
  document.body.appendChild(menu);
  state.menuEl = menu;
  state.extra.contextMenuTrigger = trigger;
  trigger.setAttribute("aria-expanded", "true");
  const rect = trigger.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(window.innerWidth - menu.offsetWidth - 8, rect.left))}px`;
  menu.style.top = `${Math.max(8, Math.min(window.innerHeight - menu.offsetHeight - 8, rect.bottom + 4))}px`;
  menu.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-menu-index]");
    if (!button) return;
    const item = list[Number(button.dataset.menuIndex)];
    closeContextMenu();
    if (!item?.run) return;
    trigger.focus({ preventScroll: true });
    try {
      await item.run();
    } catch (error) {
      notify(getErrorMessage(error), { type: "error" });
    }
  });
  const buttons = $$('[role="menuitem"]', menu);
  buttons[0]?.focus();
  menu.addEventListener("keydown", (event) => {
    const index = buttons.indexOf(document.activeElement);
    const next = { ArrowDown: (index + 1) % buttons.length, ArrowUp: (index - 1 + buttons.length) % buttons.length, Home: 0, End: buttons.length - 1 }[event.key];
    if (next === void 0) return;
    event.preventDefault();
    buttons[next]?.focus();
  });
  setTimeout(() => document.addEventListener("pointerdown", menuOutside, true), 0);
}
function openWorkspaceMenu(trigger) {
  const invoke = (idValue) => () => id(idValue)?.click();
  const chapters = state.chapter && !state.activePluginView;
  openContextMenu(trigger, [
    state.books.length && { label: "\u5168\u6587\u67E5\u627E", run: invoke("search-btn") },
    activeBook() && { label: "\u5927\u7EB2\u4E0E\u5361\u7247", run: invoke(chapters ? "chapter-outline-btn" : "outline-btn") },
    chapters && canEdit() && { label: "\u5386\u53F2\u7248\u672C", run: invoke("history-btn") },
    chapters && { label: "\u534F\u4F5C\u5BA1\u9605", run: invoke("chapter-review-btn") },
    chapters && !els.convertBtn?.disabled && { label: "\u8F6C\u6362\u7AE0\u8282\u683C\u5F0F", run: invoke("convert-btn") },
    chapters && { label: "\u4E13\u6CE8\u5199\u4F5C", run: invoke("focus-btn") },
    ...(state.pluginHost?.getMenuItems?.() || []).map((item) => ({ label: item.label, run: () => item.onClick({ event: null, app: pluginAppFacade(), plugin: item.pluginId }) })),
    { sep: true },
    activeBook() && { label: "\u6210\u5458\u4E0E\u6743\u9650", run: invoke("members-btn") },
    { label: "\u56DE\u6536\u7AD9", run: invoke("trash-btn") },
    isAdmin() && { label: "\u7BA1\u7406\u4E66\u623F", run: invoke("admin-btn") },
    { label: "\u5207\u6362\u4E3B\u9898", run: invoke("theme-btn") },
    { label: "\u754C\u9762\u4E0E\u6392\u7248", run: invoke("layout-btn") },
    { label: "\u547D\u4EE4\u9762\u677F", run: () => openPalette() }
  ]);
}
function openBookForm(book = null) {
  const editing = Boolean(book);
  const firstBook = !editing && !state.books.length;
  const lockType = Boolean(book?.chapters?.length);
  const defaultType = book?.docType || state.prefs.editorDefault || "markdown";
  const options = `<label class="field-label">\u4F5C\u8005 <small>\u9009\u586B</small><input name="author" type="text" maxlength="80" value="${esc(book?.author || "")}" placeholder="\u7B14\u540D\u6216\u771F\u540D"></label>
    <label class="field-label">\u7B80\u4ECB <small>\u9009\u586B</small><textarea name="description" rows="3" maxlength="2000" placeholder="\u6545\u4E8B\u6897\u6982">${esc(book?.description || "")}</textarea></label>
    <label class="field-label">\u9ED8\u8BA4\u5199\u4F5C\u683C\u5F0F<select name="docType" ${lockType ? "disabled" : ""}>${["plain", "markdown", "rich"].map((type) => `<option value="${type}" ${type === defaultType ? "selected" : ""}>${esc(docTypeLabel(type))}</option>`).join("")}</select></label>`;
  openModal({
    title: editing ? "\u7F16\u8F91\u4E66\u7C4D\u4FE1\u606F" : "\u65B0\u5EFA\u4E00\u672C\u4E66",
    submitLabel: editing ? "\u4FDD\u5B58\u4FEE\u6539" : firstBook ? "\u5F00\u59CB\u5199\u4F5C" : "\u5EFA\u7ACB\u4E66\u7C4D",
    body: `<form id="modal-form" class="form-stack"><label class="field-label">\u4E66\u540D<input name="title" type="text" maxlength="120" required value="${esc(book?.title || "")}" placeholder="\u4F8B\u5982\uFF1A\u6F6E\u6C50\u6765\u4FE1"></label>
      ${editing ? options : `<details class="writing-form-options"><summary>\u4F5C\u8005\u3001\u7B80\u4ECB\u4E0E\u9ED8\u8BA4\u683C\u5F0F</summary><div class="form-stack">${options}</div></details>`}
      <div class="form-error" hidden></div></form>`,
    onSubmit: async () => {
      const data = formToObject(els.modalBody.querySelector("form"));
      if (!data.title) throw new Error("\u8BF7\u586B\u5199\u4E66\u540D");
      const details = { title: data.title, author: data.author, description: data.description };
      if (editing) {
        await api.patch(`/api/books/${encodeURIComponent(book.id)}`, details);
        await refreshLibrary({ bookId: book.id, keepEditor: true });
        notify("\u4E66\u7C4D\u8D44\u6599\u5DF2\u66F4\u65B0\u3002");
        return;
      }
      const { book: created } = await api.post("/api/books", { ...details, docType: data.docType || defaultType });
      let chapterId = created.chapters?.[0]?.id || null;
      let firstChapterError = null;
      if (firstBook && !chapterId) {
        try {
          const { chapter } = await api.post(`/api/books/${encodeURIComponent(created.id)}/chapters`, {});
          chapterId = chapter.id;
        } catch (error) {
          firstChapterError = error;
        }
      }
      closeModal();
      await refreshLibrary({ bookId: created.id, chapterId });
      if (chapterId) focusChapterBody(chapterId);
      else if (firstChapterError) notify(`\u4E66\u7C4D\u5DF2\u521B\u5EFA\u3002\u672A\u80FD\u6253\u5F00\u7B2C\u4E00\u7AE0\uFF1A${getErrorMessage(firstChapterError)}`, { type: "error" });
      else notify(`\u300A${created.title}\u300B\u5DF2\u7ECF\u5EFA\u7ACB\u3002`);
    }
  });
}
function focusChapterBody(chapterId) {
  requestAnimationFrame(() => {
    if (state.activeChapterId === chapterId && !state.modalOpen && canEdit()) state.editorRuntime?.focus?.();
  });
}
function openChapterForm({ bookId = state.currentBookId, volumeId = void 0, chapter = null } = {}) {
  const book = state.books.find((item) => item.id === bookId);
  if (!book) return;
  if (!["owner", "editor"].includes(book.role || "")) {
    notify("\u53EA\u6709\u4E66\u4E3B\u548C\u7F16\u8F91\u8005\u53EF\u4EE5\u65B0\u5EFA\u6216\u4FEE\u6539\u7AE0\u8282\u3002", { type: "error" });
    return;
  }
  const volumes = book.volumes || [];
  const activeVolume = state.chapter?.bookId === book.id ? state.chapter.volumeId : null;
  const volume = volumeId === void 0 ? chapter?.volumeId ?? (!chapter ? activeVolume : null) : volumeId;
  const selectedVolume = volumes.some((item) => item.id === volume) ? volume : "";
  const defaultType = book.defaultDocType || book.docType || "markdown";
  const options = `<label class="field-label">\u6240\u5C5E\u5206\u5377<select name="volumeId"><option value="">\u4E0D\u653E\u8FDB\u5206\u5377</option>${volumes.map((item) => `<option value="${esc(item.id)}" ${selectedVolume === item.id ? "selected" : ""}>${esc(item.title)}</option>`).join("")}</select></label>
    <label class="field-label">\u6807\u7B7E <small>\u7528\u9017\u53F7\u6216\u7A7A\u683C\u5206\u9694</small><input name="tags" type="text" value="${esc((chapter?.tags || []).join("\uFF0C"))}" placeholder="\u4F8B\u5982\uFF1A\u4E3B\u7EBF\uFF0C\u96E8\u591C"></label>
    ${chapter ? "" : `<label class="field-label">\u5199\u4F5C\u683C\u5F0F<select name="docType">${["plain", "markdown", "rich"].map((type) => `<option value="${type}" ${type === defaultType ? "selected" : ""}>${esc(docTypeLabel(type))}</option>`).join("")}</select></label>`}`;
  openModal({
    title: chapter ? "\u7F16\u8F91\u7AE0\u8282\u4FE1\u606F" : "\u65B0\u5EFA\u7AE0\u8282",
    submitLabel: chapter ? "\u4FDD\u5B58\u4FEE\u6539" : "\u521B\u5EFA\u5E76\u5199\u4F5C",
    body: `<form id="modal-form" class="form-stack"><label class="field-label">\u7AE0\u8282\u6807\u9898<input name="title" type="text" maxlength="160" required value="${esc(chapter?.title || "")}" placeholder="\u4F8B\u5982\uFF1A\u7B2C\u4E00\u7AE0 \u6F6E\u8D77"></label>
      ${chapter ? options : `<details class="writing-form-options"><summary>\u5206\u5377\u3001\u6807\u7B7E\u4E0E\u5199\u4F5C\u683C\u5F0F</summary><div class="form-stack">${options}</div></details>`}
      <div class="form-error" hidden></div></form>`,
    onSubmit: async () => {
      const data = formToObject(els.modalBody.querySelector("form"));
      if (!data.title) throw new Error("\u8BF7\u586B\u5199\u7AE0\u8282\u6807\u9898");
      const payload = { title: data.title, tags: parseLines(data.tags), volumeId: data.volumeId || null };
      if (chapter) {
        await api.patch(`/api/chapters/${encodeURIComponent(chapter.id)}`, payload);
        await refreshLibrary({ bookId: book.id, keepEditor: true });
        notify("\u7AE0\u8282\u8D44\u6599\u5DF2\u66F4\u65B0\u3002");
      } else {
        const { chapter: created } = await api.post(`/api/books/${encodeURIComponent(book.id)}/chapters`, { ...payload, docType: data.docType || defaultType });
        closeModal();
        await refreshLibrary({ bookId: book.id, chapterId: created.id });
        if (state.activeChapterId === created.id) focusChapterBody(created.id);
        else notify(`\u300A${created.title}\u300B\u5DF2\u521B\u5EFA\uFF0C\u53EF\u4ECE\u7AE0\u8282\u76EE\u5F55\u6253\u5F00\u3002`, { type: "info" });
      }
    }
  });
}
function openVolumeForm(bookId, volume = null) {
  const book = state.books.find((item) => item.id === bookId);
  if (!book || !["owner", "editor"].includes(book.role || "")) return;
  openModal({
    title: volume ? "\u91CD\u547D\u540D\u5206\u5377" : "\u65B0\u5EFA\u5206\u5377",
    submitLabel: volume ? "\u4FDD\u5B58" : "\u521B\u5EFA\u5206\u5377",
    body: `<form id="modal-form" class="form-stack"><label class="field-label">\u5206\u5377\u540D\u79F0<input name="title" type="text" maxlength="100" required value="${esc(volume?.title || "")}" placeholder="\u4F8B\u5982\uFF1A\u7B2C\u4E00\u5377 \u6F6E\u8D77"></label><p class="hint-text">\u5206\u5377\u53EA\u6539\u53D8\u76EE\u5F55\u7ED3\u6784\uFF0C\u4E0D\u4F1A\u79FB\u52A8\u6216\u5220\u9664\u6B63\u6587\u3002</p><div class="form-error" hidden></div></form>`,
    onSubmit: async () => {
      const { title } = formToObject(els.modalBody.querySelector("form"));
      if (!title) throw new Error("\u8BF7\u586B\u5199\u5206\u5377\u540D\u79F0");
      if (volume) await api.patch(`/api/volumes/${encodeURIComponent(volume.id)}`, { title });
      else await api.post(`/api/books/${encodeURIComponent(bookId)}/volumes`, { title });
      await refreshLibrary({ bookId, keepEditor: true });
      notify(volume ? "\u5206\u5377\u5DF2\u91CD\u547D\u540D\u3002" : "\u5206\u5377\u5DF2\u7ECF\u5EFA\u7ACB\u3002");
    }
  });
}
function openSnapshotSync(book = activeBook()) {
  if (typeof window.showDirectoryPicker !== "function") {
    openModal({ title: "\u7F51\u76D8\u540C\u6B65 \xB7 \u5355\u4E66\u5FEB\u7167", hideActions: true, body: '<p class="hint-text">\u5F53\u524D\u7A97\u53E3\u4E0D\u652F\u6301\u9009\u62E9\u672C\u5730\u6587\u4EF6\u5939\u3002\u8BF7\u6539\u7528\u300C\u672C\u673A\u4E66\u623F\u300D\u5165\u53E3\uFF0C\u5E76\u5728\u652F\u6301\u76EE\u5F55\u9009\u62E9\u7684 Edge \u6216 Chrome \u4E2D\u6253\u5F00\u4E66\u623F\u3002\u5207\u6362\u5165\u53E3\u524D\u8BF7\u5148\u4FDD\u5B58\u4E66\u7A3F\u5E76\u9000\u51FA\u5F53\u524D\u7A97\u53E3\u3002</p>' });
    return;
  }
  const canSend = book?.role === "owner";
  openModal({ title: "\u7F51\u76D8\u540C\u6B65 \xB7 \u5355\u4E66\u5FEB\u7167", submitLabel: null, body: `
    <section class="pref-section" data-sync-panel>
      <p class="hint-text">\u9009\u62E9\u672C\u673A\u5DF2\u540C\u6B65\u7684\u7F51\u76D8\u4E13\u7528\u6587\u4EF6\u5939\u3002\u6587\u4EF6\u4E3A\u660E\u6587\uFF0C\u542B\u6B63\u6587\u3001\u5927\u7EB2\u53CA\u5BCC\u6587\u672C\u7F16\u8F91\u6570\u636E\uFF1B\u4EC5\u4F7F\u7528\u53EF\u4FE1\u7684\u79C1\u4EBA\u76EE\u5F55\u3002\u4E0D\u4F1A\u540E\u53F0\u4E0A\u4F20\uFF0C\u4F20\u8F93\u7531\u7F51\u76D8\u5BA2\u6237\u7AEF\u8D1F\u8D23\u3002</p>
      ${canSend ? `<p>\u53D1\u9001\u300A${esc(book.title)}\u300B</p>
        <button type="button" class="btn btn-primary" data-send="full">\u6574\u4E66\u53D1\u9001</button>
        <button type="button" class="btn btn-outline" data-send="delta">\u589E\u91CF\u53D1\u9001</button>
        <p class="hint-text">\u589E\u91CF\u53D1\u9001\u4EC5\u65B0\u589E\u6539\u52A8\u7AE0\u8282\u548C\u76EE\u5F55\u3002\u8BF7\u4FDD\u7559\u5171\u4EAB\u7684\u7AE0\u8282\u6587\u4EF6\uFF1B\u65E7\u7248\u5BA2\u6237\u7AEF\u8BF7\u9009\u62E9\u6574\u4E66\u53D1\u9001\u3002</p>` : ""}
      <button type="button" class="btn btn-outline" data-receive>\u4ECE\u6587\u4EF6\u5939\u63A5\u6536\u526F\u672C</button>
      <p class="hint-text" role="status">\u53EA\u4F1A\u65B0\u589E\u4E66\u7C4D\uFF0C\u4E0D\u8986\u76D6\u6216\u5408\u5E76\u539F\u7A3F\u3002\u6BCF\u4EFD\u6700\u591A 10 MB\u3002</p>
      <div data-results></div>
    </section>` });
  const panel = els.modalBody.querySelector("[data-sync-panel]");
  const status = panel.querySelector("[role=status]");
  const results = panel.querySelector("[data-results]");
  panel.onclick = async (event) => {
    const button = event.target.closest("button");
    if (!button || button.disabled) return;
    const sending = button.hasAttribute("data-send");
    panel.querySelectorAll("button").forEach((b) => b.disabled = true);
    results.replaceChildren();
    try {
      let dir;
      try {
        dir = await window.showDirectoryPicker({ mode: sending ? "readwrite" : "read" });
      } catch (error) {
        if (error.name === "AbortError") {
          status.textContent = "\u5DF2\u53D6\u6D88\u9009\u62E9\u3002";
          return;
        }
        if (error.name === "NotAllowedError" || error.name === "SecurityError") {
          status.textContent = "\u5F53\u524D\u7A97\u53E3\u672A\u83B7\u51C6\u8BBF\u95EE\u8BE5\u6587\u4EF6\u5939\u3002\u8BF7\u6539\u9009\u53EF\u8BBF\u95EE\u7684\u79C1\u4EBA\u540C\u6B65\u76EE\u5F55\uFF1B\u82E5\u4ECD\u65E0\u6CD5\u9009\u62E9\uFF0C\u8BF7\u4FDD\u5B58\u5E76\u9000\u51FA\u540E\uFF0C\u901A\u8FC7\u300C\u672C\u673A\u4E66\u623F\u300D\u5728 Edge \u6216 Chrome \u4E2D\u91CD\u8BD5\u3002";
          return;
        }
        throw error;
      }
      if (!panel.isConnected) return;
      if (sending) {
        if (state.chapter && activeBook()?.id === book.id && !await saveCurrent({ silent: true })) throw Error("\u7AE0\u8282\u5C1A\u672A\u4FDD\u5B58\uFF0C\u8BF7\u7A0D\u540E\u518D\u8BD5");
        const data = await api.get(`/api/library/export?bookId=${encodeURIComponent(book.id)}`);
        if (!panel.isConnected) return;
        if (data.books?.length !== 1 || data.books[0].title !== book.title) throw Error("\u4E66\u7C4D\u5DF2\u53D8\u66F4\uFF0C\u8BF7\u91CD\u65B0\u9009\u62E9");
        if (button.dataset.send === "delta") {
          const { added, reused, written: written2 } = await publishIncremental(dir, data);
          status.textContent = `${written2 ? "\u5DF2\u5199\u5165\u65B0\u76EE\u5F55" : "\u76EE\u5F55\u672A\u53D8"}\uFF0C\u65B0\u589E ${added} \u7AE0\uFF0C\u590D\u7528 ${reused} \u7AE0\u3002\u8BF7\u7B49\u5F85\u7F51\u76D8\u540C\u6B65\u5B8C\u6210\u3002`;
          return;
        }
        const written = await publishSnapshot(dir, data);
        status.textContent = written ? `\u5DF2\u5199\u5165\u300C${dir.name}\u300D\u5E76\u6821\u9A8C\u3002\u8BF7\u7B49\u5F85\u7F51\u76D8\u5B8C\u6210\u4E0A\u4F20\u3002` : "\u76F8\u540C\u5185\u5BB9\u5DF2\u5728\u76EE\u5F55\u4E2D\uFF0C\u65E0\u9700\u518D\u6B21\u53D1\u9001\u3002";
      } else {
        status.textContent = "\u6B63\u5728\u68C0\u67E5\u5FEB\u7167\u2026";
        const { rows, skipped } = await listSnapshots(dir);
        status.textContent = `${dir.name} \xB7 \u627E\u5230 ${rows.length} \u4EFD\u5FEB\u7167\uFF0C\u8DF3\u8FC7 ${skipped} \u4EFD\u5F02\u5E38\u5FEB\u7167\u3002\u63A5\u6536\u524D\u4F1A\u9010\u7AE0\u6821\u9A8C\u589E\u91CF\u5FEB\u7167\u3002`;
        for (const row of rows) {
          const pick = document.createElement("button");
          pick.type = "button";
          pick.className = "btn btn-outline btn-sm";
          pick.textContent = `${row.incremental ? "\u589E\u91CF" : "\u6574\u4E66"} \xB7 ${row.title} \xB7 ${row.count} \u7AE0 \xB7 ${new Date(row.time).toLocaleString()} \xB7 ${row.handle.name.slice(-69, -61)}`;
          pick.onclick = (e) => {
            e.stopPropagation();
            let imported = false;
            const matches = state.books.filter((b) => b.title === row.title).length;
            confirmDialog({ title: matches ? "\u4FDD\u7559\u540C\u540D\u539F\u7A3F" : "\u63A5\u6536\u5FEB\u7167", message: `${matches ? `\u672C\u5730\u5DF2\u6709 ${matches} \u672C\u540C\u540D\u4E66\uFF0C\u539F\u7A3F\u4E0D\u4F1A\u88AB\u66FF\u6362\u3002` : ""}\u628A\u300A${row.title}\u300B\u7684 ${row.count} \u7AE0\u53E6\u5B58\u4E3A\u65B0\u4E66\uFF1F`, danger: false, confirmLabel: "\u65B0\u589E\u526F\u672C", onConfirm: async () => {
              if (imported) return;
              const data = await readSnapshot(row.handle, dir);
              await api.post("/api/library/import", data);
              imported = true;
              notify("\u5DF2\u63A5\u6536\u526F\u672C\uFF0C\u539F\u4E66\u672A\u6539\u52A8\u3002");
              await refreshLibrary({ keepEditor: true });
            } });
          };
          results.append(pick);
        }
      }
    } catch (error) {
      status.textContent = getErrorMessage(error);
    } finally {
      panel.querySelectorAll("button").forEach((b) => b.disabled = false);
    }
  };
}
function openBookMenu(bookId, trigger) {
  const book = state.books.find((item) => item.id === bookId);
  if (!book) return;
  const editable = ["owner", "editor"].includes(book.role);
  openContextMenu(trigger, [
    { label: "\u6253\u5F00\u8FD9\u672C\u4E66", run: async () => {
      if (book.chapters?.[0]?.id) await openChapter(book.id, book.chapters[0].id);
      else {
        closeDrawer();
        await refreshLibrary({ bookId: book.id });
      }
    } },
    editable && { label: "\u65B0\u5EFA\u7AE0\u8282", run: () => openChapterForm({ bookId }) },
    editable && { label: "\u5BFC\u5165\u6587\u7A3F\uFF08\u81EA\u52A8\u5206\u7AE0\uFF09\u2026", run: () => openImportManuscriptModal(bookId) },
    editable && { label: "\u65B0\u5EFA\u5206\u5377", run: () => openVolumeForm(bookId) },
    editable && { label: "\u7F16\u8F91\u4E66\u7C4D\u4FE1\u606F", run: () => openBookForm(book) },
    state.authMode === "local" && { label: "\u7F51\u76D8\u540C\u6B65\u2026", run: () => openSnapshotSync(book) },
    { label: "\u6210\u5458\u4E0E\u6743\u9650", run: () => openMembersModal(bookId) },
    book.role === "owner" && { label: "\u63D2\u4EF6\u8BBF\u95EE\u6388\u6743\u2026", run: () => openBookPluginAccessModal(bookId) },
    { label: "\u5BFC\u51FA\u8FD9\u672C\u4E66\u2026", run: async () => {
      if (!(state.pluginHost?.getPanels?.() || []).some((panel) => panel.key === "export-book:export")) {
        notify("\u8BF7\u5148\u5728\u63D2\u4EF6\u7BA1\u7406\u4E2D\u542F\u7528\u300C\u5BFC\u51FA\u5168\u4E66\u300D\u3002", { type: "info" });
        return;
      }
      await saveCurrent({ silent: true });
      state.currentBookId = bookId;
      renderSidebar();
      openDrawer("tools", "export-book:export");
    } },
    book.role === "owner" && { sep: true },
    book.role === "owner" && { label: "\u79FB\u5165\u56DE\u6536\u7AD9", danger: true, run: () => confirmDeleteBook(book) }
  ]);
}
var writingModalsInstance = null;
function writingModals() {
  return writingModalsInstance ||= createWritingModals({
    api,
    state,
    els,
    id,
    esc,
    notify,
    getErrorMessage,
    canEdit,
    openModal,
    setModalError,
    refreshLibrary,
    openChapter
  });
}
function openBookPluginAccessModal(bookId) {
  return writingModals().openBookPluginAccessModal(bookId);
}
function openTypesetModal() {
  return writingModals().openTypesetModal();
}
function openImportManuscriptModal(bookId) {
  return writingModals().openImportManuscriptModal(bookId);
}
function openChapterMenu(bookId, chapterId, trigger) {
  const book = state.books.find((item) => item.id === bookId);
  const chapter = book?.chapters?.find((item) => item.id === chapterId);
  if (!book || !chapter) return;
  const editable = ["owner", "editor"].includes(book.role);
  const list = book.chapters || [];
  const index = list.findIndex((item) => item.id === chapterId);
  const pluginActions = (state.pluginHost?.slots?.editorActions || []).filter((action) => action.location === "chapter-menu" && action.docTypes.includes(chapter.docType || "markdown") && (editable || action.allowReadOnly)).map((action) => ({
    label: action.label,
    async run(event) {
      if (state.activeChapterId !== chapterId) await openChapter(bookId, chapterId);
      if (state.activeChapterId !== chapterId || !action.allowReadOnly && state.editorReadOnly) return;
      await action.run({ event, app: pluginAppFacade(), plugin: action.pluginId });
    }
  }));
  openContextMenu(trigger, [
    { label: "\u6253\u5F00\u7AE0\u8282", run: async () => {
      await openChapter(bookId, chapterId);
    } },
    ...pluginActions,
    editable && { label: "\u91CD\u547D\u540D / \u8BBE\u7F6E\u6807\u7B7E\u2026", run: () => openChapterForm({ bookId, chapter }) },
    editable && { sep: true },
    editable && { label: "\u4E0A\u79FB\u4E00\u4F4D", run: index > 0 ? () => reorderChapterBy(bookId, chapterId, -1) : null },
    editable && { label: "\u4E0B\u79FB\u4E00\u4F4D", run: index >= 0 && index < list.length - 1 ? () => reorderChapterBy(bookId, chapterId, 1) : null },
    editable && { label: "\u79FB\u52A8\u5230\u5206\u5377\u2026", run: () => openMoveChaptersModal(bookId, [chapterId]) },
    editable && { sep: true },
    editable && { label: "\u79FB\u5165\u56DE\u6536\u7AD9", danger: true, run: () => confirmDeleteChapter(book, chapter) }
  ]);
}
function openVolumeMenu(bookId, volumeId, trigger) {
  const book = state.books.find((item) => item.id === bookId);
  const volume = book?.volumes?.find((item) => item.id === volumeId);
  if (!book || !volume) return;
  const editable = ["owner", "editor"].includes(book.role);
  openContextMenu(trigger, [
    editable && { label: "\u5728\u6B64\u5377\u65B0\u5EFA\u7AE0\u8282", run: () => openChapterForm({ bookId, volumeId }) },
    editable && { label: "\u91CD\u547D\u540D\u5206\u5377\u2026", run: () => openVolumeForm(bookId, volume) },
    editable && { sep: true },
    editable && { label: "\u5220\u9664\u5206\u5377", danger: true, run: () => confirmDialog({ title: "\u5220\u9664\u5206\u5377", message: `\u5220\u9664\u300C${volume.title}\u300D\u540E\uFF0C\u5377\u5185\u7AE0\u8282\u4F1A\u4FDD\u7559\u5E76\u79FB\u5230\u201C\u672A\u5206\u5377\u201D\u3002`, confirmLabel: "\u5220\u9664\u5206\u5377", onConfirm: async () => {
      await api.delete(`/api/volumes/${encodeURIComponent(volumeId)}`);
      await refreshLibrary({ bookId, keepEditor: true });
      notify("\u5206\u5377\u5DF2\u5220\u9664\uFF0C\u7AE0\u8282\u4ECD\u5728\u4E66\u67B6\u91CC\u3002");
    } }) }
  ]);
}
function confirmDeleteBook(book) {
  confirmDialog({
    title: "\u79FB\u5165\u56DE\u6536\u7AD9",
    message: `\u786E\u5B9A\u628A\u300A${book.title}\u300B\u79FB\u5165\u56DE\u6536\u7AD9\u5417\uFF1F\u4E66\u91CC\u7684\u5168\u90E8\u7AE0\u8282\u4F1A\u4E00\u8D77\u79FB\u5165\uFF0C\u4E4B\u540E\u4ECD\u53EF\u4ECE\u56DE\u6536\u7AD9\u6062\u590D\u3002`,
    confirmLabel: "\u79FB\u5165\u56DE\u6536\u7AD9",
    onConfirm: async () => {
      if (state.currentBookId === book.id && state.editorRuntime) {
        destroyEditor();
      }
      await api.delete(`/api/books/${encodeURIComponent(book.id)}`);
      if (state.activeChapterId && book.chapters?.some((chapter) => chapter.id === state.activeChapterId)) {
        state.activeChapterId = null;
        state.chapter = null;
        await showWelcome();
      }
      await refreshLibrary();
      notify("\u4E66\u7C4D\u5DF2\u79FB\u5165\u56DE\u6536\u7AD9\uFF0C\u53EF\u5728\u56DE\u6536\u7AD9\u6062\u590D\u3002");
    }
  });
}
function confirmDeleteChapter(book, chapter) {
  confirmDialog({
    title: "\u79FB\u5165\u56DE\u6536\u7AD9",
    message: `\u786E\u5B9A\u628A\u300C${chapter.title || "\u672A\u547D\u540D\u7AE0\u8282"}\u300D\u79FB\u5165\u56DE\u6536\u7AD9\u5417\uFF1F\u6B63\u6587\u4F1A\u4FDD\u7559\uFF0C\u53EF\u4EE5\u968F\u65F6\u6062\u590D\u3002`,
    confirmLabel: "\u79FB\u5165\u56DE\u6536\u7AD9",
    onConfirm: async () => {
      if (state.activeChapterId === chapter.id) {
        destroyEditor();
        state.activeChapterId = null;
        state.chapter = null;
        state.access = null;
      }
      await api.delete(`/api/chapters/${encodeURIComponent(chapter.id)}`);
      if (!state.chapter) await showWelcome();
      else await refreshLibrary({ bookId: book.id, keepEditor: true });
      notify("\u7AE0\u8282\u5DF2\u79FB\u5165\u56DE\u6536\u7AD9\u3002");
    }
  });
}
function openMoveChaptersModal(bookId, chapterIds) {
  const book = state.books.find((item) => item.id === bookId);
  if (!book) return;
  openModal({
    title: `\u79FB\u52A8 ${chapterIds.length} \u4E2A\u7AE0\u8282`,
    submitLabel: "\u79FB\u52A8",
    body: `<form id="modal-form" class="form-stack"><p class="hint-text">\u9009\u62E9\u8981\u628A\u8FD9\u4E9B\u7AE0\u8282\u653E\u5230\u54EA\u4E2A\u5206\u5377\u3002\u8C03\u6574\u987A\u5E8F\u4E5F\u53EF\u4EE5\u76F4\u63A5\u62D6\u52A8\u7AE0\u8282\u3002</p><label class="field-label">\u76EE\u6807\u5206\u5377<select name="volumeId"><option value="">\u672A\u5206\u5377</option>${(book.volumes || []).map((volume) => `<option value="${esc(volume.id)}">${esc(volume.title)}</option>`).join("")}</select></label><div class="form-error" hidden></div></form>`,
    onSubmit: async () => {
      const { volumeId } = formToObject(els.modalBody.querySelector("form"));
      for (const id2 of chapterIds) await api.patch(`/api/chapters/${encodeURIComponent(id2)}`, { volumeId: volumeId || null });
      state.checkedChapters = /* @__PURE__ */ new Set();
      await refreshLibrary({ bookId, keepEditor: true });
      notify(`\u5DF2\u79FB\u52A8 ${chapterIds.length} \u4E2A\u7AE0\u8282\u3002`);
    }
  });
}
async function reorderChapterBy(bookId, chapterId, direction) {
  const book = state.books.find((item) => item.id === bookId);
  if (!book) return;
  const ids = (book.chapters || []).map((chapter) => chapter.id);
  const index = ids.indexOf(chapterId);
  const next = index + direction;
  if (index < 0 || next < 0 || next >= ids.length) return;
  [ids[index], ids[next]] = [ids[next], ids[index]];
  await api.put(`/api/books/${encodeURIComponent(bookId)}/chapters/reorder`, { chapterIds: ids });
  await refreshLibrary({ bookId, keepEditor: true });
  notify("\u7AE0\u8282\u987A\u5E8F\u5DF2\u8C03\u6574\u3002");
}
async function dropChapterOnSidebar(bookId, sourceId, targetId, after, targetVolumeId) {
  const book = state.books.find((item) => item.id === bookId);
  if (!book || !["owner", "editor"].includes(book.role)) return;
  const ids = (book.chapters || []).map((chapter) => chapter.id);
  if (!ids.includes(sourceId)) return;
  const chapterVolumes = {};
  for (const chapter of book.chapters) chapterVolumes[chapter.id] = chapter.volumeId || null;
  const from = ids.indexOf(sourceId);
  ids.splice(from, 1);
  if (targetId && targetId !== sourceId) {
    let index = ids.indexOf(targetId);
    if (index < 0) index = ids.length;
    ids.splice(after ? index + 1 : index, 0, sourceId);
  } else ids.push(sourceId);
  if (targetVolumeId !== void 0) chapterVolumes[sourceId] = targetVolumeId || null;
  await api.put(`/api/books/${encodeURIComponent(bookId)}/chapters/reorder`, { chapterIds: ids, chapterVolumes });
  await refreshLibrary({ bookId, keepEditor: true });
  notify("\u7AE0\u8282\u987A\u5E8F\u5DF2\u66F4\u65B0\u3002");
}
async function restoreFromTrash(kind, id2) {
  await api.post(`/api/${kind}/${encodeURIComponent(id2)}/restore`, {});
  await refreshLibrary({ keepEditor: true });
  notify(kind === "books" ? "\u4E66\u7C4D\u5DF2\u6062\u590D\u3002" : "\u7AE0\u8282\u5DF2\u6062\u590D\u3002");
}
async function purgeFromTrash(kind, id2) {
  await api.delete(`/api/${kind}/${encodeURIComponent(id2)}/permanent`);
  await refreshLibrary({ keepEditor: true });
  notify("\u5DF2\u5F7B\u5E95\u5220\u9664\uFF0C\u65E0\u6CD5\u6062\u590D\u3002");
}
async function openTrashModal() {
  let trash;
  try {
    trash = await api.get("/api/trash");
  } catch (error) {
    notify(getErrorMessage(error), { type: "error" });
    return;
  }
  state.trash = { books: trash.books || [], chapters: trash.chapters || [] };
  const renderList = () => {
    const { books, chapters } = state.trash;
    const html = `<p class="hint-text">\u56DE\u6536\u7AD9\u91CC\u7684\u4E66\u7A3F\u4E0D\u4F1A\u51FA\u73B0\u5728\u4E66\u67B6\u548C\u641C\u7D22\u4E2D\u3002\u6062\u590D\u540E\u4F1A\u56DE\u5230\u539F\u6765\u7684\u4F4D\u7F6E\uFF1B\u5F7B\u5E95\u5220\u9664\u4E0D\u53EF\u64A4\u9500\u3002</p>
      <h3 class="modal-section-title">\u5DF2\u5220\u9664\u7684\u4E66\u7C4D</h3>${books.length ? books.map((book) => `<div class="list-row"><div class="list-row-main"><strong>\u300A${esc(book.title || "\u672A\u547D\u540D\u4E66\u7C4D")}\u300B</strong><small>${(book.chapters || []).length} \u7AE0 \xB7 \u5220\u9664\u4E8E ${esc(fmtDateTime(book.deletedAt))}</small></div>${isOwner() || true ? `<button class="btn btn-outline btn-sm" type="button" data-trash="restore-book" data-id="${esc(book.id)}">\u6062\u590D</button><button class="btn btn-outline btn-sm danger" type="button" data-trash="purge-book" data-id="${esc(book.id)}">\u5F7B\u5E95\u5220\u9664</button>` : ""}</div>`).join("") : '<p class="empty-line">\u6CA1\u6709\u5DF2\u5220\u9664\u7684\u4E66\u7C4D\u3002</p>'}
      <h3 class="modal-section-title">\u5DF2\u5220\u9664\u7684\u7AE0\u8282</h3>${chapters.length ? chapters.map((chapter) => `<div class="list-row"><div class="list-row-main"><strong>${esc(chapter.title || "\u672A\u547D\u540D\u7AE0\u8282")}</strong><small>${Number(chapter.wordCount || 0)} \u5B57 \xB7 \u5220\u9664\u4E8E ${esc(fmtDateTime(chapter.deletedAt))}</small></div><button class="btn btn-outline btn-sm" type="button" data-trash="restore-chapter" data-id="${esc(chapter.id)}">\u6062\u590D</button><button class="btn btn-outline btn-sm danger" type="button" data-trash="purge-chapter" data-id="${esc(chapter.id)}">\u5F7B\u5E95\u5220\u9664</button></div>`).join("") : '<p class="empty-line">\u6CA1\u6709\u5DF2\u5220\u9664\u7684\u7AE0\u8282\u3002</p>'}`;
    openModal({ title: "\u56DE\u6536\u7AD9", wide: true, hideActions: true, body: `<div id="trash-list">${html}</div>` });
    els.modalBody.onclick = async (event) => {
      const button = event.target.closest("[data-trash]");
      if (!button) return;
      busy(button, true);
      const { trash: type, id: id2 } = button.dataset;
      try {
        if (type === "restore-book") await restoreFromTrash("books", id2);
        else if (type === "restore-chapter") await restoreFromTrash("chapters", id2);
        else {
          const label = type === "purge-book" ? "\u5F7B\u5E95\u5220\u9664\u8FD9\u672C\u4E66\u53CA\u5176\u6240\u6709\u7AE0\u8282" : "\u5F7B\u5E95\u5220\u9664\u8FD9\u4E2A\u7AE0\u8282";
          confirmDialog({ title: "\u5F7B\u5E95\u5220\u9664", message: `${label}\uFF1F\u6B64\u64CD\u4F5C\u65E0\u6CD5\u64A4\u9500\u3002`, confirmLabel: "\u5F7B\u5E95\u5220\u9664", onConfirm: async () => {
            await purgeFromTrash(type === "purge-book" ? "books" : "chapters", id2);
            await openTrashModal();
          } });
          return;
        }
        await openTrashModal();
      } catch (error) {
        setModalError(getErrorMessage(error));
        busy(button, false);
      }
    };
  };
  renderList();
}
async function openSearch(initial = "", filters = null) {
  openModal({
    title: "\u5168\u6587\u641C\u7D22",
    wide: true,
    hideActions: true,
    body: `<div class="search-bar"><input id="global-search-input" type="search" placeholder="\u641C\u7D22\u7AE0\u8282\u6807\u9898\u3001\u6B63\u6587\u6216\u6807\u7B7E\u2026" autocomplete="off" value="${esc(initial)}"><select id="global-search-book" aria-label="\u9650\u5B9A\u4E66\u7C4D"><option value="">\u5168\u90E8\u4E66\u7C4D</option>${state.books.map((book) => `<option value="${esc(book.id)}" ${book.id === state.currentBookId ? "selected" : ""}>${esc(book.title)}</option>`).join("")}</select><select id="global-search-type" aria-label="\u6587\u6863\u7C7B\u578B"><option value="">\u5168\u90E8\u683C\u5F0F</option><option value="plain">\u7EAF\u6587\u672C</option><option value="markdown">Markdown</option><option value="rich">\u5BCC\u6587\u672C</option></select></div><div class="search-replace-bar"><input id="global-replace-input" type="text" maxlength="1000" placeholder="\u66FF\u6362\u4E3A\u2026\uFF08\u53EF\u7559\u7A7A\uFF0C\u8868\u793A\u5220\u9664\u5339\u914D\u6587\u5B57\uFF09" autocomplete="off" aria-label="\u66FF\u6362\u4E3A"><button id="global-replace-btn" class="btn btn-outline btn-sm" type="button" disabled>\u5168\u90E8\u66FF\u6362</button></div><div id="global-search-summary" class="hint-text">\u8F93\u5165\u5173\u952E\u8BCD\uFF0C\u652F\u6301\u8DE8\u4E66\u3001\u8DE8\u7AE0\u67E5\u627E\u3002\u8FD8\u53EF\u5728\u5173\u952E\u8BCD\u524D\u52A0 <code>tag:\u6807\u7B7E</code> \u6309\u6807\u7B7E\u7B5B\u9009\u3002\u6279\u91CF\u66FF\u6362\u53EA\u6539\u6B63\u6587\uFF0C\u6BCF\u7AE0\u66FF\u6362\u524D\u4F1A\u81EA\u52A8\u4FDD\u5B58\u5386\u53F2\u5FEB\u7167\u3002</div><div id="search-results"></div>`
  });
  const input = els.modalBody.querySelector("#global-search-input");
  const bookSelect = els.modalBody.querySelector("#global-search-book");
  const typeSelect = els.modalBody.querySelector("#global-search-type");
  if (filters) {
    bookSelect.value = filters.bookId;
    typeSelect.value = filters.docType;
  }
  const replaceInput = els.modalBody.querySelector("#global-replace-input");
  const replaceBtn = els.modalBody.querySelector("#global-replace-btn");
  let seq = 0;
  let lastSearch = null;
  const run = debounce(async () => {
    const raw = input.value.trim();
    const summary = els.modalBody.querySelector("#global-search-summary");
    const results = els.modalBody.querySelector("#search-results");
    if (!results) return;
    const my = ++seq;
    const tags = [];
    let q = raw;
    q = q.replace(/(?:^|\s)tag:([^\s]+)/g, (_, tag) => {
      tags.push(tag);
      return " ";
    }).trim();
    if (!q && !tags.length) {
      summary.textContent = "\u8F93\u5165\u5173\u952E\u8BCD\uFF0C\u652F\u6301\u8DE8\u4E66\u3001\u8DE8\u7AE0\u67E5\u627E\u3002\u53EF\u4EE5\u5728\u5173\u952E\u8BCD\u524D\u52A0 tag:\u6807\u7B7E\u3002";
      results.innerHTML = "";
      lastSearch = null;
      if (replaceBtn) replaceBtn.disabled = true;
      return;
    }
    summary.textContent = "\u6B63\u5728\u7FFB\u627E\u4E66\u7A3F\u2026";
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (bookSelect.value) params.set("bookId", bookSelect.value);
    if (typeSelect.value) params.set("docType", typeSelect.value);
    if (tags.length) params.set("tags", tags.join(","));
    try {
      const data = await api.get(`/api/search?${params.toString()}`);
      if (my !== seq || !results.isConnected) return;
      lastSearch = { q, tags, bookId: bookSelect.value || void 0, docType: typeSelect.value || void 0, total: data.total };
      if (replaceBtn) replaceBtn.disabled = !data.total;
      summary.textContent = data.total ? `\u627E\u5230 ${data.total} \u4E2A\u7AE0\u8282${data.limited ? "\uFF08\u53EA\u663E\u793A\u524D\u9762\u4E00\u90E8\u5206\uFF09" : ""}\uFF0C\u5171 ${data.results.reduce((sum, hit) => sum + (hit.occurrences || 0), 0)} \u5904\u547D\u4E2D\u3002` : "\u6CA1\u6709\u627E\u5230\u5339\u914D\u7684\u7AE0\u8282\uFF0C\u6362\u4E2A\u5173\u952E\u8BCD\u8BD5\u8BD5\u3002";
      const query = q;
      results.innerHTML = data.results.map((hit) => {
        const snippet = String(hit.snippet || "");
        let body = esc(snippet);
        if (query && hit.matchStart >= 0 && snippet.slice(hit.matchStart, hit.matchStart + query.length).toLowerCase() === query.toLowerCase()) body = `${esc(snippet.slice(0, hit.matchStart))}<mark>${esc(snippet.slice(hit.matchStart, hit.matchStart + query.length))}</mark>${esc(snippet.slice(hit.matchStart + query.length))}`;
        return `<button class="search-hit" type="button" data-search-book="${esc(hit.bookId)}" data-search-chapter="${esc(hit.chapterId)}"><h4>${esc(hit.chapterTitle || "\u672A\u547D\u540D\u7AE0\u8282")} <small>${esc(hit.bookTitle || "")}${hit.docType ? ` \xB7 ${docTypeLabel(hit.docType)}` : ""}${hit.occurrences ? ` \xB7 ${hit.occurrences} \u5904` : ""}</small></h4>${(hit.tags || []).length ? `<small>${hit.tags.map((tag) => `#${esc(tag)}`).join(" ")}</small>` : ""}<p>${body}</p></button>`;
      }).join("");
    } catch (error) {
      if (my === seq) {
        summary.textContent = getErrorMessage(error);
        results.innerHTML = "";
        lastSearch = null;
        if (replaceBtn) replaceBtn.disabled = true;
      }
    }
  }, 220);
  input.addEventListener("input", run);
  bookSelect.addEventListener("change", () => run());
  typeSelect.addEventListener("change", () => run());
  els.modalBody.onclick = async (event) => {
    if (event.target.closest("#global-replace-btn")) {
      const q = input.value.trim();
      const tags = [];
      let query = q;
      query = query.replace(/(?:^|\s)tag:([^\s]+)/g, (_, tag) => {
        tags.push(tag);
        return " ";
      }).trim();
      if (!query || !lastSearch || lastSearch.q !== query || !lastSearch.total) {
        notify("\u8BF7\u5148\u627E\u5230\u8981\u66FF\u6362\u7684\u5185\u5BB9\u3002", { type: "info" });
        return;
      }
      const replacement = replaceInput.value;
      const targetBook = state.books.find((book) => book.id === lastSearch.bookId);
      const scope = targetBook ? `\u300A${targetBook.title}\u300B` : "\u5168\u90E8\u4E66\u7C4D";
      const filters2 = { ...lastSearch };
      confirmDialog({
        title: "\u6279\u91CF\u66FF\u6362\u6B63\u6587",
        confirmLabel: "\u786E\u8BA4\u5168\u90E8\u66FF\u6362",
        danger: false,
        message: `\u5C06\u5728${scope}\u7B26\u5408\u5F53\u524D\u7B5B\u9009\u6761\u4EF6\u3001\u4E14\u4F60\u6709\u7F16\u8F91\u6743\u9650\u7684\u7AE0\u8282\u4E2D\uFF0C\u628A\u300C${query}\u300D\u66FF\u6362\u4E3A\u300C${replacement || "\uFF08\u7A7A\uFF09"}\u300D\u3002

\u5F53\u524D\u547D\u4E2D ${filters2.total} \u4E2A\u7AE0\u8282\uFF1B\u8FD9\u53EA\u662F\u6B63\u6587\u6587\u5B57\u66FF\u6362\uFF0C\u4E0D\u6539\u7AE0\u8282\u6807\u9898\u3002\u6BCF\u7AE0\u6539\u52A8\u524D\u90FD\u4F1A\u81EA\u52A8\u4FDD\u5B58\u4E00\u4EFD\u5386\u53F2\u5FEB\u7167\uFF0C\u53EF\u968F\u65F6\u6062\u590D\u3002`,
        onConfirm: async () => {
          const result = await api.post("/api/search/replace", { query: filters2.q, replacement, bookId: filters2.bookId, docType: filters2.docType, tags: filters2.tags });
          let reloadWarning = "";
          try {
            await hardReloadLibrary();
          } catch (error) {
            console.error(error);
            reloadWarning = " \u7F16\u8F91\u5668\u91CD\u65B0\u8F7D\u5165\u5931\u8D25\uFF0C\u8BF7\u624B\u52A8\u5237\u65B0\u9875\u9762\u3002";
          }
          const skipped = result.skipped?.length || 0;
          notify(`\u5DF2\u66FF\u6362 ${result.totalReplaced} \u5904\uFF0C\u6D89\u53CA ${result.chapters.length} \u7AE0\u3002${skipped ? `\u53E6\u6709 ${skipped} \u7AE0\u5DF2\u8DF3\u8FC7\u3002` : ""}${reloadWarning}`, { type: skipped || reloadWarning ? "info" : "success" });
          setTimeout(() => {
            openSearch(filters2.q).catch((error) => notify(getErrorMessage(error), { type: "error" }));
          }, 30);
        }
      });
      return;
    }
    const hit = event.target.closest("[data-search-book]");
    if (!hit) return;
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
  if (initial) run();
  else requestAnimationFrame(() => input.focus());
}
function renderMembersInto(bookId, data, onlineIds = /* @__PURE__ */ new Set()) {
  state.extra.members = data;
  state.extra.membersBookId = bookId;
  const book = state.books.find((item) => item.id === bookId) || {};
  const labels = data.roleLabels || { owner: "\u4E66\u4E3B", editor: "\u7F16\u8F91\u8005", viewer: "\u67E5\u770B\u8005" };
  const owner = data.owner;
  const members = data.members || [];
  const canManage = data.canManage;
  const row = (user, role, isOwner2 = false) => `<div class="member-row"><span class="avatar">${esc([...user.displayName || user.username || "\u7FCE"][0])}</span><div class="member-main"><strong>${esc(user.displayName || user.username || "\u672A\u77E5\u7528\u6237")}${user.id === state.user?.id ? "\uFF08\u6211\uFF09" : ""}${onlineIds.has(user.id) ? ' <span class="online-dot" title="\u6B63\u5728\u672C\u7AE0\u534F\u4F5C"></span>' : ""}</strong><small>@${esc(user.username || "")}${isOwner2 ? " \xB7 \u4E66\u4E3B" : ""}${user.disabled ? " \xB7 \u5DF2\u505C\u7528" : ""}</small></div>${canManage && !isOwner2 ? `<select class="member-role" data-member-role="${esc(user.id)}" aria-label="\u6210\u5458\u89D2\u8272"><option value="editor" ${role === "editor" ? "selected" : ""}>\u7F16\u8F91\u8005</option><option value="viewer" ${role === "viewer" ? "selected" : ""}>\u67E5\u770B\u8005</option></select><button class="link-btn" type="button" data-member-action="transfer" data-user-id="${esc(user.id)}" data-name="${esc(user.displayName || user.username)}">\u8F6C\u8BA9\u4E66\u4E3B</button><button class="link-btn danger" type="button" data-member-action="remove" data-user-id="${esc(user.id)}" data-name="${esc(user.displayName || user.username)}">\u79FB\u9664</button>` : `<span class="role-pill">${esc(isOwner2 ? labels.owner : labels[user.memberRole] || user.memberRole || "\u6210\u5458")}</span>`}</div>`;
  const body = `<div class="member-summary"><strong>\u300A${esc(book.title || "")}\u300B</strong><small>${canManage ? "\u4F60\u662F\u4E66\u4E3B\uFF0C\u53EF\u4EE5\u9080\u8BF7\u6210\u5458\u5E76\u8C03\u6574\u4ED6\u4EEC\u7684\u6743\u9650\u3002" : "\u53EA\u6709\u4E66\u4E3B\u53EF\u4EE5\u7BA1\u7406\u6210\u5458\uFF1B\u4F60\u53EF\u4EE5\u67E5\u770B\u8C01\u5728\u8FD9\u91CC\u3002"}</small></div>
    <div class="member-list">${owner ? row(owner, "owner", true) : ""}${members.map((member) => row(member, member.memberRole, false)).join("")}</div>
    ${canManage ? `<form id="member-add-form" class="inline-form"><input name="username" type="text" placeholder="\u5BF9\u65B9\u6CE8\u518C\u65F6\u7684\u7528\u6237\u540D" required autocomplete="off" aria-label="\u8981\u9080\u8BF7\u7684\u7528\u6237\u540D"><select name="role" aria-label="\u6210\u5458\u89D2\u8272"><option value="editor">\u7F16\u8F91\u8005 \xB7 \u53EF\u5199\u4F5C\u4E0E\u6574\u7406</option><option value="viewer">\u67E5\u770B\u8005 \xB7 \u53EA\u8BFB</option></select><button class="btn btn-primary btn-sm" type="submit">\u6DFB\u52A0\u6210\u5458</button></form>` : ""}
    ${!canManage && data.myRole !== "owner" ? '<div class="modal-inline-actions"><button class="btn btn-outline btn-sm danger" type="button" data-member-action="leave">\u9000\u51FA\u8FD9\u672C\u4E66</button></div>' : '<p class="hint-text">\u5BF9\u65B9\u63A5\u53D7\u9080\u8BF7\u7684\u65B9\u5F0F\uFF1A\u7531\u4E66\u4E3B\u5728\u6B64\u8F93\u5165\u5BF9\u65B9\u5DF2\u6CE8\u518C\u7684\u7528\u6237\u540D\uFF0C\u6DFB\u52A0\u540E\u5373\u53EF\u5728\u5BF9\u65B9\u4E66\u67B6\u4E2D\u770B\u5230\u8FD9\u672C\u4E66\u3002</p>'}<div class="form-error" hidden></div>`;
  return body;
}
function bindMembersModal(bookId) {
  const box = els.modalBody;
  const addForm = box.querySelector("#member-add-form");
  addForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = addForm.querySelector('button[type="submit"]');
    const data = formToObject(addForm);
    if (!data.username) {
      setModalError("\u8BF7\u586B\u5199\u5BF9\u65B9\u7684\u7528\u6237\u540D");
      return;
    }
    busy(button, true);
    try {
      const result = await api.post(`/api/books/${encodeURIComponent(bookId)}/members`, { username: data.username, role: data.role || "editor" });
      renderMembersInto(bookId, result);
      await openMembersModal(bookId);
      await refreshLibrary({ bookId, keepEditor: true });
      notify("\u6210\u5458\u5DF2\u52A0\u5165\u8FD9\u672C\u4E66\u3002");
    } catch (error) {
      setModalError(getErrorMessage(error));
    } finally {
      busy(button, false);
    }
  });
  box.onchange = async (event) => {
    const select = event.target.closest("[data-member-role]");
    if (!select) return;
    const userId = select.dataset.memberRole;
    try {
      const result = await api.patch(`/api/books/${encodeURIComponent(bookId)}/members/${encodeURIComponent(userId)}`, { role: select.value });
      state.extra.members = result;
      if (state.extra.members === result) {
        renderMembersInto(bookId, result);
        await openMembersModal(bookId);
      }
      notify("\u6210\u5458\u89D2\u8272\u5DF2\u66F4\u65B0\u3002");
      await refreshLibrary({ bookId, keepEditor: true });
    } catch (error) {
      notify(getErrorMessage(error), { type: "error" });
      await openMembersModal(bookId);
    }
  };
  box.onclick = async (event) => {
    const button = event.target.closest("[data-member-action]");
    if (!button) return;
    const action = button.dataset.memberAction;
    const userId = button.dataset.userId;
    const name = button.dataset.name || "\u8FD9\u4F4D\u6210\u5458";
    try {
      if (action === "remove") confirmDialog({ title: "\u79FB\u9664\u6210\u5458", message: `\u786E\u5B9A\u628A ${name} \u79FB\u51FA\u8FD9\u672C\u4E66\u5417\uFF1F\u5BF9\u65B9\u5C06\u7ACB\u523B\u5931\u53BB\u8BBF\u95EE\u6743\u9650\u3002`, confirmLabel: "\u79FB\u9664\u6210\u5458", onConfirm: async () => {
        await api.delete(`/api/books/${encodeURIComponent(bookId)}/members/${encodeURIComponent(userId)}`);
        await refreshLibrary({ bookId, keepEditor: true });
        await openMembersModal(bookId);
        notify("\u6210\u5458\u5DF2\u79FB\u9664\u3002");
      } });
      else if (action === "transfer") confirmDialog({ title: "\u8F6C\u8BA9\u4E66\u4E3B", message: `\u786E\u5B9A\u628A\u300A${activeBook()?.title || "\u8FD9\u672C\u4E66"}\u300B\u7684\u4E66\u4E3B\u8F6C\u8BA9\u7ED9 ${name} \u5417\uFF1F\u8F6C\u8BA9\u540E\u4F60\u5C06\u53D8\u6210${labelsForTransfer()}\uFF0C\u4E0D\u80FD\u518D\u6536\u56DE\u4E66\u4E3B\u8EAB\u4EFD\uFF0C\u9664\u975E\u5BF9\u65B9\u8F6C\u56DE\u7ED9\u4F60\u3002`, confirmLabel: "\u786E\u8BA4\u8F6C\u8BA9", onConfirm: async () => {
        destroyEditor();
        await api.post(`/api/books/${encodeURIComponent(bookId)}/transfer-owner`, { userId });
        await refreshLibrary({ bookId, chapterId: state.activeChapterId }).catch(() => refreshLibrary());
        await openMembersModal(bookId);
        notify("\u4E66\u4E3B\u5DF2\u8F6C\u8BA9\u3002");
      } });
      else if (action === "leave") confirmDialog({ title: "\u9000\u51FA\u8FD9\u672C\u4E66", message: "\u9000\u51FA\u540E\u4F60\u5C06\u4E0D\u518D\u770B\u5230\u8FD9\u672C\u4E66\uFF0C\u9664\u975E\u4E66\u4E3B\u518D\u6B21\u9080\u8BF7\u4F60\u3002\u786E\u5B9A\u9000\u51FA\u5417\uFF1F", confirmLabel: "\u9000\u51FA", onConfirm: async () => {
        if (state.currentBookId === bookId) destroyEditor();
        await api.post(`/api/books/${encodeURIComponent(bookId)}/leave`, {});
        await refreshLibrary();
        notify("\u5DF2\u9000\u51FA\u8FD9\u672C\u4E66\u3002");
      } });
    } catch (error) {
      notify(getErrorMessage(error), { type: "error" });
    }
  };
}
function labelsForTransfer() {
  return "\u7F16\u8F91\u8005";
}
async function openMembersModal(bookId = state.currentBookId) {
  if (!bookId) return;
  let data;
  try {
    data = await api.get(`/api/books/${encodeURIComponent(bookId)}/members`);
  } catch (error) {
    notify(getErrorMessage(error), { type: "error" });
    return;
  }
  const online = new Set((state.peers || []).map((peer) => peer.id).filter(Boolean));
  openModal({ title: "\u6210\u5458\u4E0E\u6743\u9650", wide: true, hideActions: true, body: renderMembersInto(bookId, data, online) });
  bindMembersModal(bookId);
}
function diffTextLines(beforeText, afterText) {
  const before = String(beforeText || "").split("\n");
  const after = String(afterText || "").split("\n");
  const n = before.length;
  const m = after.length;
  if (n * m > 4e6) {
    const remaining = /* @__PURE__ */ new Map();
    for (const line of before) remaining.set(line, (remaining.get(line) || 0) + 1);
    const rows2 = before.map((text) => ({ type: "del", text }));
    for (const text of after) {
      if (remaining.get(text) > 0) {
        remaining.set(text, remaining.get(text) - 1);
        rows2.push({ type: "same", text });
      } else rows2.push({ type: "add", text });
    }
    return rows2;
  }
  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i2 = n - 1; i2 >= 0; i2 -= 1) for (let j2 = m - 1; j2 >= 0; j2 -= 1) dp[i2][j2] = before[i2] === after[j2] ? dp[i2 + 1][j2 + 1] + 1 : Math.max(dp[i2 + 1][j2], dp[i2][j2 + 1]);
  const rows = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (before[i] === after[j]) {
      rows.push({ type: "same", text: before[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      rows.push({ type: "del", text: before[i] });
      i += 1;
    } else {
      rows.push({ type: "add", text: after[j] });
      j += 1;
    }
  }
  while (i < n) rows.push({ type: "del", text: before[i++] });
  while (j < m) rows.push({ type: "add", text: after[j++] });
  return rows;
}
function renderHistoryDiff(beforeText, afterText) {
  const rows = diffTextLines(beforeText, afterText);
  const added = rows.filter((row) => row.type === "add").length;
  const removed = rows.filter((row) => row.type === "del").length;
  const html = rows.map((row) => `<div class="diff-line diff-${row.type}"><span class="diff-sign" aria-hidden="true">${row.type === "add" ? "+" : row.type === "del" ? "\u2212" : " "}</span><span class="diff-text">${esc(row.text || " ")}</span></div>`).join("");
  return { added, removed, html: `<div class="diff-summary"><span class="diff-count add">+ ${added} \u884C</span><span class="diff-count del">\u2212 ${removed} \u884C</span></div><div class="history-diff" role="group" aria-label="\u5386\u53F2\u7248\u672C\u4E0E\u5F53\u524D\u7248\u672C\u7684\u884C\u7EA7\u5BF9\u6BD4">${html || '<div class="diff-line diff-same"><span class="diff-text">\uFF08\u4E24\u8FB9\u90FD\u662F\u7A7A\u7A3F\uFF09</span></div>'}</div>` };
}
async function openHistoryModal(chapterId = state.activeChapterId) {
  if (!chapterId) return;
  let data;
  try {
    data = await api.get(`/api/chapters/${encodeURIComponent(chapterId)}/history`);
  } catch (error) {
    notify(getErrorMessage(error), { type: "error" });
    return;
  }
  const rows = (data.history || []).map((item) => `<div class="list-row"><div class="list-row-main"><strong>${esc(item.title || "\u672A\u547D\u540D\u7AE0\u8282")}</strong><small>${esc(fmtDateTime(item.createdAt))} \xB7 ${esc(item.reason || "\u81EA\u52A8\u4FDD\u5B58")} \xB7 ${Number(item.wordCount || 0)} \u5B57 \xB7 ${docTypeLabel(item.docType)}</small></div><button class="btn btn-outline btn-sm" type="button" data-history-view="${esc(item.id)}">\u67E5\u770B</button><button class="btn btn-outline btn-sm" type="button" data-history-diff="${esc(item.id)}">\u5BF9\u6BD4\u5F53\u524D</button>${canEdit() ? `<button class="btn btn-outline btn-sm" type="button" data-history-restore="${esc(item.id)}">\u6062\u590D</button>` : ""}</div>`).join("");
  openModal({
    title: "\u5386\u53F2\u7248\u672C",
    wide: true,
    hideActions: true,
    body: `<p class="hint-text">\u6BCF\u6B21\u4FDD\u5B58\u524D\u7684\u65E7\u7A3F\u3001\u4FEE\u6539\u6B63\u6587\u3001\u683C\u5F0F\u8F6C\u6362\u548C\u5220\u9664\u524D\u90FD\u4F1A\u7559\u4E0B\u5FEB\u7167\u3002\u6062\u590D\u4F1A\u5148\u628A\u5F53\u524D\u7248\u672C\u518D\u5B58\u4E00\u4EFD\u5FEB\u7167\uFF0C\u4E0D\u4F1A\u4E22\u6389\u73B0\u5728\u7684\u5B57\u3002</p><div class="history-list">${rows || '<p class="empty-line">\u8FD8\u6CA1\u6709\u5386\u53F2\u5FEB\u7167\u3002\u5F00\u59CB\u5199\u4F5C\u5E76\u4FDD\u5B58\u540E\uFF0C\u8FD9\u91CC\u4F1A\u6162\u6162\u79EF\u7D2F\u8D77\u6765\u3002</p>'}</div>`
  });
  els.modalBody.onclick = async (event) => {
    const view = event.target.closest("[data-history-view]");
    const restore = event.target.closest("[data-history-restore]");
    const compare = event.target.closest("[data-history-diff]");
    try {
      if (compare) {
        const [{ snapshot }, { chapter: live }] = await Promise.all([
          api.get(`/api/chapters/${encodeURIComponent(chapterId)}/history/${encodeURIComponent(compare.dataset.historyDiff)}`),
          api.get(`/api/chapters/${encodeURIComponent(chapterId)}`)
        ]);
        const diff = renderHistoryDiff(snapshot.content || "", live.content || "");
        openModal({ title: "\u4E0E\u5F53\u524D\u7248\u672C\u5BF9\u6BD4", wide: true, submitLabel: "\u8FD4\u56DE\u5217\u8868", cancelLabel: "", onSubmit: async () => {
          await openHistoryModal(chapterId);
          return false;
        }, body: `<p class="hint-text"><strong>${esc(snapshot.reason || "\u5386\u53F2\u5FEB\u7167")}</strong> \xB7 ${esc(fmtDateTime(snapshot.createdAt))}\u3000\u2192\u3000<strong>\u5F53\u524D\u7248\u672C</strong>\u3002\u7EA2\u8272\u300C\u2212\u300D\u53EA\u5B58\u5728\u4E8E\u65E7\u5FEB\u7167\uFF0C\u7EFF\u8272\u300C+\u300D\u662F\u5F53\u524D\u65B0\u589E\u6216\u6539\u52A8\u7684\u884C\uFF0C\u672A\u6807\u8272\u4E3A\u76F8\u540C\u6BB5\u843D\u3002</p>${diff.html}` });
        return;
      }
      if (view) {
        const { snapshot } = await api.get(`/api/chapters/${encodeURIComponent(chapterId)}/history/${encodeURIComponent(view.dataset.historyView)}`);
        let text = snapshot.content || "";
        if (!text && snapshot.html) {
          const parser = new DOMParser();
          text = parser.parseFromString(snapshot.html, "text/html").body.innerText || "";
        }
        openModal({ title: "\u5386\u53F2\u5FEB\u7167", wide: true, submitLabel: "\u8FD4\u56DE\u5217\u8868", cancelLabel: "", onSubmit: async () => {
          await openHistoryModal(chapterId);
          return false;
        }, body: `<p class="hint-text">${esc(fmtDateTime(snapshot.createdAt))} \xB7 ${esc(snapshot.reason || "\u5FEB\u7167")} \xB7 ${Number(snapshot.wordCount || 0)} \u5B57 \xB7 ${docTypeLabel(snapshot.docType)}</p><h3 class="snapshot-title">${esc(snapshot.title || "\u672A\u547D\u540D\u7AE0\u8282")}</h3><pre class="history-preview">${esc(text || "\uFF08\u8FD9\u4E2A\u5FEB\u7167\u6CA1\u6709\u53EF\u9884\u89C8\u7684\u6B63\u6587\uFF09")}</pre>` });
      } else if (restore) {
        confirmDialog({ title: "\u6062\u590D\u5386\u53F2\u7248\u672C", message: "\u6062\u590D\u540E\uFF0C\u5F53\u524D\u6B63\u6587\u4F1A\u5148\u81EA\u52A8\u4FDD\u5B58\u4E3A\u4E00\u4E2A\u65B0\u7684\u5386\u53F2\u5FEB\u7167\uFF0C\u7136\u540E\u6362\u56DE\u8FD9\u4E2A\u65E7\u7248\u672C\u3002\u4F60\u7684\u4E66\u7A3F\u5176\u4ED6\u7AE0\u8282\u4E0D\u53D7\u5F71\u54CD\u3002", confirmLabel: "\u6062\u590D\u8FD9\u4E2A\u7248\u672C", onConfirm: async () => {
          await destroyEditor();
          await clearChapterOfflineCache(chapterId);
          state.extra.preHistory = null;
          const restored = await api.post(`/api/chapters/${encodeURIComponent(chapterId)}/history/${encodeURIComponent(restore.dataset.historyRestore)}/restore`, {});
          if (restored.chapter?.docType === "rich" || restored.book) {
          }
          const current = await api.get(`/api/chapters/${encodeURIComponent(chapterId)}`).catch(() => null);
          const bookId = current?.chapter?.bookId || state.currentBookId;
          closeModal();
          await refreshLibrary({ bookId, keepEditor: false });
          await openChapter(bookId, chapterId, { force: true });
          notify("\u5DF2\u6062\u590D\u5386\u53F2\u7248\u672C\uFF0C\u5F53\u524D\u7248\u672C\u4E5F\u5DF2\u53E6\u5B58\u4E3A\u5FEB\u7167\u3002");
        } });
      }
    } catch (error) {
      notify(getErrorMessage(error), { type: "error" });
    }
  };
}
function openConvertDialog(chapter = state.chapter) {
  if (!chapter) return;
  if (!canEdit()) {
    notify("\u53EA\u8BFB\u6210\u5458\u4E0D\u80FD\u8F6C\u6362\u7AE0\u8282\u683C\u5F0F\u3002", { type: "error" });
    return;
  }
  const current = ["plain", "markdown", "rich"].includes(chapter.docType) ? chapter.docType : "markdown";
  const choices = ["plain", "markdown", "rich"].filter((type) => type !== current);
  const targets = choices.map((type) => `<option value="${type}">${docTypeLabel(type)} \u2014 ${type === "plain" ? "\u4E0D\u5E26\u6807\u8BB0\u7684\u7EAF\u6587\u672C\uFF1BMarkdown/\u5BCC\u6587\u672C\u683C\u5F0F\u4F1A\u8F6C\u6210\u5B57\u9762\u6587\u672C" : type === "markdown" ? "\u7528 Markdown \u6807\u8BB0\u8868\u8FBE\u6807\u9898\u3001\u5F3A\u8C03\u7B49\u6392\u7248" : "\u6240\u89C1\u5373\u6240\u5F97\u7684\u6392\u7248\u7F16\u8F91"}</option>`).join("");
  openModal({
    title: "\u8F6C\u6362\u7AE0\u8282\u683C\u5F0F",
    submitLabel: "\u8F6C\u6362\u683C\u5F0F",
    cancelLabel: "\u6682\u4E0D\u8F6C\u6362",
    body: `<p class="confirm-text">\u8FD9\u4E00\u7AE0\u76EE\u524D\u662F\u300C${docTypeLabel(current)}\u300D\u3002\u8F6C\u6362\u4F1A\u5148\u4FDD\u5B58\u5386\u53F2\u5FEB\u7167\uFF0C\u539F\u7A3F\u53EF\u968F\u65F6\u6062\u590D\u3002</p><label class="field-label">\u76EE\u6807\u683C\u5F0F<select id="convert-target">${targets}</select></label><ul class="plain-list"><li>\u8F6C\u6210\u7EAF\u6587\u672C\uFF1A\u53BB\u6389 Markdown/\u5BCC\u6587\u672C\u7684\u7ED3\u6784\u683C\u5F0F\uFF0C\u4FDD\u7559\u5168\u90E8\u6587\u5B57\u548C\u6362\u884C\u3002</li><li>\u8F6C\u6210 Markdown\uFF1A\u6807\u9898\u3001\u52A0\u7C97\u3001\u5217\u8868\u3001\u5F15\u7528\u3001\u94FE\u63A5\u7B49\u8F6C\u4E3A Markdown \u6807\u8BB0\uFF1B\u989C\u8272\u3001\u5B57\u4F53\u3001\u5B57\u53F7\u3001\u8868\u683C\u5408\u5E76\u7B49\u5BCC\u6587\u672C\u6837\u5F0F\u53EF\u80FD\u88AB\u7B80\u5316\u3002</li><li>\u8F6C\u6210\u5BCC\u6587\u672C\uFF1AMarkdown \u8BED\u6CD5\u4F1A\u89E3\u6790\u4E3A\u53EF\u89C6\u5316\u6392\u7248\uFF1B\u7EAF\u6587\u672C\u4EC5\u8F6C\u4E3A\u666E\u901A\u6BB5\u843D\uFF0C\u4E0D\u89E3\u6790\u4EFB\u4F55\u6807\u8BB0\u3002</li><li>\u8F6C\u6362\u540E\u8BF7\u68C0\u67E5\u4E00\u904D\u6392\u7248\uFF0C\u518D\u7EE7\u7EED\u5199\u4F5C\u3002</li></ul><div class="form-error" hidden></div>`,
    onSubmit: async () => {
      const target = els.modalBody.querySelector("#convert-target")?.value;
      if (!["plain", "markdown", "rich"].includes(target) || target === current) throw new Error("\u8BF7\u9009\u62E9\u4E0D\u540C\u4E8E\u5F53\u524D\u683C\u5F0F\u7684\u76EE\u6807\u683C\u5F0F");
      if (!editorProviderFor(target)) throw new Error(`${docTypeLabel(target)}\u7F16\u8F91\u5668\u5C1A\u672A\u542F\u7528\u3002\u8BF7\u5148\u5728\u6269\u5C55\u4E2D\u5FC3\u542F\u7528\u5BF9\u5E94\u7F16\u8F91\u5668\u63D2\u4EF6\uFF0C\u518D\u8F6C\u6362\u4E3A\u8BE5\u683C\u5F0F\u3002`);
      const ok = await saveCurrent({ silent: true });
      if (!ok && state.access?.canWrite !== false) throw new Error("\u5F53\u524D\u5185\u5BB9\u8FD8\u6CA1\u4FDD\u5B58\u6210\u529F\uFF0C\u8BF7\u7A0D\u540E\u518D\u8BD5");
      await destroyEditor();
      await clearChapterOfflineCache(chapter.id);
      try {
        await api.post(`/api/chapters/${encodeURIComponent(chapter.id)}/convert`, { docType: target });
      } catch (error) {
        await openChapter(chapter.bookId, chapter.id, { force: true }).catch(() => {
        });
        throw error;
      }
      closeModal();
      await refreshLibrary({ bookId: chapter.bookId, keepEditor: false });
      await openChapter(chapter.bookId, chapter.id, { force: true });
      notify(`\u5DF2\u8F6C\u6362\u4E3A${docTypeLabel(target)}\u3002`);
    }
  });
}
async function waitForCollaborationReady() {
  await new Promise((resolve) => setTimeout(resolve, 120));
}
var PREF_TABS = [["appearance", "\u5916\u89C2"], ["layout", "\u5E03\u5C40\u4E0E\u4E3B\u9898"], ["toolbar", "\u5DE5\u5177\u680F\u4E0E\u72B6\u6001\u680F"], ["shortcuts", "\u5FEB\u6377\u952E"], ["presets", "\u6211\u7684\u4E3B\u9898"], ["welcome", "\u6B22\u8FCE\u9875"], ["css", "\u81EA\u5B9A\u4E49 CSS"]];
var TOPBAR_LABELS = { "plugin-header-actions": "\u56FA\u5B9A\u5DE5\u5177", "search-btn": "\u641C\u7D22", "outline-btn": "\u5927\u7EB2", "members-btn": "\u6210\u5458", "trash-btn": "\u56DE\u6536\u7AD9", "admin-btn": "\u7BA1\u7406", "theme-btn": "\u5207\u6362\u4E3B\u9898", "layout-btn": "\u754C\u9762\u4E0E\u5E03\u5C40", "focus-btn": "\u4E13\u6CE8\u6A21\u5F0F", "extensions-btn": "\u5DE5\u5177", "workspace-more-btn": "\u66F4\u591A" };
var STATUS_LABELS = { book: "\u5168\u4E66\u5B57\u6570", chapter: "\u672C\u7AE0\u5B57\u6570", sync: "\u540C\u6B65\u72B6\u6001", saved: "\u4FDD\u5B58\u65F6\u95F4", palette: "\u547D\u4EE4\u5165\u53E3", plugins: "\u63D2\u4EF6\u72B6\u6001\u680F" };
var LAYOUT_PRESETS = {
  morning: { name: "\u6668\u5149", theme: "light", accent: "#b55335", bg: "#f1ede4", surface: "#f7f3eb", paper: "#fffdf8", text: "#222922", fontFamily: "", fontSize: 19, lineHeight: 1.95, radius: 14 },
  pine: { name: "\u677E\u70DF", theme: "light", accent: "#2f6f5e", bg: "#e9efe8", surface: "#f2f6ef", paper: "#fcfdf8", text: "#1f2d29", fontFamily: "", fontSize: 18, lineHeight: 1.9, radius: 12 },
  paper: { name: "\u6696\u7EB8", theme: "sepia", accent: "#9a5b2d", bg: "#eadfca", surface: "#f3e9d5", paper: "#fbf3e2", text: "#3c3024", fontFamily: "", fontSize: 19, lineHeight: 2, radius: 10 },
  night: { name: "\u6DF1\u591C", theme: "dark", accent: "#df8664", bg: "#111714", surface: "#18221e", paper: "#1b2621", text: "#e8e3d8", fontFamily: "", fontSize: 19, lineHeight: 1.95, radius: 14 },
  contrast: { name: "\u9AD8\u5BF9\u6BD4", theme: "contrast", accent: "#d8a400", bg: "#000000", surface: "#0b0b0b", paper: "#000000", text: "#ffffff", fontFamily: "", fontSize: 20, lineHeight: 1.9, radius: 0 }
};
var schedulePrefsSave = debounce(async () => {
  try {
    const result = await api.put("/api/user/preferences", { preferences: state.prefs });
    if (result?.preferences) state.prefs = mergePreferences(result.preferences);
    state.prefsDirty = false;
  } catch (error) {
    notify(`\u754C\u9762\u504F\u597D\u6682\u672A\u4FDD\u5B58\uFF1A${getErrorMessage(error)}`, { type: "error" });
  }
}, 420);
async function persistPreferencesNow() {
  schedulePrefsSave.cancel();
  const result = await api.put("/api/user/preferences", { preferences: state.prefs });
  if (result?.preferences) state.prefs = mergePreferences(result.preferences);
  state.prefsDirty = false;
  applyPreferences();
}
function restoreSavedLayoutPrefs(current, item) {
  const saved = JSON.parse(JSON.stringify(item?.prefs || {}));
  delete saved.savedLayouts;
  return mergePreferences({ ...current, ...saved, savedLayouts: [...current.savedLayouts || []], customCss: current.customCss, pluginLayout: "", pluginLayoutBase: null });
}
async function activateSavedLayout(index) {
  const item = state.prefs.savedLayouts?.[Number(index)];
  if (!item?.prefs) {
    notify("\u8FD9\u4E2A\u754C\u9762\u65B9\u6848\u5DF2\u7ECF\u4E0D\u5B58\u5728\u4E86\u3002", { type: "error" });
    return;
  }
  const next = restoreSavedLayoutPrefs(state.prefs, item);
  const wasRichEnabled = state.prefs.richEditorEnabled !== false;
  if (wasRichEnabled && !next.richEditorEnabled && state.chapter?.docType === "rich" && state.editorRuntime) {
    const saved = await saveCurrent({ silent: true }).catch(() => false);
    if (!saved) {
      notify("\u5F53\u524D\u5BCC\u6587\u672C\u7AE0\u8282\u5C1A\u672A\u4FDD\u5B58\u6210\u529F\uFF0C\u6682\u672A\u5207\u6362\u754C\u9762\u65B9\u6848\u3002", { type: "error" });
      return;
    }
  }
  state.prefs = next;
  state.prefsDirty = true;
  applyPreferences();
  renderWelcome();
  try {
    await persistPreferencesNow();
    notify(`\u5DF2\u5207\u6362\u5230\u754C\u9762\u65B9\u6848\u300C${item.name || `\u65B9\u6848 ${Number(index) + 1}`}\u300D\u3002`);
  } catch (error) {
    notify(`\u754C\u9762\u65B9\u6848\u5DF2\u5728\u672C\u9875\u751F\u6548\uFF0C\u4F46\u6682\u672A\u4FDD\u5B58\u5230\u8D26\u53F7\uFF1A${getErrorMessage(error)}`, { type: "error" });
  }
}
async function activatePluginLayout(key) {
  const layout = getPluginLayout(key);
  if (!layout) {
    notify("\u8FD9\u4E2A\u6269\u5C55\u5E03\u5C40\u5F53\u524D\u4E0D\u53EF\u7528\uFF0C\u8BF7\u68C0\u67E5\u63D0\u4F9B\u5B83\u7684\u63D2\u4EF6\u662F\u5426\u5DF2\u542F\u7528\u3002", { type: "error" });
    return;
  }
  const base = state.prefs.pluginLayout && state.prefs.pluginLayoutBase ? snapshotLayoutPreferences(state.prefs.pluginLayoutBase) : snapshotLayoutPreferences(state.prefs);
  state.prefs = mergePreferences({ ...state.prefs, ...base, ...layout.preferences, pluginLayout: layout.key, pluginLayoutBase: base });
  state.prefsDirty = true;
  applyPreferences();
  renderWelcome();
  try {
    await persistPreferencesNow();
    notify(`\u5DF2\u5957\u7528\u6269\u5C55\u5E03\u5C40\u300C${layout.name}\u300D\uFF0C\u505C\u7528\u63D2\u4EF6\u540E\u4F1A\u6062\u590D\u4F60\u539F\u6765\u7684\u5E03\u5C40\u3002`);
  } catch (error) {
    notify(`\u6269\u5C55\u5E03\u5C40\u5DF2\u5728\u672C\u9875\u751F\u6548\uFF0C\u4F46\u6682\u672A\u4FDD\u5B58\u5230\u8D26\u53F7\uFF1A${getErrorMessage(error)}`, { type: "error" });
  }
}
function commitPreferences(patch, options = {}) {
  const next = { ...state.prefs, ...patch };
  if (state.prefs.pluginLayout && Object.keys(patch).some((key) => PLUGIN_LAYOUT_FIELDS.includes(key))) {
    next.pluginLayout = "";
    next.pluginLayoutBase = null;
  }
  state.prefs = mergePreferences(next);
  state.prefsDirty = true;
  applyPreferences();
  renderWelcome();
  if (options.welcome === false) {
  }
  if (options.silent !== true) schedulePrefsSave();
}
function colorValue(value) {
  return /^#[0-9a-f]{6}$/i.test(String(value || "")) ? value : "#b55335";
}
function prefColorRow(key, label) {
  const value = draftRef?.value?.[key] || "";
  return `<label class="pref-color-row"><span>${esc(label)}</span><input type="color" data-pref-color="${key}" value="${colorValue(value || (key === "bg" ? "#f3efe6" : key === "surface" ? "#faf7f0" : key === "paper" ? "#fffdf8" : key === "text" ? "#252b26" : "#b55335"))}" aria-label="${esc(label)}\u53D6\u8272"><input type="text" data-pref="${key}" value="${esc(value)}" placeholder="\u9ED8\u8BA4" maxlength="64" spellcheck="false"><button type="button" class="link-btn" data-pref-action="clear-color" data-color-key="${key}">\u6062\u590D\u9ED8\u8BA4</button></label>`;
}
var draftRef = null;
var PREF_ORDER_DEFS = {
  topbar: { orderKey: "topbarOrder", hiddenKey: "topbarHidden", base: TOPBAR_DEFAULT, labels: TOPBAR_LABELS },
  toolbar: { orderKey: "toolbarOrder", hiddenKey: "toolbarHidden", base: Object.keys(TOOLBAR_META), labels: Object.fromEntries(Object.entries(TOOLBAR_META).map(([key, meta]) => [key, meta[0]])) },
  status: { orderKey: "statusOrder", hiddenKey: "statusHidden", base: STATUS_DEFAULT, labels: STATUS_LABELS }
};
function prefOrderKeys(kind, draft) {
  const def = PREF_ORDER_DEFS[kind];
  if (!def) return [];
  const order = uniqueKnownKeys(draft[def.orderKey], def.base);
  for (const key of def.base) if (!order.includes(key)) order.push(key);
  return order;
}
function moveInArray(list, key, direction) {
  const from = list.indexOf(key);
  if (from < 0) return;
  const to = clamp(from + direction, 0, list.length - 1);
  if (from === to) return;
  list.splice(from, 1);
  list.splice(to, 0, key);
}
function prefOrderList(kind, draft) {
  const def = PREF_ORDER_DEFS[kind];
  if (!def) return "";
  const order = prefOrderKeys(kind, draft);
  const { hiddenKey, orderKey, labels } = def;
  return `<div class="pref-order-list" data-pref-order-list="${kind}">${order.map((key, index) => `<div class="pref-order-row" draggable="true" data-pref-drag-row data-pref-drag-kind="${kind}" data-pref-drag-key="${esc(key)}" title="\u62D6\u52A8\u8C03\u6574\u987A\u5E8F\uFF0C\u6216\u4F7F\u7528 \u2191 \u2193 \u6309\u94AE"><span class="pref-drag-handle" aria-hidden="true">\u283F</span><label class="check-label"><input type="checkbox" data-pref-list="${hiddenKey}" value="${key}" ${draft[hiddenKey].includes(key) ? "" : "checked"}><span>${esc(labels[key] || key)}</span></label><span class="pref-order-actions"><button type="button" class="ghost icon-btn" data-pref-move="${orderKey}:${key}:-1" ${index === 0 ? "disabled" : ""} aria-label="\u4E0A\u79FB ${esc(labels[key] || key)}">\u2191</button><button type="button" class="ghost icon-btn" data-pref-move="${orderKey}:${key}:1" ${index === order.length - 1 ? "disabled" : ""} aria-label="\u4E0B\u79FB ${esc(labels[key] || key)}">\u2193</button></span></div>`).join("")}</div>`;
}
function renderPreferencesPane(tab, draft) {
  if (tab === "appearance") {
    return `<div class="pref-section"><h3>\u4E3B\u9898</h3><div class="pref-chip-row">${Object.entries(THEMES).map(([key, label]) => `<button type="button" class="choice-chip ${!draft.pluginTheme && draft.theme === key ? "is-active" : ""}" data-pref-theme="${key}">${esc(label)}</button>`).join("")}${(state.pluginHost?.getThemes?.() || []).map((theme) => `<button type="button" class="choice-chip plugin-theme-chip ${draft.pluginTheme === theme.key ? "is-active" : ""}" data-pref-plugin-theme="${esc(theme.key)}" title="${esc(theme.description || "")}"><i class="theme-dot" style="background:${esc(theme.tokens?.accent || "#b55335")}"></i>${esc(theme.name)}<small>${theme.mode === "dark" ? "\u6DF1\u8272" : "\u6D45\u8272"}</small></button>`).join("")}</div><p class="hint-text">\u5185\u7F6E\u4E3B\u9898\u4E0B\u65B9\u4ECD\u53EF\u5FAE\u8C03\u989C\u8272\u3001\u5B57\u4F53\u4E0E\u5706\u89D2\uFF1B\u63D2\u4EF6\u4E3B\u9898\u7531\u6269\u5C55\u63D0\u4F9B\uFF0C\u505C\u7528\u63D2\u4EF6\u540E\u4F1A\u56DE\u9000\u5230\u5185\u7F6E\u4E3B\u9898\u3002\u4FEE\u6539\u53EA\u5F71\u54CD\u4F60\u81EA\u5DF1\u7684\u754C\u9762\u3002</p></div>
      <div class="pref-section"><h3>\u6392\u7248\u4E0E\u5916\u89C2</h3><div class="pref-grid">
        <label class="field-label">\u6B63\u6587\u5B57\u4F53<input type="text" data-pref="fontFamily" value="${esc(draft.fontFamily || "")}" placeholder="\u7559\u7A7A\u4F7F\u7528\u4E3B\u9898\u9ED8\u8BA4\u5B57\u4F53\uFF0C\u4F8B\u5982 Georgia\u3001KaiTi" maxlength="160"></label>
        <label class="field-label">\u9ED8\u8BA4\u7F16\u8F91\u5668<select data-pref="editorDefault"><option value="plain" ${draft.editorDefault === "plain" ? "selected" : ""}>\u7EAF\u6587\u672C \xB7 \u4E0D\u5E26\u6807\u8BB0</option><option value="markdown" ${draft.editorDefault !== "plain" && draft.editorDefault !== "rich" ? "selected" : ""}>Markdown \xB7 \u5E26\u8BED\u6CD5\u9AD8\u4EAE</option><option value="rich" ${draft.editorDefault === "rich" ? "selected" : ""}>\u5BCC\u6587\u672C \xB7 \u6240\u89C1\u5373\u6240\u5F97</option></select></label>
        <label class="check-label pref-wide-check"><input type="checkbox" data-pref-bool="richEditorEnabled" ${draft.richEditorEnabled !== false ? "checked" : ""}><span>\u5141\u8BB8\u4F7F\u7528\u5BCC\u6587\u672C\u7F16\u8F91\u5668\uFF08\u5173\u95ED\u540E\uFF0C\u5DF2\u6709\u5BCC\u6587\u672C\u7AE0\u8282\u8FDB\u5165\u53EA\u8BFB\u4FDD\u62A4\uFF0C\u53EF\u67E5\u770B\u4E0E\u5BFC\u51FA\uFF0C\u4E0D\u4F1A\u964D\u7EA7\u8986\u76D6\u539F\u7A3F\uFF1B\u8FD8\u9700\u5728\u6269\u5C55\u4E2D\u5FC3\u542F\u7528\u5BCC\u6587\u672C\u7F16\u8F91\u5668\u63D2\u4EF6\uFF09</span></label>
        <label class="field-label">\u6B63\u6587\u5B57\u53F7 <output data-pref-output="fontSize">${draft.fontSize}</output> px<input type="range" data-pref="fontSize" min="13" max="32" step="1" value="${draft.fontSize}"></label>
        <label class="field-label">\u884C\u95F4\u8DDD <output data-pref-output="lineHeight">${Number(draft.lineHeight).toFixed(2)}</output><input type="range" data-pref="lineHeight" min="1.3" max="2.8" step="0.05" value="${draft.lineHeight}"></label>
        <label class="field-label">\u5706\u89D2 <output data-pref-output="radius">${draft.radius}</output> px<input type="range" data-pref="radius" min="0" max="28" step="1" value="${draft.radius}"></label>
        <label class="field-label">\u754C\u9762\u8BED\u8A00<select data-pref="language"><option value="zh" ${draft.language !== "en" ? "selected" : ""}>\u7B80\u4F53\u4E2D\u6587</option><option value="en" ${draft.language === "en" ? "selected" : ""}>English\uFF08\u90E8\u5206\u754C\u9762\uFF09</option></select></label>
      </div></div>
      <div class="pref-section"><h3>\u81EA\u5B9A\u4E49\u989C\u8272</h3><div class="pref-colors">${prefColorRow("accent", "\u5F3A\u8C03\u8272")}${prefColorRow("bg", "\u80CC\u666F\u8272")}${prefColorRow("surface", "\u4FA7\u680F / \u9876\u680F\u5E95\u8272")}${prefColorRow("paper", "\u7EB8\u5F20 / \u7F16\u8F91\u5668\u5E95\u8272")}${prefColorRow("text", "\u6B63\u6587\u989C\u8272")}</div><p class="hint-text">\u989C\u8272\u652F\u6301\u4EFB\u610F CSS \u989C\u8272\u503C\uFF08\u5982 <code>#b55335</code>\u3001<code>rgb(...)</code>\uFF09\uFF1B\u7559\u7A7A\u8868\u793A\u6CBF\u7528\u4E3B\u9898\u9ED8\u8BA4\u503C\u3002</p></div>`;
  }
  if (tab === "layout") {
    const pluginLayouts = getPluginLayouts();
    const pluginLayoutSection = pluginLayouts.length ? `<div class="pref-section pref-plugin-layouts" id="pref-plugin-layouts"><h3>\u6269\u5C55\u5E03\u5C40\u65B9\u6848 <small>\u7531\u63D2\u4EF6\u63D0\u4F9B</small></h3><p class="hint-text">\u6BCF\u4E2A\u65B9\u6848\u662F\u4E00\u7EC4\u9884\u5148\u5199\u597D\u7684\u5916\u89C2\u3001\u6392\u7248\u4E0E\u680F\u4F4D\u504F\u597D\uFF1B\u5957\u7528\u540E\u4ECD\u53EF\u5728\u8FD9\u91CC\u7EE7\u7EED\u5FAE\u8C03\u3002\u8FDE\u7EED\u5957\u7528\u4E0D\u540C\u65B9\u6848\u65F6\uFF0C\u603B\u4F1A\u4EE5\u4F60\u6700\u521D\u7684\u539F\u5E03\u5C40\u4E3A\u57FA\u51C6\uFF0C\u4E0D\u4F1A\u4E00\u5C42\u5C42\u53E0\u52A0\u3002\u505C\u7528\u6216\u5378\u8F7D\u63D0\u4F9B\u65B9\u6848\u7684\u90A3\u4E2A\u63D2\u4EF6\u540E\uFF0C\u4F1A\u6062\u590D\u5957\u7528\u524D\u7684\u539F\u5E03\u5C40\uFF1B\u81EA\u5B9A\u4E49 CSS\u3001\u5FEB\u6377\u952E\u3001\u6B22\u8FCE\u9875\u4E0E\u300C\u6211\u7684\u4E3B\u9898\u65B9\u6848\u300D\u4E0D\u4F1A\u88AB\u6539\u5199\u3002</p><div class="pref-plugin-layout-grid">${pluginLayouts.map((layout) => {
      const current = draft.pluginLayout === layout.key;
      const prefs = layout.preferences || {};
      const previewStyle = `--demo-bg:${esc(prefs.bg || "var(--bg)")};--demo-paper:${esc(prefs.paper || "var(--paper)")};--demo-accent:${esc(prefs.accent || "var(--accent)")};--demo-text:${esc(prefs.text || "var(--text)")}`;
      return `<article class="pref-plugin-layout ${current ? "is-active" : ""}" data-plugin-layout="${esc(layout.key)}"><div class="pref-plugin-layout-preview" style="${previewStyle}" aria-hidden="true"><span class="pref-plugin-layout-bar"><i></i><i></i><i></i></span><span class="pref-plugin-layout-page"><b>${esc(layout.icon || "\u7FCE")}</b><i></i><i></i><i></i></span></div><div class="pref-plugin-layout-info"><div class="pref-plugin-layout-heading"><strong>${esc(layout.name)}</strong><small>${esc(layout.pluginName || layout.pluginId)}</small></div>${layout.description ? `<p>${esc(layout.description)}</p>` : ""}<div class="pref-plugin-layout-foot"><span class="pref-plugin-layout-tags">${prefs.fontSize ? `<em>${Number(prefs.fontSize)} px</em>` : ""}${prefs.panelPosition ? `<em>${prefs.panelPosition === "bottom" ? "\u5E95\u90E8\u62BD\u5C49" : prefs.panelPosition === "left" ? "\u5DE6\u4FA7\u8D34\u8FB9" : "\u53F3\u4FA7\u62BD\u5C49"}</em>` : ""}${typeof prefs.sidebarCollapsed === "boolean" ? `<em>${prefs.sidebarCollapsed ? "\u6536\u8D77\u4FA7\u680F" : "\u5C55\u5F00\u4FA7\u680F"}</em>` : ""}${Array.isArray(prefs.statusHidden) || Array.isArray(prefs.toolbarHidden) || Array.isArray(prefs.topbarHidden) ? "<em>\u7CBE\u7B80\u680F\u4F4D</em>" : ""}</span><button type="button" class="btn btn-sm ${current ? "btn-outline" : "btn-primary"}" data-pref-plugin-layout="${esc(layout.key)}" ${current ? "disabled" : ""}>${current ? "\u6B63\u5728\u4F7F\u7528" : "\u5957\u7528\u5E03\u5C40"}</button></div></div></article>`;
    }).join("")}</div>${draft.pluginLayout ? `<div class="pref-plugin-layout-status"><span>\u5F53\u524D\u5957\u7528\u4E86\u6269\u5C55\u5E03\u5C40<strong>${esc(getPluginLayout(draft.pluginLayout)?.name || draft.pluginLayout)}</strong>\u3002\u4FEE\u6539\u4E0B\u65B9\u4EFB\u610F\u5916\u89C2\u6216\u5E03\u5C40\u63A7\u4EF6\u4F1A\u9000\u51FA\u8BE5\u65B9\u6848\u7684\u81EA\u52A8\u56DE\u9000\u8DDF\u8E2A\uFF0C\u4F46\u4E0D\u4F1A\u6539\u52A8\u5DF2\u7ECF\u751F\u6548\u7684\u6837\u5F0F\u3002</span><button type="button" class="btn btn-outline btn-sm" data-pref-action="clear-plugin-layout">\u9000\u51FA\u6269\u5C55\u5E03\u5C40</button></div>` : ""}</div>` : "";
    return `${pluginLayoutSection}<div class="pref-section"><h3>\u4E00\u952E\u4E3B\u9898\u5305</h3><p class="hint-text">\u628A\u4E00\u5957\u914D\u8272\u4E0E\u6392\u7248\u98CE\u683C\u5957\u7528\u5230\u5F53\u524D\u8349\u7A3F\uFF0C\u4ECD\u53EF\u5728\u300C\u5916\u89C2\u300D\u91CC\u7EE7\u7EED\u5FAE\u8C03\u3002</p><div class="pref-preset-grid">${Object.entries(LAYOUT_PRESETS).map(([key, pack]) => `<button type="button" class="pref-preset-card" data-pref-layout-preset="${key}"><span class="pref-preset-swatch" style="background:${pack.bg};color:${pack.text};border-color:${pack.accent}"><i style="background:${pack.accent}"></i><b>\u7FCE</b><em>${esc(pack.name)}</em></span><small>${esc(pack.name)} \xB7 ${esc(THEMES[pack.theme])}</small></button>`).join("")}</div></div>
      <div class="pref-section"><h3>\u5DE5\u4F5C\u53F0\u5C3A\u5BF8</h3><div class="pref-grid">
        <label class="field-label">\u7F16\u8F91\u533A\u6700\u5927\u5BBD\u5EA6 <output data-pref-output="editorWidth">${draft.editorWidth}</output> px<input type="range" data-pref="editorWidth" min="560" max="1200" step="10" value="${draft.editorWidth}"></label>
        <label class="field-label">\u4FA7\u680F\u5BBD\u5EA6 <output data-pref-output="sidebarWidth">${draft.sidebarWidth}</output> px<input type="range" data-pref="sidebarWidth" min="230" max="400" step="2" value="${draft.sidebarWidth}"></label>
        <label class="field-label">\u6269\u5C55\u9762\u677F\u4F4D\u7F6E<select data-pref="panelPosition"><option value="right" ${draft.panelPosition !== "left" && draft.panelPosition !== "bottom" ? "selected" : ""}>\u53F3\u4FA7\u62BD\u5C49</option><option value="left" ${draft.panelPosition === "left" ? "selected" : ""}>\u5DE6\u4FA7\u8D34\u8FB9</option><option value="bottom" ${draft.panelPosition === "bottom" ? "selected" : ""}>\u5E95\u90E8\u62BD\u5C49</option></select></label>
        <label class="field-label">\u81EA\u52A8\u4FDD\u5B58\u7B49\u5F85 <output data-pref-output="autosaveDelay">${draft.autosaveDelay}</output> ms<input type="range" data-pref="autosaveDelay" min="300" max="5000" step="100" value="${draft.autosaveDelay}"></label>
      </div><label class="check-label pref-wide-check"><input type="checkbox" data-pref-bool="sidebarCollapsed" ${draft.sidebarCollapsed ? "checked" : ""}><span>\u9ED8\u8BA4\u6536\u8D77\u4FA7\u680F\uFF08\u4ECD\u53EF\u7528\u9876\u680F\u83DC\u5355\u6309\u94AE\u4E34\u65F6\u5C55\u5F00\uFF09</span></label></div>
      <div class="pref-section"><h3>\u9876\u680F\u6309\u94AE\uFF1A\u663E\u793A\u4E0E\u987A\u5E8F</h3><p class="pref-drag-hint"><span>\u283F</span> \u62D6\u52A8\u4EFB\u610F\u4E00\u884C\u8C03\u6574\u987A\u5E8F\uFF0C\u4E5F\u53EF\u7528 <kbd>\u2191</kbd> <kbd>\u2193</kbd> \u6309\u94AE\uFF1B\u62D6\u5230\u5DE5\u4F5C\u53F0\u8FB9\u7F18\u5373\u53EF\u8C03\u6574\u680F\u5BBD\u3002</p>${prefOrderList("topbar", draft)}</div>`;
  }
  if (tab === "toolbar") {
    return `<div class="pref-section"><h3>\u7F16\u8F91\u5668\u5DE5\u5177\u680F</h3><p class="hint-text">\u52FE\u9009\u7684\u6309\u94AE\u4F1A\u663E\u793A\u3002\u62D6\u52A8\u4EFB\u610F\u4E00\u884C\u5DE6\u4FA7\u624B\u67C4\u8C03\u6574\u987A\u5E8F\uFF0C\u4E5F\u53EF\u4EE5\u7528 \u2191 \u2193 \u6309\u94AE\u3002Markdown \u4E0E\u5BCC\u6587\u672C\u5171\u7528\u7684\u6309\u94AE\u4F1A\u5206\u522B\u6309\u5B83\u4EEC\u652F\u6301\u7684\u683C\u5F0F\u663E\u793A\u3002</p><p class="pref-drag-hint"><span>\u283F</span> \u6309\u4F4F\u62D6\u52A8\u6392\u5E8F\uFF0C\u677E\u5F00\u7ACB\u5373\u8BB0\u5165\u8349\u7A3F\u3002</p>${prefOrderList("toolbar", draft)}</div>
      <div class="pref-section"><h3>\u5E95\u90E8\u72B6\u6001\u680F</h3><p class="hint-text">\u52FE\u9009\u8981\u663E\u793A\u7684\u9879\u76EE\uFF0C\u62D6\u52A8\u540C\u4E00\u884C\u8C03\u6574\u5148\u540E\u987A\u5E8F\uFF1B\u72B6\u6001\u680F\u4F1A\u6309\u8FD9\u4E2A\u987A\u5E8F\u91CD\u65B0\u6392\u5E03\u3002</p><p class="pref-drag-hint"><span>\u283F</span> \u5B57\u6570\u3001\u540C\u6B65\u72B6\u6001\u4E0E\u547D\u4EE4\u5165\u53E3\u90FD\u53EF\u4EE5\u6392\u5E8F\u3002</p>${prefOrderList("status", draft)}<p class="hint-text">\u9690\u85CF\u53EA\u662F\u8BA9\u754C\u9762\u66F4\u5B89\u9759\uFF0C\u4E0D\u4F1A\u5173\u95ED\u5BF9\u5E94\u529F\u80FD\u6216\u5FEB\u6377\u952E\u3002</p></div>`;
  }
  if (tab === "shortcuts") {
    const pluginCommands = state.pluginHost?.getCommands?.() || [];
    return `<div class="pref-section"><h3>\u5FEB\u6377\u952E</h3><p class="hint-text">\u70B9\u8FDB\u8F93\u5165\u6846\u540E\u76F4\u63A5\u6309\u4E0B\u65B0\u7684\u7EC4\u5408\u952E\u5373\u53EF\u6539\u7ED1\uFF1B\u6309 Backspace \u6216 Delete \u6E05\u7A7A\u3002\u5EFA\u8BAE\u4FDD\u7559 Ctrl / Alt \u4FEE\u9970\u952E\uFF0C\u907F\u514D\u4E0E\u8F93\u5165\u6587\u5B57\u51B2\u7A81\u3002</p><div class="pref-shortcut-list">${SHORTCUT_ACTIONS.map(([key, label]) => `<label class="pref-shortcut-row"><span>${esc(L(label, { palette: "Open command palette", search: "Search all chapters", focus: "Toggle focus mode", extensions: "Open extensions", save: "Save current chapter", newChapter: "New chapter", newBook: "New book" }[key] || label))}</span><input type="text" readonly data-shortcut-input="${key}" value="${esc(draft.shortcuts[key] || "")}" placeholder="\u672A\u7ED1\u5B9A" aria-label="${esc(label)}\u5FEB\u6377\u952E"><button type="button" class="link-btn" data-pref-action="clear-shortcut" data-shortcut-key="${key}">\u6E05\u9664</button></label>`).join("")}</div><div class="pref-inline-actions"><button type="button" class="btn btn-outline btn-sm" data-pref-action="reset-shortcuts">\u6062\u590D\u9ED8\u8BA4\u5FEB\u6377\u952E</button></div></div>${pluginCommands.length ? `<div class="pref-section pref-shortcut-plugins"><h3>\u6269\u5C55\u547D\u4EE4\u5FEB\u6377\u952E</h3><p class="hint-text">\u8FD9\u4E9B\u547D\u4EE4\u7531\u5DF2\u542F\u7528\u7684\u63D2\u4EF6\u63D0\u4F9B\u3002\u7ED1\u5B9A\u4FDD\u5B58\u5728\u4F60\u7684\u4E2A\u4EBA\u504F\u597D\u91CC\uFF1B\u505C\u7528\u63D2\u4EF6\u540E\u5BF9\u5E94\u5FEB\u6377\u952E\u4E0D\u4F1A\u89E6\u53D1\uFF0C\u91CD\u65B0\u542F\u7528\u540E\u6062\u590D\u3002</p><div class="pref-shortcut-list">${pluginCommands.map((command) => {
      const own = Object.prototype.hasOwnProperty.call(draft.pluginShortcuts || {}, command.key);
      const combo = own ? draft.pluginShortcuts[command.key] : command.shortcut || "";
      return `<label class="pref-shortcut-row"><span>${esc(command.title || command.id)} <small class="pref-shortcut-owner">${esc(command.pluginName || command.pluginId)}</small></span><input type="text" readonly data-plugin-shortcut-input="${esc(command.key)}" value="${esc(combo)}" placeholder="${command.shortcut ? `\u9ED8\u8BA4 ${esc(command.shortcut)}` : "\u672A\u7ED1\u5B9A"}" aria-label="${esc(command.title || command.id)}\u5FEB\u6377\u952E"><button type="button" class="link-btn" data-pref-action="clear-plugin-shortcut" data-plugin-shortcut-key="${esc(command.key)}">\u6E05\u9664</button></label>`;
    }).join("")}</div></div>` : ""}`;
  }
  if (tab === "presets") {
    const list = draft.savedLayouts || [];
    return `<div class="pref-section"><h3>\u4FDD\u5B58\u5F53\u524D\u754C\u9762\u4E3A\u4E00\u5957\u65B9\u6848</h3><p class="hint-text">\u4E3B\u9898\u3001\u989C\u8272\u3001\u6392\u7248\u3001\u9876\u680F\u4E0E\u5DE5\u5177\u680F\u504F\u597D\u90FD\u4F1A\u4E00\u8D77\u4FDD\u5B58\uFF0C\u4E0D\u5305\u542B\u4E66\u7A3F\u5185\u5BB9\u4E0E\u81EA\u5B9A\u4E49 CSS\u3002</p><form class="pref-inline-form" id="pref-save-preset-form"><input id="pref-preset-name" type="text" maxlength="40" placeholder="\u65B9\u6848\u540D\u79F0\uFF0C\u4F8B\u5982\u300C\u6211\u7684\u591C\u8BFB\u6A21\u5F0F\u300D"><button type="submit" class="btn btn-primary btn-sm">\u4FDD\u5B58\u65B9\u6848</button></form></div>
      <div class="pref-section"><h3>\u6211\u7684\u4E3B\u9898\u65B9\u6848</h3>${list.length ? `<div class="pref-saved-list">${list.map((item, index) => `<div class="pref-saved-row"><div><strong>${esc(item.name || `\u65B9\u6848 ${index + 1}`)}</strong><small>${esc(THEMES[item.prefs?.theme] || "\u6D45\u8272")} \xB7 ${Number(item.prefs?.fontSize || 19)} px${item.prefs?.accent ? ` \xB7 ${esc(item.prefs.accent)}` : ""}</small></div><span class="pref-saved-actions"><button type="button" class="btn btn-outline btn-sm" data-pref-action="apply-saved" data-saved-index="${index}">\u5957\u7528</button><button type="button" class="link-btn danger" data-pref-action="delete-saved" data-saved-index="${index}">\u5220\u9664</button></span></div>`).join("")}</div>` : '<p class="empty-line">\u8FD8\u6CA1\u6709\u4FDD\u5B58\u7684\u65B9\u6848\u3002\u8C03\u6574\u597D\u754C\u9762\u540E\uFF0C\u5728\u4E0A\u65B9\u8D77\u4E2A\u540D\u5B57\u4FDD\u5B58\u5427\u3002</p>'}<p class="hint-text">\u65B9\u6848\u4FDD\u5B58\u5E76\u5E94\u7528\u540E\uFF0C\u53EF\u4EE5\u5728\u547D\u4EE4\u9762\u677F\uFF08Ctrl+K\uFF09\u641C\u7D22\u65B9\u6848\u540D\u4E00\u952E\u5207\u6362\uFF1B\u5957\u7528\u65B9\u6848\u4E0D\u4F1A\u8986\u76D6\u5F53\u524D\u81EA\u5B9A\u4E49 CSS\u3002\u65B9\u6848\u53EA\u5C5E\u4E8E\u4F60\u81EA\u5DF1\uFF0C\u4E0D\u4F1A\u5F71\u54CD\u5176\u4ED6\u6210\u5458\u3002</p></div>`;
  }
  if (tab === "welcome") {
    return `<div class="pref-section"><h3>\u6B22\u8FCE\u9875\u6587\u6848</h3><p class="hint-text">\u6CA1\u6709\u6253\u5F00\u7AE0\u8282\u65F6\uFF0C\u6B22\u8FCE\u9875\u4F1A\u5C55\u793A\u8FD9\u4E9B\u6587\u5B57\uFF1B\u6B22\u8FCE\u9875\u672C\u8EAB\u4E5F\u4F1A\u6839\u636E\u4F60\u7684\u4E66\u7A3F\u663E\u793A\u7EDF\u8BA1\u4E0E\u6700\u8FD1\u7AE0\u8282\u3002</p><label class="field-label">\u4E3B\u6807\u9898<input type="text" data-pref="welcomeTitle" value="${esc(draft.welcomeTitle)}" maxlength="80"></label><label class="field-label">\u526F\u6807\u9898<textarea data-pref="welcomeSubtitle" rows="3" maxlength="260">${esc(draft.welcomeSubtitle)}</textarea></label><label class="field-label">\u63D2\u753B\u65C1\u7684\u4E00\u884C\u5C0F\u5B57<input type="text" data-pref="welcomeNote" value="${esc(draft.welcomeNote)}" maxlength="80"></label><div class="pref-inline-actions"><button type="button" class="btn btn-outline btn-sm" data-pref-action="reset-welcome">\u6062\u590D\u9ED8\u8BA4\u6587\u6848</button></div></div>`;
  }
  if (tab === "css") {
    return `<div class="pref-section"><h3>\u81EA\u5B9A\u4E49 CSS</h3><p class="hint-text">\u4EC5\u4F5C\u7528\u4E8E\u4F60\u81EA\u5DF1\u7684\u6D4F\u89C8\u5668\u3002\u53EF\u4EE5\u8C03\u6574\u754C\u9762\u7EC6\u8282\uFF0C\u4E5F\u652F\u6301 <code>.editor-shell</code>\u3001<code>.editor-toolbar</code>\u3001<code>.paper-card</code> \u7B49\u7C7B\u540D\uFF1B\u4FDD\u5B58\u540E\u7ACB\u5373\u751F\u6548\u3002\u8BF7\u53EA\u7C98\u8D34\u4F60\u4FE1\u4EFB\u7684 CSS\u3002</p><textarea class="pref-css-input" data-pref="customCss" rows="13" maxlength="20000" spellcheck="false" placeholder="/* \u4F8B\u5982\uFF1A.paper-card { box-shadow: 0 10px 40px rgba(0,0,0,.08); } */">${esc(draft.customCss || "")}</textarea><p class="hint-text">\u5DF2\u8F93\u5165 <span id="pref-css-count">${(draft.customCss || "").length}</span> / 20000 \u5B57\u7B26\u3002\u9AD8\u7EA7 CSS \u4EC5\u5F71\u54CD\u663E\u793A\u5C42\uFF0C\u4E0D\u4F1A\u6539\u53D8\u4E66\u7A3F\u4E0E\u534F\u4F5C\u6570\u636E\u3002</p></div>`;
  }
  return "";
}
function openPreferencesModal(tab = "appearance") {
  let activeTab = PREF_TABS.some(([key]) => key === tab) ? tab : "appearance";
  let draft = mergePreferences(JSON.parse(JSON.stringify(state.prefs)));
  draftRef = { value: draft };
  let dragPref = null;
  const render = () => {
    draftRef.value = draft;
    openModal({
      title: "\u754C\u9762\u4E0E\u5FEB\u6377\u952E",
      wide: true,
      hideActions: true,
      body: `<div class="pref-shell"><div class="pref-tabs" role="tablist">${PREF_TABS.map(([key, label]) => `<button type="button" role="tab" class="pref-tab ${activeTab === key ? "is-active" : ""}" data-pref-tab="${key}" aria-selected="${activeTab === key}">${esc(label)}</button>`).join("")}</div><div class="pref-pane">${renderPreferencesPane(activeTab, draft)}</div><div class="pref-foot"><span class="hint-text">\u4FEE\u6539\u4F1A\u5728\u70B9\u51FB\u300C\u4FDD\u5B58\u5E76\u5E94\u7528\u300D\u540E\u5199\u5165\u4F60\u7684\u8D26\u53F7\u504F\u597D\u3002</span><span class="pref-foot-actions"><button type="button" class="btn btn-outline btn-sm" data-pref-action="reset-all">\u6062\u590D\u5168\u90E8\u9ED8\u8BA4</button><button type="button" class="btn btn-primary btn-sm" data-pref-action="save">\u4FDD\u5B58\u5E76\u5E94\u7528</button></span></div></div>`
    });
    const body = els.modalBody;
    body.onclick = async (event) => {
      const tabButton = event.target.closest("[data-pref-tab]");
      if (tabButton) {
        activeTab = tabButton.dataset.prefTab;
        render();
        return;
      }
      const themeButton = event.target.closest("[data-pref-theme]");
      if (themeButton) {
        draft.theme = themeButton.dataset.prefTheme;
        draft.themeFallback = draft.theme;
        draft.pluginTheme = "";
        render();
        return;
      }
      const pluginThemeButton = event.target.closest("[data-pref-plugin-theme]");
      if (pluginThemeButton) {
        const theme = getPluginTheme(pluginThemeButton.dataset.prefPluginTheme);
        if (theme) {
          if (!draft.pluginTheme && THEMES[draft.theme]) draft.themeFallback = draft.theme;
          draft.pluginTheme = theme.key;
          draft.theme = theme.mode || "light";
          render();
        }
        return;
      }
      const pluginLayoutButton = event.target.closest("[data-pref-plugin-layout]");
      if (pluginLayoutButton) {
        const layout = getPluginLayout(pluginLayoutButton.dataset.prefPluginLayout);
        if (layout) {
          const base = draft.pluginLayout && draft.pluginLayoutBase ? snapshotLayoutPreferences(draft.pluginLayoutBase) : snapshotLayoutPreferences(draft);
          Object.assign(draft, mergePreferences({ ...draft, ...base, ...layout.preferences, pluginLayout: layout.key, pluginLayoutBase: base }));
          render();
        }
        return;
      }
      const layoutPreset = event.target.closest("[data-pref-layout-preset]");
      if (layoutPreset) {
        const pack = LAYOUT_PRESETS[layoutPreset.dataset.prefLayoutPreset];
        if (pack) {
          const { name: _name, ...values } = pack;
          Object.assign(draft, values, { pluginLayout: "", pluginLayoutBase: null });
          render();
        }
        return;
      }
      const moveButton = event.target.closest("[data-pref-move]");
      if (moveButton) {
        const [listKey, key, direction] = moveButton.dataset.prefMove.split(":");
        const kind = Object.keys(PREF_ORDER_DEFS).find((name) => PREF_ORDER_DEFS[name].orderKey === listKey);
        const list = prefOrderKeys(kind, draft);
        moveInArray(list, key, Number(direction));
        draft[listKey] = list;
        if (draft.pluginLayout && PLUGIN_LAYOUT_FIELDS.includes(listKey)) {
          draft.pluginLayout = "";
          draft.pluginLayoutBase = null;
        }
        render();
        return;
      }
      const actionButton = event.target.closest("[data-pref-action]");
      if (!actionButton) return;
      const action = actionButton.dataset.prefAction;
      if (action === "clear-color") {
        draft[actionButton.dataset.colorKey] = "";
        render();
      } else if (action === "clear-shortcut") {
        draft.shortcuts[actionButton.dataset.shortcutKey] = "";
        render();
      } else if (action === "clear-plugin-shortcut") {
        draft.pluginShortcuts = draft.pluginShortcuts || {};
        draft.pluginShortcuts[actionButton.dataset.pluginShortcutKey] = "";
        render();
      } else if (action === "reset-shortcuts") {
        draft.shortcuts = { ...DEFAULT_SHORTCUTS };
        draft.pluginShortcuts = {};
        render();
      } else if (action === "reset-welcome") {
        const base = defaultPreferences();
        draft.welcomeTitle = base.welcomeTitle;
        draft.welcomeSubtitle = base.welcomeSubtitle;
        draft.welcomeNote = base.welcomeNote;
        render();
      } else if (action === "apply-saved") {
        const item = draft.savedLayouts[Number(actionButton.dataset.savedIndex)];
        if (item?.prefs) {
          const keep = draft.savedLayouts;
          const customCss = draft.customCss;
          Object.assign(draft, restoreSavedLayoutPrefs(draft, item));
          draft.savedLayouts = keep;
          draft.customCss = customCss;
          render();
        }
      } else if (action === "delete-saved") {
        draft.savedLayouts.splice(Number(actionButton.dataset.savedIndex), 1);
        render();
      } else if (action === "clear-plugin-layout") {
        const base = draft.pluginLayoutBase ? snapshotLayoutPreferences(draft.pluginLayoutBase) : {};
        Object.assign(draft, mergePreferences({ ...draft, ...base, pluginLayout: "", pluginLayoutBase: null }));
        render();
      } else if (action === "reset-all") {
        const keep = draft.savedLayouts || [];
        draft = mergePreferences(defaultPreferences());
        draft.savedLayouts = keep;
        activeTab = "appearance";
        render();
      } else if (action === "save") {
        busy(actionButton, true);
        let nextPrefs = mergePreferences(draft);
        if (nextPrefs.pluginLayout) {
          const layout = getPluginLayout(nextPrefs.pluginLayout);
          if (!layout || !nextPrefs.pluginLayoutBase || !sameLayoutPreferences(nextPrefs, expectedPluginLayoutPreferences(layout, nextPrefs.pluginLayoutBase))) {
            nextPrefs = mergePreferences({ ...nextPrefs, pluginLayout: "", pluginLayoutBase: null });
          }
        }
        const wasRichEnabled = state.prefs.richEditorEnabled !== false;
        const richPolicyChanged = wasRichEnabled !== (nextPrefs.richEditorEnabled !== false);
        if (richPolicyChanged && !nextPrefs.richEditorEnabled && state.chapter?.docType === "rich" && state.editorRuntime) {
          const saved = await saveCurrent({ silent: true }).catch(() => false);
          if (!saved) {
            notify("\u5F53\u524D\u5BCC\u6587\u672C\u7AE0\u8282\u5C1A\u672A\u4FDD\u5B58\u6210\u529F\uFF0C\u6682\u672A\u505C\u7528\u5BCC\u6587\u672C\u7F16\u8F91\u5668\u3002", { type: "error" });
            busy(actionButton, false);
            return;
          }
        }
        state.prefs = nextPrefs;
        state.prefsDirty = true;
        applyPreferences();
        renderWelcome();
        schedulePrefsSave.cancel();
        persistPreferencesNow().then(async () => {
          closeModal();
          notify("\u754C\u9762\u504F\u597D\u5DF2\u4FDD\u5B58\u5E76\u5E94\u7528\u3002");
          if (richPolicyChanged && state.activeChapterId && state.chapter?.docType === "rich") await openChapter(state.currentBookId, state.activeChapterId, { force: true });
        }).catch((error) => {
          notify(`\u754C\u9762\u504F\u597D\u6682\u672A\u4FDD\u5B58\uFF1A${getErrorMessage(error)}`, { type: "error" });
          schedulePrefsSave();
        }).finally(() => busy(actionButton, false));
      }
    };
    body.oninput = (event) => {
      const target = event.target;
      const key = target.dataset?.pref;
      if (key) {
        const value = target.type === "range" || target.type === "number" ? Number(target.value) : target.value;
        draft[key] = value;
        if (draft.pluginLayout && PLUGIN_LAYOUT_FIELDS.includes(key)) {
          draft.pluginLayout = "";
          draft.pluginLayoutBase = null;
        }
        if (target.type === "range" || target.type === "number") {
          const out = body.querySelector(`[data-pref-output="${key}"]`);
          if (out) out.textContent = key === "lineHeight" ? Number(value).toFixed(2) : String(value);
          const colorInput = body.querySelector(`[data-pref-color="${key}"]`);
          if (colorInput && /^#[0-9a-f]{6}$/i.test(String(value))) colorInput.value = value;
        }
        if (key === "customCss") {
          const count = body.querySelector("#pref-css-count");
          if (count) count.textContent = String(target.value.length);
        }
        if (key === "accent" || key === "bg" || key === "surface" || key === "paper" || key === "text") {
          const picker = body.querySelector(`[data-pref-color="${key}"]`);
          if (picker && /^#[0-9a-f]{6}$/i.test(String(value))) picker.value = value;
        }
        return;
      }
      const colorKey = target.dataset?.prefColor;
      if (colorKey) {
        draft[colorKey] = target.value;
        if (draft.pluginLayout) {
          draft.pluginLayout = "";
          draft.pluginLayoutBase = null;
        }
        const text = body.querySelector(`[data-pref="${colorKey}"]`);
        if (text) text.value = target.value;
        return;
      }
      const listKey = target.dataset?.prefList;
      if (listKey) {
        const next = new Set(draft[listKey] || []);
        if (target.checked) next.delete(target.value);
        else next.add(target.value);
        draft[listKey] = [...next];
        if (draft.pluginLayout && PLUGIN_LAYOUT_FIELDS.includes(listKey)) {
          draft.pluginLayout = "";
          draft.pluginLayoutBase = null;
        }
        return;
      }
      const boolKey = target.dataset?.prefBool;
      if (boolKey) {
        draft[boolKey] = target.checked;
        if (draft.pluginLayout && PLUGIN_LAYOUT_FIELDS.includes(boolKey)) {
          draft.pluginLayout = "";
          draft.pluginLayoutBase = null;
        }
      }
    };
    const finishPrefDrag = () => {
      if (!dragPref) return;
      dragPref = null;
      for (const node of body.querySelectorAll(".pref-order-row")) node.classList.remove("is-dragging", "is-drag-over-before", "is-drag-over-after");
    };
    body.ondragstart = (event) => {
      const row = event.target.closest?.("[data-pref-drag-row]");
      if (!row) return;
      dragPref = { kind: row.dataset.prefDragKind, key: row.dataset.prefDragKey };
      row.classList.add("is-dragging");
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = "move";
        try {
          event.dataTransfer.setData("text/plain", `${dragPref.kind}:${dragPref.key}`);
        } catch {
        }
      }
    };
    body.ondragover = (event) => {
      if (!dragPref) return;
      const row = event.target.closest?.("[data-pref-drag-row]");
      if (!row || row.dataset.prefDragKind !== dragPref.kind) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
      for (const node of body.querySelectorAll(".pref-order-row")) node.classList.remove("is-drag-over-before", "is-drag-over-after");
      if (row.dataset.prefDragKey === dragPref.key) return;
      const rect = row.getBoundingClientRect();
      row.classList.add(event.clientY > rect.top + rect.height / 2 ? "is-drag-over-after" : "is-drag-over-before");
    };
    body.ondrop = (event) => {
      if (!dragPref) return;
      const row = event.target.closest?.("[data-pref-drag-row]");
      if (!row || row.dataset.prefDragKind !== dragPref.kind) return;
      event.preventDefault();
      const { kind, key } = dragPref;
      const targetKey = row.dataset.prefDragKey;
      const def = PREF_ORDER_DEFS[kind];
      let list = prefOrderKeys(kind, draft);
      if (key !== targetKey && list.includes(key) && list.includes(targetKey)) {
        const rect = row.getBoundingClientRect();
        const after = event.clientY > rect.top + rect.height / 2;
        list = list.filter((item) => item !== key);
        const targetIndex = list.indexOf(targetKey);
        list.splice(targetIndex + (after ? 1 : 0), 0, key);
        draft[def.orderKey] = list;
        if (draft.pluginLayout && PLUGIN_LAYOUT_FIELDS.includes(def.orderKey)) {
          draft.pluginLayout = "";
          draft.pluginLayoutBase = null;
        }
      }
      finishPrefDrag();
      render();
    };
    body.ondragend = finishPrefDrag;
    body.onchange = () => {
      if (activeTab === "layout" && !draft.pluginLayout && state.prefs.pluginLayout) render();
    };
    body.onkeydown = (event) => {
      const input = event.target.closest("[data-shortcut-input],[data-plugin-shortcut-input]");
      if (!input) return;
      event.preventDefault();
      event.stopPropagation();
      const pluginKey = input.dataset.pluginShortcutInput;
      if (["Backspace", "Delete"].includes(event.key)) {
        if (pluginKey) {
          draft.pluginShortcuts = draft.pluginShortcuts || {};
          draft.pluginShortcuts[pluginKey] = "";
        } else draft.shortcuts[input.dataset.shortcutInput] = "";
        input.value = "";
        return;
      }
      const combo = comboFromEvent(event);
      if (!combo) return;
      if (pluginKey) {
        draft.pluginShortcuts = draft.pluginShortcuts || {};
        draft.pluginShortcuts[pluginKey] = combo;
      } else draft.shortcuts[input.dataset.shortcutInput] = combo;
      input.value = combo;
    };
    body.onsubmit = (event) => {
      if (event.target.id !== "pref-save-preset-form") return;
      event.preventDefault();
      const nameInput = body.querySelector("#pref-preset-name");
      const name = String(nameInput?.value || "").trim();
      if (!name) {
        notify("\u8BF7\u5148\u7ED9\u65B9\u6848\u8D77\u4E2A\u540D\u5B57\u3002", { type: "error" });
        nameInput?.focus();
        return;
      }
      const snapshot = JSON.parse(JSON.stringify(draft));
      delete snapshot.savedLayouts;
      delete snapshot.pluginLayout;
      delete snapshot.pluginLayoutBase;
      snapshot.customCss = "";
      draft.savedLayouts = [...draft.savedLayouts || [], { name: name.slice(0, 40), prefs: snapshot }];
      render();
      notify("\u65B9\u6848\u5DF2\u4FDD\u5B58\u5230\u5F53\u524D\u8349\u7A3F\uFF0C\u70B9\u51FB\u300C\u4FDD\u5B58\u5E76\u5E94\u7528\u300D\u540E\u751F\u6548\u3002", { duration: 2400 });
    };
  };
  render();
}
function comboFromEvent(event) {
  const raw = event.key;
  if (["Control", "Meta", "Alt", "Shift"].includes(raw)) return null;
  const parts = [];
  if (event.ctrlKey || event.metaKey) parts.push("Ctrl");
  if (event.altKey) parts.push("Alt");
  if (event.shiftKey) parts.push("Shift");
  let key = raw === " " ? "Space" : raw.length === 1 ? raw.toUpperCase() : raw;
  if (!key) return null;
  parts.push(key);
  return parts.join("+");
}
function eventMatchesShortcut(event, combo) {
  if (!combo) return false;
  const parts = String(combo).split("+");
  const key = parts[parts.length - 1];
  const mods = new Set(parts.slice(0, -1));
  if (Boolean(event.ctrlKey || event.metaKey) !== mods.has("Ctrl")) return false;
  if (Boolean(event.altKey) !== mods.has("Alt")) return false;
  if (Boolean(event.shiftKey) !== mods.has("Shift")) return false;
  const raw = event.key === " " ? "Space" : event.key.length === 1 ? event.key.toUpperCase() : event.key;
  return raw === key || raw.toLowerCase() === key.toLowerCase();
}
function describeSessionDevice(agent) {
  const ua = String(agent || "");
  if (!ua) return "\u672A\u77E5\u8BBE\u5907";
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\/|FxiOS\//.test(ua) ? "Firefox" : /Chrome\/|CriOS\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "";
  const system = /Android/.test(ua) ? "Android" : /iPhone|iPad|iPod/.test(ua) ? "iOS" : /Windows NT/.test(ua) ? "Windows" : /Mac OS X/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "";
  return [browser, system].filter(Boolean).join(" \xB7 ") || "\u5176\u4ED6\u6D4F\u89C8\u5668";
}
async function refreshAccountSessions() {
  const box = id("account-session-list");
  if (!box) return;
  try {
    const { sessions = [] } = await api.get("/api/auth/sessions");
    if (!id("account-session-list")) return;
    const others = sessions.filter((session) => !session.current).length;
    const summary = id("account-session-summary");
    if (summary) summary.textContent = `\u5F53\u524D\u8D26\u53F7\u5171\u6709 ${sessions.length} \u4E2A\u6709\u6548\u767B\u5F55${others ? `\uFF0C\u5176\u4E2D ${others} \u4E2A\u5728\u5176\u4ED6\u8BBE\u5907\u4E0A` : ""}\u3002\u9000\u51FA\u67D0\u4E2A\u8BBE\u5907\u540E\uFF0C\u5B83\u9700\u8981\u91CD\u65B0\u8F93\u5165\u5BC6\u7801\u3002`;
    const revokeOthersBtn = $('[data-account-action="revoke-others"]', els.modalBody);
    if (revokeOthersBtn) {
      revokeOthersBtn.disabled = others === 0;
      revokeOthersBtn.hidden = sessions.length === 0;
    }
    box.innerHTML = sessions.length ? sessions.map((session) => `<div class="account-session ${session.current ? "is-current" : ""}"><div class="account-session-main"><strong title="${esc(session.device || "")}">${esc(describeSessionDevice(session.device))}${session.current ? ' <span class="badge green">\u5F53\u524D\u8BBE\u5907</span>' : ""}</strong><small>\u6700\u8FD1\u6D3B\u52A8 ${esc(fmtDateTime(session.lastSeenAt))} \xB7 \u767B\u5F55\u4E8E ${esc(fmtDateTime(session.createdAt))} \xB7 \u6709\u6548\u81F3 ${esc(fmtDateTime(session.expiresAt))}</small></div>${session.current ? "" : `<button type="button" class="btn btn-outline btn-sm" data-account-session="${esc(session.id)}">\u9000\u51FA\u6B64\u8BBE\u5907</button>`}</div>`).join("") : '<p class="empty-line">\u6682\u65F6\u6CA1\u6709\u8BFB\u53D6\u5230\u6709\u6548\u7684\u767B\u5F55\u8BB0\u5F55\u3002</p>';
  } catch (error) {
    if (id("account-session-list")) box.innerHTML = `<p class="hint-text">\u6682\u65F6\u65E0\u6CD5\u8BFB\u53D6\u767B\u5F55\u8BBE\u5907\uFF1A${esc(getErrorMessage(error))}</p>`;
  }
}
function openAccountModal() {
  const multi = state.authMode === "multi";
  const user = state.user || {};
  openModal({
    title: "\u8D26\u53F7\u4E0E\u504F\u597D",
    wide: true,
    hideActions: true,
    body: `<div class="account-grid"><div class="account-card"><span class="user-avatar big">${esc([...user.displayName || user.username || "\u7FCE"][0])}</span><div><strong>${esc(user.displayName || user.username || "\u672C\u5730\u4F5C\u8005")}</strong><p class="hint-text">${multi ? `@${esc(user.username || "")} \xB7 ${user.role === "owner" ? "\u4E66\u4E3B / \u4E66\u623F\u4E3B\u4EBA" : user.role === "admin" ? "\u4E66\u623F\u7BA1\u7406\u5458" : "\u4E66\u623F\u6210\u5458"}` : "\u672C\u5730\u517C\u5BB9\u6A21\u5F0F \xB7 \u4E0D\u9700\u8981\u767B\u5F55"}</p></div></div>
      <div class="account-links"><button type="button" class="btn btn-outline btn-sm" data-account-action="preferences">\u754C\u9762\u4E0E\u6392\u7248</button><button type="button" class="btn btn-outline btn-sm" data-account-action="shortcuts">\u5FEB\u6377\u952E</button><button type="button" class="btn btn-outline btn-sm" data-account-action="about">\u5173\u4E8E\u7FCE \xB7 \u66F4\u65B0\u8BB0\u5F55</button>${multi ? "" : '<button type="button" class="btn btn-outline btn-sm" data-account-action="admin">\u7BA1\u7406\u672C\u5730\u4E66\u623F</button>'}</div>
      ${multi && deviceAccountsAvailable() ? '<section class="account-sessions"><div class="account-sessions-head"><div><h3>\u6B64\u8BBE\u5907\u8BB0\u4F4F\u7684\u8D26\u53F7</h3><p class="hint-text">\u5207\u6362\u524D\u4F1A\u5148\u4FDD\u5B58\u5F53\u524D\u7A3F\u4EF6\uFF1B\u5FD8\u8BB0\u5F53\u524D\u8D26\u53F7\u4E0D\u4F1A\u7ACB\u5373\u9000\u51FA\u3002</p></div><button class="btn btn-outline btn-sm" type="button" data-account-action="add">\u6DFB\u52A0\u8D26\u53F7</button></div><div id="modal-device-accounts" class="account-session-list" hidden></div></section>' : ""}
      ${multi ? `<form id="password-change-form" class="form-stack account-password"><h3>\u4FEE\u6539\u5BC6\u7801</h3><p class="hint-text">\u4FEE\u6539\u540E\uFF0C\u5176\u4ED6\u8BBE\u5907\u4E0A\u7684\u767B\u5F55\u4F1A\u5931\u6548\uFF0C\u5F53\u524D\u8BBE\u5907\u4FDD\u6301\u767B\u5F55\u3002</p><label class="field-label">\u5F53\u524D\u5BC6\u7801<input name="currentPassword" type="password" autocomplete="current-password" required></label><label class="field-label">\u65B0\u5BC6\u7801<input name="newPassword" type="password" autocomplete="new-password" required minlength="8" maxlength="128" placeholder="8\u2013128 \u4F4D"></label><div class="form-error" hidden></div><button type="submit" class="btn btn-primary btn-sm">\u66F4\u65B0\u5BC6\u7801</button></form>` : ""}
      ${multi ? `<section class="account-sessions" aria-labelledby="account-sessions-title"><div class="account-sessions-head"><div><h3 id="account-sessions-title">\u767B\u5F55\u4E0E\u8BBE\u5907</h3><p id="account-session-summary" class="hint-text">\u6B63\u5728\u8BFB\u53D6\u767B\u5F55\u8BB0\u5F55\u2026</p></div><button type="button" class="btn btn-outline btn-sm" data-account-action="revoke-others" disabled>\u9000\u51FA\u5176\u4ED6\u8BBE\u5907</button></div><div id="account-session-list" class="account-session-list" aria-live="polite"><p class="hint-text">\u6B63\u5728\u8BFB\u53D6\u767B\u5F55\u8BB0\u5F55\u2026</p></div></section>` : ""}
      <div class="account-foot">${multi ? '<button type="button" class="btn btn-danger-ghost btn-sm" data-account-action="logout">\u9000\u51FA\u767B\u5F55</button>' : ""}<span class="hint-text">\u8D26\u53F7\u8D44\u6599\u4E0E\u504F\u597D\u4FDD\u5B58\u5728 ${multi ? "\u4F60\u7684\u670D\u52A1\u5668" : "\u5F53\u524D\u8FDB\u7A0B"}\u3002</span></div></div>`
  });
  els.modalBody.onclick = async (event) => {
    if (await handleDeviceAccountClick(event, (message) => notify(message, { type: "error" }), id("modal-device-accounts"))) return;
    const sessionButton = event.target.closest("[data-account-session]");
    if (sessionButton) {
      busy(sessionButton, true);
      try {
        await api.delete(`/api/auth/sessions/${encodeURIComponent(sessionButton.dataset.accountSession)}`);
        notify("\u5DF2\u9000\u51FA\u8BE5\u8BBE\u5907\u4E0A\u7684\u767B\u5F55\u3002");
        await refreshAccountSessions();
      } catch (error) {
        notify(getErrorMessage(error), { type: "error" });
        busy(sessionButton, false);
      }
      return;
    }
    const button = event.target.closest("[data-account-action]");
    if (!button) return;
    const action = button.dataset.accountAction;
    if (action === "preferences") openPreferencesModal("appearance");
    else if (action === "shortcuts") openPreferencesModal("shortcuts");
    else if (action === "admin") openAdminModal();
    else if (action === "about") {
      closeModal();
      void releaseNotes.openHistory();
    } else if (action === "add") {
      openModal({ title: "\u6DFB\u52A0\u5E76\u5207\u6362\u8D26\u53F7", submitLabel: "\u767B\u5F55\u5E76\u5207\u6362", body: `<form class="form-stack"><label class="field-label">\u7528\u6237\u540D<input name="username" required maxlength="32" autocomplete="username"></label><label class="field-label">\u5BC6\u7801<input name="password" type="password" required maxlength="256" autocomplete="current-password"></label>${rememberAccountField()}<p class="hint-text">\u5982\u679C\u5E0C\u671B\u4E4B\u540E\u514D\u8F93\u5BC6\u7801\u5207\u56DE\u5F53\u524D\u8D26\u53F7\uFF0C\u8BF7\u5148\u786E\u8BA4\u5F53\u524D\u8D26\u53F7\u5DF2\u88AB\u8BB0\u4F4F\u3002</p><div class="form-error" hidden></div></form>`, onSubmit: async ({ form }) => {
        if (!form.reportValidity()) return false;
        const data = new FormData(form);
        await prepareAccountSwitch();
        await api.post("/api/auth/login", { username: data.get("username"), password: data.get("password"), remember: data.has("remember") });
        form.reset();
        reloadForAccount();
      } });
    } else if (action === "revoke-others") {
      confirmDialog({
        title: "\u9000\u51FA\u5176\u4ED6\u8BBE\u5907\uFF1F",
        message: "\u9664\u5F53\u524D\u8BBE\u5907\u5916\uFF0C\u5176\u4ED6\u6D4F\u89C8\u5668\u6216\u624B\u673A\u4E0A\u7684\u767B\u5F55\u90FD\u4F1A\u5931\u6548\uFF0C\u9700\u8981\u91CD\u65B0\u8F93\u5165\u5BC6\u7801\u3002",
        confirmLabel: "\u9000\u51FA\u5176\u4ED6\u8BBE\u5907",
        danger: true,
        onConfirm: async () => {
          try {
            const result = await api.delete("/api/auth/sessions");
            notify(result.revoked ? `\u5DF2\u9000\u51FA\u5176\u4ED6 ${result.revoked} \u4E2A\u8BBE\u5907\u3002` : "\u6CA1\u6709\u5176\u4ED6\u5DF2\u767B\u5F55\u7684\u8BBE\u5907\u3002");
            await refreshAccountSessions();
          } catch (error) {
            notify(getErrorMessage(error), { type: "error" });
          }
          return false;
        }
      });
    } else if (action === "logout") {
      closeModal();
      try {
        await saveCurrent({ silent: true }).catch(() => {
        });
        await api.post("/api/auth/logout", {});
        localStorage.removeItem("ling.lastPlace");
        location.reload();
      } catch (error) {
        notify(getErrorMessage(error), { type: "error" });
      }
    }
  };
  els.modalBody.onsubmit = async (event) => {
    if (event.target.id !== "password-change-form") return;
    event.preventDefault();
    const form = event.target;
    const button = $("button[type=submit]", form);
    busy(button, true);
    try {
      const data = formToObject(form);
      await api.post("/api/auth/change-password", { currentPassword: data.currentPassword, newPassword: data.newPassword });
      form.reset();
      notify("\u5BC6\u7801\u5DF2\u66F4\u65B0\u3002\u5176\u4ED6\u8BBE\u5907\u4E0A\u7684\u767B\u5F55\u5DF2\u9000\u51FA\u3002");
    } catch (error) {
      const box = $(".form-error", form);
      if (box) {
        box.textContent = getErrorMessage(error);
        box.hidden = false;
      }
      notify(getErrorMessage(error), { type: "error" });
    } finally {
      busy(button, false);
    }
  };
  if (multi) void refreshAccountSessions();
  if (multi && deviceAccountsAvailable()) void fillDeviceAccounts(id("modal-device-accounts"));
}
async function openSchemaSettings(pluginId, bookId = null) {
  const plugin = state.plugins.find((item) => item.id === pluginId && item.active);
  if (!plugin) return;
  const scopeBook = bookId || null;
  let data;
  try {
    data = await api.get(`/api/plugins/${encodeURIComponent(pluginId)}/settings${scopeBook ? `?bookId=${encodeURIComponent(scopeBook)}` : ""}`);
  } catch (error) {
    notify(getErrorMessage(error), { type: "error" });
    return;
  }
  if (!state.plugins.includes(plugin)) return;
  const fields = data.schema || [];
  const values = data.values || {};
  if (!fields.length) {
    openModal({ title: `${plugin.name} \xB7 \u8BBE\u7F6E`, pluginId, submitLabel: "", body: '<p class="empty-line">\u8FD9\u4E2A\u63D2\u4EF6\u6CA1\u6709\u58F0\u660E\u53EF\u914D\u7F6E\u9879\uFF0C\u4E5F\u6CA1\u6709\u63D0\u4F9B\u81EA\u5B9A\u4E49\u8BBE\u7F6E\u9875\u9762\u3002</p>' });
    return;
  }
  const currentBook = activeBook();
  const canUseBook = Boolean(currentBook);
  const body = `<p class="hint-text">${esc(plugin.name)} \u58F0\u660E\u4E86 ${fields.length} \u4E2A\u8BBE\u7F6E\u9879\u3002\u5E26\u300C\u7528\u6237\u300D\u6807\u8BB0\u7684\u53EA\u4FDD\u5B58\u4E3A\u4F60\u81EA\u5DF1\u7684\u504F\u597D\uFF1B\u5E26\u300C\u672C\u4E66\u300D\u6807\u8BB0\u7684\u6309\u5F53\u524D\u4E66\u7C4D\u5206\u522B\u4FDD\u5B58${isAdmin() ? "\uFF1B\u5E26\u300C\u5168\u5C40\u300D\u6807\u8BB0\u7684\u7531\u7BA1\u7406\u5458\u4FDD\u5B58\u5E76\u5BF9\u6240\u6709\u6210\u5458\u751F\u6548" : ""}\u3002</p>
    ${canUseBook ? `<label class="field-label pref-scope-select">\u8BBE\u7F6E\u4F5C\u7528\u57DF<select id="schema-scope"><option value="personal" ${scopeBook ? "" : "selected"}>\u6211\u7684\u4E2A\u4EBA\u8BBE\u7F6E${scopeBook ? "" : "\uFF08\u672C\u4E66\u4E13\u7528\u9879\u4F7F\u7528\u9ED8\u8BA4\u503C\uFF09"}</option><option value="book" ${scopeBook ? "selected" : ""}>\u300A${esc(currentBook.title || "\u5F53\u524D\u4E66\u7C4D")}\u300B\u7684\u4E66\u7C4D\u8BBE\u7F6E</option></select></label>` : ""}
    <div class="plugin-settings-form">${fields.map((field) => {
    if (field.scope === "global" && !isAdmin()) return "";
    const value = values[field.key] ?? field.default;
    const scopeLabel = field.scope === "book" ? "\u672C\u4E66" : field.scope === "global" ? "\u5168\u5C40" : "\u7528\u6237";
    const common = `data-settings-key="${esc(field.key)}" data-settings-type="${esc(field.type)}"`;
    let control = "";
    if (field.type === "boolean") control = `<label class="check-label"><input type="checkbox" ${common} ${value ? "checked" : ""}><span>${value ? "\u5F00\u542F" : "\u5173\u95ED"}</span></label>`;
    else if (field.type === "number") control = `<input type="number" ${common} value="${Number(value)}" min="${field.min}" max="${field.max}" step="${field.step}">`;
    else if (field.type === "select") control = `<select ${common}>${(field.options || []).map((option) => `<option value="${esc(option.value)}" ${String(option.value) === String(value) ? "selected" : ""}>${esc(option.label || option.value)}</option>`).join("")}</select>`;
    else if (field.type === "textarea") control = `<textarea ${common} rows="3" maxlength="${field.maxLength || 4e3}" placeholder="${esc(field.placeholder || "")}">${esc(value ?? "")}</textarea>`;
    else control = `<input type="text" ${common} value="${esc(value ?? "")}" maxlength="${field.maxLength || 200}" placeholder="${esc(field.placeholder || "")}">`;
    return `<div class="schema-field ${field.scope === "book" && !scopeBook ? "is-book-only" : ""}"><div class="schema-field-head"><label class="field-label">${esc(field.label || field.key)} <span class="plugin-cap">${scopeLabel}</span></label></div>${control}<p class="hint-text">${esc(field.description || "")}${field.scope === "book" && !scopeBook ? "\uFF08\u9009\u62E9\u4E86\u300C\u672C\u4E66\u8BBE\u7F6E\u300D\u540E\u751F\u6548\uFF09" : ""}</p></div>`;
  }).join("")}</div><p class="hint-text">\u4FDD\u5B58\u540E\u5199\u5165\u5BF9\u5E94\u4F5C\u7528\u57DF\uFF1B\u90E8\u5206\u63D2\u4EF6\u9700\u8981\u56DE\u5230\u6269\u5C55\u4E2D\u5FC3\u91CD\u65B0\u52A0\u8F7D\u6216\u91CD\u65B0\u6253\u5F00\u9762\u677F\u540E\u624D\u4F1A\u8BFB\u53D6\u65B0\u8BBE\u7F6E\u3002</p>`;
  openModal({
    title: `${plugin.name} \xB7 \u8BBE\u7F6E`,
    pluginId,
    wide: true,
    body,
    submitLabel: "\u4FDD\u5B58\u8BBE\u7F6E",
    onSubmit: async () => {
      const out = {};
      let useBook = scopeBook;
      const scopeSelect2 = id("schema-scope");
      if (scopeSelect2) useBook = scopeSelect2.value === "book" ? currentBook.id : null;
      for (const field of fields) {
        if (field.scope === "book" && !useBook) continue;
        if (field.scope === "global" && !isAdmin()) continue;
        const input = els.modalBody.querySelector(`[data-settings-key="${CSS.escape(field.key)}"]`);
        if (!input) continue;
        if (field.type === "boolean") out[field.key] = input.checked;
        else if (field.type === "number") out[field.key] = Number(input.value);
        else if (field.type === "select") out[field.key] = input.value;
        else out[field.key] = input.value;
      }
      const result = await api.put(`/api/plugins/${encodeURIComponent(pluginId)}/settings`, { values: out, bookId: useBook });
      notify(`${plugin.name} \u7684\u8BBE\u7F6E\u5DF2\u4FDD\u5B58\u3002`);
      if (state.drawerOpen) {
        renderDrawer();
      }
      return result;
    }
  });
  const scopeSelect = id("schema-scope");
  if (scopeSelect) scopeSelect.addEventListener("change", () => {
    openSchemaSettings(pluginId, scopeSelect.value === "book" ? currentBook.id : null);
  });
  for (const input of els.modalBody.querySelectorAll('[data-settings-type="boolean"]')) {
    input.addEventListener("change", () => {
      const label = input.closest("label")?.querySelector("span");
      if (label) label.textContent = input.checked ? "\u5F00\u542F" : "\u5173\u95ED";
    });
  }
}
var adminUiInstance = null;
function adminUi() {
  return adminUiInstance ||= createAdminUi({
    api,
    state,
    els,
    id,
    $,
    esc,
    busy,
    notify,
    getErrorMessage,
    fmtDateTime,
    bookroomRoleLabel,
    isAdmin,
    canManageBookroom,
    openModal,
    closeModal,
    confirmDialog,
    setModalError,
    formToObject,
    hardReloadLibrary
  });
}
function openAdminModal(tab = "users") {
  return adminUi().openAdminModal(tab);
}
var MOBILE_VIEWPORT_QUERY = "(max-width: 900px)";
var viewportSyncFrame = 0;
var revealCaretTimer = 0;
var lastViewportSignature = "";
function isMobileViewport() {
  return window.matchMedia(MOBILE_VIEWPORT_QUERY).matches;
}
function revealEditorCaret() {
  revealCaretTimer = 0;
  if (!isMobileViewport()) return;
  const focused = document.activeElement;
  if (!focused || focused === document.body) return;
  try {
    if (els.editor?.contains(focused)) {
      state.editorRuntime?.ensureCaretVisible?.();
      return;
    }
    if (focused.matches?.('input, textarea, select, [contenteditable="true"]')) {
      focused.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  } catch {
  }
}
function scheduleRevealCaret(delay = 70) {
  if (!isMobileViewport()) return;
  clearTimeout(revealCaretTimer);
  revealCaretTimer = setTimeout(() => {
    revealCaretTimer = 0;
    requestAnimationFrame(revealEditorCaret);
  }, delay);
}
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
    const signature = `${visibleHeight}|${keyboardOpen ? keyboardInset : 0}|${mobile ? "mobile" : "desktop"}`;
    if (signature === lastViewportSignature) return;
    lastViewportSignature = signature;
    const rootStyle = document.documentElement.style;
    rootStyle.setProperty("--app-height", `${visibleHeight}px`);
    rootStyle.setProperty("--keyboard-height", `${keyboardOpen ? keyboardInset : 0}px`);
    document.documentElement.classList.toggle("keyboard-open", keyboardOpen);
    if (mobile) scheduleRevealCaret(40);
  });
}
function bindViewportAdapter() {
  if (state.extra.viewportBound) return;
  state.extra.viewportBound = true;
  window.addEventListener("resize", syncViewportMetrics, { passive: true });
  window.addEventListener("orientationchange", () => setTimeout(syncViewportMetrics, 120), { passive: true });
  window.visualViewport?.addEventListener("resize", syncViewportMetrics, { passive: true });
  window.visualViewport?.addEventListener("scroll", syncViewportMetrics, { passive: true });
  document.addEventListener("focusin", (event) => {
    if (!isMobileViewport()) return;
    const target = event.target;
    if (target?.closest?.(".editor-mount .cm-content, .editor-mount .ProseMirror")) scheduleRevealCaret(100);
  });
  syncViewportMetrics();
}
function toggleSidebar(force) {
  if (isMobileViewport()) {
    const open = force === void 0 ? !state.sidebarOpen : Boolean(force);
    if (open && state.outlineOpen) {
      state.outlineOpen = false;
      if (els.outlinePanel) els.outlinePanel.hidden = true;
    }
    state.sidebarOpen = open;
    if (els.mobileScrim) els.mobileScrim.hidden = !open;
    applyPreferences();
  } else {
    state.sidebarOpen = false;
    if (els.mobileScrim) els.mobileScrim.hidden = true;
    const collapsed = force === void 0 ? !state.prefs.sidebarCollapsed : !force;
    commitPreferences({ sidebarCollapsed: collapsed });
  }
}
function toggleFocus(force) {
  const want = force === void 0 ? !state.focusMode : Boolean(force);
  if (want === state.focusMode) return;
  state.focusMode = want;
  if (want) {
    closeContextMenu();
    awaitSafe(closeDrawer());
    closePalette({ restoreFocus: false });
  }
  applyPreferences();
  updateChrome();
  const button = id("focus-btn");
  if (button) button.setAttribute("aria-pressed", String(want));
  if (want && state.editorRuntime?.focus) {
    try {
      state.editorRuntime.focus();
    } catch {
    }
  }
}
var typewriterFrame = 0;
function scheduleTypewriterCenter() {
  if (!state.typewriterMode || typewriterFrame || !state.editorRuntime?.centerCaretInViewport) return;
  typewriterFrame = requestAnimationFrame(() => {
    typewriterFrame = 0;
    if (state.typewriterMode) state.editorRuntime?.centerCaretInViewport?.();
  });
}
function toggleTypewriterMode(force) {
  const want = force === void 0 ? !state.typewriterMode : Boolean(force);
  state.typewriterMode = want;
  try {
    localStorage.setItem("ling.typewriterMode", want ? "1" : "0");
  } catch {
  }
  els.appView?.classList.toggle("typewriter-mode", want);
  if (want) scheduleTypewriterCenter();
  notify(want ? "\u5DF2\u5F00\u542F\u6253\u5B57\u673A\u6A21\u5F0F\uFF1A\u8F93\u5165\u65F6\u5149\u6807\u884C\u5C06\u81EA\u52A8\u4FDD\u6301\u5C45\u4E2D\u3002" : "\u5DF2\u5173\u95ED\u6253\u5B57\u673A\u6A21\u5F0F\u3002", { duration: 2200 });
}
function awaitSafe(value) {
  if (value && typeof value.catch === "function") value.catch((error) => console.error(error));
}
function cycleTheme() {
  const available = [...Object.entries(THEMES).map(([key, name]) => ({ key, name, mode: key, pluginTheme: "" })), ...(state.pluginHost?.getThemes?.() || []).map((theme) => ({ key: theme.key, name: theme.name, mode: theme.mode || "light", pluginTheme: theme.key }))];
  const current = available.findIndex((item) => item.pluginTheme ? state.prefs.pluginTheme === item.key : !state.prefs.pluginTheme && state.prefs.theme === item.key);
  const next = available[(current + 1 + available.length) % available.length];
  const themeFallback = next.pluginTheme ? !state.prefs.pluginTheme && THEMES[state.prefs.theme] ? state.prefs.theme : state.prefs.themeFallback : next.mode;
  commitPreferences({ theme: next.mode, pluginTheme: next.pluginTheme, themeFallback });
  notify(`\u5DF2\u5207\u6362\u5230${next.name}\u4E3B\u9898\u3002`, { duration: 1800 });
}
function logoutSession() {
  confirmDialog({
    title: "\u9000\u51FA\u767B\u5F55\uFF1F",
    message: "\u672C\u5730\u4E66\u7A3F\u4ECD\u4FDD\u5B58\u5728\u670D\u52A1\u5668\u4E0A\u3002\u4E0B\u6B21\u767B\u5F55\u540E\u53EF\u4EE5\u7EE7\u7EED\u5199\u3002",
    confirmLabel: "\u9000\u51FA\u767B\u5F55",
    danger: true,
    onConfirm: async () => {
      try {
        await saveCurrent({ silent: true }).catch(() => {
        });
        if (state.prefsDirty) await persistPreferencesNow().catch(() => {
        });
        await api.post("/api/auth/logout", {});
      } catch (error) {
        notify(getErrorMessage(error), { type: "error" });
        return false;
      }
      localStorage.removeItem("ling.lastPlace");
      state.eventSource?.close();
      location.reload();
      return false;
    }
  });
}
async function createChapter(bookId, input = {}) {
  if (!bookId) throw new Error("\u8BF7\u5148\u9009\u62E9\u4E00\u672C\u4E66\u3002");
  const payload = { title: String(input?.title || "\u672A\u547D\u540D\u7AE0\u8282").trim() || "\u672A\u547D\u540D\u7AE0\u8282", docType: ["plain", "markdown", "rich"].includes(input?.docType) ? input.docType : "markdown" };
  if (input?.volumeId) payload.volumeId = input.volumeId;
  if (Array.isArray(input?.tags)) payload.tags = input.tags;
  if (typeof input?.content === "string") payload.content = input.content;
  const result = await api.post(`/api/books/${encodeURIComponent(bookId)}/chapters`, payload);
  await waitForCollaborationReady();
  await refreshLibrary({ bookId, chapterId: result.chapter.id });
  notify(`\u5DF2\u65B0\u5EFA\u300A${result.chapter.title || payload.title}\u300B\u3002`);
  return result.chapter;
}
function runShortcutAction(action) {
  switch (action) {
    case "palette":
      openPalette();
      break;
    case "search":
      openSearch();
      break;
    case "focus":
      toggleFocus();
      break;
    case "extensions":
      openDrawer("tools");
      break;
    case "save":
      saveCurrent().catch((error) => notify(getErrorMessage(error), { type: "error" }));
      break;
    case "newChapter":
      if (activeBook()) openChapterForm({ bookId: state.currentBookId || activeBook().id });
      else openBookForm();
      break;
    case "newBook":
      openBookForm();
      break;
    default:
      break;
  }
}
function paletteCatalog() {
  const key = (name) => state.prefs.shortcuts?.[name] || "";
  const items = [
    { id: "search", title: "\u5168\u6587\u641C\u7D22", hint: key("search") || "\u8DE8\u7AE0\u8282\u3001\u6807\u7B7E\u4E0E\u5927\u7EB2", keywords: "search find \u641C\u7D22 \u67E5\u627E \u66FF\u6362 \u5168\u6587", run: () => runShortcutAction("search") },
    { id: "new-book", title: "\u65B0\u5EFA\u4E00\u672C\u4E66", hint: key("newBook"), keywords: "new book create \u4E66 \u65B0\u5EFA \u521B\u5EFA", run: () => runShortcutAction("newBook") },
    ...state.authMode === "local" ? [{ id: "snapshot-sync", title: "\u7F51\u76D8\u540C\u6B65 \xB7 \u5355\u4E66\u5FEB\u7167", keywords: "\u4E91\u540C\u6B65 \u6536\u53D1 \u5BFC\u5165 \u5BFC\u51FA sync", run: () => openSnapshotSync() }] : [],
    { id: "new-chapter", title: "\u65B0\u5EFA\u7AE0\u8282", hint: key("newChapter"), keywords: "new chapter \u7AE0\u8282 \u65B0\u5EFA \u521B\u5EFA", run: () => runShortcutAction("newChapter") },
    { id: "import-manuscript", title: "\u5BFC\u5165\u6587\u7A3F\uFF08TXT / Markdown \u81EA\u52A8\u5206\u7AE0\uFF09", keywords: "import txt markdown split chapter \u5BFC\u5165 \u5206\u7AE0 \u6587\u7A3F \u6279\u91CF", run: () => {
      const book = activeBook();
      if (!book) {
        notify("\u5148\u65B0\u5EFA\u6216\u6253\u5F00\u4E00\u672C\u4E66\u3002");
        return;
      }
      if (!["owner", "editor"].includes(book.role)) {
        notify("\u53EA\u6709\u4E66\u4E3B\u548C\u7F16\u8F91\u8005\u53EF\u4EE5\u5BFC\u5165\u6587\u7A3F\u3002", { type: "error" });
        return;
      }
      openImportManuscriptModal(book.id);
    } },
    { id: "typeset-chinese", title: "\u4E2D\u6587\u4E00\u952E\u6392\u7248\uFF08\u5F53\u524D\u7AE0\u8282\uFF09", keywords: "typeset format indent punctuation \u6392\u7248 \u7F29\u8FDB \u6807\u70B9 \u7A7A\u884C \u6574\u7406", run: () => openTypesetModal() },
    { id: "typewriter-mode", title: state.typewriterMode ? "\u5173\u95ED\u6253\u5B57\u673A\u6A21\u5F0F" : "\u5F00\u542F\u6253\u5B57\u673A\u6A21\u5F0F\uFF08\u5149\u6807\u5C45\u4E2D\uFF09", hint: state.typewriterMode ? "\u5DF2\u5F00\u542F" : "\u672A\u5F00\u542F", keywords: "typewriter center scroll \u6253\u5B57\u673A \u5C45\u4E2D \u6EDA\u52A8 \u4E13\u6CE8", run: () => toggleTypewriterMode() },
    { id: "new-volume", title: "\u65B0\u5EFA\u5206\u5377", keywords: "volume \u5206\u5377 \u65B0\u5EFA \u521B\u5EFA", run: () => {
      const book = activeBook();
      if (!book) {
        notify("\u5148\u65B0\u5EFA\u4E00\u672C\u4E66\u3002");
        return;
      }
      if (!["owner", "editor"].includes(book.role)) {
        notify("\u53EA\u6709\u4E66\u4E3B\u548C\u7F16\u8F91\u8005\u53EF\u4EE5\u65B0\u5EFA\u5206\u5377\u3002", { type: "error" });
        return;
      }
      openVolumeForm(book.id);
    } },
    { id: "outline", title: "\u5927\u7EB2\u4E0E\u5361\u7247", keywords: "outline card \u5927\u7EB2 \u5361\u7247 \u6897\u6982", run: () => toggleOutlinePanel() },
    { id: "theme", title: "\u5207\u6362\u4E3B\u9898", keywords: "theme \u4E3B\u9898 \u6D45\u8272 \u6DF1\u8272 \u6696\u7EB8 \u9AD8\u5BF9\u6BD4", run: () => cycleTheme() },
    { id: "preferences", title: "\u754C\u9762\u4E0E\u6392\u7248\u8BBE\u7F6E", keywords: "ui layout appearance \u8BBE\u7F6E \u5E03\u5C40 \u5916\u89C2 \u6392\u7248 \u5B57\u4F53", run: () => openPreferencesModal("appearance") },
    ...(state.prefs.savedLayouts || []).map((item, index) => ({
      id: `saved-layout-${index}`,
      title: `\u5207\u6362\u754C\u9762\u65B9\u6848\uFF1A${item?.name || `\u65B9\u6848 ${index + 1}`}`,
      hint: "\u5FEB\u901F\u5957\u7528",
      keywords: `layout theme preset \u65B9\u6848 \u4E3B\u9898 \u5E03\u5C40 \u9884\u8BBE \u5FEB\u901F\u5207\u6362 ${item?.name || ""}`,
      run: () => activateSavedLayout(index)
    })),
    ...getPluginLayouts().map((layout) => ({
      id: `plugin-layout-${layout.key}`,
      title: `\u5957\u7528\u6269\u5C55\u5E03\u5C40\uFF1A${layout.name}`,
      hint: layout.pluginName || layout.pluginId,
      kind: "\u63D2\u4EF6",
      keywords: `layout theme plugin \u6269\u5C55 \u5E03\u5C40 \u4E3B\u9898 \u63D2\u4EF6 \u5916\u89C2 \u6392\u7248 ${layout.name || ""} ${layout.description || ""} ${layout.pluginName || ""}`,
      run: () => activatePluginLayout(layout.key)
    })),
    { id: "shortcuts", title: "\u67E5\u770B\u5FEB\u6377\u952E", keywords: "shortcut keyboard \u5FEB\u6377\u952E \u952E\u76D8", run: () => openPreferencesModal("shortcuts") },
    { id: "members", title: "\u6210\u5458\u4E0E\u6743\u9650", keywords: "member share invite \u6210\u5458 \u6743\u9650 \u9080\u8BF7 \u5206\u4EAB", run: () => {
      if (!activeBook()) {
        notify("\u5148\u6253\u5F00\u4E00\u672C\u4E66\u3002");
        return;
      }
      openMembersModal(state.currentBookId);
    } },
    { id: "history", title: "\u5F53\u524D\u7AE0\u8282\u7684\u5386\u53F2\u7248\u672C", keywords: "history version \u5386\u53F2 \u7248\u672C \u5FEB\u7167 \u6062\u590D", run: () => {
      if (!state.chapter) {
        notify("\u5148\u6253\u5F00\u4E00\u4E2A\u7AE0\u8282\u3002");
        return;
      }
      if (!canEdit()) {
        notify("\u5F53\u524D\u89D2\u8272\u4E3A\u53EA\u8BFB\uFF0C\u4E0D\u80FD\u6062\u590D\u5386\u53F2\u7248\u672C\u3002", { type: "error" });
        return;
      }
      openHistoryModal(state.activeChapterId);
    } },
    { id: "trash", title: "\u6253\u5F00\u56DE\u6536\u7AD9", keywords: "trash recover \u56DE\u6536\u7AD9 \u6062\u590D \u5220\u9664", run: () => openTrashModal() },
    { id: "extensions", title: "\u6253\u5F00\u6269\u5C55\u4E2D\u5FC3", hint: key("extensions"), keywords: "plugin extension tools \u63D2\u4EF6 \u6269\u5C55 \u5DE5\u5177 \u756A\u8304\u949F", run: () => runShortcutAction("extensions") },
    { id: "reload-plugins", title: "\u91CD\u65B0\u52A0\u8F7D\u63D2\u4EF6", keywords: "plugin reload \u63D2\u4EF6 \u91CD\u8F7D \u5237\u65B0", run: () => reloadPlugins() },
    { id: "account", title: "\u8D26\u53F7\u4E0E\u504F\u597D", keywords: "account password preference \u8D26\u53F7 \u504F\u597D \u5BC6\u7801 \u9000\u51FA", run: () => openAccountModal() }
  ];
  if (isAdmin()) items.push({ id: "admin", title: "\u7BA1\u7406\u63A7\u5236\u53F0", keywords: "admin backup invite user \u7BA1\u7406 \u5907\u4EFD \u6062\u590D \u9080\u8BF7 \u7528\u6237", run: () => openAdminModal() });
  if (state.user?.role === "owner") items.push({ id: "import-library", title: "\u4ECE JSON \u6587\u4EF6\u5BFC\u5165\u6574\u5E93", keywords: "import backup json \u5BFC\u5165 \u8FC1\u79FB", run: () => {
    els.fileInput.value = "";
    els.fileInput.click();
  } });
  if (state.authMode === "multi") items.push({ id: "logout", title: "\u9000\u51FA\u767B\u5F55", keywords: "logout sign out \u9000\u51FA \u6CE8\u9500", run: () => logoutSession() });
  for (const command of state.pluginHost?.getCommands?.() || []) {
    if (!command || !command.pluginId || !command.id) continue;
    const pluginPrefs = state.prefs.pluginShortcuts || {};
    const shortcut = Object.prototype.hasOwnProperty.call(pluginPrefs, command.key) ? pluginPrefs[command.key] : command.shortcut;
    items.push({
      id: `plugin-${command.pluginId}-${command.id}`,
      title: command.title || command.id,
      hint: shortcut || command.hint || command.pluginName || "",
      keywords: `${command.keywords || ""} ${command.pluginName || ""}`,
      kind: "\u63D2\u4EF6",
      run: () => command.run({ event: null, app: pluginAppFacade(), plugin: command.pluginId })
    });
  }
  return items.map((item) => ({ ...item, kind: item.kind || "\u5185\u7F6E" }));
}
function renderPalette(query = "") {
  state.paletteQuery = String(query || "");
  const needle = state.paletteQuery.trim().toLowerCase();
  const words = needle.split(/\s+/).filter(Boolean);
  const all = paletteCatalog();
  const filtered = all.map((item, order) => {
    const hay = `${item.title} ${item.hint || ""} ${item.keywords || ""} ${item.kind || ""}`.toLowerCase();
    const score = !needle ? order : words.every((word) => hay.includes(word)) ? item.title.toLowerCase().startsWith(needle) ? 0 : item.title.toLowerCase().includes(needle) ? 1 : 2 : -1;
    return { item, score, order };
  }).filter((row) => row.score >= 0).sort((a, b) => a.score - b.score || a.order - b.order).map((row) => row.item);
  state.paletteItems = filtered;
  if (state.paletteIndex >= filtered.length) state.paletteIndex = Math.max(0, filtered.length - 1);
  if (state.paletteIndex < 0) state.paletteIndex = 0;
  if (els.paletteCount) els.paletteCount.textContent = `${filtered.length} \u9879`;
  if (!filtered.length) {
    els.paletteList.innerHTML = '<div class="palette-empty">\u6CA1\u6709\u627E\u5230\u5339\u914D\u7684\u547D\u4EE4\uFF0C\u6362\u4E2A\u5173\u952E\u8BCD\u8BD5\u8BD5\u3002</div>';
    return;
  }
  els.paletteList.innerHTML = filtered.map((item, index) => `<button class="palette-item${index === state.paletteIndex ? " is-active" : ""}" type="button" role="option" aria-selected="${index === state.paletteIndex ? "true" : "false"}" data-palette-index="${index}"><span class="pi-title">${esc(item.title)}</span>${item.hint ? `<span class="pi-hint">${esc(item.hint)}</span>` : ""}<span class="pi-kind">${esc(item.kind || "")}</span></button>`).join("");
  const active = els.paletteList.querySelector(".palette-item.is-active");
  if (active && typeof active.scrollIntoView === "function") active.scrollIntoView({ block: "nearest" });
}
function openPalette(initial = "") {
  if (!state.user) return;
  if (!state.paletteOpen) {
    if (state.drawerOpen) closeDrawer();
    closeContextMenu();
    state.extra.paletteReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    state.paletteOpen = true;
    state.paletteIndex = 0;
    state.paletteQuery = "";
    if (els.paletteMask) els.paletteMask.hidden = false;
    if (els.palette) els.palette.hidden = false;
    els.paletteInput.value = initial || "";
    renderPalette(els.paletteInput.value);
    requestAnimationFrame(() => {
      if (state.paletteOpen) {
        els.paletteInput.focus();
        els.paletteInput.select();
      }
    });
  } else {
    if (typeof initial === "string" && initial) els.paletteInput.value = initial;
    renderPalette(els.paletteInput.value);
  }
}
function closePalette(options = {}) {
  if (!state.paletteOpen) return;
  state.paletteOpen = false;
  if (els.palette) els.palette.hidden = true;
  if (els.paletteMask) els.paletteMask.hidden = true;
  if (els.paletteList) els.paletteList.innerHTML = "";
  const target = state.extra.paletteReturnFocus;
  state.extra.paletteReturnFocus = null;
  if (options.restoreFocus !== false && target?.isConnected) {
    try {
      target.focus({ preventScroll: true });
    } catch {
    }
  }
}
function movePaletteSelection(delta) {
  if (!state.paletteItems.length) return;
  state.paletteIndex = (state.paletteIndex + delta + state.paletteItems.length) % state.paletteItems.length;
  renderPalette(state.paletteQuery);
}
async function runPaletteItem(index) {
  const item = state.paletteItems[index];
  if (!item) return;
  closePalette({ restoreFocus: false });
  try {
    await item.run();
  } catch (error) {
    console.error(error);
    notify(`\u547D\u4EE4\u6267\u884C\u5931\u8D25\uFF1A${getErrorMessage(error)}`, { type: "error" });
  }
}
var globalEventsBound = false;
function bindGlobalEvents() {
  if (globalEventsBound) return;
  globalEventsBound = true;
  const focusExit = document.createElement("button");
  focusExit.id = "focus-exit-btn";
  focusExit.type = "button";
  focusExit.className = "focus-exit-btn btn btn-outline btn-sm";
  focusExit.innerHTML = "\u9000\u51FA\u4E13\u6CE8 <kbd>Esc</kbd>";
  focusExit.title = "\u9000\u51FA\u4E13\u6CE8\u6A21\u5F0F (Esc)";
  focusExit.addEventListener("click", () => toggleFocus(false));
  els.appView.appendChild(focusExit);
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
  els.main?.addEventListener("scroll", scheduleWritingPosition, { passive: true });
  document.addEventListener("selectionchange", () => {
    if (els.editor?.contains(window.getSelection()?.focusNode)) {
      scheduleWritingPosition();
      scheduleTypewriterCenter();
    }
  });
  els.editor?.addEventListener("input", () => scheduleTypewriterCenter(), true);
  window.addEventListener("pagehide", rememberWritingPosition);
  if (typeof ResizeObserver === "function") {
    const resizeObserver = new ResizeObserver(() => positionEditorResizer());
    for (const node of [els.editorShell, document.querySelector(".editor-stage"), els.editorToolbar, els.pluginInspector, els.outlinePanel]) if (node) resizeObserver.observe(node);
    state.extra.editorResizeObserver = resizeObserver;
  }
  els.menuBtn?.addEventListener("click", () => {
    if (state.paletteOpen) {
      closePalette();
      return;
    }
    toggleSidebar();
  });
  if (els.mobileMenuBtn) els.mobileMenuBtn.addEventListener("click", () => toggleSidebar());
  els.sidebarCloseBtn?.addEventListener("click", () => toggleSidebar(false));
  els.mobileScrim?.addEventListener("click", () => toggleSidebar(false));
  els.newBookBtn?.addEventListener("click", () => openBookForm());
  els.userChip?.addEventListener("click", () => openAccountModal());
  els.topActions?.addEventListener("click", async (event) => {
    if (event.target.closest("[data-plugin-action]")) return;
    const button = event.target.closest("button");
    if (!button) return;
    switch (button.id) {
      case "search-btn":
        openSearch();
        break;
      case "outline-btn":
        toggleOutlinePanel();
        break;
      case "members-btn":
        openMembersModal(state.currentBookId);
        break;
      case "trash-btn":
        openTrashModal();
        break;
      case "admin-btn":
        openAdminModal();
        break;
      case "theme-btn":
        cycleTheme();
        break;
      case "layout-btn":
        openPreferencesModal("appearance");
        break;
      case "focus-btn":
        toggleFocus();
        break;
      case "extensions-btn":
        if (state.drawerOpen) closeDrawer();
        else openDrawer("tools");
        break;
      case "workspace-more-btn":
        openWorkspaceMenu(button);
        break;
      default:
        break;
    }
  });
  els.statusPaletteBtn?.addEventListener("click", () => openPalette());
  for (const type of ["pointerover", "focusin"]) els.welcomeView?.addEventListener(type, (event) => {
    const button = event.target.closest(".shelf-wood .shelf-book");
    if (button) void loadShelfPreview(button);
  });
  id("bookshelf-home")?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await showWelcome({ requireSave: true });
    } finally {
      button.disabled = false;
    }
  });
  els.welcomeView?.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-action]");
    if (!button) return;
    const action = button.dataset.action;
    if (action === "new-book") openBookForm();
    else if (action === "dashboard-config") configureDashboard();
    else if (action === "shelf-mode") {
      state.prefs.bookshelfWood = state.prefs.bookshelfWood !== true;
      state.prefsDirty = true;
      schedulePrefsSave();
      renderWelcome();
      $("[data-action=shelf-mode]", els.welcomeView)?.focus();
    } else if (action === "shelf-all" || action === "shelf-pick") openShelfPicker(action === "shelf-pick");
    else if (action === "open-review") {
      await openChapter(button.dataset.bookId, button.dataset.chapterId);
      if (state.activeChapterId === button.dataset.chapterId) await openChapterComments();
    } else if (action === "shelf-book") {
      if (button.closest(".shelf-wood") && event.pointerType === "touch" && !button.classList.contains("is-previewing")) {
        $(".shelf-book.is-previewing", els.welcomeView)?.classList.remove("is-previewing");
        button.classList.add("is-previewing");
        void loadShelfPreview(button);
      } else openShelfBook(button.dataset.bookId);
    } else if (action === "new-chapter") openChapterForm({ bookId: button.dataset.bookId || state.currentBookId || void 0 });
    else if (action === "open-chapter" || action === "resume-chapter") {
      await openChapter(button.dataset.bookId, button.dataset.chapterId, { resume: action === "resume-chapter" });
      if (state.activeChapterId !== button.dataset.chapterId) return;
      if (isMobileViewport()) toggleSidebar(false);
      if (action === "resume-chapter") focusChapterBody(button.dataset.chapterId);
    } else if (action === "open-search") openSearch();
    else if (action === "open-layout") openPreferencesModal("appearance");
    else if (action === "open-extensions") openDrawer("tools");
    else if (action === "open-shortcuts") openPreferencesModal("shortcuts");
  });
  id("retry-save-btn")?.addEventListener("click", () => {
    void saveCurrent();
  });
  els.chapterTitle?.addEventListener("input", () => {
    const session = state.editor?.save;
    if (!session || session.readOnly) return;
    session.titleRevision += 1;
    session.titleDirty = true;
    session.titleFailed = false;
    renderChapterSaveState(session);
    scheduleChapterSave(session);
  });
  els.chapterTitle?.addEventListener("change", () => {
    void saveCurrent({ silent: true });
  });
  els.chapterTitle?.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      els.chapterTitle.blur();
    }
  });
  els.chapterOutlineBtn?.addEventListener("click", () => toggleOutlinePanel());
  els.returnSearchBtn?.addEventListener("click", () => {
    const previous = state.extra.searchReturn;
    if (previous) void openSearch(previous.query, previous);
  });
  els.historyBtn?.addEventListener("click", () => {
    if (!state.chapter) return;
    if (!canEdit()) {
      notify("\u5F53\u524D\u89D2\u8272\u4E3A\u53EA\u8BFB\uFF0C\u4E0D\u80FD\u67E5\u770B\u6216\u6062\u590D\u5386\u53F2\u7248\u672C\u3002", { type: "error" });
      return;
    }
    openHistoryModal(state.activeChapterId);
  });
  id("chapter-review-btn")?.addEventListener("click", () => {
    void openChapterComments();
  });
  els.convertBtn?.addEventListener("click", () => openConvertDialog(state.chapter));
  els.publishBadge?.addEventListener("click", () => notify(state.editorFallback ? `\u5F53\u524D\u683C\u5F0F\u7684\u7F16\u8F91\u5668\u4E0D\u53EF\u7528\uFF08${state.editorFallback.reason || "\u53EA\u8BFB\u4FDD\u62A4"}\uFF09\u3002\u539F\u7A3F\u4FDD\u6301\u53EA\u8BFB\uFF0C\u53EF\u4EE5\u5728\u6269\u5C55\u4E2D\u5FC3\u542F\u7528\u5BF9\u5E94\u7F16\u8F91\u5668\u63D2\u4EF6\uFF0C\u6216\u67E5\u770B\u3001\u5BFC\u51FA\u539F\u7A3F\u3002` : "\u4F60\u5F53\u524D\u662F\u67E5\u770B\u8005\uFF0C\u53EF\u4EE5\u9605\u8BFB\u4F46\u4E0D\u80FD\u4FEE\u6539\uFF1B\u5982\u9700\u7F16\u8F91\uFF0C\u8BF7\u8054\u7CFB\u4E66\u4E3B\u3002", { type: "info" }));
  els.editorToolbar?.addEventListener("click", async (event) => {
    const fallbackExport = event.target.closest("[data-rich-fallback-export]");
    if (fallbackExport) {
      exportRichFallback(fallbackExport.dataset.richFallbackExport);
      return;
    }
    if (event.target.closest("[data-rich-fallback-settings]")) {
      if (String(state.editorFallback?.reason || "").startsWith("editor-plugin-missing:")) openDrawer("plugins");
      else openPreferencesModal("appearance");
      return;
    }
    const pluginButton = event.target.closest("[data-editor-plugin]");
    if (pluginButton) {
      const [pluginId, actionId] = String(pluginButton.dataset.editorPlugin || "").split(":");
      const action = (state.pluginHost?.slots?.editorActions || []).find((entry) => entry.pluginId === pluginId && entry.id === actionId);
      if (action) {
        try {
          await action.run({ event, app: pluginAppFacade(), plugin: pluginId });
        } catch (error) {
          notify(`\u63D2\u4EF6\u52A8\u4F5C\u5931\u8D25\uFF1A${getErrorMessage(error)}`, { type: "error" });
        }
      }
      return;
    }
    const button = event.target.closest("[data-tool]");
    if (button) runEditorTool(button.dataset.tool);
  });
  els.bookList?.addEventListener("change", (event) => {
    const checkbox = event.target.closest("input.chapter-check[data-chapter-id]");
    if (!checkbox) return;
    if (!(state.checkedChapters instanceof Set)) state.checkedChapters = /* @__PURE__ */ new Set();
    if (checkbox.checked) state.checkedChapters.add(checkbox.dataset.chapterId);
    else state.checkedChapters.delete(checkbox.dataset.chapterId);
    renderSidebar();
  });
  els.bookList?.addEventListener("click", async (event) => {
    if (event.target.closest("input.chapter-check")) return;
    const target = event.target.closest("[data-action]");
    if (!target) return;
    const action = target.dataset.action;
    const bookId = target.dataset.bookId || state.currentBookId;
    const chapterId = target.dataset.chapterId;
    const volumeId = target.dataset.volumeId;
    if (action === "open-book") {
      const book = state.books.find((item) => item.id === bookId);
      if (!book) return;
      if (state.activeChapterId && book.chapters.some((chapter) => chapter.id === state.activeChapterId)) {
        state.currentBookId = bookId;
        renderSidebar();
        updateChrome();
      } else if (book.chapters.length) {
        const last = lastWritingPlace();
        const chapter = last?.bookId === book.id && book.chapters.find((item) => item.id === last.chapterId) || book.chapters[0];
        if (!await openChapter(book.id, chapter.id)) return;
      } else {
        if (!await showWelcome({ requireSave: true })) return;
        state.currentBookId = book.id;
        trackShelfBook(book.id);
        renderSidebar();
        renderWelcome();
        updateChrome();
      }
      if (isMobileViewport() && state.activeChapterId) toggleSidebar(false);
    } else if (action === "select-chapter" || action === "open-chapter") {
      await openChapter(bookId, chapterId);
      if (state.activeChapterId === chapterId && isMobileViewport()) toggleSidebar(false);
    } else if (action === "chapter-menu") openChapterMenu(bookId, chapterId, target);
    else if (action === "book-menu") openBookMenu(bookId, target);
    else if (action === "volume-menu") openVolumeMenu(bookId, volumeId, target);
    else if (action === "new-chapter") openChapterForm({ bookId, volumeId: volumeId || void 0 });
    else if (action === "new-volume") openVolumeForm(bookId);
    else if (action === "batch-start") {
      if (bookId !== state.currentBookId) return;
      state.extra.batchBookId = bookId;
      renderSidebar();
      $(".chapter-check", els.bookList)?.focus();
    } else if (action === "batch-clear") {
      state.extra.batchBookId = null;
      state.checkedChapters = /* @__PURE__ */ new Set();
      renderSidebar();
      $('.book-card.is-active [data-action="batch-start"]', els.bookList)?.focus();
    } else if (action === "batch-move") {
      openMoveChaptersModal(state.currentBookId, [...state.checkedChapters || /* @__PURE__ */ new Set()]);
    } else if (action === "batch-delete") {
      const ids = [...state.checkedChapters || /* @__PURE__ */ new Set()];
      if (!ids.length) return;
      confirmDialog({
        title: `\u5220\u9664\u9009\u4E2D\u7684 ${ids.length} \u4E2A\u7AE0\u8282\uFF1F`,
        message: "\u7AE0\u8282\u4F1A\u79FB\u5230\u56DE\u6536\u7AD9\uFF0C\u4E4B\u540E\u53EF\u4EE5\u7531\u4E66\u4E3B\u6062\u590D\u3002",
        confirmLabel: "\u79FB\u5230\u56DE\u6536\u7AD9",
        danger: true,
        onConfirm: async () => {
          let failed = 0;
          for (const chapter of ids) {
            try {
              await api.delete(`/api/chapters/${encodeURIComponent(chapter)}`);
            } catch (error) {
              failed += 1;
              console.error(error);
            }
          }
          state.checkedChapters = /* @__PURE__ */ new Set();
          await refreshLibrary({ keepEditor: true });
          notify(failed ? `\u6709 ${failed} \u4E2A\u7AE0\u8282\u672A\u80FD\u5220\u9664\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5\u3002` : `\u5DF2\u628A ${ids.length} \u4E2A\u7AE0\u8282\u79FB\u5230\u56DE\u6536\u7AD9\u3002`, failed ? { type: "error" } : void 0);
        }
      });
    }
  });
  let draggingChapter = null;
  els.bookList?.addEventListener("dragstart", (event) => {
    const row = event.target.closest(".chapter-row");
    const rowBook = row ? state.books.find((entry) => entry.id === row.dataset.bookId) : null;
    if (!row || !["owner", "editor"].includes(rowBook?.role || "")) {
      event.preventDefault();
      return;
    }
    draggingChapter = { bookId: row.dataset.bookId, chapterId: row.dataset.chapterId };
    row.classList.add("is-dragging");
    event.dataTransfer.effectAllowed = "move";
    try {
      event.dataTransfer.setData("text/plain", row.dataset.chapterId);
    } catch {
    }
  });
  els.bookList?.addEventListener("dragover", (event) => {
    const row = event.target.closest(".chapter-row");
    if (!row || !draggingChapter || row.dataset.bookId !== draggingChapter.bookId) return;
    event.preventDefault();
    try {
      event.dataTransfer.dropEffect = "move";
    } catch {
    }
    els.bookList.querySelectorAll(".chapter-row.is-drop-before,.chapter-row.is-drop-after").forEach((node) => node.classList.remove("is-drop-before", "is-drop-after"));
    const rect = row.getBoundingClientRect();
    row.classList.add(event.clientY < rect.top + rect.height / 2 ? "is-drop-before" : "is-drop-after");
  });
  els.bookList?.addEventListener("drop", async (event) => {
    const row = event.target.closest(".chapter-row");
    if (!row || !draggingChapter) return;
    event.preventDefault();
    const source = draggingChapter;
    draggingChapter = null;
    els.bookList.querySelectorAll(".is-dragging,.is-drop-before,.is-drop-after").forEach((node) => node.classList.remove("is-dragging", "is-drop-before", "is-drop-after"));
    if (row.dataset.bookId !== source.bookId || row.dataset.chapterId === source.chapterId) return;
    const rect = row.getBoundingClientRect();
    const after = event.clientY >= rect.top + rect.height / 2;
    try {
      await dropChapterOnSidebar(source.bookId, source.chapterId, row.dataset.chapterId, after, row.dataset.volumeId || "");
    } catch (error) {
      notify(getErrorMessage(error), { type: "error" });
    }
  });
  els.bookList?.addEventListener("dragend", () => {
    draggingChapter = null;
    els.bookList.querySelectorAll(".is-dragging,.is-drop-before,.is-drop-after").forEach((node) => node.classList.remove("is-dragging", "is-drop-before", "is-drop-after"));
  });
  els.outlinePanel?.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-outline]");
    if (!button) return;
    const action = button.dataset.outline;
    const draft = state.extra.outlineDraft;
    if (!draft) return;
    if (action === "close") {
      state.outlineOpen = false;
      els.outlinePanel.hidden = true;
      return;
    }
    if (action === "board") {
      openStoryBoard();
      return;
    }
    if (action === "add") {
      if (!canEdit()) return;
      draft.cards.push({ title: "", content: "", status: "idea", chapterId: "" });
      renderOutlinePanel();
      return;
    }
    if (action === "remove") {
      if (!canEdit()) return;
      const item = button.closest("[data-outline-index]");
      if (!item) return;
      draft.cards.splice(Number(item.dataset.outlineIndex), 1);
      renderOutlinePanel();
      return;
    }
    if (action === "save") {
      try {
        await saveOutlineDraft();
      } catch (error) {
        notify(getErrorMessage(error), { type: "error" });
      }
      return;
    }
    if (action === "goto") {
      try {
        await saveOutlineDraft();
        const chapterId = button.dataset.chapterId;
        if (chapterId) await openChapter(state.currentBookId, chapterId);
      } catch (error) {
        notify(getErrorMessage(error), { type: "error" });
      }
    }
  });
  const outlineHandler = (event) => {
    if (!event.target.closest("#outline-panel")) return;
    if (event.type === "input" && (event.target.id === "outline-summary" || event.target.matches('[data-outline-field="title"],[data-outline-field="content"]'))) outlineInput(event);
    else if (event.type === "change" && event.target.matches("select[data-outline-field]")) outlineInput(event);
  };
  els.outlinePanel?.addEventListener("input", outlineHandler);
  els.outlinePanel?.addEventListener("change", outlineHandler);
  els.drawerClose?.addEventListener("click", () => closeDrawer({ restoreFocus: true }));
  els.drawerMask?.addEventListener("click", () => closeDrawer({ restoreFocus: true }));
  els.drawer?.addEventListener("keydown", (event) => {
    if (!event.target.closest(".drawer-tab")) return;
    const tabs = ["tools", "plugins"];
    const next = { Home: tabs[0], End: tabs[1], ArrowLeft: tabs.find((tab) => tab !== state.drawerTab), ArrowRight: tabs.find((tab) => tab !== state.drawerTab) }[event.key];
    if (!next) return;
    event.preventDefault();
    setDrawerTab(next);
  });
  els.drawer?.addEventListener("click", async (event) => {
    const tab = event.target.closest(".drawer-tab[data-tab]");
    if (tab) {
      setDrawerTab(tab.dataset.tab);
      return;
    }
    const action = event.target.closest("[data-drawer-action]");
    if (!action) return;
    if (action.dataset.drawerAction === "open-manager") setDrawerTab("plugins");
    else if (action.dataset.drawerAction === "open-tool") await openDrawerTool(action.dataset.toolKey, event);
    else if (action.dataset.drawerAction === "pin-tool") togglePinnedTool(action.dataset.toolKey, action);
    else if (action.dataset.drawerAction === "back-tools") returnToDrawerTools();
    else if (action.dataset.drawerAction === "retry-tool") {
      cleanupPanelMounts();
      renderDrawer();
    } else if (action.dataset.drawerAction === "reload-plugins") await reloadPlugins();
    else if (action.dataset.drawerAction === "plugin-settings") await openPluginSettings(action.dataset.pluginId);
    else if (action.dataset.drawerAction === "plugin-rollback") {
      const plugin = state.plugins.find((item) => item.id === action.dataset.pluginId);
      const snapshot = plugin?.history?.find((item) => item.hash === action.dataset.pluginHash);
      if (!plugin || !snapshot) {
        notify("\u8FD9\u4E2A\u7248\u672C\u5FEB\u7167\u5DF2\u4E0D\u5B58\u5728\uFF0C\u8BF7\u91CD\u65B0\u52A0\u8F7D\u63D2\u4EF6\u5217\u8868\u3002", { type: "info" });
        return;
      }
      confirmDialog({
        title: "\u56DE\u6EDA\u63D2\u4EF6\u7248\u672C",
        message: `\u5C06\u628A\u300C${plugin.name}\u300D\u7684\u63D2\u4EF6\u6E90\u7801\u5207\u6362\u5230 v${snapshot.version}\uFF08${fmtDateTime(snapshot.savedAt)} \u4FDD\u5B58\u7684\u5FEB\u7167\uFF09\u3002\u5F53\u524D\u7248\u672C\u5DF2\u7ECF\u5728\u7248\u672C\u5FEB\u7167\u91CC\uFF0C\u53EF\u4EE5\u518D\u6EDA\u56DE\u6765\uFF1B\u4E66\u7A3F\u6B63\u6587\u3001\u534F\u4F5C\u72B6\u6001\u548C\u63D2\u4EF6\u6570\u636E\u90FD\u4E0D\u4F1A\u88AB\u5220\u9664\u3002\u82E5\u5F53\u524D\u7AE0\u8282\u6B63\u5728\u4F7F\u7528\u8FD9\u4E2A\u7F16\u8F91\u5668\uFF0C\u5B83\u4F1A\u91CD\u65B0\u6302\u8F7D\u4EE5\u52A0\u8F7D\u56DE\u6EDA\u540E\u7684\u4EE3\u7801\u3002`,
        confirmLabel: "\u56DE\u6EDA\u5230\u6B64\u7248\u672C",
        danger: false,
        onConfirm: () => rollbackPluginVersion(plugin.id, snapshot.hash)
      });
    } else if (action.dataset.drawerAction === "plugin-uninstall") {
      const plugin = state.plugins.find((item) => item.id === action.dataset.pluginId);
      if (!plugin) return;
      confirmDialog({
        title: "\u5378\u8F7D\u63D2\u4EF6\u5E76\u5F52\u6863",
        message: `\u5C06\u5148\u4E3A\u300C${plugin.name}\u300Dv${plugin.version} \u4FDD\u5B58\u5F53\u524D\u6E90\u7801\u5FEB\u7167\uFF0C\u518D\u5220\u9664 plugins/ \u4E2D\u7684\u63D2\u4EF6\u76EE\u5F55\u5E76\u505C\u7528\u5B83\u3002\u4F60\u7684\u4E66\u7A3F\u3001\u504F\u597D\u3001\u63D2\u4EF6\u6570\u636E\u548C\u8BBE\u7F6E\u90FD\u4F1A\u4FDD\u7559\uFF0C\u4E4B\u540E\u53EF\u4ECE\u300C\u5DF2\u5378\u8F7D\u5F52\u6863\u300D\u6062\u590D\u8FD9\u4E2A\u7248\u672C\u3002\u82E5\u53EA\u60F3\u6682\u65F6\u5173\u95ED\uFF0C\u8BF7\u4F7F\u7528\u53F3\u4FA7\u5F00\u5173\u3002`,
        confirmLabel: "\u5378\u8F7D\u5E76\u5F52\u6863",
        danger: true,
        onConfirm: () => uninstallPlugin(plugin.id)
      });
    } else if (action.dataset.drawerAction === "plugin-restore") {
      try {
        await restorePlugin(action.dataset.pluginId);
      } catch (error) {
        notify(getErrorMessage(error), { type: "error" });
        renderDrawer();
      }
    }
  });
  els.drawer?.addEventListener("change", async (event) => {
    const toggle = event.target.closest("input[data-plugin-toggle]");
    if (!toggle) return;
    const pluginId = toggle.dataset.pluginToggle;
    const card = toggle.closest("[data-plugin-card]");
    toggle.disabled = true;
    card?.setAttribute("aria-busy", "true");
    const busy2 = document.createElement("small");
    busy2.className = "plugin-muted";
    busy2.setAttribute("role", "status");
    busy2.textContent = toggle.checked ? "\u6B63\u5728\u542F\u7528\u2026" : "\u6B63\u5728\u505C\u7528\u2026";
    card?.append(busy2);
    await togglePlugin(pluginId, toggle.checked);
    if (state.drawerOpen && state.drawerTab === "plugins" && document.activeElement === document.body) {
      const next = $(`[data-plugin-toggle="${CSS.escape(pluginId)}"]`, els.drawerBody);
      if (next?.getClientRects().length) next.focus({ preventScroll: true });
      else $('[data-catalog-filter="status"]', els.drawerBody)?.focus({ preventScroll: true });
    }
  });
  els.modalClose?.addEventListener("click", () => closeModal());
  els.modalMask?.addEventListener("click", (event) => {
    if (event.target === els.modalMask) closeModal();
  });
  els.modalActions?.addEventListener("click", (event) => {
    if (event.target.closest('[data-modal-action="cancel"]')) closeModal();
    else if (event.target.closest("[data-modal-submit]")) submitModal(event);
  });
  els.modalBody?.addEventListener("submit", (event) => {
    if (event.target.id === "modal-form") submitModal(event);
  });
  els.modalBody?.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-modal-action]");
    if (!button || !state.modalOnAction) return;
    try {
      await state.modalOnAction(button.dataset.modalAction, button);
    } catch (error) {
      notify(getErrorMessage(error), { type: "error" });
    }
  });
  els.modalBody?.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.isComposing) return;
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || input.form?.id !== "modal-form") return;
    if (["checkbox", "radio", "button", "submit", "file", "color"].includes(input.type)) return;
    if (els.modalActions.querySelector("[data-modal-submit]")) {
      event.preventDefault();
      submitModal(event);
    }
  });
  els.paletteMask?.addEventListener("click", () => closePalette());
  els.paletteInput?.addEventListener("input", () => {
    state.paletteIndex = 0;
    renderPalette(els.paletteInput.value);
  });
  els.paletteInput?.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      movePaletteSelection(1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      movePaletteSelection(-1);
    } else if (event.key === "Enter") {
      event.preventDefault();
      runPaletteItem(state.paletteIndex);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closePalette();
    } else if (event.key === "Tab") {
      event.preventDefault();
      closePalette();
    }
  });
  els.paletteList?.addEventListener("click", (event) => {
    const item = event.target.closest("[data-palette-index]");
    if (item) runPaletteItem(Number(item.dataset.paletteIndex));
  });
  els.paletteList?.addEventListener("mousemove", (event) => {
    const item = event.target.closest("[data-palette-index]");
    if (!item) return;
    const index = Number(item.dataset.paletteIndex);
    if (index === state.paletteIndex) return;
    state.paletteIndex = index;
    els.paletteList.querySelectorAll("[data-palette-index]").forEach((node) => {
      const on = Number(node.dataset.paletteIndex) === index;
      node.classList.toggle("is-active", on);
      node.setAttribute("aria-selected", on ? "true" : "false");
    });
  });
  els.fileInput?.addEventListener("change", async () => {
    const file = els.fileInput.files?.[0];
    if (!file) return;
    try {
      if (file.size > 20 * 1024 * 1024) throw new Error("\u6587\u4EF6\u8FC7\u5927\uFF08\u6700\u591A 20 MB\uFF09\u3002");
      let parsed;
      try {
        parsed = JSON.parse(await file.text());
      } catch {
        throw new Error("\u65E0\u6CD5\u8BFB\u53D6\u8FD9\u4E2A\u6587\u4EF6\uFF0C\u5B83\u4E0D\u662F\u6709\u6548\u7684 JSON\u3002");
      }
      notify("\u6B63\u5728\u5BFC\u5165\u4E66\u5E93\uFF0C\u8BF7\u7A0D\u5019\u2026", { type: "info" });
      const result = await api.post("/api/library/import", parsed);
      notify(`\u5DF2\u5BFC\u5165 ${result.imported?.books ?? 0} \u672C\u4E66\u3001${result.imported?.chapters ?? 0} \u4E2A\u7AE0\u8282\u3002`, { duration: 3600 });
      await refreshLibrary({ keepEditor: true });
    } catch (error) {
      notify(getErrorMessage(error), { type: "error", duration: 4600 });
    } finally {
      els.fileInput.value = "";
    }
  });
  document.addEventListener("keydown", (event) => {
    const overlay = state.modalOpen ? els.modal : state.drawerOpen ? els.drawer : null;
    if (overlay && !state.paletteOpen && event.key === "Tab") {
      const focusable = overlayFocusables(overlay);
      const first = focusable[0];
      const last = focusable.at(-1);
      const active = document.activeElement;
      if (first && (!overlay.contains(active) || (event.shiftKey ? active === first : active === last))) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    }
    if (event.key === "Escape" && !event.isComposing) {
      if (state.menuEl) {
        const trigger = state.extra.contextMenuTrigger;
        event.preventDefault();
        closeContextMenu();
        trigger?.focus({ preventScroll: true });
        return;
      }
      if (els.pluginMenu && !els.pluginMenu.hidden) {
        event.preventDefault();
        closePluginMenu();
        return;
      }
      if (state.paletteOpen) {
        event.preventDefault();
        closePalette();
        return;
      }
      if (state.modalOpen) {
        event.preventDefault();
        closeModal();
        return;
      }
      if (state.drawerOpen) {
        event.preventDefault();
        closeDrawer({ restoreFocus: true });
        return;
      }
      if (state.focusMode) {
        event.preventDefault();
        toggleFocus(false);
        return;
      }
      if (state.sidebarOpen) {
        toggleSidebar(false);
        return;
      }
    }
    if (!state.user) return;
    if (event.isComposing || event.defaultPrevented) return;
    if (state.paletteOpen || state.modalOpen) return;
    const shortcuts = state.prefs.shortcuts || {};
    for (const [action, combo] of Object.entries(shortcuts)) {
      if (!combo || !eventMatchesShortcut(event, combo)) continue;
      event.preventDefault();
      runShortcutAction(action);
      break;
    }
  });
  document.addEventListener("keydown", (event) => {
    if (!state.user || event.defaultPrevented || event.isComposing || state.paletteOpen || state.modalOpen) return;
    if (event.target.closest?.('input, textarea, select, [contenteditable="true"], .cm-editor')) return;
    const prefs = state.prefs.pluginShortcuts || {};
    for (const command of state.pluginHost?.getCommands?.() || []) {
      const own = Object.prototype.hasOwnProperty.call(prefs, command.key);
      const combo = own ? prefs[command.key] : command.shortcut;
      if (!combo || !eventMatchesShortcut(event, combo)) continue;
      event.preventDefault();
      Promise.resolve().then(() => command.run({ event: null, app: pluginAppFacade(), plugin: command.pluginId })).catch((error) => notify(getErrorMessage(error), { type: "error" }));
      break;
    }
  });
  els.pluginNav?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-plugin-view]");
    if (button) openPluginView(button.dataset.pluginView).catch((error) => notify(getErrorMessage(error), { type: "error" }));
    const itemButton = event.target.closest("[data-plugin-sidebar-action]");
    if (!itemButton) return;
    const item = getPluginSidebarItems().find((entry) => entry.key === itemButton.dataset.pluginSidebarAction);
    if (!item) return;
    if (isMobileViewport()) toggleSidebar(false);
    Promise.resolve().then(() => item.onClick({ event, app: pluginAppFacade(), plugin: item.pluginId })).catch((error) => notify(getErrorMessage(error), { type: "error" }));
  });
  els.pluginMenu?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-plugin-menu-key]");
    if (!button) return;
    const item = getPluginMenuItems().find((entry) => entry.key === button.dataset.pluginMenuKey);
    closePluginMenu();
    if (!item) return;
    Promise.resolve().then(() => item.onClick({ event, app: pluginAppFacade(), plugin: item.pluginId })).catch((error) => notify(getErrorMessage(error), { type: "error" }));
  });
  els.pluginInspector?.addEventListener("click", (event) => {
    if (event.target.closest("[data-plugin-inspector-close]")) toggleInspectorPanel(state.activeInspectorKey).catch((error) => notify(getErrorMessage(error), { type: "error" }));
  });
  els.pluginView?.addEventListener("click", (event) => {
    if (event.target.closest("[data-plugin-view-back]")) closePluginView();
  });
  window.addEventListener("message", (event) => {
    const view = currentPluginView();
    const frame = els.pluginView?.querySelector("iframe.plugin-view-frame");
    if (!view || !frame || event.source !== frame.contentWindow) return;
    const data = event.data;
    if (!data || typeof data !== "object") return;
    if (data.type === "ling:ready") {
      try {
        frame.contentWindow.postMessage(pluginViewInitMessage(view), "*");
      } catch {
      }
    } else if (data.type === "ling:notify") {
      const text = typeof data.message === "string" ? data.message.trim().slice(0, 300) : "";
      if (text) notify(text, { type: data.kind === "error" ? "error" : "info", duration: 3200 });
    } else if (data.type === "ling:open-chapter") {
      if (typeof data.bookId === "string" && typeof data.chapterId === "string") openChapter(data.bookId, data.chapterId).catch((error) => notify(getErrorMessage(error), { type: "error" }));
    } else if (data.type === "ling:close") closePluginView();
    else if (data.type === "ling:open-settings") openPluginSettings(view.pluginId).catch((error) => notify(getErrorMessage(error), { type: "error" }));
    else if (data.type === "ling:resize") {
      const height = Number(data.height);
      if (Number.isFinite(height) && height >= 180 && height <= 3e3) frame.style.height = `${height}px`;
    }
  });
  let resizeTimer = null;
  window.addEventListener("resize", () => {
    closePluginMenu();
    scheduleEditorResizerPosition();
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (!isMobileViewport() && state.sidebarOpen) {
        state.sidebarOpen = false;
        if (els.mobileScrim) els.mobileScrim.hidden = true;
        applyPreferences();
      }
    }, 120);
  });
}
cloudBookroomInfo = await window.lingCloud?.info().catch(() => null) ?? null;
if (cloudBookroomInfo && id("cloud-bookroom-label")) {
  const label = id("cloud-bookroom-label");
  const address = new URL(cloudBookroomInfo.address);
  label.textContent = address.protocol === "http:" ? "\u4E91\u7AEF \xB7 HTTP \u672A\u52A0\u5BC6" : "\u4E91\u7AEF\u4E66\u623F";
  label.title = address.href;
  label.hidden = false;
}
var bookroom = cloudBookroomInfo ? null : window.lingBookroom;
if (bookroom) {
  const button = id("connect-bookroom-btn");
  const dialog = id("connect-bookroom-dialog");
  if (button && dialog) {
    const form = dialog.querySelector("form");
    const input = form.elements.namedItem("address");
    const autoConnect = form.elements.namedItem("autoConnect");
    const syncAutoConnect = () => {
      autoConnect.disabled = !/^https:\/\//i.test(input.value.trim());
      if (autoConnect.disabled) autoConnect.checked = false;
    };
    input.addEventListener("input", syncAutoConnect);
    const error = dialog.querySelector("[data-connect-error]");
    const submit = form.querySelector("[type=submit]");
    const disableAuto = dialog.querySelector("[data-connect-disable-auto]");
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
        if (!await bookroom.disableAutoConnect()) throw Error("\u76EE\u524D\u65E0\u6CD5\u5173\u95ED\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5\u3002");
        autoConnect.checked = false;
        disableAuto.hidden = true;
      } catch (cause) {
        error.textContent = getErrorMessage(cause);
        error.hidden = false;
      } finally {
        disableAuto.disabled = false;
      }
    };
    dialog.querySelector("[data-connect-cancel]").onclick = () => dialog.close();
    form.onsubmit = async (event) => {
      event.preventDefault();
      error.hidden = true;
      submit.disabled = true;
      try {
        if (await bookroom.connect(input.value, autoConnect.checked)) dialog.close();
      } catch (cause) {
        error.textContent = getErrorMessage(cause);
        error.hidden = false;
      } finally {
        submit.disabled = false;
      }
    };
  }
}
var versionLabel = id("app-version");
if (versionLabel) {
  versionLabel.textContent = `v${version}`;
  versionLabel.title = "\u5F53\u524D\u754C\u9762\u7248\u672C";
  versionLabel.hidden = false;
}
init().catch((error) => {
  console.error(error);
  try {
    showAuth("login");
    showAuthError(`\u7FCE\u542F\u52A8\u65F6\u9047\u5230\u95EE\u9898\uFF1A${getErrorMessage(error)}`);
  } catch {
  }
});
export {
  sanitizeRichHtml
};
