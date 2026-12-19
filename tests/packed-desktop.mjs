import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync,rmSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {readdirSync,existsSync,copyFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {offlineEdit} from './desktop-offline.mjs';
const root=path.resolve(process.argv[2] || 'release/preview/win-unpacked');
const sync=await import(pathToFileURL(path.join(root,'resources/app.asar.unpacked/public/src/snapshot-sync.mjs')));
function directory(base){
 mkdirSync(base,{recursive:true});
 return {
  async *values(){for(const name of readdirSync(base))yield await this.getFileHandle(name);},
  async getFileHandle(name,{create}={}){
   assert.match(name,/^ling-(index-|part-)?[a-f0-9]{64}\.json$/);
   const file=path.join(base,name);
   if(!create&&!existsSync(file))throw new DOMException('missing','NotFoundError');
   return {name,kind:'file', getFile:()=>new Blob([readFileSync(file)]),
    createWritable:()=>({write:async text=>writeFileSync(file,text,{flag:'wx'}),close:async()=>{},abort:async()=>{}})};
  }
 };
}
mkdirSync('_tmp',{recursive:true});const dir=mkdtempSync(path.resolve('_tmp/offline-'));
async function run(check,dataDir=dir){
  const child=spawn(path.join(root,'翎.exe'),[path.join(root,'resources/app.asar.unpacked/src/server.mjs'),'--data',dataDir,'--host','127.0.0.1','--port','0'],{stdio:['pipe','pipe','inherit'],env:{...process.env,ELECTRON_RUN_AS_NODE:'1',LING_DESKTOP:'1',LING_PARENT_PIPE:'1'}});
 const exited=once(child,'exit');const timer=setTimeout(()=>child.kill(),dataDir===dir ? 90000 : 25000);
 try{let output='';for await (const part of child.stdout.iterator({destroyOnReturn:false})){output+=part;const base=output.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];if(!base)continue;
 child.stdout.resume();const api=async(url,data,method='POST')=>{const r=await fetch(base+'/api/'+url,data?{method,headers:{'content-type':'application/json'},body:JSON.stringify(data)}:{});assert.ok(r.ok,url+' '+r.status);return r.json()};
 assert.equal((await api('auth/bootstrap')).authMode,'local');assert.equal((await api('plugins')).plugins.filter(x=>x.active).length,8);for(const asset of ['/','/dist/app.js','/dist/editor-engines.js'])assert.equal((await fetch(base+asset)).status,200);
  return await check(api,base);
 }throw Error('local server exited early');}finally{child.stdin.end();const [code]=await exited;clearTimeout(timer);assert.equal(code,0)}
}
try {
 const db=path.join(dir,'catalog.sqlite');
  const id=await run(async (api,base)=>{
  assert.equal((await api('auth/bootstrap')).desktop,true);
  assert.equal((await api('desktop/ready',{})).ok,true);
  const {book}=await api('books',{title:'断网书稿'});
  const {chapter}=await api('books/'+book.id+'/chapters',{title:'序章',content:'春潮带雨晚来急。'});
  await api('user/preferences',{theme:'dark'},'PUT');
  const title=async()=> (await api('library')).books[0].chapters[0].title;
  assert.equal(await title(),'序章');
  const {backup}=await api('backups',{});
  await api('chapters/'+chapter.id,{title:'新章'},'PATCH');
  await api('user/preferences',{theme:'light'},'PUT');
  assert.equal(await title(),'新章');
  await api('backups/'+backup.id+'/restore',{});
  assert.equal(await title(),'序章');
  assert.equal((await api('user/preferences')).preferences.theme,'dark');
  await api('books',{title:'不参与同步的书'});
  const snapshot=await api('library/export?bookId='+book.id);
  assert.deepEqual(snapshot.books.map(b=>b.title),['断网书稿']);
  const copy=(await api('library/import',snapshot)).books[0];
  assert.notEqual(copy.id,book.id);
  assert.equal((await api('chapters/'+copy.chapters[0].id)).chapter.content,'春潮带雨晚来急。');
  assert.equal((await api('library')).books.length,3);
  const from=path.join(dir,'发件'),to=path.join(dir,'收件');
  const out=directory(from),incoming=directory(to);
  const second=(await api('books/'+book.id+'/chapters',{title:'第二章',docType:'plain',content:'晚风'})).chapter;
  const formatted=(await api('books/'+book.id+'/chapters',{title:'排版测试',docType:'markdown',content:'**加粗正文**\n\n- 第一项\n- 第二项\n\n> 第一段\n>\n> 第二段'})).chapter;
  const converted=(await api('chapters/'+formatted.id+'/convert',{docType:'rich'})).chapter;
  assert.match(converted.html,/<strong>加粗正文<\/strong>/);
  assert.match(converted.html,/<li><p>第一项<\/p><\/li><li><p>第二项<\/p><\/li>/);
  assert.match(converted.html,/<blockquote><p>第一段<\/p><p>第二段<\/p><\/blockquote>/);
  const exportOne=()=>api('library/export?bookId='+book.id);
  assert.equal((await sync.publishIncremental(out,await exportOne())).added,3);
  await api('chapters/'+second.id,{content:'晚风又起'},'PATCH');
  const latest=await exportOne();
  assert.deepEqual(await sync.publishIncremental(out,latest),{added:1,reused:2,written:true});
  const names=readdirSync(from);
  assert.equal(names.length,6);
  const transfer=name=>copyFileSync(path.join(from,name),path.join(to,name));
  names.filter(n=>n.startsWith('ling-index-')).forEach(transfer);
  const malformed=structuredClone(latest);
  malformed.books[0].chapters=['not-a-chapter-hash'];
  const malformedHash=createHash('sha256').update(JSON.stringify(malformed.books)).digest('hex');
  writeFileSync(path.join(to,`ling-index-${malformedHash}.json`),JSON.stringify(malformed),{flag:'wx'});
  const {rows,skipped}=await sync.listSnapshots(incoming);
  assert.equal(skipped,1,'an index with a valid digest but invalid structure must not be offered');
  assert.equal(rows.length,2);
  await assert.rejects(sync.readSnapshot(rows[0].handle,incoming),/尚未同步/);
  names.filter(n=>n.startsWith('ling-part-')).forEach(transfer);
  if (process.env.LING_TEST_SNAPSHOT_READ_HINTS === '1') {
   const index=JSON.parse(await (await rows[0].handle.getFile()).text());
   const part=`ling-part-${index.books[0].chapters[0]}.json`;
   writeFileSync(path.join(to,part),'{');
   await assert.rejects(sync.readSnapshot(rows[0].handle,incoming),/第 1 章格式不完整或已损坏/);
   transfer(part);
   console.log('PASS: truncated chapter reports its position; copying the intact file allows retry');
  }
  if (process.env.LING_TEST_SNAPSHOT_CHAPTER_SCHEMA === '1') {
   const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
   const index=JSON.parse(await (await rows[0].handle.getFile()).text());
   const invalid={...latest.books[0].chapters[0],docType:'unsupported'};
   const partHash=digest(invalid);
   index.books[0].chapters[0]=partHash;
   const manifestName=`ling-index-${digest(index.books)}.json`;
   writeFileSync(path.join(to,`ling-part-${partHash}.json`),JSON.stringify(invalid),{flag:'wx'});
   writeFileSync(path.join(to,manifestName),JSON.stringify(index),{flag:'wx'});
   const listed=await sync.listSnapshots(incoming);
   const row=listed.rows.find(candidate=>candidate.handle.name===manifestName);
   assert.ok(row,'a valid manifest must remain visible until the parts are read');
   await assert.rejects(sync.readSnapshot(row.handle,incoming),/第 1 章格式无效/);
   console.log('PASS: a digest-matching part with an unsupported chapter type is rejected before import');
  }
  const receiver=path.join(dir,'第二台设备');
  const versions=await Promise.all(rows.map(row=>sync.readSnapshot(row.handle,incoming)));
  assert.deepEqual(versions.map(v=>v.books[0].chapters[1].content).sort(),['晚风','晚风又起']);
  await run(async remote=>{
   for(const v of versions)await remote('library/import',v);
  },receiver);
  await run(async remote=>{
   const books=(await remote('library')).books;
   assert.equal(books.length,2);
   const contents=await Promise.all(books.map(async b=>(await remote('chapters/'+b.chapters[1].id)).chapter.content));
   assert.deepEqual(contents.sort(),['晚风','晚风又起']);
   for(const book of books){
    const entry=book.chapters.find(chapter=>chapter.title==='排版测试');
    assert.ok(entry);
    const {chapter}=await remote('chapters/'+entry.id);
    assert.equal(chapter.docType,'rich');
    assert.equal(chapter.content,converted.content);
    assert.equal(chapter.html,converted.html);
   }
  },receiver);
  console.log('PASS: two libraries, disk transfer, missing parts, changed chapter only and rich formatting after receiver restart');
  // Revise the same chapter independently in both copies, then exchange snapshots.
  const returnPath=path.join(dir,'反向发件');
  const returnDirectory=directory(returnPath);
  await run(async remote=>{
   const books=(await remote('library')).books;
   const contents=await Promise.all(books.map(b=>remote('chapters/'+b.chapters[1].id)));
   const remoteBook=books[contents.findIndex(({chapter})=>chapter.content==='晚风又起')];
   assert.ok(remoteBook);
   await remote('chapters/'+remoteBook.chapters[1].id,{content:'接收端独立续写'},'PATCH');
   await sync.publishIncremental(returnDirectory,await remote('library/export?bookId='+remoteBook.id));
  },receiver);
  await api('chapters/'+second.id,{content:'发送端独立续写'},'PATCH');
  const returnInbox=path.join(dir,'反向收件');
  const returnReader=directory(returnInbox);
  for(const name of readdirSync(returnPath))copyFileSync(path.join(returnPath,name),path.join(returnInbox,name));
  const returned=(await sync.listSnapshots(returnReader)).rows[0];
  const remoteCopy=(await api('library/import',await sync.readSnapshot(returned.handle,returnReader))).books[0];
  assert.notEqual(remoteCopy.id,book.id);
  assert.equal((await api('chapters/'+second.id)).chapter.content,'发送端独立续写');
  assert.equal((await api('chapters/'+remoteCopy.chapters[1].id)).chapter.content,'接收端独立续写');
  await offlineEdit(root,base,chapter.id);
  assert.equal((await api('chapters/'+chapter.id)).chapter.content,'春潮带雨晚来急。离线续写');
  return {chapterId:chapter.id, localBranch:second.id, receivedBranch:remoteCopy.chapters[1].id};
 });
 const verify=async api=>{
  assert.equal((await api('library')).books.flatMap(b=>b.chapters).find(c=>c.id===id.chapterId).title,'序章');
  assert.equal((await api('chapters/'+id.chapterId)).chapter.content,'春潮带雨晚来急。离线续写');
  assert.equal((await api('chapters/'+id.localBranch)).chapter.content,'发送端独立续写');
  assert.equal((await api('chapters/'+id.receivedBranch)).chapter.content,'接收端独立续写');
  assert.equal((await api('user/preferences')).preferences.theme,'dark');
 };
 assert.equal(readFileSync(db).subarray(0,15).toString(),'SQLite format 3');
 await run(verify);
 rmSync(db);await run(verify);
 assert.ok(readFileSync(db).includes(Buffer.from('序章')));
 writeFileSync(db,'damaged test index');await run(verify);
 console.log('PASS: divergent edits survive exchange and restart; 8 plugins, offline restart, restore, SQLite rebuild and JSON fallback');
} finally {
 if(path.dirname(dir)===path.resolve('_tmp')&&path.basename(dir).startsWith('offline-'))rmSync(dir,{recursive:true,force:true});
}
