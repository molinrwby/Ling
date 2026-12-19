import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createApplication } from '../src/application.mjs';

async function boot() {
  const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ling-security-'));
  const quietLogger = { error() {}, warn() {}, log() {}, info() {} };
  const app = await createApplication({
    dataDir: path.join(rootDir, 'data'), pluginsDir: path.join(rootDir, 'plugins'),
    logger: quietLogger, authMode: 'multi', backupIntervalMs: 0
  });
  const address = await app.listen(0, '127.0.0.1');
  return {
    app, base: address.url,
    async close() { await app.close(); fs.rmSync(rootDir, { recursive: true, force: true }); }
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
  return { response, ...(response.status === 200 ? sessionCookie(response) : { raw: '', cookie: '' }) };
}

test('安全：会话设备管理、跨账号隔离、过期会话、限流与敏感字段不泄露', async () => {
  const { app, base, close } = await boot();
  try {
    const ownerPassword = 'Owner-secret-2026!';
    const registration = await call(base, 'POST', '/api/auth/register', { username: 'owner_sec', password: ownerPassword, displayName: '主理人' });
    assert.equal(registration.status, 201);
    sessionCookie(registration); // 注册会同时建立第一个会话；以下用两次独立登录验证多设备管理。
    const first = await login(base, 'owner_sec', ownerPassword);
    assert.equal(first.response.status, 200);
    assert.match(first.raw, /HttpOnly/); assert.match(first.raw, /SameSite=Strict/); assert.doesNotMatch(first.raw, /Max-Age=|Expires=/i);
    assert.equal(first.response.json.user.passwordHash, undefined);
    const second = await login(base, 'owner_sec', ownerPassword);
    assert.equal(second.response.status, 200);
    const cookieA = first.cookie; const cookieB = second.cookie;
    assert.notEqual(cookieA, cookieB);

    const initial = await call(base, 'GET', '/api/auth/sessions', undefined, cookieA);
    assert.equal(initial.status, 200);
    assert.equal(initial.json.sessions.length, 3);
    assert.equal(initial.json.sessions.filter((item) => item.current).length, 1);
    assert.equal(initial.json.sessions.find((item) => item.current).id, authSessionId(app, cookieA));
    assert.ok(initial.json.sessions.every((item) => item.tokenHash === undefined && item.token === undefined));
    assert.match(initial.headers.get('cache-control') || '', /no-store/);
    const me = await call(base, 'GET', '/api/auth/me', undefined, cookieA);
    assert.equal(me.status, 200);
    assert.equal(me.json.user.passwordHash, undefined);

    const invitation = await call(base, 'POST', '/api/auth/invites', { role: 'member', maxUses: 1, expiresInHours: 1 }, cookieA);
    assert.equal(invitation.status, 201);
    const writerPassword = 'Writer-secret-2026!';
    assert.equal((await call(base, 'POST', '/api/auth/register', { username: 'writer_sec', password: writerPassword, inviteCode: invitation.json.invite.code })).status, 201);
    const writerA = await login(base, 'writer_sec', writerPassword);
    const writerB = await login(base, 'writer_sec', writerPassword);
    assert.equal(writerA.response.status, 200); assert.equal(writerB.response.status, 200);

    const ownerSessionId = authSessionId(app, cookieA);
    assert.equal((await call(base, 'DELETE', `/api/auth/sessions/${ownerSessionId}`, undefined, writerA.cookie)).status, 404);
    assert.equal((await call(base, 'GET', '/api/auth/me', undefined, cookieA)).status, 200);
    assert.equal((await call(base, 'GET', '/api/auth/sessions', undefined, cookieA)).json.sessions.length, 3, '管理员也不能查看或操作其他账号的登录设备');
    const writerList = await call(base, 'GET', '/api/auth/sessions', undefined, writerA.cookie);
    assert.deepEqual(writerList.json.sessions.map((item) => item.current), [true, false, false]);
    const writerRevoked = await call(base, 'DELETE', '/api/auth/sessions', undefined, writerA.cookie);
    assert.equal(writerRevoked.status, 200); assert.equal(writerRevoked.json.revoked, 2);
    assert.equal((await call(base, 'GET', '/api/auth/me', undefined, writerA.cookie)).status, 200);
    assert.equal((await call(base, 'GET', '/api/auth/me', undefined, writerB.cookie)).status, 401);

    const sessionB = authSessionId(app, cookieB);
    const revoked = await call(base, 'DELETE', `/api/auth/sessions/${sessionB}`, undefined, cookieA);
    assert.equal(revoked.status, 200); assert.equal(revoked.json.current, false);
    assert.equal((await call(base, 'GET', '/api/auth/me', undefined, cookieB)).status, 401);
    assert.equal((await call(base, 'GET', '/api/auth/me', undefined, cookieA)).status, 200);
    const third = await login(base, 'owner_sec', ownerPassword);

    // 当前会话自行退出也合法，并立即失效（HTTP 层同时清 Cookie）。
    const currentRevoked = await call(base, 'DELETE', `/api/auth/sessions/${authSessionId(app, third.cookie)}`, undefined, third.cookie);
    assert.equal(currentRevoked.status, 200); assert.equal(currentRevoked.json.current, true);
    assert.match(currentRevoked.headers.get('set-cookie') || '', /Max-Age=0/);
    assert.equal((await call(base, 'GET', '/api/auth/me', undefined, third.cookie)).status, 401);
    assert.equal((await call(base, 'DELETE', '/api/auth/sessions', undefined, cookieA)).json.revoked, 1);
    assert.equal((await call(base, 'GET', '/api/auth/me', undefined, cookieA)).status, 200);

    const adminUsers = await call(base, 'GET', '/api/auth/users', undefined, cookieA);
    assert.equal(adminUsers.status, 200);
    assert.ok(adminUsers.json.users.length >= 2);
    assert.ok(adminUsers.json.users.every((user) => !JSON.stringify(user).includes('passwordHash') && !JSON.stringify(user).includes('scrypt$')));

    // 强制会话到期：下一次访问即拒绝，并在持久化之前从列表移除。
    const expiring = await login(base, 'writer_sec', writerPassword);
    assert.equal(expiring.response.status, 200);
    const expiringId = authSessionId(app, expiring.cookie);
    const stored = app.auth.auth.sessions.find((session) => session.id === expiringId);
    stored.expiresAt = new Date(Date.now() - 1000).toISOString();
    assert.equal((await call(base, 'GET', '/api/auth/me', undefined, expiring.cookie)).status, 401);
    assert.equal(app.auth.auth.sessions.some((session) => session.id === expiringId), false);
    assert.equal((await call(base, 'GET', '/api/auth/sessions', undefined, expiring.cookie)).status, 401);

    // 登录失败限流：相同 IP + 用户名连续失败后返回 429 和 Retry-After。
    for (let attempt = 1; attempt <= 10; attempt += 1) {
      const failed = await call(base, 'POST', '/api/auth/login', { username: 'no_such_user', password: 'wrong-password' });
      assert.equal(failed.status, 401);
      assert.equal(failed.json.error.code, 'INVALID_CREDENTIALS');
    }
    const limited = await call(base, 'POST', '/api/auth/login', { username: 'no_such_user', password: 'wrong-password' });
    assert.equal(limited.status, 429);
    assert.equal(limited.json.error.code, 'RATE_LIMITED');
    assert.ok(Number(limited.json.error.details.retryAfterSeconds) > 0);
    assert.ok(Number(limited.headers.get('retry-after')) > 0);

    const crossOrigin = await call(base, 'POST', '/api/auth/login', { username: 'owner_sec', password: ownerPassword });
    assert.equal(crossOrigin.status, 200, '正常同源登录在另一个账号的失败记录之后应不受影响');
    const evil = await fetch(base + '/api/auth/logout', { method: 'POST', headers: { Cookie: cookieA, Origin: 'https://evil.example', 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(evil.status, 403);
    const stillThere = await call(base, 'GET', '/api/auth/me', undefined, cookieA);
    assert.equal(stillThere.status, 200, '跨站写请求不能注销当前会话');
  } finally {
    await close();
  }
});

function authSessionId(app, cookie) {
  const token = decodeURIComponent(String(cookie || '').replace(/^ling_session=/, ''));
  const digest = createHash('sha256').update(token).digest('hex');
  const found = app.auth.auth.sessions.find((session) => session.tokenHash === digest);
  assert.ok(found, '测试会话应存在');
  return found.id;
}
