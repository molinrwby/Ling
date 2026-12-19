import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import gatewayModule from '../desktop/cloud-gateway.cjs';
import transport from '../desktop/cloud-api.cjs';
import { createApplication } from '../src/application.mjs';
import { createDesktopPluginAssets } from '../src/desktop-plugin-assets.mjs';
import { projectCloudPlugins } from '../public/src/cloud-plugin-assets.mjs';

test('gateway serves local UI, confines credentials, and relays events and collaboration', async t => {
  const requests = [];
  const upstream = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await once(upstream, 'listening');
  upstream.on('connection', socket => socket.on('message', (data, binary) => socket.send(data, { binary })));
  const api = {
    async request(route, { method, body }) { requests.push({ route, method, body }); return { status: 200, data: { ok: true } }; },
    async openEvents() { return new Response('event: ready\ndata: {}\n\n').body; },
    async openCollaboration(id) {
      assert.equal(id, 'ch_fixture');
      return new WebSocket(`ws://127.0.0.1:${upstream.address().port}`);
    }
  };
  const gateway = await gatewayModule.startCloudGateway(api, 'http://127.0.0.1:4317', async url => {
    assert.equal(new URL(url).origin, 'http://127.0.0.1:4317');
    return new Response('Bundled UI', { headers: { 'Content-Type': 'text/html' } });
  });
  t.after(() => { gateway.close(); for (const socket of upstream.clients) socket.terminate(); upstream.close(); });
  assert.ok(Number(new URL(gateway.origin).port) >= 49152);
  const headers = { 'X-Ling-Cloud-Key': gateway.key };
  const call = (route, options = {}) => fetch(gateway.origin + route, { ...options, signal: AbortSignal.timeout(3000) });
  assert.equal((await call('/api/library')).status, 403);
  assert.equal((await call('/api/library', { headers: { ...headers, Origin: 'https://other.invalid' } })).status, 403);
  assert.equal((await call('/api/library', { headers: { ...headers, 'Sec-Fetch-Site': 'same-site' } })).status, 403);
  assert.equal((await call('/')).status, 403);
  assert.equal(await (await call('/', { headers })).text(), 'Bundled UI');
  const response = await call('/api/chapters/ch_fixture', { method: 'PATCH', headers, body: JSON.stringify({ content: '测试稿' }) });
  assert.deepEqual(await response.json(), { ok: true });
  assert.deepEqual(requests, [{ route: '/api/chapters/ch_fixture', method: 'PATCH', body: { content: '测试稿' } }]);
  assert.match(await (await call('/api/events', { headers })).text(), /event: ready/);
  const endpoint = gateway.origin.replace('http:', 'ws:') + '/collab?chapter=ch_fixture';
  const guest = new WebSocket(endpoint, { handshakeTimeout: 3000 });
  t.after(() => guest.terminate());
  await assert.rejects(once(guest, 'open', { signal: AbortSignal.timeout(3000) }), error => error.name !== 'AbortError');
  const client = new WebSocket(endpoint, { headers, handshakeTimeout: 3000 });
  t.after(() => client.terminate());
  await once(client, 'open', { signal: AbortSignal.timeout(3000) });
  const message = once(client, 'message', { signal: AbortSignal.timeout(3000) });
  client.send(Buffer.from([0, 1, 2]));
  const [data, binary] = await message;
  assert.equal(binary, true);
  assert.deepEqual(data, Buffer.from([0, 1, 2]));
  const closed = once(client, 'close', { signal: AbortSignal.timeout(3000) });
  for (const peer of upstream.clients) peer.close(1001, 'service stopping');
  const [code, reason] = await closed;
  assert.equal(code, 1001);
  assert.equal(reason.toString(), 'service stopping');
});

test('desktop stores only validated HTTPS device grants and never forwards cookie headers to the renderer', async t => {
  const name = '__Host-ling_device';
  const cookieJar = () => {
    const values = new Map();
    return { values,
      async get({ name }) { return values.has(name) ? [values.get(name)] : []; },
      async set(value) { assert.equal(value.domain, undefined); values.set(value.name, { ...value, hostOnly: true, session: false }); },
      async remove(_url, name) { values.delete(name); },
      async flushStore() {} };
  };
  const vault = cookieJar();
  const sessionOnly = cookieJar();
  const device = 'd'.repeat(43);
  const headers = new Headers({ 'Content-Type': 'application/json' });
  headers.append('Set-Cookie', `ling_session=private-api-key; Path=/; HttpOnly; Secure`);
  headers.append('Set-Cookie', `${name}=${device}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=3600`);
  const makeApi = (sessionCookies, fetch) => transport.createCloudApi('https://books.example/ling/', { sessionCookies, deviceCookies: vault, fetch });
  const api = makeApi(sessionOnly, async (target, options) => {
    assert.equal(target, 'https://books.example/ling/api/auth/login');
    assert.equal(options.headers.Cookie, undefined);
    assert.equal(options.credentials, 'include');
    sessionOnly.values.set('ling_session', { value: 'private-api-key' });
    await sessionOnly.set({ name, value: device, secure: true, httpOnly: true, path: '/', sameSite: 'strict', expirationDate: Date.now() / 1000 + 3600 });
    return new Response(JSON.stringify({ user: { username: 'fixture' } }), { headers });
  });
  const gateway = await gatewayModule.startCloudGateway(api, 'http://127.0.0.1:4317');
  t.after(() => gateway.close());
  const response = await fetch(`${gateway.origin}/api/auth/login`, {
    method: 'POST', headers: { 'X-Ling-Cloud-Key': gateway.key, Cookie: 'ling_session=renderer-supplied' },
    body: JSON.stringify({ remember: true })
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.has('set-cookie'), false);
  assert.deepEqual(await response.json(), { user: { username: 'fixture' } });
  assert.deepEqual([...vault.values.keys()], [name]);
  const reopened = cookieJar();
  const reopenedApi = makeApi(reopened, async () => {
    assert.equal(reopened.values.get(name).value, device);
    assert.equal(reopened.values.has('ling_session'), false);
    reopened.values.get(name).httpOnly = false;
    return Response.json({ ok: true });
  });
  assert.equal((await reopenedApi.request('/api/auth/device-accounts/switch', { method: 'POST', body: { accountId: 'fixture' } })).status, 200);
  assert.equal(vault.values.size, 0);
  let forwarded = 0;
  const httpApi = transport.createCloudApi('http://books.example/ling/', { allowHttp: true, fetch: async () => { forwarded++; return Response.json({}); } });
  assert.equal((await httpApi.request('/api/auth/login', { method: 'POST', body: { remember: true } })).status, 403);
  assert.equal((await httpApi.request('/api/auth/%64evice-accounts/switch', { method: 'POST' })).status, 403);
  assert.equal(forwarded, 0);
});

test('the installed writing-friends client follows cloud state regardless of the local toggle', async t => {
  const packaged = fileURLToPath(new URL('../plugins/', import.meta.url));
  const { version } = JSON.parse(await fs.readFile(path.join(packaged, 'writing-friends', 'plugin.json'), 'utf8'));
  const scratch = path.resolve('_tmp');
  await fs.mkdir(scratch, { recursive: true });
  const root = await fs.mkdtemp(path.join(scratch, 'friends-gateway-'));
  const disposers = [];
  t.after(async () => {
    try { for (const release of disposers.reverse()) await release(); }
    finally { await fs.rm(root, { recursive: true, force: true }); }
  });
  const pluginsDir = path.join(root, 'plugins');
  await fs.cp(path.join(packaged, 'writing-friends'), path.join(pluginsDir, 'writing-friends'), { recursive: true });
  const start = async (authMode, name) => {
    const app = await createApplication({ authMode, dataDir: path.join(root, name), pluginsDir, backupIntervalMs: 0 });
    disposers.push(() => app.close());
    return (await app.listen()).url;
  };
  const local = await start('local', 'local');
  const cloud = await start('multi', 'cloud');
  let cookie = '';
  const api = transport.createCloudApi(cloud, { allowHttp: true, fetch: async (url, options) => {
    const response = await fetch(url, { ...options, headers: { ...options.headers, ...(cookie ? { Cookie: cookie } : {}) } });
    const next = response.headers.get('set-cookie');
    if (next) cookie = next.split(';')[0];
    return response;
  } });
  const localPath = '/plugin-assets/writing-friends/client.js';
  const find = ({ plugins }) => plugins.find(plugin => plugin.id === 'writing-friends');
  const readLocal = async () => find(await (await fetch(local + '/api/plugins')).json());
  assert.equal((await readLocal()).enabled, false);
  assert.equal((await fetch(local + localPath)).status, 404);
  const setLocal = async enabled => (await fetch(local + '/api/plugins/writing-friends/enabled', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled })
  })).status;
  assert.equal(await setLocal(true), 200);

  const gateway = await gatewayModule.startCloudGateway(api, local, fetch, 0, createDesktopPluginAssets(packaged));
  disposers.push(() => gateway.close());
  const call = (route, options = {}, authorized = true) => fetch(gateway.origin + route, {
    ...options, headers: authorized ? { 'X-Ling-Cloud-Key': gateway.key } : {}, signal: AbortSignal.timeout(5000)
  });
  const json = async route => (await call(route)).json();
  const send = (method, route, body) => call(route, { method, body: JSON.stringify(body) });
  const localCatalog = '/api/desktop/local-plugins';
  assert.equal((await call(localCatalog, {}, false)).status, 403);
  assert.equal((await send('POST', localCatalog, {})).status, 405);
  const catalog = (await json(localCatalog)).plugins;
  assert.equal(find({ plugins: catalog }).version, version);
  assert.equal((await send('POST', '/api/auth/register', { username: 'gateway_fixture', password: 'Fixture-only-pass-2026!' })).status, 201);
  const eventReader = (await call('/api/events')).body.getReader();
  disposers.push(() => eventReader.cancel());
  const decoder = new TextDecoder();
  let pendingEvents = '';
  const nextEvent = async name => {
    for (;;) {
      const boundary = pendingEvents.indexOf('\n\n');
      if (boundary === -1) {
        const { done, value } = await eventReader.read();
        if (done) assert.fail(`SSE closed before receiving ${name}`);
        pendingEvents += decoder.decode(value, { stream: true });
        continue;
      }
      const frame = pendingEvents.slice(0, boundary);
      pendingEvents = pendingEvents.slice(boundary + 2);
      if (frame.startsWith(`event: ${name}\n`)) return frame;
    }
  };
  await nextEvent('ready');
  const project = async () => projectCloudPlugins([find(await json('/api/plugins'))], catalog)[0];
  assert.equal((await readLocal()).enabled, true);
  assert.equal((await project()).clientUrl, null);
  assert.equal(await setLocal(false), 200);
  assert.equal((await send('PUT', '/api/plugins/writing-friends/enabled', { enabled: true })).status, 200);
  assert.equal(await nextEvent('plugins.changed'), 'event: plugins.changed\ndata: {}');
  const projected = await project();
  assert.equal(projected.active, true);
  assert.equal(projected.clientUrl, `/plugin-assets/writing-friends/${version}/client.js`);
  assert.equal((await call(projected.clientUrl, {}, false)).status, 403);
  for (const asset of [projected.clientUrl, ...projected.styles]) {
    const response = await call(asset);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/(javascript|css)/);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), await fs.readFile(path.join(packaged, 'writing-friends', path.basename(asset))));
  }
  for (const asset of [localPath, projected.clientUrl.replace(`/${version}/`, '/not-installed/'),
    `/plugin-assets/writing-friends/${version}/server.mjs`, `/plugin-assets/writing-friends/${version}/plugin.json`]) {
    assert.equal((await call(asset)).status, 404);
  }
  assert.equal((await call('/api/ext/writing-friends/overview')).status, 200);
  assert.equal((await send('PUT', '/api/plugins/writing-friends/enabled', { enabled: false })).status, 200);
  assert.equal(await nextEvent('plugins.changed'), 'event: plugins.changed\ndata: {}');
  assert.equal((await project()).clientUrl, null);
  assert.equal((await call('/api/ext/writing-friends/overview')).status, 404);
  assert.equal((await readLocal()).enabled, false);
  assert.equal((await fetch(local + localPath)).status, 404);
});
