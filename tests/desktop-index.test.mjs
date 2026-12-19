import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const packaged = process.env.LING_TEST_PACKAGED_ROOT;
const source = packaged
  ? pathToFileURL(path.resolve(packaged, 'resources/app.asar.unpacked/src') + path.sep)
  : new URL('../src/', import.meta.url);
const { Store } = await import(new URL('store.mjs', source));
const { openDesktopIndex } = await import(new URL('desktop-index.mjs', source));

let DatabaseSync;
try { ({ DatabaseSync } = createRequire(import.meta.url)('node:sqlite')); }
catch (error) { if (error.code !== 'ERR_UNKNOWN_BUILTIN_MODULE') throw error; }
if (process.env.LING_REQUIRE_DESKTOP_SQLITE === '1' && !DatabaseSync) {
  throw new Error('The packaged desktop runtime must provide node:sqlite');
}

test('桌面索引被独占锁定时仍可读写正文', { skip: !DatabaseSync && '需要内置 SQLite 的运行时' }, () => {
  const scratch = path.resolve('_tmp');
  fs.mkdirSync(scratch, { recursive: true });
  const root = fs.mkdtempSync(path.join(scratch, 'desktop-index-lock-'));
  const store = new Store(root).init();
  const warnings = [];
  let locker;
  try {
    const book = store.createBook({ title: '隔离锁测试' });
    const chapter = store.createChapter(book.id, { title: '原章', content: '原正文' });
    store.catalog = openDesktopIndex(root, { warn: message => warnings.push(message) });
    assert.ok(store.catalog);
    store.getLibrary();
    locker = new DatabaseSync(path.join(root, 'catalog.sqlite'));
    locker.exec('BEGIN EXCLUSIVE');
    // Cover starting a book service while the index is already locked, not
    // just an established index connection encountering a lock later.
    const startupWarnings = [];
    const lockedStartup = new Store(root).init();
    lockedStartup.catalog = openDesktopIndex(root, { warn: message => startupWarnings.push(message) });
    try {
      assert.equal(lockedStartup.catalog, null);
      assert.equal(startupWarnings.length, 1);
      assert.equal(lockedStartup.getLibrary().books[0].chapters[0].id, chapter.id);
      assert.equal(lockedStartup.getChapter(chapter.id).content, '原正文');
    } finally { lockedStartup.catalog?.close(); }
    const changed = store.updateChapter(chapter.id, { content: '锁定时续写' });
    assert.ok(changed);
    assert.equal(store.getChapter(chapter.id).content, '锁定时续写');
    assert.equal(store.getLibrary().books[0].chapters[0].id, chapter.id);
    assert.equal(warnings.length, 1);
    locker.close();
    locker = null;
    store.catalog.close();
    const reopened = new Store(root).init();
    assert.equal(reopened.getChapter(chapter.id).content, '锁定时续写');
    const expectedLibrary = reopened.getLibrary();
    const readChapter = reopened._readChapter.bind(reopened);
    let reads = 0;
    reopened._readChapter = (...args) => { reads++; return readChapter(...args); };
    reopened.catalog = openDesktopIndex(root, { warn: message => warnings.push(message) });
    try {
      assert.ok(reopened.catalog);
      assert.deepEqual(reopened.getLibrary(), expectedLibrary);
      assert.equal(reads, 1, 'the edit made during the lock invalidates old metadata');
      assert.deepEqual(reopened.getLibrary(), expectedLibrary);
      assert.equal(reads, 1, 'subsequent reads use the refreshed index');
      assert.equal(warnings.length, 1, 'index opens without another warning');
    } finally { reopened.catalog?.close(); }
  } finally {
    locker?.close();
    store.catalog?.close();
    if (path.dirname(root) === scratch && path.basename(root).startsWith('desktop-index-lock-')) {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
    }
  }
});

test('桌面索引：大书库热读不加载正文，坏行单独重建，索引损坏不阻断写作', {skip: !DatabaseSync && '需要内置 SQLite 的运行时'}, () => {
  const scratch = path.resolve('_tmp');
  fs.mkdirSync(scratch, { recursive: true });
  const root = fs.mkdtempSync(path.join(scratch,'desktop-index-'));
  const database = path.join(root,'catalog.sqlite');
  const store = new Store(root);
  const warnings = [];
  let inspector;
  try {
    store.init();
    const book = store.createBook({title:'索引验收'});
    const content = '离线原稿。'.repeat(14000);
    const ids = Array.from({length:120}, (_,i) => store.createChapter(book.id,{ title:`草稿 ${i+1}`, docType:'plain', content }).id);
    const readChapter = store._readChapter.bind(store);
    const baseline = store.getLibrary();
    let reads = 0;
    store._readChapter = (...args) => { reads++; return readChapter(...args); };
    store.catalog = openDesktopIndex(root,{warn: message => warnings.push(message)});
    assert.ok(store.catalog);
    assert.deepEqual(store.getLibrary(),baseline);
    assert.equal(reads,120);
    reads=0;
    assert.deepEqual(store.getLibrary(),baseline);
    assert.equal(reads,0);
    inspector=new DatabaseSync(database);
    const corrupt=inspector.prepare('UPDATE chapter_meta_v1 SET meta=? WHERE id=?');
    corrupt.run(JSON.stringify({id:ids[0],wordCount:0}),ids[0]);
    corrupt.run('{',ids[1]);
    assert.deepEqual(store.getLibrary(),baseline);
    assert.equal(reads,2);
    reads=0;
    assert.deepEqual(store.getLibrary(),baseline);
    assert.equal(reads,0);
    assert.deepEqual(warnings,[]);
    inspector.close();inspector=null;
    store.catalog.close();
    fs.writeFileSync(database,'invalid SQLite only');
    store.catalog=openDesktopIndex(root,{warn: message => warnings.push(message)});
    assert.equal(store.catalog,null);
    assert.equal(warnings.length,1);
    assert.deepEqual(store.getLibrary(),baseline);
    store.updateChapter(ids[0],{title:'坏索引不影响改稿'});
    assert.equal(store.getChapter(ids[0]).title,'坏索引不影响改稿');
    assert.equal(store.getChapter(ids[0]).content,content);
  } finally {
    inspector?.close();store.catalog?.close();
    if (path.dirname(root)===scratch && path.basename(root).startsWith('desktop-index-')) fs.rmSync(root,{recursive:true,force:true,maxRetries:3});
  }
});
