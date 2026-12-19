import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createApplication} from '../src/application.mjs';

test('回收站：只允许书主彻底删除已移入的书，包含先删除的章节，不影响同名新书',async t=>{
  const tmp=path.resolve('_tmp');fs.mkdirSync(tmp,{recursive:true});
  const dataDir=fs.mkdtempSync(path.join(tmp,'trash-test-'));
  const options={dataDir,authMode:'multi',pluginsDir:path.join(dataDir,'empty'),backupIntervalMs:0};
  let app=await createApplication(options);
  let {url}=await app.listen();
  t.after(async()=>{await app.close();if(path.dirname(dataDir)===tmp&&path.basename(dataDir).startsWith('trash-test-'))fs.rmSync(dataDir,{recursive:true,force:true});});
  let cookie='';
  async function api(route,method='GET',body,status=200){
    const r=await fetch(url+'/api/'+route,{method,headers:{'content-type':'application/json',cookie},body:JSON.stringify(body)});
    if(r.headers.has('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];
    const data=await r.json();assert.equal(r.status,status,route+': '+JSON.stringify(data));return data;
  }
  const owner={username:'trash_owner',password:'Trash-test-2026!'};
  await api('auth/register','POST',owner,201);
  const ownerCookie=cookie;
  const {invite}=await api('auth/invites','POST',{role:'member',maxUses:1,expiresInHours:1},201);
  cookie='';await api('auth/register','POST',{username:'trash_editor',password:owner.password,inviteCode:invite.code},201);
  const editorCookie=cookie;cookie=ownerCookie;
  const newBook=async()=> (await api('books','POST',{title:'海上'},201)).book;
  const book=await newBook();const route='books/'+book.id;
  await api(route+'/members','POST',{username:'trash_editor',role:'editor'},201);
  const chapter=async title=>(await api(route+'/chapters','POST',{title,content:'稿件'},201)).chapter;
  const a=await chapter('一'),b=await chapter('二');
  await api(route+'/permanent','DELETE',undefined,409);
  await api('chapters/'+b.id,'DELETE');await api(route,'DELETE');
  assert.equal((await api('trash')).books[0].id,book.id);
  await api(route+'/restore','POST',{});
  assert.equal((await api('chapters/'+a.id)).chapter.content,'稿件');
  await api(route,'DELETE');
  cookie=editorCookie;await api(route+'/permanent','DELETE',undefined,403);cookie=ownerCookie;
  const keep=await newBook();
  const {backup}=await api('backups','POST',{reason:'回收站删除前恢复演练'},201);
  await api(route+'/permanent','DELETE');
  await app.close();app=await createApplication(options);url=(await app.listen()).url;
  cookie='';await api('auth/login','POST',owner);
  assert.deepEqual((await api('library')).books.map(b=>b.id),[keep.id]);
  const trash=await api('trash');assert.deepEqual(trash.books,[]);assert.deepEqual(trash.chapters,[]);
  for(const c of [a,b])assert.equal(fs.existsSync(path.join(dataDir,'chapters',c.id+'.json')),false);
  // Optional release rehearsal: start the pre-patch code against the same
  // disposable data before restoring any backup. Code rollback alone must not
  // revert manuscript state or require a database migration.
  const rollbackRoot=process.env.LING_TEST_CLOUD_ROLLBACK_ROOT;
  if(rollbackRoot){
    const entry=path.resolve(rollbackRoot,'src/application.mjs');
    const {createApplication:createPreviousApplication}=await import(pathToFileURL(entry));
    await app.close();app=await createPreviousApplication(options);url=(await app.listen()).url;
    cookie='';await api('auth/login','POST',owner);
    assert.deepEqual((await api('library')).books.map(b=>b.id),[keep.id]);
    assert.deepEqual(await api('trash'),{books:[],chapters:[]});
    for(const c of [a,b])assert.equal(fs.existsSync(path.join(dataDir,'chapters',c.id+'.json')),false);
  }
  await api(`backups/${backup.id}/restore`,'POST',{});
  // Restoring the older auth snapshot invalidates the session issued after it.
  cookie='';await api('auth/login','POST',owner);
  const restored=await api('trash');
  assert.deepEqual(restored.books.map(b=>b.id),[book.id]);
  for(const c of [a,b])assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir,'chapters',c.id+'.json'),'utf8')).content,'稿件');
  assert.deepEqual((await api('library')).books.map(b=>b.id),[keep.id]);
});
