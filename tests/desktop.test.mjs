import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const desktop = require('../desktop/lib.cjs');

test('PC端云端地址：保留 HTTPS 端口与部署子目录，不接受凭据或明文 HTTP', () => {
  const normalize = desktop.normalizeCloudBookroomUrl;
  assert.equal(normalize(' https://Books.Example:8443/ling '), 'https://books.example:8443/ling/');
  assert.equal(normalize('http://192.0.2.10:8080/ling', { allowHttp: true }), 'http://192.0.2.10:8080/ling/');
  assert.throws(() => normalize('http://user@books.example/', { allowHttp: true }));
  for (const input of ['http://192.0.2.10/', 'file:///tmp/ling', 'https://user:password@books.example/',
    'https://@books.example/', 'https://books.example/?token=test', 'https://books.example/#',
    'https://books.example\\path', 'https://books.example/space here', 'https://',
    'https:///books.example/', 'https:////books.example/', null]) assert.throws(() => normalize(input));
});

test('PC端连接地址：下次优先使用已保存地址，缺失或损坏时才使用启动配置', t => {
  mkdirSync('_tmp', { recursive: true });
  const root = mkdtempSync(path.resolve('_tmp', 'bookroom-address-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'cloud-bookroom.json');
  const fallback = 'https://fallback.example/';
  assert.equal(desktop.readCloudBookroomAddress(file, fallback), fallback);
  writeFileSync(file, JSON.stringify('http://books.example:8080/ling'));
  assert.equal(desktop.readCloudBookroomAddress(file, fallback), 'http://books.example:8080/ling/');
  writeFileSync(file, JSON.stringify('https://guest:secret@books.example/'));
  assert.equal(desktop.readCloudBookroomAddress(file, fallback), fallback);
  writeFileSync(file, '{');
  assert.equal(desktop.readCloudBookroomAddress(file, 'file:///tmp'), '');
  writeFileSync(file, JSON.stringify({ address: 'https://books.example/ling', autoConnect: true }));
  assert.deepEqual(desktop.readCloudBookroomSettings(file, fallback), { address: 'https://books.example/ling/', autoConnect: true });
  writeFileSync(file, JSON.stringify({ address: 'https://books.example/', autoConnect: 'true' }));
  assert.equal(desktop.readCloudBookroomSettings(file, fallback).autoConnect, false);
});

test('PC端为完整 HTTPS 书房地址隔离设备授权，不依赖自动打开', () => {
  const partition = desktop.cloudBookroomPartition;
  const first = partition('https://books.example/ling/');
  assert.match(first, /^persist:ling-cloud-device-v2-[a-f0-9]{64}$/);
  assert.equal(partition('https://BOOKS.example:443/ling'), first);
  assert.notEqual(partition('https://books.example/another/'), first);
  assert.notEqual(partition('https://books.example:8443/ling/'), first);
  assert.notEqual(partition('https://other.example/ling/'), first);
  assert.equal(partition('http://books.example/'), null);
});

test('PC端云端窗口导航：允许同源登录与路由，拒绝跨源和协议降级', () => {
  const navigation = desktop.createCloudBookroomNavigation('https://books.example:8443/ling');
  assert.equal(navigation.startUrl, 'https://books.example:8443/ling/');
  assert.equal(navigation.allows('https://books.example:8443/login?next=%2Fling'), true);
  assert.equal(navigation.allows('https://books.example:8443/ling/#chapter'), true);
  const http = desktop.createCloudBookroomNavigation('http://books.example/ling', { allowHttp: true });
  assert.equal(http.allows('http://books.example/login'), true);
  assert.equal(http.allows('http://other.example/login'), false);
  assert.equal(http.allows('https://books.example/login'), false);
  for (const target of ['http://books.example:8443/ling/', 'https://books.example/ling/',
    'https://books.example.evil.invalid:8443/ling/', 'https://user@books.example:8443/ling/',
    'http://127.0.0.1:8443/', 'blob:https://books.example:8443/token', '/login']) {
    assert.equal(navigation.allows(target), false, target);
  }
});

test('PC端云端窗口事件：拒绝弹窗和跨源顶层跳转，保留嵌入框架重定向', () => {
  const contents = new EventEmitter();
  contents.setWindowOpenHandler = handler => { contents.popup = handler; };
  desktop.bindCloudBookroomNavigation(contents, desktop.createCloudBookroomNavigation('https://books.example/'));
  const external = 'https://player.example/';
  function blocked(name, details, ...args) {
    let prevented = false;
    contents.emit(name, { ...details, preventDefault() { prevented = true; } }, ...args);
    return prevented;
  }
  assert.deepEqual(contents.popup({ url: external }), { action: 'deny' });
  assert.equal(blocked('will-navigate', { url: external }), true);
  assert.equal(blocked('will-redirect', { url: external, isMainFrame: true }), true);
  assert.equal(blocked('will-redirect', { url: external, isMainFrame: false }), false);
  assert.equal(blocked('will-redirect', {}, external, false, true), true);
  assert.equal(blocked('will-redirect', { url: 'https://books.example/login', isMainFrame: true }), false);
});

test('原生退出：只等待已成功启动且仍在运行的书库进程', () => {
  const running = { pid: 100, exitCode: null, signalCode: null };
  assert.equal(desktop.serviceProcessIsRunning(running), true);
  for (const stopped of [null, { ...running, pid: undefined }, { ...running, exitCode: 0 },
    { ...running, exitCode: 1 }, { ...running, signalCode: 'SIGTERM' }]) {
    assert.equal(desktop.serviceProcessIsRunning(stopped), false);
  }
});

test('原生窗口：保存失败默认保留窗口，重试成功后关闭，重复点击不会重复保存', async () => {
  const win = new EventEmitter();
  let destroyed = false, enabled = true, saves = 0, prompts = 0, persisted = 0;
  let release;
  win.isDestroyed = () => destroyed;
  win.setEnabled = value => { enabled = value; };
  win.close = () => {
    let prevented = false;
    win.emit('close', { preventDefault() { prevented = true; } });
    if (!prevented) destroyed = true;
  };
  const drain = () => new Promise(resolve => setImmediate(resolve));
  desktop.guardWindowClose(win, {
    save: () => {
      saves++;
      win.setEnabled(false);
      return saves === 1 ? new Promise(resolve => { release = resolve; }) : true;
    },
    confirmDiscard: () => { prompts++; return false; },
    onClose: () => { persisted++; },
  });
  let quitDeferred = 0;
  const quitEvent = { preventDefault() { quitDeferred++; } };
  assert.equal(desktop.deferQuitUntilWindowCloses(quitEvent, win, false), true);
  win.close();
  assert.equal(quitDeferred, 1);
  assert.equal(saves, 1);
  assert.equal(destroyed, false);
  release(false);
  await drain();
  assert.equal(prompts, 1);
  assert.equal(enabled, true);
  assert.equal(persisted, 0);
  assert.equal(desktop.deferQuitUntilWindowCloses(quitEvent, win, false), true);
  await drain();
  assert.equal(saves, 2);
  assert.equal(destroyed, true);
  assert.equal(persisted, 1);
  assert.equal(desktop.deferQuitUntilWindowCloses(quitEvent, win, false), false);
  assert.equal(desktop.deferQuitUntilWindowCloses(quitEvent, { isDestroyed: () => false }, true), false);
  assert.equal(quitDeferred, 2);
});

test('安装前书库保存回执必须匹配请求；拒绝失败、退出和超时', async () => {
  for (const scenario of ['saved', 'unsaved', 'exit', 'timeout', 'write-error']) {
    const child = new EventEmitter();
    child.exitCode = null;
    child.stdout = new EventEmitter();
    child.stdin = { writable:true, write(command, callback) {
      assert.match(command, /^prepare-exit [a-f0-9]{32}\n$/);
      const token = command.trim().split(' ')[1];
      child.stdout.emit('data', '[ling] saved unrelated\n');
      if (scenario === 'saved' || scenario === 'unsaved') {
        child.stdout.emit('data', `[ling] ${scenario} ${token.slice(0,8)}`);
        child.stdout.emit('data', `${token.slice(8)}\r\n`);
      } else if (scenario === 'exit') child.emit('exit', 1);
      else if (scenario === 'write-error') callback(new Error('closed pipe'));
    }};
    assert.equal(await desktop.confirmServerSaved(child, 20), scenario === 'saved');
    assert.equal(child.stdout.listenerCount('data'), 0);
    assert.equal(child.listenerCount('exit'), 0);
    assert.equal(child.listenerCount('error'), 0);
  }
  assert.equal(await desktop.confirmServerSaved(null), false);
});

test('书库保存请求失败后，迟到的管道错误不会成为未处理异常', async () => {
  const child = Object.assign(new EventEmitter(), { exitCode: null, stdout: new EventEmitter(), stdin: new EventEmitter() });
  const error = Object.assign(new Error('closed pipe'), { code: 'EPIPE' });
  child.stdin.writable = true;
  child.stdin.write = (_command, callback) => callback(error);
  const messages = [];
  desktop.observeServiceInputErrors(child, message => messages.push(message));
  assert.equal(await desktop.confirmServerSaved(child), false);
  assert.doesNotThrow(() => child.stdin.emit('error', error));
  assert.deepEqual(messages, ['local server input pipe failed: closed pipe']);
});

test('桌面端：只接受本机服务日志里的 HTTP 回环地址', () => {
  const output = '\n  翎 · 把故事写下去\n  本地地址：http://127.0.0.1:61842\n  数据目录：C:\\temp\\data\n';
  assert.equal(desktop.parseServerUrl(output), 'http://127.0.0.1:61842');
  assert.equal(desktop.parseServerUrl('本地地址：http://localhost:4317/\r\n'), 'http://localhost:4317');
  const partial = '本地地址：http://127.0.0.1:61';
  assert.equal(desktop.parseServerUrl(partial), null);
  assert.equal(desktop.parseServerUrl(partial + '842\n'), 'http://127.0.0.1:61842');
  for (const address of ['http://192.168.1.8:4317', 'https://127.0.0.1:4317',
    'http://127.0.0.1:not-a-port', 'http://127.0.0.1:4317/extra/..', 'http://127.0.0.1:4317/?x=1',
    'http://127.0.0.1:0', 'http://127.0.0.1:65536']) {
    assert.equal(desktop.parseServerUrl(`本地地址：${address}\n`), null);
  }
  assert.equal(desktop.parseServerUrl('no address here'), null);
});

test('桌面端：服务参数固定回环，数据目录可用环境变量覆盖', () => {
  const args = desktop.buildServerArgs('C:\\app\\src\\server.mjs', 'C:\\Users\\me\\AppData\\Ling\\data');
  assert.deepEqual(args.slice(1), ['--host', '127.0.0.1', '--port', '0', '--data', 'C:\\Users\\me\\AppData\\Ling\\data']);
  assert.equal(path.resolve(desktop.resolveDataDir('C:\\default', {})), path.resolve('C:\\default'));
  const override = desktop.resolveDataDir('C:\\default', { LING_DESKTOP_DATA: './custom-data' });
  assert.equal(override, path.resolve('./custom-data'));
});

test('桌面端：恢复窗口尺寸会校验范围，且记住最大化状态', () => {
  assert.deepEqual(desktop.normalizeWindowState(null), { width: 1320, height: 850, maximized: false });
  assert.deepEqual(desktop.normalizeWindowState({ width: 100, height: 90000, maximized: true }), { width: 960, height: 3500, maximized: true });
  assert.deepEqual(desktop.normalizeWindowState({ width: 'abc', height: 700, maximized: 'yes' }), { width: 1320, height: 700, maximized: false });
});

test('桌面端：自动更新仅允许安全的 HTTPS 地址', () => {
  assert.equal(desktop.validateUpdateUrl('https://updates.example.com/ling'), 'https://updates.example.com/ling/');
  assert.equal(desktop.validateUpdateUrl('https://updates.example.com/ling/?token=nope#x'), 'https://updates.example.com/ling/');
  assert.throws(() => desktop.validateUpdateUrl('http://updates.example.com/ling'), /HTTPS/);
  assert.throws(() => desktop.validateUpdateUrl('http://updates.example.com/ling', true), /HTTPS/);
  assert.throws(() => desktop.validateUpdateUrl('https://user:pass@updates.example.com/ling'), /账号密码/);
  assert.throws(() => desktop.validateUpdateUrl('not-a-url'), /有效的 URL/);
  assert.equal(desktop.validateUpdateUrl(''), null);
});

const { setupUpdates, verifyPinnedInstaller } = require('../desktop/update.cjs');
const url = 'https://updates.example.com/ling/';
const pin = 'A'.repeat(64);
const digest = Buffer.alloc(64, 42).toString('base64');
function fixture({ answers = [true,true], signature = null, saved = true, pinned = true, version = '1.1.0', current = '1.0.0', files = [{url:'setup.exe',sha512:digest}], hashInstaller = () => digest, installer = 'setup.exe' } = {}) {
  const calls = [];
  const config = { provider:'generic', url, publisherName:['Test Publisher'], signerCertificateSha256:pin.toLowerCase() };
  const updater = {
    configOnDisk:{value:Promise.resolve(config)}, on() {}, setFeedURL() {},
    currentVersion: { version: current },
    checkForUpdates() { calls.push('check'); return {isUpdateAvailable:true,updateInfo:{version, files}}; },
    downloadUpdate() { calls.push('download'); return [installer]; },
    verifySignature(file) { calls.push(file); return signature; },
    quitAndInstall() { calls.push('install'); }
  };
  const hooks = { log() {}, hashInstaller: hashInstaller ?? undefined, ask:()=>answers.shift(), save(){calls.push('save');return saved;}, stopService(){calls.push('stop');return true;}, verifyPinned(file,pins){assert.equal(file,installer);assert.deepEqual(pins,[pin]);return pinned;} };
  return {calls,config,updater,hooks,run:async()=> (await setupUpdates(updater,url,hooks))()};
}
test('更新：在磁盘上复核 SHA-512，拒绝保存期间发生变化的文件', async () => {
  const scratch = path.resolve('_tmp');
  mkdirSync(scratch, { recursive: true });
  const root = mkdtempSync(path.join(scratch, 'update-digest-'));
  try {
    const installer = path.join(root, 'setup.exe');
    const original = Buffer.alloc(128 * 1024, 42);
    writeFileSync(installer, original, { flag: 'wx' });
    const options = { installer, hashInstaller: null, files: [{
      url: 'setup.exe', sha512: createHash('sha512').update(original).digest('base64')
    }] };
    const valid = fixture(options);
    await valid.run();
    assert.equal(valid.calls.at(-1), 'install');
    const changed = fixture(options);
    changed.hooks.save = () => {
      changed.calls.push('save');
      writeFileSync(installer, Buffer.alloc(original.length, 43));
      return true;
    };
    await assert.rejects(changed.run(), /安装包与更新清单不一致/);
    assert.ok(changed.calls.includes('save'));
    assert.ok(!changed.calls.includes('install'));
  } finally {
    if (path.dirname(root) === scratch && path.basename(root).startsWith('update-digest-')) {
      rmSync(root, { recursive: true, force: true });
    }
  }
});
test('更新：拒绝不匹配的清单和安装文件', async () => {
  const web = fixture();
  web.updater.checkForUpdates = () => {
    web.calls.push('check');
    return { isUpdateAvailable: true, updateInfo: {
      version: '1.1.0', files: [{url:'setup.exe',sha512:digest}],
      packages: { x64: { path: 'payload.7z', sha512: digest } }
    } };
  };
  await assert.rejects(web.run(), /不接受附加包/);
  assert.deepEqual(web.calls, ['check']);
  assert.equal(web.updater.disableWebInstaller, true);
  assert.equal(web.updater.disableDifferentialDownload, true);
  for (const files of [[], [{url:'https://other.example.com/setup.exe',sha512:digest}],
    [{url:'setup.exe',sha512:'invalid'}], [{url:'setup.exe',sha512:digest},{url:'other.exe',sha512:digest}]]) {
    const f = fixture({files});
    await assert.rejects(f.run(), /更新清单/);
    assert.deepEqual(f.calls,['check']);
  }
  const mismatch = fixture({hashInstaller:()=> 'wrong'});
  await assert.rejects(mismatch.run(), /不一致/);
  assert.ok(!mismatch.calls.includes('save'));
  let checks = 0;
  const replaced = fixture({hashInstaller:()=> ++checks===1 ? digest : 'wrong'});
  await assert.rejects(replaced.run(), /不一致/);
  assert.ok(replaced.calls.includes('save'));
  assert.ok(!replaced.calls.includes('install'));
});
test('更新：同版本、旧版本和非正式版本不提示或下载', async () => {
  for (const version of ['1.10.0', '1.9.99', '1.11.0-beta.1', '01.11.0', '9999999999999999.0.0', null]) {
    const f = fixture({ version, current: '1.10.0' });
    await f.run();
    assert.deepEqual(f.calls, ['check']);
  }
  const newer = fixture({ version: '1.10.0', current: '1.9.99' });
  await newer.run();
  assert.equal(newer.calls.at(-1), 'install');
});
test('更新：无签名发布者或源不匹配时不访问网络', async()=>{
  for(const change of [{publisherName:[]},{publisherName:null},{signerCertificateSha256:undefined},{signerCertificateSha256:'invalid'},{url:'https://other.example.com/'}]) {
    const f=fixture(); Object.assign(f.config,change); await assert.rejects(f.run(),/发布者/); assert.deepEqual(f.calls,[]);
  }
});
test('更新：取消下载、拒绝安装、签名失败及未保存均不安装',async()=>{
  const no=fixture({answers:[false]}); await no.run(); assert.deepEqual(no.calls,['check']);
  const later=fixture({answers:[true,false]}); await later.run(); assert.deepEqual(later.calls,['check','download','setup.exe']);
  const bad=fixture({signature:'invalid'}); await assert.rejects(bad.run(),/签名/); assert.ok(!bad.calls.includes('save'));
  const unpinned=fixture({pinned:false}); await assert.rejects(unpinned.run(),/签名/); assert.ok(!unpinned.calls.includes('save'));
  const dirty=fixture({saved:false}); await assert.rejects(dirty.run(),/保存/); assert.ok(!dirty.calls.includes('install'));
  const ok=fixture(); await ok.run(); assert.deepEqual(ok.calls,['check','download','setup.exe','save','stop','setup.exe','install']);
  assert.equal(ok.updater.autoInstallOnAppQuit,false);assert.equal(ok.updater.autoDownload,false);
});

test('更新：等待用户确认和保存后签名失效，不启动安装',async()=>{
  const f=fixture();
  let checks=0;
  f.updater.verifySignature=()=>++checks===1?null:'signature changed';
  await assert.rejects(f.run(),/签名/);
  assert.equal(checks,2);
  assert.deepEqual(f.calls,['check','download','save','stop']);
});

test('更新：书库必须正常退出才能启动安装', async () => {
  for (const scenario of ['clean', 'nonzero', 'signal', 'timeout', 'write-error']) {
    const f = fixture();
    const child = new EventEmitter();
    child.exitCode = null;
    child.stdin = { writable: true, end(callback) {
      f.calls.push('stop');
      if (scenario === 'clean') child.emit('exit', 0, null);
      if (scenario === 'nonzero') child.emit('exit', 1, null);
      if (scenario === 'signal') child.emit('exit', null, 'SIGTERM');
      if (scenario === 'write-error') callback(new Error('closed pipe'));
    } };
    f.hooks.stopService = () => desktop.awaitCleanServiceExit(child, 30);
    if (scenario === 'clean') { await f.run(); assert.equal(f.calls.at(-1), 'install'); }
    else { await assert.rejects(f.run(), /书库未正常关闭/); assert.equal(f.calls.at(-1), 'stop'); }
    assert.equal(child.listenerCount('exit'), 0);
    assert.ok(f.calls.indexOf('save') < f.calls.indexOf('stop'));
  }
});

test('更新：证书验证器仅接受合法的固定指纹，超时、输出异常或不匹配均拒绝',async()=>{
  const installer=String.raw`C:\更新目录\Writing's setup.exe`;
  for(const [error,out,stderr,accepted] of [[null,pin+'\r\n','',true],[null,'B'.repeat(64),'',false],[null,pin,'warning',false],[null,'','',false],[Error('timeout'),pin,'',false]]){
    const run=(exe,args,options,done)=>{
      assert.equal(exe,String.raw`C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe`);
      assert.ok(args.includes('-EncodedCommand'));
      assert.equal(options.env.LING_VERIFY_INSTALLER,installer);
      assert.equal(options.timeout,20000);
      done(error,out,stderr);
    };
    assert.equal(await verifyPinnedInstaller(installer,[pin],{run,systemRoot:String.raw`C:\Windows`}),accepted);
  }
});
