'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { bindMusicVolume, musicVolumePreference } = require('../desktop/music-volume.cjs');

test('原生音乐音量：只应用于指定播放器，迟创建的音频也跟随音量', async () => {
  class Media {
    volume = 1;
    play() { return this.volume; }
  }
  const selected = new Media();
  const unrelated = new Media();
  const context = vm.createContext({ window: {}, HTMLMediaElement: Media,
    document: { querySelectorAll: () => [selected], addEventListener() {} } });
  const denied = () => assert.fail('unexpected script execution');
  const frames = [
    { name: 'ling-music-player', url: 'https://open.spotify.com.example/embed/track/fixture', executeJavaScript: denied },
    { name: 'other-frame', url: 'https://open.spotify.com/embed/track/fixture', executeJavaScript: denied },
    { name: 'ling-music-player', url: 'https://open.spotify.com/embed/track/fixture',
      executeJavaScript: script => vm.runInContext(script, context) }
  ];
  const handlers = new Map();
  const origin = 'http://127.0.0.1:4321';
  let current = origin;
  const mainFrame = { frames };
  bindMusicVolume({ mainFrame, getURL: () => current, ipc: { handle(channel, fn) {
    handlers.set(channel, fn);
  } } }, origin);
  const handler = handlers.get('ling:music-volume');
  const event = { senderFrame: mainFrame };
  assert.equal(await handler({ senderFrame: frames[2] }, 30), false);
  assert.equal(await handler(event, 101), false);
  current = 'https://example.invalid/';
  assert.equal(await handler(event, 30), false);
  current = origin;
  assert.equal(selected.volume, 1);
  assert.equal(await handler(event, 30), true);
  assert.equal(selected.volume, 0.3);
  const detached = new Media();
  assert.equal(detached.play(), 0.3);
  assert.equal(await handler(event, 0), true);
  assert.equal(detached.volume, 0);
  assert.equal(selected.volume, 0);
  assert.equal(unrelated.volume, 1);
  assert.equal(await handler(event, 30), true);
  assert.equal(detached.volume, 0.3);
});

test('原生音乐偏好：端口变化后仍读取上次非零音量，临时静音不覆盖', async t => {
  fs.mkdirSync('_tmp', { recursive: true });
  const profile = fs.mkdtempSync(path.resolve('_tmp', 'music-volume-'));
  t.after(() => fs.rmSync(profile, { recursive: true, force: true }));
  const connect = origin => {
    const handlers = new Map();
    const mainFrame = { frames: [] };
    bindMusicVolume({ mainFrame, getURL: () => origin, ipc: { handle: (key, fn) => handlers.set(key, fn) } }, origin, musicVolumePreference(profile));
    return { read: (senderFrame = mainFrame) => handlers.get('ling:music-volume-read')({ senderFrame }),
      set: (level, remember) => handlers.get('ling:music-volume')({ senderFrame: mainFrame }, level, remember) };
  };
  const first = connect('http://127.0.0.1:4321');
  assert.equal(first.read(), null);
  await first.set(45, true);
  await first.set(30, false);
  await first.set(0, true);
  await first.set(101, true);
  const reopened = connect('http://127.0.0.1:4322');
  assert.equal(reopened.read(), 45);
  assert.equal(reopened.read({}), null);
  fs.writeFileSync(path.join(profile, 'music-volume.json'), 'broken');
  assert.equal(reopened.read(), null);
});
