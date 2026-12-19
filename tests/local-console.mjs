import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, mkdirSync, cpSync, rmSync, copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { offlineEdit } from './desktop-offline.mjs';
const source=path.resolve(process.argv[2]);
const scratch=path.resolve('_tmp');
mkdirSync(scratch,{recursive:true});
const root=mkdtempSync(path.join(scratch,'本机书房 test-'));
const exe=path.join(root,'本机书房.exe');
copyFileSync(path.join(source,'本机书房.exe'),exe);
cpSync(path.join(source,'win-unpacked'),path.join(root,'win-unpacked'),{recursive:true});
function start(){
  const child=spawn(exe,[],{cwd:root,stdio:['pipe','pipe','pipe']});
  const done=once(child,'exit');
  const timer=setTimeout(()=>child.kill(),25000);
  child.on('exit',()=>clearTimeout(timer));
  child.stdin.on('error',()=>{});
  let output='';
  for(const stream of [child.stdout,child.stderr]){stream.setEncoding('utf8');stream.on('data',data=>output+=data);}
  return {child,done,async waitFor(pattern){
    for(let i=0;i<150 && child.exitCode===null;i++){
      const hit=output.match(pattern); if(hit)return hit[0]; await delay(100);
    }
    throw Error('Missing '+pattern+': '+output);
  }};
}
async function run(check){
  const host=start();
  try{
    const base=await host.waitFor(/http:\/\/127\.0\.0\.1:\d+\//);
    const request=async(route,payload)=>{
      const response=await fetch(base+'api/'+route,payload?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}:{});
      assert.equal(response.ok,true,route);return response.json();
    };
    assert.equal((await request('auth/bootstrap')).authMode,'local');
    assert.equal((await request('plugins')).plugins.filter(p=>p.active).length,8);
    await request('desktop/ready',{});await host.waitFor(/UI_READY/);
    await check(request,host,base);
  } finally {
    host.child.stdin.end('exit\r\n');assert.equal((await host.done)[0],0);
  }
}
try {
let id;
await run(async api=>{
  const duplicate=start();assert.equal((await duplicate.done)[0],2);
  const {book}=await api('books',{title:'独立书房'});
  const {chapter}=await api('books/'+book.id+'/chapters',{title:'第一章',docType:'plain',content:'从本机开始。'});id=chapter.id;
});
await run(async api=>{
  assert.equal((await api('library')).books.length,1);
  assert.equal((await api('chapters/'+id)).chapter.content,'从本机开始。');
});
console.log('PASS: local console, simulated ready signal, exclusive lock, save, exit and reopen');
// Inject a writer failure only into the disposable copy, after clean startup.
const unpacked=path.join(root,'win-unpacked');
const entry=path.join(unpacked,'resources/app.asar.unpacked/src/server.mjs');
const failure=path.join(root,'simulate-save-failure');
const sourceText=readFileSync(entry,'utf8');
const anchor='  let address = null;';
assert.ok(sourceText.includes(anchor));
writeFileSync(entry,sourceText.replace(anchor, `  const realWriter = app.collab.onFlush;
  app.collab.onFlush = (...args) => {
    if (fs.existsSync(${JSON.stringify(failure)})) throw new Error('simulated ENOSPC');
    return realWriter(...args);
  };
${anchor}`));
await run(async (api,host,base)=>{
  try {
    await offlineEdit(unpacked,base,id,{beforeEdit:()=>writeFileSync(failure,''),expectSaved:false});
    host.child.stdin.write('exit\r\n');
    await host.waitFor(/\[SAVE_PENDING\]/);
    assert.equal(host.child.exitCode,null);
    assert.equal((await api('chapters/'+id)).chapter.content,'从本机开始。');
  } finally { rmSync(failure,{force:true}); }
  // run() sends a second exit after the simulated failure is removed.
});
await run(async api=>assert.equal((await api('chapters/'+id)).chapter.content,'从本机开始。离线续写'));
console.log('PASS: failed save keeps console and server running; exit retry saves the pending edit');
} finally {
if(path.dirname(root)===scratch && path.basename(root).startsWith('本机书房 test-'))rmSync(root,{recursive:true,force:true,maxRetries:3});
}
