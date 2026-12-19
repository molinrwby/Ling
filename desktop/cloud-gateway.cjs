'use strict';
const http = require('node:http');
const { randomBytes, randomInt } = require('node:crypto');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { WebSocketServer } = require('ws');
const canRelayClose = code => (code >= 1000 && code <= 1014 && ![1004, 1005, 1006].includes(code)) ||
  (code >= 3000 && code <= 4999);

// A private loopback origin serves the installed UI and proxies data, never remote HTML.
async function startCloudGateway(api, localUrl, fetchLocal = fetch, port = 0, pluginAssets = null) {
  const key = randomBytes(32).toString('hex');
  const lifetime = new AbortController();
  const peers = new Set();
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 * 1024 });
  let origin;
  const allowed = req => req.headers.host === new URL(origin).host && req.headers['x-ling-cloud-key'] === key &&
    (!req.headers.origin || req.headers.origin === origin) &&
    !['same-site', 'cross-site'].includes(req.headers['sec-fetch-site']);
  const server = http.createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "script-src 'self'; connect-src 'self' " + origin.replace('http:', 'ws:') + "; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    try {
      if (!allowed(req)) { res.writeHead(403).end(); return; }
      const route = req.url;
      if (route === '/api/events' && req.method === 'GET') {
        const abort = new AbortController();
        const signal = AbortSignal.any([abort.signal, lifetime.signal]);
        res.once('close', () => abort.abort());
        const stream = await api.openEvents({ signal });
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        await pipeline(Readable.fromWeb(stream), res);
      } else if (route.startsWith('/api/')) {
        // This route is private to the gateway and independent of local activation.
        if (route.split('?')[0] === '/api/desktop/local-plugins') {
          if (req.method !== 'GET') { res.writeHead(405).end(); return; }
          const plugins = pluginAssets ? await pluginAssets.list() : [];
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ plugins }));
          return;
        }
        let body;
        if (req.method !== 'GET') {
          const chunks = []; let size = 0;
          for await (const chunk of req) {
            size += chunk.length;
            if (size > 12 * 1024 * 1024) throw Error('Request too large');
            chunks.push(chunk);
          }
          if (size) body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        }
        const requestAbort = new AbortController();
        res.once('close', () => requestAbort.abort());
        const result = await api.request(route, { method: req.method, body, signal: AbortSignal.any([requestAbort.signal, lifetime.signal]) });
        // The remote Electron cookie jars (including remembered profiles) are
        // main-process only. Never proxy Set-Cookie or renderer-supplied Cookie.
        res.writeHead(result.status, { 'Content-Type': 'application/json' }).end(result.status === 204 ? undefined : JSON.stringify(result.data));
      } else {
        if (!['GET', 'HEAD'].includes(req.method) || !/^\/(?!\/)[^\\]*$/.test(route)) { res.writeHead(404).end(); return; }
        if (route.startsWith('/plugin-assets/')) {
          const asset = await pluginAssets?.read(route, req.method);
          if (!asset) { res.writeHead(404).end(); return; }
          res.writeHead(200, { 'Content-Type': asset.contentType }).end(asset.body);
          return;
        }
        const target = new URL(route, localUrl);
        const pathname = decodeURIComponent(target.pathname);
        if (target.origin !== new URL(localUrl).origin || !/^\/(?:$|index\.html$|favicon\.svg$|(?:dist|js|styles)\/)/.test(pathname) ||
            /[\\%\x00-\x1f]/.test(pathname) || pathname.split('/').some(part => part === '..' || part === '.')) { res.writeHead(404).end(); return; }
        const reply = await fetchLocal(target, { method: req.method, redirect: 'error', signal: lifetime.signal });
        res.writeHead(reply.status, { 'Content-Type': reply.headers.get('content-type') || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff' });
        if (reply.body) await pipeline(Readable.fromWeb(reply.body), res); else res.end();
      }
    } catch {
      if (res.headersSent) res.destroy();
      else res.writeHead(502, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: { message: '云端书房暂不可用或不支持此请求' } }));
    }
  });
  server.on('upgrade', async (req, socket, head) => {
    if (!allowed(req)) { socket.destroy(); return; }
    socket.on('error', () => socket.destroy());
    try {
      const route = new URL(req.url, origin);
      if (route.origin !== origin || route.pathname !== '/collab') { socket.destroy(); return; }
      const peer = await api.openCollaboration(route.searchParams.get('chapter'));
      peers.add(peer);
      socket.once('close', () => peer.terminate());
      let clientSocket;
      peer.once('close', (code, reason) => {
        peers.delete(peer);
        if (clientSocket?.readyState === 1 && canRelayClose(code)) clientSocket.close(code, reason);
        else socket.destroy();
      });
      peer.on('error', () => socket.destroy());
      if (socket.destroyed || lifetime.signal.aborted) { peer.terminate(); return; }
      peer.once('open', () => {
        if (socket.destroyed) { peer.terminate(); return; }
        wss.handleUpgrade(req, socket, head, client => {
          clientSocket = client;
          const relay = (target, data, binary) => {
            if (target.readyState !== 1 || target.bufferedAmount > 8 * 1024 * 1024) { socket.destroy(); return; }
            target.send(data, { binary }, error => { if (error) socket.destroy(); });
          };
          client.on('error', () => socket.destroy());
          client.on('message', (data, binary) => relay(peer, data, binary));
          peer.on('message', (data, binary) => relay(client, data, binary));
        });
      });
    } catch { socket.destroy(); }
  });
  // Keep a persisted origin when reopening; select only browser-safe ports on first use.
  function listen(candidate) {
    return new Promise((resolve, reject) => {
      const onError = error => { server.off('listening', onListening); reject(error); };
      const onListening = () => { server.off('error', onError); resolve(); };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(candidate, '127.0.0.1');
    });
  }
  for (let attempt = 0; ; attempt++) {
    try { await listen(port || randomInt(49152, 65536)); break; }
    catch (error) {
      if (port || error.code !== 'EADDRINUSE' || attempt >= 19) { wss.close(); throw error; }
    }
  }
  origin = `http://127.0.0.1:${server.address().port}`;
  return { origin, key, close() { if (lifetime.signal.aborted) return; lifetime.abort(); for (const peer of peers) peer.terminate(); wss.close(); server.close(); server.closeAllConnections(); } };
}
module.exports = { startCloudGateway };
