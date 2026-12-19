import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { listSnapshots, publishSnapshot, publishIncremental, readSnapshot } from '../public/src/snapshot-sync.mjs';

const chapter = (content, docType = 'plain') => ({ title: '测试章节', content, docType });

function makeDirectory() {
  const files = new Map();
  const directory = {
    values: () => files.values(),
    async getFileHandle(name, {create} = {}) {
      if (!files.has(name)) {
        if (!create) throw new DOMException('missing', 'NotFoundError');
        files.set(name, { name, kind:'file', getFile() {return new Blob([this.text]);},
          createWritable() {return { write: text => this.text = text, close() {} };} });
      }
      return files.get(name);
    }
  };
  return directory;
}

test('快照列表跳过摘要匹配但章节结构无效的索引', async () => {
  const directory = makeDirectory();
  const payload = chapters => ({format:'ling-library-export', version:2, books:[{title:'测试书', chapters}]});
  async function addManifest(prefix, data) {
    const hash = createHash('sha256').update(JSON.stringify(data.books)).digest('hex');
    const handle = await directory.getFileHandle(`${prefix}${hash}.json`, {create:true});
    handle.text = JSON.stringify(data);
    return handle;
  }
  const invalidIndex = await addManifest('ling-index-', payload(['not-a-hash']));
  const invalidBook = await addManifest('ling-', payload([{content:null}]));
  const tooMany = await addManifest('ling-index-', payload(Array(5001).fill('a'.repeat(64))));
  await publishSnapshot(directory, payload([chapter('正常正文')]));
  const {rows, skipped} = await listSnapshots(directory);
  assert.equal(rows.length, 1);
  assert.equal(skipped, 3);
  assert.deepEqual(await readSnapshot(rows[0].handle), payload([chapter('正常正文')]));
  await assert.rejects(readSnapshot(invalidIndex, directory), /无效的章节索引/);
  await assert.rejects(readSnapshot(invalidBook), /无效章节/);
  await assert.rejects(readSnapshot(tooMany, directory), /章节数超过 5000/);
});

test('增量分片即使摘要匹配，也必须符合服务端章节格式', async () => {
  const directory = makeDirectory();
  const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const malformed = { ...chapter('正文'), docType: 'unknown' };
  const partHash = hash(malformed);
  const archive = { format: 'ling-library-export', version: 2, books: [{ title: '测试书', chapters: [partHash] }] };
  const part = await directory.getFileHandle(`ling-part-${partHash}.json`, { create: true });
  part.text = JSON.stringify(malformed);
  const manifest = await directory.getFileHandle(`ling-index-${hash(archive.books)}.json`, { create: true });
  manifest.text = JSON.stringify(archive);
  assert.equal((await listSnapshots(directory)).rows.length, 1);
  await assert.rejects(readSnapshot(manifest, directory), /第 1 章格式无效/);
  const empty = makeDirectory();
  for (const invalid of [malformed, { content: '缺少标题', docType: 'plain' }, { ...chapter('正文'), tags: '标签' }]) {
    await assert.rejects(publishIncremental(empty, { ...archive, books: [{ title: '测试书', chapters: [invalid] }] }), /无效章节/);
  }
  assert.deepEqual([...empty.values()], []);
});

test('快照目录：相同内容去重、不同版本并存、损坏不覆盖', async () => {
  const directory = makeDirectory();
  const data = {format:'ling-library-export',version:2,books:[{title:'秋',chapters:[chapter('初稿')]}]};
  assert.equal(await publishSnapshot(directory,data),true);
  assert.equal(await publishSnapshot(directory,{...data,exportedAt:'2026-12-17'}),false);
  const changed = structuredClone(data);
  changed.books[0].chapters[0].content = '改稿';
  await publishSnapshot(directory,changed);
  const {rows} = await listSnapshots(directory);
  assert.equal(rows.length,2);
  const h = rows[0].handle;
  assert.deepEqual(await readSnapshot(h),data);
  h.text = JSON.stringify(changed);
  assert.equal((await listSnapshots(directory)).skipped,1);
  await assert.rejects(publishSnapshot(directory,data),/校验失败/);
  assert.equal(h.text,JSON.stringify(changed));
  await assert.rejects(publishSnapshot(directory,{...data,books:data.books.concat(changed.books)}),/单书/);
});

test('增量：复用未改章节，跨目录缺件不导入，补齐后两个版本均可重组', async()=>{
  const a=makeDirectory(), b=makeDirectory();
  const original={format:'ling-library-export',version:2,books:[{title:'冬',chapters:[chapter('首章'),{...chapter('结尾','rich'),yState:'test'}]}]};
  assert.deepEqual(await publishIncremental(a,original),{added:2,reused:0,written:true});
  const next=structuredClone(original);next.books[0].chapters[0].content='修改';
  assert.deepEqual(await publishIncremental(a,next),{added:1,reused:1,written:true});
  assert.deepEqual(await publishIncremental(a,next),{added:0,reused:2,written:false});
  await publishSnapshot(a,original);
  const copy=async h=>{(await b.getFileHandle(h.name,{create:true})).text=h.text;};
  for(const h of a.values()) if(!h.name.startsWith('ling-part'))await copy(h);
  const {rows}=await listSnapshots(b);assert.equal(rows.length,3);
  await assert.rejects(readSnapshot(rows[0].handle,b),/尚未同步/);
  for(const h of a.values()) if(h.name.startsWith('ling-part'))await copy(h);
  for(const [i,row] of rows.entries()) assert.deepEqual(await readSnapshot(row.handle,b),i===1?next:original);
  const part=[...b.values()].find(h=>h.name.startsWith('ling-part'));
  const originalText = part.text;
  const getFile = part.getFile;
  part.getFile = () => { throw new DOMException('offline placeholder', 'NotReadableError'); };
  await assert.rejects(readSnapshot(rows[0].handle,b), /第 1 章尚未同步或不可读/);
  part.getFile = getFile;
  part.text = '{';
  await assert.rejects(readSnapshot(rows[0].handle,b), /第 1 章格式不完整或已损坏/);
  part.text = originalText;
  assert.deepEqual(await readSnapshot(rows[0].handle,b),original);
  part.text=JSON.stringify({content:'错误'});
  await assert.rejects(readSnapshot(rows[0].handle,b),/校验失败/);
  await assert.rejects(publishIncremental(b,original),/校验失败/);
});

test('增量：恰好达到大小上限可接收，超过上限或章节无效不写入目录', async () => {
  const directory = makeDirectory();
  const data = {format:'ling-library-export',version:2,books:[{title:'上限',chapters:[chapter(''),chapter('第二章')]}]};
  const limit = 10 * 1024 * 1024;
  data.books[0].chapters[0].content = 'a'.repeat(limit - Buffer.byteLength(JSON.stringify(data)));
  assert.equal(Buffer.byteLength(JSON.stringify(data)),limit);
  await publishIncremental(directory,data);
  const {rows} = await listSnapshots(directory);
  assert.deepEqual(await readSnapshot(rows[0].handle,directory),data);
  const untouched = makeDirectory();
  data.books[0].chapters[0].content += 'a';
  await assert.rejects(publishIncremental(untouched,data),/10 MB/);
  data.books[0].chapters[0] = {content:null};
  await assert.rejects(publishIncremental(untouched,data),/无效章节/);
  await assert.rejects(publishSnapshot(untouched,data),/无效章节/);
  assert.deepEqual([...untouched.values()],[]);
});

test('增量：章节写入失败时不发布目录，保留原始错误', async () => {
  const directory = makeDirectory();
  const get = directory.getFileHandle;
  const failure = new Error('disk full');
  directory.getFileHandle = async (name, options) => {
    const handle = await get(name,options);
    if (options?.create) handle.createWritable = () => ({write() {throw failure;}, abort() {throw new Error('already closed');}});
    return handle;
  };
  const data = {format:'ling-library-export',version:2,books:[{title:'失败',chapters:[chapter('正文')]}]};
  await assert.rejects(publishIncremental(directory,data),error => error === failure);
  assert.ok([...directory.values()].every(h => h.name.startsWith('ling-part-')));
  assert.deepEqual(await listSnapshots(directory),{rows:[],skipped:0});
});

test('增量：新索引先到而分片未到时，旧快照仍能接收', async () => {
  const sender = makeDirectory();
  const receiver = makeDirectory();
  const original = {format:'ling-library-export', version:2, exportedAt:'2026-12-17T01:00:00Z',
    books:[{title:'同步测试', chapters:[chapter('旧稿'), chapter('不变章')]}]};
  const changed = structuredClone(original);
  changed.exportedAt = '2026-12-17T02:00:00Z';
  changed.books[0].chapters[0].content = '新稿';
  const copy = async handle => {
    (await receiver.getFileHandle(handle.name, {create:true})).text = handle.text;
  };
  await publishIncremental(sender, original);
  for (const handle of sender.values()) await copy(handle);
  const oldNames = new Set([...sender.values()].map(handle => handle.name));
  assert.deepEqual(await publishIncremental(sender, changed), {added:1, reused:1, written:true});
  const pending = [...sender.values()].filter(handle => !oldNames.has(handle.name));
  assert.equal(pending.length, 2);
  const index = pending.find(handle => handle.name.startsWith('ling-index-'));
  const part = pending.find(handle => handle.name.startsWith('ling-part-'));
  await copy(index);
  const {rows, skipped} = await listSnapshots(receiver);
  assert.equal(skipped, 0);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].handle.name, index.name);
  await assert.rejects(readSnapshot(rows[0].handle, receiver), /第 1 章尚未同步/);
  assert.deepEqual(await readSnapshot(rows[1].handle, receiver), original);
  await copy(part);
  assert.deepEqual(await readSnapshot(rows[0].handle, receiver), changed);
  assert.deepEqual(await readSnapshot(rows[1].handle, receiver), original);
});
