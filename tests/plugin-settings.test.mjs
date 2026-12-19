import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApplication } from '../src/application.mjs';

const PASSWORD = 'Scope-test-2026!';
const quietLogger = { error() {}, warn() {}, log() {}, info() {} };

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

async function registerOwner(base) {
  const response = await call(base, 'POST', '/api/auth/register', {
    username: 'owner_settings', password: PASSWORD, displayName: '设置测试书主'
  });
  assert.equal(response.status, 201);
  return cookieOf(response);
}

async function registerWithInvite(base, ownerCookie, username, role) {
  const invitation = await call(base, 'POST', '/api/auth/invites',
    { role, maxUses: 1, expiresInHours: 1 }, ownerCookie);
  assert.equal(invitation.status, 201);
  const response = await call(base, 'POST', '/api/auth/register', {
    username, password: PASSWORD, inviteCode: invitation.json.invite.code
  });
  assert.equal(response.status, 201);
  return cookieOf(response);
}

async function login(base, username) {
  const response = await call(base, 'POST', '/api/auth/login', { username, password: PASSWORD });
  assert.equal(response.status, 200);
  return cookieOf(response);
}

function writeProbePlugin(pluginsDir) {
  const dir = path.join(pluginsDir, 'settings-probe');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({
    id: 'settings-probe',
    name: '设置探针',
    version: '1.0.0',
    description: '只用于自动化测试的设置探针',
    author: '翎测试',
    defaultEnabled: true,
    server: 'server.mjs',
    settings: [
      { key: 'userGoal', label: '个人目标', type: 'number', scope: 'user', default: 5, min: 1, max: 30, step: 1, description: '只影响自己的目标' },
      { key: 'userMode', label: '个人模式', type: 'select', scope: 'user', default: 'quiet', options: [{ value: 'quiet', label: '安静' }, { value: 'focus', label: '专注' }] },
      { key: 'bookNote', label: '书籍便签', type: 'text', scope: 'book', default: '默认书签', maxLength: 20, description: '只影响当前这本书' },
      { key: 'bookPinned', label: '置顶提示', type: 'boolean', scope: 'book', default: false },
      { key: 'globalNotice', label: '全局公告', type: 'text', scope: 'global', default: '欢迎使用', maxLength: 30 }
    ]
  }, null, 2));
  fs.writeFileSync(path.join(dir, 'server.mjs'), [
    'export function activate(ctx) {',
    "  ctx.route('GET', '/echo', async () => ({ bookId: ctx.bookId, all: ctx.settings.all() }));",
    '}',
    ''
  ].join('\n'));
}

async function boot(tempRoot) {
  const pluginsDir = path.join(tempRoot, 'plugins');
  fs.mkdirSync(pluginsDir, { recursive: true });
  writeProbePlugin(pluginsDir);
  const app = await createApplication({
    dataDir: path.join(tempRoot, 'data'), pluginsDir, logger: quietLogger,
    authMode: 'multi', backupIntervalMs: 0
  });
  const { url: base } = await app.listen(0, '127.0.0.1');
  return { app, base };
}

test('插件设置：声明项自动读取默认值，用户/书籍/全局三种作用域彼此隔离', { timeout: 30000 }, async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ling-plugin-settings-'));
  let { app, base } = await boot(tempRoot);
  try {
    const owner = await registerOwner(base);
    const admin = await registerWithInvite(base, owner, 'admin_settings', 'admin');
    const editor = await registerWithInvite(base, owner, 'editor_settings', 'member');
    const viewer = await registerWithInvite(base, owner, 'viewer_settings', 'member');
    const outsider = await registerWithInvite(base, owner, 'outsider_settings', 'member');

    const listed = await call(base, 'GET', '/api/plugins', undefined, owner);
    const manifest = listed.json.plugins.find((plugin) => plugin.id === 'settings-probe');
    assert.ok(manifest?.active, '探针插件应已激活');
    assert.equal(manifest.settingsSchema.length, 5);
    assert.deepEqual(manifest.settingsSchema.map((field) => [field.key, field.scope, field.type]), [
      ['userGoal', 'user', 'number'], ['userMode', 'user', 'select'],
      ['bookNote', 'book', 'text'], ['bookPinned', 'book', 'boolean'], ['globalNotice', 'global', 'text']
    ]);

    const first = await call(base, 'POST', '/api/books', { title: '设置之书', docType: 'plain' }, owner);
    assert.equal(first.status, 201);
    const firstId = first.json.book.id;
    const second = await call(base, 'POST', '/api/books', { title: '另一本书', docType: 'plain' }, owner);
    assert.equal(second.status, 201);
    const secondId = second.json.book.id;
    for (const [username, role] of [['editor_settings', 'editor'], ['viewer_settings', 'viewer']]) {
      assert.equal((await call(base, 'POST', `/api/books/${firstId}/members`, { username, role }, owner)).status, 201);
    }

    const defaults = await call(base, 'GET', '/api/plugins/settings-probe/settings', undefined, owner);
    assert.equal(defaults.status, 200);
    assert.deepEqual(defaults.json.values, {
      userGoal: 5, userMode: 'quiet', bookNote: '默认书签', bookPinned: false, globalNotice: '欢迎使用'
    });

    // 用户作用域：同名字段按登录用户隔离，不因切换书籍而改变，也不会出现在别人眼中。
    assert.equal((await call(base, 'PUT', '/api/plugins/settings-probe/settings',
      { values: { userGoal: 9, userMode: 'focus' } }, owner)).status, 200);
    assert.equal((await call(base, 'PUT', '/api/plugins/settings-probe/settings',
      { values: { userGoal: 12, userMode: 'quiet' } }, editor)).status, 200);
    assert.equal((await call(base, 'GET', '/api/plugins/settings-probe/settings', undefined, owner)).json.values.userGoal, 9);
    assert.equal((await call(base, 'GET', '/api/plugins/settings-probe/settings', undefined, editor)).json.values.userGoal, 12);
    assert.equal((await call(base, 'GET', `/api/plugins/settings-probe/settings?bookId=${firstId}`, undefined, editor)).json.values.userGoal, 12);
    assert.equal((await call(base, 'GET', '/api/plugins/settings-probe/settings', undefined, viewer)).json.values.userMode, 'quiet');

    // 书籍作用域：按书保存；另一本书保留默认值；只有编辑者及以上角色能写。
    const bookByEditor = await call(base, 'PUT', '/api/plugins/settings-probe/settings',
      { bookId: firstId, values: { bookNote: '编辑者的书签', bookPinned: true } }, editor);
    assert.equal(bookByEditor.status, 200);
    assert.equal(bookByEditor.json.values.bookNote, '编辑者的书签');
    assert.equal(bookByEditor.json.values.bookPinned, true);
    assert.equal((await call(base, 'GET', `/api/plugins/settings-probe/settings?bookId=${firstId}`, undefined, viewer)).json.values.bookNote, '编辑者的书签');
    assert.equal((await call(base, 'GET', `/api/plugins/settings-probe/settings?bookId=${secondId}`, undefined, owner)).json.values.bookNote, '默认书签');
    assert.equal((await call(base, 'GET', `/api/plugins/settings-probe/settings?bookId=${secondId}`, undefined, editor)).status, 403, '编辑者不是第二本书的成员，不能借书籍作用域读到另一本书的设置');
    assert.equal((await call(base, 'PUT', '/api/plugins/settings-probe/settings',
      { bookId: firstId, values: { bookNote: '查看者越权写入' } }, viewer)).status, 403);
    assert.equal((await call(base, 'PUT', '/api/plugins/settings-probe/settings',
      { bookId: firstId, values: { bookNote: '外人越权写入' } }, outsider)).status, 403);
    assert.equal((await call(base, 'GET', `/api/plugins/settings-probe/settings?bookId=${firstId}`, undefined, outsider)).status, 403);
    assert.equal((await call(base, 'PUT', '/api/plugins/settings-probe/settings',
      { values: { bookNote: '没有指定书籍' } }, editor)).status, 400);

    // 全局作用域：修改仅限管理员/书主；普通成员即使能写书设也不能改公告。
    assert.equal((await call(base, 'PUT', '/api/plugins/settings-probe/settings',
      { values: { globalNotice: '成员越权公告' } }, editor)).status, 403);
    assert.equal((await call(base, 'PUT', '/api/plugins/settings-probe/settings',
      { values: { globalNotice: '管理员公告' } }, admin)).status, 200);
    assert.equal((await call(base, 'GET', '/api/plugins/settings-probe/settings', undefined, outsider)).json.values.globalNotice, '管理员公告');
    assert.equal((await call(base, 'GET', `/api/plugins/settings-probe/settings?bookId=${firstId}`, undefined, owner)).json.values.globalNotice, '管理员公告');

    // 插件运行时也立即读到新的作用域值；声明类型和范围在写入时强制校验。
    const seen = await call(base, 'GET', `/api/ext/settings-probe/echo?bookId=${firstId}`, undefined, editor);
    assert.equal(seen.status, 200);
    assert.equal(seen.json.bookId, firstId);
    assert.equal(seen.json.all.userGoal, 12);
    assert.equal(seen.json.all.bookNote, '编辑者的书签');
    assert.equal(seen.json.all.bookPinned, true);
    assert.equal(seen.json.all.globalNotice, '管理员公告');
    for (const values of [{ userGoal: 99 }, { userGoal: '十二' }, { userMode: 'turbo' }, { bookPinned: 'yes' }, { bookNote: '字'.repeat(21) }, { globalNotice: 42 }]) {
      assert.equal((await call(base, 'PUT', '/api/plugins/settings-probe/settings', { values }, owner)).status, 400, JSON.stringify(values));
    }
    assert.equal((await call(base, 'GET', '/api/plugins/settings-probe/settings', undefined, owner)).json.values.userGoal, 9, '校验失败不应部分写入');

    // 重启后各作用域仍从磁盘恢复，且用户与书籍设置不会串位。
    // 成员关系随数据目录持久化，重启后无需重新添加。
    await app.close();
    ({ app, base } = await boot(tempRoot));
    const ownerAgain = await login(base, 'owner_settings');
    const editorAgain = await login(base, 'editor_settings');
    const outsiderAgain = await login(base, 'outsider_settings');
    const ownerAfter = await call(base, 'GET', '/api/plugins/settings-probe/settings', undefined, ownerAgain);
    assert.equal(ownerAfter.status, 200);
    assert.equal(ownerAfter.json.values.userGoal, 9);
    const editorAfter = await call(base, 'GET', `/api/plugins/settings-probe/settings?bookId=${firstId}`, undefined, editorAgain);
    assert.equal(editorAfter.status, 200);
    assert.equal(editorAfter.json.values.userGoal, 12);
    assert.equal(editorAfter.json.values.bookNote, '编辑者的书签');
    assert.equal((await call(base, 'GET', `/api/plugins/settings-probe/settings?bookId=${secondId}`, undefined, ownerAgain)).json.values.bookNote, '默认书签');
    assert.equal((await call(base, 'GET', `/api/plugins/settings-probe/settings?bookId=${secondId}`, undefined, editorAgain)).status, 403);
    const unchanged = await call(base, 'GET', '/api/plugins/settings-probe/settings', undefined, outsiderAgain);
    assert.equal(unchanged.status, 200);
    assert.equal(unchanged.json.values.userGoal, 5);
    assert.equal(unchanged.json.values.globalNotice, '管理员公告');
    const seenAgain = await call(base, 'GET', `/api/ext/settings-probe/echo?bookId=${firstId}`, undefined, editorAgain);
    assert.equal(seenAgain.status, 200);
    assert.equal(seenAgain.json.all.bookNote, '编辑者的书签');
    assert.equal(seenAgain.json.all.globalNotice, '管理员公告');
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
