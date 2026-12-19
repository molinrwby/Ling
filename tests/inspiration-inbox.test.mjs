import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createApplication } from '../src/application.mjs';
import { activate } from '../plugins/inspiration-inbox/server.mjs';

const createdAt = '2025-01-01T00:00:00.000Z';
const legacy = { id: 'old-id', text: '旧灵感', createdAt };

test('灵感保存和修改校验字段，并在单次写入内迁移原有条目', async () => {
  const routes = new Map();
  let inbox = { oldBook: [legacy], fullBook: Array.from({ length: 10 }, (_, i) => ({ ...legacy, id: `full-${i}` })) };
  let writes = 0;
  activate({
    route: (method, url, handler) => routes.set(`${method} ${url}`, handler),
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
  const bookList = [{ id: 'oldBook', title: '旧书' }, { id: 'newBook', title: '新书' }, { id: 'fullBook', title: '已满' }];
  const core = { getLibrary: async () => ({ books: bookList }) };
  async function call(route, options) {
    const res = { statusCode: 200 };
    const data = await routes.get(route)({ res, core, ...options });
    return { status: res.statusCode, data };
  }
  const patch = (body, itemId = legacy.id) => call('PATCH /items/:itemId', { body, params: { itemId } });

  const listed = await call('GET /items');
  assert.deepEqual(listed.data.items[0], {
    ...legacy, title: '', tags: [], updatedAt: createdAt, bookId: 'oldBook', bookTitle: '旧书', bookUnavailable: false
  });
  assert.deepEqual(listed.data.books, bookList);
  assert.deepEqual((await call('GET /items', { query: { bookId: 'oldBook' } })).data, { items: [legacy] });
  assert.equal(writes, 0, '读取旧数据不触发迁移');

  for (const body of [
    { bookId: [] }, { bookId: ':personal' }, { title: 24 }, { text: '\r\n ' },
    { text: '😀'.repeat(2001) }, { tags: '人物' }, { tags: [null] },
    { tags: Array.from({ length: 9 }, (_, i) => `${i}`) }, { tags: ['😀'.repeat(25)] }
  ]) {
    const denied = await patch(body);
    assert.equal(denied.status, 400, JSON.stringify(body).slice(0, 60));
    assert.equal(denied.data.error.code, 'VALIDATION_ERROR');
  }
  assert.equal((await patch({ bookId: 'missing', text: '不要写入' })).data.error.code, 'BOOK_UNAVAILABLE');
  assert.equal((await patch({ bookId: 'fullBook', title: '不要写入' })).data.error.code, 'INBOX_FULL');
  assert.equal((await patch({ text: '不要写入' }, 'missing-item')).status, 404);
  assert.deepEqual(inbox.oldBook, [legacy]);
  assert.equal(writes, 0, '失败的修改保持两端原状');

  const text = '😀'.repeat(2000);
  const tags = ['人物', '😀'.repeat(24)];
  const moved = await patch({ title: ' 标题 ', text, tags: [' 人物 ', '', '人物', tags[1]], bookId: 'newBook' });
  assert.equal(moved.status, 200);
  const updatedAt = moved.data.item.updatedAt;
  assert.ok(updatedAt > createdAt);
  assert.deepEqual(moved.data.item, {
    id: legacy.id, title: '标题', text, tags, createdAt, updatedAt, bookId: 'newBook', bookTitle: '新书', bookUnavailable: false
  });
  assert.equal(writes, 1);
  assert.equal(Object.hasOwn(inbox, 'oldBook'), false);
  assert.equal(inbox.newBook.length, 1);
  assert.equal(inbox.fullBook.length, 10);

  assert.equal((await patch({ title: '满组仍可编辑' }, 'full-0')).status, 200);
  const cleared = await patch({ title: '', tags: [], bookId: null });
  assert.equal(cleared.data.item.id, legacy.id);
  assert.equal(cleared.data.item.text, text);
  assert.equal(cleared.data.item.bookId, null);
  assert.equal(cleared.data.item.title, '');
  assert.deepEqual(cleared.data.item.tags, []);

  const posted = await call('POST /items', { body: { text: ' 第一行\r\n第二行 ', bookId: 'newBook' } });
  assert.equal(posted.status, 201);
  assert.equal(posted.data.item.text, '第一行\n第二行');
  assert.equal(posted.data.item.bookTitle, '新书');
  assert.equal(posted.data.item.updatedAt, posted.data.item.createdAt);
  assert.equal(posted.data.items[0].id, posted.data.item.id);
});

test('真实插件宿主：灵感按用户隔离，失去书籍权限后可编辑或重新关联', { timeout: 20000 }, async (t) => {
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
  const posted = await asMember('POST', endpoint, { title: '私有标题', text: '私有内容', tags: ['人物'], bookId });
  assert.equal(posted.status, 201);
  const itemPath = `${endpoint}/${posted.data.item.id}`;
  assert.equal((await asOwner('PATCH', itemPath, { title: '不可修改' })).status, 404);
  assert.equal((await asOwner('DELETE', itemPath)).status, 404);
  assert.deepEqual((await asOwner('GET', endpoint)).data.items, []);
  assert.equal((await removeMember()).status, 200);

  const inaccessible = (await asMember('GET', endpoint)).data;
  assert.deepEqual(inaccessible.books, []);
  assert.deepEqual(inaccessible.items, [{ ...posted.data.item, bookId: null, bookTitle: null, bookUnavailable: true }]);
  assert.equal((await asMember('GET', `${endpoint}?bookId=${bookId}`)).status, 403);
  assert.equal((await asMember('PATCH', itemPath, { bookId, title: '不可重新关联' })).status, 403);
  const edited = await asMember('PATCH', itemPath, { text: '已编辑且保留原关联' });
  assert.equal(edited.status, 200);
  assert.equal(edited.data.item.bookUnavailable, true);
  assert.equal(edited.data.item.title, '私有标题');

  assert.equal((await addMember()).status, 201);
  const restored = (await asMember('GET', endpoint)).data.items[0];
  assert.equal(restored.bookId, bookId);
  assert.equal(restored.text, '已编辑且保留原关联');
  assert.equal(restored.createdAt, posted.data.item.createdAt);
  assert.equal((await removeMember()).status, 200);
  const unbound = await asMember('PATCH', itemPath, { bookId: null });
  assert.equal(unbound.status, 200);
  assert.equal(unbound.data.item.bookUnavailable, false);
  assert.equal(unbound.data.item.bookId, null);
  assert.equal((await asMember('DELETE', itemPath)).status, 200);
  assert.deepEqual((await asMember('GET', endpoint)).data, { items: [], books: [] });
});
