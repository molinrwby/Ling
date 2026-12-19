import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createApplication } from '../src/application.mjs';
import { DEVICE_COOKIE } from '../src/device-sessions.mjs';

test('HTTPS device API isolates accounts, rotates session cookies, and does not auto-login', async t => {
  const scratch = path.resolve('_tmp');
  fs.mkdirSync(scratch, { recursive: true });
  const dataDir = fs.mkdtempSync(path.join(scratch, 'device-http-'));
  const app = await createApplication({ dataDir, pluginsDir: path.join(dataDir, 'empty'), backupIntervalMs: 0, trustLoopbackProxy: true, logger: {} });
  t.after(async () => { await app.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const { url } = await app.listen();
  const jar = new Map();
  const accountPath = '/api/auth/device-accounts';
  const password = 'Fixture-only-account-password!';
  const call = async (route, { method = 'GET', body, secure = true, cookies = jar } = {}) => {
    const reply = await fetch(url + route, { method, headers: {
      ...(secure ? { 'X-Forwarded-Proto': 'https' } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      Cookie: [...cookies].map(([key, value]) => `${key}=${value}`).join('; ')
    }, body: body === undefined ? undefined : JSON.stringify(body) });
    const received = reply.headers.getSetCookie();
    for (const cookie of received) {
      const [key, value] = cookie.split(';')[0].split('=');
      if (value) cookies.set(key, value); else cookies.delete(key);
    }
    return { status: reply.status, json: await reply.json(), received };
  };
  const post = (route, body, options = {}) => call(route, { method: 'POST', body, ...options });
  assert.equal((await post('/api/auth/login', { username: 'alice', password, remember: true }, { secure: false })).status, 403);
  const reg = await post('/api/auth/register', { username: 'alice', password });
  const alice = reg.json.user.id;
  assert.equal(reg.status, 201);
  assert.equal(jar.has(DEVICE_COOKIE), false);
  assert.equal((await call('/api/auth/registration', { method: 'PUT', body: { allowRegistration: true } })).status, 200);
  const a = await post('/api/auth/login', { username: 'alice', password, remember: true });
  assert.equal(a.status, 200);
  assert.deepEqual(Object.keys(a.json).sort(), ['expiresAt', 'user']);
  const session = a.received.find(cookie => cookie.startsWith('ling_session='));
  const device = a.received.find(cookie => cookie.startsWith(DEVICE_COOKIE + '='));
  assert.match(session, /HttpOnly; SameSite=Strict; Secure/);
  assert.doesNotMatch(session, /Max-Age|Expires=/i);
  assert.match(device, /Path=\/; HttpOnly; SameSite=Strict; Secure; Max-Age=/);
  const saved = await post('/api/backups', {});
  assert.equal(saved.status, 201);
  const oldJar = new Map(jar);
  const secondJar = new Map();
  const bob = (await post('/api/auth/register', { username: 'bob', password }, { cookies: secondJar })).json.user.id;
  assert.deepEqual((await call(accountPath, { cookies: secondJar })).json.accounts, []);
  assert.equal((await post('/api/auth/login', { username: 'bob', password, remember: true })).status, 200);
  assert.deepEqual((await call(accountPath)).json.accounts.map(a => a.id), [bob, alice]);
  assert.equal((await call('/api/auth/me', { cookies: oldJar })).status, 401);
  assert.equal((await post(`${accountPath}/switch`, { accountId: alice }, { cookies: oldJar })).status, 401);
  const deviceOnly = new Map([[DEVICE_COOKIE, jar.get(DEVICE_COOKIE)]]);
  const bootstrap = await call('/api/auth/bootstrap', { cookies: deviceOnly });
  assert.equal(bootstrap.json.deviceAccountsAvailable, true);
  assert.equal(bootstrap.json.user, null);
  assert.equal((await call('/api/auth/me', { cookies: deviceOnly })).status, 401);
  const switchBack = await post(`${accountPath}/switch`, { accountId: alice }, { cookies: deviceOnly });
  assert.equal(switchBack.json.user.id, alice);
  assert.equal((await call(`${accountPath}/${bob}`, { method: 'DELETE', cookies: deviceOnly })).status, 200);
  assert.equal((await post(`${accountPath}/switch`, { accountId: bob }, { cookies: deviceOnly })).status, 404);
  assert.equal((await post('/api/auth/logout', {}, { cookies: deviceOnly })).status, 200);
  assert.deepEqual((await call(accountPath, { cookies: deviceOnly })).json.accounts, []);
  const adminJar = new Map();
  assert.equal((await post('/api/auth/login', { username: 'alice', password }, { cookies: adminJar })).status, 200);
  assert.equal((await post(`/api/backups/${saved.json.backup.id}/restore`, {}, { cookies: adminJar })).status, 200);
  const restoredDeviceOnly = new Map([[DEVICE_COOKIE, oldJar.get(DEVICE_COOKIE)]]);
  assert.deepEqual((await call(accountPath, { cookies: restoredDeviceOnly })).json.accounts, []);
  assert.equal((await post(`${accountPath}/switch`, { accountId: alice }, { cookies: restoredDeviceOnly })).status, 401);
});
