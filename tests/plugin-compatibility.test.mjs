import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PluginHost } from '../src/plugin-host.mjs';
import { createApplication } from '../src/application.mjs';
import { catalogTags, extensionTags, filterExtensions } from '../public/src/extension-catalog.mjs';
import {
  APP_VERSION, LIBRARY_VERSION, PLUGIN_API_VERSIONS, PLUGIN_FORMAT_VERSION,
  compareSemver, parseSemver, normalizePluginCompatibility
} from '../src/compat.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const quietLogger = { error() {}, warn() {}, log() {}, info() {} };
const newerAppVersion = APP_VERSION.replace(/\d+$/, value => String(Number(value) + 1));

function writePlugin(root, id, manifest) {
  const dir = path.join(root, id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({ id, name: id, version: '1.0.0', ...manifest }));
}

test('语义版本比较与插件兼容声明：规范值、旧插件默认值及声明错误', () => {
  assert.deepEqual(parseSemver('1.20.3'), { major: 1, minor: 20, patch: 3 });
  assert.equal(parseSemver('v0.2.0'), null);
  assert.equal(parseSemver('0.2'), null);
  assert.equal(parseSemver('0.2.0-beta.1'), null);
  assert.equal(compareSemver('0.2.0', '0.2.0'), 0);
  assert.ok(compareSemver('0.10.0', '0.9.9') > 0);
  assert.ok(compareSemver('1.0.0', '0.99.99') > 0);
  assert.ok(compareSemver('0.2.0', '0.2.1') < 0);
  assert.throws(() => compareSemver('0.2', '0.2.0'), /x\.y\.z/);

  const legacy = normalizePluginCompatibility({});
  assert.equal(legacy.compatible, true);
  assert.equal(legacy.apiVersion, 1);
  assert.deepEqual(legacy.compat, { minAppVersion: '0.0.0', formatVersion: PLUGIN_FORMAT_VERSION });
  const current = normalizePluginCompatibility({ apiVersion: 2, compat: { minAppVersion: '0.2.0', formatVersion: 2 } });
  assert.equal(current.compatible, true);
  assert.deepEqual(current.problems, []);
  assert.match(normalizePluginCompatibility({ apiVersion: '2' }).problems.join(), /apiVersion 仅支持/);
  assert.match(normalizePluginCompatibility({ compat: [] }).problems.join(), /compat 必须是/);
  assert.match(normalizePluginCompatibility({ compat: { minAppVersion: '>=0.2.0' } }).problems.join(), /minAppVersion 必须是/);
  assert.match(normalizePluginCompatibility({ compat: { formatVersion: '2' } }).problems.join(), /formatVersion 必须是正整数/);
  assert.match(normalizePluginCompatibility({ apiVersion: 2, compat: { minAppVersion: '0.2.1' } }, { appVersion: '0.2.0' }).problems.join(), /需要翎 0\.2\.1.*当前为 0\.2\.0/);
  assert.match(normalizePluginCompatibility({ apiVersion: 2, compat: { formatVersion: 3 } }).problems.join(), /书稿格式版本不兼容.*需要 v3.*当前支持 v2/);
});

test('插件宿主在激活前拒绝不兼容清单；兼容及旧格式默认声明仍可加载', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ling-compat-plugins-'));
  const pluginsDir = path.join(root, 'plugins');
  const dataDir = path.join(root, 'data');
  fs.mkdirSync(pluginsDir, { recursive: true });
  try {
    writePlugin(pluginsDir, 'good-current', { apiVersion: 2, compat: { minAppVersion: '0.2.0', formatVersion: 2 } });
    writePlugin(pluginsDir, 'legacy-plugin', { description: '没有显式声明版本，按旧契约运行' });
    writePlugin(pluginsDir, 'future-api', { apiVersion: 3 });
    writePlugin(pluginsDir, 'needs-newer-app', { apiVersion: 2, compat: { minAppVersion: newerAppVersion, formatVersion: 2 } });
    writePlugin(pluginsDir, 'future-format', { apiVersion: 2, compat: { minAppVersion: '0.2.0', formatVersion: 3 } });
    writePlugin(pluginsDir, 'old-format', { apiVersion: 2, compat: { formatVersion: 1 } });
    writePlugin(pluginsDir, 'bad-version', { apiVersion: 2, compat: { minAppVersion: '>=0.2.0' } });
    writePlugin(pluginsDir, 'bad-compat', { apiVersion: 2, compat: [] });
    writePlugin(pluginsDir, 'bad-format-type', { apiVersion: 2, compat: { formatVersion: '2' } });
    writePlugin(pluginsDir, 'bad-api-type', { apiVersion: '2' });
    writePlugin(pluginsDir, 'incompatible-editor', {
      apiVersion: 99, compat: { minAppVersion: '0.1.0', formatVersion: 2 },
      editor: { type: 'plain', label: '未来编辑器' }, client: 'client.js'
    });
    fs.writeFileSync(path.join(pluginsDir, 'incompatible-editor', 'client.js'), 'export function activate() { return () => {}; }');

    const host = new PluginHost({ pluginsDir, dataDir, core: null, logger: quietLogger });
    await host.reload();
    const info = host.getRuntimeInfo();
    assert.equal(info.appVersion, APP_VERSION);
    assert.equal(info.formatVersion, LIBRARY_VERSION);
    assert.deepEqual(info.pluginApiVersions, [...PLUGIN_API_VERSIONS]);
    assert.deepEqual(info.pluginFormatVersions, [2]);
    const byId = Object.fromEntries(host.getPlugins().map((plugin) => [plugin.id, plugin]));
    assert.equal(byId['good-current'].active, true);
    assert.equal(byId['good-current'].apiVersion, 2);
    assert.deepEqual(byId['good-current'].compat, { minAppVersion: '0.2.0', formatVersion: 2 });
    assert.deepEqual(byId['good-current'].compatibility, { ok: true, reasons: [] });
    assert.equal(byId['legacy-plugin'].active, true);
    assert.equal(byId['legacy-plugin'].apiVersion, 1);
    assert.deepEqual(byId['legacy-plugin'].compat, { minAppVersion: '0.0.0', formatVersion: 2 });
    assert.equal(byId['legacy-plugin'].compatibility.ok, true);

    const expectedErrors = {
      'future-api': /apiVersion 仅支持 v1、v2.*声明为 3/,
      'needs-newer-app': /^需要翎 \d+\.\d+\.\d+ 或更高版本，当前为 \d+\.\d+\.\d+$/,
      'future-format': /书稿格式版本不兼容.*需要 v3.*当前支持 v2/,
      'old-format': /书稿格式版本不兼容.*需要 v1.*当前支持 v2/,
      'bad-version': /minAppVersion 必须是 x\.y\.z/,
      'bad-compat': /compat 必须是/,
      'bad-format-type': /formatVersion 必须是正整数/,
      'bad-api-type': /apiVersion 仅支持 v1、v2/
    };
    for (const [id, pattern] of Object.entries(expectedErrors)) {
      const plugin = byId[id];
      assert.equal(plugin.active, false, `${id} 不应被激活`);
      assert.equal(plugin.enabled, true, `${id} 保留启用偏好，但版本校验失败`);
      assert.equal(plugin.compatibility.ok, false, id);
      assert.match(plugin.error, pattern, id);
      assert.match(plugin.compatibility.reasons.join('；'), pattern, id);
    }
    assert.equal(byId['incompatible-editor'].active, false);
    assert.equal(byId['incompatible-editor'].compatibility.ok, false);
    assert.equal(byId['incompatible-editor'].enabled, true, '保留启用偏好，但兼容性校验失败仍不可激活');
    assert.equal(byId['incompatible-editor'].capabilities.editor, true, '仍可展示清单声明的能力，但不能激活编辑器');
    assert.equal(byId['incompatible-editor'].clientUrl, null, '不兼容的编辑器不能获得客户端入口');
    assert.equal(byId['incompatible-editor'].capabilities.client, true, '入口存在但不激活');
    assert.equal(Object.hasOwn(byId['future-api'], '_runtime'), false);
    // 开关不绕过兼容性检查；手动启用后仍保持不可用。
    const afterEnable = await host.setEnabled('future-api', true);
    assert.equal(afterEnable.active, false);
    assert.match(afterEnable.error, /apiVersion 仅支持/);
    // 兼容插件可正常停用/启用，说明拒绝逻辑只针对不兼容清单。
    assert.equal((await host.setEnabled('good-current', false)).active, false);
    assert.equal((await host.setEnabled('good-current', true)).active, true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('插件接口公开宿主契约与兼容声明，内置插件均显式声明；未知书稿版本拒绝打开', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ling-compat-api-'));
  const dataDir = path.join(root, 'data');
  const app = await createApplication({ dataDir, pluginsDir: path.join(projectRoot, 'plugins'), logger: quietLogger, authMode: 'local', backupIntervalMs: 0 });
  try {
    const base = (await app.listen(0, '127.0.0.1')).url;
    const health = await fetch(base + '/api/health').then((response) => response.json());
    assert.equal(health.version, APP_VERSION);
    assert.equal(health.libraryVersion, LIBRARY_VERSION);
    const listed = await fetch(base + '/api/plugins').then((response) => response.json());
    assert.deepEqual(listed.host, {
      appVersion: APP_VERSION, libraryVersion: 2, formatVersion: 2,
      pluginApiVersions: [1, 2], pluginFormatVersions: [2]
    });
    const builtInIds = ['daily-goal', 'editor-markdown', 'editor-plaintext', 'editor-richtext', 'export-book', 'inspiration-inbox', 'music-companion', 'pomodoro-timer'];
    for (const id of builtInIds) {
      const plugin = listed.plugins.find(item => item.id === id);
      assert.ok(plugin, id);
      const manifest = JSON.parse(fs.readFileSync(path.join(projectRoot, 'plugins', plugin.id, 'plugin.json'), 'utf8'));
      assert.equal(manifest.apiVersion, 2, plugin.id);
      assert.ok(parseSemver(manifest.compat?.minAppVersion), plugin.id);
      assert.equal(manifest.compat.formatVersion, PLUGIN_FORMAT_VERSION, plugin.id);
      assert.equal(plugin.apiVersion, manifest.apiVersion, plugin.id);
      assert.deepEqual(plugin.compat, manifest.compat, plugin.id);
      assert.deepEqual(plugin.compatibility, { ok: true, reasons: [] }, plugin.id);
      assert.equal(plugin.active, true, plugin.id);
      assert.equal(Object.hasOwn(manifest, 'tag'), false, plugin.id);
      assert.ok(Array.isArray(manifest.tags) && manifest.tags.length >= 1 && manifest.tags.length <= 8, plugin.id);
      assert.equal(new Set(manifest.tags).size, manifest.tags.length, plugin.id);
      for (const tag of manifest.tags) {
        assert.equal(typeof tag, 'string', plugin.id);
        assert.ok(tag.length > 0 && tag.length <= 24 && tag === tag.trim() && !/[\u0000-\u001f\u007f]/.test(tag), plugin.id);
      }
      assert.deepEqual(plugin.tags, manifest.tags, plugin.id);
      assert.equal(plugin.tag, manifest.tags[0], plugin.id);
    }
    const toggled = await fetch(base + '/api/plugins/export-book/enabled', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: false }) }).then((response) => response.json());
    assert.deepEqual(toggled.host.pluginFormatVersions, [2]);
    assert.equal(toggled.plugin.tag, '导出');
    await fetch(base + '/api/plugins/export-book/enabled', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: true }) });
  } finally {
    await app.close();
  }
  // 比当前宿主更新的磁盘格式必须拒读，且不能改写原文件。
  const futureData = path.join(root, 'future-data');
  fs.mkdirSync(futureData, { recursive: true });
  const futureLibrary = JSON.stringify({ version: 99, books: [], trash: { chapters: [] } });
  fs.writeFileSync(path.join(futureData, 'library.json'), futureLibrary);
  await assert.rejects(
    () => createApplication({ dataDir: futureData, pluginsDir: path.join(root, 'empty-plugins'), logger: quietLogger, authMode: 'local', backupIntervalMs: 0 }),
    /不支持的书库版本：99。当前版本为 2/
  );
  assert.equal(fs.readFileSync(path.join(futureData, 'library.json'), 'utf8'), futureLibrary);
  fs.rmSync(root, { recursive: true, force: true });
});

test('API 公开作者的多标签，兼容单标签和无标签插件', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ling-plugin-tags-'));
  const pluginsDir = path.join(root, 'plugins');
  let app;
  try {
    writePlugin(pluginsDir, 'daily-goal', {}); // 旧版内置插件也不能根据 ID 补写类别。
    writePlugin(pluginsDir, 'tool-1', { name: '工具 1', tags: ['  写作效率  ', '统计', '统计', 2, '非法\n标签'], tag: '忽略旧分类', description: '每日进度' });
    writePlugin(pluginsDir, 'tool-2', { name: '工具 2', tag: '写作效率' });
    writePlugin(pluginsDir, 'too-long', { tag: '字'.repeat(25) });
    writePlugin(pluginsDir, 'empty-tag', { tag: '　' });
    writePlugin(pluginsDir, 'old-tags', { tags: ['写作效率'] });
    writePlugin(pluginsDir, 'array-tag', { tag: ['写作效率'] });
    writePlugin(pluginsDir, 'control-tag', { tag: '写作\n效率' });
    writePlugin(pluginsDir, 'explicit-uncategorized', { tag: '未分类' });
    app = await createApplication({ dataDir: path.join(root, 'data'), pluginsDir, logger: quietLogger, authMode: 'local', backupIntervalMs: 0 });
    const base = (await app.listen(0, '127.0.0.1')).url;
    const response = await fetch(base + '/api/plugins');
    assert.equal(response.status, 200);
    const { plugins } = await response.json();
    const byId = Object.fromEntries(plugins.map(plugin => [plugin.id, plugin]));

    assert.equal(byId['tool-1'].tag, '写作效率');
    assert.deepEqual(byId['tool-1'].tags, ['写作效率', '统计']);
    assert.equal(byId['too-long'].tag, '字'.repeat(24));
    for (const id of ['daily-goal', 'empty-tag', 'array-tag', 'control-tag']) {
      assert.equal(byId[id].tag, null, id);
      assert.equal(byId[id].active, true, id);
      assert.deepEqual(catalogTags(byId[id]), ['未分类'], id);
    }
    assert.deepEqual(byId['old-tags'].tags, ['写作效率']);
    assert.deepEqual(catalogTags({ id: 'export-book' }), ['未分类']);
    assert.deepEqual(new Set(extensionTags(plugins)), new Set(['写作效率', '统计', '未分类', '字'.repeat(24)]));
    assert.equal(extensionTags(plugins).filter(tag => tag === '未分类').length, 1);
    assert.equal(filterExtensions(plugins, { tag: '未分类' }).length, 5);
    assert.deepEqual(filterExtensions(plugins, { tag: '统计' }).map(plugin => plugin.id), ['tool-1']);
    assert.deepEqual(filterExtensions(plugins.filter(plugin => plugin.id.startsWith('tool-')), { tag: '写作效率', sort: 'name-desc' }).map(plugin => plugin.id), ['tool-2', 'tool-1']);
    assert.deepEqual(filterExtensions(plugins, { tag: '写作效率', query: '每日 写作效率' }).map(plugin => plugin.id), ['tool-1']);
  } finally {
    await app?.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
