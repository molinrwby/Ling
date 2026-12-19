import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { AuthService } from '../src/auth.mjs';
import { PasswordResetService } from '../src/password-reset.mjs';

const approve = (reset, actor, row, request) => reset.approve(actor, row.id, {
  verificationCode: request.verificationCode, identityVerified: true
});

function fixture(t, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ling-password-reset-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const auth = new AuthService({ dataDir: dir, logger: null }).init();
  const users = Object.fromEntries(['owner', 'steward', 'admin', 'member', 'other', 'disabled'].map((username) => [username, {
    id: `usr_${username}`, username, displayName: username, role: ['other', 'disabled'].includes(username) ? 'member' : username,
    disabled: username === 'disabled', passwordHash: `initial_${username}`
  }]));
  auth.auth.users.push(...Object.values(users));
  auth._persistAuth();
  let now = Date.now();
  const reset = new PasswordResetService({ auth, now: () => now, ...options });
  return { auth, reset, users, dir, advance: (ms) => { now += ms; } };
}

test('public issuance and pre-approval behavior do not disclose whether an eligible account exists', async (t) => {
  const { auth, reset, users } = fixture(t);
  const requests = ['member', 'owner', 'missing', 'disabled', 'bad username'].map((username) => reset.request({ username }));
  for (const request of requests) {
    assert.deepEqual(Object.keys(request), ['id', 'credential', 'verificationCode', 'status', 'expiresAt']);
    assert.match(request.id, /^rst_[0-9a-f-]{36}$/);
    assert.match(request.credential, /^[\w-]{43}$/);
    assert.match(request.verificationCode, /^[A-Z2-9]{8}$/);
    assert.equal(request.status, 'pending');
    assert.deepEqual(reset.status(request), { status: 'pending', expiresAt: request.expiresAt });
    await assert.rejects(reset.complete({ ...request, newPassword: 'unchanged123' }), { code: 'PASSWORD_RESET_UNAVAILABLE' });
  }
  assert.deepEqual(reset.status({ credential: 'incorrect' }), { status: 'unavailable', expiresAt: null });
  assert.equal(reset.list(users.owner).length, 1);
  const row = reset.list(users.owner)[0];
  assert.equal(row.id, requests[0].id);
  assert.deepEqual(Object.keys(row), ['id', 'userId', 'username', 'displayName', 'role', 'status', 'createdAt', 'expiresAt', 'approvedAt']);
  assert.equal(row.username, 'member');
  reset.reject(users.owner, row.id);
  assert.deepEqual(reset.status(requests[0]), { status: 'pending', expiresAt: requests[0].expiresAt });
  const stored = fs.readFileSync(auth.authPath, 'utf8');
  for (const request of requests) {
    assert.ok(!stored.includes(request.credential));
    assert.ok(!stored.includes(request.verificationCode));
  }
});

test('a known attacker-first request cannot be approved with the independently verified member’s code', (t) => {
  const { reset, users } = fixture(t);
  const attacker = reset.request({ username: 'MEMBER' }, { ip: '192.0.2.1' });
  const legitimate = reset.request({ username: 'member' }, { ip: '192.0.2.2' });
  const rows = reset.list(users.admin);
  const attackerRow = rows.find((row) => row.id === attacker.id);
  const legitimateRow = rows.find((row) => row.id === legitimate.id);
  assert.notEqual(attacker.verificationCode, legitimate.verificationCode);
  assert.throws(() => reset.approve(users.admin, legitimateRow.id, legitimate), { code: 'VALIDATION_ERROR' });
  assert.throws(() => approve(reset, users.admin, attackerRow, legitimate), { code: 'PASSWORD_RESET_CODE_MISMATCH' });
  approve(reset, users.admin, legitimateRow, legitimate);
  assert.equal(reset.status(attacker).status, 'pending');
  assert.equal(reset.status(legitimate).status, 'approved');
});

test('live role boundaries apply to queue, approval and consumption', async (t) => {
  const { reset, users } = fixture(t);
  const [member, admin, steward, owner] = ['member', 'admin', 'steward', 'owner'].map((username) => reset.request({ username }));
  assert.deepEqual(reset.list(users.owner).map((row) => row.role).sort(), ['admin', 'member', 'steward']);
  assert.deepEqual(reset.list(users.steward).map((row) => row.role).sort(), ['admin', 'member']);
  assert.deepEqual(reset.list(users.admin).map((row) => row.role), ['member']);
  assert.throws(() => reset.list({ ...users.member, role: 'owner' }), { code: 'FORBIDDEN' });
  const rows = Object.fromEntries(reset.list(users.owner).map((row) => [row.role, row]));
  assert.throws(() => approve(reset, users.admin, rows.admin, admin), { code: 'NOT_FOUND' });
  assert.throws(() => approve(reset, users.steward, rows.steward, steward), { code: 'NOT_FOUND' });
  approve(reset, users.admin, rows.member, member);
  users.admin.passwordResetVersion = 2;
  assert.equal(reset.status(member).status, 'unavailable');
  await assert.rejects(reset.complete({ ...member, newPassword: 'unchanged123' }), { code: 'PASSWORD_RESET_UNAVAILABLE' });
  const renewed = reset.request({ username: 'admin' });
  approve(reset, users.steward, reset.list(users.steward).find((row) => row.role === 'admin'), renewed);
  users.admin.role = 'owner';
  assert.equal(reset.status(renewed).status, 'unavailable');
  assert.equal(reset.status(admin).status, 'pending');
  assert.equal(reset.status(owner).status, 'pending');
});

test('approval completes once, uses normal hashing, persists revocation of only target sessions and does not log in', async (t) => {
  const { auth, reset, users, dir } = fixture(t);
  const existing = { id: 'existing', userId: users.other.id, expiresAt: new Date(Date.now() + 60_000).toISOString() };
  auth.auth.sessions = [existing, { ...existing, id: 'to-revoke', userId: users.member.id }];
  const request = reset.request({ username: 'member' });
  const second = reset.request({ username: 'member' });
  const rejected = reset.request({ username: 'member' });
  const [first, sibling, last] = reset.list(users.admin);
  approve(reset, users.admin, first, request);
  approve(reset, users.admin, sibling, second);
  reset.reject(users.admin, last.id);
  assert.equal(reset.status(request).status, 'approved');
  await assert.rejects(reset.complete({ credential: request.verificationCode, newPassword: 'legitimatePass123' }), { code: 'PASSWORD_RESET_UNAVAILABLE' });
  assert.deepEqual(await reset.complete({ ...request, newPassword: 'legitimatePass123' }), { ok: true });
  assert.deepEqual(auth.auth.sessions, [existing]);
  assert.equal(reset.status(request).status, 'unavailable');
  assert.equal(reset.status(second).status, 'unavailable');
  assert.equal(reset.status(rejected).status, 'pending');
  await assert.rejects(reset.complete({ ...request, newPassword: 'replay123' }), { code: 'PASSWORD_RESET_UNAVAILABLE' });
  const stored = fs.readFileSync(auth.authPath, 'utf8');
  assert.ok(!stored.includes('legitimatePass123'));
  const reopenedAuth = new AuthService({ dataDir: dir, logger: null }).init();
  assert.deepEqual(reopenedAuth.auth.sessions, [existing]);
  const signIn = await reopenedAuth.login({ username: 'member', password: 'legitimatePass123' });
  assert.equal(signIn.user.id, users.member.id);
});

test('live restore invalidation and restart never resurrect approval or complete an in-flight request', async (t) => {
  let release;
  const blockedHash = new Promise((resolve) => { release = resolve; });
  const { auth, reset, users, dir } = fixture(t, { passwordHasher: () => blockedHash });
  const request = reset.request({ username: 'member' });
  approve(reset, users.admin, reset.list(users.admin)[0], request);
  assert.equal(reset.status(request).status, 'approved');
  assert.equal(JSON.parse(fs.readFileSync(auth.authPath, 'utf8')).passwordResets, undefined);
  const reopenedAuth = new AuthService({ dataDir: dir, logger: null }).init();
  const reopenedReset = new PasswordResetService({ auth: reopenedAuth });
  assert.equal(reopenedReset.status(request).status, 'unavailable');
  const inFlight = reset.complete({ ...request, newPassword: 'unchanged123' });
  reset.invalidateAll();
  release('new hash');
  await assert.rejects(inFlight, { code: 'PASSWORD_RESET_UNAVAILABLE' });
  assert.equal(users.member.passwordHash, 'initial_member');
  assert.deepEqual(reset.list(users.admin), []);
});

test('expiry and abuse limits apply without creating username-dependent public differences', async (t) => {
  const { reset, users, advance } = fixture(t);
  const pending = reset.request({ username: 'missing' });
  const request = reset.request({ username: 'member' });
  const [row] = reset.list(users.admin);
  for (let attempt = 0; attempt < 5; attempt++) {
    assert.throws(() => approve(reset, users.admin, row, { verificationCode: 'bad' }), { code: 'PASSWORD_RESET_CODE_MISMATCH' });
  }
  assert.throws(() => approve(reset, users.admin, row, request), { code: 'PASSWORD_RESET_UNAVAILABLE' });
  for (const name of ['member', 'missing']) {
    for (let n = 0; n < 7; n++) reset.request({ username: name }, { ip: `192.0.2.${n}` });
    assert.throws(() => reset.request({ username: name.toUpperCase() }, { ip: '192.0.2.100' }), { code: 'RATE_LIMITED' });
  }
  const other = reset.request({ username: 'other' });
  const next = reset.list(users.admin).find((item) => item.username === 'other');
  approve(reset, users.admin, next, other);
  advance(30 * 60 * 1000);
  assert.equal(reset.status(other).status, 'unavailable');
  await assert.rejects(reset.complete({ ...other, newPassword: 'unchanged123' }), { code: 'PASSWORD_RESET_UNAVAILABLE' });
  assert.equal(reset.status(pending).status, 'pending');
  advance(24 * 60 * 60 * 1000);
  assert.equal(reset.status(pending).status, 'unavailable');
  assert.deepEqual(reset.list(users.admin), []);
});

test('concurrent completions cannot race, and rejection while hashing prevents the password commit', async (t) => {
  let release;
  const blockedHash = new Promise((resolve) => { release = resolve; });
  const { reset, users } = fixture(t, { passwordHasher: () => blockedHash });
  const first = reset.request({ username: 'member' });
  const second = reset.request({ username: 'member' });
  const rows = reset.list(users.admin);
  approve(reset, users.admin, rows[0], first);
  approve(reset, users.admin, rows[1], second);
  const pending = reset.complete({ ...first, newPassword: 'unchanged123' });
  await assert.rejects(reset.complete({ ...first, newPassword: 'racing123' }), { code: 'PASSWORD_RESET_UNAVAILABLE' });
  await assert.rejects(reset.complete({ ...second, newPassword: 'racing123' }), { code: 'PASSWORD_RESET_UNAVAILABLE' });
  reset.reject(users.admin, rows[0].id);
  release('new hash');
  await assert.rejects(pending, { code: 'PASSWORD_RESET_UNAVAILABLE' });
  assert.equal(users.member.passwordHash, 'initial_member');
  assert.deepEqual(await reset.complete({ ...second, newPassword: 'winner123' }), { ok: true });
  assert.equal(users.member.passwordHash, 'new hash');
});

test('a failed durable write rolls back password, consumption and session revocation', async (t) => {
  const { auth, reset, users } = fixture(t, { passwordHasher: async () => 'new hash' });
  const request = reset.request({ username: 'member' });
  approve(reset, users.admin, reset.list(users.admin)[0], request);
  const sessions = [{ userId: users.member.id }];
  auth.auth.sessions = sessions;
  const persist = auth._persistAuth;
  auth._persistAuth = () => { throw new Error('test write failure'); };
  await assert.rejects(reset.complete({ ...request, newPassword: 'validPass123' }), /test write failure/);
  assert.equal(users.member.passwordHash, 'initial_member');
  assert.strictEqual(auth.auth.sessions, sessions);
  assert.equal(reset.status(request).status, 'approved');
  auth._persistAuth = persist;
  assert.deepEqual(await reset.complete({ ...request, newPassword: 'validPass123' }), { ok: true });
  assert.deepEqual(auth.auth.sessions, []);
});
