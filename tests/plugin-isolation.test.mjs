import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApplication } from '../src/application.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OWNER_PASSWORD = 'Owner-plugin-2026!';
const MEMBER_PASSWORD = 'Member-plugin-2026!';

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
    username: 'owner_scope', password: OWNER_PASSWORD, displayName: '权限主理人'
  });
  assert.equal(response.status, 201);
  return { cookie: cookieOf(response), user: response.json.user };
}

async function registerMember(base, ownerCookie, username) {
  const invitation = await call(base, 'POST', '/api/auth/invites',
    { role: 'member', maxUses: 1, expiresInHours: 1 }, ownerCookie);
  assert.equal(invitation.status, 201);
  const response = await call(base, 'POST', '/api/auth/register', {
    username, password: MEMBER_PASSWORD, inviteCode: invitation.json.invite.code
  });
  assert.equal(response.status, 201);
  return { cookie: cookieOf(response), user: response.json.user };
}

async function addMember(base, ownerCookie, bookId, username, role) {
  const response = await call(base, 'POST', `/api/books/${bookId}/members`, { username, role }, ownerCookie);
  assert.equal(response.status, 201);
}

function writeProbePlugin(pluginsDir) {
  const dir = path.join(pluginsDir, 'access-probe');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({
    id: 'access-probe',
    name: '权限探针',
    version: '1.0.0',
    description: '只用于自动化测试的书籍权限探针',
    author: '翎测试',
    defaultEnabled: true,
    server: 'server.mjs',
    settings: [
      { key: 'bookNote', label: '书籍便签', type: 'text', scope: 'book', default: '默认书签', maxLength: 100 },
      { key: 'userNote', label: '个人便签', type: 'text', scope: 'user', default: '默认用户便签', maxLength: 100 }
    ]
  }, null, 2));
  const source = [
    'export function activate(ctx) {',
    "  ctx.route('GET', '/shared', async ({ query }) => {",
    "    const target = query.targetBookId;",
    "    return { value: ctx.bookStorage(target).get('secret', null), bookId: ctx.bookId };",
    '  });',
    "  ctx.route('PUT', '/shared', async ({ body }) => {",
    '    const storage = ctx.bookStorage(body.targetBookId);',
    "    if (body.mode === 'update') storage.update('secret', () => body.value);",
    "    else storage.set('secret', body.value);",
    '    return { ok: true };',
    '  });',
    "  ctx.route('GET', '/books/:bookId/context', async () => ({",
    '    bookId: ctx.bookId,',
    "    value: ctx.bookStorage(ctx.bookId).get('secret', null),",
    "    note: ctx.settings.get('bookNote', null)",
    '  }));',
    "  ctx.route('GET', '/as-user', async () => ({ value: ctx.storage.get('private', null) }));",
    "  ctx.route('PUT', '/as-user', async ({ body }) => { ctx.storage.set('private', body.value); return { ok: true }; });",
    '}',
    ''
  ].join('\n');
  fs.writeFileSync(path.join(dir, 'server.mjs'), source);
}

test('插件接口权限：跨书请求、bookStorage 读写与书籍设置均按书籍成员角色隔离', { timeout: 20000 }, async () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ling-plugin-isolation-'));
  const pluginsDir = path.join(rootDir, 'plugins');
  fs.mkdirSync(pluginsDir, { recursive: true });
  const inboxDir = path.join(pluginsDir, 'inspiration-inbox');
  fs.cpSync(path.join(projectRoot, 'plugin-template', 'inspiration-inbox'), inboxDir, { recursive: true });
  writeProbePlugin(pluginsDir);
  const quietLogger = { error() {}, warn() {}, log() {}, info() {} };
  const app = await createApplication({
    dataDir: path.join(rootDir, 'data'), pluginsDir, logger: quietLogger, authMode: 'multi', backupIntervalMs: 0
  });
  const address = await app.listen(0, '127.0.0.1');
  const base = address.url;
  try {
    const owner = await registerOwner(base);
    const listed = await call(base, 'GET', '/api/plugins', undefined, owner.cookie);
    assert.equal(listed.status, 200);
    const probe = listed.json.plugins.find((plugin) => plugin.id === 'access-probe');
    assert.ok(probe, '测试探针插件应被加载');
    assert.equal(probe.active, true);
    assert.equal(probe.error, null);

    const editor = await registerMember(base, owner.cookie, 'editor_scope');
    const viewer = await registerMember(base, owner.cookie, 'viewer_scope');
    const outsider = await registerMember(base, owner.cookie, 'outsider_scope');
    const created = await call(base, 'POST', '/api/books', { title: '权限边界之书' }, owner.cookie);
    assert.equal(created.status, 201);
    const bookId = created.json.book.id;
    await addMember(base, owner.cookie, bookId, 'editor_scope', 'editor');
    await addMember(base, owner.cookie, bookId, 'viewer_scope', 'viewer');

    // 没有书籍作用域时，ctx.storage 始终是当前用户自己的私有文件。
    assert.equal((await call(base, 'PUT', '/api/ext/access-probe/as-user', { value: '访客自己的秘密' }, outsider.cookie)).status, 200);
    const ownerPrivate = await call(base, 'GET', '/api/ext/access-probe/as-user', undefined, owner.cookie);
    assert.equal(ownerPrivate.status, 200);
    assert.equal(ownerPrivate.json.value, null, '插件不能经用户作用域存储读取其他用户的私有数据');

    // 书主写入按书共享的插件数据；路径作用域必须经过成员检查。
    const ownerWrite = await call(base, 'PUT', '/api/ext/access-probe/shared', { targetBookId: bookId, value: '书主写入' }, owner.cookie);
    assert.equal(ownerWrite.status, 200);
    for (const [label, who] of [['书主', owner], ['编辑者', editor], ['查看者', viewer]]) {
      const context = await call(base, 'GET', `/api/ext/access-probe/books/${bookId}/context`, undefined, who.cookie);
      assert.equal(context.status, 200, `${label}应可读取本书的共享作用域`);
      assert.equal(context.json.bookId, bookId, '路径中的 bookId 应进入插件上下文');
      assert.equal(context.json.value, '书主写入');
    }

    // 即使不把 bookId 放在 URL 的已检查位置，插件处理函数用 ctx.bookStorage(其他书) 也会被宿主的按方法权限检查拦住。
    const outsiderSharedRead = await call(base, 'GET', `/api/ext/access-probe/shared?targetBookId=${bookId}`, undefined, outsider.cookie);
    assert.equal(outsiderSharedRead.status, 403, '非成员不能用 ctx.bookStorage 读取共享数据');
    assert.equal((await call(base, 'GET', `/api/ext/access-probe/books/${bookId}/context`, undefined, outsider.cookie)).status, 403);
    assert.equal((await call(base, 'PUT', '/api/ext/access-probe/shared', { targetBookId: bookId, value: '越权写入' }, outsider.cookie)).status, 403);

    const editorUpdate = await call(base, 'PUT', '/api/ext/access-probe/shared', { targetBookId: bookId, value: '编辑者更新', mode: 'update' }, editor.cookie);
    assert.equal(editorUpdate.status, 200, '编辑者应可通过 update 写入共享数据');
    const viewerWrite = await call(base, 'PUT', '/api/ext/access-probe/shared', { targetBookId: bookId, value: '查看者不应写入' }, viewer.cookie);
    assert.equal(viewerWrite.status, 403, '查看者只能读取 bookStorage');
    const viewerRead = await call(base, 'GET', `/api/ext/access-probe/shared?targetBookId=${bookId}`, undefined, viewer.cookie);
    assert.equal(viewerRead.status, 200);
    assert.equal(viewerRead.json.value, '编辑者更新', '越权写入不得改变共享数据');
    assert.equal((await call(base, 'GET', '/api/ext/access-probe/shared?targetBookId=bk_missing', undefined, owner.cookie)).status, 403);

    // 移除成员后，旧会话立刻失去对插件书籍数据的读取及内置插件书籍接口的访问。
    const removed = await call(base, 'DELETE', `/api/books/${bookId}/members/${viewer.user.id}`, undefined, owner.cookie);
    assert.equal(removed.status, 200);
    assert.equal((await call(base, 'GET', `/api/ext/access-probe/shared?targetBookId=${bookId}`, undefined, viewer.cookie)).status, 403);

    // 内置灵感收集箱：查询串/请求体/路径参数指定的书都必须是当前账号可访问的书。
    const ownerIdea = await call(base, 'POST', '/api/ext/inspiration-inbox/items', { bookId, text: '书主的私人灵感' }, owner.cookie);
    assert.equal(ownerIdea.status, 201);
    const ideaId = ownerIdea.json.item.id;
    assert.equal((await call(base, 'GET', `/api/ext/inspiration-inbox/items?bookId=${bookId}`, undefined, outsider.cookie)).status, 403);
    assert.equal((await call(base, 'POST', '/api/ext/inspiration-inbox/items', { bookId, text: '访客注入的灵感' }, outsider.cookie)).status, 403);
    assert.equal((await call(base, 'DELETE', `/api/ext/inspiration-inbox/items/${bookId}/${ideaId}`, undefined, outsider.cookie)).status, 403);
    const editorInbox = await call(base, 'GET', `/api/ext/inspiration-inbox/items?bookId=${bookId}`, undefined, editor.cookie);
    assert.equal(editorInbox.status, 200, '编辑者仍是该书成员，可以使用自己的灵感箱');
    assert.deepEqual(editorInbox.json.items, [], '灵感箱按用户隔离，编辑者看不到书主的私人灵感');
    const ownerInbox = await call(base, 'GET', `/api/ext/inspiration-inbox/items?bookId=${bookId}`, undefined, owner.cookie);
    assert.equal(ownerInbox.status, 200);
    assert.deepEqual(ownerInbox.json.items.map((item) => item.text), ['书主的私人灵感']);

    // 从模板安装替换成内置插件时，仍应能读取 1.0 写入的原有数据。
    fs.cpSync(path.join(projectRoot, 'plugins', 'inspiration-inbox'), inboxDir, { recursive: true });
    assert.equal((await call(base, 'POST', '/api/plugins/reload', undefined, owner.cookie)).status, 200);
    const inboxPath = '/api/ext/inspiration-inbox/items';
    const inboxList = `${inboxPath}?bookId=${bookId}`;
    const ownerIdeaPath = `${inboxPath}/${bookId}/${ideaId}`;
    const reloaded = await call(base, 'GET', inboxList, undefined, owner.cookie);
    assert.equal(reloaded.status, 200);
    assert.deepEqual(reloaded.json.items, [ownerIdea.json.item]);
    assert.equal((await call(base, 'POST', inboxPath, { text: '缺少书籍' }, owner.cookie)).status, 400);
    assert.equal((await call(base, 'GET', inboxList, undefined, outsider.cookie)).status, 403);
    assert.equal((await call(base, 'DELETE', ownerIdeaPath, undefined, editor.cookie)).status, 404);
    assert.equal((await call(base, 'POST', inboxPath, { bookId, text: '已不再是成员' }, viewer.cookie)).status, 403);
    const editorIdea = await call(base, 'POST', inboxPath, { bookId, text: '协作者私人灵感' }, editor.cookie);
    assert.equal(editorIdea.status, 201);
    assert.deepEqual((await call(base, 'GET', inboxList, undefined, editor.cookie)).json.items, [editorIdea.json.item]);
    assert.deepEqual((await call(base, 'GET', inboxList, undefined, owner.cookie)).json.items, [ownerIdea.json.item]);

    // 书籍级插件设置：GET/PUT 返回前都不能泄露给非成员；只有书主/编辑者可写。
    const ownerSettings = await call(base, 'PUT', '/api/plugins/access-probe/settings',
      { bookId, values: { bookNote: '只给本书成员看的设定' } }, owner.cookie);
    assert.equal(ownerSettings.status, 200);
    assert.equal(ownerSettings.json.values.bookNote, '只给本书成员看的设定');
    assert.equal((await call(base, 'GET', `/api/plugins/access-probe/settings?bookId=${bookId}`, undefined, outsider.cookie)).status, 403);
    assert.equal((await call(base, 'PUT', '/api/plugins/access-probe/settings',
      { bookId, values: { userNote: '借设置接口尝试读取书籍设置' } }, outsider.cookie)).status, 403,
    '非成员即使只更新自己的用户级字段，也不能以他人书籍为作用域读取返回值');
    const viewerSettings = await call(base, 'GET', `/api/plugins/access-probe/settings?bookId=${bookId}`, undefined, viewer.cookie);
    assert.equal(viewerSettings.status, 403, '被移出书籍的查看者不能再读取书籍插件设置');
    const editorSettings = await call(base, 'PUT', '/api/plugins/access-probe/settings',
      { bookId, values: { bookNote: '编辑者改过的书设' } }, editor.cookie);
    assert.equal(editorSettings.status, 200);
    const editorContext = await call(base, 'GET', `/api/ext/access-probe/books/${bookId}/context`, undefined, editor.cookie);
    assert.equal(editorContext.status, 200);
    assert.equal(editorContext.json.note, '编辑者改过的书设', '成员经 ctx.settings 读取的是当前书籍设置');

    assert.equal((await call(base, 'DELETE', `/api/books/${bookId}/members/${editor.user.id}`, undefined, owner.cookie)).status, 200);
    assert.equal((await call(base, 'GET', inboxList, undefined, editor.cookie)).status, 403);
    await addMember(base, owner.cookie, bookId, 'editor_scope', 'editor');
    assert.deepEqual((await call(base, 'GET', inboxList, undefined, editor.cookie)).json.items, [editorIdea.json.item]);
    assert.equal((await call(base, 'DELETE', `/api/books/${bookId}`, undefined, owner.cookie)).status, 200);
    assert.equal((await call(base, 'POST', `/api/books/${bookId}/restore`, {}, owner.cookie)).status, 200);
    assert.deepEqual((await call(base, 'GET', inboxList, undefined, owner.cookie)).json.items, [ownerIdea.json.item], '恢复书籍后仍保留书主的灵感');
    assert.deepEqual((await call(base, 'GET', inboxList, undefined, editor.cookie)).json.items, [editorIdea.json.item]);
    assert.equal((await call(base, 'DELETE', ownerIdeaPath, undefined, owner.cookie)).status, 200);
    assert.deepEqual((await call(base, 'GET', inboxList, undefined, owner.cookie)).json.items, []);
  } finally {
    await app.close();
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
});
