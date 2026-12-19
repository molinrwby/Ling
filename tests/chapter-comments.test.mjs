import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { createApplication } from '../src/application.mjs';

test('章节批注按书籍权限隔离，保留回复并随备份恢复', async t => {
  const scratch = path.resolve('_tmp');
  mkdirSync(scratch, { recursive: true });
  const dataDir = mkdtempSync(path.join(scratch, 'comments-test-'));
  const app = await createApplication({ dataDir, authMode: 'multi', pluginsDir: path.join(dataDir, 'empty'), backupIntervalMs: 0 });
  t.after(async () => { await app.close(); rmSync(dataDir, { recursive: true, force: true }); });
  const { url } = await app.listen();
  const cookies = new Map();
  async function api(who, route, method, body, status = 200) {
    const r = await fetch(`${url}/api/${route}`, {
      method, headers: { cookie: cookies.get(who) || '', 'content-type': 'application/json' }, body: JSON.stringify(body)
    });
    const payload = await r.json();
    assert.equal(r.status, status, `${method} ${route}: ${JSON.stringify(payload)}`);
    if (r.headers.has('set-cookie')) cookies.set(who, r.headers.get('set-cookie').split(';')[0]);
    return payload;
  }
  const password = 'Comments-fixture-2026!';
  const owner = { username: 'review_owner', password };
  await api('owner', 'auth/register', 'POST', owner, 201);
  for (const who of ['reader', 'outsider']) {
    const { invite } = await api('owner', 'auth/invites', 'POST', { role:'member', maxUses:1, expiresInHours:1 }, 201);
    await api(who, 'auth/register', 'POST', { username:`review_${who}`, password, inviteCode:invite.code }, 201);
  }
  const { book } = await api('owner', 'books', 'POST', { title:'测试书' }, 201);
  await api('owner', `books/${book.id}/members`, 'POST', { username:'review_reader', role:'viewer' }, 201);
  const { chapter } = await api('owner', `books/${book.id}/chapters`, 'POST', { title:'测试章', content:'灯塔亮了。' }, 201);
  const route = `chapters/${chapter.id}/comments`;
  await api('guest', route, 'GET', undefined, 401);
  await api('outsider', route, 'GET', undefined, 403);
  const revisions = `chapters/${chapter.id}/revisions`;
  await api('outsider', revisions, 'GET', undefined, 403);
  await api('owner', `chapters/${chapter.id}`, 'PATCH', { content:'灯塔亮了三次。' });
  const entries = (await api('reader', revisions, 'GET')).revisions;
  assert.equal(entries.length, 1);
  assert.deepEqual({ author: entries[0].author, line: entries[0].line, before: entries[0].before, after: entries[0].after },
    { author:'review_owner', line:1, before:'', after:'三次' });
  const { thread } = await api('owner', route, 'POST', { quote:'灯塔亮了三次。', text:'伏笔' }, 201);
  assert.equal(thread.matchesAtCreation, true);
  await api('reader', `${route}/${thread.id}`, 'POST', { text:'收到' }, 201);
  await api('reader', `${route}/${thread.id}`, 'PATCH', { resolved:true }, 403);
  const pendingRoute = 'review/pending-comments';
  assert.deepEqual(await api('outsider', pendingRoute, 'GET'), { count:0, items:[] });
  const pending = await api('reader', pendingRoute, 'GET');
  assert.equal(pending.count, 1);
  assert.equal(pending.items[0].chapterId, chapter.id);
  assert.equal(Object.hasOwn(pending.items[0], 'quote'), false);
  assert.equal(Object.hasOwn(pending.items[0], 'text'), false);
  const { backup } = await api('owner', 'backups', 'POST', {}, 201);
  await api('owner', `${route}/${thread.id}`, 'PATCH', { resolved:true });
  assert.deepEqual(await api('reader', pendingRoute, 'GET'), { count:0, items:[] });
  await api('owner', `backups/${backup.id}/restore`, 'POST', {});
  await api('owner', 'auth/login', 'POST', owner);
  assert.deepEqual((await api('owner', revisions, 'GET')).revisions, entries);
  const { threads } = await api('owner', route, 'GET');
  assert.equal(threads[0].resolved, false);
  assert.equal(threads[0].replies[0].text, '收到');
  const shares = `chapters/${chapter.id}/shares`;
  await api('reader', shares, 'POST', { days: 1 }, 403);
  const { token } = await api('owner', shares, 'POST', { days: 1, password:'Test-reader-pass!' }, 201);
  await api('guest', 'read-share', 'POST', { token, password:'wrong' }, 403);
  await api('owner', `chapters/${chapter.id}`, 'PATCH', { content:'修改之后的正文。' });
  assert.deepEqual(await api('guest', 'read-share', 'POST', { token, password:'Test-reader-pass!' }),
    { title:'测试章', content:'灯塔亮了三次。' });
  const { shares: links } = await api('owner', shares, 'GET');
  assert.equal(links.length, 1);
  assert.equal(Object.hasOwn(links[0], 'token'), false);
  await api('owner', `${shares}/${links[0].id}`, 'DELETE');
  await api('guest', 'read-share', 'POST', { token, password:'Test-reader-pass!' }, 404);
  await api('reader', 'review/operation-log', 'GET', undefined, 403);
  const { entries: log } = await api('owner', 'review/operation-log', 'GET');
  assert.ok(log.some(row => row.event === 'share.created' && row.actor === owner.username));
  assert.ok(log.some(row => row.event === 'share.revoked'));
  assert.doesNotMatch(JSON.stringify(log), /Test-reader-pass|灯塔亮了|修改之后/);
  assert.ok(!JSON.stringify(log).includes(token));
  const { token: restoreToken } = await api('owner', shares, 'POST', { days: 1 }, 201);
  await api('guest', 'read-share', 'POST', { token: restoreToken });
  await api('owner', `backups/${backup.id}/restore`, 'POST', {});
  await api('guest', 'read-share', 'POST', { token: restoreToken }, 404);
  await api('owner', 'auth/login', 'POST', owner);
  const commentsFile = path.join(dataDir, 'chapter-comments', `${chapter.id}.json`);
  await api('owner', `chapters/${chapter.id}`, 'DELETE');
  assert.equal(existsSync(commentsFile), true, '回收站中的章节仍保留批注');
  assert.deepEqual(await api('owner', pendingRoute, 'GET'), { count:0, items:[] });
  await api('owner', `chapters/${chapter.id}/permanent`, 'DELETE');
  assert.equal(existsSync(commentsFile), false, '彻底删除同时清理批注');
});
