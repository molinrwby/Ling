// Exercise the release launcher without opening a native window or using a real profile.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const [source] = process.argv.slice(2);
if (!source) throw new Error('Usage: node tests/portable-launcher.mjs <extracted package>');
const scratch = path.resolve('_tmp');
mkdirSync(scratch, {recursive:true});
const root = mkdtempSync(path.join(scratch, 'portable-launcher-'));
const profile = path.join(root, 'check-profile');
const diagnostics = path.join(profile, 'error.log');
async function checkExit(expected) {
  const child = spawn(path.join(root, '启动翎.exe'), ['--check'], {cwd:root, windowsHide:true, stdio:'ignore'});
  const timer = setTimeout(() => child.kill(), 35000);
  try {
    const [code] = await once(child, 'exit');
    assert.equal(code, expected, existsSync(diagnostics) ? readFileSync(diagnostics, 'utf8') : 'unexpected launcher exit status');
  } finally { clearTimeout(timer); }
}
try {
  for (const name of ['启动翎.exe', 'win-unpacked', 'Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll', 'WebView2Loader.dll']) {
    cpSync(path.resolve(source, name), path.join(root, name), {recursive:true});
  }
  await checkExit(0);
  assert.ok(existsSync(path.join(profile, 'data', 'library.json')), 'self-check created the isolated library');
  assert.ok(!existsSync(path.join(root, '书房数据')), 'launcher must not create a normal profile during self-check');
  console.log('PASS: release launcher starts the packaged service and checks plugins in an isolated profile');
  const entry = path.join(root, 'win-unpacked/resources/app.asar.unpacked/src/server.mjs');
  const original = readFileSync(entry, 'utf8');
  const anchor = "  process.on('SIGINT', shutdown);";
  assert.ok(original.includes(anchor));
  writeFileSync(entry, original.replace(anchor, `  process.stdin.prependOnceListener('end', () => process.exit(7));\n${anchor}`));
  await checkExit(1);
  assert.match(readFileSync(diagnostics, 'utf8'), /书库关闭异常/);
  console.log('PASS: launcher self-check rejects a failed service shutdown');
  const startup = '  console.log(`  本地地址：${address.url}`);';
  assert.ok(original.includes(startup));
  for (const malformed of ['http://127.0.0.1:4317/extra', 'http://127.0.0.1:/', 'http://127.0.0.1:4317/extra/..']) {
    writeFileSync(entry, original.replace(startup, `  console.log(${JSON.stringify('  本地地址：'+malformed)});`));
    await checkExit(1);
    assert.match(readFileSync(diagnostics, 'utf8'), /本机地址错误/);
  }
  console.log('PASS: launcher rejects a malformed startup address before connecting');
  writeFileSync(entry, original.replace(startup, "  setInterval(() => console.log('still starting'), 1000);"));
  await checkExit(1);
  assert.match(readFileSync(diagnostics, 'utf8'), /本地书库启动超时/);
  console.log('PASS: recurring output cannot extend the startup deadline');
} finally {
  if (path.dirname(root) === scratch && path.basename(root).startsWith('portable-launcher-')) {
    rmSync(root, {recursive:true, force:true, maxRetries:5});
  }
}
