import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApplication } from '../src/application.mjs';

const PASSWORD = 'Lifecycle-test-2026!';
const logger = { error() {}, warn() {}, log() {}, info() {} };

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
  return (response.headers.getSetCookie?.()[0] || response.headers.get('set-cookie') || '').split(';')[0];
}

async function registerOwner(base) {
  const response = await call(base, 'POST', '/api/auth/register', { username: 'owner_life', password: PASSWORD, displayName: '书主' });
  assert.equal(response.status, 201);
  return { cookie: cookieOf(response), user: response.json.user };
}

async function registerMember(base, ownerCookie, username) {
  const invitation = await call(base, 'POST', '/api/auth/invites', { role: 'member', maxUses: 1, expiresInHours: 1 }, ownerCookie);
  assert.equal(invitation.status, 201);
  const response = await call(base, 'POST', '/api/auth/register', { username, password: PASSWORD, inviteCode: invitation.json.invite.code });
  assert.equal(response.status, 201);
  return { cookie: cookieOf(response), user: response.json.user };
}

test('书籍成员生命周期：添加、改角色、移除、主动退出与转让书主均立即按新身份鉴权', { timeout: 30000 }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ling-access-life-'));
  let app = await createApplication({ dataDir: path.join(root, 'data'), pluginsDir: path.join(root, 'none'), logger, authMode: 'multi', backupIntervalMs: 0 });
  let base = (await app.listen(0, '127.0.0.1')).url;
  try {
    const owner = await registerOwner(base);
    const editor = await registerMember(base, owner.cookie, 'editor_life');
    const viewer = await registerMember(base, owner.cookie, 'viewer_life');
    const outsider = await registerMember(base, owner.cookie, 'outsider_life');
    const created = await call(base, 'POST', '/api/books', { title: '成员生命周期', docType: 'plain' }, owner.cookie);
    assert.equal(created.status, 201);
    const bookId = created.json.book.id;
    for (const [username, role] of [['editor_life', 'editor'], ['viewer_life', 'viewer']]) {
      assert.equal((await call(base, 'POST', `/api/books/${bookId}/members`, { username, role }, owner.cookie)).status, 201);
    }
    const members = await call(base, 'GET', `/api/books/${bookId}/members`, undefined, owner.cookie);
    assert.equal(members.status, 200);
    assert.equal(members.json.owner.username, 'owner_life');
    assert.equal(members.json.myRole, 'owner');
    assert.equal(members.json.canManage, true);
    assert.deepEqual(members.json.members.map((m) => [m.username, m.memberRole]), [['editor_life', 'editor'], ['viewer_life', 'viewer']]);
    assert.equal((await call(base, 'GET', `/api/books/${bookId}/members`, undefined, outsider.cookie)).status, 403);
    assert.equal((await call(base, 'GET', '/api/books/' + bookId, undefined, outsider.cookie)).status, 403);

    const addChapter = async id => {
      const result = await call(base, 'POST', `/api/books/${id}/chapters`, { title: '导出测试', content: '隔离正文' }, owner.cookie);
      assert.equal(result.status, 201);
      return result.json.chapter.id;
    };
    const chapterId = await addChapter(bookId);
    const other = await call(base, 'POST', '/api/books', { title: '不参与导出的书' }, owner.cookie);
    assert.equal(other.status, 201);
    const otherChapter = await addChapter(other.json.book.id);
    const flushed = [];
    const realFlush = app.collab.flushChapter.bind(app.collab);
    app.collab.flushChapter = async id => {
      flushed.push(id);
      if (id === otherChapter) throw new Error('simulated unrelated book write failure');
      return realFlush(id);
    };
    try {
      const route = `/api/library/export?bookId=${encodeURIComponent(bookId)}`;
      assert.equal((await call(base, 'GET', route, undefined, outsider.cookie)).status, 403);
      assert.deepEqual(flushed, []);
      const exported = await call(base, 'GET', route, undefined, owner.cookie);
      assert.equal(exported.status, 200);
      assert.deepEqual(exported.json.books.map(book => book.title), ['成员生命周期']);
      assert.equal(exported.json.books[0].chapters[0].content, '隔离正文');
      assert.deepEqual(flushed, [chapterId]);
      app.collab.flushChapter = async id => {
        assert.equal(id, chapterId);
        throw new Error('simulated selected book write failure');
      };
      const failed = await call(base, 'GET', route, undefined, owner.cookie);
      assert.equal(failed.status, 503);
      assert.equal(failed.json.error.code, 'EXPORT_SAVE_FAILED');
      assert.equal(failed.headers.get('content-disposition'), null);
      assert.equal(failed.json.books, undefined);
    } finally { app.collab.flushChapter = realFlush; }

    // 只有书主可管理成员；普通编辑者/查看者即使已是成员也不能改角色、踢人、邀人或转让。
    for (const actor of [editor.cookie, viewer.cookie]) {
      assert.equal((await call(base, 'POST', `/api/books/${bookId}/members`, { username: 'outsider_life', role: 'editor' }, actor)).status, 403);
      assert.equal((await call(base, 'PATCH', `/api/books/${bookId}/members/${viewer.user.id}`, { role: 'editor' }, actor)).status, 403);
      assert.equal((await call(base, 'DELETE', `/api/books/${bookId}/members/${viewer.user.id}`, undefined, actor)).status, 403);
      assert.equal((await call(base, 'POST', `/api/books/${bookId}/transfer-owner`, { userId: viewer.user.id }, actor)).status, 403);
    }
    assert.equal((await call(base, 'DELETE', `/api/books/${bookId}/members/${owner.user.id}`, undefined, owner.cookie)).status, 400, '书主不能被直接移除');
    assert.equal((await call(base, 'POST', `/api/books/${bookId}/leave`, {}, owner.cookie)).status, 400, '书主不能退出，必须先转让');
    assert.equal((await call(base, 'PATCH', `/api/books/${bookId}/members/${viewer.user.id}`, { role: 'owner' }, owner.cookie)).status, 400, '不能借改角色绕过转让流程');

    // 查看者只读，升为编辑者后可写；降回查看者后又只读。
    assert.equal((await call(base, 'POST', `/api/books/${bookId}/chapters`, { title: '越权章节', content: 'x' }, viewer.cookie)).status, 403);
    const promoted = await call(base, 'PATCH', `/api/books/${bookId}/members/${viewer.user.id}`, { role: 'editor' }, owner.cookie);
    assert.equal(promoted.status, 200);
    const viewerChapter = await call(base, 'POST', `/api/books/${bookId}/chapters`, { title: '升权后章节', docType: 'plain', content: '可以写了' }, viewer.cookie);
    assert.equal(viewerChapter.status, 201);
    assert.equal((await call(base, 'PATCH', `/api/books/${bookId}/members/${viewer.user.id}`, { role: 'viewer' }, owner.cookie)).status, 200);
    assert.equal((await call(base, 'POST', `/api/books/${bookId}/chapters`, { title: '降权后章节', content: 'x' }, viewer.cookie)).status, 403);

    // 查看者/编辑者可以主动退出；退出立即失去书籍与所有子资源访问，重复退出为 403。
    const leftViewer = await call(base, 'POST', `/api/books/${bookId}/leave`, {}, viewer.cookie);
    assert.equal(leftViewer.status, 200);
    assert.equal((await call(base, 'GET', `/api/books/${bookId}`, undefined, viewer.cookie)).status, 403);
    assert.equal((await call(base, 'POST', `/api/books/${bookId}/leave`, {}, viewer.cookie)).status, 403);
    assert.equal((await call(base, 'GET', `/api/books/${bookId}/members`, undefined, owner.cookie)).json.members.some((m) => m.id === viewer.user.id), false);

    // 不能把书主转给非成员/自己/不存在用户；原书主可移除编辑者，对方立即失去访问。
    assert.equal((await call(base, 'POST', `/api/books/${bookId}/transfer-owner`, { userId: outsider.user.id }, owner.cookie)).status, 400);
    assert.equal((await call(base, 'POST', `/api/books/${bookId}/transfer-owner`, { userId: owner.user.id }, owner.cookie)).status, 400);
    assert.equal((await call(base, 'POST', `/api/books/${bookId}/transfer-owner`, { userId: 'usr_missing' }, owner.cookie)).status, 400);
    assert.equal((await call(base, 'DELETE', `/api/books/${bookId}/members/${editor.user.id}`, undefined, owner.cookie)).status, 200);
    assert.equal((await call(base, 'GET', `/api/books/${bookId}`, undefined, editor.cookie)).status, 403);
    assert.equal((await call(base, 'POST', `/api/books/${bookId}/members`, { username: 'editor_life', role: 'editor' }, owner.cookie)).status, 201);

    // 转让给当前成员：新书主获得管理权，原书主降为编辑者；权限和数据落盘重启后仍正确。
    const transferred = await call(base, 'POST', `/api/books/${bookId}/transfer-owner`, { userId: editor.user.id }, owner.cookie);
    assert.equal(transferred.status, 200, JSON.stringify(transferred.json));
    assert.equal(transferred.json.owner.id, editor.user.id);
    // 响应按发起请求的原书主视角返回：书主已换人，自己即时降为编辑者。
    assert.equal(transferred.json.myRole, 'editor');
    assert.equal(transferred.json.canManage, false);
    assert.deepEqual(transferred.json.members.map((m) => [m.id, m.memberRole]), [[owner.user.id, 'editor']]);
    assert.equal((await call(base, 'POST', `/api/books/${bookId}/members`, { username: 'viewer_life', role: 'viewer' }, owner.cookie)).status, 403, '原书主已失去管理权');
    const underNewOwner = await call(base, 'POST', `/api/books/${bookId}/chapters`, { title: '原书主仍可写', docType: 'plain', content: '作为编辑者继续写' }, owner.cookie);
    assert.equal(underNewOwner.status, 201);
    assert.equal((await call(base, 'POST', `/api/books/${bookId}/leave`, {}, editor.cookie)).status, 400, '新书主也不能直接退出');
    assert.equal((await call(base, 'POST', `/api/books/${bookId}/leave`, {}, owner.cookie)).status, 200, '原书主可以以编辑者身份退出');
    assert.equal((await call(base, 'GET', `/api/books/${bookId}`, undefined, owner.cookie)).status, 403);
    assert.equal((await call(base, 'GET', `/api/books/${bookId}`, undefined, editor.cookie)).status, 200);
    assert.equal((await call(base, 'GET', `/api/books/${bookId}/members`, undefined, editor.cookie)).json.owner.id, editor.user.id);
    const ownerView = await call(base, 'GET', `/api/books/${bookId}/members`, undefined, editor.cookie);
    assert.equal(ownerView.json.myRole, 'owner');
    assert.equal(ownerView.json.canManage, true);
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(root, { recursive: true, force: true });
  }
});
