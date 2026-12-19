import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createApplication } from '../src/application.mjs';
import { AuthService } from '../src/auth.mjs';

const password = 'Test-only-account-password!';
const userPath = (id) => `/api/auth/users/${id}`;

async function fixture(t, { authMode = 'multi' } = {}) {
  const scratch = path.resolve('_tmp');
  fs.mkdirSync(scratch, { recursive: true });
  const dataDir = fs.mkdtempSync(path.join(scratch, 'user-deletion-'));
  const app = await createApplication({ dataDir, authMode, pluginsDir: path.join(dataDir, 'plugins'), backupIntervalMs: 0, logger: {} });
  t.after(async () => { await app.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const { url } = await app.listen();
  async function call(method, route, actor, body) {
    const headers = { ...(actor?.cookie ? { Cookie: actor.cookie } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) };
    const response = await fetch(url + route, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, data: await response.json(), cookie: response.headers.getSetCookie()[0]?.split(';')[0] };
  }
  const register = (username) => call('POST', '/api/auth/register', null, { username, password });
  if (authMode === 'local') return { call };
  const ownerResult = await register('delete_owner');
  assert.equal(ownerResult.status, 201);
  const owner = { ...ownerResult.data.user, cookie: ownerResult.cookie };
  assert.equal((await call('PUT', '/api/auth/registration', owner, { open: true })).status, 200);
  async function account(username, role = 'member') {
    const result = await register(username);
    assert.equal(result.status, 201);
    const user = { ...result.data.user, cookie: result.cookie };
    if (role !== 'member') assert.equal((await call('PATCH', userPath(user.id), owner, { role })).status, 200);
    return user;
  }
  return { app, call, register, account, owner };
}

test('user deletion requires a disabled target and respects the existing account-management hierarchy', async (t) => {
  const { app, call, account, owner } = await fixture(t);
  const [steward, admin, member, target, peer] = await Promise.all([
    account('delete_steward', 'steward'), account('delete_admin', 'admin'), account('delete_member'),
    account('delete_target'), account('delete_peer', 'steward')
  ]);
  assert.equal((await call('DELETE', userPath(target.id))).status, 401);
  assert.equal((await call('DELETE', userPath(owner.id), owner)).status, 409);
  assert.equal((await call('DELETE', userPath(owner.id), steward)).status, 403);
  assert.equal((await call('DELETE', userPath(steward.id), steward)).status, 409);
  assert.equal((await call('DELETE', userPath(target.id), owner)).status, 409);
  assert.equal((await call('PATCH', userPath(target.id), steward, { disabled: true })).status, 200);
  assert.equal((await call('DELETE', userPath(target.id), member)).status, 403);
  assert.equal((await call('DELETE', userPath(target.id), admin)).status, 403);
  assert.equal((await call('PATCH', userPath(peer.id), owner, { disabled: true })).status, 200);
  assert.equal((await call('DELETE', userPath(peer.id), steward)).status, 403);
  assert.equal((await call('DELETE', userPath(peer.id), owner)).status, 200);

  // Simulate an older store retaining a device-only grant for an already disabled account.
  app.auth.auth.sessions.push({ id: 'old-device-grant', userId: target.id, deviceHash: 'irrelevant' });
  assert.deepEqual((await call('DELETE', userPath(target.id), steward)).data, { ok: true });
  assert.equal((await call('DELETE', userPath(target.id), owner)).status, 404);
  assert.equal((await call('GET', '/api/auth/me', target)).status, 401);
  assert.equal((await call('POST', '/api/auth/login', null, { username: target.username, password })).status, 401);
  const listed = (await call('GET', '/api/auth/users', owner)).data.users;
  assert.equal(listed.some(({ id }) => id === target.id || id === peer.id), false);
  const persisted = JSON.parse(fs.readFileSync(app.auth.authPath, 'utf8'));
  assert.equal(persisted.users.some(({ id }) => id === target.id), false);
  assert.equal(persisted.sessions.some(({ userId }) => userId === target.id), false);
  assert.equal(persisted.sessions.some(({ userId }) => userId === owner.id), true);
});

test('user deletion protects owned books including trash and preserves collaboration by original account ID', async (t) => {
  const { call, register, account, owner } = await fixture(t);
  const author = await account('delete_author');
  const created = await call('POST', '/api/books', author, { title: '不会被删除的书稿' });
  assert.equal(created.status, 201);
  const book = `/api/books/${created.data.book.id}`;
  assert.equal((await call('POST', `${book}/members`, author, { userId: owner.id, role: 'editor' })).status, 201);
  const chapter = await call('POST', `${book}/chapters`, author, { title: '第一章', content: '原稿保留。' });
  assert.equal(chapter.status, 201);
  assert.equal((await call('PATCH', userPath(author.id), owner, { disabled: true })).status, 200);
  assert.equal((await call('DELETE', userPath(author.id), owner)).status, 409);
  assert.equal((await call('PATCH', userPath(author.id), owner, { disabled: false })).status, 200);
  const login = () => call('POST', '/api/auth/login', null, { username: author.username, password });
  author.cookie = (await login()).cookie;
  assert.equal((await call('DELETE', book, author)).status, 200);
  assert.equal((await call('PATCH', userPath(author.id), owner, { disabled: true })).status, 200);
  assert.equal((await call('DELETE', userPath(author.id), owner)).status, 409);
  assert.equal((await call('PATCH', userPath(author.id), owner, { disabled: false })).status, 200);
  author.cookie = (await login()).cookie;
  assert.equal((await call('POST', `${book}/restore`, author)).status, 200);
  assert.equal((await call('POST', `${book}/transfer-owner`, author, { userId: owner.id })).status, 200);
  assert.equal((await call('PATCH', userPath(author.id), owner, { disabled: true })).status, 200);
  assert.equal((await call('DELETE', userPath(author.id), owner)).status, 200);

  assert.equal((await call('GET', `/api/chapters/${chapter.data.chapter.id}`, owner)).data.chapter.content, '原稿保留。');
  const retained = (await call('GET', `${book}/members`, owner)).data.members.find(({ id }) => id === author.id);
  assert.equal(retained.missing, true);
  assert.equal(retained.memberRole, 'editor');
  const reregistered = await register(author.username);
  assert.equal(reregistered.status, 201);
  assert.notEqual(reregistered.data.user.id, author.id);
  assert.equal((await call('GET', book, reregistered)).status, 403);
});

test('local mode rejects account deletion', async (t) => {
  const { call } = await fixture(t, { authMode: 'local' });
  assert.equal((await call('DELETE', userPath('local'))).status, 403);
  assert.equal((await call('GET', `${userPath('local')}/book-disposition`)).status, 403);
});

test('disposition transfers selected and remaining books including trash without exposing manuscripts to the manager', async (t) => {
  const { app, call, account, owner } = await fixture(t);
  const source = await account('disposal_source');
  const steward = await account('disposal_steward', 'steward');
  const target = await account('disposal_target');
  const admin = await account('disposal_admin', 'admin');
  const make = async (title, actor = source) => (await call('POST', '/api/books', actor, { title })).data.book.id;
  const live = await make('正常书稿');
  const trash = await make('回收书稿');
  const unrelated = await make('其他书稿', target);
  const chapter = await call('POST', `/api/books/${live}/chapters`, source, { title: '章节', content: '不得泄露的正文' });
  assert.equal(chapter.status, 201);
  assert.equal((await call('POST', `/api/books/${live}/members`, source, { userId: target.id, role: 'viewer' })).status, 201);
  assert.equal((await call('POST', `/api/books/${live}/members`, source, { userId: admin.id, role: 'editor' })).status, 201);
  assert.equal((await call('DELETE', `/api/books/${trash}`, source)).status, 200);
  app.store._getBookRef(live).pluginAccess = { ownerId: source.id, grants: {} };
  const route = `${userPath(source.id)}/book-disposition`;
  assert.equal((await call('GET', route, owner)).status, 409);
  assert.equal((await call('PATCH', userPath(source.id), steward, { disabled: true })).status, 200);
  assert.equal((await call('GET', route)).status, 401);
  assert.equal((await call('GET', route, admin)).status, 403);
  assert.equal((await call('GET', `${userPath(owner.id)}/book-disposition`, steward)).status, 403);
  const list = await call('GET', route, steward);
  assert.equal(list.status, 200);
  assert.deepEqual(list.data.books.map(({ id }) => id), [live, trash]);
  assert.ok(list.data.books.find(({ id }) => id === trash).trashedAt);
  assert.equal(list.data.books.find(({ id }) => id === live).collaboratorCount, 2);
  assert.ok(!JSON.stringify(list.data).includes('不得泄露的正文'));
  assert.ok(list.data.recipients.some(user => user.id === target.id));
  assert.ok(!list.data.recipients.some(user => [steward.id, source.id, owner.id].includes(user.id)));

  const payload = { targetUserId: target.id, reason: '停用账号交接', bookIds: [live] };
  assert.equal((await call('POST', route, steward, { ...payload, targetUserId: owner.id })).status, 400);
  assert.equal((await call('POST', route, owner, { ...payload, targetUserId: owner.id })).status, 400);
  assert.equal((await call('POST', route, steward, { ...payload, reason: '' })).status, 400);
  assert.equal((await call('POST', route, steward, { ...payload, all: true })).status, 400);
  assert.equal((await call('POST', route, steward, { ...payload, bookIds: [live, unrelated] })).status, 409);
  assert.equal(app.store._getBookRef(live).ownerId, source.id);

  assert.deepEqual((await call('POST', route, steward, payload)).data, { transferredIds: [live], remainingCount: 1 });
  assert.equal((await call('DELETE', userPath(source.id), steward)).status, 409);
  assert.equal(app.store._getBookRef(live).pluginAccess, undefined);
  assert.equal((await call('GET', `/api/chapters/${chapter.data.chapter.id}`, steward)).status, 403);
  assert.equal((await call('GET', `/api/chapters/${chapter.data.chapter.id}`, target)).data.chapter.content, '不得泄露的正文');
  assert.equal(app.store.getBookRole(live, admin.id), 'editor');
  assert.equal(app.store.getBookRole(live, source.id), null);
  assert.deepEqual((await call('POST', route, steward, { targetUserId: target.id, all: true, reason: payload.reason })).data,
    { transferredIds: [trash], remainingCount: 0 });
  const trashRow = app.store._getAnyBookRef(trash);
  assert.equal(trashRow.ownerId, target.id);
  assert.ok(trashRow.trashedAt);
  assert.equal((await call('DELETE', userPath(source.id), steward)).status, 200);
  const persisted = JSON.parse(fs.readFileSync(app.store.libraryPath, 'utf8'));
  assert.equal(persisted.books.find(book => book.id === trash).ownerId, target.id);
  const log = (await call('GET', '/api/review/operation-log?event=book.transferred', owner)).data.entries;
  assert.deepEqual(log.map(row => row.bookIds), [[trash], [live]]);
  assert.ok(log.every(row => row.sourceUserId === source.id && row.targetUserId === target.id && row.reason === payload.reason));
});

test('failed disposition persistence leaves the complete batch unchanged', async (t) => {
  const { app, call, account, owner } = await fixture(t);
  const source = await account('disposal_rollback');
  const target = await account('disposal_recipient');
  const first = (await call('POST', '/api/books', source, { title: '第一本' })).data.book.id;
  const second = (await call('POST', '/api/books', source, { title: '第二本' })).data.book.id;
  app.auth.updateUser(owner, source.id, { disabled: true });
  const failure = new Error('simulated book persistence failure');
  t.mock.method(app.store, '_persist', () => { throw failure; });
  assert.throws(() => app.auth.transferBookDisposition(owner, source.id, { targetUserId: target.id, all: true, reason: '交接' }), failure);
  assert.deepEqual(app.auth.listBookDisposition(owner, source.id).books.map(book => book.id), [first, second]);
  assert.equal(app.store._getBookRef(first).ownerId, source.id);
  assert.equal(app.store._getBookRef(second).ownerId, source.id);
});

test('failed account persistence rolls back the account and its grants in memory', async (t) => {
  const { app, account, owner } = await fixture(t);
  const target = await account('rollback_target');
  app.auth.updateUser(owner, target.id, { disabled: true });
  const session = { id: 'old-remembered-login', userId: target.id };
  app.auth.auth.sessions.push(session);
  const failure = new Error('simulated write failure');
  t.mock.method(app.auth, '_persistAuth', () => { throw failure; });
  assert.throws(() => app.auth.deleteUser(owner, target.id), failure);
  assert.ok(app.auth.findUserById(target.id));
  assert.ok(app.auth.auth.sessions.includes(session));
  assert.ok(new AuthService({ dataDir: app.dataDir, logger: {} }).init().findUserById(target.id));
});
