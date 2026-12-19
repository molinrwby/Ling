import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');

test('Android 壳：Capacitor 配置、联网权限与明文局域网服务器支持', () => {
  const config = JSON.parse(read('capacitor.config.json'));
  assert.equal(config.appId, 'cn.ling.writing');
  assert.equal(config.appName, '翎');
  assert.equal(config.webDir, 'mobile/www');
  assert.equal(config.server.cleartext, true);
  const manifest = read('android/app/src/main/AndroidManifest.xml');
  assert.match(manifest, /android.permission.INTERNET/);
  assert.match(manifest, /android:usesCleartextTraffic="true"/);
  assert.match(manifest, /android:name="\.MainActivity"/);
});

test('Android 壳：服务器地址只保存在原生私有偏好，远程书房不暴露写入接口', () => {
  const activity = read('android/app/src/main/java/cn/ling/writing/MainActivity.java');
  const policy = read('android/app/src/main/java/cn/ling/writing/ServerUrlPolicy.java');
  assert.match(activity, /extends BridgeActivity/);
  assert.match(activity, /getSharedPreferences\(PREFS_NAME, Context\.MODE_PRIVATE\)/);
  assert.match(activity, /new CapConfig\.Builder\(this\)\.setServerUrl\(saved\)\.create\(\)/);
  assert.match(activity, /if \(!hasSavedServer && bridge != null/);
  assert.match(activity, /addJavascriptInterface\(new OnboardingBridge\(this\), "LingAndroid"\)/);
  assert.match(activity, /@JavascriptInterface/);
  assert.match(activity, /\.putString\(SERVER_URL_KEY, normalized\)\.commit\(\)/);
  assert.match(activity, /return ServerUrlPolicy\.normalize\(raw\)/);
  assert.match(policy, /!protocol\.equals\("http"\) && !protocol\.equals\("https"\)/);
  assert.doesNotMatch(activity, /loadUrl\(|setJavaScriptEnabled\(|addJavascriptInterface\([^)]*,"[^"]*"\)\s*;/);
});

test('Android 引导页：规范化并校验服务器地址，保存由原生完成', () => {
  const page = read('mobile/www/index.html');
  assert.match(page, /连接你的书房/);
  assert.match(page, /viewport-fit=cover/);
  assert.doesNotMatch(page, /(?:src|href)=["']https?:\/\//);
  const script = page.match(/<script>([\s\S]*?)<\/script>/)?.[1];
  assert.ok(script, '内联引导脚本应存在');
  const listeners = [];
  const input = { value: '', focus() {}, addEventListener: (...a) => listeners.push(a) };
  const form = { addEventListener: (...a) => listeners.push(a) };
  const status = { textContent: '', classList: { add() {}, remove() {} } };
  const button = { disabled: false, textContent: '' };
  const calls = [];
  const sandbox = {
    URL,
    document: { getElementById: (id) => ({ 'server-form': form, 'server-url': input, 'connect-btn': button, status })[id] },
    window: { LingAndroid: { saveServerUrl(url) { calls.push(url); return 'ok'; } } }
  };
  vm.runInNewContext(`${script}\nthis.__normalize = normalizeServerUrl;`, sandbox);
  assert.equal(sandbox.__normalize(' http://192.168.1.20:4317/ '), 'http://192.168.1.20:4317');
  assert.equal(sandbox.__normalize('https://writer.example/ling//'), 'https://writer.example/ling');
  for (const bad of ['', '192.168.1.20:4317', 'ftp://example.com', 'file:///secret', 'http://u:p@example.com', 'http://example.com/?a=1', 'http://example.com/#x']) {
    assert.throws(() => sandbox.__normalize(bad));
  }
  const submit = listeners.find(([name, fn]) => name === 'submit')?.[1];
  let prevented = false;
  input.value = ' http://10.0.2.2:4317/ ';
  submit({ preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.deepEqual(calls, ['http://10.0.2.2:4317']);
  assert.equal(status.textContent, '已保存，正在打开书房…');
  assert.equal(button.disabled, true);
  sandbox.window.LingAndroid = null;
  button.disabled = false;
  submit({ preventDefault() {} });
  assert.equal(status.textContent, '请在 Android 应用内完成服务器地址设置。');
});

test('Android 工程：包含 Capacitor 原生依赖、可重建资源与本地化品牌图标', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.match(pkg.dependencies['@capacitor/core'], /^\^?6\.2\.4$/);
  assert.match(pkg.dependencies['@capacitor/android'], /^\^?6\.2\.4$/);
  assert.match(pkg.devDependencies['@capacitor/cli'], /^\^?6\.2\.4$/);
  assert.equal(pkg.scripts['cap:sync'], 'cap sync android');
  assert.match(read('android/app/build.gradle'), /applicationId "cn\.ling\.writing"/);
  assert.match(read('android/gradle.properties'), /android\.overridePathCheck=true/);
  assert.ok(fs.statSync(path.join(root, 'android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png')).size > 0);
  assert.match(read('android/app/src/main/res/values/strings.xml'), /<string name="app_name">翎<\/string>/);
  assert.match(read('android/app/src/main/res/values/ic_launcher_background.xml'), /#12372E/);
});

test('Android 更新：默认关闭，固定 HTTPS 同源，需用户确认且仅系统安装', () => {
  const activity = read('android/app/src/main/java/cn/ling/writing/MainActivity.java');
  const manifest = read('android/app/src/main/AndroidManifest.xml');
  const paths = read('android/app/src/main/res/xml/file_paths.xml');
  assert.match(activity, /UPDATE_MANIFEST_URL = ""/);
  assert.match(activity, /EXPECTED_SIGNER_SHA256 = ""/);
  assert.match(activity, /private static final long CHECK_INTERVAL_MS = 24L \* 60L \* 60L \* 1000L/);
  assert.match(activity, /latestCode <= installedVersionCode\(\)/);
  assert.match(activity, /setPositiveButton\("下载"/);
  assert.match(activity, /MessageDigest\.getInstance\("SHA-256"\)/);
  assert.match(activity, /candidate\.packageName/);
  assert.match(activity, /EXPECTED_SIGNER_SHA256\.equalsIgnoreCase\(signerHash\)/);
  assert.match(activity, /sameOrigin\(UPDATE_MANIFEST_URL, apkUrl\)/);
  assert.match(activity, /Intent\.ACTION_VIEW/);
  assert.doesNotMatch(activity, /PackageInstaller\.Session|\.install\(/);
  assert.match(manifest, /android\.permission\.REQUEST_INSTALL_PACKAGES/);
  assert.match(paths, /external-files-path name="updates" path="Download\/"/);
  assert.match(activity, /if \(UPDATE_MANIFEST_URL\.isEmpty\(\) \|\| EXPECTED_SIGNER_SHA256\.isEmpty\(\)\) return/);
});
