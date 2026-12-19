import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { AuthService } from '../src/auth.mjs';
import { DeviceSessions, DEVICE_TTL_MS } from '../src/device-sessions.mjs';

async function fixture(t) {
  const scratch = path.resolve('_tmp');
  fs.mkdirSync(scratch, { recursive: true });
  const dataDir = fs.mkdtempSync(path.join(scratch, 'device-sessions-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const open = () => new AuthService({ dataDir, logger: {} }).init();
  const auth = open();
  const password = 'Fixture-only-password-27!';
  const alice = (await auth.register({ username: 'alice', password })).id;
  auth.setRegistrationOpen(auth.findUserById(alice), true);
  const bob = (await auth.register({ username: 'bob', password })).id;
  const carol = (await auth.register({ username: 'carol', password })).id;
  let now = Date.now();
  const devices = new DeviceSessions(auth, { now: () => now });
  const login = username => auth.login({ username, password });
  const signIn = async (username, { deviceToken, token: currentToken } = {}, remember = true) =>
    devices.attach(await login(username), { deviceToken, currentToken, remember });
  return { auth, devices, open, login, signIn, alice, bob, carol, password, advance: ms => { now += ms; } };
}

test('remembered profiles are device-scoped; each switch rotates credentials and live authorization', async t => {
  const { auth, devices, signIn, alice, bob, carol, open } = await fixture(t);
  const first = await signIn('alice');
  const firstSession = auth.resolveSession(first.token).session.id;
  const foreign = await signIn('carol');
  assert.deepEqual(devices.list(first.deviceToken, foreign.token), []);
  assert.deepEqual(devices.list(foreign.deviceToken, first.token), []);
  assert.throws(() => devices.switch(first.deviceToken, foreign.token, alice), { status: 401 });
  assert.throws(() => devices.switch(first.deviceToken, first.token, carol), { status: 404 });
  assert.throws(() => devices.forget(first.deviceToken, first.token, carol), { status: 404 });
  assert.equal(auth.resolveSession(first.deviceToken), null);
  const second = await signIn('bob', first);
  assert.equal(auth.isSessionActive(alice, firstSession), false);
  assert.equal(auth.resolveSession(first.token), null);
  assert.equal(auth.resolveSession(foreign.token).user.id, carol);
  assert.deepEqual(devices.list(first.deviceToken, ''), []);
  assert.deepEqual(devices.list(second.deviceToken, second.token), [
    { id: bob, username: 'bob', displayName: 'bob', current: true },
    { id: alice, username: 'alice', displayName: 'alice', current: false }
  ]);
  const bobSession = auth.resolveSession(second.token).session.id;
  const resumed = new DeviceSessions(open());
  const switched = resumed.switch(second.deviceToken, second.token, alice);
  assert.equal(switched.user.id, alice);
  assert.deepEqual(resumed.list(second.deviceToken, ''), []);
  assert.equal(resumed.auth.isSessionActive(bob, bobSession), false);
  assert.equal(resumed.auth.resolveSession(second.token), null);
  assert.equal(resumed.auth.resolveSession(switched.token).user.id, alice);
  const stored = fs.readFileSync(auth.authPath, 'utf8');
  for (const secret of [first.token, first.deviceToken, second.token, second.deviceToken, foreign.token, switched.token, switched.deviceToken]) {
    assert.equal(stored.includes(secret), false);
  }
});

test('legacy and non-remembered accounts stay out of the list; forget and logout have separate scopes', async t => {
  const { auth, devices, login, signIn, alice, bob } = await fixture(t);
  const legacy = await login('alice');
  assert.equal(auth.resolveSession(legacy.token).user.id, alice);
  assert.deepEqual(devices.list(undefined, legacy.token), []);
  const first = await signIn('alice', legacy);
  assert.equal(auth.resolveSession(legacy.token), null);
  const transient = await signIn('bob', first, false);
  assert.deepEqual(devices.list(transient.deviceToken, transient.token).map(item => item.id), [alice]);
  assert.throws(() => devices.switch(transient.deviceToken, transient.token, bob), { status: 404 });
  const switched = devices.switch(transient.deviceToken, transient.token, alice);
  assert.equal(auth.resolveSession(transient.token), null);
  assert.equal(devices.forget(switched.deviceToken, switched.token, alice).current, true);
  assert.equal(auth.resolveSession(switched.token).user.id, alice);
  assert.deepEqual(devices.list(switched.deviceToken, switched.token), []);
  assert.throws(() => devices.switch(switched.deviceToken, '', alice), { status: 401 });

  const again = await signIn('alice', switched);
  const second = await signIn('bob', again);
  assert.equal(auth.logout(second.token).ok, true);
  assert.equal(auth.resolveSession(second.token), null);
  assert.deepEqual(devices.list(second.deviceToken, '').map(item => item.id), [alice]);
  assert.throws(() => devices.switch(second.deviceToken, '', bob), { status: 404 });
  const restored = devices.switch(second.deviceToken, '', alice);
  assert.equal(auth.resolveSession(restored.token).user.id, alice);
});

test('fixed device expiry does not slide; password change, logout-all and disable revoke grants', async t => {
  const { auth, devices, signIn, alice, bob, carol, password, advance } = await fixture(t);
  const a = await signIn('alice');
  const b = await signIn('bob', a);
  const c = await signIn('carol', b);
  auth.updateUser(auth.findUserById(alice), carol, { disabled: true });
  assert.equal(auth.resolveSession(c.token), null);
  auth.updateUser(auth.findUserById(alice), carol, { disabled: false });
  assert.throws(() => devices.switch(c.deviceToken, '', carol), { status: 404 });
  const current = devices.switch(c.deviceToken, '', bob);
  const dormantAlice = auth.listSessions(alice).find(row => !row.current);
  assert.ok(dormantAlice);
  auth.revokeSession(alice, dormantAlice.id);
  assert.deepEqual(devices.list(current.deviceToken, current.token).map(row => row.id), [bob]);
  await auth.changePassword(bob, { currentPassword: password, newPassword: `${password}new` }, current.token);
  assert.ok(auth.resolveSession(current.token));
  assert.deepEqual(devices.list(current.deviceToken, current.token), []);
  assert.throws(() => devices.switch(current.deviceToken, '', bob), { status: 401 });
  const again = await signIn('alice', current);
  auth.logoutAll(alice);
  assert.throws(() => devices.switch(again.deviceToken, '', alice), { status: 401 });
  const expiring = await signIn('alice');
  advance(DEVICE_TTL_MS - 60_000);
  const switched = devices.switch(expiring.deviceToken, expiring.token, alice);
  assert.equal(switched.deviceExpiresAt, expiring.deviceExpiresAt);
  advance(120_000);
  assert.deepEqual(devices.list(switched.deviceToken, switched.token), []);
  assert.throws(() => devices.switch(switched.deviceToken, '', alice), { status: 401 });
});
