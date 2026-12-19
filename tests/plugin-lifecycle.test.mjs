import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PluginHost } from '../src/plugin-host.mjs';
import { createApplication } from '../src/application.mjs';

const quietLogger = { error() {}, warn() {}, log() {}, info() {} };
const PASSWORD = 'Lifecycle-test-2026!';

function writeLifecyclePlugin(dir, { id = 'lifecycle-probe', version, note = '', extra = false }) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({
    id, name: '生命周期探针', version, description: `v${version}`,
    author: '翎测试', defaultEnabled: true, apiVersion: 2,
    compat: { minAppVersion: '0.2.0', formatVersion: 2 },
    server: 'server.mjs'
  }, null, 2));
  fs.writeFileSync(path.join(dir, 'notes.md'), `版本 ${version} 的说明\n${note}`);
  fs.writeFileSync(path.join(dir, 'server.mjs'), [
    `const VERSION = ${JSON.stringify(version)};`,
    'export function activate(ctx) {',
    '  ctx.route("GET", "/ping", async () => ({ version: VERSION }));',
    '  return () => { (globalThis.__lingLifecycleDisposed ||= []).push(VERSION); };',
    '}',
    ''
  ].join('\n'));
  if (extra) {
    fs.mkdirSync(path.join(dir, 'templates'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'templates', 'letter.txt'), '只属于旧版本的信纸');
  }
}

async function call(base, method, url, body, cookie = '') {
  const headers = { Accept: 'application/json' };
  if (cookie) headers.Cookie = cookie;
  const init = { method, headers };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const response = await fetch(base + url, init);
  const text = await response.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* 非 JSON */ }
  return { status: response.status, json, text, headers: response.headers };
}

function cookieOf(response) {
  const raw = response.headers.getSetCookie?.()[0] || response.headers.get('set-cookie') || '';
  return raw.split(';')[0];
}

test('插件源码快照、版本回滚、卸载归档与恢复：保留数据且不改写书稿目录', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ling-plugin-lifecycle-'));
  const pluginsDir = path.join(root, 'plugins');
  const dataDir = path.join(root, 'data');
  const pluginDir = path.join(pluginsDir, 'lifecycle-probe');
  globalThis.__lingLifecycleDisposed = [];
  try {
    // 1. 首次加载留下源码只读快照；插件数据目录不在源码快照里。
    writeLifecyclePlugin(pluginDir, { version: '1.0.0', extra: true });
    const host = new PluginHost({ pluginsDir, dataDir, core: null, logger: quietLogger });
    await host.reload();
    const v1 = host.getPlugins().find((item) => item.id === 'lifecycle-probe');
    assert.equal(v1.active, true);
    assert.equal(v1.version, '1.0.0');
    assert.match(v1.packageHash, /^[a-f0-9]{64}$/);
    assert.equal(v1.history.length, 1);
    assert.equal(v1.history[0].current, true);
    const h1 = v1.packageHash;
    assert.deepEqual(await host.dispatch('lifecycle-probe', 'GET', '/ping', { actor: null }), { version: '1.0.0' });

    // 2. 升级源码后自动记下新版本，还可回滚到 v1（旧模板文件一并恢复）。
    writeLifecyclePlugin(pluginDir, { version: '2.0.0', note: '升级后去掉旧模板' });
    await host.reload();
    const v2 = host.getPlugins().find((item) => item.id === 'lifecycle-probe');
    assert.equal(v2.version, '2.0.0');
    assert.notEqual(v2.packageHash, h1);
    assert.equal(v2.history.length, 2);
    assert.equal(v2.history[0].hash, v2.packageHash);
    assert.equal(v2.history[0].current, true);
    const h2 = v2.packageHash;
    assert.equal(fs.existsSync(path.join(pluginDir, 'templates', 'letter.txt')), false);
    assert.deepEqual(await host.dispatch('lifecycle-probe', 'GET', '/ping', { actor: null }), { version: '2.0.0' });
    assert.ok(globalThis.__lingLifecycleDisposed.includes('1.0.0'), '升级时执行旧版本 disposer');

    const rolled = await host.rollback('lifecycle-probe', h1);
    assert.equal(rolled.version, '1.0.0');
    assert.equal(rolled.active, true);
    assert.equal(rolled.packageHash, h1);
    assert.equal(rolled.history.find((item) => item.hash === h1).current, true);
    assert.equal(rolled.history.find((item) => item.hash === h2).current, false);
    assert.equal(fs.readFileSync(path.join(pluginDir, 'templates', 'letter.txt'), 'utf8'), '只属于旧版本的信纸');
    assert.deepEqual(await host.dispatch('lifecycle-probe', 'GET', '/ping', { actor: null }), { version: '1.0.0' });
    assert.ok(globalThis.__lingLifecycleDisposed.includes('2.0.0'), '回滚先卸载 v2 并执行 disposer');

    // 3. 卸载只删插件源码，插件自己的数据原样保留（含用户/书籍/全局存储形态）。
    const pluginData = path.join(dataDir, 'plugin-data');
    fs.mkdirSync(path.join(pluginData, 'lifecycle-probe'), { recursive: true });
    fs.writeFileSync(path.join(pluginData, 'lifecycle-probe', 'user-a.json'), '{"theme":"深蓝"}');
    fs.writeFileSync(path.join(pluginData, 'lifecycle-probe', 'book-1-settings.json'), '{"pinned":true}');
    fs.writeFileSync(path.join(pluginData, 'lifecycle-probe.json'), '{"globalSetting":42}');
    const archived = await host.uninstall('lifecycle-probe');
    assert.equal(archived.id, 'lifecycle-probe');
    assert.equal(archived.version, '1.0.0');
    assert.equal(archived.hash, h1);
    assert.equal(archived.dataFiles, 3);
    assert.ok(archived.dataBytes > 0);
    assert.equal(fs.existsSync(pluginDir), false, '卸载移除插件源码目录');
    assert.equal(fs.readFileSync(path.join(pluginData, 'lifecycle-probe', 'user-a.json'), 'utf8'), '{"theme":"深蓝"}');
    assert.equal(fs.readFileSync(path.join(pluginData, 'lifecycle-probe', 'book-1-settings.json'), 'utf8'), '{"pinned":true}');
    assert.equal(fs.readFileSync(path.join(pluginData, 'lifecycle-probe.json'), 'utf8'), '{"globalSetting":42}');
    assert.equal(host.getPlugins().some((item) => item.id === 'lifecycle-probe'), false);
    assert.equal(globalThis.__lingLifecycleDisposed.filter((version) => version === '1.0.0').length, 2, '卸载再次执行 disposer');
    const disposedCount = globalThis.__lingLifecycleDisposed.length;
    await host.reload();
    assert.equal(host.getPlugins().some((item) => item.id === 'lifecycle-probe'), false);
    assert.equal(host.getArchivedPlugins().length, 1, '重新扫描不会误恢复已卸载插件');
    assert.equal(globalThis.__lingLifecycleDisposed.length, disposedCount);
    await assert.rejects(host.dispatch('lifecycle-probe', 'GET', '/ping', { actor: null }), /不存在|未启动|停用/);

    // 4. 恢复只接受归档版本（v1），历史中的其他版本不会越过归档自动恢复。
    const restored = await host.restore('lifecycle-probe');
    assert.equal(restored.version, '1.0.0');
    assert.equal(restored.active, true);
    assert.equal(restored.enabled, true);
    assert.equal(restored.packageHash, h1);
    assert.equal(fs.readFileSync(path.join(pluginDir, 'templates', 'letter.txt'), 'utf8'), '只属于旧版本的信纸');
    assert.deepEqual(await host.dispatch('lifecycle-probe', 'GET', '/ping', { actor: null }), { version: '1.0.0' });
    assert.equal(host.getArchivedPlugins().length, 0);
    assert.equal(host.getPlugins().find((item) => item.id === 'lifecycle-probe').history.length, 2, '历史版本在恢复后仍可回滚');

    // 5. 可直接回滚到升级过的 v2；恢复后的历史仍完好。
    const backToV2 = await host.rollback('lifecycle-probe', h2);
    assert.equal(backToV2.version, '2.0.0');
    assert.equal(backToV2.packageHash, h2);
    assert.equal(fs.existsSync(path.join(pluginDir, 'templates', 'letter.txt')), false);
    assert.ok(globalThis.__lingLifecycleDisposed.filter((version) => version === '1.0.0').length >= 3, '回滚前卸载当前 v1 并执行 disposer');

    // 6. 卸载期间出现同名目录时不覆盖，归档仍在，移除障碍后可恢复。
    const secondArchive = await host.uninstall('lifecycle-probe');
    assert.equal(secondArchive.version, '2.0.0');
    fs.mkdirSync(pluginDir, { recursive: true });
    fs.writeFileSync(path.join(pluginDir, 'occupied.txt'), '用户后来放的目录');
    await assert.rejects(host.restore('lifecycle-probe'), (error) => error.code === 'PLUGIN_RESTORE_CONFLICT');
    assert.equal(fs.readFileSync(path.join(pluginDir, 'occupied.txt'), 'utf8'), '用户后来放的目录');
    assert.equal(host.getArchivedPlugins().length, 1);
    fs.rmSync(pluginDir, { recursive: true, force: true });
    const restoredV2 = await host.restore('lifecycle-probe');
    assert.equal(restoredV2.version, '2.0.0');
    assert.equal(restoredV2.active, true);
    assert.equal(fs.readFileSync(path.join(pluginDir, 'notes.md'), 'utf8'), '版本 2.0.0 的说明\n升级后去掉旧模板');
    assert.equal(fs.readFileSync(path.join(pluginData, 'lifecycle-probe', 'book-1-settings.json'), 'utf8'), '{"pinned":true}');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    delete globalThis.__lingLifecycleDisposed;
  }
});

test('插件生命周期 API：仅管理员可变更，归档跨重载保留，书籍接口不暴露路径', { timeout: 30000 }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ling-plugin-lifecycle-api-'));
  const pluginsDir = path.join(root, 'plugins');
  const dataDir = path.join(root, 'data');
  const pluginDir = path.join(pluginsDir, 'api-probe');
  let app = null;
  try {
    writeLifecyclePlugin(pluginDir, { id: 'api-probe', version: '1.2.0', note: '接口验收快照' });
    app = await createApplication({ dataDir, pluginsDir, logger: quietLogger, authMode: 'multi', backupIntervalMs: 0 });
    const { url: base } = await app.listen(0, '127.0.0.1');
    const registered = await call(base, 'POST', '/api/auth/register', { username: 'owner_lifecycle', password: PASSWORD, displayName: '生命周期验收' });
    assert.equal(registered.status, 201);
    const owner = cookieOf(registered);
    const invite = await call(base, 'POST', '/api/auth/invites', { role: 'admin', maxUses: 1, expiresInHours: 1 }, owner);
    assert.equal(invite.status, 201);
    const adminReg = await call(base, 'POST', '/api/auth/register', { username: 'admin_lifecycle', password: PASSWORD, inviteCode: invite.json.invite.code });
    assert.equal(adminReg.status, 201);
    const admin = cookieOf(adminReg);
    const memberInvite = await call(base, 'POST', '/api/auth/invites', { role: 'member', maxUses: 1, expiresInHours: 1 }, owner);
    assert.equal(memberInvite.status, 201);
    const memberReg = await call(base, 'POST', '/api/auth/register', { username: 'member_lifecycle', password: PASSWORD, inviteCode: memberInvite.json.invite.code });
    assert.equal(memberReg.status, 201);
    const member = cookieOf(memberReg);

    assert.equal((await call(base, 'GET', '/api/plugins')).status, 401);
    const before = await call(base, 'GET', '/api/plugins', undefined, owner);
    assert.equal(before.status, 200);
    assert.deepEqual(before.json.archived, []);
    const current = before.json.plugins.find((item) => item.id === 'api-probe');
    assert.equal(current.active, true);
    assert.equal(current.packageHash.length, 64);
    assert.equal(current.history.length, 1);
    assert.equal(current.history[0].current, true);
    assert.equal(JSON.stringify(before.json).includes(root), false, '插件接口不能泄露本机路径');
    const h1 = current.packageHash;

    for (const [method, url, payload] of [
      ['DELETE', '/api/plugins/api-probe', undefined],
      ['POST', '/api/plugins/api-probe/rollback', { hash: h1 }],
      ['POST', '/api/plugins/api-probe/restore', {}]
    ]) {
      const denied = await call(base, method, url, payload, member);
      assert.equal(denied.status, 403, `${method} ${url} 必须拒绝普通成员`);
    }
    assert.equal((await call(base, 'GET', '/api/ext/api-probe/ping', undefined, owner)).status, 200);

    const removed = await call(base, 'DELETE', '/api/plugins/api-probe', undefined, owner);
    assert.equal(removed.status, 200);
    assert.equal(removed.json.archive.id, 'api-probe');
    assert.equal(removed.json.archive.hash, h1);
    assert.equal(removed.json.plugins.some((item) => item.id === 'api-probe'), false);
    assert.equal(removed.json.archived.length, 1);
    assert.equal(removed.json.archived[0].dataFiles, 0);
    assert.equal((await call(base, 'GET', '/api/ext/api-probe/ping', undefined, owner)).status, 404);
    assert.equal(fs.existsSync(pluginDir), false);

    // 重启后的新实例仍能识别归档并恢复；历史快照不依赖原进程内存。
    await app.close();
    app = await createApplication({ dataDir, pluginsDir, logger: quietLogger, authMode: 'multi', backupIntervalMs: 0 });
    const rebooted = await app.listen(0, '127.0.0.1');
    const login = await call(rebooted.url, 'POST', '/api/auth/login', { username: 'owner_lifecycle', password: PASSWORD });
    assert.equal(login.status, 200);
    const owner2 = cookieOf(login);
    const afterRestart = await call(rebooted.url, 'GET', '/api/plugins', undefined, owner2);
    assert.equal(afterRestart.status, 200);
    assert.equal(afterRestart.json.plugins.some((item) => item.id === 'api-probe'), false);
    assert.equal(afterRestart.json.archived.length, 1);
    assert.equal(afterRestart.json.archived[0].version, '1.2.0');
    assert.equal((await call(rebooted.url, 'POST', '/api/plugins/api-probe/rollback', { hash: 'not-a-hash' }, owner2)).status, 400);
    assert.equal((await call(rebooted.url, 'POST', '/api/plugins/api-probe/rollback', { hash: 'a'.repeat(64) }, owner2)).status, 404);
    assert.equal((await call(rebooted.url, 'POST', '/api/plugins/api-probe/restore', {}, admin)).status, 200);
    const restored = await call(rebooted.url, 'GET', '/api/plugins', undefined, owner2);
    assert.equal(restored.json.archived.length, 0);
    const active = restored.json.plugins.find((item) => item.id === 'api-probe');
    assert.equal(active.active, true);
    assert.equal(active.version, '1.2.0');
    assert.equal(active.packageHash, h1);
    assert.equal(active.history.length, 1);
    assert.equal((await call(rebooted.url, 'POST', '/api/plugins/api-probe/restore', {}, owner2)).status, 404, '没有归档时恢复返回404');
    assert.equal((await call(rebooted.url, 'GET', '/api/ext/api-probe/ping', undefined, owner2)).status, 200);
  } finally {
    if (app) await app.close();
    delete globalThis.__lingLifecycleDisposed;
    fs.rmSync(root, { recursive: true, force: true });
  }
});
