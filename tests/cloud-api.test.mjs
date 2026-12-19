import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { once } from 'node:events';
import * as Y from 'yjs';
import * as encoding from 'lib0/encoding';
import * as syncProtocol from 'y-protocols/sync';
import { createApplication } from '../src/application.mjs';
import transport from '../desktop/cloud-api.cjs';
import { chapterCacheName } from '../public/src/chapter-cache.mjs';
import { projectCloudPlugins } from '../public/src/cloud-plugin-assets.mjs';

test('cloud plugin projection never trusts remote script or stylesheet URLs', () => {
  const remote = { id: 'demo', version: '1.0.0', enabled: true, active: true,
    clientUrl: 'https://remote.invalid/client.js', styles: ['https://remote.invalid/style.css'] };
  const trusted = { id: 'demo', version: '1.0.0', clientUrl: '/plugin-assets/demo/client.js',
    styles: ['/plugin-assets/demo/style.css', '/plugin-assets/demo/%2e%2e/other.css'] };
  const [projected] = projectCloudPlugins([remote], [trusted]);
  assert.equal(projected.clientUrl, trusted.clientUrl);
  assert.deepEqual(projected.styles, ['/plugin-assets/demo/style.css']);
  assert.equal(projected.localClientUnavailable, false);
  for (const local of [[], [{ ...trusted, version: '2.0.0' }], [{ ...trusted, clientUrl: '/plugin-assets/demo/%2fclient.js' }]]) {
    const [unavailable] = projectCloudPlugins([remote], local);
    assert.equal(unavailable.clientUrl, null);
    assert.deepEqual(unavailable.styles, []);
    assert.equal(unavailable.localClientUnavailable, true);
  }
  for (const cloud of [{ ...remote, active: false, enabled: true }, { ...remote, active: 'true' },
    { ...remote, enabled: false, defaultEnabled: true }, { ...remote, enabled: undefined },
    { ...remote, compatibility: { ok: false } }]) {
    const [disabled] = projectCloudPlugins([cloud], [trusted]);
    assert.equal(disabled.active, false);
    assert.equal(disabled.clientUrl, null);
    assert.deepEqual(disabled.styles, []);
  }
  assert.deepEqual(projectCloudPlugins([], [trusted]), []);
  assert.deepEqual(projectCloudPlugins([remote, { ...remote, enabled: false }], [trusted]), []);
  assert.equal(projectCloudPlugins([{ ...remote, clientUrl: null }], [trusted])[0].clientUrl, null);
});

test('chapter cache keeps legacy names and separates cloud bookrooms and accounts', () => {
  const id = 'ch_fixture';
  const name = (bookroom, account) => chapterCacheName(id, { bookroom, account });
  assert.equal(chapterCacheName(id), 'ling-chapter-ch_fixture');
  assert.equal(new Set([chapterCacheName(id), name('a', 'alice'), name('a', 'bob'), name('b', 'alice')]).size, 4);
  assert.notEqual(name('a:b', 'c'), name('a', 'b:c'));
  assert.throws(() => name('a', ''), /区分书房及账号/);
});

test('cloud API signs in to an isolated Ling server, saves a chapter and signs out', async t => {
  const scratch = path.resolve('_tmp');
  fs.mkdirSync(scratch, { recursive: true });
  const dataDir = fs.mkdtempSync(path.join(scratch, 'cloud-api-'));
  const app = await createApplication({ dataDir, authMode: 'multi', pluginsDir: path.join(dataDir, 'empty'), backupIntervalMs: 0 });
  t.after(async () => { await app.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const { url } = await app.listen();
  // A test-only cookie jar verifies the server contract, not Electron persistence.
  let cookie = '';
  const api = transport.createCloudApi(url, { allowHttp: true,
    sessionCookies: { get: async () => /^ling_session=.+/.test(cookie) ? [{ value: cookie.slice('ling_session='.length) }] : [] },
    fetch: async (target, options) => {
    const response = await fetch(target, { ...options, headers: { ...options.headers, ...(cookie ? { Cookie: cookie } : {}) } });
    const next = response.headers.get('set-cookie');
    if (next) cookie = next.split(';')[0];
    return response;
  } });
  const credentials = { username: 'inline_fixture', password: 'Fixture-only-pass-2026!' };
  const post = (route, body) => api.request(route, { method: 'POST', body });
  assert.equal((await api.request('/api/library')).status, 401);
  assert.equal((await post('/api/auth/register', credentials)).status, 201);
  assert.equal((await post('/api/auth/logout', {})).status, 200);
  assert.equal((await post('/api/auth/login', credentials)).status, 200);
  const controller = new AbortController();
  try {
    const body = await api.openEvents({ signal: controller.signal });
    const reader = body.getReader();
    let events = '';
    try {
      while (!events.includes('event: ready\n')) {
        const { done, value } = await reader.read();
        assert.equal(done, false);
        events += Buffer.from(value).toString('utf8');
      }
    } finally { await reader.cancel(); }
  } finally { controller.abort(); }
  const book = await post('/api/books', { title: '直连测试书' });
  assert.equal(book.status, 201);
  const created = await post(`/api/books/${book.data.book.id}/chapters`, { title: '直连测试章', content: '初稿' });
  assert.equal(created.status, 201);
  const route = `/api/chapters/${created.data.chapter.id}`;
  await assert.rejects(api.openCollaboration('ch_fixture&chapter=ch_other'), /无效/);
  assert.equal((await api.request(route, { method: 'PATCH', body: { content: '服务器已保存的续稿' } })).status, 200);
  assert.equal((await api.request(route)).data.chapter.content, '服务器已保存的续稿');
  const socket = await api.openCollaboration(created.data.chapter.id);
  const doc = new Y.Doc();
  try {
    const [frame, binary] = await once(socket, 'message', { signal: AbortSignal.timeout(3000) });
    assert.equal(binary, true);
    assert.ok(frame.length > 0);
    let update;
    doc.once('update', value => { update = value; });
    doc.getText('content').insert(0, '协作写入');
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, 0);
    syncProtocol.writeUpdate(encoder, update);
    socket.send(encoding.toUint8Array(encoder));
    const saved = new Promise((resolve, reject) => {
      const signal = AbortSignal.timeout(3000);
      const finish = (error) => {
        socket.off('message', receive);
        signal.removeEventListener('abort', expired);
        if (error) reject(error); else resolve();
      };
      const expired = () => finish(signal.reason);
      const receive = (value, isBinary) => {
        if (!isBinary && value.toString() === 'flushed') finish();
        if (!isBinary && value.toString() === 'flush-error') finish(Error('Remote collaboration flush failed'));
      };
      socket.on('message', receive);
      signal.addEventListener('abort', expired, { once: true });
    });
    socket.send('flush');
    await saved;
    const persisted = (await api.request(route)).data.chapter.content;
    assert.match(persisted, /协作写入/);
    assert.match(persisted, /服务器已保存的续稿/);
  } finally {
    doc.destroy();
    const closed = once(socket, 'close', { signal: AbortSignal.timeout(3000) });
    socket.close();
    await closed;
  }
  assert.equal((await post('/api/auth/logout', {})).status, 200);
  assert.equal((await api.request(route)).status, 401);
  await assert.rejects(api.openEvents(), /401/);
  await assert.rejects(api.openCollaboration(created.data.chapter.id), /请先登录/);
});

test('cloud API is confined to the configured origin and API prefix', async () => {
  const requests = [];
  const api = transport.createCloudApi('https://books.example:8443/ling/', { fetch: async (target, options) => {
    requests.push([target, options]);
    return Response.json({ ok: true });
  } });
  assert.deepEqual(await api.request('/api/library?limit=4'), { status: 200, data: { ok: true } });
  assert.equal(requests[0][0], 'https://books.example:8443/ling/api/library?limit=4');
  assert.equal(requests[0][1].redirect, 'error');
  for (const route of ['https://other.invalid/api/library', '//other.invalid/api/library', '/api/../index.html', '/api/%2e%2e/index.html', '/api/%252e%252e/index.html', '/api/a%2fb', '/api/library#x']) {
    await assert.rejects(api.request(route));
  }
  assert.equal(requests.length, 1);
  assert.throws(() => transport.createCloudApi('http://books.example', { fetch }));
});

test('cloud API bounds streamed responses even without content-length', async () => {
  let cancelled = false;
  const api = transport.createCloudApi('https://books.example/', { fetch: async () => new Response(new ReadableStream({
    pull(controller) { controller.enqueue(new Uint8Array(1024 * 1024)); },
    cancel() { cancelled = true; }
  }), { headers: { 'Content-Type': 'application/json' } }) });
  await assert.rejects(api.request('/api/library'), /响应过大/);
  assert.equal(cancelled, true);
});

test('cloud API round trips JSON writes and refuses redirects and remote HTML', async t => {
  let redirected = 0;
  let received;
  const server = http.createServer(async (req, res) => {
    if (req.url === '/api/redirect') { res.writeHead(307, { Location: '/api/redirected' }).end(); return; }
    if (req.url === '/api/redirected') redirected++;
    if (req.url === '/api/html') { res.writeHead(200, { 'Content-Type': 'text/html' }).end('<script>sample</script>'); return; }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    received = JSON.parse(Buffer.concat(chunks).toString());
    res.writeHead(201, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(received));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); });
  const api = transport.createCloudApi(`http://127.0.0.1:${server.address().port}`, { fetch, allowHttp: true });
  const body = { content: '隔离测试稿' };
  assert.deepEqual(await api.request('/api/chapters/fixture', { method: 'PATCH', body }), { status: 201, data: body });
  assert.deepEqual(received, body);
  await assert.rejects(api.request('/api/redirect', { method: 'POST', body }));
  assert.equal(redirected, 0);
  await assert.rejects(api.request('/api/html'), /未返回翎书房接口数据/);
});
