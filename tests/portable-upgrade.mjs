// Test the documented copy-and-upgrade workflow against two extracted releases.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import http from 'node:http';
import { cpSync, mkdirSync, mkdtempSync, rmSync, renameSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const [previous, current, mode] = process.argv.slice(2);
if (!previous || !current || (mode && mode !== '--native-preview')) throw new Error('Usage: node tests/portable-upgrade.mjs <old extracted release> <new extracted release> [--native-preview]');
const native = mode === '--native-preview';
const checkAuthGuard = process.env.LING_TEST_RESTORE_AUTH_GUARD === '1';
const checkArchive = process.env.LING_TEST_RESTORE_ARCHIVE === '1';
const temporary = path.resolve('_tmp');
mkdirSync(temporary, { recursive: true });
const root = mkdtempSync(path.join(temporary, 'portable-upgrade-'));
const old = path.join(root, '旧版');
const next = path.join(root, '新版');
const goalFixture = { date: '2026-12-17', goal: 1200 };
const goalRoute = `ext/daily-goal/progress?date=${goalFixture.date}`;
function stage(source, target) {
  mkdirSync(target);
  for (const name of ['本机书房.exe', 'win-unpacked']) {
    cpSync(path.join(source, name), path.join(target, name), { recursive: true });
  }
}
// The test runner is not a browser: use HTTP directly for the isolated server
// so a randomly assigned port does not trip Fetch's browser port policy.
function requestLocal(base, route, body, method, expectedStatus) {
  const origin = new URL(base);
  assert.equal(origin.hostname, '127.0.0.1');
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const req = http.request({
      hostname: '127.0.0.1', port: origin.port, path: '/api/' + route, method,
      headers: payload === undefined ? {} : {
        'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload)
      },
      signal: AbortSignal.timeout(/\/restore$/.test(route) ? 20000 : 4000), agent: false
    }, res => {
      res.setEncoding('utf8');
      let text = '';
      res.on('error', reject);
      res.on('data', chunk => {
        text += chunk;
        if (text.length > 16 * 1024 * 1024) req.destroy(new Error('Test response exceeded limit'));
      });
      res.on('end', () => {
        try {
          const status = res.statusCode;
          if (expectedStatus === undefined) assert.ok(status >= 200 && status < 300, `${method} ${route}: ${status}`);
          else assert.equal(status, expectedStatus, `${method} ${route}`);
          resolve(JSON.parse(text));
        } catch (error) { reject(error); }
      });
    });
    req.on('error', error => reject(new Error(`${method} /api/${route}: ${error.message}`, { cause: error })));
    req.end(payload);
  });
}
async function run(directory, fn) {
  const nativeRun = native && directory === next;
  const command = nativeRun ? path.resolve(current, 'runtime/electron.exe') : path.join(directory, '本机书房.exe');
  const args = nativeRun ? [path.resolve(current, 'app/src/server.mjs'), '--data', path.join(directory, '书房数据', 'data'), '--host', '127.0.0.1', '--port', '0'] : [];
  const env = nativeRun ? { ...process.env, ELECTRON_RUN_AS_NODE:'1', LING_DESKTOP:'1', LING_PARENT_PIPE:'1' } : process.env;
  const proc = spawn(command, args, { cwd: directory, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  let output = '';
  for (const stream of [proc.stdout, proc.stderr]) stream.setEncoding('utf8').on('data', s => { output += s; });
  const exited = once(proc, 'exit');
  const timer = setTimeout(() => proc.kill(), 60000);
  try {
    let base;
    for (let i = 0; i < 150 && proc.exitCode === null && !base; i++) {
      base = output.match(nativeRun
        ? /http:\/\/127\.0\.0\.1:\d+(?=\r?\n)/
        : /http:\/\/127\.0\.0\.1:\d+\//)?.[0];
      if (!base) await wait(100);
    }
    assert.ok(base, output);
    return await fn((route, body, method = body ? 'POST' : 'GET', expectedStatus) =>
      requestLocal(base, route, body, method, expectedStatus));
  } finally {
    proc.stdin.on('error', () => {});
    if (proc.exitCode === null) proc.stdin.end(nativeRun ? undefined : 'exit\r\n');
    try { assert.equal((await exited)[0], 0, output); } finally { clearTimeout(timer); }
  }
}
try {
  stage(previous, old);
  if (native) mkdirSync(next); else stage(current, next);
  const fixture = await run(old, async api => {
    const {book} = await api('books', {title:'升级保真演练'});
    const route = `books/${book.id}/chapters`;
    const {chapter: plain} = await api(route, {title:'纯文本',docType:'plain',content:'原稿字面符号 **星**\n第二段'});
    const {chapter: markdown} = await api(route,{title:'Markdown',docType:'markdown',content:'# 原稿\n\n**正文**'});
    const {chapter: richSource} = await api(route,{title:'富文本',docType:'markdown',content:'**加粗原稿**'});
    const {chapter: rich} = await api(`chapters/${richSource.id}/convert`,{docType:'rich'});
    assert.match((await api(`chapters/${rich.id}`)).chapter.html, /<strong>加粗原稿<\/strong>/);
    const {chapter: trash} = await api(route,{title:'回收站章节'});
    await api(`chapters/${trash.id}`,undefined,'DELETE');
    await api('user/preferences',{theme:'dark'},'PUT');
    assert.equal((await api('ext/daily-goal/goal', goalFixture, 'PUT')).goal, goalFixture.goal);
    const {backup} = await api('backups',{});
    return {book,plain,markdown,rich,trash,backup};
  });
  const profile='书房数据';
  cpSync(path.join(old, profile),path.join(next, profile),{recursive:true,errorOnExist:true,force:false});
  const data=path.join(next,profile,'data');
  // Rebuild the index only in the migrated copy: canonical data must not depend on it.
  renameSync(path.join(data,'catalog.sqlite'),path.join(data,'catalog.previous.sqlite'));
  const foreignId = 'bak_test_account_mode';
  if (checkAuthGuard || checkArchive) {
    const dir = path.join(data, 'backups');
    const indexPath = path.join(dir, 'index.json');
    const index = JSON.parse(readFileSync(indexPath, 'utf8'));
    const item = index.backups.find(b => b.id === fixture.backup.id);
    assert.ok(item);
    const archive = JSON.parse(readFileSync(path.join(dir, item.filename), 'utf8'));
    function addArchive(id, files) {
      const text = JSON.stringify({...archive, id, files});
      const filename = `${id}.json`;
      writeFileSync(path.join(dir, filename), text, {flag:'wx'});
      index.backups.push({...item, id, filename, size:Buffer.byteLength(text)});
    }
    if (checkAuthGuard) addArchive(foreignId, {...archive.files,
      'auth.json': Buffer.from(JSON.stringify({ version: 1, users: [], invites: [], sessions: [] })).toString('base64')});
    if (checkArchive) {
      const incomplete = {...archive.files};
      const chapterPath = `chapters/${fixture.plain.id}.json`;
      assert.ok(incomplete[chapterPath]);
      delete incomplete[chapterPath];
      addArchive('bak_test_missing_chapter', incomplete);
      addArchive('bak_test_path_conflict', {
        ...archive.files,
        'plugin-data/restore-fixture/Settings.json': Buffer.from('{}').toString('base64'),
        'plugin-data/restore-fixture/settings.json': Buffer.from('{}').toString('base64')
      });
      addArchive('bak_test_bad_encoding', {
        ...archive.files,
        'plugin-data/restore-fixture/value.json': 'e!30='
      });
    }
    writeFileSync(indexPath, JSON.stringify(index));
  }
  const routes=['plain','markdown'];
  await run(next,async api=>{
    assert.equal((await api('library')).books[0].id,fixture.book.id);
    for(const key of routes){const {chapter}=await api(`chapters/${fixture[key].id}`);assert.equal(chapter.docType,key);assert.equal(chapter.content,fixture[key].content);}
    const {chapter: rich}=await api(`chapters/${fixture.rich.id}`);
    assert.equal(rich.docType,'rich');assert.match(rich.html,/<strong>加粗原稿<\/strong>/);
    assert.equal((await api('user/preferences')).preferences.theme,'dark');
    assert.equal((await api(goalRoute)).goal, goalFixture.goal);
    assert.ok((await api('trash')).chapters.some(c=>c.id===fixture.trash.id));
    assert.ok((await api('backups')).backups.some(b=>b.id===fixture.backup.id));
    await api(`chapters/${fixture.plain.id}`,{title:'新版续写'},'PATCH');
    await api('ext/daily-goal/goal', {...goalFixture, goal:1800}, 'PUT');
  });
  await run(next,async api=>{
    const route=`chapters/${fixture.plain.id}`;
    assert.equal((await api(route)).chapter.title,'新版续写');
    assert.equal((await api(goalRoute)).goal, 1800);
    const beforeVerify = await api('backups');
    const {chapter: beforeChapter} = await api(route);
    const verified = await api(`backups/${fixture.backup.id}/verify`, {});
    assert.equal(verified.ok, true);
    assert.equal(verified.verified.id, fixture.backup.id);
    assert.ok(verified.fileCount >= 4);
    assert.deepEqual((await api(route)).chapter, beforeChapter);
    assert.deepEqual((await api('backups')).backups, beforeVerify.backups);
    if (checkAuthGuard) {
      const {backups} = await api('backups');
      const result = await api(`backups/${foreignId}/restore`, {}, 'POST', 409);
      assert.equal(result.error.code, 'BACKUP_AUTH_MODE_MISMATCH');
      assert.equal((await api(route)).chapter.title, '新版续写');
      assert.deepEqual((await api('backups')).backups, backups);
      assert.equal((await api('auth/bootstrap')).authMode, 'local');
      console.log('PASS: incompatible account backup rejected by packaged API without writes');
    }
    if (checkArchive) {
      const {backups} = await api('backups');
      for (const [id, message] of [
        ['bak_test_missing_chapter', /缺少章节正文/],
        ['bak_test_path_conflict', /重复的目标路径/],
        ['bak_test_bad_encoding', /备份文件编码不正确/]
      ]) {
        const preflight = await api(`backups/${id}/verify`, {}, 'POST', 500);
        assert.equal(preflight.error.code, 'BACKUP_CORRUPTED');
        assert.match(preflight.error.message, message);
        assert.deepEqual((await api(route)).chapter, beforeChapter);
        assert.deepEqual((await api('backups')).backups, backups);
        const result = await api(`backups/${id}/restore`, {}, 'POST', 500);
        assert.equal(result.error.code, 'BACKUP_CORRUPTED');
        assert.match(result.error.message, message);
        const {chapter} = await api(route);
        assert.equal(chapter.title, '新版续写');
        assert.equal(chapter.content, fixture.plain.content);
        assert.deepEqual((await api('backups')).backups, backups);
      }
      console.log('PASS: missing chapters, path conflicts and damaged encoding rejected without changing manuscripts or backups');
    }
    await api(`backups/${fixture.backup.id}/restore`,{});
    assert.equal((await api(route)).chapter.title,'纯文本');
    assert.equal((await api(goalRoute)).goal, goalFixture.goal);
    console.log('PASS: packaged preflight is read-only; a verified archive still restores explicitly');
  });
  await run(old,async api=>{
    assert.equal((await api(`chapters/${fixture.plain.id}`)).chapter.title,'纯文本');
    assert.equal((await api(goalRoute)).goal, goalFixture.goal);
  });
  console.log('PASS: portable copy upgrade, index rebuild, drafts, preferences, plugin data, trash, backup and independent rollback');
} finally {
  if(path.dirname(root)===temporary&&path.basename(root).startsWith('portable-upgrade-'))rmSync(root,{recursive:true,force:true,maxRetries:3});
}
