import { randomUUID } from 'node:crypto';
import { renameSync } from 'node:fs';
import { mkdir, open, unlink } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { sample } from './sample.mjs';

const KEY = 'sampleCatalog';
const initial = { builtin: true, books: [] };
const MAX_UPLOAD = 100 * 1024 * 1024;
const formats = { epub: 'application/epub+zip', txt: 'text/plain; charset=utf-8', pdf: 'application/pdf' };
const builtin = { ...sample, volumes: sample.volumes.map((v, vi) => ({ ...v, chapters: v.chapters.map((c, ci) => ({ ...c, id: `${vi}-${ci}` })) })) };
const admin = actor => ['owner', 'steward', 'admin'].includes(actor?.role);
const fail = (res, status, code, message) => {
  res.statusCode = status;
  return { error: { code, message } };
};
const summary = ({ id, title, author, format, volumes, pageCount }) => ({ id, title, author, format: format.toUpperCase(),
  ...(pageCount ? { pageCount } : {}), volumes: (volumes || []).map(v => ({ title: v.title, chapters: v.chapters.map(({ id, title }) => ({ id, title })) })) });
const line = (value, limit) => typeof value === 'string' && value.trim().length <= limit ? value.trim() : '';

function normalize(body) {
  const title = line(body?.title, 200);
  const format = body?.format;
  if (title && format === 'pdf') {
    if (typeof body.pdf !== 'string' || body.pdf.length > Math.ceil(4 * 1024 * 1024 / 3) * 4 ||
        !Number.isSafeInteger(body.pageCount) || body.pageCount < 1 || body.pageCount > 5000) return null;
    const bytes = Buffer.from(body.pdf, 'base64');
    if (bytes.length > 4 * 1024 * 1024 || bytes.toString('base64') !== body.pdf || bytes.subarray(0, 5).toString() !== '%PDF-') return null;
    return { id: randomUUID(), title, author: line(body.author, 160), format, pageCount: body.pageCount, pdf: body.pdf };
  }
  if (!title || !['epub', 'txt'].includes(format) || !Array.isArray(body.volumes) || body.volumes.length < 1 || body.volumes.length > 100) return null;
  let count = 0, total = 0;
  const volumes = [];
  for (const v of body.volumes) {
    if (!Array.isArray(v?.chapters) || !v.chapters.length) return null;
    const chapters = [];
    for (const c of v.chapters) {
      if (typeof c?.text !== 'string' || c.text.length > 200_000 || ++count > 5000) return null;
      total += Buffer.byteLength(c.text);
      if (total > 3 * 1024 * 1024) return null;
      chapters.push({ id: String(count), title: line(c.title, 240) || `第 ${count} 章`, text: c.text });
    }
    volumes.push({ title: line(v.title, 200), chapters });
  }
  return { id: randomUUID(), title, author: line(body.author, 160), format, volumes };
}

export function activate(ctx) {
  const read = s => s.get(KEY, initial);
  const visible = catalog => [...(catalog.builtin ? [builtin] : []), ...catalog.books];
  const shelfList = (storage, offers) => [...visible(read(storage)).map(summary),
    ...offers.filter(offer => offer.listed).map(({ id, title, author }) => ({ id, title, author, format: 'DRAFT' }))];
  ctx.registerReadingShelf?.({ list: shelfList, get: (storage, offers, id) => shelfList(storage, offers).find(book => book.id === id) });
  const manage = (method, route, handler, options) => ctx.route(method, route, async input => {
    try {
      return admin(input.actor) ? await handler(input) : fail(input.res, 403, 'FORBIDDEN', '只有书房管理员能管理推荐书架。');
    } finally {
      if (options?.streamBody && !input.req.complete) input.req.resume();
    }
  }, options);
  const fileFor = (id, format) => path.join(ctx.filesDir, `${id}.${format}`);
  const removeFile = async file => {
    try { await unlink(file); }
    catch (error) { if (error.code !== 'ENOENT') ctx.log('推荐书架文件清理失败', file, error.code); }
  };

  ctx.route('GET', '/samples', ({ sharedStorage }) => ({ books: visible(read(sharedStorage)).filter(book => book.format !== 'pdf').map(summary) }));
  ctx.route('GET', '/recommendation-shelf', ({ sharedStorage, readingBooks }) => ({ books: shelfList(sharedStorage, readingBooks.offers()) }));
  ctx.route('GET', '/samples/:sampleId', ({ sharedStorage, readingBooks, params, res }) => {
    const book = visible(read(sharedStorage)).find(b => b.id === params.sampleId);
    if (book) return { book: { ...summary(book), ...(book.pdf ? { pdf: book.pdf } : {}), ...(book.uploaded ? { uploaded: true } : {}) } };
    const offer = readingBooks.offers().find(item => item.id === params.sampleId && item.listed);
    const draft = offer && readingBooks.owned(offer.bookId, offer.ownerId);
    return draft ? { book: { ...summary(draft), id: offer.id } } : fail(res, 404, 'NOT_FOUND', '这本书已下架。');
  });
  ctx.route('GET', '/samples/:sampleId/file', async ({ sharedStorage, params, query, res }) => {
    const book = read(sharedStorage).books.find(item => item.id === params.sampleId && item.uploaded);
    if (!book) return fail(res, 404, 'NOT_FOUND', '书籍已下架。');
    let file;
    try {
      file = await open(fileFor(book.id, book.format), 'r');
      const { size } = await file.stat();
      if (query.offset !== undefined) {
        const offset = Number(query.offset);
        if (!Number.isSafeInteger(offset) || offset < 0 || offset >= size) {
          return fail(res, 400, 'VALIDATION_ERROR', '文件读取位置无效。');
        }
        const buffer = Buffer.alloc(Math.min(size - offset, 4 * 1024 * 1024));
        const { bytesRead } = await file.read(buffer, 0, buffer.length, offset);
        return { bytes: buffer.subarray(0, bytesRead).toString('base64'), size };
      }
      res.setHeader('Content-Type', formats[book.format]);
      res.setHeader('Content-Length', size);
      res.setHeader('Content-Disposition', 'attachment');
      await pipeline(file.createReadStream(), res);
    } catch (error) {
      if (error.code === 'ENOENT' && !res.headersSent) return fail(res, 404, 'NOT_FOUND', '书籍文件已不存在。');
      if (!res.destroyed) throw error;
    } finally { await file?.close(); }
  });
  ctx.route('GET', '/samples/:sampleId/chapters/:chapterId', ({ sharedStorage, readingBooks, params, res }) => {
    const book = visible(read(sharedStorage)).find(b => b.id === params.sampleId);
    const chapter = book?.volumes?.flatMap(v => v.chapters).find(c => c.id === params.chapterId);
    if (chapter) return { text: chapter.text };
    const offer = readingBooks.offers().find(item => item.id === params.sampleId && item.listed);
    const text = offer ? readingBooks.chapter(offer.bookId, offer.ownerId, params.chapterId) : null;
    return text !== null ? { text } : fail(res, 404, 'NOT_FOUND', '书籍或章节已下架。');
  });
  ctx.route('GET', '/manuscript-offers', ({ actor, readingBooks }) => {
    const own = new Map(readingBooks.offers().filter(offer => offer.ownerId === actor.id).map(offer => [offer.bookId, offer]));
    return { books: readingBooks.listOwn().map(({ id, title }) => ({ id, title, offer: own.get(id) || null })) };
  });
  ctx.route('PUT', '/manuscript-offers/:sourceId', ({ readingBooks, actor, body, params, res }) => {
    if (typeof body?.enabled !== 'boolean') return fail(res, 400, 'VALIDATION_ERROR', '请选择是否授权推荐。');
    const draft = readingBooks.owned(params.sourceId);
    if (!draft) return fail(res, 404, 'NOT_FOUND', '找不到你拥有的这本书稿。');
    const prior = readingBooks.offers().find(item => item.bookId === draft.id && item.ownerId === actor.id);
    if (body.enabled && !draft.volumes.length) return fail(res, 400, 'VALIDATION_ERROR', '书稿至少需要一章。');
    if (!body.enabled || !prior) readingBooks.setOffer(draft.id, body.enabled ? { id: randomUUID(), listed: false } : null);
    return { ok: true };
  });
  manage('GET', '/sample-settings', ({ sharedStorage, readingBooks }) => {
    const catalog = read(sharedStorage);
    return { builtin: catalog.builtin, books: catalog.books.map(({ id, title }) => ({ id, title })),
      offers: readingBooks.offers().map(({ id, title, author, listed }) => ({ id, title, author, listed })) };
  });
  manage('PUT', '/sample-settings/manuscripts/:offerId', ({ readingBooks, body, params, res }) => {
    if (typeof body?.listed !== 'boolean') return fail(res, 400, 'VALIDATION_ERROR', '请选择是否上架。');
    return readingBooks.review(params.offerId, body.listed) ? { ok: true } : fail(res, 404, 'NOT_FOUND', '书主已撤回授权。');
  });
  manage('PUT', '/sample-settings/builtin', ({ sharedStorage, body, res }) => {
    if (typeof body?.enabled !== 'boolean') return fail(res, 400, 'VALIDATION_ERROR', '请提供有效的显示设置。');
    sharedStorage.update(KEY, catalog => ({ ...catalog, builtin: body.enabled }), initial);
    return { builtin: body.enabled };
  });
  manage('POST', '/sample-settings/books', ({ sharedStorage, body, res }) => {
    const book = normalize(body);
    if (!book) return fail(res, 400, 'VALIDATION_ERROR', '请上传正文不超过 3 MiB 的 TXT / EPUB，或不超过 4 MiB 的 PDF。');
    if (read(sharedStorage).books.length >= 8) return fail(res, 409, 'LIMIT_REACHED', '最多可发布 8 本自选样书，请先下架一本。');
    sharedStorage.update(KEY, catalog => ({ ...catalog, books: [...catalog.books, book] }), initial);
    res.statusCode = 201;
    return { id: book.id, title: book.title };
  });
  manage('POST', '/sample-settings/upload', async input => {
    const { req, res, query } = input;
    const format = query.format;
    const title = line(query.title, 200);
    if (!title || !Object.hasOwn(formats, format) || req.headers['content-type'] !== 'application/octet-stream') {
      return fail(res, 400, 'VALIDATION_ERROR', '请选择有效的 TXT、EPUB 或 PDF。');
    }
    const tooLarge = () => fail(res, 413, 'PAYLOAD_TOO_LARGE', '每本推荐书籍最多 100 MiB。');
    if (Number(req.headers['content-length']) > MAX_UPLOAD) return tooLarge();
    const full = () => read(input.sharedStorage).books.length >= 8;
    const limit = () => fail(res, 409, 'LIMIT_REACHED', '最多可发布 8 本上传书籍，请先下架一本。');
    if (full()) return limit();
    const pageCount = Number(query.pages);
    const book = { id: randomUUID(), title, author: line(query.author, 160), format, uploaded: true, volumes: [],
      ...(format === 'pdf' && Number.isInteger(pageCount) && pageCount > 0 && pageCount <= 10_000 ? { pageCount } : {}) };
    const target = fileFor(book.id, format);
    const temporary = target + '.part';
    await mkdir(ctx.filesDir, { recursive: true, mode: 0o700 });
    let committed = false;
    try {
      const file = await open(temporary, 'wx', 0o600);
      let size = 0;
      const header = Buffer.alloc(5);
      try {
        for await (const chunk of req.iterator({ destroyOnReturn: false })) {
          if (size < header.length) chunk.copy(header, size, 0, header.length - size);
          size += chunk.length;
          if (size > MAX_UPLOAD) return tooLarge();
          await file.writeFile(chunk);
        }
      } finally { await file.close(); }
      if (!size || (format === 'pdf' && header.toString() !== '%PDF-') ||
          (format === 'epub' && header.readUInt32LE(0) !== 0x04034b50)) {
        return fail(res, 400, 'VALIDATION_ERROR', '文件内容与所选格式不匹配。');
      }
      if (!input.currentActor) return fail(res, 401, 'UNAUTHORIZED', '请重新登录后上传。');
      if (!admin(input.currentActor)) return fail(res, 403, 'FORBIDDEN', '只有书房管理员能上传。');
      if (full()) return limit();
      renameSync(temporary, target);
      input.sharedStorage.update(KEY, catalog => ({ ...catalog, books: [...catalog.books, book] }), initial);
      committed = true;
      res.statusCode = 201;
      return { id: book.id, title };
    } finally {
      if (!committed) await Promise.all([removeFile(temporary), removeFile(target)]);
    }
  }, { streamBody: true });
  manage('DELETE', '/sample-settings/books/:sampleId', async ({ sharedStorage, params, res }) => {
    const book = read(sharedStorage).books.find(b => b.id === params.sampleId);
    if (!book) return fail(res, 404, 'NOT_FOUND', '书籍不存在或已下架。');
    sharedStorage.update(KEY, catalog => ({ ...catalog, books: catalog.books.filter(b => b.id !== params.sampleId) }), initial);
    if (book.uploaded) await removeFile(fileFor(book.id, book.format));
    return { removed: true };
  });
}
