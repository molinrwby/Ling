import { randomUUID } from 'node:crypto';

const MAX_CARDS = 500;
const MAX_FIELDS = 40;
const MAX_TEXT = 4000;
const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,120}$/.test(value);
const text = (value, max = 160) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const fail = (res, status, code, message) => { res.statusCode = status; return { error: { code, message } }; };
const clone = value => structuredClone(value);

const builtin = {
  id: 'character-default', name: '通用人物卡', fields: [
    { id: 'identity', label: '身份', type: 'text', group: '基础信息' },
    { id: 'appearance', label: '外貌', type: 'longtext', group: '基础信息' },
    { id: 'personality', label: '性格', type: 'longtext', group: '性格与动机' },
    { id: 'goal', label: '目标', type: 'longtext', group: '性格与动机' },
    { id: 'secret', label: '秘密', type: 'longtext', group: '剧情信息' }
  ]
};

function readState(storage) {
  const state = storage.get('characterState', {});
  if (!state || typeof state !== 'object' || Array.isArray(state)) {
    return { templates: [builtin], cards: [], books: {}, links: {} };
  }
  const customTemplates = Array.isArray(state.templates)
    ? state.templates.filter(item => item && item.id && item.id !== builtin.id)
    : [];
  return {
    templates: [builtin, ...customTemplates].slice(0, 40),
    cards: Array.isArray(state.cards) ? state.cards : [],
    books: state.books && typeof state.books === 'object' && !Array.isArray(state.books) ? state.books : {},
    links: state.links && typeof state.links === 'object' && !Array.isArray(state.links) ? state.links : {}
  };
}
function save(storage, state) {
  const customTemplates = Array.isArray(state.templates)
    ? state.templates.filter(item => item && item.id && item.id !== builtin.id)
    : [];
  storage.set('characterState', {
    templates: customTemplates.slice(0, 39),
    cards: Array.isArray(state.cards) ? state.cards : [],
    books: state.books && typeof state.books === 'object' ? state.books : {},
    links: state.links && typeof state.links === 'object' ? state.links : {}
  });
}
function sanitizeValues(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return Object.fromEntries(Object.entries(raw).slice(0, MAX_FIELDS).map(([key, value]) => [key, text(String(value ?? ''), MAX_TEXT)]));
}
function sanitizeList(raw, maxLen, maxItems) {
  return Array.isArray(raw) ? raw.map(item => text(item, maxLen)).filter(Boolean).slice(0, maxItems) : [];
}
function normalizeFields(fields) {
  if (!Array.isArray(fields) || !fields.length || fields.length > MAX_FIELDS) return null;
  const result = [];
  for (const field of fields) {
    const id = text(field?.id, 60).replace(/[^A-Za-z0-9_-]/g, '-');
    const label = text(field?.label, 80);
    const type = ['text', 'longtext', 'select', 'tags'].includes(field?.type) ? field.type : 'text';
    if (!id || !label || result.some(item => item.id === id)) return null;
    result.push({ id, label, type, group: text(field.group, 80) || '人物信息', options: Array.isArray(field.options) ? field.options.map(item => text(item, 80)).filter(Boolean).slice(0, 30) : [] });
  }
  return result;
}
function cardView(card) { const { values = {}, ...rest } = card; return { ...rest, values: clone(values) }; }

export function activate(ctx) {
  const state = () => readState(ctx.storage);
  const write = value => save(ctx.storage, value);
  const bookCards = (data, bookId) => Array.isArray(data.books[bookId]) ? data.books[bookId] : [];
  ctx.route('GET', '/state', ({ query }) => {
    const data = state(); const bookId = validId(query?.bookId) ? query.bookId : null;
    return { templates: data.templates, cardbook: data.cards.map(cardView), bookCards: bookId ? bookCards(data, bookId).map(cardView) : [] };
  });
  ctx.route('POST', '/templates', ({ body, res }) => {
    const fields = normalizeFields(body?.fields);
    const name = text(body?.name, 80);
    if (!name || !fields) return fail(res, 400, 'VALIDATION_ERROR', '模板名称或字段格式无效。');
    const data = state(); const template = { id: randomUUID(), name, fields };
    data.templates.push(template); write(data); res.statusCode = 201; return { template };
  });
  ctx.route('DELETE', '/templates/:id', ({ params, res }) => {
    if (params.id === builtin.id) return fail(res, 409, 'BUILTIN_TEMPLATE', '内置模板不能删除。');
    const data = state(); const next = data.templates.filter(item => item.id !== params.id);
    if (next.length === data.templates.length) return fail(res, 404, 'NOT_FOUND', '模板不存在。');
    data.templates = next; write(data); return { ok: true };
  });
  ctx.route('POST', '/cards', ({ body, res }) => {
    const data = state(); const template = data.templates.find(item => item.id === body?.templateId) || builtin;
    const title = text(body?.title, 120);
    if (!title) return fail(res, 400, 'VALIDATION_ERROR', '请填写人物名称。');
    if (data.cards.length >= MAX_CARDS) return fail(res, 409, 'LIMIT_REACHED', '人物卡册已达到 500 张上限。');
    const now = new Date().toISOString();
    const card = { id: randomUUID(), title, aliases: sanitizeList(body?.aliases, 80, 20), templateId: template.id, values: sanitizeValues(body?.values), tags: sanitizeList(body?.tags, 40, 20), createdAt: now, updatedAt: now };
    data.cards.unshift(card); write(data); res.statusCode = 201; return { card: cardView(card) };
  });
  ctx.route('GET', '/cards', () => ({ cards: state().cards.map(cardView) }));
  ctx.route('PATCH', '/cards/:id', ({ params, body, res }) => {
    const data = state(); const card = data.cards.find(item => item.id === params.id);
    if (!card) return fail(res, 404, 'NOT_FOUND', '人物卡不存在。');
    if (body?.title !== undefined) card.title = text(body.title, 120) || card.title;
    if (Array.isArray(body?.aliases)) card.aliases = sanitizeList(body.aliases, 80, 20);
    if (body?.values && typeof body.values === 'object') card.values = sanitizeValues(body.values);
    if (Array.isArray(body?.tags)) card.tags = sanitizeList(body.tags, 40, 20);
    card.updatedAt = new Date().toISOString(); write(data); return { card: cardView(card) };
  });
  ctx.route('DELETE', '/cards/:id', ({ params, res }) => {
    const data = state(); const next = data.cards.filter(item => item.id !== params.id);
    if (next.length === data.cards.length) return fail(res, 404, 'NOT_FOUND', '人物卡不存在。');
    data.cards = next; write(data); return { ok: true };
  });
  ctx.route('POST', '/books/:bookId/cards', ({ params, body, res }) => {
    if (!validId(params.bookId)) return fail(res, 400, 'VALIDATION_ERROR', '书籍 ID 无效。');
    const data = state(); const list = bookCards(data, params.bookId);
    const title = text(body?.title, 120);
    if (!title) return fail(res, 400, 'VALIDATION_ERROR', '请填写人物名称。');
    if (list.length >= MAX_CARDS) return fail(res, 409, 'LIMIT_REACHED', '当前作品人物卡已达到 500 张上限。');
    const template = data.templates.find(item => item.id === body?.templateId) || builtin;
    const now = new Date().toISOString();
    const card = { id: randomUUID(), title, aliases: sanitizeList(body?.aliases, 80, 20), templateId: template.id, values: sanitizeValues(body?.values), tags: sanitizeList(body?.tags, 40, 20), createdAt: now, updatedAt: now };
    data.books[params.bookId] = [card, ...list];
    write(data); res.statusCode = 201; return { card: cardView(card) };
  });
  ctx.route('POST', '/books/:bookId/cards/:cardId', ({ params, res }) => {
    if (!validId(params.bookId)) return fail(res, 400, 'VALIDATION_ERROR', '书籍 ID 无效。');
    const data = state(); const source = data.cards.find(item => item.id === params.cardId);
    if (!source) return fail(res, 404, 'NOT_FOUND', '人物卡不存在。');
    const card = { ...clone(source), id: randomUUID(), sourceCardId: source.id, updatedAt: new Date().toISOString() };
    data.books[params.bookId] = [card, ...bookCards(data, params.bookId).filter(item => item.sourceCardId !== source.id)];
    write(data); res.statusCode = 201; return { card: cardView(card) };
  });
  ctx.route('GET', '/books/:bookId/cards', ({ params }) => ({ cards: bookCards(state(), params.bookId).map(cardView) }));
  ctx.route('PATCH', '/books/:bookId/cards/:cardId', ({ params, body, res }) => {
    const data = state(); const card = bookCards(data, params.bookId).find(item => item.id === params.cardId);
    if (!card) return fail(res, 404, 'NOT_FOUND', '作品人物卡不存在。');
    if (body?.title !== undefined) card.title = text(body.title, 120) || card.title;
    if (Array.isArray(body?.aliases)) card.aliases = sanitizeList(body.aliases, 80, 20);
    if (body?.values && typeof body.values === 'object') card.values = sanitizeValues(body.values);
    if (Array.isArray(body?.tags)) card.tags = sanitizeList(body.tags, 40, 20);
    card.updatedAt = new Date().toISOString(); write(data); return { card: cardView(card) };
  });
  ctx.route('DELETE', '/books/:bookId/cards/:cardId', ({ params, res }) => {
    if (!validId(params.bookId)) return fail(res, 400, 'VALIDATION_ERROR', '书籍 ID 无效。');
    const data = state(); const list = bookCards(data, params.bookId);
    const next = list.filter(item => item.id !== params.cardId);
    if (next.length === list.length) return fail(res, 404, 'NOT_FOUND', '作品人物卡不存在。');
    data.books[params.bookId] = next;
    const linkKey = `${params.bookId}:links`;
    if (Array.isArray(data.links[linkKey])) {
      data.links[linkKey] = data.links[linkKey].filter(item => item.cardId !== params.cardId);
    }
    write(data); return { ok: true };
  });
  ctx.route('POST', '/links', ({ body, res }) => {
    const bookId = validId(body?.bookId) ? body.bookId : null; const cardId = validId(body?.cardId) ? body.cardId : null;
    const textValue = text(body?.text, 120); const chapterId = validId(body?.chapterId) ? body.chapterId : null;
    if (!bookId || !cardId || !textValue || !chapterId) return fail(res, 400, 'VALIDATION_ERROR', '人物关联信息不完整。');
    const data = state(); const cards = bookCards(data, bookId); if (!cards.some(card => card.id === cardId)) return fail(res, 404, 'NOT_FOUND', '作品人物卡不存在。');
    const key = `${bookId}:links`; const links = Array.isArray(data.links[key]) ? data.links[key] : [];
    const existing = links.find(item => item.cardId === cardId && item.chapterId === chapterId && item.text === textValue);
    if (existing) return { link: existing };
    const link = { id: randomUUID(), cardId, chapterId, text: textValue, createdAt: new Date().toISOString() };
    data.links[key] = [link, ...links].slice(0, 5000); write(data); return { link };
  });
  ctx.route('GET', '/links', ({ query }) => {
    const bookId = validId(query?.bookId) ? query.bookId : '';
    const chapterId = validId(query?.chapterId) ? query.chapterId : '';
    const links = readState(ctx.storage).links[`${bookId}:links`];
    return { links: Array.isArray(links) ? links.filter(item => !chapterId || item.chapterId === chapterId) : [] };
  });
}
