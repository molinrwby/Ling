import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApplication } from '../src/application.mjs';

const extension = '/api/ext/music-companion';
const password = 'Music-test-owner-2026!';
const playlist = id => `https://music.163.com/playlist?id=${id}`;
const project = fileURLToPath(new URL('../', import.meta.url));

async function serve(t, authMode) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ling-music-http-'));
  const pluginsDir = path.join(root, 'plugins');
  fs.mkdirSync(pluginsDir);
  fs.cpSync(path.join(project, 'plugins', 'music-companion'), path.join(pluginsDir, 'music-companion'), { recursive: true });
  const logger = { error() {}, warn() {}, log() {}, info() {} };
  const app = await createApplication({ dataDir: path.join(root, 'data'), pluginsDir, logger, authMode, backupIntervalMs: 0 });
  const { url } = await app.listen(0, '127.0.0.1');
  t.after(async () => {
    await app.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  return async (method, path, body, cookie) => {
    const headers = { Accept: 'application/json' };
    if (cookie) headers.Cookie = cookie;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(url + path, { method, headers, body: JSON.stringify(body) });
    const raw = await response.text();
    return {
      status: response.status, headers: response.headers, raw,
      json: response.headers.get('content-type')?.includes('application/json') ? JSON.parse(raw) : null,
      cookie: (response.headers.get('set-cookie') || '').split(';')[0]
    };
  };
}

test('音乐云接口：真实 HTTP 多人隔离、草稿/发布/撤下、跨设备已读和显式替换', async t => {
  const call = await serve(t, 'multi');
  const owner = await call('POST', '/api/auth/register', { username: 'music_owner', password });
  assert.equal(owner.status, 201);
  async function invite(username, role) {
    const invitation = await call('POST', '/api/auth/invites', { role, maxUses: 1, expiresInHours: 1 }, owner.cookie);
    assert.equal(invitation.status, 201, invitation.raw);
    const user = await call('POST', '/api/auth/register', { username, inviteCode: invitation.json.invite.code, password });
    assert.equal(user.status, 201, user.raw);
    return user;
  }
  const member = await invite('music_member', 'member');
  const outsider = await invite('music_other', 'member');
  const admin = await invite('music_admin', 'admin');
  const phone = await call('POST', '/api/auth/login', { username: 'music_member', password });
  assert.equal(phone.status, 200, phone.raw);
  assert.notEqual(phone.cookie, member.cookie);
  const as = account => (method, suffix, body) => call(method, extension + suffix, body, account.cookie);
  const own = as(owner), write = as(admin), read = as(member), mobile = as(phone), someone = as(outsider);
  const fresh = { recommendation: null, unread: false, favorites: [] };

  assert.equal((await call('GET', extension + '/state')).status, 401);
  const initial = await read('GET', '/state');
  assert.deepEqual(initial.json, fresh);
  assert.equal(initial.headers.get('cache-control'), 'no-store');
  for (const suffix of ['music-resources.mjs', 'cloud-client.mjs']) {
    const asset = await call('GET', '/plugin-assets/music-companion/' + suffix, undefined, member.cookie);
    assert.equal(asset.status, 200);
    assert.match(asset.headers.get('content-type'), /javascript/);
  }
  for (const [method, route] of [['PUT', '/draft'], ['POST', '/recommendation'], ['DELETE', '/recommendation/fake']]) {
    const forged = await read(method, route, method === 'DELETE' ? undefined : { role: 'admin', title: '越权', link: playlist(1) });
    assert.equal(forged.status, 403, forged.raw);
  }
  const draft = { title: '', link: '未写完的草稿', note: '只给管理员' };
  assert.equal((await write('PUT', '/draft', draft)).status, 200);
  assert.deepEqual((await own('GET', '/state')).json.management.draft, draft);
  assert.deepEqual((await read('GET', '/state')).json, fresh);
  for (const link of ['https://example.test/playlist/1', 'https://music.163.com/song?id=1']) {
    assert.equal((await write('POST', '/recommendation', { title: '错误资源', link })).status, 400);
  }
  const published = await write('POST', '/recommendation', {
    title: ' 初次推荐 ', link: 'https://y.music.163.com/#/playlist?id=321&userid=42', note: '写作时听'
  });
  assert.equal(published.status, 200);
  const rec = published.json.recommendation;
  assert.equal(rec.link, playlist(321));
  assert.deepEqual((await read('GET', '/recommendation-status')).json, { unread: true });
  assert.deepEqual((await mobile('GET', '/state')).json, { ...fresh, unread: true, recommendation: rec });
  assert.equal((await read('POST', '/recommendation/seen', { id: rec.id })).status, 200);
  assert.deepEqual((await mobile('GET', '/recommendation-status')).json, { unread: false });
  assert.deepEqual((await someone('GET', '/recommendation-status')).json, { unread: true });
  const newer = (await own('POST', '/recommendation', { title: '更新推荐', link: playlist(321) })).json.recommendation;
  assert.notEqual(newer.id, rec.id);
  assert.equal((await read('POST', '/recommendation/seen', { id: rec.id })).status, 409);
  assert.equal((await own('DELETE', `/recommendation/${rec.id}`)).status, 409);
  assert.deepEqual((await mobile('GET', '/recommendation-status')).json, { unread: true });

  for (let index = 321; index <= 324; index++) {
    assert.equal((await read('POST', '/favorites', { title: `歌单 ${index}`, link: playlist(index) })).status, 201);
  }
  const race = await Promise.all([325, 326].map(id => mobile('POST', '/favorites', { title: `歌单 ${id}`, link: playlist(id) })));
  assert.deepEqual(race.map(result => result.status).sort(), [201, 409]);
  const full = (await mobile('GET', '/favorites')).json.favorites;
  assert.equal(full.length, 5);
  const duplicate = await read('POST', '/favorites', { title: '去重', link: `${playlist(321)}&si=tracking` });
  assert.equal(duplicate.status, 200);
  assert.equal(duplicate.json.saved, false);
  assert.deepEqual(duplicate.json.favorites, full);
  const next = { title: '第六个', link: 'https://open.spotify.com/intl-zh/playlist/37i9dQZF1DWZeKCadgRdKQ?si=tracking' };
  const blocked = await read('POST', '/favorites', next);
  assert.equal(blocked.status, 409);
  assert.equal(blocked.json.error.code, 'FAVORITES_FULL');
  assert.deepEqual((await read('GET', '/favorites')).json.favorites, full);
  assert.deepEqual((await someone('GET', '/favorites?userId=' + member.json.user.id)).json.favorites, []);
  assert.deepEqual((await own('GET', '/favorites')).json.favorites, []);
  assert.equal((await someone('DELETE', `/favorites/${full[0].id}`)).status, 404);
  assert.equal((await someone('POST', '/favorites', { ...next, userId: member.json.user.id, replaceId: full[0].id })).status, 409);
  const replaced = await mobile('POST', '/favorites', { ...next, replaceId: full[1].id });
  assert.equal(replaced.status, 201, replaced.raw);
  const list = replaced.json.favorites;
  assert.equal(list[1].link, 'https://open.spotify.com/playlist/37i9dQZF1DWZeKCadgRdKQ');
  assert.equal(list[0].id, full[0].id);
  assert.deepEqual(list.slice(2), full.slice(2));
  assert.equal((await read('POST', '/favorites', { ...next, link: playlist(999), replaceId: full[1].id })).status, 409);
  assert.equal((await own('DELETE', `/recommendation/${newer.id}`)).status, 200);
  assert.equal((await call('POST', '/api/plugins/reload', undefined, owner.cookie)).status, 200);
  assert.deepEqual((await read('GET', '/state')).json, { ...fresh, favorites: list });
  assert.deepEqual((await mobile('DELETE', `/favorites/${list[0].id}`)).json.favorites, list.slice(1));
});

test('单机没有账号云功能，音乐插件及原有界面仍可用', async t => {
  const call = await serve(t, 'local');
  const plugins = await call('GET', '/api/plugins');
  assert.equal(plugins.status, 200);
  const plugin = plugins.json.plugins.find(item => item.id === 'music-companion');
  assert.equal(plugin.active, true);
  assert.equal((await call('GET', plugin.clientUrl)).status, 200);
  const cloud = await call('GET', extension + '/state');
  assert.equal(cloud.status, 403);
  assert.equal(cloud.json.error.code, 'ACCOUNT_REQUIRED');
});
