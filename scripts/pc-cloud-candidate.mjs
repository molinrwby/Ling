// Windows portable PC cloud candidate. This never installs, deploys, or edits product sources.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const release = path.join(root, 'release');
const tmp = path.join(root, '_tmp');
const version = '0.2.4';
const baselineName = `翎-PC端-x64-${version}.zip`;
const baselineSha = '5171204bffbb89f895660718a1ba0a972acb172eb2789d93211b79a6fbf3fc0a';
const rc1Name = `翎-PC端-x64-${version}-云端直连-RC1.zip`;
const rc1Sha = '1a49108aeac7f5249c15471ba5ab72629278bd81bca8ae1b98f5f313d199fb01';
const official = new Map([
  [baselineName, baselineSha], [rc1Name, rc1Sha],
  [`翎-安卓端-${version}.apk`, '7986f5a348c088ae9c694fbb1dcafc33ea62515d82b9981e2f719e8aefd95325'],
  [`翎-网页端-${version}.tar.gz`, '3f4270eebd623a25ae2079e527faef605cc19dc3db8d540611e6c220e9559501'],
]);
const runtimeVersion = '45.7.0'; // Verified portable runtime, not the development Electron pin.
const dependencies = ['@capacitor/android', 'isomorphic.js', 'lib0', 'ws', 'y-protocols', 'yjs'];
const required = [
  'desktop/main.cjs', 'desktop/cloud-api.cjs', 'desktop/cloud-gateway.cjs', 'desktop/lib.cjs',
  'desktop/music-preload.cjs', 'desktop/music-volume.cjs', 'desktop/update.cjs',
  'src/application.mjs', 'src/desktop-plugin-assets.mjs', 'src/plugin-host.mjs', 'src/release-version.json', 'src/server.mjs',
  'public/src/cloud-plugin-assets.mjs', 'public/index.html', 'public/read-share.html',
  'plugins/writing-friends/plugin.json', 'plugins/writing-friends/client.js',
  'plugins/writing-friends/client.css', 'plugins/writing-friends/server.mjs', 'build/icon.png',
  'package.json', 'package-lock.json', 'scripts/build.mjs', 'scripts/check-release-version.mjs',
];
const outputs = ['public/dist/app.js', 'public/dist/editor-engines.js', 'public/dist/app.css'];
const [mode, candidate = '', manifestFile, ...extra] = process.argv.slice(2);
assert.equal(process.platform, 'win32', 'Windows only');
assert.ok(['check', 'pack', 'verify'].includes(mode) && /^RC(?:[2-9]|[1-9]\d+)$/.test(candidate)
  && (mode === 'verify' ? Boolean(manifestFile) : !manifestFile) && !extra.length,
'Usage: node scripts/pc-cloud-candidate.mjs check|pack RC2 | verify RC2 _tmp/<run>/evidence.json');
const rc = candidate.toLowerCase();
const artifactName = `翎-PC端-x64-${version}-云端直连-${candidate}.zip`;
const read = (base, file) => fs.readFile(path.join(base, file), 'utf8');
const json = async (base, file) => JSON.parse(await read(base, file));
const digest = text => createHash('sha256').update(text).digest('hex');
async function hash(file) {
  const h = createHash('sha256');
  for await (const bytes of createReadStream(file)) h.update(bytes);
  return h.digest('hex');
}
function cmd(exe, args, cwd = root, env = process.env) {
  const r = spawnSync(exe, args, { cwd, env, encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
  if (r.error) throw r.error;
  assert.equal(r.status, 0, `${exe} ${args.join(' ')}: ${r.status ?? r.signal}\n${r.stdout}\n${r.stderr}`);
  return r.stdout;
}
async function exists(file) {
  try { await fs.lstat(file); return true; }
  catch (e) { if (e.code === 'ENOENT') return false; throw e; }
}
async function newRun() {
  await fs.mkdir(tmp, { recursive: true });
  assert.equal(await fs.realpath(tmp), path.join(await fs.realpath(root), '_tmp'), 'Do not stage through a link');
  return fs.mkdtemp(path.join(tmp, `pc-cloud-${rc}-`));
}
async function verifyOfficial() {
  for (const [file, expected] of official) assert.equal(await hash(path.join(release, file)), expected, file);
}
function allowed(file) {
  return /^desktop\/[^/]+\.cjs$/.test(file) || /^src\/[^/]+\.mjs$/.test(file)
    || /^public\/(?:favicon\.svg|index\.html|read-share\.html|styles\.css)$/.test(file)
    || /^public\/(?:js|src|styles)\/(?:[\w-]+\/)*[\w.-]+\.(?:js|mjs|css)$/.test(file)
    || /^plugins\/[a-z0-9-]+\/(?:plugin\.json|[\w.-]+\.(?:js|mjs|css|md))$/.test(file)
    || /^plugins\/ebook-reader\/vendor\/pdfjs\/(?:[\w-]+\/)*(?:LICENSE[\w-]*|[\w.-]+\.(?:md|js|mjs|bcmap|icc|pfb|ttf|wasm))$/.test(file)
    || required.includes(file);
}
async function inputs() {
  const listed = cmd('git.exe', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--',
    'desktop', 'src', 'public', 'plugins', ...required]);
  const files = [...new Set(listed.split('\0').filter(f => f && allowed(f)))].sort();
  for (const f of required) assert.ok(files.includes(f), `Missing or Git-ignored input: ${f}`);
  const realRoot = await fs.realpath(root);
  for (const f of files) {
    const absolute = path.join(root, f);
    assert.ok((await fs.lstat(absolute)).isFile(), `Non-regular input: ${f}`);
    assert.equal(await fs.realpath(absolute), path.join(realRoot, f), `Linked input: ${f}`);
  }
  assert.equal((await json(root, 'src/release-version.json')).version, version);
  assert.equal((await json(root, 'plugins/writing-friends/plugin.json')).version, '1.2.0');
  console.log(cmd(process.execPath, ['scripts/check-release-version.mjs']).trim());
  return files;
}
async function hashes(base, files) {
  const rows = [];
  for (let i = 0; i < files.length; i += 16) {
    rows.push(...await Promise.all(files.slice(i, i + 16).map(async f => [f, await hash(path.join(base, f))])));
  }
  return Object.fromEntries(rows);
}
async function tree(base, dir = '') {
  const files = [];
  for (const entry of await fs.readdir(path.join(base, dir), { withFileTypes: true })) {
    const f = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await tree(base, f));
    else { assert.ok(entry.isFile(), `Non-regular payload entry: ${f}`); files.push(f); }
  }
  return files.sort();
}
async function copyInputs(files, target) {
  for (const f of files) {
    const dest = path.join(target, f);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.copyFile(path.join(root, f), dest);
  }
}
function launcher(appDir) {
  return [
    '@echo off',
    'setlocal DisableDelayedExpansion',
    'if not defined LOCALAPPDATA exit /b 2',
    `set "BASE=%LOCALAPPDATA%\\LingPCCloudPreview\\${rc}"`,
    `set "TARGET=%BASE%\\${appDir}"`,
    'set "LING_DESKTOP_USERDATA=%BASE%\\profile"',
    'set "LING_DESKTOP_DATA=%BASE%\\profile\\data"',
    'set "LING_DESKTOP_CLOUD_URL="',
    'set "LING_UPDATE_URL="',
    'set "ELECTRON_RUN_AS_NODE="',
    'if not exist "%TARGET%\\.ready" (',
    '  call :stage',
    '  if errorlevel 1 goto failed',
    ')',
    'if not exist "%TARGET%\\runtime\\electron.exe" goto failed',
    'if not exist "%TARGET%\\app\\desktop\\main.cjs" goto failed',
    'if /i "%~1"=="--stage-only" exit /b 0',
    'pushd "%TARGET%\\app" || goto failed',
    'start "" "%TARGET%\\runtime\\electron.exe" --user-data-dir="%LING_DESKTOP_USERDATA%" .',
    'set "RESULT=%errorlevel%"',
    'popd',
    'if not "%RESULT%"=="0" goto failed',
    'exit /b 0',
    '',
    ':stage',
    'if exist "%TARGET%" exit /b 2',
    'if not exist "%~dp0runtime\\electron.exe" exit /b 2',
    'if not exist "%~dp0app\\desktop\\main.cjs" exit /b 2',
    'set "STAGE=%TARGET%-staging-%RANDOM%-%RANDOM%"',
    'if exist "%STAGE%" exit /b 2',
    'mkdir "%STAGE%" || exit /b 2',
    'robocopy "%~dp0runtime" "%STAGE%\\runtime" /E /XJ /R:0 /W:0 /NFL /NDL /NJH /NJS /NP',
    'if errorlevel 8 exit /b 2',
    'robocopy "%~dp0app" "%STAGE%\\app" /E /XJ /R:0 /W:0 /NFL /NDL /NJH /NJS /NP',
    'if errorlevel 8 exit /b 2',
    'echo ready>"%STAGE%\\.ready" || exit /b 2',
    `ren "%STAGE%" ${appDir}`,
    'if errorlevel 1 exit /b 2',
    'if not exist "%TARGET%\\.ready" exit /b 2',
    'exit /b 0',
    '',
    ':failed',
    'echo Ling PC Cloud Preview could not launch. Existing book libraries were not migrated.',
    'echo Preview files: "%BASE%"',
    'if /i not "%~1"=="--stage-only" pause',
    'exit /b 2',
    '',
  ].join('\r\n');
}

async function verify(zip, evidence, run) {
  assert.equal(evidence.candidate, candidate);
  assert.equal(evidence.version, version);
  assert.match(evidence.appDir, /^app-0\.2\.4-[a-f0-9]{16}$/);
  assert.match(evidence.zipSha256, /^[a-f0-9]{64}$/);
  assert.equal(evidence.baselineSha256, baselineSha);
  assert.equal(await hash(zip), evidence.zipSha256, 'ZIP SHA-256');
  const dir = path.join(run, 'unpacked');
  await fs.mkdir(dir);
  const entries = cmd('tar.exe', ['-tf', zip], run).trimEnd().split(/\r?\n/);
  assert.equal(new Set(entries.map(x => x.replace(/\/$/, '').toLowerCase())).size, entries.length, 'Duplicate ZIP paths');
  for (const f of entries) {
    assert.ok(/^(?:Launch-Ling\.cmd|README\.txt|(?:app|runtime)(?:\/[^/:\\]+)*\/?)$/.test(f)
      && !f.split('/').some(s => s === '..' || s === '.'), `Unexpected ZIP entry: ${f}`);
  }
  cmd('tar.exe', ['-xf', zip, '-C', dir], run);
  assert.deepEqual(await hashes(dir, await tree(dir)), evidence.payload, 'Extracted payload differs from staged payload');
  assert.equal(await read(dir, 'Launch-Ling.cmd'), launcher(evidence.appDir));
  assert.equal((await json(dir, 'app/src/release-version.json')).version, version);
  assert.equal((await json(dir, 'app/plugins/writing-friends/plugin.json')).version, '1.2.0');
  assert.equal((await read(dir, 'runtime/version')).trim(), runtimeVersion);
  const local = path.join(run, 'isolated-local');
  const stale = path.join(local, 'LingPCCloudPreview', 'cloud-rc1');
  const formal = path.join(local, 'LingPC', 'profile');
  for (const d of [stale, formal]) {
    await fs.mkdir(d, { recursive: true });
    await fs.writeFile(path.join(d, '.ready'), 'existing-sentinel');
  }
  const env = { ...process.env, LOCALAPPDATA: local };
  for (let i = 0; i < 2; i++) cmd('cmd.exe', ['/d', '/c', 'Launch-Ling.cmd', '--stage-only'], dir, env);
  const preview = path.join(local, 'LingPCCloudPreview', rc);
  const staged = path.join(preview, evidence.appDir);
  assert.deepEqual(await fs.readdir(preview), [evidence.appDir], 'Launcher wrote outside the candidate stage');
  assert.equal((await read(staged, '.ready')).trim(), 'ready');
  const files = (await tree(staged)).filter(f => f !== '.ready');
  const expected = Object.fromEntries(Object.entries(evidence.payload).filter(([f]) => /^(app|runtime)\//.test(f)));
  assert.deepEqual(await hashes(staged, files), expected, 'Launcher stage differs from verified ZIP');
  for (const d of [stale, formal]) {
    assert.deepEqual(await fs.readdir(d), ['.ready']);
    assert.equal(await read(d, '.ready'), 'existing-sentinel');
  }
  const server = cmd(path.join(staged, 'runtime', 'electron.exe'), ['src/server.mjs', '--help'],
    path.join(staged, 'app'), { ...env, ELECTRON_RUN_AS_NODE: '1' });
  assert.match(server, /127\.0\.0\.1/, 'Bundled server imports under the bundled Electron runtime');
  console.log(`Verified ${files.length} staged files; two --stage-only invocations, no profile created or migrated.`);
  console.log(`Bundled service loaded in Electron ${runtimeVersion} Node mode (--help; no service started).`);
}

if (mode === 'check') {
  const files = await inputs();
  await verifyOfficial();
  console.log(`Preflight OK: ${files.length} source files; formal ZIP, APK, web archive and RC1 SHA-256 match. No package written.`);
} else if (mode === 'verify') {
  const evidence = JSON.parse(await fs.readFile(path.resolve(manifestFile), 'utf8'));
  const zip = path.join(release, artifactName);
  assert.equal(await read(release, `${artifactName}.sha256`), `${evidence.zipSha256}  ${artifactName}\n`);
  await verifyOfficial();
  const run = await newRun();
  console.log(`Verification workspace: ${run}`);
  await verify(zip, evidence, run);
  console.log(`${evidence.zipSha256}  ${artifactName}`);
} else {
  const zip = path.join(release, artifactName);
  for (const name of [zip, `${zip}.sha256`]) assert.ok(!await exists(name), `Will not overwrite ${name}`);
  await verifyOfficial();
  const files = await inputs();
  const source = await hashes(root, files);
  const run = await newRun();
  console.log(`Packaging workspace: ${run}`);
  const snapshot = path.join(run, 'snapshot');
  const payload = path.join(run, 'payload');
  const app = path.join(payload, 'app');
  await copyInputs(files, snapshot);
  assert.deepEqual(await hashes(snapshot, files), source, 'Source changed while freezing build inputs; retry after edits stop');
  const lock = await json(snapshot, 'package-lock.json');
  assert.equal((await json(root, 'node_modules/esbuild/package.json')).version, lock.packages['node_modules/esbuild'].version);
  console.log(cmd(process.execPath, ['scripts/check-release-version.mjs'], snapshot).trim());
  console.log(cmd(process.execPath, ['scripts/build.mjs'], snapshot).trim());
  for (const f of [...files.filter(f => !f.startsWith('scripts/') && f !== 'package-lock.json'), ...outputs]) {
    const dest = path.join(app, f);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.copyFile(path.join(snapshot, f), dest);
  }
  const baseline = path.join(release, baselineName);
  cmd('tar.exe', ['-xf', baseline, '-C', payload, 'runtime', 'app/node_modules'], run);
  assert.equal((await read(payload, 'runtime/version')).trim(), runtimeVersion);
  for (const name of dependencies) {
    const f = `node_modules/${name}`;
    assert.equal((await json(app, `${f}/package.json`)).version, lock.packages[f].version, `Vendored ${name} lock version`);
  }
  const appFiles = await hashes(payload, await tree(payload));
  const appDir = `app-${version}-${digest(JSON.stringify(appFiles)).slice(0, 16)}`;
  await fs.writeFile(path.join(payload, 'Launch-Ling.cmd'), launcher(appDir), 'ascii');
  await fs.writeFile(path.join(payload, 'README.txt'), '\uFEFF' + [
    `翎 PC端 · 云端直连测试候选 ${candidate}（基于 ${version}）`,
    '完整解压至新目录，双击 Launch-Ling.cmd。',
    `测试使用独立的 %LOCALAPPDATA%\\LingPCCloudPreview\\${rc}\\profile，不迁移正式版或旧候选书稿。`,
    '在左侧栏点击「连接服务器」；在窗口菜单选择「返回本机书房」可切回。',
    '请先用测试账号和测试稿；不启用自动更新。', '',
  ].join('\r\n'), 'utf8');
  const stagedZip = path.join(run, artifactName);
  cmd('tar.exe', ['-a', '-cf', stagedZip, 'Launch-Ling.cmd', 'README.txt', 'app', 'runtime'], payload);
  const evidence = {
    candidate, version, runtimeVersion, baselineSha256: baselineSha, rc1Sha256: rc1Sha,
    gitHead: cmd('git.exe', ['rev-parse', 'HEAD']).trim(), source, appDir,
    payload: await hashes(payload, await tree(payload)), zipSha256: await hash(stagedZip),
  };
  await verify(stagedZip, evidence, run);
  await verifyOfficial();
  const evidenceFile = path.join(run, 'evidence.json');
  await fs.writeFile(evidenceFile, JSON.stringify(evidence, null, 2) + '\n', { flag: 'wx' });
  // Hard links publish completed files on the same volume, atomically and without overwriting.
  const stagedSha = `${stagedZip}.sha256`;
  const line = `${evidence.zipSha256}  ${artifactName}\n`;
  await fs.writeFile(stagedSha, line, { flag: 'wx' });
  await fs.link(stagedZip, zip);
  await fs.link(stagedSha, `${zip}.sha256`);
  assert.equal(await fs.realpath(run), run, 'Do not unlink temporary aliases through a link');
  await fs.unlink(stagedSha);
  await fs.unlink(stagedZip);
  console.log(line.trim());
  console.log(`Evidence: ${evidenceFile}`);
}
