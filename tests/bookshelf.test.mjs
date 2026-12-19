import test from 'node:test';
import assert from 'node:assert/strict';
import { shelfIds, rememberBook } from '../public/src/bookshelf.mjs';

const books = ['a', 'b', 'c', 'd', 'e', 'f'].map(id => ({ id }));

test('书架保留有效书籍的选择顺序、去重且每层不超过四本', () => {
  const input = ['d', 'revoked', 'd', 'b', 'c', 'a', 'f'];
  assert.deepEqual(shelfIds(input, books), ['d', 'b', 'c', 'a']);
  assert.equal(input.length, 7);
  assert.deepEqual(shelfIds(null, books), []);
});

test('最近打开的书排在最前，重开不重复、挤出最旧的一本', () => {
  assert.deepEqual(rememberBook(['a', 'b', 'c', 'd'], 'e', books), ['e', 'a', 'b', 'c']);
  assert.deepEqual(rememberBook(['e', 'a', 'b', 'c'], 'b', books), ['b', 'e', 'a', 'c']);
});
