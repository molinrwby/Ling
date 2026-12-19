import { randomUUID } from 'node:crypto';
import { sample } from './sample.mjs';

const KEY = 'sampleCatalog';
const initial = { builtin: true, books: [] };
const builtin = { ...sample, volumes: sample.volumes.map((v, vi) => ({ ...v, chapters: v.chapters.map((c, ci) => ({ ...c, id: `${vi}-${ci}` })) })) };
const admin = actor => actor?.role === 'owner' || actor?.role === 'admin';
const fail = (res, status, code, message) => {
  res.statusCode = status;
  return { error: { code, message } };
};
const summary = ({ id, title, author, format, volumes }) => ({ id, title, author, format: format.toUpperCase(), volumes: volumes.map(v => ({ title: v.title, chapters: v.chapters.map(({ id, title }) => ({ id, title })) })) });
const line = (value, limit) => typeof value === 'string' && value.trim().length <= limit ? value.trim() : '';

function normalize(body) {
  const title = line(body?.title, 200);
  const format = body?.format;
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
  const manage = (method, path, handler) => ctx.route(method, path, input => admin(input.actor)
    ? handler(input) : fail(input.res, 403, 'FORBIDDEN', '只有书房管理员能管理样书。'));

  ctx.route('GET', '/samples', ({ sharedStorage }) => ({ books: visible(read(sharedStorage)).map(summary) }));
  ctx.route('GET', '/samples/:sampleId/chapters/:chapterId', ({ sharedStorage, params, res }) => {
    const book = visible(read(sharedStorage)).find(b => b.id === params.sampleId);
    const chapter = book?.volumes.flatMap(v => v.chapters).find(c => c.id === params.chapterId);
    return chapter ? { text: chapter.text } : fail(res, 404, 'NOT_FOUND', '样书或章节已下架。');
  });
  manage('GET', '/sample-settings', ({ sharedStorage }) => {
    const catalog = read(sharedStorage);
    return { builtin: catalog.builtin, books: catalog.books.map(({ id, title }) => ({ id, title })) };
  });
  manage('PUT', '/sample-settings/builtin', ({ sharedStorage, body, res }) => {
    if (typeof body?.enabled !== 'boolean') return fail(res, 400, 'VALIDATION_ERROR', '请提供有效的显示设置。');
    sharedStorage.update(KEY, catalog => ({ ...catalog, builtin: body.enabled }), initial);
    return { builtin: body.enabled };
  });
  manage('POST', '/sample-settings/books', ({ sharedStorage, body, res }) => {
    const book = normalize(body);
    if (!book) return fail(res, 400, 'VALIDATION_ERROR', '样书格式或内容超限：限 TXT / EPUB，最多 5,000 章、正文 3 MiB。');
    if (read(sharedStorage).books.length >= 8) return fail(res, 409, 'LIMIT_REACHED', '最多可发布 8 本自选样书，请先下架一本。');
    sharedStorage.update(KEY, catalog => ({ ...catalog, books: [...catalog.books, book] }), initial);
    res.statusCode = 201;
    return { id: book.id, title: book.title };
  });
  manage('DELETE', '/sample-settings/books/:sampleId', ({ sharedStorage, params, res }) => {
    if (!read(sharedStorage).books.some(b => b.id === params.sampleId)) return fail(res, 404, 'NOT_FOUND', '样书不存在或已下架。');
    sharedStorage.update(KEY, catalog => ({ ...catalog, books: catalog.books.filter(b => b.id !== params.sampleId) }), initial);
    return { removed: true };
  });
}
