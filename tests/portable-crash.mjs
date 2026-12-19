// Force-stop only the packaged server process created by this test.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { offlineEdit } from './desktop-offline.mjs';
import { createRequire } from 'node:module';

const { buildServerArgs, parseServerUrl, observeServiceInputErrors, serviceProcessIsRunning, confirmServerSaved, awaitCleanServiceExit } = createRequire(import.meta.url)('../desktop/lib.cjs');

if (!process.argv[2]) throw new Error('Usage: node tests/portable-crash.mjs <win-unpacked>');
const root = path.resolve(process.argv[2]);
const scratch = path.resolve('_tmp');
mkdirSync(scratch, { recursive: true });
const data = mkdtempSync(path.join(scratch, 'portable-crash-'));

async function run(check, crash = false) {
  const child = spawn(path.join(root, '翎.exe'), buildServerArgs(path.join(root, 'resources/app.asar.unpacked/src/server.mjs'), data), {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', LING_DESKTOP: '1', LING_PARENT_PIPE: '1' },
    stdio: ['pipe','pipe','pipe'], windowsHide: true
  });
  const done = once(child, 'exit');
  const pipeErrors = [];
  observeServiceInputErrors(child, message => pipeErrors.push(message));
  let stdout = '', stderr = '', killed = false;
  child.stdout.setEncoding('utf8').on('data', chunk => stdout += chunk);
  child.stderr.setEncoding('utf8').on('data', chunk => stderr += chunk);
  const timer = setTimeout(() => child.kill(), 20000);
  try {
    let base;
    for (let i = 0; i < 120 && child.exitCode === null && !base; i++) {
      base = parseServerUrl(stdout);
      if (!base) await wait(100);
    }
    assert.ok(base, stdout + stderr);
    assert.equal(serviceProcessIsRunning(child), true, 'the ready process is still running');
    const result = await check(async (route, body) => {
      const response = await fetch(base + '/api/' + route, { method: body ? 'POST' : 'GET', headers: {'Content-Type':'application/json'}, body: JSON.stringify(body), signal: AbortSignal.timeout(4000) });
      assert.ok(response.ok, `${route}: ${response.status}`);
      return response.json();
    }, base, child);
    if (crash) { killed = child.kill('SIGKILL'); assert.ok(killed); }
    return result;
  } finally {
    if (!killed && child.exitCode === null && child.stdin.writable) child.stdin.end();
    try {
      const [code, signal] = await done;
      assert.equal(serviceProcessIsRunning(child), false, 'an exited child must not block host shutdown');
      if (killed) assert.ok(signal || code !== 0, 'expected a forced stop');
      else {
        assert.equal(code, 0, stderr);
        assert.deepEqual(pipeErrors, [], 'normal shutdown must not produce an input pipe error');
      }
    } finally { clearTimeout(timer); }
  }
}

try {
  const id = await run(async (api, base, child) => {
    const {book} = await api('books', {title: '隔离强退测试'});
    const {chapter} = await api(`books/${book.id}/chapters`, {title: '原稿', docType: 'plain', content: '原稿。'});
    await offlineEdit(root, base, chapter.id);
    assert.equal(await confirmServerSaved(child, 5000), true, 'packaged service acknowledges prepare-exit over the parent pipe');
    return chapter.id;
  }, true);
  await run(async (api, base, child) => {
    assert.equal((await api(`chapters/${id}`)).chapter.content, '原稿。离线续写');
    await offlineEdit(root, base, id);
    assert.equal((await api(`chapters/${id}`)).chapter.content, '原稿。离线续写离线续写');
    assert.equal(await confirmServerSaved(child, 5000), true, 'save acknowledged before shutdown');
    assert.equal(await awaitCleanServiceExit(child), true, 'packaged service exits normally after its input is closed');
  });
  await run(async api => assert.equal((await api(`chapters/${id}`)).chapter.content, '原稿。离线续写离线续写'));
  console.log('PASS: native host handshake against packaged service, save receipt, forced-stop recovery, and clean-exit readback');
} finally {
  if (path.dirname(data) === scratch && path.basename(data).startsWith('portable-crash-')) rmSync(data, {recursive:true,force:true,maxRetries:3});
}
