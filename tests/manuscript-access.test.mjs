import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createApplication } from '../src/application.mjs';

async function fixture(t, authMode = 'multi') {
  fs.mkdirSync('_tmp', { recursive: true });
  const dataDir = fs.mkdtempSync(path.resolve('_tmp', 'manuscript-access-'));
  const pluginsDir = path.join(dataDir, 'fixtures');
  let app;
  t.after(async () => { await app?.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  for (const [id, manuscriptAccess] of [['fixture-reader', true], ['fixture-ungranted', true], ['fixture-undeclared', false]]) {
    const dir = path.join(pluginsDir, id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({ id, name: id, version: '1.0.0', apiVersion: 1, server: 'server.mjs', manuscriptAccess }));
    fs.writeFileSync(path.join(dir, 'server.mjs'), `export function activate(ctx) {
      let previous;
      ctx.route('GET', '/fixture', ({ query, manuscripts }) => {
        const late = previous?.list();
        previous = manuscripts;
        return { available: Boolean(manuscripts), late, books: manuscripts?.list(),
          book: manuscripts?.get(query.id), chapter: manuscripts?.getChapter(query.id, query.chapter) };
      });
    }`);
  }
  app = await createApplication({ dataDir, pluginsDir, authMode, backupIntervalMs: 0, logger: console });
  const { url } = await app.listen();
  async function call(method, route, actor, body) {
    const headers = { ...(actor ? { Cookie: actor.cookie } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) };
    const r = await fetch(url + route, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, data: await r.json(), cookie: r.headers.getSetCookie()[0]?.split(';')[0], cache: r.headers.get('cache-control') };
  }
  const account = async (username) => {
    const result = await call('POST', '/api/auth/register', null, { username, password: 'test-only-password' });
    assert.equal(result.status, 201);
    return { ...result.data.user, cookie: result.cookie };
  };
  return { app, call, account };
}

test('manuscript grants are explicit, scoped to the real plugin and caller, and immediately revocable', async (t) => {
  const { call, account } = await fixture(t);
  const manager = await account('grant_manager');
  assert.equal((await call('PUT', '/api/auth/registration', manager, { open: true })).status, 200);
  const writer = await account('grant_writer');
  const reader = await account('grant_reader');
  const outsider = await account('grant_outsider');
  const { data: { book } } = await call('POST', '/api/books', writer, { title: 'Private manuscript', description: 'Description' });
  const route = `/api/books/${book.id}`;
  const policy = `${route}/plugin-access`;
  const publishText = '翎'.repeat(999) + '🪶' + '后续私密内容';
  const { data: { chapter } } = await call('POST', `${route}/chapters`, writer, { title: 'Selected chapter', content: publishText });
  const { data: { chapter: hidden } } = await call('POST', `${route}/chapters`, writer, { title: 'Hidden chapter', content: 'Hidden' });
  assert.equal((await call('POST', `${route}/members`, writer, { userId: reader.id, role: 'viewer' })).status, 201);
  const fetchPlugin = (actor, pluginId = 'fixture-reader', wanted = chapter.id) =>
    call('GET', `/api/ext/${pluginId}/fixture?id=${book.id}&chapter=${wanted}&pluginId=fixture-reader`, actor);
  const grant = (access, audience = 'members', chapterIds = access === 'metadata' ? [] : [chapter.id]) =>
    ({ grants: [{ pluginId: 'fixture-reader', audience, access, chapterIds }] });

  assert.equal((await call('GET', policy)).status, 401);
  assert.equal((await call('GET', policy, manager)).status, 403);
  assert.equal((await call('PUT', policy, reader, grant('read'))).status, 403);
  assert.deepEqual((await call('GET', policy, writer)).data, { grants: [] });
  assert.equal((await fetchPlugin(writer)).data.chapter, null);
  assert.equal((await call('PUT', policy, writer, grant('read', 'members', ['missing']))).status, 400);
  assert.equal((await call('PUT', policy, writer, grant('preview', 'members', []))).status, 400);
  assert.equal((await call('PUT', policy, writer, grant('export'))).status, 400);
  assert.equal((await call('PUT', policy, writer, grant('metadata', 'self'))).status, 200);
  assert.equal((await fetchPlugin(reader)).data.book, null);
  assert.deepEqual((await fetchPlugin(writer)).data.book, { id: book.id, title: book.title, author: '', description: 'Description', access: 'metadata', chapters: [] });
  assert.equal((await fetchPlugin(writer)).data.chapter, null);

  const preview = grant('preview');
  const write = await call('PUT', policy, writer, preview);
  assert.equal(write.cache, 'no-store');
  assert.deepEqual(write.data, preview);
  const result = await fetchPlugin(reader);
  assert.equal(result.cache, 'no-store');
  assert.deepEqual(result.data.late, []);
  assert.deepEqual(result.data.book.chapters, [{ id: chapter.id, title: chapter.title }]);
  assert.deepEqual(result.data.chapter, { id: chapter.id, bookId: book.id, title: chapter.title, content: '翎'.repeat(999) + '🪶', truncated: true });
  assert.equal((await fetchPlugin(reader, 'fixture-reader', hidden.id)).data.chapter, null);
  assert.deepEqual((await fetchPlugin(outsider)).data.books, []);
  assert.equal((await fetchPlugin(reader, 'fixture-ungranted')).data.book, null);
  assert.equal((await fetchPlugin(reader, 'fixture-undeclared')).data.available, false);
  assert.equal((await call('PUT', policy, writer, grant('read'))).status, 200);
  assert.equal((await fetchPlugin(reader)).data.chapter.content, publishText);
  assert.equal((await call('DELETE', `/api/chapters/${chapter.id}`, writer)).status, 200);
  assert.equal((await fetchPlugin(reader)).data.chapter, null);
  assert.deepEqual((await fetchPlugin(reader)).data.book.chapters, []);
  assert.equal((await call('PUT', policy, writer, grant('read'))).status, 400);
  assert.equal((await call('PATCH', `/api/auth/users/${writer.id}`, manager, { disabled: true })).status, 200);
  assert.equal((await fetchPlugin(reader)).data.book, null);
  assert.equal((await call('PATCH', `/api/auth/users/${writer.id}`, manager, { disabled: false })).status, 200);
  writer.cookie = (await call('POST', '/api/auth/login', null, { username: writer.username, password: 'test-only-password' })).cookie;
  assert.equal((await call('DELETE', `${route}/members/${reader.id}`, writer)).status, 200);
  assert.equal((await fetchPlugin(reader)).data.book, null);
  assert.equal((await call('PUT', policy, writer, { grants: [] })).status, 200);
  assert.equal((await fetchPlugin(writer)).data.book, null);
});

test('normal ownership transfer clears grants even after transfer back; local mode also defaults to deny', async (t) => {
  const { call, account } = await fixture(t);
  const owner = await account('transfer_grant_owner');
  assert.equal((await call('PUT', '/api/auth/registration', owner, { open: true })).status, 200);
  const recipient = await account('transfer_grant_other');
  const { data: { book } } = await call('POST', '/api/books', owner, { title: 'Transfer' });
  const route = `/api/books/${book.id}`;
  const policy = `${route}/plugin-access`;
  const grant = { grants: [{ pluginId: 'fixture-reader', audience: 'self', access: 'metadata' }] };
  assert.equal((await call('PUT', policy, owner, grant)).status, 200);
  assert.equal((await call('POST', `${route}/members`, owner, { userId: recipient.id, role: 'viewer' })).status, 201);
  assert.equal((await call('POST', `${route}/transfer-owner`, owner, { userId: recipient.id })).status, 200);
  assert.deepEqual((await call('GET', policy, recipient)).data, { grants: [] });
  assert.equal((await call('POST', `${route}/transfer-owner`, recipient, { userId: owner.id })).status, 200);
  assert.deepEqual((await call('GET', policy, owner)).data, { grants: [] });

  const local = await fixture(t, 'local');
  const created = await local.call('POST', '/api/books', null, { title: 'Local manuscript' });
  const id = created.data.book.id;
  const invoke = () => local.call('GET', `/api/ext/fixture-reader/fixture?id=${id}`);
  assert.equal((await invoke()).data.book, null);
  assert.equal((await local.call('PUT', `/api/books/${id}/plugin-access`, null, grant)).status, 200);
  assert.equal((await invoke()).data.book.title, 'Local manuscript');
});
