import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { createApplication } from '../src/application.mjs';

const entry = new URL('../src/server.mjs', import.meta.url);
const packagedRoot = process.env.LING_TEST_PACKAGED_ROOT;
const executable = packagedRoot ? path.resolve(packagedRoot, '翎.exe') : process.execPath;
const serverEntry = packagedRoot
  ? path.resolve(packagedRoot, 'resources/app.asar.unpacked/src/server.mjs')
  : fileURLToPath(entry);
const desktopEnv = { ...process.env, LING_DESKTOP: '1', ...(packagedRoot ? { ELECTRON_RUN_AS_NODE: '1' } : {}) };

test('桌面服务端口被占用时退出并保留书库', { timeout: 15000 }, async () => {
  const scratch = path.resolve('_tmp');
  mkdirSync(scratch, { recursive: true });
  const root = mkdtempSync(path.join(scratch, 'desktop-bind-failure-'));
  const occupied = createServer();
  try {
    occupied.listen(0, '127.0.0.1');
    await once(occupied, 'listening');
    const port = occupied.address().port;
    const libraryFile = path.join(root, 'library.json');
    const library = '{"version":2,"books":[],"trash":{"chapters":[]}}';
    writeFileSync(libraryFile, library);
    writeFileSync(path.join(root, '.desktop-local'), '1');
    const result = spawnSync(executable, [serverEntry, '--host', '127.0.0.1', '--port', String(port), '--data', root], {
      cwd: root, env: desktopEnv, encoding: 'utf8', timeout: 8000, windowsHide: true
    });
    assert.ifError(result.error);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /EADDRINUSE/);
    assert.doesNotMatch(result.stdout, /本地地址：/);
    assert.equal(readFileSync(libraryFile, 'utf8'), library);
    assert.equal(existsSync(path.join(root, 'auth.json')), false);
  } finally {
    await new Promise(resolve => occupied.close(resolve));
    if (path.dirname(root) === scratch && path.basename(root).startsWith('desktop-bind-failure-')) {
      rmSync(root, { recursive: true, force: true, maxRetries: 3 });
    }
  }
});

test('桌面服务拒绝非回环监听或缺少显式数据目录，且不初始化数据', () => {
  const temp = path.resolve('_tmp');
  mkdirSync(temp, { recursive: true });
  const root = mkdtempSync(path.join(temp, 'desktop-listen-'));
  const data = path.join(root, 'isolated-data');
  try {
    for (const args of [ ['--host', '0.0.0.0', '--data', data], ['--host', '127.0.0.1'] ]) {
      const result = spawnSync(executable, [serverEntry, '--port', '0', ...args], {
        cwd: root, env: desktopEnv, encoding: 'utf8', timeout: 5000, windowsHide: true
      });
      assert.ifError(result.error);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /桌面书库必须监听 127\.0\.0\.1，并显式指定数据目录/);
      assert.equal(existsSync(data), false);
      assert.equal(existsSync(path.join(root, 'data')), false);
    }
  } finally {
    if (path.dirname(root) === temp && path.basename(root).startsWith('desktop-listen-')) rmSync(root, { recursive: true, force: true });
  }
});

test('已有账号的书库有桌面标记也仍须登录，原书稿重开可读', {timeout: 20000}, async () => {
  const scratch = path.resolve('_tmp');
  mkdirSync(scratch, {recursive:true});
  const root = mkdtempSync(path.join(scratch, 'desktop-auth-'));
  const account = { username:'desktop_auth_owner', password:'Isolated-test-2026!' };
  async function request(base, route, {body, cookie} = {}) {
    return fetch(`${base}/api/${route}`, {
      method:body ? 'POST' : 'GET', headers:{'Content-Type':'application/json', ...(cookie ? {Cookie:cookie} : {})},
      body:JSON.stringify(body), signal:AbortSignal.timeout(3000)
    });
  }
  const cookieOf = response => response.headers.get('set-cookie')?.split(';')[0];
  try {
    const app = await createApplication({dataDir:root, authMode:'multi', backupIntervalMs:0});
    let chapterId;
    try {
      const {url}=await app.listen();
      const registration=await request(url,'auth/register',{body:account});
      assert.equal(registration.status,201);
      const cookie=cookieOf(registration);
      const created=await request(url,'books',{cookie,body:{title:'迁移账号书库'}});
      assert.equal(created.status,201);
      const {book}=await created.json();
      const written=await request(url,`books/${book.id}/chapters`,{cookie,body:{title:'一',docType:'plain',content:'原稿保留'}});
      assert.equal(written.status,201);
      chapterId=(await written.json()).chapter.id;
    } finally { await app.close(); }

    // Simulate a copied profile that contains both an old marker and accounts.
    assert.ok(existsSync(path.join(root,'auth.json')));
    writeFileSync(path.join(root,'.desktop-local'),'1');
    const child=spawn(executable,[serverEntry,'--host','127.0.0.1','--port','0','--data',root],{
      env:{...desktopEnv,LING_PARENT_PIPE:'1'}, stdio:['pipe','pipe','pipe'],windowsHide:true
    });
    const exited=once(child,'exit');
    const deadline=setTimeout(()=>child.kill(),12000);
    let stdout='', stderr='';
    child.stdout.setEncoding('utf8').on('data',chunk=>stdout+=chunk);
    child.stderr.setEncoding('utf8').on('data',chunk=>stderr+=chunk);
    child.stdin.on('error',()=>{});
    try {
      let base;
      for(let i=0;i<100 && child.exitCode===null && !base;i++){
        base=stdout.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
        if(!base)await delay(50);
      }
      assert.ok(base,stdout+stderr);
      if (process.env.LING_TEST_DESKTOP_DYNAMIC_PORT === '1') {
        const port = Number(new URL(base).port);
        assert.ok(port >= 49152 && port <= 65535, `desktop auto-selected port: ${port}`);
      }
      const boot=await (await request(base,'auth/bootstrap')).json();
      assert.equal(boot.desktop,true);
      assert.equal(boot.authMode,'multi');
      assert.equal((await request(base,`chapters/${chapterId}`)).status,401);
      const login=await request(base,'auth/login',{body:account});
      assert.equal(login.status,200);
      const saved=await request(base,`chapters/${chapterId}`,{cookie:cookieOf(login)});
      assert.equal(saved.status,200);
      assert.equal((await saved.json()).chapter.content,'原稿保留');
    } finally {
      child.stdin.end();
      try { assert.equal((await exited)[0],0,stderr); } finally { clearTimeout(deadline); }
    }
  } finally {
    if(path.dirname(root)===scratch && path.basename(root).startsWith('desktop-auth-'))rmSync(root,{recursive:true,force:true,maxRetries:3});
  }
});
