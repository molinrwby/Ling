import test from 'node:test';
import assert from 'node:assert/strict';
import { activate, parseMusic } from '../plugins/music-companion/client.js';
import { attachCloudMusic, RECOMMENDATION_POLL_MS } from '../plugins/music-companion/cloud-client.mjs';

const id = '37i9dQZF1DWZeKCadgRdKQ';
test('网易云：分享文案、哈希路由和移动端地址只保留作品 ID', () => {
  for (const [path, type] of [['#/playlist?id=123&userid=789', 0], ['m/album?id=123', 1], ['song/123/', 2]]) {
    const result = parseMusic(`分享 https://y.music.163.com/${path} 来自网易云音乐`);
    assert.equal(result.src, `https://music.163.com/outchain/player?type=${type}&id=123&auto=0&height=${type === 2 ? 66 : 300}`);
    assert.ok(!result.link.includes('789'));
  }
});
test('Spotify：URI、国际版链接及嵌入地址规范化', () => {
  for (const kind of ['track', 'playlist', 'album']) {
    const resource = parseMusic(`spotify:${kind}:${id}`);
    assert.equal(resource.src, `https://open.spotify.com/embed/${kind}/${id}`);
    assert.deepEqual(parseMusic(resource.src), resource);
    assert.deepEqual(parseMusic(`https://open.spotify.com/intl-zh/${kind}/${id}?si=token`), resource);
  }
});
test('拒绝伪造域名、未知类型、无效 ID 和任意 iframe', () => {
  for (const input of ['javascript:alert(1)', 'https://music.163.com@evil.example/song?id=123',
    'https://music.163.com/song?id=12x', 'https://music.163.com/song?id=0',
    `https://open.spotify.com/artist/${id}`, `https://open.spotify.com.example/track/${id}`,
    'https://open.spotify.com/track/123', 'https://example.org/']) assert.equal(parseMusic(input), null);
});

function checkVolumeFallback(t, userAgent, guidance) {
  const nodes = new Map();
  const element = key => {
    if (!nodes.has(key)) nodes.set(key, { hidden: true, after() {}, focus() {}, replaceChildren(...children) { this.children = children; }, scrollIntoView() { this.scrolled = true; } });
    return nodes.get(key);
  };
  const mute = [element('mute-card'), element('mute-mini')];
  const frame = {};
  element('[data-player]').children = [frame];
  const dock = {
    hidden: true, setAttribute() {}, querySelector: element,
    querySelectorAll: selector => selector === '[data-mute]' ? mute : selector === '[data-open-link] input' ? [element('link'), element('note')] : []
  };
  const location = { href: 'http://127.0.0.1:4317/' };
  const globals = { window: { navigator: { userAgent }, location }, document: { createElement: () => dock, body: { append() {} } }, localStorage: { getItem: () => null } };
  for (const [key, value] of Object.entries(globals)) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key]);
  }
  activate({ app: { getState: () => ({}) }, ui: { addHeaderAction() {}, addCommand() {} } });
  assert.equal(element('[data-volume]').hidden, true);
  for (const button of mute) {
    button.onclick();
    assert.equal(location.href, 'http://127.0.0.1:4317/');
    assert.equal(element('[data-player]').children[0], frame);
    assert.equal(element('.lm-card').hidden, false);
    assert.equal(element('[data-volume-info]').scrolled, true);
    assert.match(element('[data-volume-info]').textContent, guidance);
  }
}

test('Windows 无音量桥接时，音量按钮保留播放器并指向音量合成器', t => {
  checkVolumeFallback(t, 'Windows NT 10.0', /音量合成器/);
});

test('安卓端无音量桥接时，音量按钮保留播放器并提示设备音量键', t => {
  checkVolumeFallback(t, 'Mozilla/5.0 (Linux; Android 14; wv)', /设备音量键/);
});

test('音乐界面静默轮询只改入口徽标，重新打开才刷新卡片，替换一定要明确选项确认', async t => {
  function node() {
    const classes = new Set();
    const attrs = new Set();
    return {
      children: [], open: false, value: '',
      append(...children) { this.children.push(...children); },
      replaceChildren(...children) { this.children = children; },
      setAttribute() {},
      toggleAttribute(name, flag) { if (flag) attrs.add(name); else attrs.delete(name); },
      hasAttribute(name) { return attrs.has(name); },
      classList: { toggle(name, flag) { if (flag) classes.add(name); else classes.delete(name); }, contains: name => classes.has(name) },
      showModal() { this.open = true; }, close() { this.open = false; }
    };
  }
  const elements = new Map();
  const find = selector => {
    if (!elements.has(selector)) elements.set(selector, node());
    return elements.get(selector);
  };
  const target = new EventTarget(), appWindow = new EventTarget();
  target.createElement = node;
  target.hidden = false;
  const hooks = [];
  const globals = { document: target, window: appWindow, setInterval(fn, ms) { hooks.push(fn, ms); return 17; }, clearInterval(id) { hooks.push(id); } };
  for (const [key, value] of Object.entries(globals)) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key]);
  }
  const root = { querySelector: find }, dock = node(), saveButton = node();
  const playlist = id => `https://music.163.com/playlist?id=${id}`;
  const rec = { id: 'rec', title: '等待重进查看', link: playlist(300), note: '<安全文本>' };
  const playing = { title: '新歌单', link: playlist(400) };
  const favorites = [1, 2, 3, 4, 5].map(id => ({ id: String(id), title: `歌单 ${id}`, link: playlist(id) }));
  const calls = [], opened = [];
  let active = false, seen = false;
  const api = {
    async get(path) {
      calls.push(['GET', path]);
      const unread = active && !seen;
      if (path === '/recommendation-status') return { unread };
      if (path === '/favorites') return { favorites };
      return { favorites, unread, recommendation: active ? rec : null };
    },
    async post(path, body) {
      calls.push(['POST', path, body]);
      if (path === '/recommendation/seen') { seen = true; return { unread: false }; }
      if (!body.replaceId) throw Object.assign(new Error('已满'), { code: 'FAVORITES_FULL' });
      return { saved: true, favorites: favorites.map(item => item.id === body.replaceId ? playing : item) };
    }
  };
  const ui = attachCloudMusic({ api, dock, root, saveButton, load(...args) { opened.push(args); } });
  await Promise.resolve();
  await ui.open();
  assert.equal(hooks[1], RECOMMENDATION_POLL_MS);
  assert.equal(find('[data-recommendation]').textContent, '目前没有书房推荐。');
  active = true;
  target.hidden = true;
  const before = calls.length;
  await hooks[0]();
  assert.equal(calls.length, before);
  target.hidden = false;
  await hooks[0]();
  assert.equal(dock.hasAttribute('data-new-recommendation'), true);
  assert.equal(find('[data-recommendation]').children.length, 0);
  assert.deepEqual(opened, []);
  ui.fold();
  await ui.open();
  const [heading, note, controls] = find('[data-recommendation]').children;
  assert.equal(heading.textContent, rec.title);
  assert.equal(note.textContent, rec.note);
  assert.equal(find('[data-new]').hidden, false);
  await controls.children[1].onclick();
  assert.equal(dock.hasAttribute('data-new-recommendation'), false);
  assert.deepEqual(opened, [], '标为已读不会打开播放器');
  find('[data-recommendation]').children[2].children[0].onclick();
  assert.equal(opened[0][0].link, rec.link);
  ui.current({ title: '单曲', link: 'https://music.163.com/song?id=100' });
  assert.equal(saveButton.hidden, true);
  ui.current(playing);
  assert.equal(saveButton.hidden, false);
  assert.equal(saveButton.disabled, false);
  await saveButton.onclick();
  assert.equal(find('[data-replace]').open, true);
  const submit = () => find('[data-replace-form]').onsubmit({ preventDefault() {} });
  const beforeSelect = calls.length;
  await submit();
  assert.equal(calls.length, beforeSelect, '默认没有选项，不会提交');
  find('[data-replace-list]').value = '2';
  find('[data-cancel-replace]').onclick();
  assert.equal(calls.length, beforeSelect, '取消也不提交');
  await saveButton.onclick();
  find('[data-replace-list]').value = '3';
  await submit();
  assert.deepEqual(calls.at(-1), ['POST', '/favorites', { ...playing, replaceId: '3' }]);
  assert.equal(find('[data-replace]').open, false);
  assert.equal(opened.length, 1, '收藏与替换不触碰播放器');
  ui.dispose();
  assert.equal(hooks.at(-1), 17);
  assert.equal(dock.hasAttribute('data-new-recommendation'), false);
});
