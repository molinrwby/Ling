import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createApplication } from '../src/application.mjs';
import { activate } from '../plugins/inspiration-inbox/server.mjs';

const legacy = { id: 'old-id', text: '旧灵感', createdAt: '2025-01-01T00:00:00.000Z' };

test('灵感箱按书籍读写，验证文字与容量并保留原有条目', async () => {
  const routes = new Map();
  const subscriptions = new Map();
  let inbox = { oldBook: [legacy], fullBook: Array.from({ length: 10 }, (_, i) => ({ ...legacy, id: `full-${i}` })) };
  let writes = 0;
  activate({
    route: (method, url, handler) => routes.set(`${method} ${url}`, handler),
    on: (event, handler) => subscriptions.set(event, handler),
    settings: { get: () => 10 },
    storage: {
      get: () => structuredClone(inbox),
      set(key, data) {
        assert.equal(key, 'inbox');
        writes += 1;
        inbox = structuredClone(data);
      }
    }
  });
  async function call(route, options) {
    const res = { statusCode: 200 };
    const data = await routes.get(route)({ res, ...options });
    return { status: res.statusCode, data };
  }
  const list = (bookId) => call('GET /items', { query: { bookId } });
  const post = (body) => call('POST /items', { body });
  const remove = (bookId, itemId) => call('DELETE /items/:bookId/:itemId', { params: { bookId, itemId } });

  assert.equal((await list()).status, 400, '读取必须指定书籍');
  assert.deepEqual(await list('oldBook'), { status: 200, data: { items: [legacy] } });
  assert.deepEqual(await list('newBook'), { status: 200, data: { items: [] } });
  assert.equal(writes, 0, '读取旧数据不写入存储');

  for (const body of [
    { text: '缺少书籍' }, { bookId: [], text: '无效书籍' }, { bookId: ':personal', text: '无效书籍' },
    { bookId: 'oldBook', text: 24 }, { bookId: 'oldBook', text: '\r\n ' },
    { bookId: 'oldBook', text: '😀'.repeat(501) }
  ]) {
    const denied = await post(body);
    assert.equal(denied.status, 400);
    assert.equal(denied.data.error.code, 'VALIDATION_ERROR');
  }
  const full = await post({ bookId: 'fullBook', text: '不要写入' });
  assert.equal(full.status, 400);
  assert.equal(full.data.error.code, 'INBOX_FULL');
  assert.equal((await remove('newBook', legacy.id)).status, 404);
  assert.deepEqual(inbox.oldBook, [legacy]);
  assert.equal(writes, 0, '无效请求不触碰任何书籍的灵感数据');

  const maxLength = '😀'.repeat(500);
  const saved = await post({ bookId: 'oldBook', text: maxLength });
  assert.equal(saved.status, 201);
  assert.equal(saved.data.item.text, maxLength);
  assert.ok(saved.data.item.id);
  assert.ok(Number.isFinite(Date.parse(saved.data.item.createdAt)));
  assert.deepEqual(saved.data.items, [saved.data.item, legacy]);
  assert.deepEqual(inbox.oldBook, [saved.data.item, legacy], '一次写入追加新条目并完整保留原条目');
  assert.equal(inbox.fullBook.length, 10);
  assert.equal(writes, 1);

  const multiline = await post({ bookId: 'newBook', text: ' 第一行\r\n第二行 ' });
  assert.equal(multiline.status, 201);
  assert.equal(multiline.data.item.text, '第一行\n第二行');
  assert.equal((await remove('oldBook', saved.data.item.id)).status, 200);
  assert.deepEqual((await list('oldBook')).data.items, [legacy]);
  assert.deepEqual((await list('newBook')).data.items, [multiline.data.item]);

  assert.equal(subscriptions.has('book.deleted'), false, '移入回收站不会清除灵感');
  await subscriptions.get('book.purged')({ bookId: 'oldBook' });
  assert.deepEqual((await list('oldBook')).data.items, []);
  assert.deepEqual((await list('newBook')).data.items, [multiline.data.item]);
  assert.equal(inbox.fullBook.length, 10);
});

test('真实插件宿主：灵感按用户隔离，撤销与恢复书籍访问后仍保护原条目', { timeout: 20000 }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ling-inspiration-inbox-'));
  let app;
  t.after(async () => {
    try { await app?.close(); }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
  const pluginsDir = path.join(root, 'plugins');
  fs.cpSync(fileURLToPath(new URL('../plugins/inspiration-inbox/', import.meta.url)), path.join(pluginsDir, 'inspiration-inbox'), { recursive: true });
  app = await createApplication({
    pluginsDir, dataDir: path.join(root, 'data'), authMode: 'multi', backupIntervalMs: 0,
    logger: { error() {}, warn() {}, log() {}, info() {} }
  });
  const { url } = await app.listen(0, '127.0.0.1');
  async function call(method, endpoint, { body, cookie } = {}) {
    const headers = { Accept: 'application/json' };
    if (cookie) headers.Cookie = cookie;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(url + endpoint, { method, headers, body: JSON.stringify(body) });
    return { status: response.status, data: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }

  const owner = await call('POST', '/api/auth/register', {
    body: { username: 'inbox_owner', password: 'Test-inbox-owner-2026!' }
  });
  assert.equal(owner.status, 201);
  const invite = await call('POST', '/api/auth/invites', {
    cookie: owner.cookie, body: { role: 'member', maxUses: 1, expiresInHours: 1 }
  });
  assert.equal(invite.status, 201);
  const member = await call('POST', '/api/auth/register', {
    body: { username: 'inbox_member', password: 'Test-inbox-member-2026!', inviteCode: invite.data.invite.code }
  });
  assert.equal(member.status, 201);
  const asOwner = (method, endpoint, body) => call(method, endpoint, { cookie: owner.cookie, body });
  const asMember = (method, endpoint, body) => call(method, endpoint, { cookie: member.cookie, body });
  const made = await asOwner('POST', '/api/books', { title: '成员曾经可见之书' });
  assert.equal(made.status, 201);
  const bookId = made.data.book.id;
  const members = `/api/books/${bookId}/members`;
  const addMember = () => asOwner('POST', members, { username: 'inbox_member', role: 'viewer' });
  const removeMember = () => asOwner('DELETE', `${members}/${member.data.user.id}`);
  assert.equal((await addMember()).status, 201);

  const endpoint = '/api/ext/inspiration-inbox/items';
  const list = `${endpoint}?bookId=${bookId}`;
  const posted = await asMember('POST', endpoint, { text: '私有内容', bookId });
  assert.equal(posted.status, 201);
  const itemPath = `${endpoint}/${bookId}/${posted.data.item.id}`;
  assert.equal((await asOwner('DELETE', itemPath)).status, 404);
  assert.deepEqual((await asOwner('GET', list)).data.items, [], '书主看不到该书成员的私人灵感');
  assert.deepEqual((await asMember('GET', list)).data.items, [posted.data.item]);
  assert.equal((await asOwner('GET', endpoint)).status, 400);

  assert.equal((await removeMember()).status, 200);
  assert.equal((await asMember('GET', list)).status, 403);
  assert.equal((await asMember('POST', endpoint, { text: '禁止写入', bookId })).status, 403);
  assert.equal((await asMember('DELETE', itemPath)).status, 403);

  assert.equal((await addMember()).status, 201);
  assert.deepEqual((await asMember('GET', list)).data.items, [posted.data.item], '恢复访问后读回原始灵感');
  assert.equal((await asMember('DELETE', itemPath)).status, 200);
  assert.deepEqual((await asMember('GET', list)).data.items, []);
});
