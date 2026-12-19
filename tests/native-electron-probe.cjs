'use strict';

// Run with an Electron executable, not Node, and with a disposable profile.
const { app, BrowserWindow, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');
const profile = process.env.LING_NATIVE_PROBE_PROFILE || process.argv[2];
if (!profile || !path.isAbsolute(profile)) throw Error('An absolute disposable profile directory is required');
app.setPath('userData', profile);
function report(message) {
  try { fs.appendFileSync(path.join(profile, 'native-probe.log'), `${message}\n`, 'utf8'); } catch { /* Diagnostics must not prevent the window test. */ }
  try { console.log(message); } catch { /* GUI executables may not have an output stream. */ }
}
const showResult = process.env.LING_NATIVE_PROBE_DIALOG === '1';
const music = process.env.LING_NATIVE_PROBE_MUSIC === '1';
function finish(ok, message) {
  report(message);
  if (showResult) dialog.showMessageBoxSync({
    type: ok ? 'info' : 'error', title: 'Ling Electron Probe', message,
  });
  app.exit(ok ? 0 : 1);
}
report('PROBE: main loaded');
app.whenReady().then(async () => {
  report('PROBE: ready');
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><title>LingNativeProbe</title>' + (music
      ? '<audio id="unrelated"></audio><iframe name="ling-music-player" src="https://open.spotify.com/embed/fixture"></iframe>' : ''));
  });
  let rendererExit;
  let bookroom;
  let window;
  const connectionUi = process.env.LING_NATIVE_PROBE_CONNECTION_UI === '1';
  const submitted = [];
  const fixtureAddress = 'https://books.example.invalid/';
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    window = new BrowserWindow({ show: false, webPreferences: {
      sandbox: true, contextIsolation: true, nodeIntegration: false,
      ...(music || connectionUi ? { partition: 'ling-native-bridge-probe', preload: path.resolve(__dirname, '../desktop/music-preload.cjs') } : {})
    } });
    if (connectionUi) {
      window.webContents.ipc.handle('ling:music-volume-read', () => null);
      window.webContents.ipc.handle('ling:music-volume', () => false);
      let autoEnabled = true;
      window.webContents.ipc.handle('ling:bookroom-address', () => ({ address: fixtureAddress, autoConnect: autoEnabled }));
      window.webContents.ipc.handle('ling:bookroom-disable-auto', () => { autoEnabled = false; return true; });
      window.webContents.ipc.handle('ling:bookroom-connect', (_event, address, autoConnect) => {
        submitted.push([address, autoConnect]);
        return submitted.length > 1;
      });
    }
    window.webContents.once('render-process-gone', (_event, details) => {
      rendererExit = `${details.reason} (${details.exitCode})`;
      report(`PROBE: renderer exited: ${rendererExit}`);
    });
    let origin = `http://127.0.0.1:${server.address().port}`;
    const fixtureRoot = process.env.LING_NATIVE_PROBE_BOOKROOM;
    const shelf = process.env.LING_NATIVE_PROBE_SHELF === '1';
    if (fixtureRoot) {
      if (music) throw Error('Run music and bookroom probes separately');
      const { pathToFileURL } = require('node:url');
      const { createApplication } = await import(pathToFileURL(path.resolve(fixtureRoot, 'src/application.mjs')).href);
      bookroom = await createApplication({ dataDir: path.join(profile, 'probe-library'), authMode: 'local', backupIntervalMs: 0 });
      origin = (await bookroom.listen()).url;
      if (process.env.LING_NATIVE_PROBE_CLOUD_API === '1') {
        const assert = require('node:assert/strict');
        const { createCloudApi } = require('../desktop/cloud-api.cjs');
        const { session } = require('electron');
        const second = await createApplication({ dataDir: path.join(profile, 'probe-cloud-library'), authMode: 'multi', backupIntervalMs: 0 });
        try {
          const { url } = await second.listen();
          const cloudSession = session.fromPartition('cloud-api-fixture');
          const api = createCloudApi(url, { fetch: cloudSession.fetch.bind(cloudSession), sessionCookies: cloudSession.cookies, allowHttp: true });
          const credentials = { username: 'cloud_fixture', password: 'Fixture-only-pass-2026!' };
          const post = (route, body) => api.request(route, { method: 'POST', body });
          assert.equal((await post('/api/auth/register', credentials)).status, 201);
          assert.equal((await post('/api/auth/logout', {})).status, 200);
          assert.equal((await post('/api/auth/login', credentials)).status, 200);
          const eventAbort = new AbortController();
          try {
            const stream = await api.openEvents({ signal: eventAbort.signal });
            const reader = stream.getReader();
            try {
              const decoder = new TextDecoder();
              let text = '';
              while (!text.includes('event: ready\n')) {
                const { value, done } = await reader.read();
                assert.equal(done, false);
                text += decoder.decode(value, { stream: true });
                assert.ok(text.length < 8192);
              }
            } finally { await reader.cancel(); }
          } finally { eventAbort.abort(); }
          const { data: { book } } = await post('/api/books', { title: '云端专属测试书' });
          const { data: { chapter } } = await post(`/api/books/${book.id}/chapters`, { title: '测试章', content: '初稿' });
          const route = `/api/chapters/${chapter.id}`;
          assert.equal((await api.request(route, { method: 'PATCH', body: { content: 'Electron 已写回' } })).status, 200);
          assert.equal((await api.request(route)).data.chapter.content, 'Electron 已写回');
          const { once } = require('node:events');
          const socket = await api.openCollaboration(chapter.id);
          try {
            const [frame, binary] = await once(socket, 'message', { signal: AbortSignal.timeout(3000) });
            assert.equal(binary, true);
            assert.ok(frame.length > 0);
          } finally {
            const closed = once(socket, 'close', { signal: AbortSignal.timeout(3000) });
            socket.close();
            await closed;
          }
          const unrelated = createCloudApi(url, { fetch: window.webContents.session.fetch.bind(window.webContents.session), allowHttp: true });
          assert.equal((await unrelated.request('/api/library')).status, 401);
          await assert.rejects(unrelated.openEvents(), /401/);
          assert.equal((await post('/api/auth/logout', {})).status, 200);
          assert.equal((await api.request('/api/library')).status, 401);
          report('PROBE: Electron cloud API login, writeback, event stream and cookie isolation passed');
        } finally { await second.close(); }
      }
      if (shelf) {
        for (const title of ['测试书甲', '测试书乙', '测试书丙', '测试书丁', '测试书戊']) {
          const result = await fetch(`${origin}/api/books`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title }) });
          if (result.status !== 201) throw Error(`Shelf fixture creation failed: ${result.status}`);
          await result.json();
        }
      }
    }
    if (music) {
      // Serve an inert local HTML fixture at the allowlisted URL; no outbound request.
      window.webContents.session.protocol.handle('https', request => request.url === 'https://open.spotify.com/embed/fixture'
        ? new Response('<!doctype html><audio id="fixture"></audio>', { headers: { 'Content-Type': 'text/html' } })
        : new Response(null, { status: 404 }));
      const { bindMusicVolume, musicVolumePreference } = require('../desktop/music-volume.cjs');
      bindMusicVolume(window.webContents, origin, musicVolumePreference(profile));
    }
    await window.loadURL(`${origin}/`);
    if (fixtureRoot) {
      const assert = require('node:assert/strict');
      const { version } = JSON.parse(fs.readFileSync(path.resolve(fixtureRoot, 'src/release-version.json'), 'utf8'));
      const label = () => window.webContents.executeJavaScript('(() => { const label = document.querySelector("#app-version"); return label && !label.hidden && label.getClientRects().length ? label.textContent : null; })()');
      const deadline = Date.now() + 5000;
      let rendered;
      do {
        rendered = await label();
        if (rendered) break;
        await new Promise(resolve => setTimeout(resolve, 50));
      } while (Date.now() < deadline);
      assert.equal(rendered, `v${version}`);
      report(`PROBE: packaged footer rendered v${version}`);
      if (shelf) {
        const result = await window.webContents.executeJavaScript(`(async () => {
          for (let i = 0; i < 100 && !document.querySelector('[data-action=shelf-all]'); i++) {
            await new Promise(resolve => setTimeout(resolve, 30));
          }
          const click = selector => document.querySelector(selector).click();
          click('[data-action=shelf-all]');
          const books = [...document.querySelectorAll('[data-modal-action=shelf-book]')];
          books.at(-1).click();
          const title = document.querySelector('#modal-title').textContent;
          click('#modal-close');
          click('[data-action=shelf-pick]');
          const choices = [...document.querySelectorAll('.shelf-choice input')];
          choices.slice(0,4).forEach(choice => choice.click());
          const capped = choices[4].disabled;
          click('[data-modal-submit]');
          click('[data-action=shelf-mode]');
          return { title, recent: document.querySelector('.shelf-row .shelf-book strong').textContent,
            pinned: document.querySelectorAll('.shelf-row')[1].querySelectorAll('.shelf-book').length,
            wood: document.querySelectorAll('.shelf-wood').length, capped };
        })()`);
        assert.match(result.title, /^测试书[甲乙丙丁戊]$/);
        assert.deepEqual(result, { title: result.title, recent: result.title, pinned: 4, wood: 2, capped: true });
        report('PROBE: bookshelf selection and two rows passed');
      }
      if (connectionUi) {
        const result = await window.webContents.executeJavaScript(`(async () => {
          const wait = async predicate => {
            for (let i = 0; i < 100; i++) {
              if (predicate()) return;
              await new Promise(resolve => setTimeout(resolve, 25));
            }
            throw Error('Connection dialog did not reach expected state');
          };
          const button = document.querySelector('#connect-bookroom-btn');
          if (!button?.getClientRects().length) throw Error('Connection button is not visible');
          const dialog = document.querySelector('#connect-bookroom-dialog');
          const input = dialog.querySelector('input');
          const submit = dialog.querySelector('[type=submit]');
          button.click();
          await wait(() => dialog.open && input.value);
          const initial = input.value;
          const auto = dialog.querySelector('[name=autoConnect]');
          const disable = dialog.querySelector('[data-connect-disable-auto]');
          if (!auto.checked || disable.hidden) throw Error('Saved automatic connection not shown');
          disable.click();
          await wait(() => !auto.checked && disable.hidden);
          input.value = 'https://test.example.invalid/ling/';
          submit.click();
          await wait(() => !submit.disabled);
          if (!dialog.open) throw Error('Cancelled connection closed the form');
          dialog.querySelector('[name=autoConnect]').checked = true;
          submit.click();
          await wait(() => !dialog.open);
          return initial;
        })()`);
        assert.equal(result, fixtureAddress);
        assert.deepEqual(submitted, [['https://test.example.invalid/ling/', false], ['https://test.example.invalid/ling/', true]]);
        report('PROBE: connection button, address form and IPC passed');
      }
      window.setContentSize(720, 430);
      const compact = await window.webContents.executeJavaScript(`new Promise(resolve => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve({
          compact: matchMedia('(max-width: 900px) and (max-height: 500px)').matches,
          label: document.querySelector('#app-version').getClientRects().length > 0,
          statusItemsHidden: getComputedStyle(document.querySelector('#status-items')).display === 'none'
        })));
      })`);
      assert.deepEqual(compact, { compact: true, label: true, statusItemsHidden: true });
      report('PROBE: compact footer passed');
    } else if (await window.webContents.executeJavaScript('document.title') !== 'LingNativeProbe') throw Error('Unexpected renderer result');
    if (music) {
      const wc = window.webContents;
      const frame = wc.mainFrame.frames.find(child => child.name === 'ling-music-player');
      const assert = require('node:assert/strict');
      assert.ok(frame);
      assert.equal(await wc.executeJavaScript('window.lingMusic.setVolume(35, true)'), true);
      assert.equal(await frame.executeJavaScript('document.querySelector("#fixture").volume'), 0.35);
      assert.equal(await wc.executeJavaScript('window.lingMusic.setVolume(0, true)'), true);
      assert.equal(await frame.executeJavaScript('document.querySelector("#fixture").volume'), 0);
      assert.equal(await wc.executeJavaScript('document.querySelector("#unrelated").volume'), 1);
      assert.equal(await wc.executeJavaScript('window.lingMusic.getVolume()'), 35);
      assert.equal(await wc.executeJavaScript('window.lingMusic.setVolume(35)'), true);
      assert.equal(await frame.executeJavaScript('document.querySelector("#fixture").volume'), 0.35);
      report('PROBE: music bridge passed');
    }
  } catch (error) {
    throw rendererExit ? new Error(`${error.message}; renderer exited: ${rendererExit}`) : error;
  } finally {
    if (typeof window?.destroy === 'function' && !window.isDestroyed()) {
      // Keep Electron alive until the temporary service has closed and the result is logged.
      app.once('window-all-closed', () => {});
      window.destroy();
    }
    await bookroom?.close();
    server.close();
  }
  finish(true, 'PROBE: renderer passed');
}).catch(error => finish(false, `PROBE: failed: ${error.message}`));
