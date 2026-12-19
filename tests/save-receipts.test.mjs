import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { WebSocket } from 'ws';
import { createApplication } from '../src/application.mjs';

const tmp = path.resolve('_tmp');
async function fixture(t) {
  mkdirSync(tmp,{recursive:true});
  const dataDir=mkdtempSync(path.join(tmp,'save-receipt-'));
  const options={dataDir,authMode:'local',pluginsDir:path.join(dataDir,'empty'),backupIntervalMs:0,logger:{warn(){},error(){},info(){}}};
  let app=await createApplication(options);
  let {url}=await app.listen();
  const api=async (route,body,status)=>{
    const r=await fetch(url+'/api/'+route,body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{});
    if(status!==undefined)assert.equal(r.status,status,route);
    else assert.ok(r.ok,route+': '+r.status);
    return r.json();
  };
  const {book}=await api('books',{title:'回执测试'});
  const {chapter}=await api('books/'+book.id+'/chapters',{title:'一',docType:'plain',content:'初稿'});
  const id=chapter.id;
  const ws=new WebSocket(url.replace('http:','ws:')+'/collab?chapter='+id);
  const writer=app.collab.onFlush;
  t.after(async()=>{
    ws.terminate();app.collab.onFlush=writer;await app.close();
    if(path.dirname(dataDir)===tmp && path.basename(dataDir).startsWith('save-receipt-'))rmSync(dataDir,{recursive:true,force:true});
  });
  await once(ws,'open');
  const room=app.collab.rooms.get(id);
  const edit=value=>{const text=room.doc.getText('content');text.insert(text.length,value);};
  const replies=[];
  ws.on('message',(bytes,binary)=>{if(!binary && ['flushed','flush-error'].includes(bytes.toString()))replies.push(bytes.toString());});
  async function receipt(){
    while(!replies.length)await once(ws,'message',{signal:AbortSignal.timeout(3000)});
    return replies.shift();
  }
  async function restart(){
    ws.terminate();await app.close();app=await createApplication(options);url=(await app.listen()).url;
    return (await api('chapters/'+id)).chapter.content;
  }
  return {app,room,writer,edit,receipt,ws,restart,api,dataDir,id};
}

test('写入失败不能返回已保存；重试后重启仍有原文和新增内容',async t=>{
  const {app,room,writer,edit,receipt,ws,restart}=await fixture(t);
  app.collab.onFlush=()=>{throw new Error('simulated ENOSPC');};
  edit('续写');ws.send('flush');assert.equal(await receipt(),'flush-error');
  assert.equal(room.dirty,true);assert.equal(room.flushing,null);
  await assert.rejects(app.collab.flushAll(),AggregateError);
  app.collab.onFlush=writer;ws.send('flush');assert.equal(await receipt(),'flushed');
  assert.equal(await restart(),'初稿续写');
});

test('保存中再次编辑，两次请求按顺序独立确认',async t=>{
  const {app,writer,edit,receipt,ws,restart}=await fixture(t);
  let release,started;
  const blocked=new Promise(resolve=>{release=resolve;});
  const entered=new Promise(resolve=>{started=resolve;});
  let count=0;
  app.collab.onFlush=async info=>{
    if(++count===1){const result=await writer(info);started();await blocked;return result;}
    throw new Error('second write failed');
  };
  edit('甲');ws.send('flush');await entered;
  edit('乙');ws.send('flush');release();
  assert.equal(await receipt(),'flushed');assert.equal(await receipt(),'flush-error');
  app.collab.onFlush=writer;ws.send('flush');assert.equal(await receipt(),'flushed');
  assert.equal(await restart(),'初稿甲乙');
});

test('手动和定时备份先保存待写章节，失败时不创建旧内容归档',async t=>{
  const {app,writer,edit,api,dataDir,id}=await fixture(t);
  const archivedContent=backup=>{
    const archive=JSON.parse(readFileSync(path.join(dataDir,'backups',`${backup.id}.json`),'utf8'));
    return JSON.parse(Buffer.from(archive.files[`chapters/${id}.json`],'base64')).content;
  };
  edit('手动');
  assert.equal(archivedContent((await api('backups',{},201)).backup),'初稿手动');
  edit('定时');
  assert.equal(archivedContent((await app.backup.runAutoBackup()).backup),'初稿手动定时');
  app.collab.onFlush=()=>{throw new Error('simulated ENOSPC');};
  edit('未落盘');
  assert.equal((await api('backups',{},503)).error.code,'BACKUP_SAVE_FAILED');
  await assert.rejects(app.backup.runAutoBackup(),{code:'BACKUP_SAVE_FAILED'});
  assert.equal((await api('backups')).backups.length,2);
  app.collab.onFlush=writer;
  assert.equal(archivedContent((await app.backup.runAutoBackup()).backup),'初稿手动定时未落盘');
});

test('自动备份检查恢复后，内容未变也清除旧错误，不生成重复备份',async t=>{
  const {app}=await fixture(t);
  const first=await app.backup.runAutoBackup();
  const flush=app.collab.flushAll.bind(app.collab);
  try {
    app.collab.flushAll=async()=>{throw new Error('simulated storage failure');};
    await assert.rejects(app.backup.runAutoBackup(),{code:'BACKUP_SAVE_FAILED'});
    assert.ok(app.backup.status().lastError);
  } finally { app.collab.flushAll=flush; }
  assert.deepEqual(await app.backup.runAutoBackup(),{skipped:true,reason:'unchanged'});
  assert.equal(app.backup.status().lastError,null);
  assert.equal(app.backup.status().lastAutoAt,first.backup.createdAt);
  assert.deepEqual(app.backup.listBackups().map(b=>b.id),[first.backup.id]);
});
