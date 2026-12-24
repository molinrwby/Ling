import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApplication } from '../src/application.mjs';

test('推荐书架只公开书主授权的书，好友荐书只对当前会话可读', async t => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'ling-book-recommend-'));
  const app = await createApplication({ dataDir, authMode: 'multi', backupIntervalMs: 0,
    logger: { info() {}, error() {}, warn() {}, log() {} } });
  t.after(async () => { await app.close(); await rm(dataDir, { recursive: true, force: true }); });
  const { url } = await app.listen(0, '127.0.0.1');
  const ebook = '/api/ext/ebook-reader';
  const friends = '/api/ext/writing-friends';
  const password = 'recommend-test-password-2026';
  async function call(method, route, body, cookie, expected = 200) {
    const headers = { ...(cookie ? { Cookie: cookie } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) };
    const reply = await fetch(url + route, { method, headers, body: JSON.stringify(body) });
    const raw = await reply.text();
    assert.equal(reply.status, expected, `${method} ${route} ${raw}`);
    return { ...(raw ? JSON.parse(raw) : {}), cookie: reply.headers.get('set-cookie')?.split(';')[0] };
  }
  const admin = await call('POST', '/api/auth/register', { username: 'shelf_owner', password }, undefined, 201);
  async function invite(username) {
    const { invite } = await call('POST', '/api/auth/invites', { role: 'member', maxUses: 1 }, admin.cookie, 201);
    return call('POST', '/api/auth/register', { username, password, inviteCode: invite.code }, undefined, 201);
  }
  const author = await invite('shelf_author');
  const reader = await invite('shelf_reader');
  const outsider = await invite('shelf_outsider');
  const as = account => (method, route, body, expected) => call(method, route, body, account.cookie, expected);
  const manage = as(admin), write = as(author), read = as(reader), stranger = as(outsider);
  for (const plugin of ['ebook-reader', 'writing-friends']) await manage('PUT', `/api/plugins/${plugin}/enabled`, { enabled: true });
  const { book } = await write('POST', '/api/books', { title: '作者的书稿' }, 201);
  const { chapter } = await write('POST', `/api/books/${book.id}/chapters`, { title: '序章', content: '只能在有权的阅读入口中读取。' }, 201);
  const offerRoute = `${ebook}/manuscript-offers/${book.id}`;
  assert.deepEqual((await manage('GET', ebook + '/sample-settings')).offers, []);
  await manage('PUT', offerRoute, { enabled: true }, 404);
  await write('PUT', offerRoute, { enabled: true });
  const [offer] = (await manage('GET', ebook + '/sample-settings')).offers;
  assert.equal(offer.title, book.title);
  const review = `${ebook}/sample-settings/manuscripts/${offer.id}`;
  const shelfBook = `${ebook}/samples/${offer.id}`;
  await read('GET', shelfBook, undefined, 404);
  await read('PUT', review, { listed: true }, 403);
  await manage('PUT', review, { listed: true });
  assert.equal((await read('GET', shelfBook)).book.volumes[0].chapters[0].id, chapter.id);
  assert.equal((await read('GET', shelfBook + `/chapters/${chapter.id}`)).text, chapter.content);
  await read('GET', `/api/chapters/${chapter.id}`, undefined, 403);
  await write('PUT', offerRoute, { enabled: false });
  await read('GET', shelfBook + `/chapters/${chapter.id}`, undefined, 404);
  await manage('PUT', review, { listed: true }, 404);
  const { id: uploaded } = await manage('POST', ebook + '/sample-settings/books', {
    title: '管理员选书', format: 'txt', volumes: [{ title: '', chapters: [{ title: '第一章', text: '荐书正文' }] }]
  }, 201);
  assert.ok((await read('GET', ebook + '/recommendation-shelf')).books.some(item => item.id === uploaded));
  const uploadRoute = url + ebook + '/sample-settings/upload?format=txt&title=大文件';
  const upload = (cookie, bytes) => fetch(uploadRoute, {
    method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/octet-stream', 'Content-Length': String(bytes) },
    duplex: 'half', body: (async function* () {
      const block = Buffer.alloc(1024 * 1024, 65);
      for (let sent = 0; sent < bytes; sent += block.length) yield block.subarray(0, Math.min(block.length, bytes - sent));
    })()
  });
  const size = 100 * 1024 * 1024;
  const denied = await upload(reader.cookie, 3);
  assert.equal(denied.status, 403);
  await denied.body.cancel();
  const largest = await upload(admin.cookie, size);
  assert.equal(largest.status, 201, await largest.clone().text());
  const bigBook = await largest.json();
  const fileRoute = ebook + '/samples/' + bigBook.id + '/file';
  const download = await fetch(url + fileRoute, { headers: { Cookie: reader.cookie } });
  assert.equal(download.status, 200);
  assert.equal(Number(download.headers.get('Content-Length')), size);
  let received = 0;
  for await (const chunk of download.body) received += chunk.length;
  assert.equal(received, size);
  const excess = await upload(admin.cookie, size + 1);
  assert.equal(excess.status, 413);
  await excess.body.cancel();
  await manage('DELETE', ebook + '/sample-settings/books/' + bigBook.id);
  await read('GET', fileRoute, undefined, 404);

  await write('POST', friends + '/requests', { username: reader.user.username });
  await read('POST', `${friends}/requests/${author.user.id}`, { action: 'accept' });
  const send = `${friends}/chat/${reader.user.id}`;
  const inbox = `${friends}/chat/${author.user.id}`;
  const picks = await write('GET', send + '/recommendations');
  assert.deepEqual(picks.manuscripts.map(item => item.id), [book.id]);
  assert.ok(picks.shelf.some(item => item.id === uploaded));
  const manuscript = { id: 'draft-card', recommendation: { kind: 'manuscript', sourceId: book.id, title: '伪造标题' } };
  const message = (await write('POST', send, manuscript)).message;
  assert.deepEqual(message.recommendation, { kind: 'manuscript', title: book.title, author: '' });
  assert.equal((await write('POST', send, manuscript)).message.ts, message.ts);
  await read('POST', inbox, manuscript, 404);
  const privateCard = `${inbox}/recommendations/${author.user.id}/draft-card`;
  assert.equal((await read('GET', privateCard)).book.title, book.title);
  assert.equal((await read('GET', privateCard + `/chapters/${chapter.id}`)).text, chapter.content);
  await stranger('GET', privateCard + `/chapters/${chapter.id}`, undefined, 404);
  await write('POST', send, { id: 'shelf-card', recommendation: { kind: 'shelf', sourceId: uploaded } });
  const shelfCard = `${inbox}/recommendations/${author.user.id}/shelf-card`;
  assert.equal((await read('GET', shelfCard)).shelfId, uploaded);
  await manage('DELETE', ebook + `/sample-settings/books/${uploaded}`);
  await read('GET', shelfCard, undefined, 404);

  await write('DELETE', `/api/books/${book.id}`);
  await read('GET', privateCard, undefined, 404);
  await write('POST', `/api/books/${book.id}/restore`, {});
  await read('GET', privateCard, undefined, 404);
  await write('POST', send, { id: 'ordinary-message', text: '正常聊天' });
  assert.equal((await read('GET', inbox)).messages.at(-1).text, '正常聊天');
});
