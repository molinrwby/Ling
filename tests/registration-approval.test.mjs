import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createApplication } from '../src/application.mjs';
import { AuthService } from '../src/auth.mjs';

test('registration approval API and steward protection', async (t) => {
  fs.mkdirSync('_tmp', { recursive: true });
  const dataDir = fs.mkdtempSync(path.resolve('_tmp', 'registration-'));
  const app = await createApplication({ dataDir, pluginsDir: path.join(dataDir, 'plugins'), backupIntervalMs: 0 });
  t.after(async () => { await app.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const { url } = await app.listen();
  let cookie = '';
  const request = async (route, options = {}) => {
    const response = await fetch(url + route, { ...options, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...(options.headers || {}) } });
    const next = response.headers.get('set-cookie'); if (next) cookie = next.split(';')[0];
    const body = await response.json().catch(() => ({})); return { response, body };
  };
  const owner = { username: 'approval_owner', displayName: 'Owner', password: 'Owner-pass-2026!' };
  assert.equal((await request('/api/auth/register', { method: 'POST', body: JSON.stringify(owner) })).response.status, 201);
  const applicant = { username: 'approval_member', displayName: 'Member', password: 'Member-pass-2026!' };
  const register = (body) => request('/api/auth/register', { method: 'POST', body: JSON.stringify(body) });
  const login = (body) => request('/api/auth/login', { method: 'POST', body: JSON.stringify(body) });
  assert.equal((await register({ ...applicant, inviteCode: ' \t ' })).response.status, 403);
  assert.equal((await request('/api/auth/registration', { method: 'PUT', body: JSON.stringify({ open: true }) })).response.status, 200);
  assert.equal((await request('/api/auth/registration-requests/settings', { method: 'PUT', body: JSON.stringify({ open: true }) })).response.status, 200);
  const { body: bootstrap } = await request('/api/auth/bootstrap');
  assert.equal(bootstrap.registrationApplicationsOpen, true);
  assert.equal(bootstrap.registrationOpen, true);
  const { body: { invite } } = await request('/api/auth/invites', { method: 'POST', body: '{}' });
  await request('/api/auth/logout', { method: 'POST', body: '{}' });
  assert.equal((await register({ ...applicant, inviteCode: 42 })).response.status, 400);
  const invalidInvite = await register({ ...applicant, inviteCode: 'invalid-invite' });
  assert.equal(invalidInvite.response.status, 400);
  const pending = await register({ ...applicant, inviteCode: ' \t\u3000 ' });
  assert.equal(pending.response.status, 202); assert.equal(pending.body.pending, true);
  assert.equal(pending.response.headers.get('set-cookie'), null);
  assert.equal((await login(applicant)).response.status, 401);
  for (const [index, inviteField] of [{}, { inviteCode: '' }, { inviteCode: null }].entries()) {
    assert.equal((await register({ ...applicant, username: `approval_extra_${index}`, ...inviteField })).response.status, 202);
  }
  const invited = await register({ ...applicant, username: 'invited_member', inviteCode: ` ${invite.code} ` });
  assert.equal(invited.response.status, 201);
  assert.equal(invited.body.user.role, 'member');
  assert.equal((await login(owner)).response.status, 200);
  const listed = await request('/api/auth/registration-requests');
  assert.equal(listed.response.status, 200); assert.equal(listed.body.requests.length, 4);
  const application = listed.body.requests.find((item) => item.username === applicant.username);
  assert.equal('passwordHash' in application, false);
  assert.equal('ip' in application, false);
  const approved = await request(`/api/auth/registration-requests/${application.id}`, { method: 'PATCH', body: JSON.stringify({ decision: 'approve' }) });
  assert.equal(approved.response.status, 200); assert.equal(approved.body.request.status, 'approved');
  assert.equal('passwordHash' in approved.body.request, false);
  assert.equal((await request('/api/auth/registration-requests')).body.requests.length, 3);
  assert.equal((await request('/api/auth/registration-requests/settings', { method: 'PUT', body: JSON.stringify({ open: false }) })).response.status, 200);
  assert.equal((await login(applicant)).body.user.role, 'member');
  assert.equal((await register({ ...applicant, username: 'direct_member' })).response.status, 201);
});

test('only owner can appoint or remove steward', async (t) => {
  const dataDir = fs.mkdtempSync(path.resolve('_tmp', 'roles-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const auth = new AuthService({ dataDir }).init();
  const owner = await auth.register({ username: 'role_owner', password: 'Owner-pass-2026!' });
  const invite = auth.createInvite(owner, { maxUses: 2 });
  const member = await auth.register({ username: 'role_member', password: 'Member-pass-2026!', inviteCode: invite.code });
  const other = await auth.register({ username: 'role_other', password: 'Other-pass-2026!', inviteCode: invite.code });
  const steward = auth.updateUser(owner, member.id, { role: 'steward' });
  assert.throws(() => auth.updateUser(steward, owner.id, { role: 'steward' }), { status: 403 });
  assert.throws(() => auth.updateUser(steward, owner.id, { disabled: true }), { status: 403 });
  assert.throws(() => auth.updateUser(steward, other.id, { role: 'steward' }), { status: 403 });
  assert.equal(auth.updateUser(steward, other.id, { role: 'admin' }).role, 'admin');
  assert.equal(auth.updateUser(owner, steward.id, { role: 'member' }).role, 'member');
});
