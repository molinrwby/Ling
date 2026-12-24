import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import { createApplication } from '../src/application.mjs';

const OWNER_PASSWORD = 'Owner-live-2026!';
const MEMBER_PASSWORD = 'Member-live-2026!';

async function boot() {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ling-collab-security-'));
  const quietLogger = { error() {}, warn() {}, log() {}, info() {} };
  const app = await createApplication({
    dataDir: path.join(rootDir, 'data'), pluginsDir: path.join(rootDir, 'plugins'),
    logger: quietLogger, authMode: 'multi', backupIntervalMs: 0
  });
  const address = await app.listen(0, '127.0.0.1');
  const clients = [];
  return {
    app, base: address.url, clients,
    async close() {
      for (const client of clients) client.terminate();
      await app.close();
      fs.rmSync(rootDir, { recursive: true, force: true });
    }
  };
}

async function call(base, method, url, body, cookie = '') {
  const headers = { Accept: 'application/json' };
  if (cookie) headers.Cookie = cookie;
  const init = { method, headers };
  if (body !== undefined) { headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(body); }
  const response = await fetch(base + url, init);
  const text = await response.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* 非 JSON 响应 */ }
  return { status: response.status, json, text, headers: response.headers };
}

function sessionCookie(response) {
  const raw = response.headers.getSetCookie?.()[0] || response.headers.get('set-cookie') || '';
  const pair = raw.split(';')[0];
  assert.match(pair, /^ling_session=/, '登录响应必须设置会话 Cookie');
  return { raw, cookie: pair };
}

async function login(base, username, password) {
  const response = await call(base, 'POST', '/api/auth/login', { username, password });
  assert.equal(response.status, 200, `账号 ${username} 应能登录`);
  return { ...sessionCookie(response), user: response.json.user };
}

async function registerOwner(base) {
  const response = await call(base, 'POST', '/api/auth/register', {
    username: 'owner_live', password: OWNER_PASSWORD, displayName: '实时安全主理人'
  });
  assert.equal(response.status, 201);
  return { ...sessionCookie(response), user: response.json.user };
}

async function registerMember(base, ownerCookie, username) {
  const invitation = await call(base, 'POST', '/api/auth/invites',
    { role: 'member', maxUses: 1, expiresInHours: 1 }, ownerCookie);
  assert.equal(invitation.status, 201);
  const response = await call(base, 'POST', '/api/auth/register', {
    username, password: MEMBER_PASSWORD, inviteCode: invitation.json.invite.code
  });
  assert.equal(response.status, 201);
  return { ...sessionCookie(response), user: response.json.user };
}

async function createChapter(base, ownerCookie, title = '实时权限测试') {
  const book = await call(base, 'POST', '/api/books', { title }, ownerCookie);
  assert.equal(book.status, 201);
  const created = await call(base, 'POST', `/api/books/${book.json.book.id}/chapters`,
    { title: '第一章 潮起', docType: 'markdown', content: '这里是可协作的正文。' }, ownerCookie);
  assert.equal(created.status, 201);
  return { bookId: book.json.book.id, chapterId: created.json.chapter.id };
}

async function addMember(base, ownerCookie, bookId, username, role) {
  const response = await call(base, 'POST', `/api/books/${bookId}/members`, { username, role }, ownerCookie);
  assert.equal(response.status, 201);
}

async function contentOf(base, cookie, chapterId) {
  const response = await call(base, 'GET', `/api/chapters/${chapterId}`, undefined, cookie);
  assert.equal(response.status, 200);
  return response.json.chapter.content;
}

function delay(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

async function waitFor(predicate, { timeout = 3000, interval = 20, label = '条件' } = {}) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await delay(interval);
  }
  throw new Error(`等待超时：${label}`);
}

function wsUrl(base, chapterId) {
  return `${base.replace(/^http/, 'ws')}/collab?chapter=${encodeURIComponent(chapterId)}`;
}

/** 尝试建立 WebSocket 并返回握手被拒的 HTTP 状态（成功握手则抛错）。 */
function rejectedUpgrade(base, chapterId, { cookie = '', origin = base } = {}) {
  return new Promise((resolve, reject) => {
    const headers = {};
    if (cookie) headers.Cookie = cookie;
    if (origin) headers.Origin = origin;
    const ws = new WebSocket(wsUrl(base, chapterId), { headers });
    const timer = setTimeout(() => { ws.terminate(); reject(new Error('等待 WebSocket 拒绝超时')); }, 3000);
    ws.once('open', () => { clearTimeout(timer); ws.terminate(); reject(new Error('无权限连接不应握手成功')); });
    ws.once('unexpected-response', (_request, response) => {
      clearTimeout(timer); response.resume(); ws.terminate(); resolve(response.statusCode);
    });
    ws.on('error', (error) => {
      if (error && error.code !== 'ECONNRESET' && error.message && !/socket hang up|closed before/i.test(error.message)) {
        // 握手失败后 ws 可能补发 error；unexpected-response 已经给出权威状态码时忽略。
      }
    });
    setTimeout(() => ws.terminate(), 3500).unref?.();
  });
}

/**
 * 最小协作客户端：只实现 Markdown 正文的 Y.Text 同步与显式 flush。
 * remote 来源的更新不重复发回服务端，行为与浏览器 CollabProvider 一致。
 */
async function connect(base, ctx, { cookie, chapterId, origin = base, expectSeed = '这里是可协作的正文。' }) {
  const ws = new WebSocket(wsUrl(base, chapterId), { headers: { Cookie: cookie, Origin: origin } });
  const doc = new Y.Doc();
  let flushed = 0;
  let closeInfo = null;
  const closed = new Promise((resolve) => ws.on('close', (code, reason) => {
    closeInfo = { code, reason: reason.toString() };
    resolve(closeInfo);
  }));
  ws.on('error', () => { /* 测试通过 closed/closeInfo 观察结果 */ });
  ws.on('message', (data, isBinary) => {
    if (!isBinary) {
      if (data.toString() === 'flushed') flushed += 1;
      return;
    }
    const decoder = decoding.createDecoder(new Uint8Array(data));
    if (decoding.readVarUint(decoder) !== 0) return;
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, 0);
    syncProtocol.readSyncMessage(decoder, encoder, doc, 'remote');
    if (encoding.length(encoder) > 1 && ws.readyState === WebSocket.OPEN) ws.send(encoding.toUint8Array(encoder));
  });
  doc.on('update', (update, updateOrigin) => {
    if (updateOrigin === 'remote' || updateOrigin === 'seed') return;
    if (ws.readyState !== WebSocket.OPEN) return;
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, 0);
    syncProtocol.writeUpdate(encoder, update);
    ws.send(encoding.toUint8Array(encoder));
  });
  const client = {
    ws, doc, get closeInfo() { return closeInfo; }, closed,
    terminate() { try { ws.terminate(); } catch { /* ignore */ } try { doc.destroy(); } catch { /* ignore */ } },
    edit(text) { const ytext = doc.getText('content'); ytext.insert(ytext.length, text); },
    async flush() {
      if (ws.readyState !== WebSocket.OPEN) throw new Error('连接已关闭，无法 flush');
      const before = flushed;
      ws.send('flush');
      await waitFor(() => flushed > before, { label: '服务端确认 flush' });
    }
  };
  ctx.clients.push(client);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('WebSocket 打开超时')), 3000);
    ws.once('open', () => { clearTimeout(timer); resolve(); });
    ws.once('unexpected-response', (_request, response) => { clearTimeout(timer); response.resume(); reject(new Error(`WebSocket 被拒绝：${response.statusCode}`)); });
  });
  const step1 = encoding.createEncoder();
  encoding.writeVarUint(step1, 0);
  syncProtocol.writeSyncStep1(step1, doc);
  ws.send(encoding.toUint8Array(step1));
  await waitFor(() => doc.getText('content').toString().includes(expectSeed), { label: '收到服务端初始文档' });
  return client;
}

test('实时安全：WS 升级鉴权、成员隔离与 viewer 只读不落盘', { timeout: 20000 }, async () => {
  const ctx = await boot();
  try {
    const { base, app } = ctx;
    const owner = await registerOwner(base);
    const { bookId, chapterId } = await createChapter(base, owner.cookie);
    const viewer = await registerMember(base, owner.cookie, 'viewer_live');
    const outsider = await registerMember(base, owner.cookie, 'outsider_live');
    await addMember(base, owner.cookie, bookId, 'viewer_live', 'viewer');

    assert.equal(await rejectedUpgrade(base, chapterId, { cookie: '' }), 401, '未登录不能建立协作连接');
    assert.equal(await rejectedUpgrade(base, chapterId, { cookie: owner.cookie, origin: 'https://evil.example' }), 403, '跨站 Origin 不能建立协作连接');
    assert.equal(await rejectedUpgrade(base, chapterId, { cookie: outsider.cookie }), 403, '非书籍成员不能建立协作连接');

    const viewerWs = await connect(base, ctx, { cookie: viewer.cookie, chapterId });
    const before = await contentOf(base, owner.cookie, chapterId);
    viewerWs.edit('【查看者尝试写入】');
    await viewerWs.flush();
    assert.equal(await contentOf(base, owner.cookie, chapterId), before, 'viewer 的连接发送 Yjs 更新也不能改变正文');

    const ownerWs = await connect(base, ctx, { cookie: owner.cookie, chapterId });
    ownerWs.edit('\n主人写入的一句。');
    await ownerWs.flush();
    assert.match(await contentOf(base, owner.cookie, chapterId), /主人写入的一句/);
    const revisions = await call(base, 'GET', `/api/chapters/${chapterId}/revisions`, undefined, viewer.cookie);
    assert.equal(revisions.status, 200);
    assert.equal(revisions.json.revisions[0].author, owner.user.displayName);
    await waitFor(() => viewerWs.doc.getText('content').toString().includes('主人写入的一句'), { label: 'viewer 实时收到合法更新' });
    assert.equal(app.collab.getRoomInfo(chapterId).connections.find((conn) => conn.username === 'viewer_live').role, 'viewer');
  } finally {
    await ctx.close();
  }
});

test('协作修订区分单一作者与多人合并批次', { timeout: 20000 }, async () => {
  const ctx = await boot();
  try {
    const { app, base } = ctx;
    app.collab.debounceMs = 10_000;
    const owner = await registerOwner(base);
    const editor = await registerMember(base, owner.cookie, 'revision_editor');
    const { bookId, chapterId } = await createChapter(base, owner.cookie);
    await addMember(base, owner.cookie, bookId, editor.user.username, 'editor');
    const first = await connect(base, ctx, { cookie: owner.cookie, chapterId });
    const second = await connect(base, ctx, { cookie: editor.cookie, chapterId });
    first.edit('【主人修订】');
    second.edit('【编辑修订】');
    await waitFor(() => first.doc.getText('content').toString().includes('编辑修订')
      && second.doc.getText('content').toString().includes('主人修订'), { label: '两人的更新已通过服务端交换' });
    await first.flush();
    second.edit('【编辑独立修订】');
    await second.flush();
    const result = await call(base, 'GET', `/api/chapters/${chapterId}/revisions`, undefined, owner.cookie);
    assert.equal(result.status, 200);
    assert.deepEqual(result.json.revisions.map(row => row.author), [editor.user.displayName || editor.user.username, null]);
  } finally {
    await ctx.close();
  }
});

test('实时安全：降级立即只读、移除/退出断开 4403、恢复权限后可再编辑', { timeout: 25000 }, async () => {
  const ctx = await boot();
  try {
    const { base } = ctx;
    const owner = await registerOwner(base);
    const writer = await registerMember(base, owner.cookie, 'writer_live');
    const { bookId, chapterId } = await createChapter(base, owner.cookie);
    await addMember(base, owner.cookie, bookId, 'writer_live', 'editor');

    const writerWs = await connect(base, ctx, { cookie: writer.cookie, chapterId });
    const ownerWs = await connect(base, ctx, { cookie: owner.cookie, chapterId });
    writerWs.edit('\n编辑者写入的第一句。');
    await writerWs.flush();
    assert.match(await contentOf(base, owner.cookie, chapterId), /编辑者写入的第一句/);
    await waitFor(() => ownerWs.doc.getText('content').toString().includes('编辑者写入的第一句'), { label: '主人收到编辑者更新' });

    const downgrade = await call(base, 'PATCH', `/api/books/${bookId}/members/${writer.user.id}`, { role: 'viewer' }, owner.cookie);
    assert.equal(downgrade.status, 200);
    assert.equal((await Promise.race([writerWs.closed, delay(2000).then(() => ({ code: 'timeout' }))])).code, 4404, '编辑器被降为 viewer 时要求客户端丢弃旧文档并重新只读打开');
    assert.equal(ctx.app.collab.getRoomInfo(chapterId).connections.some((conn) => conn.username === 'writer_live'), false, '被降级的旧连接不再计入有效在线成员');
    const afterDowngrade = await contentOf(base, owner.cookie, chapterId);

    const stillReadable = await connect(base, ctx, { cookie: writer.cookie, chapterId });
    assert.equal(ctx.app.collab.getRoomInfo(chapterId).connections.find((conn) => conn.username === 'writer_live').role, 'viewer');
    stillReadable.edit('【新只读连接尝试写入】');
    await stillReadable.flush();
    await delay(650);
    assert.equal(await contentOf(base, owner.cookie, chapterId), afterDowngrade, 'viewer 新连接也不能写入');

    const upgradeBack = await call(base, 'PATCH', `/api/books/${bookId}/members/${writer.user.id}`, { role: 'editor' }, owner.cookie);
    assert.equal(upgradeBack.status, 200);
    // 恢复编辑权限后重新打开章节：新的连接得到可写角色，并能正常提交。
    const restoredWs = await connect(base, ctx, { cookie: writer.cookie, chapterId });
    restoredWs.edit('\n权限恢复后继续写。');
    await restoredWs.flush();
    assert.match(await contentOf(base, owner.cookie, chapterId), /权限恢复后继续写/);

    const removed = await call(base, 'DELETE', `/api/books/${bookId}/members/${writer.user.id}`, undefined, owner.cookie);
    assert.equal(removed.status, 200);
    assert.equal((await Promise.race([restoredWs.closed, delay(2000).then(() => ({ code: 'timeout' }))])).code, 4403, '被移除成员已有的协作连接应立即关闭');
    assert.equal((await Promise.race([stillReadable.closed, delay(2000).then(() => ({ code: 'timeout' }))])).code, 4403, '同时存在的旧只读连接也必须关闭');
    assert.equal(await rejectedUpgrade(base, chapterId, { cookie: writer.cookie }), 403, '被移除成员不能用旧 Cookie 重新连接');
    assert.equal((await call(base, 'GET', `/api/chapters/${chapterId}`, undefined, writer.cookie)).status, 403);
    assert.equal(ownerWs.closeInfo, null, '其他成员的连接不受影响');

    // 自行退出：恢复成员后连接，再通过 leave 离开，也会立即被断开。
    await addMember(base, owner.cookie, bookId, 'writer_live', 'editor');
    const leavingWs = await connect(base, ctx, { cookie: writer.cookie, chapterId });
    const left = await call(base, 'POST', `/api/books/${bookId}/leave`, {}, writer.cookie);
    assert.equal(left.status, 200);
    assert.equal((await Promise.race([leavingWs.closed, delay(2000).then(() => ({ code: 'timeout' }))])).code, 4403);

    await ownerWs.flush();
    assert.match(await contentOf(base, owner.cookie, chapterId), /权限恢复后继续写/);
  } finally {
    await ctx.close();
  }
});

test('实时安全：撤销其他设备/改密/退出令会话立即断开 WS 与 SSE', { timeout: 25000 }, async () => {
  const ctx = await boot();
  try {
    const { base, app } = ctx;
    const owner = await registerOwner(base);
    const book = await call(base, 'POST', '/api/books', { title: '会话测试' }, owner.cookie);
    const chapter = await call(base, 'POST', `/api/books/${book.json.book.id}/chapters`,
      { title: '第一章', docType: 'markdown', content: '这里是可协作的正文。' }, owner.cookie);
    const chapterId = chapter.json.chapter.id;
    const ownerB = await login(base, 'owner_live', OWNER_PASSWORD);

    const wsA = await connect(base, ctx, { cookie: owner.cookie, chapterId });
    const wsB = await connect(base, ctx, { cookie: ownerB.cookie, chapterId });

    const sse = async (cookie) => {
      const controller = new AbortController();
      const response = await fetch(base + '/api/events', { headers: { Cookie: cookie, Accept: 'text/event-stream' }, signal: controller.signal });
      assert.equal(response.status, 200);
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let text = '';
      let ended = false;
      const done = (async () => {
        try {
          for (;;) {
            const { value, done: eof } = await reader.read();
            if (eof) break;
            text += decoder.decode(value, { stream: true });
          }
        } catch (error) { if (error.name !== 'AbortError') throw error; }
        ended = true;
      })();
      await waitFor(() => text.includes('event: ready'), { label: 'SSE ready' });
      return { done, isEnded: () => ended, text: () => text, close: () => { controller.abort(); reader.cancel().catch(() => {}); } };
    };
    const sseA = await sse(owner.cookie);
    const sseB = await sse(ownerB.cookie);

    // 设备 B 退出其他设备：A 的实时通道立即失效；B 自己不受影响。
    const revoked = await call(base, 'DELETE', '/api/auth/sessions', undefined, ownerB.cookie);
    assert.equal(revoked.status, 200);
    assert.equal(revoked.json.revoked, 1);
    const closedA = await Promise.race([wsA.closed, delay(2000).then(() => ({ code: 'timeout' }))]);
    assert.equal(closedA.code, 4401, '被撤销设备的协作连接应立即关闭');
    await Promise.race([sseA.done, delay(2000).then(() => { throw new Error('被撤销设备的 SSE 没有结束'); })]);
    assert.equal(sseA.isEnded(), true);
    assert.equal(wsB.closeInfo, null, '当前设备保持正常');
    await delay(100);
    assert.equal(sseB.isEnded(), false);

    // 会话过期（不经过 HTTP 访问）：下一次协作消息复核时立即断开。
    const ownerC = await login(base, 'owner_live', OWNER_PASSWORD);
    const wsC = await connect(base, ctx, { cookie: ownerC.cookie, chapterId });
    const sessionC = app.auth.resolveSession(decodeURIComponent(ownerC.cookie.replace(/^ling_session=/, '')));
    assert.ok(sessionC);
    sessionC.session.expiresAt = new Date(Date.now() - 1000).toISOString();
    wsC.edit('\n过期会话不应落盘。');
    const closedC = await Promise.race([wsC.closed, delay(2500).then(() => ({ code: 'timeout' }))]);
    assert.equal(closedC.code, 4401, '过期会话的旧连接在下一次复核时关闭');
    assert.doesNotMatch(await contentOf(base, ownerB.cookie, chapterId), /过期会话不应落盘/);

    // 修改密码保留当前设备，其他设备的连接立即失效。
    const ownerD = await login(base, 'owner_live', OWNER_PASSWORD);
    const wsD = await connect(base, ctx, { cookie: ownerD.cookie, chapterId });
    const changed = await call(base, 'POST', '/api/auth/change-password',
      { currentPassword: OWNER_PASSWORD, newPassword: 'Owner-live-2027!' }, ownerB.cookie);
    assert.equal(changed.status, 200);
    assert.equal((await Promise.race([wsD.closed, delay(2000).then(() => ({ code: 'timeout' }))])).code, 4401, '改密后其他设备应立即断开协作');
    assert.equal(wsB.closeInfo, null, '改密的当前设备不受影响');
    const again = await login(base, 'owner_live', 'Owner-live-2027!');
    const sseAgain = await sse(again.cookie);
    const logout = await call(base, 'POST', '/api/auth/logout', {}, ownerB.cookie);
    assert.equal(logout.status, 200);
    assert.equal((await Promise.race([wsB.closed, delay(2000).then(() => ({ code: 'timeout' }))])).code, 4401, '退出登录应立即断开自己的协作连接');
    await Promise.race([sseB.done, delay(2000).then(() => { throw new Error('退出登录后 SSE 没有结束'); })]);
    await delay(100);
    assert.equal(sseAgain.isEnded(), false, '退出当前设备不应影响同一账号在另一台设备上的登录');
    sseAgain.close();
    // B 已登出，无法再读取正文。
    assert.equal((await call(base, 'GET', `/api/chapters/${chapterId}`, undefined, ownerB.cookie)).status, 401);
  } finally {
    await ctx.close();
  }
});

test('实时安全：停用账号立即断开其所有协作连接并拒绝旧 Cookie 重连', { timeout: 20000 }, async () => {
  const ctx = await boot();
  try {
    const { base, app } = ctx;
    const owner = await registerOwner(base);
    const writer = await registerMember(base, owner.cookie, 'disabled_live');
    const { bookId, chapterId } = await createChapter(base, owner.cookie);
    await addMember(base, owner.cookie, bookId, 'disabled_live', 'editor');
    const writerWs = await connect(base, ctx, { cookie: writer.cookie, chapterId });

    const disabled = await call(base, 'PATCH', `/api/auth/users/${writer.user.id}`, { disabled: true }, owner.cookie);
    assert.equal(disabled.status, 200);
    assert.equal(disabled.json.user.disabled, true);
    assert.equal((await Promise.race([writerWs.closed, delay(2000).then(() => ({ code: 'timeout' }))])).code, 4401);
    assert.equal(await rejectedUpgrade(base, chapterId, { cookie: writer.cookie }), 401);
    assert.equal((await call(base, 'GET', '/api/chapters/' + chapterId, undefined, writer.cookie)).status, 401);
    assert.equal(app.auth.isSessionActive(writer.user.id, app.auth.resolveSession(decodeURIComponent(writer.cookie.replace(/^ling_session=/, '')))?.session?.id || 'gone'), false);
  } finally {
    await ctx.close();
  }
});
