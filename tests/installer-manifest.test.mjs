import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, readdirSync, unlinkSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { createRequire } from 'node:module';
import { stageManifest } from '../scripts/stage-installer-manifest.mjs';
import { checkUpdateConfig } from '../scripts/check-update-config.mjs';

const require = createRequire(import.meta.url);
const { parseUpdateInfo, resolveFiles } = require('electron-updater/out/providers/Provider');
const { setupUpdates } = require('../desktop/update.cjs');
const embedUpdateConfig = require('../scripts/embed-update-config.cjs');

test('构建钩子：仅在显式启用强制签名的 NSIS 构建时写入更新配置', async () => {
  const scratch = path.resolve('_tmp');
  mkdirSync(scratch, { recursive: true });
  const root = mkdtempSync(path.join(scratch, 'embed-update-'));
  try {
    const resources = path.join(root, 'resources');
    mkdirSync(resources);
    const file = path.join(resources, 'app-update.yml');
    const feed = 'https://updates.example.invalid/ling/';
    const pin = 'a'.repeat(64);
    const env = { LING_BUILD_UPDATE_FEED: feed, LING_BUILD_UPDATE_PUBLISHER: 'Fixture', LING_BUILD_UPDATE_CERT_SHA256: pin };
    const packager = { forceCodeSigning: false, getResourcesDir: directory => path.join(directory, 'resources') };
    const context = { electronPlatformName: 'win32', appOutDir: root, targets: [{ name:'nsis' }], packager };
    await embedUpdateConfig(context, {});
    await embedUpdateConfig({ ...context, electronPlatformName: 'linux' }, env);
    await assert.rejects(embedUpdateConfig(context, env), /forced-signing NSIS/);
    packager.forceCodeSigning = true;
    await assert.rejects(embedUpdateConfig({ ...context, targets: [{ name:'dir' }] }, env), /forced-signing NSIS/);
    await assert.rejects(embedUpdateConfig(context, { LING_BUILD_UPDATE_FEED: feed }), /证书/);
    assert.equal(existsSync(file), false);
    await embedUpdateConfig(context, env);
    await checkUpdateConfig(root, feed, 'Fixture', pin);
    const original = readFileSync(file, 'utf8');
    assert.equal(JSON.parse(original).updaterCacheDirName, 'ling-writing-updater');
    await assert.rejects(embedUpdateConfig(context, { ...env, LING_BUILD_UPDATE_PUBLISHER:'Other' }), { code:'EEXIST' });
    assert.equal(readFileSync(file, 'utf8'), original);
  } finally {
    if (path.dirname(root) === scratch && path.basename(root).startsWith('embed-update-')) rmSync(root, { recursive:true, force:true });
  }
});

test('解包验收：更新源、发布者、证书指纹必须符合独立确认值', async () => {
  const scratch = path.resolve('_tmp');
  mkdirSync(scratch, { recursive: true });
  const root = mkdtempSync(path.join(scratch, 'update-config-'));
  try {
    const feed = 'https://updates.example.invalid/ling/';
    const pin = 'a'.repeat(64);
    const check = (...values) => checkUpdateConfig(root, ...values);
    const file = path.join(root, 'resources', 'app-update.yml');
    await assert.rejects(check(feed, 'Fixture', pin), {code:'ENOENT'});
    mkdirSync(path.dirname(file));
    const config = `provider: generic\nurl: ${feed}\npublisherName: Fixture\nsignerCertificateSha256: ${pin}\n`;
    writeFileSync(file, config);
    await check(feed, 'Fixture', pin.toUpperCase());
    await assert.rejects(check(feed, 'Other Publisher', pin), /packaged publisher differs/i);
    await assert.rejects(check(feed, 'Fixture', 'b'.repeat(64)), /packaged pin differs/i);
    await assert.rejects(check(`${feed}other/`, 'Fixture', pin), /更新源/);
    assert.equal(readFileSync(file, 'utf8'), config);
  } finally {
    if (path.dirname(root) === scratch && path.basename(root).startsWith('update-config-')) rmSync(root, { recursive:true, force:true });
  }
});

test('安装包清单：拒绝未验证或改动的文件，只生成一次本地清单', async () => {
  const scratch = path.resolve('_tmp');
  mkdirSync(scratch, { recursive: true });
  const root = mkdtempSync(path.join(scratch, 'installer-manifest-'));
  try {
    const file = path.join(root, 'Ling-Setup-1.2.3-x64.exe');
    const manifest = path.join(root, 'latest.yml');
    const pin = 'a'.repeat(64);
    const content = Buffer.from('inert fixture, not an executable');
    writeFileSync(file, content);
    await assert.rejects(stageManifest(file, pin, async () => false), /did not verify/);
    assert.equal(existsSync(manifest), false);
    await assert.rejects(stageManifest(file, pin, async () => {
      writeFileSync(file, 'changed size');
      return true;
    }), /changed while validating/);
    assert.equal(existsSync(manifest), false);
    writeFileSync(file, content);
    const verifier = async (candidate, pins, options) => {
      assert.equal(candidate, file);
      assert.deepEqual(pins, [pin.toUpperCase()]);
      assert.equal(options.expectedVersion, '1.2.3');
      return true;
    };
    assert.equal(await stageManifest(file, pin, verifier), manifest);
    const original = readFileSync(manifest, 'utf8');
    const feed = new URL('https://updates.example.invalid/ling/');
    const checksum = createHash('sha512').update(content).digest('base64');
    const info = parseUpdateInfo(original, 'latest.yml', new URL('latest.yml', feed));
    assert.deepEqual(info, { version: '1.2.3', files: [{
      url: path.basename(file), sha512: checksum, size: content.length
    }] });
    const [{ url, info: resolved, packageInfo }] = resolveFiles(info, feed);
    assert.equal(url.href, new URL(path.basename(file), feed).href);
    assert.equal(resolved.sha512, checksum);
    assert.equal(packageInfo, undefined);

    // Exercise the app's real manifest gate and streamed hash against that
    // parsed payload. Neither signature validation nor installation is real.
    const events = [];
    const updater = {
      configOnDisk: { value: Promise.resolve({ provider: 'generic', url: feed.href, publisherName: 'Fixture', signerCertificateSha256: pin }) },
      currentVersion: { version: '1.2.2' },
      setFeedURL() {}, on() {},
      checkForUpdates: async () => ({ isUpdateAvailable: true, updateInfo: info }),
      downloadUpdate: async () => [file],
      verifySignature: async () => null,
      quitAndInstall: () => events.push('install callback')
    };
    const check = await setupUpdates(updater, feed.href, {
      log() {}, verifyPinned: verifier,
      ask: async () => { events.push('confirm'); return true; },
      save: async () => { events.push('save'); return true; },
      stopService: async () => { events.push('stop'); return true; }
    });
    await check();
    assert.deepEqual(events, ['confirm', 'confirm', 'save', 'stop', 'install callback']);
    await assert.rejects(stageManifest(file, pin, verifier), { code: 'EEXIST' });
    assert.equal(readFileSync(manifest, 'utf8'), original);
    unlinkSync(manifest);
    const results = await Promise.allSettled([stageManifest(file, pin, verifier), stageManifest(file, pin, verifier)]);
    assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(results.find(result => result.status === 'rejected').reason.code, 'EEXIST');
    assert.equal(readFileSync(manifest, 'utf8'), original);
    assert.deepEqual(readdirSync(root).sort(), [path.basename(file), 'latest.yml'].sort());
  } finally {
    if (path.dirname(root) === scratch && path.basename(root).startsWith('installer-manifest-')) rmSync(root, { recursive: true, force: true });
  }
});
