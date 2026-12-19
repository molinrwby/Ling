// Test the actual portable launcher in a disposable copy. Never instrument the user's package.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import assert from 'node:assert/strict';

const source = path.resolve(process.argv[2] || 'release/preview');
const embedded=fs.existsSync(path.join(source,'WebView2Loader.dll'));
const temp = path.resolve('_tmp');
fs.mkdirSync(temp, { recursive:true });
const root = fs.mkdtempSync(path.join(temp,'launcher-ui-'));
const profile = path.join(root,'书房数据');
const app = path.join(root,'win-unpacked');
const launcher = path.join(root,'启动翎.exe');
const html = path.join(app,'resources/app.asar.unpacked/public/index.html');
const env = {...process.env, TEMP:root, TMP:root};
delete env.ELECTRON_RUN_AS_NODE;

async function round(n) {
  const serviceStop=n===4;
  const proc = spawn(launcher, [], {env:{...env,LING_WINDOW_TEST_SERVICE_STOP:serviceStop?'1':'0'},cwd:root,stdio:'ignore'});
  const exit = once(proc,'exit');
  const deadline = setTimeout(()=>spawn('taskkill',['/pid',String(proc.pid),'/t','/f'],{stdio:'ignore'}),30000);
  try {
    const [code] = await exit;
    const library = JSON.parse(fs.readFileSync(path.join(profile,'data/library.json'),'utf8'));
    const titles = library.books.map(b=>b.title);
    console.log('launcher exit',code,titles);
    assert.equal(code,0,`launcher exited ${code}`);
    assert.ok(titles.filter(title=>title===`PASS${Math.min(n,2)}`).length>=Math.max(1,n-1), JSON.stringify(titles));
    assert.ok(!titles.some(t=>t.startsWith('FAIL')), JSON.stringify(titles));
    const compat = fs.existsSync(path.join(profile,'compat-mode.txt'));
    if(embedded){
      const log=fs.readFileSync(path.join(profile,'窗口.log'),'utf8');
      if(serviceStop) assert.match(log,/test service stop: editor preserved and notice displayed/);
      else {
        assert.ok(log.split('saved before close').length>n);
        assert.match(fs.readFileSync(path.join(profile,'webview-window.txt'),'utf8'), /^\d+,\d+,True$/);
        const initial=log.match(/test window initial (Normal|Maximized)/g);
        assert.equal(initial?.length,n);
        assert.equal(initial[n-1],n===2?'test window initial Maximized':'test window initial Normal');
      }
    }
    console.log(`PASS ${n}: ${embedded?'WebView2':compat?'Edge fallback':'Electron'}; ${titles.join(', ')}`);
  } finally { clearTimeout(deadline); }
}

console.log('Isolated package:',root);
fs.copyFileSync(path.join(source,'启动翎.exe'),launcher);
if(embedded)for(const name of ['Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll','WebView2Loader.dll'])fs.copyFileSync(path.join(source,name),path.join(root,name));
fs.cpSync(path.join(source,'win-unpacked'),app,{recursive:true});
const before = fs.readFileSync(html,'utf8');
assert.ok(before.includes('</body>'));
fs.writeFileSync(html,before.replace('</body>','<script type="module" src="/dist/check-ui.js"></script></body>'));
const probe=fs.readFileSync(new URL('./desktop-ui-probe.js',import.meta.url),'utf8');
fs.writeFileSync(path.join(path.dirname(html),'dist/check-ui.js'),embedded?probe.replace('window.close()',"document.title='LING_TEST_CLOSE'"):probe);
await round(1);
const settings=path.join(profile,'webview-window.txt');
const originalWindowState=embedded?fs.readFileSync(settings,'utf8'):null;
await wait(500);
await round(2);
if(embedded){
  assert.equal(fs.readFileSync(settings,'utf8'),originalWindowState,'normal bounds preserved after a maximized reopen');
  fs.writeFileSync(settings,'invalid test settings');
  await round(3);
  await round(4);
}
if (fs.existsSync(path.join(profile,'compat-mode.txt'))) {
  const log = fs.readFileSync(path.join(profile,'启动.log'),'utf8');
  assert.equal(log.match(/0x80000003/g)?.length,1,'Should only attempt Electron once after fallback');
}
if(path.dirname(root)===temp && path.basename(root).startsWith('launcher-ui-')) fs.rmSync(root,{recursive:true,force:true,maxRetries:3});
