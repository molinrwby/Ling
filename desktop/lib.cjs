'use strict';

// Small pure helpers shared by the Electron entry and node:test.
const path = require('node:path');
const fs = require('node:fs');
const { randomBytes, createHash } = require('node:crypto');

function parseServerUrl(text) {
  const complete = String(text || '');
  const match = complete.slice(0, complete.lastIndexOf('\n') + 1)
    .match(/^[ \t]*本地地址：(http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):([0-9]{1,5}))\/?[ \t]*\r?\n/m);
  if (!match) return null;
  const port = Number(match[2]);
  return port >= 1 && port <= 65535 ? new URL(match[1]).origin : null;
}

function buildServerArgs(serverEntry, dataDir) {
  return [serverEntry, '--host', '127.0.0.1', '--port', '0', '--data', dataDir];
}

function resolveDataDir(defaultDir, env) {
  const custom = env && typeof env.LING_DESKTOP_DATA === 'string'
    ? env.LING_DESKTOP_DATA.trim()
    : '';
  return custom ? path.resolve(custom) : path.resolve(defaultDir);
}

function normalizeWindowState(raw) {
  const fallback = { width: 1320, height: 850, maximized: false };
  if (!raw || typeof raw !== 'object') return fallback;
  const clamp = (value, min, max, backup) => {
    const number = Number(value);
    if (!Number.isFinite(number)) return backup;
    return Math.min(max, Math.max(min, Math.round(number)));
  };
  return {
    width: clamp(raw.width, 960, 5000, fallback.width),
    height: clamp(raw.height, 640, 3500, fallback.height),
    maximized: raw.maximized === true,
  };
}

function observeServiceInputErrors(child, log) {
  // Stream errors can be emitted after a write callback has already failed.
  child.stdin.on('error', error => log(`local server input pipe failed: ${error.message}`));
}

function serviceProcessIsRunning(child) {
  return Boolean(child?.pid && child.exitCode === null && child.signalCode == null);
}

function confirmServerSaved(child, timeoutMs = 10000) {
  if (!child?.stdin?.writable || !child.stdout || child.exitCode !== null || child.signalCode) return Promise.resolve(false);
  const token = randomBytes(16).toString('hex');
  return new Promise(resolve => {
    let pending = '', settled = false;
    const finish = (ok = false) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.stdout.off('data', onData);
      child.off('exit', onFailure);
      child.off('error', onFailure);
      resolve(ok);
    };
    const onFailure = () => finish(false);
    const onData = chunk => {
      pending += chunk.toString();
      const lines = pending.split('\n');
      pending = lines.pop().slice(-256);
      for (const line of lines) {
        if (line.trimEnd() === `[ling] saved ${token}`) return finish(true);
        if (line.trimEnd() === `[ling] unsaved ${token}`) return finish(false);
      }
    };
    const timer = setTimeout(onFailure, timeoutMs);
    child.stdout.on('data', onData);
    child.once('exit', onFailure);
    child.once('error', onFailure);
    try { child.stdin.write(`prepare-exit ${token}\n`, error => { if (error) onFailure(); }); }
    catch { onFailure(); }
  });
}

function awaitCleanServiceExit(child, timeoutMs = 8000) {
  if (!child || child.signalCode) return Promise.resolve(false);
  if (child.exitCode !== null) return Promise.resolve(child.exitCode === 0);
  if (!child.stdin?.writable) return Promise.resolve(false);
  return new Promise(resolve => {
    const finish = ok => {
      clearTimeout(timer);
      child.off('exit', onExit);
      child.off('error', onError);
      resolve(ok);
    };
    const onExit = (code, signal) => finish(code === 0 && !signal);
    const onError = () => finish(false);
    const timer = setTimeout(onError, timeoutMs);
    child.once('exit', onExit);
    child.once('error', onError);
    try { child.stdin.end(error => { if (error) onError(); }); }
    catch { onError(); }
  });
}

function deferQuitUntilWindowCloses(event, win, isStopping) {
  if (isStopping || !win || win.isDestroyed()) return false;
  event.preventDefault();
  win.close();
  return true;
}

function guardWindowClose(win, { save, confirmDiscard, onClose, isStopping = () => false }) {
  let pending = false;
  let approved = false;
  win.on('close', event => {
    if (approved || isStopping()) { onClose(); return; }
    event.preventDefault();
    if (pending) return;
    pending = true;
    void (async () => {
      let saved = false;
      try { saved = await save() === true; } catch { /* ask before closing */ }
      if (win.isDestroyed()) return;
      try { approved = saved || await confirmDiscard() === true; }
      catch { approved = false; }
      finally { pending = false; }
      if (!win.isDestroyed()) {
        if (approved) win.close();
        else win.setEnabled(true);
      }
    })();
  });
}

function validateUpdateUrl(raw) {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!value) return null;
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('更新地址不是有效的 URL');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('自动更新地址必须使用 HTTPS');
  }
  if (parsed.username || parsed.password) {
    throw new Error('更新地址中不要嵌入账号密码');
  }
  if (!parsed.pathname.endsWith('/')) parsed.pathname += '/';
  parsed.search = '';
  parsed.hash = '';
  return parsed.toString();
}

function normalizeCloudBookroomUrl(raw, { allowHttp = false } = {}) {
  if (typeof raw !== 'string' || raw.length > 2048 || !/^https?:\/\//i.test(raw.trim()) || /[\x00-\x20\x7f\\]/.test(raw.trim())) {
    throw new Error('请填写完整的服务器地址（HTTP 或 HTTPS）');
  }
  const value = raw.trim();
  // WHATWG URL repairs extra slashes after the scheme. Require an explicit authority.
  const authority = /^https?:\/\/([^/?#]+)/i.exec(value)?.[1];
  if (!authority) throw new Error('服务器地址不是有效的 URL');
  let url;
  try { url = new URL(value); }
  catch { throw new Error('服务器地址不是有效的 URL'); }
  if (url.protocol === 'http:' && !allowHttp) throw new Error('HTTP 未加密，请显式确认后再连接');
  if (!url.hostname || url.username || url.password || /[?#]/.test(value) || authority.includes('@')) {
    throw new Error('服务器地址不能包含账号、密码、查询参数或片段');
  }
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  return url.href;
}

function readCloudBookroomAddress(file, fallback) {
  return readCloudBookroomSettings(file, fallback).address;
}

function readCloudBookroomSettings(file, fallback) {
  const normalize = value => normalizeCloudBookroomUrl(value, { allowHttp: true });
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    return { address: normalize(typeof saved === 'string' ? saved : saved.address), autoConnect: saved?.autoConnect === true };
  }
  catch {
    try { return { address: normalize(fallback), autoConnect: false }; }
    catch { return { address: '', autoConnect: false }; }
  }
}

// Separate credential vaults even for different bookrooms served under one origin.
function cloudBookroomPartition(address) {
  const canonical = normalizeCloudBookroomUrl(address, { allowHttp: true });
  return new URL(canonical).protocol === 'https:'
    ? `persist:ling-cloud-device-v2-${createHash('sha256').update(canonical).digest('hex')}` : null;
}

function createCloudBookroomNavigation(raw, options) {
  const startUrl = normalizeCloudBookroomUrl(raw, options);
  const { origin, protocol } = new URL(startUrl);
  return {
    startUrl,
    allows(target) {
      try {
        const url = new URL(target);
        // Same-origin login and in-app routing may use query strings and fragments.
        return url.protocol === protocol && url.origin === origin && !url.username && !url.password;
      } catch { return false; }
    },
  };
}

function bindCloudBookroomNavigation(contents, navigation) {
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', (event, url) => {
    if (!navigation.allows(event.url ?? url)) event.preventDefault();
  });
  contents.on('will-redirect', (event, url, _isInPlace, isMainFrame) => {
    // Embedded players may redirect inside their own frame.
    if ((event.isMainFrame ?? isMainFrame) !== false && !navigation.allows(event.url ?? url)) event.preventDefault();
  });
}

module.exports = {
  parseServerUrl,
  buildServerArgs,
  resolveDataDir,
  normalizeWindowState,
  confirmServerSaved,
  observeServiceInputErrors,
  serviceProcessIsRunning,
  awaitCleanServiceExit,
  deferQuitUntilWindowCloses,
  guardWindowClose,
  validateUpdateUrl,
  normalizeCloudBookroomUrl,
  readCloudBookroomAddress,
  readCloudBookroomSettings,
  cloudBookroomPartition,
  createCloudBookroomNavigation,
  bindCloudBookroomNavigation,
};
