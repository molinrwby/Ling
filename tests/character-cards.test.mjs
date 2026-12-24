import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { createApplication } from '../src/application.mjs';

test('人物设定册支持自定义模板、人物卡册、作品复制和正文关联', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ling-character-cards-'));
  const app = await createApplication({ dataDir: path.join(root, 'data'), authMode: 'local', backupIntervalMs: 0, logger: { info() {}, warn() {}, error() {} } });
  t.after(async () => { await app.close(); await rm(root, { recursive: true, force: true }); });
  const { url } = await app.listen(0, '127.0.0.1');
  const base = '/api/ext/character-cards';
  const call = async (method, route, body) => {
    const response = await fetch(url + route, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body && JSON.stringify(body) });
    const text = await response.text();
    assert.ok(response.ok, `${method} ${route}: ${text}`);
    return text ? JSON.parse(text) : null;
  };
  const template = await call('POST', base + '/templates', { name: '侦探', fields: [{ id: 'clue', label: '关键线索', type: 'longtext' }] });
  const card = await call('POST', base + '/cards', { title: '林雾', templateId: template.template.id });
  await call('PATCH', base + '/cards/' + card.card.id, { values: { clue: '一枚旧钥匙' }, aliases: ['小林'] });
  const book = await call('POST', '/api/books', { title: '雾港' });
  await call('POST', base + '/books/' + book.book.id + '/cards/' + card.card.id);
  const bookCards = await call('GET', base + '/books/' + book.book.id + '/cards');
  assert.equal(bookCards.cards[0].title, '林雾');
  const chapter = await call('POST', '/api/books/' + book.book.id + '/chapters', { title: '第一章', content: '林雾走进港口。' });
  const link = await call('POST', base + '/links', { bookId: book.book.id, cardId: bookCards.cards[0].id, chapterId: chapter.chapter.id, text: '林雾' });
  assert.equal(link.link.text, '林雾');
  const state = await call('GET', base + '/state?bookId=' + book.book.id);
  assert.equal(state.cardbook[0].title, '林雾');
  assert.equal(state.bookCards[0].values.clue, '一枚旧钥匙');
});
