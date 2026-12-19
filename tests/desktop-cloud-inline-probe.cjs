'use strict';
// Run only via the isolated native Electron probe runner.
const { app, BrowserWindow, dialog } = require('electron');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const { WebSocketServer } = require('ws');
const profile = process.env.LING_NATIVE_PROBE_PROFILE;
assert.ok(profile && path.isAbsolute(profile));
const project = path.resolve(__dirname, '..');
app.setAppPath(project);
process.env.LING_DESKTOP_USERDATA = profile;
process.env.LING_DESKTOP_DATA = path.join(profile, 'fixture-library');
delete process.env.LING_DESKTOP_CLOUD_URL;
const confirm = dialog.showMessageBoxSync;
const message = dialog.showMessageBox;
const setMenu = BrowserWindow.prototype.setMenu;
const windowMenus = new WeakMap();
BrowserWindow.prototype.setMenu = function (menu) {
  windowMenus.set(this, menu);
  return setMenu.call(this, menu);
};
let refused = 0;
dialog.showMessageBoxSync = (win, options) => options.title === '未加密连接' ? 1 : confirm(win, options);
dialog.showMessageBox = (win, options) => {
  if (options.message?.startsWith('云端稿件保存未确认')) { refused++; return Promise.resolve({ response: 0 }); }
  return message(win, options);
};
let remotePages = 0;
let draft = '服务端初稿';
const friendsAssets = '/plugin-assets/writing-friends/';
const bundledFriendsAssets = `${friendsAssets}1.2.0/`;
const remoteAssets = '/plugin-assets/server-only/';
const fixtureFriend = '仅在云端的测试好友';
const serverAssetRequests = [];
const overviewRequests = [];
const fixture = http.createServer(async (request, response) => {
  const json = (data, status = 200) => response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data));
  const pathname = new URL(request.url, 'http://fixture.invalid').pathname;
  if (pathname.startsWith('/plugin-assets/')) {
    serverAssetRequests.push(pathname);
    return pathname.endsWith('.css')
      ? response.writeHead(200, { 'Content-Type': 'text/css' }).end('body { --server-plugin-style: loaded; }')
      : response.writeHead(200, { 'Content-Type': 'text/javascript' }).end('export function activate() { window.serverPluginLoaded = true; }');
  }
  if (request.url === '/not-a-bookroom/api/health') return json({ ok: false }, 404);
  if (request.url === '/api/health') return json({ ok: true, name: '翎', authMode: 'multi' });
  const user = { id: 'cloud-fixture', username: 'fixture', displayName: '云端测试者', preferences: {}, role: 'owner' };
  if (request.url === '/api/auth/bootstrap') return json({ authMode: 'multi', user: request.headers.cookie ? user : null });
  if (request.url === '/api/auth/login') {
    for await (const _ of request) { /* drain */ }
    response.setHeader('Set-Cookie', 'ling_session=fixture-cookie; Path=/; HttpOnly');
    return json({ user });
  }
  if (request.url.startsWith('/api/') && !request.headers.cookie) return json({ error: { message: '请先登录' } }, 401);
  if (request.url === '/api/plugins') return json({ plugins: [
    { id: 'writing-friends', name: '写作好友', version: '1.2.0', active: true, enabled: true,
      clientUrl: `${friendsAssets}server-client.js`, styles: [`${friendsAssets}server-client.css`] },
    { id: 'server-only', name: '仅服务器插件', version: '1.0.0', active: true, enabled: true,
      clientUrl: `${remoteAssets}client.js`, styles: [`${remoteAssets}client.css`] }
  ] });
  if (request.method === 'GET' && request.url === '/api/ext/writing-friends/overview') {
    overviewRequests.push(request.headers.cookie);
    return json({ available: true, incoming: [], outgoing: [], preferences: { mode: 'auto', shareTitle: false },
      friends: [{ id: 'fixture-friend', username: 'fixture_friend', displayName: fixtureFriend, status: 'offline' }] });
  }
  if (request.url === '/api/library') return json({ books: [] });
  if (request.url === '/api/events') return response.writeHead(200, { 'Content-Type': 'text/event-stream' }).end('event: ready\ndata: {}\n\n');
  if (request.url === '/api/chapters/ch_test') {
    if (request.method === 'PATCH') {
      const chunks = []; for await (const chunk of request) chunks.push(chunk);
      draft = JSON.parse(Buffer.concat(chunks)).content;
    }
    return json({ chapter: { content: draft } });
  }
  if (request.url.startsWith('/api/')) return json({});
  remotePages++;
  response.setHeader('Content-Type', 'text/html; charset=utf-8');
  response.end('<title>Cloud fixture</title><p>Cloud fixture</p><script>window.lingApp={getActiveChapter:()=>({id:"fixture"}), saveCurrent:()=>window.saved===true}</script>');
});
const collaboration = new WebSocketServer({ noServer: true });
fixture.on('upgrade', (request, socket, head) => {
  if (request.url !== '/collab?chapter=ch_test' || request.headers.cookie !== 'ling_session=fixture-cookie') {
    socket.destroy(); return;
  }
  collaboration.handleUpgrade(request, socket, head, peer => {
    peer.on('message', (payload, binary) => peer.send(payload, { binary }));
  });
});
const wait = async (predicate, expected = 'inline bookroom state') => {
  for (let i = 0; i < 100; i++) {
    const value = await predicate();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 30));
  }
  throw Error(`Timed out waiting for ${expected}`);
};
function report(text) { fs.appendFileSync(path.join(profile, 'native-probe.log'), `${text}\n`); }
async function assertLocalFriendsDisabled(local) {
  const state = await local.executeJavaScript(`(async () => {
    const { plugins } = await fetch('/api/plugins').then(response => response.json());
    const friends = plugins.find(plugin => plugin.id === 'writing-friends');
    return { enabled: friends?.enabled, active: friends?.active, hasButton: Boolean(document.querySelector('#wf-entry')),
      statuses: await Promise.all(${JSON.stringify([`${friendsAssets}client.js`, `${friendsAssets}client.css`])}
        .map(url => fetch(url, { cache: 'no-store' }).then(response => response.status))) };
  })()`);
  assert.deepEqual(state, { enabled: false, active: false, hasButton: false, statuses: [404, 404] },
    'local writing-friends must remain disabled and its assets unavailable through the local app');
}
async function run() {
  await new Promise((resolve, reject) => fixture.once('error', reject).listen(0, '127.0.0.1', resolve));
  const win = await wait(() => BrowserWindow.getAllWindows()[0]);
  const local = win.webContents;
  await wait(() => local.getURL().startsWith('http://') && local.executeJavaScript('Boolean(window.lingApp && window.lingBookroom)'));
  await assertLocalFriendsDisabled(local);
  const address = `http://127.0.0.1:${fixture.address().port}/`;
  await assert.rejects(local.executeJavaScript(`window.lingBookroom.connect(${JSON.stringify(address + 'not-a-bookroom/')}, false)`));
  assert.equal(win.webContents, local);
  assert.equal(win.contentView.children.some(view => view.webContents && view.webContents !== local), false);
  // Even a caller asking for automatic connection cannot persist an HTTP login.
  assert.equal(await local.executeJavaScript(`window.lingBookroom.connect(${JSON.stringify(address)}, true)`), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(profile, 'cloud-bookroom.json'), 'utf8')), { address, autoConnect: false });
  const cloud = win.contentView.children.find(view => view.webContents && view.webContents !== local)?.webContents;
  assert.ok(cloud);
  assert.equal(BrowserWindow.getAllWindows().length, 1);
  assert.notEqual(cloud.getURL(), address);
  const cloudUrl = cloud.getURL();
  const rendererAssetRequests = [];
  const observeAssets = (details, callback) => {
    const url = new URL(details.url);
    if (url.pathname.startsWith('/plugin-assets/')) rendererAssetRequests.push(url);
    callback({});
  };
  cloud.session.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, observeAssets);
  assert.equal(await cloud.executeJavaScript('typeof window.lingMusic.setVolume'), 'function');
  const playerUrl = 'https://open.spotify.com/embed/fixture';
  cloud.session.protocol.handle('https', request => request.url === playerUrl
    ? new Response('<audio id="track"></audio>', { headers: { 'Content-Type': 'text/html' } })
    : new Response(null, { status: 404 }));
  await cloud.executeJavaScript(`new Promise(resolve => {
    const frame = document.createElement('iframe');
    frame.name = 'ling-music-player'; frame.onload = () => resolve();
    frame.src = ${JSON.stringify(playerUrl)}; document.body.append(frame);
  })`);
  const player = cloud.mainFrame.frames.find(frame => frame.url === playerUrl);
  assert.ok(player);
  assert.equal(await cloud.executeJavaScript('window.lingMusic.setVolume(35)'), true);
  assert.equal(await player.executeJavaScript('document.querySelector("#track").volume'), 0.35);
  assert.equal(await cloud.executeJavaScript('window.lingMusic.setVolume(0)'), true);
  assert.equal(await player.executeJavaScript('document.querySelector("#track").volume'), 0);
  assert.equal(await cloud.executeJavaScript('window.lingMusic.setVolume(35)'), true);
  assert.equal(await player.executeJavaScript('document.querySelector("#track").volume'), 0.35);
  assert.notEqual(cloud.session, local.session);
  assert.equal(await cloud.executeJavaScript('window.lingCloud.info().then(info => info.address)'), address);
  await wait(() => cloud.executeJavaScript('Boolean(document.querySelector("#auth-login-form:not([hidden])"))'));
  await cloud.executeJavaScript(`(() => {
    const form = document.getElementById('auth-login-form');
    form.elements.username.value = 'fixture';
    form.elements.password.value = 'fixture-only-password';
    form.requestSubmit();
  })()`);
  await wait(() => cloud.executeJavaScript('Boolean(document.querySelector("#app-view.is-ready:not([hidden])"))'));
  await wait(() => cloud.executeJavaScript(`(() => {
    const button = document.querySelector('#wf-entry:not([hidden])');
    const style = document.querySelector('link[data-plugin-style="writing-friends"]');
    return Boolean(button?.getClientRects().length && style?.sheet &&
      style.href === new URL(${JSON.stringify(`${bundledFriendsAssets}client.css`)}, location.origin).href &&
      getComputedStyle(button).display === 'flex');
  })()`), 'the cloud writing-friends button and bundled stylesheet');
  await cloud.executeJavaScript('document.querySelector("#wf-entry").click()');
  await wait(() => cloud.executeJavaScript(`document.querySelector('#wf-panel[open] .wf-person-name')?.textContent === ${JSON.stringify(fixtureFriend)}`),
    'the friend returned by the cloud API');
  assert.ok(overviewRequests.length > 0 && overviewRequests.every(cookie => cookie === 'ling_session=fixture-cookie'),
    'the writing-friends UI must obtain data using the cloud session');
  await cloud.executeJavaScript('document.querySelector("#wf-panel").close()');
  assert.equal(await cloud.executeJavaScript(`(async () => {
    const updated = await fetch('/api/chapters/ch_test', { method: 'PATCH', headers: {'Content-Type':'application/json'}, body: JSON.stringify({content:'PC 测试续稿'}) });
    return (await updated.json()).chapter?.content;
  })()`), 'PC 测试续稿');
  assert.equal(draft, 'PC 测试续稿');
  assert.deepEqual(await cloud.executeJavaScript(`new Promise((resolve, reject) => {
    const socket = new WebSocket(location.origin.replace('http:', 'ws:') + '/collab?chapter=ch_test');
    socket.binaryType = 'arraybuffer';
    const deadline = setTimeout(() => { socket.close(); reject(Error('协作探针超时')); }, 3000);
    socket.onopen = () => socket.send(new Uint8Array([0, 1, 2]));
    socket.onmessage = event => { clearTimeout(deadline); socket.close(); resolve([...new Uint8Array(event.data)]); };
    socket.onerror = () => { clearTimeout(deadline); reject(Error('协作握手失败')); };
  })`), [0, 1, 2]);
  assert.equal(remotePages, 0);
  await cloud.executeJavaScript('void (window.lingApp={getActiveChapter:()=>({id:"fixture"}), saveCurrent:()=>window.saved===true})');
  const back = windowMenus.get(win).items[0];
  back.click();
  await wait(() => refused > 0);
  assert.equal(cloud.isDestroyed(), false);
  await cloud.executeJavaScript('window.saved = true');
  back.click();
  await wait(() => cloud.isDestroyed());
  assert.equal(win.webContents, local);
  assert.equal(BrowserWindow.getAllWindows().length, 1);
  const origin = new URL(cloudUrl).origin;
  assert.equal(await local.executeJavaScript(`window.lingBookroom.connect(${JSON.stringify(address)}, false)`), true);
  const reopened = win.contentView.children.find(view => view.webContents && view.webContents !== local)?.webContents;
  assert.ok(reopened);
  assert.equal(new URL(reopened.getURL()).origin, origin, 'the IndexedDB origin survives reconnecting');
  assert.equal(await reopened.executeJavaScript("fetch('/api/library').then(response => response.status)"), 401,
    'manual HTTP reconnect must start without the previous login cookie');
  windowMenus.get(win).items[0].click();
  await wait(() => reopened.isDestroyed());
  await assertLocalFriendsDisabled(local);
  for (const filename of ['client.js', 'client.css']) {
    assert.ok(rendererAssetRequests.some(url => url.origin === origin && url.pathname === `${bundledFriendsAssets}${filename}`),
      `the cloud renderer must load bundled writing-friends ${filename} from its loopback gateway`);
  }
  assert.deepEqual(rendererAssetRequests.filter(url => url.origin === new URL(address).origin ||
    url.pathname.startsWith(remoteAssets) || url.pathname.startsWith(`${friendsAssets}server-client.`)).map(url => url.href), [],
    'the cloud renderer must not request executable assets advertised by the server');
  assert.deepEqual(serverAssetRequests, [], 'the cloud gateway must not fetch any plugin assets from the server');
  report('PROBE: locally disabled writing-friends provided bundled JS/CSS and used the cloud API; server assets never requested');
  report('PROBE: inline cloud view, save guard and local return passed');
  report('PROBE: renderer passed');
}
require('../desktop/main.cjs');
app.whenReady().then(run).catch(error => {
  report(`PROBE: failed: ${error.stack}`);
  process.exitCode = 1;
}).finally(() => {
  for (const peer of collaboration.clients) peer.terminate();
  collaboration.close();
  fixture.close();
  if (process.exitCode) app.exit(process.exitCode); else app.quit();
});
