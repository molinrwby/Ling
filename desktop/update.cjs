'use strict';
const { validateUpdateUrl } = require('./lib.cjs');
const { execFile } = require('node:child_process');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { createReadStream } = require('node:fs');

async function installerSha512(file) {
  const hash = createHash('sha512');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('base64');
}

function expectedInstallerHash(info, feed) {
  const files = info?.files;
  // Full NSIS installers only: web installer metadata can select a second payload.
  if (info?.packages != null) return null;
  if (!Array.isArray(files) || files.length !== 1 || typeof files[0]?.url !== 'string') return null;
  const { url, sha512 } = files[0];
  if (typeof sha512 !== 'string' || sha512.length !== 88) return null;
  const bytes = Buffer.from(sha512, 'base64');
  if (bytes.length !== 64 || bytes.toString('base64') !== sha512) return null;
  try {
    const target = new URL(url, feed);
    if (target.origin === new URL(feed).origin && !target.username && !target.password && /\.exe$/i.test(target.pathname)) return sha512;
  } catch { /* Invalid metadata. */ }
  return null;
}

// Do not rely on the updater's platform-dependent handling of verifier errors.
// The file path is data, not interpolated PowerShell source.
const signatureScript = Buffer.from(`$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$signature=Get-AuthenticodeSignature -LiteralPath $env:LING_VERIFY_INSTALLER
if ($signature.Status -ne 'Valid' -or !$signature.SignerCertificate) { exit 1 }
if ($env:LING_VERIFY_VERSION) {
  $version=(Get-Item -LiteralPath $env:LING_VERIFY_INSTALLER).VersionInfo.ProductVersion
  if ($version -cne $env:LING_VERIFY_VERSION) { exit 1 }
}
$sha=[Security.Cryptography.SHA256]::Create()
try { [BitConverter]::ToString($sha.ComputeHash($signature.SignerCertificate.RawData)).Replace('-','') }
finally { $sha.Dispose() }`, 'utf16le').toString('base64');

function verifyPinnedInstaller(file, pins, { run = execFile, systemRoot = process.env.SystemRoot, expectedVersion = '' } = {}) {
  if (!systemRoot || !path.win32.isAbsolute(systemRoot) || !path.win32.isAbsolute(file)) return Promise.resolve(false);
  const executable = path.win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return new Promise(resolve => run(executable, ['-NoProfile', '-NonInteractive', '-EncodedCommand', signatureScript], {
    env: { ...process.env, LING_VERIFY_INSTALLER: file, LING_VERIFY_VERSION: expectedVersion }, windowsHide: true, timeout: 20000, maxBuffer: 4096
  }, (error, stdout, stderr) => {
    const fingerprint = stdout?.trim().toUpperCase();
    resolve(!error && !stderr?.trim() && /^[A-F0-9]{64}$/.test(fingerprint || '') && pins.includes(fingerprint));
  }));
}

// Only a configured Windows installer build may use the updater. Never infer
// the trusted signer or the feed from downloaded update metadata.
function isNewerStableVersion(candidate, current) {
  const pattern = /^(?:0|[1-9][0-9]{0,15})\.(?:0|[1-9][0-9]{0,15})\.(?:0|[1-9][0-9]{0,15})$/;
  if (typeof candidate !== 'string' || typeof current !== 'string' ||
      !pattern.test(candidate) || !pattern.test(current)) return false;
  const next = candidate.split('.').map(Number);
  const installed = current.split('.').map(Number);
  if (![...next, ...installed].every(Number.isSafeInteger)) return false;
  for (let i = 0; i < 3; i++) {
    if (next[i] !== installed[i]) return next[i] > installed[i];
  }
  return false;
}

function validateUpdateConfig(config, requested) {
  const url = validateUpdateUrl(requested);
  const publishers = [config?.publisherName].flat();
  const pins = [config?.signerCertificateSha256].flat();
  if (!url || config?.provider !== 'generic' || validateUpdateUrl(config.url) !== url ||
      !publishers.length || !publishers.every(p => typeof p === 'string' && p.trim()) ||
      !pins.length || !pins.every(pin => typeof pin === 'string' && /^[A-Fa-f0-9]{64}$/.test(pin))) throw Error('缺少匹配的安装包更新源或签名发布者与证书指纹');
  return { url, publishers, pins: pins.map(pin => pin.toUpperCase()) };
}

async function setupUpdates(updater, requested, { ask, save, stopService, log, verifyPinned = verifyPinnedInstaller, hashInstaller = installerSha512 }) {
  const { url, pins: normalizedPins } = validateUpdateConfig(await updater.configOnDisk.value, requested);
  if (typeof updater.verifySignature !== 'function' || typeof stopService !== 'function') throw Error('缺少签名验证或书库关闭确认');
  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = false;
  updater.allowPrerelease = false;
  updater.allowDowngrade = false;
  updater.disableWebInstaller = true;
  updater.disableDifferentialDownload = true;
  updater.setFeedURL({ provider: 'generic', url });
  updater.on('error', () => log('更新失败，保留当前版本'));
  async function requireVerifiedInstaller(installer, expectedHash, expectedVersion) {
    if (!installer || await updater.verifySignature(installer) !== null ||
        await verifyPinned(installer, normalizedPins, { expectedVersion }) !== true) throw Error('签名或安装包版本验证未通过');
    if (await hashInstaller(installer) !== expectedHash) throw Error('安装包与更新清单不一致');
  }
  let pending = false;
  return async function check() {
    if (pending) return;
    pending = true;
    try {
      const result = await updater.checkForUpdates();
      if (!result?.isUpdateAvailable) return;
      const version = result.updateInfo?.version;
      // Check independently of the updater's isUpdateAvailable flag.
      if (!isNewerStableVersion(version, updater.currentVersion?.version)) return;
      const expectedHash = expectedInstallerHash(result.updateInfo, url);
      if (!expectedHash) throw Error('更新清单必须包含唯一的同源完整安装包及有效的 SHA-512，不接受附加包');
      if (!await ask(`发现新版本 ${version}`, '下载并验证', '不下载也可以继续使用当前版本。')) return;
      const [installer] = await updater.downloadUpdate();
      // Recheck even when electron-updater reused an already cached file.
      await requireVerifiedInstaller(installer, expectedHash, version);
      if (!await ask(`已验证版本 ${version}`, '保存并重启安装', '请先完成其他编辑。选择稍后不会在退出时安装。')) return;
      if (await save() !== true) throw Error('未确认书稿已保存，取消安装');
      if (await stopService() !== true) throw Error('本机书库未正常关闭，取消安装');
      // The confirmation dialog and saving can take time; recheck the file
      // just before passing control to the installer.
      await requireVerifiedInstaller(installer, expectedHash, version);
      updater.quitAndInstall();
    } finally { pending = false; }
  };
}
module.exports = { setupUpdates, validateUpdateConfig, verifyPinnedInstaller, installerSha512 };
