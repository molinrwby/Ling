import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApplication } from '../src/application.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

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

test('灵感收集箱模板：加载、界面资源、接口、存储、启停与删除书籍清理', async () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ling-template-test-'));
  const dataDir = path.join(rootDir, 'data');
  const pluginsDir = path.join(rootDir, 'plugins');
  fs.mkdirSync(pluginsDir, { recursive: true });
  fs.cpSync(
    path.join(projectRoot, 'plugin-template', 'inspiration-inbox'),
    path.join(pluginsDir, 'inspiration-inbox'),
    { recursive: true }
  );
  const quietLogger = { error() {}, warn() {}, log() {}, info() {} };
  const app = await createApplication({ dataDir, pluginsDir, logger: quietLogger, authMode: 'local' });
  const address = await app.listen(0, '127.0.0.1');
  const base = address.url;

  try {
    // 1. 只放模板这一个插件，确认没有依赖内置插件即可独立加载。
    const listed = await call(base, 'GET', '/api/plugins');
    assert.equal(listed.status, 200);
    assert.equal(listed.json.plugins.length, 1);
    const plugin = listed.json.plugins[0];
    assert.equal(plugin.id, 'inspiration-inbox');
    assert.deepEqual(plugin.tags, ['灵感素材']);
    assert.equal(plugin.enabled, true);
    assert.equal(plugin.active, true);
    assert.equal(plugin.error, null);
    assert.equal(plugin.capabilities.server, true);
    assert.equal(plugin.capabilities.client, true);
    assert.deepEqual(plugin.capabilities.routes, [
      'GET /items',
      'POST /items',
      'DELETE /items/:bookId/:itemId'
    ]);
    assert.deepEqual(plugin.capabilities.events, ['book.deleted']);
    assert.match(plugin.clientUrl, /^\/plugin-assets\/inspiration-inbox\/client\.js/);
    assert.equal(plugin.styles.length, 1);

    // 2. 浏览器端入口和样式可访问，清单要求的三个文件都能取到。
    const clientAsset = await call(base, 'GET', plugin.clientUrl);
    assert.equal(clientAsset.status, 200);
    assert.match(clientAsset.text, /export function activate\(ctx\)/);
    assert.match(clientAsset.text, /ctx\.api\.post\('\/items'/);
    const styleAsset = await call(base, 'GET', plugin.styles[0]);
    assert.equal(styleAsset.status, 200);
    assert.match(styleAsset.text, /\.inbox-panel/);

    // 3. 先建一本书，再通过插件接口增删查。
    const created = await call(base, 'POST', '/api/books', { title: '灵感箱测试书' });
    assert.equal(created.status, 201);
    const bookId = created.json.book.id;

    const initial = await call(base, 'GET', `/api/ext/inspiration-inbox/items?bookId=${encodeURIComponent(bookId)}`);
    assert.equal(initial.status, 200);
    assert.deepEqual(initial.json.items, []);

    const missingBook = await call(base, 'GET', '/api/ext/inspiration-inbox/items');
    assert.equal(missingBook.status, 400);
    assert.equal(missingBook.json.error.code, 'VALIDATION_ERROR');

    const invalidBook = await call(base, 'GET', '/api/ext/inspiration-inbox/items?bookId=../not-allowed');
    assert.equal(invalidBook.status, 400);

    const emptyText = await call(base, 'POST', '/api/ext/inspiration-inbox/items', { bookId, text: '   ' });
    assert.equal(emptyText.status, 400);
    assert.equal(emptyText.json.error.code, 'VALIDATION_ERROR');

    const tooLong = await call(base, 'POST', '/api/ext/inspiration-inbox/items', { bookId, text: '长'.repeat(501) });
    assert.equal(tooLong.status, 400);

    const first = await call(base, 'POST', '/api/ext/inspiration-inbox/items', {
      bookId,
      text: '  第一句灵感。\r\n第二行。  '
    });
    assert.equal(first.status, 201);
    assert.equal(first.json.item.text, '第一句灵感。\n第二行。');
    assert.equal(typeof first.json.item.id, 'string');
    assert.equal(first.json.items.length, 1);

    const second = await call(base, 'POST', '/api/ext/inspiration-inbox/items', { bookId, text: '第二条。' });
    assert.equal(second.status, 201);
    assert.equal(second.json.items.length, 2);
    assert.equal(second.json.items[0].text, '第二条。');
    assert.equal(second.json.items[1].text, '第一句灵感。\n第二行。');

    const dataFile = path.join(dataDir, 'plugin-data', 'inspiration-inbox.json');
    const stored = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
    assert.equal(stored.inbox[bookId].length, 2);

    const fetched = await call(base, 'GET', `/api/ext/inspiration-inbox/items?bookId=${encodeURIComponent(bookId)}`);
    assert.equal(fetched.status, 200);
    assert.equal(fetched.json.items.length, 2);

    // 4. 停用后接口与资源都不可用；启用后数据仍在，证明 storage 与启停生命周期正常。
    const disabled = await call(base, 'PUT', '/api/plugins/inspiration-inbox/enabled', { enabled: false });
    assert.equal(disabled.status, 200);
    assert.equal(disabled.json.plugin.active, false);
    assert.equal(disabled.json.plugin.clientUrl, null);
    const disabledRoute = await call(base, 'GET', `/api/ext/inspiration-inbox/items?bookId=${encodeURIComponent(bookId)}`);
    assert.equal(disabledRoute.status, 404);
    const disabledAsset = await call(base, 'GET', '/plugin-assets/inspiration-inbox/client.js');
    assert.equal(disabledAsset.status, 404);

    const enabled = await call(base, 'PUT', '/api/plugins/inspiration-inbox/enabled', { enabled: true });
    assert.equal(enabled.status, 200);
    assert.equal(enabled.json.plugin.active, true);
    assert.equal(enabled.json.plugin.error, null);
    const afterEnable = await call(base, 'GET', `/api/ext/inspiration-inbox/items?bookId=${encodeURIComponent(bookId)}`);
    assert.equal(afterEnable.status, 200);
    assert.equal(afterEnable.json.items.length, 2);

    // 5. 删除一条不存在的灵感返回 404；删除存在的成功并刷新列表。
    const notFound = await call(base, 'DELETE', `/api/ext/inspiration-inbox/items/${encodeURIComponent(bookId)}/missing`);
    assert.equal(notFound.status, 404);
    assert.equal(notFound.json.error.code, 'NOT_FOUND');

    const targetId = afterEnable.json.items[0].id;
    const removed = await call(base, 'DELETE', `/api/ext/inspiration-inbox/items/${encodeURIComponent(bookId)}/${encodeURIComponent(targetId)}`);
    assert.equal(removed.status, 200);
    assert.equal(removed.json.ok, true);
    assert.equal(removed.json.items.length, 1);
    assert.equal(removed.json.items[0].text, '第一句灵感。\n第二行。');

    // 6. 删除书会触发 book.deleted 事件，插件的清理函数/事件处理器把这本书的灵感一并删掉，其他书数据不受影响。
    const otherBook = await call(base, 'POST', '/api/books', { title: '另一本书' });
    const otherBookId = otherBook.json.book.id;
    const otherItem = await call(base, 'POST', '/api/ext/inspiration-inbox/items', { bookId: otherBookId, text: '另一本书的灵感。' });
    assert.equal(otherItem.status, 201);

    const deletedBook = await call(base, 'DELETE', `/api/books/${encodeURIComponent(bookId)}`);
    assert.equal(deletedBook.status, 200);
    const inboxAfterDelete = JSON.parse(fs.readFileSync(dataFile, 'utf8')).inbox;
    assert.equal(Object.prototype.hasOwnProperty.call(inboxAfterDelete, bookId), false);
    assert.equal(inboxAfterDelete[otherBookId].length, 1);

    const remainingBook = await call(base, 'GET', `/api/ext/inspiration-inbox/items?bookId=${encodeURIComponent(otherBookId)}`);
    assert.equal(remainingBook.status, 200);
    assert.equal(remainingBook.json.items.length, 1);
    assert.equal(remainingBook.json.items[0].text, '另一本书的灵感。');
  } finally {
    await app.close();
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
});
