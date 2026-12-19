import { randomUUID } from 'node:crypto';

/**
 * 灵感收集箱 · 服务端示例
 *
 * 演示三件事：
 * 1. ctx.route：提供插件自己的 HTTP 接口（最终地址是 /api/ext/inspiration-inbox/items）；
 * 2. ctx.storage：把数据持久化到 data/plugin-data/<插件 id>.json；
 * 3. ctx.on：监听核心写作事件，例如书籍被删除时顺手清理它的灵感。
 */

const MAX_ITEMS = 200;
const MAX_TEXT_LENGTH = 500;

function fail(res, status, code, message) {
  res.statusCode = status;
  return { error: { code, message } };
}

function normalizeBookId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,120}$/.test(value) ? value : null;
}

function normalizeText(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/\r\n?/g, '\n').trim();
}

export function activate(ctx) {
  function maxItems() {
    const configured = Number(ctx.settings?.get?.('maxItems', MAX_ITEMS));
    return Number.isFinite(configured) ? Math.max(10, Math.min(500, Math.floor(configured))) : MAX_ITEMS;
  }

  function readInbox() {
    const value = ctx.storage.get('inbox', {});
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  }

  function itemsFor(bookId) {
    const items = readInbox()[bookId];
    return Array.isArray(items) ? items : [];
  }

  function saveItems(bookId, items) {
    const inbox = readInbox();
    if (items.length) inbox[bookId] = items;
    else delete inbox[bookId];
    ctx.storage.set('inbox', inbox);
  }

  // GET /api/ext/inspiration-inbox/items?bookId=bk_xxx
  ctx.route('GET', '/items', async ({ query, res }) => {
    const bookId = normalizeBookId(query && query.bookId);
    if (!bookId) return fail(res, 400, 'VALIDATION_ERROR', '缺少有效的书籍 ID。');
    return { items: itemsFor(bookId) };
  });

  // POST /api/ext/inspiration-inbox/items  { bookId, text }
  ctx.route('POST', '/items', async ({ body, res }) => {
    const bookId = normalizeBookId(body && body.bookId);
    if (!bookId) return fail(res, 400, 'VALIDATION_ERROR', '缺少有效的书籍 ID。');
    const text = normalizeText(body && body.text);
    if (!text) return fail(res, 400, 'VALIDATION_ERROR', '写点什么再收进来吧。');
    if (Array.from(text).length > MAX_TEXT_LENGTH) {
      return fail(res, 400, 'VALIDATION_ERROR', `一条灵感最多 ${MAX_TEXT_LENGTH} 个字符。`);
    }

    const items = itemsFor(bookId);
    const limit = maxItems();
    if (items.length >= limit) {
      return fail(res, 400, 'INBOX_FULL', `这一本书的灵感箱已经收满 ${limit} 条，先删掉一些或在插件设置里调高上限吧。`);
    }

    const item = { id: randomUUID(), text, createdAt: new Date().toISOString() };
    items.unshift(item);
    saveItems(bookId, items);
    res.statusCode = 201;
    return { item, items };
  });

  // DELETE /api/ext/inspiration-inbox/items/:bookId/:itemId
  // 注意：参数名使用带明确含义的 :bookId，而不是直接复用 :id。
  ctx.route('DELETE', '/items/:bookId/:itemId', async ({ params, res }) => {
    const bookId = normalizeBookId(params.bookId);
    if (!bookId) return fail(res, 400, 'VALIDATION_ERROR', '缺少有效的书籍 ID。');
    const items = itemsFor(bookId);
    const next = items.filter((item) => item && item.id !== params.itemId);
    if (next.length === items.length) return fail(res, 404, 'NOT_FOUND', '没有找到这条灵感。');
    saveItems(bookId, next);
    return { ok: true, items: next };
  });

  // 书籍被删除后，不留下它的灵感数据（插件侧清理）。
  ctx.on('book.deleted', async ({ book }) => {
    if (!book || !book.id) return;
    const inbox = readInbox();
    if (!Object.prototype.hasOwnProperty.call(inbox, book.id)) return;
    delete inbox[book.id];
    ctx.storage.set('inbox', inbox);
  });
}
