import fs from 'node:fs';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { AppError, forbiddenError, notFoundError, validationError } from './errors.mjs';
import { atomicWriteJson, nowIso, resolveInside } from './util.mjs';
import { copyPluginPackage, inspectPluginPackage, isSnapshotHash } from './plugin-packages.mjs';
import {
  APP_VERSION, LIBRARY_VERSION, PLUGIN_API_VERSIONS, PLUGIN_FORMAT_VERSION, PLUGIN_FORMAT_VERSIONS,
  normalizePluginCompatibility
} from './compat.mjs';

const PLUGIN_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,48}$/;
const EVENT_NAME_PATTERN = /^[a-z][a-z0-9_.-]{0,63}$/;
const ROUTE_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
const SCOPE_ID_PATTERN = /^[A-Za-z0-9_-]{1,80}$/;
const SETTING_TYPES = new Set(['text', 'textarea', 'number', 'boolean', 'select']);
const SETTING_SCOPES = new Set(['user', 'book', 'global']);
const MAX_PLUGIN_SNAPSHOTS = 5;
const PLUGIN_DIR_NAME_PATTERN = /^[^./\\][^/\\]*$/;

function normalizeRelativeAsset(relativePath) {
  return relativePath.split(path.sep).join('/');
}

function assetUrl(pluginId, relativePath) {
  const encodedPath = normalizeRelativeAsset(relativePath)
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/');
  return `/plugin-assets/${encodeURIComponent(pluginId)}/${encodedPath}`;
}

function routeRegex(routePath) {
  const names = [];
  const parts = routePath.split('/').map((part) => {
    if (part.startsWith(':')) {
      const name = part.slice(1);
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
        throw new Error(`路由参数名不合法：${part}`);
      }
      names.push(name);
      return '([^/]+)';
    }
    return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  });
  const joined = parts.join('/');
  return {
    regex: routePath === '/' ? /^\/$/ : new RegExp(`^${joined}/?$`),
    names
  };
}

function normalizeRoutePath(routePath) {
  if (typeof routePath !== 'string' || !routePath.startsWith('/')) {
    throw new Error('插件接口路径必须以 / 开头');
  }
  if (routePath.includes('?') || routePath.includes('#')) {
    throw new Error('插件接口路径不能包含查询参数或 #');
  }
  if (routePath.length > 1) return routePath.replace(/\/+$/, '') || '/';
  return routePath;
}

function cloneJson(value) {
  if (value === undefined) return undefined;
  return structuredClone(value);
}

function cleanText(value, max = 500) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

/** 解析插件声明的设置项；声明有误时把错误返回给插件信息面板。 */
function normalizeSettingsSchema(raw, problems) {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    problems.push('settings 必须是设置项数组');
    return [];
  }
  if (raw.length > 40) {
    problems.push('settings 最多声明 40 项');
    return [];
  }
  const fields = [];
  const keys = new Set();
  const labels = { text: '文本', textarea: '长文本', number: '数字', boolean: '开关', select: '选项' };
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      problems.push('settings 的每一项必须是对象');
      continue;
    }
    const key = typeof item.key === 'string' ? item.key : '';
    if (!/^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(key)) {
      problems.push(`settings.key 不合法：${key || '(空)'}`);
      continue;
    }
    if (keys.has(key)) {
      problems.push(`settings.key 重复：${key}`);
      continue;
    }
    keys.add(key);
    const type = typeof item.type === 'string' ? item.type : 'text';
    if (!SETTING_TYPES.has(type)) {
      problems.push(`设置项 ${key} 的 type 不受支持`);
      continue;
    }
    const scope = item.scope === undefined ? 'user' : item.scope;
    if (!SETTING_SCOPES.has(scope)) {
      problems.push(`设置项 ${key} 的 scope 只能是 user、book 或 global`);
      continue;
    }
    const field = {
      key,
      label: cleanText(item.label, 40) || key,
      description: cleanText(item.description, 160),
      type,
      scope,
      default: item.default,
      placeholder: cleanText(item.placeholder, 80)
    };
    if (type === 'number') {
      field.min = Number.isFinite(item.min) ? Number(item.min) : -1_000_000;
      field.max = Number.isFinite(item.max) ? Number(item.max) : 1_000_000;
      field.step = Number.isFinite(item.step) && item.step > 0 ? Number(item.step) : 1;
      if (item.default === undefined) field.default = field.min <= 0 && field.max >= 0 ? 0 : field.min;
      const okDefault = typeof field.default === 'number' && Number.isFinite(field.default)
        && field.default >= field.min && field.default <= field.max;
      if (!okDefault) problems.push(`设置项 ${key} 的默认值必须是 min–max 内的数字`);
    } else if (type === 'boolean') {
      if (item.default === undefined) field.default = false;
      else if (typeof item.default !== 'boolean') problems.push(`设置项 ${key} 的默认值必须是布尔值`);
    } else if (type === 'select') {
      const options = Array.isArray(item.options)
        ? item.options.map((opt) => (typeof opt === 'string' ? { value: opt, label: opt } : opt))
          .filter((opt) => opt && typeof opt === 'object' && typeof opt.value === 'string')
          .map((opt) => ({ value: opt.value.slice(0, 80), label: cleanText(opt.label, 40) || opt.value.slice(0, 80) }))
        : [];
      if (!options.length) {
        problems.push(`设置项 ${key} 是下拉选项，但 options 为空`);
        continue;
      }
      field.options = options;
      if (item.default === undefined) field.default = options[0].value;
      else if (!options.some((opt) => opt.value === item.default)) problems.push(`设置项 ${key} 的默认值不在 options 中`);
    } else {
      field.maxLength = Number.isFinite(item.maxLength) && item.maxLength > 0 ? Math.min(20000, Math.floor(item.maxLength)) : (type === 'textarea' ? 4000 : 200);
      if (item.default === undefined) field.default = '';
      else if (typeof item.default !== 'string' || item.default.length > field.maxLength) problems.push(`设置项 ${key} 的默认值必须是长度不超过 ${field.maxLength} 的文本`);
    }
    fields.push(field);
  }
  return fields;
}

function coerceSettingValue(field, value) {
  const label = `设置项「${field.label}」`;
  if (field.type === 'number') {
    const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
    if (typeof number !== 'number' || !Number.isFinite(number) || number < field.min || number > field.max) {
      throw validationError(`${label}必须是 ${field.min}–${field.max} 之间的数字`);
    }
    return number;
  }
  if (field.type === 'boolean') {
    if (value === true || value === 'true') return true;
    if (value === false || value === 'false') return false;
    throw validationError(`${label}必须是开关值`);
  }
  if (field.type === 'select') {
    if (!field.options.some((opt) => opt.value === value)) throw validationError(`${label}不是可选的选项`);
    return value;
  }
  if (typeof value !== 'string') throw validationError(`${label}必须是文本`);
  if (value.length > field.maxLength) throw validationError(`${label}不能超过 ${field.maxLength} 个字符`);
  return value;
}

export class PluginHost {
  constructor({ pluginsDir, dataDir, core, auth = null, store = null, logger = console, storageMode = 'user', localActor = null }) {
    this.pluginsDir = path.resolve(pluginsDir);
    this.dataDir = path.resolve(dataDir);
    this.pluginDataDir = path.join(this.dataDir, 'plugin-data');
    this.pluginHistoryDir = path.join(this.dataDir, 'plugin-history');
    this.lifecyclePath = path.join(this.dataDir, 'plugin-lifecycle.json');
    this.configPath = path.join(this.dataDir, 'plugin-config.json');
    this.core = core;
    this.auth = auth;
    this.store = store;
    this.localActor = localActor;
    this.logger = logger;
    this.storageMode = storageMode;
    this._als = new AsyncLocalStorage();
    this.records = [];
    this._routes = new Map();
    this._events = new Map();
    this._storageFacades = new Map();
    this._lifecycle = this._readLifecycle();
  }

  async reload() {
    await this.deactivateAll();
    this._storageFacades.clear();
    this.records = this._discover();
    const config = this._readConfig();
    const enabledMap = config.enabled && typeof config.enabled === 'object' && !Array.isArray(config.enabled)
      ? config.enabled
      : {};

    for (const record of this.records) {
      const explicit = Object.prototype.hasOwnProperty.call(enabledMap, record.id)
        ? enabledMap[record.id]
        : undefined;
      record.enabled = typeof explicit === 'boolean'
        ? explicit
        : record.manifest.defaultEnabled !== false;
      if (record.error || !record.enabled) continue;
      await this._activate(record);
    }
    for (const record of this.records) this._rememberPluginPackage(record);
    return this.getPlugins();
  }

  async deactivateAll() {
    for (const record of [...this.records].reverse()) {
      await this._deactivate(record);
    }
    this._routes.clear();
    this._events.clear();
  }

  _readConfig() {
    if (!fs.existsSync(this.configPath)) return { version: 1, enabled: {} };
    try {
      const config = JSON.parse(fs.readFileSync(this.configPath, 'utf8'));
      if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('顶层应为对象');
      return {
        version: 1,
        enabled: config.enabled && typeof config.enabled === 'object' && !Array.isArray(config.enabled) ? config.enabled : {}
      };
    } catch (error) {
      throw new Error(`插件配置文件无法解析：${this.configPath}（${error.message}）`);
    }
  }

  _writeConfig(config) { atomicWriteJson(this.configPath, config); }

  /* --------------------- 源码快照、版本回滚与卸载恢复 --------------------- */

  _readLifecycle() {
    const empty = { version: 1, packages: {}, archives: {} };
    if (!fs.existsSync(this.lifecyclePath)) return empty;
    try {
      const raw = JSON.parse(fs.readFileSync(this.lifecyclePath, 'utf8'));
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return empty;
      const packages = {};
      for (const [id, entry] of Object.entries(raw.packages && typeof raw.packages === 'object' ? raw.packages : {})) {
        if (!PLUGIN_ID_PATTERN.test(id) || !entry || !Array.isArray(entry.snapshots)) continue;
        const snapshots = entry.snapshots
          .filter((item) => item && isSnapshotHash(item.hash))
          .map((item) => ({
            hash: item.hash,
            version: typeof item.version === 'string' ? item.version.slice(0, 40) : '',
            name: typeof item.name === 'string' ? item.name.slice(0, 80) : id,
            savedAt: typeof item.savedAt === 'string' ? item.savedAt : '',
            files: Number.isInteger(item.files) && item.files >= 0 ? item.files : 0,
            bytes: Number.isInteger(item.bytes) && item.bytes >= 0 ? item.bytes : 0
          }));
        if (snapshots.length) packages[id] = { snapshots };
      }
      const archives = {};
      for (const [id, entry] of Object.entries(raw.archives && typeof raw.archives === 'object' ? raw.archives : {})) {
        if (!PLUGIN_ID_PATTERN.test(id) || !entry || !isSnapshotHash(entry.hash)) continue;
        if (typeof entry.entryName !== 'string' || !PLUGIN_DIR_NAME_PATTERN.test(entry.entryName)) continue;
        if (!packages[id]?.snapshots.some((item) => item.hash === entry.hash)) continue;
        archives[id] = {
          entryName: entry.entryName,
          hash: entry.hash,
          uninstalledAt: typeof entry.uninstalledAt === 'string' ? entry.uninstalledAt : ''
        };
      }
      return { version: 1, packages, archives };
    } catch (error) {
      this.logger.warn?.(`[plugin] 版本快照索引损坏，已忽略旧索引：${error.message}`);
      return empty;
    }
  }

  _writeLifecycle() { atomicWriteJson(this.lifecyclePath, this._lifecycle); }

  _snapshotDir(pluginId, hash) {
    if (!PLUGIN_ID_PATTERN.test(pluginId) || !isSnapshotHash(hash)) throw new Error('插件快照标识不合法');
    return path.join(this.pluginHistoryDir, pluginId, hash, 'package');
  }

  /** 记录当前源码；同一内容指纹只保存一份，最多保留 5 个版本（卸载恢复所需的版本不淘汰）。 */
  _rememberPluginPackage(record) {
    try {
      const info = inspectPluginPackage(record.dir);
      const target = this._snapshotDir(record.id, info.hash);
      if (!fs.existsSync(target)) {
        const staging = `${target}.stage-${randomUUID()}`;
        try {
          copyPluginPackage(record.dir, staging);
          fs.mkdirSync(path.dirname(target), { recursive: true });
          fs.renameSync(staging, target);
        } finally {
          fs.rmSync(staging, { recursive: true, force: true });
        }
      }
      const pkg = this._lifecycle.packages[record.id] || (this._lifecycle.packages[record.id] = { snapshots: [] });
      let snapshot = pkg.snapshots.find((item) => item.hash === info.hash);
      if (!snapshot) {
        snapshot = { hash: info.hash, version: record.manifest.version, name: record.manifest.name, savedAt: nowIso(), files: info.files, bytes: info.bytes };
        pkg.snapshots.unshift(snapshot);
      }
      const archivedHash = this._lifecycle.archives[record.id]?.hash || null;
      const kept = [];
      let regularCount = 0;
      for (const item of pkg.snapshots) {
        if (item.hash === archivedHash) { kept.push(item); continue; }
        if (regularCount < MAX_PLUGIN_SNAPSHOTS) { kept.push(item); regularCount += 1; continue; }
        if (item.hash !== info.hash) {
          try { fs.rmSync(path.dirname(this._snapshotDir(record.id, item.hash)), { recursive: true, force: true }); }
          catch (error) { this.logger.warn?.(`[plugin:${record.id}] 清理旧快照失败：${error.message}`); kept.push(item); }
        }
      }
      pkg.snapshots = kept;
      record.packageHash = info.hash;
      this._writeLifecycle();
    } catch (error) {
      record.packageHash = null;
      this.logger.warn?.(`[plugin:${record.id}] 源码快照失败，插件仍可正常运行：${error.message}`);
    }
  }

  getPluginHistory(pluginId) {
    const current = this.records.find((item) => item.id === pluginId)?.packageHash || null;
    return (this._lifecycle.packages[pluginId]?.snapshots || []).map((item) => ({ ...item, current: item.hash === current }));
  }

  _dataStats(pluginId) {
    let files = 0;
    let bytes = 0;
    const visit = (target) => {
      let stat;
      try { stat = fs.lstatSync(target); } catch { return; }
      if (stat.isSymbolicLink()) return;
      if (stat.isDirectory()) {
        for (const entry of fs.readdirSync(target)) visit(path.join(target, entry));
      } else if (stat.isFile()) {
        files += 1; bytes += stat.size;
      }
    };
    visit(path.join(this.pluginDataDir, pluginId));
    visit(path.join(this.pluginDataDir, `${pluginId}.json`));
    return { files, bytes };
  }

  getArchivedPlugins() {
    return Object.entries(this._lifecycle.archives).map(([id, archive]) => {
      const snapshot = this._lifecycle.packages[id]?.snapshots.find((item) => item.hash === archive.hash);
      if (!snapshot || !fs.existsSync(path.join(this._snapshotDir(id, archive.hash), 'plugin.json'))) return null;
      const data = this._dataStats(id);
      return {
        id, name: snapshot.name, version: snapshot.version, hash: snapshot.hash,
        savedAt: snapshot.savedAt, uninstalledAt: archive.uninstalledAt,
        files: snapshot.files, bytes: snapshot.bytes, dataFiles: data.files, dataBytes: data.bytes,
        history: this.getPluginHistory(id)
      };
    }).filter(Boolean);
  }

  async uninstall(pluginId) {
    const record = this._recordById(pluginId);
    if (!record.packageHash) this._rememberPluginPackage(record);
    const hash = record.packageHash;
    const snapshot = this._lifecycle.packages[pluginId]?.snapshots.find((item) => item.hash === hash);
    if (!hash || !snapshot || !fs.existsSync(this._snapshotDir(pluginId, hash))) {
      throw new AppError('PLUGIN_SNAPSHOT_FAILED', '未能先保存插件源码快照，已取消卸载', { status: 500 });
    }
    await this.deactivateAll();
    const config = this._readConfig();
    const hadPreference = Object.prototype.hasOwnProperty.call(config.enabled, pluginId);
    const previousPreference = config.enabled[pluginId];
    delete config.enabled[pluginId];
    this._writeConfig(config);
    this._lifecycle.archives[pluginId] = { entryName: record.entryName, hash, uninstalledAt: nowIso() };
    this._writeLifecycle();
    try {
      fs.rmSync(record.dir, { recursive: true, force: true });
      await this.reload();
    } catch (error) {
      if (fs.existsSync(record.dir)) {
        if (hadPreference) config.enabled[pluginId] = previousPreference;
        this._writeConfig(config);
        delete this._lifecycle.archives[pluginId];
        this._writeLifecycle();
        await this.reload();
      }
      throw error;
    }
    return this.getArchivedPlugins().find((item) => item.id === pluginId) || null;
  }

  async rollback(pluginId, hash) {
    if (!isSnapshotHash(hash)) throw validationError('hash 必须是有效的插件版本快照标识');
    const record = this._recordById(pluginId);
    const snapshot = this._lifecycle.packages[pluginId]?.snapshots.find((item) => item.hash === hash);
    const source = this._snapshotDir(pluginId, hash);
    if (!snapshot || !fs.existsSync(source)) throw notFoundError('没有找到这个插件版本快照');
    if (record.packageHash === hash) return this._public(record);
    await this.deactivateAll();
    const staging = path.join(this.pluginsDir, `.ling-restore-${pluginId}-${randomUUID()}`);
    const previous = path.join(this.pluginsDir, `.ling-previous-${pluginId}-${randomUUID()}`);
    try {
      copyPluginPackage(source, staging);
      fs.renameSync(record.dir, previous);
      try { fs.renameSync(staging, record.dir); }
      catch (error) { fs.renameSync(previous, record.dir); throw error; }
      fs.rmSync(previous, { recursive: true, force: true });
    } catch (error) {
      fs.rmSync(staging, { recursive: true, force: true });
      try { await this.reload(); } catch { /* 保留原始错误 */ }
      throw new AppError('PLUGIN_ROLLBACK_FAILED', `插件版本回滚失败：${error.message}`, { status: 500 });
    }
    await this.reload();
    return this.getPlugins().find((item) => item.id === pluginId);
  }

  async restore(pluginId, hash = null) {
    const archive = this._lifecycle.archives[pluginId];
    if (!archive) throw notFoundError('没有找到这个插件的卸载归档');
    const targetHash = hash || archive.hash;
    if (!isSnapshotHash(targetHash)) throw validationError('hash 必须是有效的插件版本快照标识');
    const snapshot = this._lifecycle.packages[pluginId]?.snapshots.find((item) => item.hash === targetHash);
    const source = this._snapshotDir(pluginId, targetHash);
    if (!snapshot || !fs.existsSync(source)) throw notFoundError('没有找到可恢复的插件版本快照');
    if (!PLUGIN_DIR_NAME_PATTERN.test(archive.entryName)) throw new AppError('PLUGIN_RESTORE_FAILED', '卸载归档的目录名不合法', { status: 500 });
    const target = path.join(this.pluginsDir, archive.entryName);
    if (fs.existsSync(target)) throw new AppError('PLUGIN_RESTORE_CONFLICT', '插件目录已存在，未覆盖现有文件', { status: 409 });
    await this.deactivateAll();
    const staging = path.join(this.pluginsDir, `.ling-unarchive-${pluginId}-${randomUUID()}`);
    try {
      copyPluginPackage(source, staging);
      fs.mkdirSync(this.pluginsDir, { recursive: true });
      fs.renameSync(staging, target);
      const config = this._readConfig();
      config.enabled[pluginId] = true;
      this._writeConfig(config);
      delete this._lifecycle.archives[pluginId];
      this._writeLifecycle();
      await this.reload();
    } catch (error) {
      fs.rmSync(staging, { recursive: true, force: true });
      if (!fs.existsSync(target)) { try { await this.reload(); } catch { /* 保留原始错误 */ } }
      throw new AppError('PLUGIN_RESTORE_FAILED', `恢复已卸载插件失败：${error.message}`, { status: 500 });
    }
    return this.getPlugins().find((item) => item.id === pluginId);
  }

  _discover() {
    fs.mkdirSync(this.pluginsDir, { recursive: true });
    const records = [];
    const seenIds = new Set();
    const entries = fs.readdirSync(this.pluginsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('_') && !entry.name.startsWith('.'))
      .sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      const dir = path.join(this.pluginsDir, entry.name);
      let raw = {};
      let error = null;
      try {
        raw = JSON.parse(fs.readFileSync(path.join(dir, 'plugin.json'), 'utf8'));
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
          raw = {};
          error = 'plugin.json 的顶层必须是 JSON 对象';
        }
      } catch (readError) {
        raw = {};
        error = readError && readError.code === 'ENOENT'
          ? '插件目录缺少 plugin.json'
          : `plugin.json 无法解析：${readError.message}`;
      }

      const fallbackId = entry.name.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'plugin';
      const idValid = typeof raw.id === 'string' && PLUGIN_ID_PATTERN.test(raw.id);
      const id = idValid ? raw.id : fallbackId;
      const problems = [];
      if (error) problems.push(error);
      if (!idValid && !error) problems.push('id 只能使用小写字母、数字和连字符，长度 1–49，且以字母或数字开头');
      if (seenIds.has(id)) problems.push(`插件 id 重复：${id}`);
      seenIds.add(id);
      if (typeof raw.name !== 'string' || raw.name.trim().length === 0) problems.push('缺少 name');
      if (typeof raw.version !== 'string' || raw.version.trim().length === 0) problems.push('缺少 version');
      if (raw.description !== undefined && typeof raw.description !== 'string') problems.push('description 必须是文本');
      if (raw.author !== undefined && typeof raw.author !== 'string') problems.push('author 必须是文本');
      if (raw.defaultEnabled !== undefined && typeof raw.defaultEnabled !== 'boolean') problems.push('defaultEnabled 必须是布尔值');
      const compatibility = normalizePluginCompatibility(raw);
      problems.push(...compatibility.problems);
      const apiVersion = compatibility.apiVersion;

      let serverPath = null;
      if (raw.server !== undefined && raw.server !== null) {
        serverPath = resolveInside(dir, raw.server);
        if (!serverPath) problems.push('server 必须是插件目录内的相对路径');
        else if (!fs.existsSync(serverPath) || !fs.statSync(serverPath).isFile()) {
          problems.push(`找不到服务端入口：${raw.server}`);
          serverPath = null;
        }
      }

      let clientPath = null;
      let clientRel = null;
      if (raw.client !== undefined && raw.client !== null) {
        clientPath = resolveInside(dir, raw.client);
        if (!clientPath) problems.push('client 必须是插件目录内的相对路径');
        else if (!fs.existsSync(clientPath) || !fs.statSync(clientPath).isFile()) {
          problems.push(`找不到界面入口：${raw.client}`);
          clientPath = null;
        } else {
          clientRel = path.relative(dir, clientPath);
        }
      }

      const styles = [];
      const stylesRel = [];
      if (raw.styles !== undefined) {
        if (!Array.isArray(raw.styles)) problems.push('styles 必须是样式文件数组');
        else {
          for (const style of raw.styles) {
            const resolved = resolveInside(dir, style);
            if (!resolved || !fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
              problems.push(`找不到样式文件：${String(style)}`);
              continue;
            }
            styles.push(resolved);
            stylesRel.push(path.relative(dir, resolved));
          }
        }
      }

      const settingsSchema = normalizeSettingsSchema(raw.settings, problems);
      let editor = null;
      if (raw.editor !== undefined) {
        if (!raw.editor || typeof raw.editor !== 'object' || Array.isArray(raw.editor)) {
          problems.push('editor 必须是包含 type 的对象');
        } else if (!['plain', 'markdown', 'rich'].includes(raw.editor.type)) {
          problems.push('editor.type 只能是 plain、markdown 或 rich');
        } else {
          editor = {
            type: raw.editor.type,
            label: typeof raw.editor.label === 'string' && raw.editor.label.trim() ? raw.editor.label.trim().slice(0, 30) : '',
            description: typeof raw.editor.description === 'string' ? raw.editor.description.trim().slice(0, 120) : ''
          };
        }
      }
      const manifest = {
        id,
        name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 80) : entry.name,
        version: typeof raw.version === 'string' && raw.version.trim() ? raw.version.trim().slice(0, 40) : '0.0.0',
        apiVersion,
        compat: compatibility.compat,
        compatibility: { ok: compatibility.compatible, reasons: [...compatibility.problems] },
        description: typeof raw.description === 'string' ? raw.description.trim().slice(0, 400) : '',
        // 分类是展示元数据；缺失或格式不合法时不影响插件加载。
        tags: [...new Set((Array.isArray(raw.tags) ? raw.tags.slice(0, 64) : [raw.tag])
          .filter(tag => typeof tag === 'string' && !/[\u0000-\u001f\u007f]/.test(tag))
          .map(tag => cleanText(tag, 24)).filter(Boolean))].slice(0, 8),
        author: typeof raw.author === 'string' ? raw.author.trim().slice(0, 80) : '',
        defaultEnabled: raw.defaultEnabled !== false,
        accountSocial: raw.accountSocial === true,
        manuscriptAccess: raw.manuscriptAccess === true,
        settings: settingsSchema,
        editor
      };

      records.push({
        id, dir, entryName: entry.name, manifest, serverPath, clientPath, clientRel, stylesRel, styles,
        enabled: manifest.defaultEnabled, active: false,
        error: problems.length ? problems.join('；') : null, _runtime: null
      });
    }
    return records;
  }

  /* ------------------------- 按用户 / 书籍 / 全局隔离的存储 ------------------------- */

  _storagePath(record, kind, scope = {}) {
    // Transient service data must not enter bookroom backups or plugin-history snapshots.
    if (kind === 'ephemeral') return path.join(this.dataDir, 'plugin-ephemeral', record.id, '.runtime.json');
    if (kind === 'shared') return path.join(this.pluginDataDir, record.id, 'shared.json');
    if (scope.bookId) {
      if (!SCOPE_ID_PATTERN.test(scope.bookId)) throw new Error('书籍作用域标识不合法');
      return path.join(this.pluginDataDir, record.id, `${kind === 'settings' ? 'settings-' : ''}book-${scope.bookId}.json`);
    }
    if (scope.userId) {
      if (!SCOPE_ID_PATTERN.test(scope.userId)) throw new Error('用户作用域标识不合法');
      return path.join(this.pluginDataDir, record.id, `${kind === 'settings' ? 'settings-' : ''}user-${scope.userId}.json`);
    }
    if (kind === 'settings') return path.join(this.pluginDataDir, record.id, 'settings-global.json');
    return path.join(this.pluginDataDir, `${record.id}.json`);
  }

  _scopeFromAls(fixedScope = null) {
    if (fixedScope) return fixedScope;
    if (this.storageMode === 'global') return {};
    const current = this._als.getStore() || {};
    const userId = current.userId || current.actor?.id || null;
    if (!userId) {
      throw new AppError('PLUGIN_SCOPE_REQUIRED', '插件存储只能在已登录用户或书籍请求的上下文中访问', { status: 403 });
    }
    // ctx.storage 永远按用户隔离；按书隔离请使用 ctx.bookStorage(bookId)。
    return { userId };
  }

  _makeStorage(record, { kind = 'data', fixedScope = null } = {}) {
    if (fixedScope || this.storageMode === 'global') {
      return this._rawStorage(record, kind, this._scopeFromAls(fixedScope));
    }
    // 用户模式：返回动态门面，每次调用时按当前请求的 ALS 解析用户文件。
    // 插件可以在 activate() 中提前保存 ctx.storage 引用，而不会固定在启动时的空用户上。
    const resolve = () => this._scopeFromAls(null);
    return {
      get: (key, fallback = null) => this._rawStorage(record, kind, resolve()).get(key, fallback),
      set: (key, value) => this._rawStorage(record, kind, resolve()).set(key, value),
      update: (key, updater, fallback = null) => this._rawStorage(record, kind, resolve()).update(key, updater, fallback)
    };
  }

  _rawStorage(record, kind, scope) {
    const filePath = this._storagePath(record, kind, scope);
    const cacheKey = `${record.id}:${kind}:${filePath}`;
    if (this._storageFacades.has(cacheKey)) return this._storageFacades.get(cacheKey);
    const load = () => {
      if (!fs.existsSync(filePath)) return {};
      try {
        const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('顶层应为对象');
        return data;
      } catch (error) {
        throw new AppError('PLUGIN_STORAGE_CORRUPTED', `插件数据文件无法解析：${path.basename(filePath)}（${error.message}）`, { status: 500 });
      }
    };
    let data = load();
    const assertKey = (key) => {
      if (typeof key !== 'string' || key.length === 0 || key.length > 120) throw new Error('storage 的 key 必须是 1–120 个字符的字符串');
    };
    const storage = {
      get: (key, fallback = null) => {
        assertKey(key);
        return Object.prototype.hasOwnProperty.call(data, key) ? cloneJson(data[key]) : cloneJson(fallback);
      },
      set: (key, value) => {
        assertKey(key);
        if (value === undefined) delete data[key];
        else data[key] = cloneJson(value);
        atomicWriteJson(filePath, data);
      },
      update: (key, updater, fallback = null) => {
        assertKey(key);
        if (typeof updater !== 'function') throw new Error('storage.update 的第二个参数必须是函数');
        const current = Object.prototype.hasOwnProperty.call(data, key) ? cloneJson(data[key]) : cloneJson(fallback);
        storage.set(key, updater(current));
        return storage.get(key);
      }
    };
    this._storageFacades.set(cacheKey, storage);
    return storage;
  }

  /** 旧版单机数据（plugin-data/<id>.json）在首次注册账号后归属给书库主人。 */
  claimLegacyData(userId) {
    if (!userId || !SCOPE_ID_PATTERN.test(userId) || !fs.existsSync(this.pluginDataDir)) return [];
    const migrated = [];
    for (const entry of fs.readdirSync(this.pluginDataDir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
      const pluginId = entry.name.slice(0, -5);
      if (!PLUGIN_ID_PATTERN.test(pluginId)) continue;
      const from = path.join(this.pluginDataDir, entry.name);
      const to = path.join(this.pluginDataDir, pluginId, `user-${userId}.json`);
      if (fs.existsSync(to)) continue;
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.renameSync(from, to);
      migrated.push(pluginId);
    }
    this._storageFacades.clear();
    return migrated;
  }

  _currentActor() {
    const scope = this._als.getStore();
    if (scope?.actor) return scope.actor;
    if (this.localActor) return this.localActor;
    return null;
  }

  _actorById(actorId) {
    if (!actorId) return null;
    if (this.localActor && this.localActor.id === actorId) return this.localActor;
    return this.auth?.findUserById(actorId) || { id: actorId, username: '', displayName: '', role: 'member' };
  }

  /* ------------------------- 插件接口的书籍权限边界 ------------------------- */

  _assertBookAccess(actor, bookId, need = 'viewer') {
    if (!actor || !actor.id) throw forbiddenError('请先登录');
    let role = null;
    try { role = this.store?.getBookRole ? this.store.getBookRole(bookId, actor.id) : null; } catch { role = null; }
    const allowed = role === 'owner' || role === 'editor' || (role === 'viewer' && need === 'viewer');
    if (!allowed) {
      throw forbiddenError(need === 'viewer' ? '你没有访问这本书的权限' : '你需要这本书的编辑权限');
    }
    return role;
  }

  /**
   * 按书共享的插件数据也必须经过当前请求 actor 的权限检查：
   * 书主/编辑者/查看者均可读，只有书主与编辑者可以写。不能把未校验的 bookId 直接变成存储路径。
   */
  _bookStorage(record, targetBookId) {
    if (!SCOPE_ID_PATTERN.test(String(targetBookId || ''))) throw new Error('bookStorage 需要合法的书籍 id');
    const pluginHost = this;
    const storage = (need) => {
      const actor = pluginHost._currentActor();
      pluginHost._assertBookAccess(actor, targetBookId, need);
      return pluginHost._rawStorage(record, 'data', { bookId: targetBookId });
    };
    return {
      get: (key, fallback = null) => storage('viewer').get(key, fallback),
      set: (key, value) => storage('editor').set(key, value),
      update: (key, updater, fallback = null) => storage('editor').update(key, updater, fallback)
    };
  }

  /* ------------------------------- 插件设置 ------------------------------- */

  _recordById(pluginId) {
    const record = this.records.find((item) => item.id === pluginId);
    if (!record) throw notFoundError('没有找到这个插件');
    return record;
  }

  getSettingsSchema(pluginId) {
    const record = this._recordById(pluginId);
    return { pluginId, fields: cloneJson(record.manifest.settings || []) };
  }

  getSettings(pluginId, { userId = null, bookId = null } = {}) {
    const record = this._recordById(pluginId);
    const values = {};
    for (const field of record.manifest.settings || []) {
      const scope = field.scope === 'global' ? {} : field.scope === 'book' ? (bookId ? { bookId } : null) : (userId ? { userId } : null);
      if (scope === null) { values[field.key] = cloneJson(field.default); continue; }
      const storage = this._makeStorage(record, { kind: 'settings', fixedScope: scope });
      const raw = storage.get(field.key, undefined);
      try { values[field.key] = raw === undefined ? cloneJson(field.default) : coerceSettingValue(field, raw); }
      catch { values[field.key] = cloneJson(field.default); }
    }
    return values;
  }

  async updateSettings(pluginId, rawValues, { actor, bookId = null } = {}) {
    const record = this._recordById(pluginId);
    if (!record.active) throw notFoundError('插件不存在或尚未启用');
    if (!actor) throw forbiddenError('请先登录');
    // 即使这次只更新用户级字段，只要请求带了书籍作用域，就不能借返回值读取别人的书籍设置。
    if (bookId) this._assertBookAccess(actor, bookId, 'viewer');
    const values = rawValues && typeof rawValues === 'object' && !Array.isArray(rawValues) ? rawValues : {};
    const fields = record.manifest.settings || [];
    if (!fields.length) throw validationError('这个插件没有可配置的设置项');
    const updates = [];
    for (const field of fields) {
      if (!Object.prototype.hasOwnProperty.call(values, field.key)) continue;
      const coerced = coerceSettingValue(field, values[field.key]);
      if (field.scope === 'global') {
        if (!['owner', 'admin', 'steward'].includes(actor.role)) throw forbiddenError('只有管理员可以修改全局插件设置');
        updates.push({ field, value: coerced, scope: {} });
      } else if (field.scope === 'book') {
        if (!bookId || !this.store) throw validationError('这项设置需要先指定一本书');
        this._assertBookAccess(actor, bookId, 'editor');
        updates.push({ field, value: coerced, scope: { bookId } });
      } else {
        updates.push({ field, value: coerced, scope: { userId: actor.id } });
      }
    }
    for (const item of updates) {
      const storage = this._makeStorage(record, { kind: 'settings', fixedScope: item.scope });
      storage.set(item.field.key, item.value);
    }
    // 重新激活该插件，让它在下次请求时读取新设置。
    if (updates.length) {
      await this._deactivate(record);
      await this._activate(record);
    }
    return this.getSettings(pluginId, { userId: actor.id, bookId });
  }

  /* ------------------------------- 生命周期 ------------------------------- */

  async _activate(record) {
    const runtime = { routes: [], events: new Map(), disposers: [], storage: null };
    const pluginHost = this;
    try {
      const storage = this._makeStorage(record, { kind: 'data' });
      runtime.storage = storage;
      const ctx = {
        plugin: Object.freeze({ ...record.manifest }),
        filesDir: path.join(this.dataDir, 'plugin-files', record.id),
        get core() { return pluginHost.core.forActor(pluginHost._currentActor()); },
        get user() { return pluginHost._als.getStore()?.actor || pluginHost.localActor || null; },
        get bookId() { return pluginHost._als.getStore()?.bookId || null; },
        storage,
        ...(record.manifest.accountSocial ? {
          get ephemeralStorage() { return pluginHost._rawStorage(record, 'ephemeral', {}); }
        } : {}),
        ...(record.id === 'ebook-reader' ? {
          registerReadingShelf(provider) { runtime.readingShelf = provider; }
        } : {}),
        bookStorage: (bookId) => pluginHost._bookStorage(record, bookId),
        settings: {
          all: () => {
            const scope = pluginHost._als.getStore() || {};
            return pluginHost.getSettings(record.id, { userId: scope.actor?.id || null, bookId: scope.bookId || null });
          },
          get: (key, fallback = null) => {
            const scope = pluginHost._als.getStore() || {};
            const all = pluginHost.getSettings(record.id, { userId: scope.actor?.id || null, bookId: scope.bookId || null });
            return Object.prototype.hasOwnProperty.call(all, key) ? all[key] : fallback;
          }
        },
        log: (...args) => this.logger.info(`[plugin:${record.id}]`, ...args),
        on: (event, handler) => {
          if (typeof event !== 'string' || !EVENT_NAME_PATTERN.test(event)) throw new Error('事件名只能使用小写字母、数字、下划线、点和连字符');
          if (typeof handler !== 'function') throw new Error('事件处理函数必须是函数');
          if (!runtime.events.has(event)) runtime.events.set(event, []);
          const list = runtime.events.get(event);
          list.push(handler);
          return () => {
            const index = list.indexOf(handler);
            if (index !== -1) list.splice(index, 1);
          };
        },
        route: (method, routePath, handler, { streamBody = false } = {}) => {
          const verb = String(method).toUpperCase();
          if (!ROUTE_METHODS.has(verb)) throw new Error(`不支持的请求方法：${method}`);
          const normalized = normalizeRoutePath(routePath);
          if (typeof handler !== 'function') throw new Error('接口处理函数必须是函数');
          if (runtime.routes.some((item) => item.method === verb && item.path === normalized)) throw new Error(`重复注册的接口：${verb} ${normalized}`);
          const compiled = routeRegex(normalized);
          runtime.routes.push({ method: verb, path: normalized, regex: compiled.regex, names: compiled.names, handler, streamBody });
        }
      };

      if (record.serverPath) {
        const moduleUrl = `${pathToFileURL(record.serverPath).href}?t=${Date.now()}-${Math.random().toString(36).slice(2)}`;
        const mod = await import(moduleUrl);
        const activate = typeof mod.activate === 'function' ? mod.activate
          : mod.default && typeof mod.default.activate === 'function' ? mod.default.activate
            : typeof mod.default === 'function' ? mod.default : null;
        if (!activate) throw new Error('服务端入口没有导出 activate(ctx)');
        // 插件激活期间允许它读取自己的默认设置；不赋予任何未登录用户的 data 访问能力。
        const result = await this._als.run({ actor: this.localActor, userId: this.localActor?.id || null, bookId: null, activating: true }, () => activate(ctx));
        if (typeof result === 'function') runtime.disposers.push(result);
        else if (result && typeof result.dispose === 'function') runtime.disposers.push(() => result.dispose());
      }

      record._runtime = runtime;
      record.active = true;
      record.error = null;
      this._routes.set(record.id, runtime.routes);
      for (const [event, handlers] of runtime.events) {
        if (!this._events.has(event)) this._events.set(event, new Map());
        this._events.get(event).set(record.id, handlers);
      }
      return true;
    } catch (error) {
      record.error = `加载失败：${error.message}`;
      record.active = false;
      record._runtime = null;
      this.logger.error(`[plugin:${record.id}] ${record.error}`);
      return false;
    }
  }

  async _deactivate(record) {
    this._routes.delete(record.id);
    for (const [event, byPlugin] of [...this._events.entries()]) {
      byPlugin.delete(record.id);
      if (byPlugin.size === 0) this._events.delete(event);
    }
    const runtime = record._runtime;
    if (runtime) {
      for (const dispose of [...runtime.disposers].reverse()) {
        try { await dispose(); }
        catch (error) { this.logger.error(`[plugin:${record.id}] 停用清理失败：`, error); }
      }
    }
    record._runtime = null;
    record.active = false;
  }

  _public(record) {
    const runtime = record._runtime;
    const active = Boolean(record.active && runtime);
    return {
      id: record.id,
      name: record.manifest.name,
      version: record.manifest.version,
      apiVersion: record.manifest.apiVersion,
      compat: record.manifest.compat,
      compatibility: record.manifest.compatibility,
      description: record.manifest.description,
      tags: record.manifest.tags.slice(),
      tag: record.manifest.tags[0] || null,
      author: record.manifest.author,
      defaultEnabled: record.manifest.defaultEnabled,
      enabled: record.enabled,
      active: record.active,
      error: record.error,
      clientUrl: active && record.clientRel ? assetUrl(record.id, record.clientRel) : null,
      styles: active ? record.stylesRel.map((style) => assetUrl(record.id, style)) : [],
      settingsSchema: record.manifest.settings || [],
      editor: record.manifest.editor || null,
      packageHash: record.packageHash || null,
      history: this.getPluginHistory(record.id),
      capabilities: {
        server: Boolean(record.serverPath),
        manuscripts: Boolean(record.serverPath && record.manifest.manuscriptAccess),
        client: Boolean(record.clientPath),
        editor: Boolean(record.manifest.editor),
        routes: runtime ? runtime.routes.map((route) => `${route.method} ${route.path}`) : [],
        events: runtime ? [...runtime.events.keys()] : []
      }
    };
  }

  getPlugins() { return this.records.map((record) => this._public(record)); }

  /** 给管理界面与 API 消费者的宿主契约；不泄露数据目录等本机路径。 */
  getRuntimeInfo() {
    return {
      appVersion: APP_VERSION,
      libraryVersion: LIBRARY_VERSION,
      formatVersion: PLUGIN_FORMAT_VERSION,
      pluginApiVersions: [...PLUGIN_API_VERSIONS],
      pluginFormatVersions: [...PLUGIN_FORMAT_VERSIONS]
    };
  }

  async setEnabled(pluginId, enabled) {
    if (typeof enabled !== 'boolean') throw validationError('enabled 必须是布尔值');
    const record = this._recordById(pluginId);
    const config = this._readConfig();
    config.enabled[pluginId] = enabled;
    this._writeConfig(config);
    await this.reload();
    return this.getPlugins().find((item) => item.id === pluginId);
  }

  async emit(event, payload) {
    const byPlugin = this._events.get(event);
    if (!byPlugin || byPlugin.size === 0) return;
    const actorId = payload?.actorId || payload?.actor?.id || null;
    const actor = payload?.actor || (actorId ? this._actorById(actorId) : null);
    const scope = { actor, userId: actor?.id || actorId || null, bookId: payload?.bookId || payload?.book?.id || payload?.chapter?.bookId || null };
    await this._als.run(scope, async () => {
      for (const [pluginId, handlers] of [...byPlugin.entries()]) {
        for (const handler of [...handlers]) {
          try { await handler(payload); }
          catch (error) { this.logger.error(`[plugin:${pluginId}] 事件 ${event} 的处理函数出错：`, error); }
        }
      }
    });
  }

  _socialAccounts() {
    if (this.localActor || !this.auth) return null;
    const auth = this.auth;
    const project = (user) => user && !user.disabled ? {
      id: user.id, username: user.username, displayName: user.displayName
    } : null;
    return Object.freeze({
      findByUsername: (username) => typeof username === 'string' && /^[A-Za-z0-9_]{3,24}$/.test(username)
        ? project(auth.listUsers().find((user) => user.username.toLowerCase() === username.toLowerCase())) : null,
      findById: (id) => project(auth.findUserById(id)),
      isSessionActive: (userId, sessionId) => auth.isSessionActive(userId, sessionId),
      getBookTitle: (userId, bookId) => {
        const user = auth.findUserById(userId);
        if (!project(user) || typeof bookId !== 'string' || !SCOPE_ID_PATTERN.test(bookId)) return null;
        return this.store?.getVisibleBookTitle(bookId, userId) ?? null;
      }
    });
  }

  _readingAccess(record, actor) {
    if (!actor?.id || !this.store || !['ebook-reader', 'writing-friends'].includes(record.id)) return {};
    const store = this.store;
    const active = id => { const user = this.auth?.findUserById(id); return Boolean(user && !user.disabled); };
    const manage = ['owner', 'steward', 'admin'].includes(actor.role);
    const listOwn = () => store.listBooksForDisposition(actor.id).filter(book => !book.trashedAt);
    const owned = (id, owner = actor.id, key) => active(owner) ? store.getReadingBook(id, owner, key) : null;
    const chapter = (id, owner, chapterId, key) => active(owner) ? store.getReadingChapter(id, owner, chapterId, key) : null;
    if (record.id === 'writing-friends') {
      const shelf = this.records.find(item => item.id === 'ebook-reader' && item.active);
      const provider = shelf?._runtime?.readingShelf;
      const shared = () => this._rawStorage(shelf, 'shared', {});
      return {
        readingBooks: { listOwn, owned, chapter },
        readingShelf: provider ? {
          list: () => provider.list(shared(), store.readingOffers(active)),
          get: id => provider.get(shared(), store.readingOffers(active), id)
        } : null
      };
    }
    const offers = () => store.readingOffers(active);
    return { readingBooks: {
      listOwn, owned, chapter, offers,
      setOffer: (bookId, offer) => store.setReadingOffer(bookId, actor.id, offer),
      review: (id, listed) => {
        if (!manage) throw forbiddenError('只有书房管理员可以管理推荐书架');
        const offer = offers().find(item => item.id === id);
        if (!offer) return false;
        store.setReadingOffer(offer.bookId, offer.ownerId, { id, listed });
        return true;
      }
    } };
  }

  async dispatch(pluginId, method, pathname, { req, res, query = {}, body, readBody, resolveActor, actor = null, bookId = null, sessionId = null }) {
    const record = this.records.find((item) => item.id === pluginId);
    if (!record || !record.active || !record._runtime) throw notFoundError('插件不存在或尚未启用');
    const runtime = record._runtime;
    const verb = method.toUpperCase();
    const normalized = pathname.length > 1 ? pathname.replace(/\/+$/, '') || '/' : pathname;
    let matched = null;
    let params = {};
    for (const route of runtime.routes) {
      if (route.method !== verb) continue;
      const result = route.regex.exec(normalized);
      if (!result) continue;
      matched = route;
      params = {};
      route.names.forEach((name, index) => { params[name] = decodeURIComponent(result[index + 1]); });
      break;
    }
    if (!matched) throw notFoundError('插件没有提供这个接口');
    if (readBody && !matched.streamBody) body = await readBody();
    const isActive = () => record.active && record._runtime === runtime && this._routes.get(record.id) === runtime.routes;
    if (!isActive()) throw notFoundError('插件不存在或尚未启用');
    const scopedActor = actor || this.localActor;
    // 书籍作用域既可能来自查询串/请求体，也可能来自 /books/:bookId/... 这样的路径参数。
    // 在进入插件代码前统一确认成员身份；具体的读写动作再由 bookStorage/core/settings 各自按角色限制。
    const requested = bookId || (typeof body?.bookId === 'string' && body.bookId) || query.bookId;
    const requestedBookId = typeof requested === 'string' && requested ? requested : null;
    const routeBookId = typeof params.bookId === 'string' && params.bookId ? params.bookId : null;
    const candidateBookId = requestedBookId || routeBookId;
    // 格式不合法时留给插件路由自行返回校验错误；它不可能指向真实书稿。
    const effectiveBookId = candidateBookId && SCOPE_ID_PATTERN.test(candidateBookId) ? candidateBookId : null;
    if (effectiveBookId) this._assertBookAccess(scopedActor, effectiveBookId, 'viewer');
    const scope = { actor: scopedActor, userId: scopedActor?.id || null, bookId: effectiveBookId };
    const pluginHost = this;
    const hasManuscripts = record.manifest.manuscriptAccess && this.store;
    let requestActive = true;
    const manuscriptScope = {
      pluginId: record.id, actorId: scopedActor?.id, localMode: Boolean(this.localActor),
      ownerIsActive: (id) => {
        const owner = this.auth?.findUserById(id);
        return Boolean(owner && !owner.disabled);
      }
    };
    const canReadManuscripts = () => requestActive && !res.headersSent && !res.writableEnded && this._als.getStore() === scope
      && Boolean(scopedActor?.id && record.active && this.records.includes(record)
        && (this.localActor || this.auth?.isSessionActive(scopedActor.id, sessionId)));
    const manuscripts = hasManuscripts ? Object.freeze({
      list: () => canReadManuscripts() ? this.store.listPluginManuscripts(manuscriptScope) : [],
      get: (id) => canReadManuscripts() && typeof id === 'string' ? this.store.getPluginManuscript(manuscriptScope, id) : null,
      getChapter: (id, chapterId) => canReadManuscripts() && typeof id === 'string' && typeof chapterId === 'string'
        ? this.store.getPluginManuscriptChapter(manuscriptScope, id, chapterId) : null
    }) : null;
    if (manuscripts) res.setHeader('Cache-Control', 'no-store');
    try { return await this._als.run(scope, () => matched.handler({
      req, res, params, query, body,
      ...this._readingAccess(record, scopedActor),
      ...(matched.streamBody ? { get currentActor() { return requestActive && isActive() ? resolveActor?.() ?? null : null; } } : {}),
      ...(manuscripts ? { manuscripts } : {}),
      get core() { return pluginHost.core.forActor(pluginHost._currentActor()); },
      get user() { return scopedActor; },
      actor: scopedActor,
      bookId: scope.bookId,
      storage: record._runtime.storage,
      settings: {
        all: () => this.getSettings(record.id, { userId: scopedActor?.id || null, bookId: scope.bookId }),
        get: (key, fallback = null) => {
          const all = this.getSettings(record.id, { userId: scopedActor?.id || null, bookId: scope.bookId });
          return Object.prototype.hasOwnProperty.call(all, key) ? all[key] : fallback;
        }
      },
      bookStorage: (targetBookId) => this._bookStorage(record, targetBookId),
      ...(record.manifest.accountSocial ? {
        accounts: this._socialAccounts(),
        get sharedStorage() { return pluginHost._rawStorage(record, 'shared', {}); },
        sessionId
      } : {}),
      plugin: this._public(record)
    })); }
    finally { requestActive = false; }
  }

  resolveAsset(pluginId, relativePath) {
    const record = this.records.find((item) => item.id === pluginId);
    if (!record || !record.active) return null;
    const resolved = resolveInside(record.dir, relativePath);
    if (!resolved) return null;
    let stat;
    try { stat = fs.statSync(resolved); } catch { return null; }
    if (!stat.isFile()) return null;
    try {
      const realBase = fs.realpathSync(record.dir);
      const realFile = fs.realpathSync(resolved);
      const relative = path.relative(realBase, realFile);
      if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return null;
      return realFile;
    } catch { return null; }
  }
}
