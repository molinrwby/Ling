import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createReleaseNotes, handleReleaseNotesApi } from '../src/release-notes.mjs';
import { createReleaseNotesController } from '../public/src/release-notes.js';

const now = () => Date.parse('2026-12-18T00:00:00.000Z');
const official = (version, extra = {}) => ({
  version, status: 'published', publishedAt: '2026-12-17T00:00:00.000Z',
  title: `版本 ${version}`, changes: [{ title: '更新示例', description: '测试条目' }], ...extra,
});
function setup(t, appVersion = '0.2.11') {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ling-release-notes-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const make = (version = appVersion) => createReleaseNotes({ dataDir, appVersion: version, now });
  const publish = (...releases) => fs.writeFileSync(path.join(dataDir, 'release-notes.json'), JSON.stringify({ schemaVersion: 1, releases }));
  return { dataDir, notes: make(), make, publish };
}
const versions = ({ releases }) => releases.map(({ version }) => version);
const ack = (notes, accountId, version) => notes.confirm(accountId, { accountId, version });

test('预览稿、候选版、尚未生效和高于运行版本的记录不计入公告或历史', (t) => {
  const { notes, publish, make } = setup(t);
  assert.deepEqual(versions(notes.unread('a')), []);
  publish(
    official('0.2.4'), official('0.2.10'), official('0.2.12'),
    official('0.2.5', { status: 'draft' }), official('0.2.9-rc.1', { status: 'candidate' }),
    official('0.2.11', { publishedAt: '2026-12-19T00:00:00.000Z' }),
  );
  assert.deepEqual(versions(notes.history('a')), ['0.2.10', '0.2.4']);
  assert.deepEqual(versions(notes.unread('a')), ['0.2.10']);
  assert.deepEqual(versions(make('0.2.5').unread('a')), ['0.2.4']);
  assert.deepEqual(versions(make('0.2.11-rc.1').unread('a')), []);
  assert.throws(() => ack(notes, 'a', '0.2.5'), { status: 400 });
  assert.throws(() => ack(notes, 'a', '0.2.11'), { status: 400 });
});

test('同一帐号的确认跨重启保留，只累计真实新版本；不同帐号和本地模式独立', (t) => {
  const { notes, make, publish } = setup(t);
  publish(official('0.2.4'));
  assert.deepEqual(versions(notes.unread('a')), ['0.2.4']);
  ack(notes, 'a', '0.2.4');
  publish(official('0.2.4'), official('0.2.5', { status: 'candidate' }), official('0.2.8'), official('0.2.10'));
  const restarted = make();
  assert.deepEqual(restarted.unread('a').lastConfirmedVersion, '0.2.4');
  assert.deepEqual(versions(restarted.unread('a')), ['0.2.10', '0.2.8']);
  assert.deepEqual(versions(restarted.unread('b')), ['0.2.10']);
  assert.deepEqual(versions(restarted.unread('local-author')), ['0.2.10']);
  assert.throws(() => restarted.confirm('b', { accountId: 'a', version: '0.2.10' }), { status: 409 });
  ack(restarted, 'a', '0.2.10');
  assert.deepEqual(ack(restarted, 'a', '0.2.8'), { lastConfirmedVersion: '0.2.10' });
  assert.deepEqual(versions(restarted.unread('a')), []);
  assert.deepEqual(versions(restarted.history('a')), ['0.2.10', '0.2.8', '0.2.4']);
  assert.equal(make('0.2.8').unread('a').lastConfirmedVersion, '0.2.10');
  assert.deepEqual(versions(make('0.2.8').unread('a')), []);
});

test('坏数据不伪装成已确认，也不影响独立的历史查询', (t) => {
  const { notes, dataDir, publish } = setup(t);
  publish(official('0.2.4'));
  const file = path.join(dataDir, 'release-notes-confirmations.json');
  fs.writeFileSync(file, '{');
  assert.deepEqual(versions(notes.history('a')), ['0.2.4']);
  assert.throws(() => ack(notes, 'a', '0.2.4'), /无法解析/);
  assert.equal(fs.readFileSync(file, 'utf8'), '{');
  publish(official('0.2.4', { publishedAt: '2026-02-30T00:00:00.000Z' }));
  assert.throws(() => notes.history('a'), /发布时间无效/);
});

test('HTTP 接线仅处理指定路由，确认以已登录 actor 为准', async (t) => {
  const { notes, publish } = setup(t);
  publish(official('0.2.4'));
  let payload;
  const args = {
    actor: { id: 'alice' }, releaseNotes: notes, method: 'GET',
    readJsonBody: async () => ({ accountId: 'bob', version: '0.2.4' }),
    sendJson: (_res, status, data) => { payload = { status, data }; },
    methodNotAllowed: (allow) => Object.assign(new Error(allow), { status: 405 }),
  };
  const handle = (apiPath, extra) => handleReleaseNotesApi({ ...args, apiPath, ...extra });
  assert.equal(await handle('/api/health'), false);
  assert.equal(await handle('/api/release-notes/unread'), true);
  assert.equal(payload.status, 200);
  assert.equal(payload.data.accountId, 'alice');
  assert.deepEqual(versions(payload.data), ['0.2.4']);
  await assert.rejects(handle('/api/release-notes', { actor: null }), { status: 401 });
  await assert.rejects(handle('/api/release-notes/confirm'), { status: 405 });
  await assert.rejects(handle('/api/release-notes/confirm', { method: 'POST' }), { status: 409 });
  assert.deepEqual(versions(notes.unread('alice')), ['0.2.4']);
  assert.deepEqual(versions(notes.unread('bob')), ['0.2.4']);
});

test('客户端不自动确认、不串账号；关于回看独立于确认', async () => {
  let accountId = 'a';
  const shown = [], requests = [];
  const api = {
    get: async (url) => { requests.push(url); return { accountId, releases: [official('0.2.4')] }; },
    post: async (url, data) => { requests.push({ url, data }); },
  };
  const ui = createReleaseNotesController({ api, getAccountId: () => accountId, show: (opts) => { shown.push(opts); return opts.onClose; } });
  assert.equal(await ui.check(), true);
  shown[0].onClose(); // Escape only closes.
  assert.deepEqual(requests, ['/api/release-notes/unread']);
  assert.equal(await ui.openHistory(), true);
  assert.equal(shown[1].onConfirm, undefined);
  shown[1].onClose();
  assert.equal(await ui.check(), true);
  accountId = 'b';
  await shown[2].onConfirm();
  assert.ok(requests.every((entry) => typeof entry === 'string'));
  ui.reset();
  assert.equal(await ui.check(), true);
  await shown[3].onConfirm();
  assert.deepEqual(requests.at(-1), { url: '/api/release-notes/confirm', data: { accountId: 'b', version: '0.2.4' } });
});

test('客户端吞掉公告网络失败，历史提供错误空态，并忽略跨帐号的过期回包', async () => {
  let accountId = 'a', resolve;
  const shown = [];
  const api = { get: async () => { throw new Error('offline'); } };
  const ui = createReleaseNotesController({ api, getAccountId: () => accountId, show: (opts) => { shown.push(opts); return opts.onClose; } });
  assert.equal(await ui.check(), false);
  assert.equal(await ui.openHistory(), true);
  assert.equal(shown[0].unavailable, true);
  shown[0].onClose();
  api.get = () => new Promise((done) => { resolve = done; });
  const pending = ui.check();
  accountId = 'b';
  ui.reset();
  resolve({ accountId: 'a', releases: [official('0.2.4')] });
  assert.equal(await pending, false);
  assert.equal(shown.length, 1);
});
