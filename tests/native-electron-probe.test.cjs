'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, 'native-electron-probe.cjs'), 'utf8');

for (const { title, launchFailure } of [
  { title: 'LingNativeProbe' }, { title: 'wrong title' }, { launchFailure: true },
]) {
  test(`probe reports renderer result when logging is unavailable (${title ?? 'launch failed'})`, async () => {
    const messages = [];
    let options;
    let loadedUrl;
    let profile;
    const exit = new Promise(resolve => {
      vm.runInNewContext(source, {
        process: { argv: [], env: { LING_NATIVE_PROBE_PROFILE: __dirname, LING_NATIVE_PROBE_DIALOG: '1' } },
        console: { log() { throw new Error('no console'); } },
        require(name) {
          if (name === 'node:path') return path;
          if (name === 'node:http') return require(name);
          if (name === 'node:fs') return { appendFileSync() { throw Object.assign(new Error('denied'), { code: 'EPERM' }); } };
          assert.equal(name, 'electron');
          return {
            app: { setPath(key, value) { assert.equal(key, 'userData'); profile = value; }, whenReady: async () => {}, exit: resolve },
            dialog: { showMessageBoxSync({ message }) { messages.push(message); } },
            BrowserWindow: class {
              constructor(value) {
                options = value;
                this.webContents = {
                  once(event, callback) { assert.equal(event, 'render-process-gone'); this.onGone = callback; },
                  executeJavaScript: async () => title,
                };
              }
              async loadURL(url) {
                loadedUrl = url;
                const response = await fetch(url);
                assert.equal(response.status, 200);
                assert.match(await response.text(), /<title>LingNativeProbe<\/title>/);
                if (launchFailure) {
                  this.webContents.onGone({}, { reason: 'launch-failed', exitCode: 18 });
                  throw new Error('ERR_FAILED (-2)');
                }
              }
            },
          };
        },
      });
    });
    const ok = title === 'LingNativeProbe';
    assert.equal(await exit, ok ? 0 : 1);
    assert.equal(profile, __dirname);
    assert.equal(options.webPreferences.sandbox, true);
    assert.equal(options.webPreferences.contextIsolation, true);
    assert.equal(options.webPreferences.nodeIntegration, false);
    assert.match(loadedUrl, /^http:\/\/127\.0\.0\.1:\d+\/$/);
    const expected = launchFailure ? 'PROBE: failed: ERR_FAILED (-2); renderer exited: launch-failed (18)'
      : ok ? 'PROBE: renderer passed' : 'PROBE: failed: Unexpected renderer result';
    assert.deepEqual(messages, [expected]);
  });
}
