import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApplication } from '../src/application.mjs';

async function boot(options = {}) {
  const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ling-test-'));
  const dataDir = path.join(rootDir, 'data');
  const pluginsDir = path.join(rootDir, 'plugins');
  fs.cpSync(path.join(projectRoot, 'plugins'), pluginsDir, { recursive: true });
  const quietLogger = { error() {}, warn() {}, log() {}, info() {} };
  // 旧套件验证的是单机写作基础能力；多用户/权限/协作由 v2 专项测试覆盖。
  const app = await createApplication({ dataDir, pluginsDir, logger: quietLogger, authMode: 'local', ...options });
  const address = await app.listen(0, '127.0.0.1');
  const base = address.url;
  const close = async () => {
    await app.close();
    fs.rmSync(rootDir, { recursive: true, force: true });
  };
  return { app, base, dataDir, close };
}

async function call(base, method, url, body, headers = {}) {
  const init = { method, headers: { ...headers } };
  if (body !== undefined) {
    init.headers['Content-Type'] = init.headers['Content-Type'] || 'application/json';
    init.body = typeof body === 'string' ? body : JSON.stringify(body);
  }
  const response = await fetch(base + url, init);
  const text = await response.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* 非 JSON 响应 */ }
  return { status: response.status, json, text, headers: response.headers };
}

function todayKey() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

test('静态页面、安全响应头、API 健康检查与路径防护', async () => {
  const { base, close } = await boot();
  try {
    const home = await fetch(`${base}/`);
    assert.equal(home.status, 200);
    assert.match(home.headers.get('content-type'), /text\/html/);
    assert.equal(home.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(home.headers.get('x-frame-options'), 'DENY');
    const html = await home.text();
    assert.match(html, /id="editor"/);
    assert.match(html, /<footer\b[^>]*id="statusbar"[^>]*>[\s\S]*?<small\b[^>]*id="app-version"[^>]*>[\s\S]*?<\/footer>/);
    assert.equal(home.headers.get('cache-control'), 'no-cache');
    for (const asset of ['/dist/app.js', '/dist/app.css']) {
      const response = await call(base, 'GET', asset);
      assert.equal(response.status, 200, asset);
      assert.equal(response.headers.get('cache-control'), 'no-cache', asset);
    }

    const health = await call(base, 'GET', '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.json.ok, true);
    assert.equal(health.json.name, '翎');
    assert.equal(health.headers.get('cache-control'), 'no-store');

    for (const target of [
      '/..%2fpackage.json',
      '/%2e%2e/package.json',
      '/plugin-assets/daily-goal/..%2f..%2fpackage.json',
      '/plugin-assets/daily-goal/%2e%2e/%2e%2e/package.json',
      '/plugin-assets/unknown/plugin.json'
    ]) {
      const response = await call(base, 'GET', target);
      assert.equal(response.status, 404, target);
      assert.doesNotMatch(response.text, /ling-writing/);
    }

    const badMethod = await call(base, 'PUT', '/api/library', {});
    assert.equal(badMethod.status, 405);
    assert.equal(badMethod.json.error.code, 'METHOD_NOT_ALLOWED');
    assert.deepEqual(badMethod.json.error.details, { allow: 'GET' });

    const consoleAsset = await call(base, 'GET', '/api/nope');
    assert.equal(consoleAsset.status, 404);
    assert.equal(consoleAsset.json.error.code, 'NOT_FOUND');
  } finally {
    await close();
  }
});

test('请求来源与请求体校验', async () => {
  const { base, close } = await boot();
  try {
    const evil = await call(base, 'POST', '/api/books', { title: '不允许' }, { Origin: 'http://evil.example' });
    assert.equal(evil.status, 403);
    assert.equal(evil.json.error.code, 'FORBIDDEN_ORIGIN');

    const sameOrigin = await call(base, 'POST', '/api/books', { title: '同源正常' }, { Origin: base });
    assert.equal(sameOrigin.status, 201);
    assert.equal(sameOrigin.json.book.title, '同源正常');

    const plain = await call(base, 'POST', '/api/books', '{"title":"纯文本"}', { 'Content-Type': 'text/plain' });
    assert.equal(plain.status, 415);
    assert.equal(plain.json.error.code, 'UNSUPPORTED_MEDIA_TYPE');

    const broken = await call(base, 'POST', '/api/books', '{"title":', { 'Content-Type': 'application/json' });
    assert.equal(broken.status, 400);
    assert.equal(broken.json.error.code, 'BAD_JSON');

    const badEncoding = await fetch(`${base}/api/%E0%A4%A`);
    assert.equal(badEncoding.status, 400);
    assert.equal((await badEncoding.json()).error.code, 'BAD_REQUEST');
  } finally {
    await close();
  }
});

test('书籍与章节：新建、校验、保存、字数与修订版本', async () => {
  const { base, close } = await boot();
  try {
    const empty = await call(base, 'GET', '/api/library');
    assert.equal(empty.status, 200);
    assert.deepEqual(empty.json, { books: [] });

    const invalidTitles = [{}, { title: '   ' }, { title: 'x'.repeat(101) }, { title: 123 }];
    for (const payload of invalidTitles) {
      const response = await call(base, 'POST', '/api/books', payload);
      assert.equal(response.status, 400);
      assert.equal(response.json.error.code, 'VALIDATION_ERROR');
    }

    const created = await call(base, 'POST', '/api/books', {
      title: '  长夜将明  ',
      author: '  小墨  ',
      description: '第一行\r\n第二行'
    });
    assert.equal(created.status, 201);
    const book = created.json.book;
    assert.match(book.id, /^bk_/);
    assert.equal(book.title, '长夜将明');
    assert.equal(book.author, '小墨');
    assert.equal(book.description, '第一行\n第二行');
    assert.deepEqual(book.chapters, []);
    assert.equal(book.chapterCount, 0);
    assert.equal(book.wordCount, 0);
    assert.equal(book.rev, 1);

    const ch1 = await call(base, 'POST', `/api/books/${book.id}/chapters`, {});
    assert.equal(ch1.status, 201);
    assert.equal(ch1.json.chapter.title, '第 1 章');
    assert.equal(ch1.json.chapter.content, '');
    assert.equal(ch1.json.chapter.rev, 1);
    assert.equal(ch1.json.chapter.bookId, book.id);

    const ch2 = await call(base, 'POST', `/api/books/${book.id}/chapters`, { title: '序章', content: '最初。\r\n' });
    assert.equal(ch2.status, 201);
    assert.equal(ch2.json.chapter.content, '最初。\n');

    const ch3 = await call(base, 'POST', `/api/books/${book.id}/chapters`, {});
    assert.equal(ch3.json.chapter.title, '第 3 章', '自动标题不应与已有章节重名');

    let got = await call(base, 'GET', `/api/books/${book.id}`);
    assert.deepEqual(got.json.book.chapters.map((c) => c.id), [ch1.json.chapter.id, ch2.json.chapter.id, ch3.json.chapter.id]);
    assert.ok(got.json.book.chapters.every((c) => !Object.prototype.hasOwnProperty.call(c, 'content')), '目录只返回轻量元数据');

    const saved = await call(base, 'PATCH', `/api/chapters/${ch1.json.chapter.id}`, {
      rev: 1,
      title: '  第一章  风起  ',
      content: '你好，世界。hello world\n'
    });
    assert.equal(saved.status, 200);
    assert.equal(saved.json.chapter.title, '第一章  风起');
    assert.equal(saved.json.chapter.content, '你好，世界。hello world\n');
    assert.equal(saved.json.chapter.rev, 2);
    assert.equal(saved.json.chapter.wordCount, undefined, '接口返回章节本身，不附加冗余统计字段');

    const noChange = await call(base, 'PATCH', `/api/chapters/${ch1.json.chapter.id}`, {
      rev: 2,
      title: '第一章  风起',
      content: '你好，世界。hello world\n'
    });
    assert.equal(noChange.status, 200);
    assert.equal(noChange.json.chapter.rev, 2, '内容未变时不应空增修订版本');

    const stale = await call(base, 'PATCH', `/api/chapters/${ch1.json.chapter.id}`, { rev: 1, content: '旧窗口的覆盖' });
    assert.equal(stale.status, 409);
    assert.equal(stale.json.error.code, 'CONFLICT');
    assert.equal(stale.json.error.details.current.content, '你好，世界。hello world\n');
    assert.equal(stale.json.error.details.current.rev, 2);

    const stillCurrent = await call(base, 'GET', `/api/chapters/${ch1.json.chapter.id}`);
    assert.equal(stillCurrent.json.chapter.content, '你好，世界。hello world\n', '冲突请求不得覆盖正文');

    const overwrite = await call(base, 'PATCH', `/api/chapters/${ch1.json.chapter.id}`, { rev: 2, content: '覆盖后的正文' });
    assert.equal(overwrite.status, 200);
    assert.equal(overwrite.json.chapter.rev, 3);

    const bookAfter = await call(base, 'GET', `/api/books/${book.id}`);
    const meta = bookAfter.json.books?.[0] ?? bookAfter.json.book.chapters.find((c) => c.id === ch1.json.chapter.id);
    assert.equal(meta.wordCount, 6);

    const bad = await call(base, 'PATCH', `/api/chapters/${ch1.json.chapter.id}`, { rev: 0, content: 'x' });
    assert.equal(bad.status, 400);
    const wrongType = await call(base, 'PATCH', `/api/chapters/${ch1.json.chapter.id}`, { content: 123 });
    assert.equal(wrongType.status, 400);
    const tooLong = await call(base, 'PATCH', `/api/chapters/${ch1.json.chapter.id}`, { title: 'a'.repeat(201) });
    assert.equal(tooLong.status, 400);

    const missing = await call(base, 'GET', '/api/books/bk_missing');
    assert.equal(missing.status, 404);
    assert.equal(missing.json.error.code, 'NOT_FOUND');
    const missingChapter = await call(base, 'GET', '/api/chapters/ch_missing');
    assert.equal(missingChapter.status, 404);

    const renamed = await call(base, 'PATCH', `/api/books/${book.id}`, { rev: 1, title: '  长夜将明·上  ', author: '', description: '' });
    assert.equal(renamed.status, 200);
    assert.equal(renamed.json.book.title, '长夜将明·上');
    assert.equal(renamed.json.book.author, '');
    assert.equal(renamed.json.book.rev, 2);
    const staleBook = await call(base, 'PATCH', `/api/books/${book.id}`, { rev: 1, title: '过期修改' });
    assert.equal(staleBook.status, 409);
    assert.equal(staleBook.json.error.details.current.title, '长夜将明·上');
  } finally {
    await close();
  }
});

test('章节排序、删除级联与磁盘落盘', async () => {
  const { app, base, dataDir, close } = await boot();
  try {
    const { json: { book } } = await call(base, 'POST', '/api/books', { title: '排序之书' });
    const ids = [];
    for (let i = 0; i < 3; i += 1) {
      const response = await call(base, 'POST', `/api/books/${book.id}/chapters`, { title: `章 ${i + 1}`, content: `正文 ${i + 1}` });
      ids.push(response.json.chapter.id);
    }

    const badOrder = await call(base, 'PUT', `/api/books/${book.id}/chapters/reorder`, { rev: 1, chapterIds: [ids[0], ids[0], ids[2]] });
    assert.equal(badOrder.status, 400);
    const missingOrder = await call(base, 'PUT', `/api/books/${book.id}/chapters/reorder`, { rev: 1, chapterIds: [ids[0], ids[1]] });
    assert.equal(missingOrder.status, 400);
    const wrongRev = await call(base, 'PUT', `/api/books/${book.id}/chapters/reorder`, { rev: 0, chapterIds: [ids[2], ids[0], ids[1]] });
    assert.equal(wrongRev.status, 400);
    const staleRev = await call(base, 'PUT', `/api/books/${book.id}/chapters/reorder`, { rev: 99, chapterIds: [ids[2], ids[1], ids[0]] });
    assert.equal(staleRev.status, 409);

    const reordered = await call(base, 'PUT', `/api/books/${book.id}/chapters/reorder`, { rev: 1, chapterIds: [ids[2], ids[0], ids[1]] });
    assert.equal(reordered.status, 200);
    assert.deepEqual(reordered.json.book.chapters.map((c) => c.id), [ids[2], ids[0], ids[1]]);
    assert.equal(reordered.json.book.rev, 2);
    assert.equal(reordered.json.book.wordCount, 9);

    const deleted = await call(base, 'DELETE', `/api/chapters/${ids[0]}`);
    assert.equal(deleted.status, 200);
    assert.equal(deleted.json.chapter.id, ids[0], '删除接口返回被移入回收站的章节');
    assert.equal((await call(base, 'GET', `/api/chapters/${ids[0]}`)).status, 404);
    assert.equal(fs.existsSync(path.join(dataDir, 'chapters', `${ids[0]}.json`)), true, '软删除先保留磁盘文件，便于恢复');
    const trash = await call(base, 'GET', '/api/trash');
    assert.ok(trash.json.chapters.some((chapter) => chapter.id === ids[0]), '回收站应列出已删除章节');

    const bookNow = await call(base, 'GET', `/api/books/${book.id}`);
    assert.deepEqual(bookNow.json.book.chapters.map((c) => c.id), [ids[2], ids[1]]);
    assert.equal(bookNow.json.book.wordCount, 6);

    // 已保存的数据立即在磁盘上可读，且服务端实例重启后仍在。
    const onDisk = JSON.parse(fs.readFileSync(path.join(dataDir, 'library.json'), 'utf8'));
    assert.equal(onDisk.version, 2);
    assert.ok(fs.existsSync(path.join(dataDir, 'chapters', `${ids[1]}.json`)));

    const second = await createApplication({ dataDir, logger: { error() {}, warn() {}, log() {}, info() {} }, authMode: 'local' });
    const restartCore = second.core.forActor({ id: 'local-owner', username: 'local', displayName: '本机', role: 'owner' });
    const libraryAfterRestart = await restartCore.getLibrary();
    assert.equal(libraryAfterRestart.books.length, 1);
    assert.equal((await restartCore.getChapter(ids[1])).content, '正文 2');
    await second.close();

    const dropBook = await call(base, 'DELETE', `/api/books/${book.id}`);
    assert.equal(dropBook.status, 200);
    assert.equal(fs.existsSync(path.join(dataDir, 'chapters', `${ids[1]}.json`)), true, '删除书默认进入回收站');
    assert.equal((await call(base, 'GET', `/api/books/${book.id}`)).status, 404);
    assert.deepEqual((await call(base, 'GET', '/api/library')).json.books, []);
    const trashAfterBook = await call(base, 'GET', '/api/trash');
    assert.ok(trashAfterBook.json.books.some((item) => item.id === book.id), '回收站应列出已删除的书');
  } finally {
    await close();
  }
});

test('插件发现、静态资源、接口分发与每日目标事件', async () => {
  const { base, close } = await boot();
  try {
    const listed = await call(base, 'GET', '/api/plugins');
    assert.equal(listed.status, 200);
    const byId = Object.fromEntries(listed.json.plugins.map((plugin) => [plugin.id, plugin]));
    assert.equal(byId['daily-goal'].active, true);
    assert.equal(byId['export-book'].active, true);
    assert.deepEqual(byId['daily-goal'].capabilities.routes, ['GET /progress', 'PUT /goal']);
    assert.deepEqual(byId['export-book'].capabilities.routes, []);
    assert.equal(byId['export-book'].capabilities.client, true);
    assert.equal(byId['pomodoro-timer'].active, true);
    assert.equal(byId['pomodoro-timer'].capabilities.server, true);
    assert.equal(byId['pomodoro-timer'].capabilities.client, true);
    assert.deepEqual(byId['pomodoro-timer'].capabilities.routes, ['GET /state', 'POST /timer/action', 'PUT /settings']);
    assert.equal(byId['pomodoro-timer'].capabilities.events.length, 0);

    const asset = await call(base, 'GET', byId['daily-goal'].clientUrl);
    assert.equal(asset.status, 200);
    assert.match(asset.headers.get('content-type'), /text\/javascript/);
    assert.match(asset.text, /chapter:saved/);

    const today = todayKey();
    const progress0 = await call(base, 'GET', `/api/ext/daily-goal/progress?date=${today}`);
    assert.equal(progress0.status, 200);
    assert.equal(progress0.json.goal, 500);
    assert.equal(progress0.json.added, 0);
    assert.equal(progress0.json.recent.length, 7);
    assert.equal(progress0.json.recent.at(-1).date, today);

    const invalidGoal = await call(base, 'PUT', '/api/ext/daily-goal/goal', { goal: 0, date: today });
    assert.equal(invalidGoal.status, 400);
    assert.equal(invalidGoal.json.error.message, '每日目标必须是 1–100000 之间的整数');
    const setGoal = await call(base, 'PUT', '/api/ext/daily-goal/goal', { goal: 1200, date: today });
    assert.equal(setGoal.status, 200);
    assert.equal(setGoal.json.goal, 1200);

    const missingExt = await call(base, 'GET', '/api/ext/daily-goal/nope');
    assert.equal(missingExt.status, 404);
    const wrongExtMethod = await call(base, 'DELETE', '/api/ext/daily-goal/goal');
    assert.equal(wrongExtMethod.status, 404);

    const { json: { book } } = await call(base, 'POST', '/api/books', { title: '目标测试' });
    const { json: { chapter } } = await call(base, 'POST', `/api/books/${book.id}/chapters`, {});
    // 直接通过核心层保存，事件应已经分发到每日目标插件的服务端监听器。
    await call(base, 'PATCH', `/api/chapters/${chapter.id}`, { rev: 1, title: '第一章', content: '春风又绿江南岸' });
    const progress1 = await call(base, 'GET', `/api/ext/daily-goal/progress?date=${today}`);
    assert.equal(progress1.json.added, 7, '七个汉字应计入今日新增字数');

    await call(base, 'PATCH', `/api/chapters/${chapter.id}`, { rev: 2, content: '春风又绿江南岸，明月何时照我还' });
    const progress2 = await call(base, 'GET', `/api/ext/daily-goal/progress?date=${today}`);
    assert.equal(progress2.json.added, 14, '第二次保存应只累加新增字数（标点不计入字数）');

    await call(base, 'PATCH', `/api/chapters/${chapter.id}`, { rev: 3, content: '春风' });
    const progress3 = await call(base, 'GET', `/api/ext/daily-goal/progress?date=${today}`);
    assert.equal(progress3.json.added, 14, '删减正文不应倒扣今日新增字数');
  } finally {
    await close();
  }
});

test('插件启停、配置持久化、重载与坏插件隔离', async () => {
  const first = await boot();
  let second = null;
  try {
    const disableBad = await call(first.base, 'PUT', '/api/plugins/export-book/enabled', { enabled: 'no' });
    assert.equal(disableBad.status, 400);
    assert.equal(disableBad.json.error.code, 'VALIDATION_ERROR');
    const missing = await call(first.base, 'PUT', '/api/plugins/nope/enabled', { enabled: false });
    assert.equal(missing.status, 404);

    const disabled = await call(first.base, 'PUT', '/api/plugins/export-book/enabled', { enabled: false });
    assert.equal(disabled.status, 200);
    assert.equal(disabled.json.plugin.enabled, false);
    assert.equal(disabled.json.plugin.active, false);
    assert.equal(disabled.json.plugin.clientUrl, null);

    const configOnDisk = JSON.parse(fs.readFileSync(path.join(first.dataDir, 'plugin-config.json'), 'utf8'));
    assert.equal(configOnDisk.enabled['export-book'], false);

    const disabledRoute = await call(first.base, 'PUT', '/api/plugins/daily-goal/enabled', { enabled: false });
    assert.equal(disabledRoute.status, 200);
    assert.equal((await call(first.base, 'GET', '/api/ext/daily-goal/progress')).status, 404);
    assert.equal((await call(first.base, 'GET', '/plugin-assets/daily-goal/client.js')).status, 404);

    // 运行中把坏插件放进插件目录，再调用重载：宿主应继续工作并把错误挂在单个插件上。
    const badDir = path.join(first.app.pluginsDir, 'zz-broken');
    fs.mkdirSync(badDir, { recursive: true });
    fs.writeFileSync(path.join(badDir, 'plugin.json'), JSON.stringify({ id: 'zz-broken', name: '坏插件', version: '1.0.0', server: 'missing.mjs' }), 'utf8');
    const reloaded = await call(first.base, 'POST', '/api/plugins/reload', {});
    assert.equal(reloaded.status, 200);
    const broken = reloaded.json.plugins.find((plugin) => plugin.id === 'zz-broken');
    assert.ok(broken);
    assert.equal(broken.active, false);
    assert.match(broken.error, /找不到服务端入口/);
    assert.equal(reloaded.json.plugins.find((plugin) => plugin.id === 'export-book').enabled, false);
    assert.equal(reloaded.json.plugins.find((plugin) => plugin.id === 'daily-goal').enabled, false);
    assert.equal((await call(first.base, 'GET', '/api/health')).status, 200);
    fs.rmSync(badDir, { recursive: true, force: true });

    const reloadedAgain = await call(first.base, 'POST', '/api/plugins/reload', {});
    assert.equal(reloadedAgain.json.plugins.some((plugin) => plugin.id === 'zz-broken'), false);

    // 重新启用每日目标并验证可以恢复工作。
    const enabled = await call(first.base, 'PUT', '/api/plugins/daily-goal/enabled', { enabled: true });
    assert.equal(enabled.status, 200);
    assert.equal(enabled.json.plugin.active, true);
    assert.equal((await call(first.base, 'GET', '/api/ext/daily-goal/progress')).status, 200);

    const exportOn = await call(first.base, 'PUT', '/api/plugins/export-book/enabled', { enabled: true });
    assert.equal(exportOn.json.plugin.active, true);
    const offAgain = await call(first.base, 'PUT', '/api/plugins/export-book/enabled', { enabled: false });
    assert.equal(offAgain.json.plugin.active, false);

    // 配置在重启后仍然有效；复用同一数据目录，不清理。
    await first.app.close();
    second = await createApplication({ dataDir: first.dataDir, logger: { error() {}, warn() {}, log() {}, info() {} }, authMode: 'local' });
    const listed = second.pluginHost.getPlugins();
    assert.equal(listed.find((plugin) => plugin.id === 'export-book').enabled, false);
    assert.equal(listed.find((plugin) => plugin.id === 'daily-goal').enabled, true);
    await second.close();
    second = null;
  } finally {
    if (second) await second.close();
    await first.close();
  }
});
