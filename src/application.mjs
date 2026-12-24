import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { Store, APP_VERSION, LIBRARY_VERSION } from './store.mjs';
import { createCore } from './core.mjs';
import { createChapterComments } from './chapter-comments.mjs';
import { createOperationLog } from './operation-log.mjs';
import { createChapterShares } from './chapter-shares.mjs';
import { PluginHost } from './plugin-host.mjs';
import { AuthService, SESSION_COOKIE, publicUser } from './auth.mjs';
import { DeviceSessions, DEVICE_COOKIE } from './device-sessions.mjs';
import { PasswordResetService } from './password-reset.mjs';
import { createReleaseNotes, handleReleaseNotesApi } from './release-notes.mjs';
import { CollabService } from './collab.mjs';
import { AccessService } from './access.mjs';
import { BackupService, assertNoInterruptedRestore } from './backup.mjs';
import { openDesktopIndex } from './desktop-index.mjs';
import {
  AppError, forbiddenError, notFoundError, unauthorizedError, validationError
} from './errors.mjs';

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAX_BODY_BYTES = 12 * 1024 * 1024;
const LOCAL_ACTOR = Object.freeze({
  id: 'local-owner', username: 'local', displayName: '本机作者', role: 'owner', disabled: false,
  createdAt: new Date(0).toISOString(), lastLoginAt: null
});

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8',
  '.bin': 'application/octet-stream', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json; charset=utf-8'
};

const mimeFor = (filePath) => MIME_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream';

function isInsideDirectory(baseDir, target) {
  const relative = path.relative(baseDir, target);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}

function setSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
}

function sendJson(res, status, payload) {
  if (res.writableEnded) return;
  if (status === 204) { res.statusCode = 204; res.end(); return; }
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Length', Buffer.byteLength(body));
  res.end(body);
}

function sendError(res, error) {
  if (error instanceof AppError) {
    const payload = { error: { code: error.code, message: error.message } };
    if (error.details !== null && error.details !== undefined) payload.error.details = error.details;
    if (error.code === 'RATE_LIMITED' && error.details?.retryAfterSeconds) res.setHeader('Retry-After', String(error.details.retryAfterSeconds));
    sendJson(res, error.status, payload);
    return;
  }
  sendJson(res, 500, { error: { code: 'INTERNAL_ERROR', message: '服务器内部错误，请查看终端日志。' } });
}

function requireSameOrigin(req) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return;
  const origin = req.headers.origin;
  if (!origin) return;
  let originHost = null;
  try { originHost = new URL(origin).host; } catch { originHost = null; }
  if (!originHost || originHost !== req.headers.host) throw new AppError('FORBIDDEN_ORIGIN', '不接受来自其他站点的写入请求', { status: 403 });
}

async function readJsonBody(req) {
  if (req.method === 'GET' || req.method === 'HEAD') return undefined;
  const hasBody = req.headers['transfer-encoding'] !== undefined || Number(req.headers['content-length'] || 0) > 0;
  if (!hasBody) return {};
  const contentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (contentType !== 'application/json') throw new AppError('UNSUPPORTED_MEDIA_TYPE', '请求体必须使用 application/json', { status: 415 });
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BODY_BYTES) throw new AppError('PAYLOAD_TOO_LARGE', '请求内容过大（上限 12MB）', { status: 413 });
    chunks.push(chunk);
  }
  if (total === 0) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new AppError('BAD_JSON', '请求体不是有效的 JSON', { status: 400 }); }
}

async function serveFile(req, res, filePath, cacheControl) {
  let stat;
  try { stat = fs.statSync(filePath); } catch { throw notFoundError('文件不存在'); }
  if (!stat.isFile()) throw notFoundError('文件不存在');
  res.statusCode = 200;
  res.setHeader('Content-Type', mimeFor(filePath));
  res.setHeader('Content-Length', stat.size);
  res.setHeader('Cache-Control', cacheControl);
  res.setHeader('Last-Modified', stat.mtime.toUTCString());
  if (req.method === 'HEAD') { res.end(); return; }
  try { await pipeline(fs.createReadStream(filePath), res); }
  catch (error) {
    if (res.destroyed || error.code === 'ERR_STREAM_PREMATURE_CLOSE') return;
    throw error;
  }
}

function methodNotAllowed(allow) {
  return new AppError('METHOD_NOT_ALLOWED', '这个地址不支持当前请求方法', { status: 405, details: allow ? { allow } : null });
}

function parseCookies(header) {
  const result = Object.create(null);
  for (const part of String(header || '').split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    try { result[part.slice(0, index).trim()] = decodeURIComponent(part.slice(index + 1).trim()); } catch { /* Ignore malformed cookies. */ }
  }
  return result;
}

function setSessionCookie(res, token, expiresAt, secure, persistent = true) {
  const maxAge = Math.max(0, Math.floor((Date.parse(expiresAt) - Date.now()) / 1000));
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict${persistent ? `; Max-Age=${maxAge}` : ''}${secure ? '; Secure' : ''}`);
}

function clearSessionCookie(res, secure) {
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure ? '; Secure' : ''}`);
}

function setDeviceCookie(res, result) {
  if (!result.deviceToken) return;
  const maxAge = Math.max(0, Math.floor((Date.parse(result.deviceExpiresAt) - Date.now()) / 1000));
  const existing = res.getHeader('Set-Cookie');
  res.setHeader('Set-Cookie', [...(existing ? [existing].flat() : []), `${DEVICE_COOKIE}=${encodeURIComponent(result.deviceToken)}; Path=/; HttpOnly; SameSite=Strict; Secure; Max-Age=${maxAge}`]);
}

function requireAdmin(actor) {
  if (!actor || !['owner', 'admin', 'steward'].includes(actor.role)) throw forbiddenError('只有管理员可以执行这项操作');
}
function requireBookroomManager(actor) {
  if (!actor || !['owner', 'steward'].includes(actor.role)) throw forbiddenError('只有书房主人或主理可以执行这项操作');
}

function requireBookOwner(actor, bookId) {
  // local mode（localActor）没有真实账号服务，也被视作主人。
  if (actor.id === LOCAL_ACTOR.id) return;
  if (!actor || !actor.id) throw unauthorizedError();
  // store lookup is done by caller before this helper when needed
}

/**
 * 创建一个完整的翎应用。数据目录、插件目录、认证模式均可注入，便于测试与部署。
 */
export async function createApplication(options = {}) {
  const publicDir = path.resolve(options.publicDir || path.join(PROJECT_ROOT, 'public'));
  const dataDir = path.resolve(options.dataDir || path.join(PROJECT_ROOT, 'data'));
  const pluginsDir = path.resolve(options.pluginsDir || path.join(PROJECT_ROOT, 'plugins'));
  const logger = options.logger || console;
  const operationLog = createOperationLog(dataDir, logger);
  const localMode = options.authMode === 'local';
  const localActor = localMode ? { ...LOCAL_ACTOR } : null;

  assertNoInterruptedRestore(dataDir);
  const store = new Store(dataDir).init();
  if (options.desktopIndex) store.catalog = openDesktopIndex(dataDir, logger);
  const auth = localMode ? null : new AuthService({ dataDir, store, logger }).init();
  const deviceSessions = auth ? new DeviceSessions(auth) : null;
  const passwordReset = auth ? new PasswordResetService({ auth }) : null;
  const releaseNotes = createReleaseNotes({ dataDir, appVersion: APP_VERSION });
  const isHttps = (req) => req.socket.encrypted === true || (options.trustLoopbackProxy === true
    && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)
    && req.headers['x-forwarded-proto'] === 'https');
  const prefsPath = path.join(dataDir, 'app-settings.json');
  let localPreferences = localMode && fs.existsSync(prefsPath) ? JSON.parse(fs.readFileSync(prefsPath,'utf8')) : {};
  const authFacade = localMode ? {
    resolveSession: (token) => (token === undefined || token === '' || token === 'local' || token === null ? { user: localActor, session: { id: 'local-session', token: 'local', expiresAt: new Date(Date.now() + 86400000).toISOString() } } : { user: localActor, session: { id: 'local-session', token: 'local', expiresAt: new Date(Date.now() + 86400000).toISOString() } }),
    findUserById: (id) => (id === localActor.id ? localActor : null),
    isSessionActive: () => true,
    getPreferences: () => JSON.parse(JSON.stringify(localPreferences)),
    setPreferences: (_id, value) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw validationError('界面偏好必须是一个对象');
      if (JSON.stringify(value).length > 32768) throw validationError('界面偏好数据过大');
      fs.writeFileSync(prefsPath + '.tmp', JSON.stringify(value), 'utf8');
      fs.renameSync(prefsPath + '.tmp', prefsPath);
      localPreferences = JSON.parse(JSON.stringify(value));
      return JSON.parse(JSON.stringify(localPreferences));
    }
  } : auth;

  const sseClients = new Set();
  function writeSse(res, event, payload) {
    if (res.writableEnded) return;
    try {
      res.write(`event: ${event}\ndata: ${JSON.stringify(payload ?? null)}\n\n`);
    } catch { /* connection closing */ }
  }

  let pluginHost = null;
  let core = null;
  function pruneSseClients() {
    for (const client of [...sseClients]) {
      if (client.res.writableEnded) { sseClients.delete(client); continue; }
      // 登出、撤销设备、改密、禁用账号或会话过期后，已打开的事件流立即失效。
      if (!authFacade.isSessionActive(client.userId, client.sessionId)) {
        sseClients.delete(client);
        try { client.res.end(); } catch { /* 已断开 */ }
      }
    }
  }
  function broadcast(event, payload, { skipUserId = null } = {}) {
    if (sseClients.size === 0) return;
    const rawBookId = payload?.bookId || payload?.book?.id || payload?.chapter?.bookId || null;
    for (const client of [...sseClients]) {
      if (client.res.writableEnded) { sseClients.delete(client); continue; }
      if (!authFacade.isSessionActive(client.userId, client.sessionId)) {
        sseClients.delete(client);
        try { client.res.end(); } catch { /* 已断开 */ }
        continue;
      }
      if (skipUserId && client.userId === skipUserId) continue;
      if (rawBookId) {
        let role = null;
        try { role = store.getBookRole(rawBookId, client.userId); } catch { role = null; }
        if (!role) continue;
      }
      writeSse(client.res, event, payload);
    }
  }

  async function emitEvent(event, payload) {
    operationLog.record(event, payload);
    if (pluginHost) await pluginHost.emit(event, payload);
    broadcast(event, payload);
  }

  let collab = null;
  collab = new CollabService({
    store, auth: authFacade, logger,
    onFlush: async (info) => {
      const result = await core.handleCollabFlush(info);
      if (result?.changed) {
        await emitEvent('chapter.saved', {
          chapter: result.chapter, book: result.book, actorId: info.actorId || null,
          delta: result.delta, snapshot: result.snapshot, source: 'collab', fromCollab: true
        });
      }
      return result;
    }
  });
  core = createCore(store, emitEvent, { collab });
  const chapterComments = createChapterComments(dataDir, core);
  const chapterShares = createChapterShares(dataDir, core, store);

  pluginHost = new PluginHost({
    pluginsDir, dataDir, core, auth: authFacade, store, logger,
    storageMode: localMode ? 'global' : 'user', localActor
  });
  await pluginHost.reload();
  if (!localMode && auth.hasUsers()) {
    const owner = auth.auth.users.find((user) => user.role === 'owner' && !user.disabled);
    if (owner && pluginHost.claimLegacyData(owner.id).length) await pluginHost.reload();
  }

  const access = localMode ? {
    getMembers: async (actor, bookId) => ({
      owner: publicUser(localActor), members: [], myRole: store.getBookRole(bookId, actor.id), canManage: true,
      roleLabels: { owner: '书主', editor: '编辑者', viewer: '查看者' }
    }),
    addMember: async () => { throw forbiddenError('本地兼容模式不支持协作成员功能'); },
    updateMember: async () => { throw forbiddenError('本地兼容模式不支持协作成员功能'); },
    removeMember: async () => { throw forbiddenError('本地兼容模式不支持协作成员功能'); },
    leaveBook: async () => { throw validationError('书主不能退出自己的书'); },
    transferOwner: async () => { throw forbiddenError('本地兼容模式不支持协作成员功能'); }
    } : new AccessService({ store, auth, emit: emitEvent, onAccessChange: async (bookId) => { collab.syncAuthorization(bookId); } });

  const backup = new BackupService({
    store, core, collab, logger,
    // 仅省略时才用 6 小时默认值；显式传入 0 表示关闭自动定时备份。
    intervalMs: options.backupIntervalMs ?? 6 * 60 * 60 * 1000,
    keepAuto: options.backupKeepAuto ?? 14,
    initialDelayMs: options.backupInitialDelayMs ?? 60_000,
    onRestore: async () => {
      // A restore must not revive links issued against the previous library state.
      chapterShares.clear();
      // 账号文件与界面/注册设置也可能被完整恢复，必须同步刷新内存状态。
      if (localMode) localPreferences = fs.existsSync(prefsPath) ? JSON.parse(fs.readFileSync(prefsPath, 'utf8')) : {};
      else { passwordReset.invalidateAll(); auth.init(); }
      await pluginHost.reload();
    }
  }).init();
  backup.start();

  function resolveActor(req) {
    if (localMode) return { actor: localActor, token: 'local', sessionId: 'local-session' };
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[SESSION_COOKIE] || '';
    if (!token) return { actor: null, token: '' };
    const session = auth.resolveSession(token);
    if (!session) return { actor: null, token: '' };
    return { actor: publicUser(session.user), token, sessionId: session.session.id };
  }

  async function handlePluginAsset(req, res, pathname) {
    const prefix = '/plugin-assets/';
    const rest = pathname.slice(prefix.length);
    const slash = rest.indexOf('/');
    if (slash <= 0) throw notFoundError('插件资源不存在');
    const pluginId = rest.slice(0, slash);
    const relativePath = rest.slice(slash + 1);
    const filePath = pluginHost.resolveAsset(pluginId, relativePath);
    if (!filePath) throw notFoundError('插件资源不存在');
    await serveFile(req, res, filePath, 'no-store');
  }

  async function handleStatic(req, res, pathname) {
    const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    let target = path.resolve(publicDir, relative);
    if (!isInsideDirectory(publicDir, target)) throw notFoundError('页面不存在');
    let stat;
    try { stat = fs.statSync(target); } catch { throw notFoundError('页面不存在'); }
    if (stat.isDirectory()) {
      target = path.join(target, 'index.html');
      if (!isInsideDirectory(publicDir, target)) throw notFoundError('页面不存在');
    }
    const cacheControl = /\.(?:html|js|css)$/i.test(target) ? 'no-cache' : 'public, max-age=3600';
    await serveFile(req, res, target, cacheControl);
  }

  function openSse(req, res, actor, sessionId) {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    res.write('retry: 2500\n\n');
    const client = { res, userId: actor.id, actor, sessionId };
    sseClients.add(client);
    writeSse(res, 'ready', { userId: actor.id, time: new Date().toISOString() });
    const heartbeat = setInterval(() => {
      if (res.writableEnded) return;
      try { res.write(': keep-alive\n\n'); } catch { /* ignore */ }
    }, 25_000);
    heartbeat.unref?.();
    const cleanup = () => { clearInterval(heartbeat); sseClients.delete(client); };
    req.on('close', cleanup);
    res.on('close', cleanup);
  }

  function describeBackups() {
    const list = backup.listBackups();
    return list.map((item) => ({ ...item, downloadUrl: `/api/backups/${encodeURIComponent(item.id)}/download` }));
  }

  async function handleApi(req, res, method, rawPathname, requestUrl) {
    requireSameOrigin(req);
    res.setHeader('Cache-Control', 'no-store');
    const apiPath = rawPathname.length > 1 ? rawPathname.replace(/\/+$/, '') || '/' : rawPathname;
    const query = Object.fromEntries(requestUrl.searchParams.entries());
    let match;

    /* -------------------------- 公开信息与认证入口 -------------------------- */

    if (apiPath === '/api/read-share') {
      if (method !== 'POST') throw methodNotAllowed('POST');
      res.setHeader('Referrer-Policy', 'no-referrer');
      sendJson(res, 200, await chapterShares.open((await readJsonBody(req)) || {}));
      return;
    }

    if (options.desktopIndex && apiPath === '/api/desktop/ready' && method === 'POST') {
      options.onDesktopReady?.();
      sendJson(res, 200, { ok:true });
      return;
    }

    if (apiPath === '/api/health' && method === 'GET') {
      sendJson(res, 200, { ok: true, name: '翎', version: APP_VERSION, libraryVersion: LIBRARY_VERSION, authMode: localMode ? 'local' : 'multi', time: new Date().toISOString() });
      return;
    }

    if (apiPath === '/api/auth/bootstrap' && method === 'GET') {
      if (localMode) {
        sendJson(res, 200, { needsSetup: false, registrationOpen: false, totalUsers: 1, authMode: 'local', desktop: Boolean(options.desktopIndex), appName: '翎', version: APP_VERSION, user: localActor });
        return;
      }
      const token = parseCookies(req.headers.cookie)[SESSION_COOKIE] || '';
      const session = token ? auth.resolveSession(token) : null;
      sendJson(res, 200, { ...auth.getBootstrap(), registrationApplicationsOpen: auth.settings.registrationApplicationsOpen, deviceAccountsAvailable: isHttps(req), authMode: 'multi', desktop: Boolean(options.desktopIndex), appName: '翎', version: APP_VERSION, user: session ? publicUser(session.user) : null });
      return;
    }

    if (apiPath === '/api/auth/register' && method === 'POST') {
      if (localMode) throw forbiddenError('本地兼容模式下无需注册账号');
      const body = (await readJsonBody(req)) || {};
      if (body.inviteCode != null && typeof body.inviteCode !== 'string') throw validationError('邀请码必须是字符串');
      const inviteCode = body.inviteCode?.trim() || '';
      const wasEmpty = !auth.hasUsers();
      if (!wasEmpty && !inviteCode && auth.settings.registrationApplicationsOpen) {
        sendJson(res, 202, { pending: true, request: await auth.createRegistrationRequest(body, { ip: req.socket.remoteAddress }) });
        return;
      }
      const registered = await auth.register({ ...body, inviteCode }, { ip: req.socket.remoteAddress });
      if (registered.role === 'owner') {
        pluginHost.claimLegacyData(registered.id);
        if (wasEmpty) await pluginHost.reload();
      }
      // 注册成功后直接建立登录会话（AuthService.register 本身只负责建号）。
      const secure = isHttps(req);
      const cookies = parseCookies(req.headers.cookie);
      const login = await auth.login({ username: registered.username, password: body.password }, { ip: req.socket.remoteAddress, userAgent: req.headers['user-agent'] || '' });
      const result = deviceSessions.attach(login, { deviceToken: secure ? cookies[DEVICE_COOKIE] : undefined, currentToken: cookies[SESSION_COOKIE], remember: false });
      setSessionCookie(res, result.token, result.expiresAt, secure, false);
      setDeviceCookie(res, result);
      pruneSseClients(); collab.syncAuthorization();
      broadcast('users.changed', {});
      sendJson(res, 201, { user: result.user, expiresAt: result.expiresAt });
      return;
    }

    if (apiPath === '/api/auth/login' && method === 'POST') {
      if (localMode) throw forbiddenError('本地兼容模式下无需登录');
      const body = (await readJsonBody(req)) || {};
      const secure = isHttps(req);
      if (body.remember !== undefined && typeof body.remember !== 'boolean') throw validationError('remember 必须是布尔值');
      if (body.remember && !secure) throw forbiddenError('记住账号需要 HTTPS');
      const cookies = parseCookies(req.headers.cookie);
      const login = await auth.login(body, { ip: req.socket.remoteAddress, userAgent: req.headers['user-agent'] || '' });
      const result = deviceSessions.attach(login, { deviceToken: secure ? cookies[DEVICE_COOKIE] : undefined, currentToken: cookies[SESSION_COOKIE], remember: body.remember === true });
      setSessionCookie(res, result.token, result.expiresAt, secure, false);
      setDeviceCookie(res, result);
      pruneSseClients(); collab.syncAuthorization();
      sendJson(res, 200, { user: result.user, expiresAt: result.expiresAt });
      return;
    }

    if (apiPath === '/api/auth/logout' && method === 'POST') {
      if (!localMode) {
        const cookies = parseCookies(req.headers.cookie);
        const token = cookies[SESSION_COOKIE];
        if (token) auth.logout(token);
        pruneSseClients();
        collab.syncAuthorization();
      }
      clearSessionCookie(res, isHttps(req));
      sendJson(res, 200, { ok: true });
      return;
    }

    if (apiPath.startsWith('/api/auth/device-accounts')) {
      res.setHeader('Cache-Control', 'no-store');
      const cookies = parseCookies(req.headers.cookie);
      if (apiPath === '/api/auth/device-accounts' && method === 'GET') {
        sendJson(res, 200, { accounts: deviceSessions && isHttps(req) ? deviceSessions.list(cookies[DEVICE_COOKIE], cookies[SESSION_COOKIE]) : [] }); return;
      }
      if (!deviceSessions || !isHttps(req)) throw forbiddenError('管理此设备记住的账号需要 HTTPS');
      if (apiPath === '/api/auth/device-accounts/switch' && method === 'POST') {
        const { accountId } = (await readJsonBody(req)) || {};
        const result = deviceSessions.switch(cookies[DEVICE_COOKIE], cookies[SESSION_COOKIE], accountId);
        setSessionCookie(res, result.token, result.expiresAt, true, false);
        setDeviceCookie(res, result);
        pruneSseClients(); collab.syncAuthorization();
        sendJson(res, 200, { user: result.user, expiresAt: result.expiresAt }); return;
      }
      if ((match = /^\/api\/auth\/device-accounts\/([^/]+)$/.exec(apiPath)) && method === 'DELETE') {
        const result = deviceSessions.forget(cookies[DEVICE_COOKIE], cookies[SESSION_COOKIE], decodeURIComponent(match[1]));
        setDeviceCookie(res, result);
        pruneSseClients(); collab.syncAuthorization();
        sendJson(res, 200, { ok: true }); return;
      }
    }

    if ((match = /^\/api\/auth\/password-reset\/(request|status|complete)$/.exec(apiPath))) {
      res.setHeader('Cache-Control', 'no-store');
      if (method !== 'POST') throw methodNotAllowed('POST');
      if (!passwordReset) throw forbiddenError('此模式不支持密码重置');
      const action = match[1];
      const result = await passwordReset[action]((await readJsonBody(req)) || {}, { ip: req.socket.remoteAddress });
      if (action === 'complete') { pruneSseClients(); collab.syncAuthorization(); }
      sendJson(res, action === 'request' ? 202 : 200, result); return;
    }

    const { actor, token: sessionToken, sessionId } = resolveActor(req);
    if (!actor) throw unauthorizedError('请先登录');
    if (await handleReleaseNotesApi({ apiPath, method, req, res, actor, releaseNotes, readJsonBody, sendJson, methodNotAllowed })) return;

    if (apiPath === '/api/auth/password-resets' || (match = /^\/api\/auth\/password-resets\/([^/]+)$/.exec(apiPath))) {
      res.setHeader('Cache-Control', 'no-store');
      if (!passwordReset) throw forbiddenError('此模式不支持密码重置');
      if (apiPath === '/api/auth/password-resets') {
        if (method !== 'GET') throw methodNotAllowed('GET');
        sendJson(res, 200, { requests: passwordReset.list(actor) }); return;
      }
      if (method !== 'PATCH') throw methodNotAllowed('PATCH');
      const id = decodeURIComponent(match[1]);
      const body = (await readJsonBody(req)) || {};
      if (!['approve', 'reject'].includes(body.decision)) throw validationError('无效的审批决定');
      sendJson(res, 200, body.decision === 'approve' ? passwordReset.approve(actor, id, body) : passwordReset.reject(actor, id)); return;
    }

    if (apiPath === '/api/auth/me' && method === 'GET') {
      sendJson(res, 200, { user: actor, authMode: localMode ? 'local' : 'multi' });
      return;
    }

    if (apiPath === '/api/user/preferences') {
      if (method === 'GET') { sendJson(res, 200, { preferences: authFacade.getPreferences(actor.id) }); return; }
      if (method === 'PUT' || method === 'PATCH') {
        const body = (await readJsonBody(req)) || {};
        const value = body && typeof body === 'object' && body.preferences !== undefined ? body.preferences : body;
        sendJson(res, 200, { preferences: authFacade.setPreferences(actor.id, value) });
        return;
      }
      throw methodNotAllowed('GET, PUT, PATCH');
    }

    if (apiPath === '/api/auth/change-password' && method === 'POST') {
      const body = (await readJsonBody(req)) || {};
      if (localMode) { sendJson(res, 200, { ok: true }); return; }
      const result = await auth.changePassword(actor.id, body, sessionToken);
      pruneSseClients();
      collab.syncAuthorization();
      sendJson(res, 200, { ok: true, ...result });
      return;
    }

    if (apiPath === '/api/auth/sessions') {
      if (localMode) {
        if (method === 'GET') { sendJson(res, 200, { sessions: [] }); return; }
        throw forbiddenError('本地兼容模式不支持会话管理');
      }
      if (method === 'GET') {
        sendJson(res, 200, { sessions: auth.listSessions(actor.id, sessionToken) });
        return;
      }
      if (method === 'DELETE') {
        const result = auth.revokeOtherSessions(actor.id, sessionToken);
        pruneSseClients();
        collab.syncAuthorization();
        sendJson(res, 200, result);
        return;
      }
      throw methodNotAllowed('GET, DELETE');
    }

    if ((match = /^\/api\/auth\/sessions\/([^/]+)$/.exec(apiPath))) {
      if (method !== 'DELETE') throw methodNotAllowed('DELETE');
      if (localMode) throw forbiddenError('本地兼容模式不支持会话管理');
      const result = auth.revokeSession(actor.id, decodeURIComponent(match[1]), sessionToken);
      if (result.current) clearSessionCookie(res, isHttps(req));
      pruneSseClients();
      collab.syncAuthorization();
      sendJson(res, 200, result);
      return;
    }

    if (apiPath === '/api/auth/invites') {
      if (localMode) { if (method === 'GET') { sendJson(res, 200, { invites: [] }); return; } throw forbiddenError('本地兼容模式不支持邀请'); }
      if (method === 'GET') {
        requireAdmin(actor);
        sendJson(res, 200, { invites: auth.listInvites() });
        return;
      }
      if (method === 'POST') {
        const body = (await readJsonBody(req)) || {};
        sendJson(res, 201, { invite: auth.createInvite(actor, body) });
        return;
      }
      throw methodNotAllowed('GET, POST');
    }

    if ((match = /^\/api\/auth\/invites\/([^/]+)$/.exec(apiPath))) {
      if (method !== 'DELETE') throw methodNotAllowed('DELETE');
      if (localMode) throw forbiddenError('本地兼容模式不支持邀请');
      sendJson(res, 200, { invite: auth.revokeInvite(actor, match[1]) });
      return;
    }

    if (apiPath === '/api/auth/users' && method === 'GET') {
      if (localMode) { sendJson(res, 200, { users: [publicUser(localActor)] }); return; }
      requireAdmin(actor);
      sendJson(res, 200, { users: auth.listUsers() });
      return;
    }

    if ((match = /^\/api\/auth\/users\/([^/]+)$/.exec(apiPath))) {
      if (!['PATCH', 'DELETE'].includes(method)) throw methodNotAllowed('PATCH, DELETE');
      if (localMode) throw forbiddenError('本地兼容模式不支持账号管理');
      const result = method === 'DELETE'
        ? auth.deleteUser(actor, match[1])
        : { user: auth.updateUser(actor, match[1], (await readJsonBody(req)) || {}) };
      pruneSseClients();
      collab.syncAuthorization();
      if (method === 'DELETE') broadcast('users.changed', {});
      sendJson(res, 200, result);
      return;
    }

    if (apiPath === '/api/auth/registration' && method === 'PUT') {
      if (localMode) throw forbiddenError('本地兼容模式不支持注册开关');
      const body = (await readJsonBody(req)) || {};
      sendJson(res, 200, auth.setRegistrationOpen(actor, body.open ?? body.allowRegistration));
      return;
    }

    if (apiPath === '/api/auth/registration-requests') {
      if (localMode) throw forbiddenError('本地兼容模式不支持注册申请');
      if (method === 'GET') { sendJson(res, 200, { requests: auth.listRegistrationRequests(actor) }); return; }
      if (method === 'POST') { sendJson(res, 202, { pending: true, request: await auth.createRegistrationRequest((await readJsonBody(req)) || {}, { ip: req.socket.remoteAddress }) }); return; }
      throw methodNotAllowed('GET, POST');
    }
    if (apiPath === '/api/auth/registration-requests/settings' && method === 'PUT') {
      if (localMode) throw forbiddenError('本地兼容模式不支持注册申请');
      const body = (await readJsonBody(req)) || {};
      sendJson(res, 200, auth.setRegistrationApplicationsOpen(actor, body.open)); return;
    }
    if ((match = /^\/api\/auth\/registration-requests\/([^/]+)$/.exec(apiPath))) {
      if (method !== 'PATCH') throw methodNotAllowed('PATCH');
      if (localMode) throw forbiddenError('本地兼容模式不支持注册申请');
      const body = (await readJsonBody(req)) || {};
      sendJson(res, 200, { request: auth.decideRegistrationRequest(actor, decodeURIComponent(match[1]), body.decision) });
      return;
    }

    if (apiPath === '/api/users/directory' && method === 'GET') {
      if (localMode) { sendJson(res, 200, { users: [{ id: localActor.id, username: localActor.username, displayName: localActor.displayName }] }); return; }
      const users = auth.listUsers().filter((user) => !user.disabled).map((user) => ({ id: user.id, username: user.username, displayName: user.displayName }));
      sendJson(res, 200, { users });
      return;
    }

    if (apiPath === '/api/events' && method === 'GET') {
      openSse(req, res, actor, sessionId);
      return;
    }

    const readBody = async () => {
      const body = await readJsonBody(req) || {};
      // 读取请求体时账号可能已被停用或删除，不能再以该身份写入书稿等数据。
      if (!localMode && !auth.isSessionActive(actor.id, sessionId)) throw unauthorizedError('请先登录');
      return body;
    };

    if (apiPath.startsWith('/api/ext/')) {
      const rest = apiPath.slice('/api/ext/'.length);
      const slash = rest.indexOf('/');
      if (slash <= 0) throw notFoundError('接口不存在');
      const pluginId = rest.slice(0, slash);
      const pluginPath = `/${rest.slice(slash + 1)}`;
      const result = await pluginHost.dispatch(pluginId, method, pluginPath, {
        req, res, query, readBody, actor, sessionId, resolveActor: () => resolveActor(req).actor
      });
      if (res.writableEnded || res.destroyed) return;
      if (result === undefined) {
        if (!res.headersSent) {
          res.statusCode = res.statusCode === 200 ? 204 : res.statusCode;
          res.end();
        }
        return;
      }
      if (res.statusCode === 204) { res.end(); return; }
      sendJson(res, res.statusCode || 200, result);
      return;
    }

    const body = await readBody();

    /* ------------------------------ 认证后的通用接口 ------------------------------ */

    if ((match = /^\/api\/auth\/users\/([^/]+)\/book-disposition$/.exec(apiPath))) {
      if (!['GET', 'POST'].includes(method)) throw methodNotAllowed('GET, POST');
      if (localMode) throw forbiddenError('本地兼容模式不支持账号书稿处置');
      const sourceId = match[1];
      if (method === 'GET') {
        sendJson(res, 200, auth.listBookDisposition(actor, sourceId));
        return;
      }
      const { reason, ...result } = auth.transferBookDisposition(actor, sourceId, body);
      if (result.transferredIds.length) {
        operationLog.record('book.transferred', {
          actorId: actor.id, bookIds: result.transferredIds, sourceUserId: sourceId, targetUserId: body.targetUserId, reason
        });
        collab.syncAuthorization();
        for (const bookId of result.transferredIds) broadcast('members.changed', { bookId, transferred: true });
        broadcast('users.changed', {});
      }
      sendJson(res, 200, result);
      return;
    }

    if ((match = /^\/api\/chapters\/([^/]+)\/shares(?:\/([a-f0-9]{64}))?$/.exec(apiPath))) {
      const [, chapterId, shareId] = match;
      if (!(shareId ? method === 'DELETE' : ['GET', 'POST'].includes(method))) throw methodNotAllowed(shareId ? 'DELETE' : 'GET, POST');
      if (method === 'POST') {
        const { role } = await core.getChapterAccess(actor, chapterId);
        if (role !== 'owner') throw forbiddenError('只有书主可以管理分享');
        await collab.flushChapter(chapterId);
      }
      const result = await chapterShares.manage(actor, chapterId, method, shareId, body);
      if (method !== 'GET') operationLog.record(method === 'POST' ? 'share.created' : 'share.revoked', { actorId: actor.id, chapterId });
      sendJson(res, method === 'POST' ? 201 : 200, result);
      return;
    }

    if (apiPath === '/api/review/operation-log') {
      if (method !== 'GET') throw methodNotAllowed('GET');
      requireBookroomManager(actor);
      const entries = operationLog.list(query.event).map(({ actorId, ...row }) => {
        const user = actorId === actor.id ? actor : actorId && auth?.findUserById(actorId);
        return { ...row, actor: user?.displayName || user?.username || null };
      });
      sendJson(res, 200, { entries });
      return;
    }

    if ((match = /^\/api\/chapters\/([^/]+)\/revisions$/.exec(apiPath))) {
      if (method !== 'GET') throw methodNotAllowed('GET');
      const revisions = core.listRevisions(actor, match[1]).map(({ actorId, ...item }) => {
        const author = actorId && (actorId === actor.id ? actor : auth?.findUserById(actorId));
        return { ...item, author: author?.displayName || author?.username || null };
      });
      sendJson(res, 200, { revisions });
      return;
    }

    if (apiPath === '/api/review/pending-comments') {
      if (method !== 'GET') throw methodNotAllowed('GET');
      sendJson(res, 200, await chapterComments.pending(actor));
      return;
    }

    if ((match = /^\/api\/chapters\/([^/]+)\/comments(?:\/([^/]+))?$/.exec(apiPath))) {
      if (!['GET', 'POST', 'PATCH'].includes(method)) throw methodNotAllowed('GET, POST, PATCH');
      const [, chapterId, threadId] = match;
      if ((method === 'GET' && threadId) || (method === 'PATCH' && !threadId)) throw notFoundError();
      sendJson(res, method === 'POST' ? 201 : 200, await chapterComments.handle(actor, chapterId, method, threadId, body));
      return;
    }

    if (apiPath === '/api/library' && method === 'GET') {
      sendJson(res, 200, await core.getLibrary(actor));
      return;
    }

    if (apiPath === '/api/books' && method === 'POST') {
      sendJson(res, 201, { book: await core.createBook(actor, body) });
      return;
    }

    if (apiPath === '/api/trash' && method === 'GET') {
      sendJson(res, 200, await core.getTrash(actor));
      return;
    }

    if ((match = /^\/api\/books\/([^/]+)\/chapters\/reorder$/.exec(apiPath))) {
      if (method !== 'PUT') throw methodNotAllowed('PUT');
      sendJson(res, 200, { book: await core.reorderChapters(actor, match[1], body) });
      return;
    }

    if ((match = /^\/api\/books\/([^/]+)\/chapters$/.exec(apiPath))) {
      if (method !== 'POST') throw methodNotAllowed('POST');
      sendJson(res, 201, await core.createChapter(actor, match[1], body));
      return;
    }

    if ((match = /^\/api\/books\/([^/]+)\/volumes$/.exec(apiPath))) {
      if (method !== 'POST') throw methodNotAllowed('POST');
      sendJson(res, 201, await core.createVolume(actor, match[1], body));
      return;
    }

    if ((match = /^\/api\/volumes\/([^/]+)$/.exec(apiPath))) {
      if (method === 'PATCH' || method === 'PUT') {
        sendJson(res, 200, await core.updateVolume(actor, match[1], body));
        return;
      }
      if (method === 'DELETE') {
        sendJson(res, 200, await core.deleteVolume(actor, match[1]));
        return;
      }
      throw methodNotAllowed('PATCH, PUT, DELETE');
    }

    if ((match = /^\/api\/books\/([^/]+)\/outline$/.exec(apiPath))) {
      if (method !== 'PUT' && method !== 'PATCH') throw methodNotAllowed('PUT, PATCH');
      sendJson(res, 200, { book: await core.setOutline(actor, match[1], body) });
      return;
    }

    if ((match = /^\/api\/books\/([^/]+)\/plugin-access$/.exec(apiPath))) {
      const bookId = match[1];
      if (method === 'GET') {
        sendJson(res, 200, store.getManuscriptPolicy(bookId, actor.id, { localMode }));
        return;
      }
      if (method !== 'PUT') throw methodNotAllowed('GET, PUT');
      const result = store.setManuscriptPolicy(bookId, actor.id, body?.grants, { localMode });
      operationLog.record('book.plugin-access.updated', { actorId: actor.id, bookId });
      sendJson(res, 200, result);
      return;
    }

    if ((match = /^\/api\/books\/([^/]+)\/members$/.exec(apiPath))) {
      if (method === 'GET') { sendJson(res, 200, await access.getMembers(actor, match[1])); return; }
      if (method === 'POST') {
        const result = await access.addMember(actor, match[1], body);
        operationLog.record('member.added', { actorId: actor.id, bookId: match[1] });
        sendJson(res, 201, result); return;
      }
      throw methodNotAllowed('GET, POST');
    }

    if ((match = /^\/api\/books\/([^/]+)\/members\/([^/]+)$/.exec(apiPath))) {
      if (method === 'PATCH' || method === 'PUT' || method === 'DELETE') {
        const removing = method === 'DELETE';
        const result = removing ? await access.removeMember(actor, match[1], match[2]) : await access.updateMember(actor, match[1], match[2], body);
        operationLog.record(removing ? 'member.removed' : 'member.updated', { actorId: actor.id, bookId: match[1] });
        sendJson(res, 200, result); return;
      }
      throw methodNotAllowed('PATCH, PUT, DELETE');
    }

    if ((match = /^\/api\/books\/([^/]+)\/transfer-owner$/.exec(apiPath))) {
      if (method !== 'POST') throw methodNotAllowed('POST');
      const result = await access.transferOwner(actor, match[1], body);
      operationLog.record('book.transferred', { actorId: actor.id, bookId: match[1] });
      sendJson(res, 200, result);
      return;
    }

    if ((match = /^\/api\/books\/([^/]+)\/leave$/.exec(apiPath))) {
      if (method !== 'POST' && method !== 'DELETE') throw methodNotAllowed('POST, DELETE');
      const result = await access.leaveBook(actor, match[1]);
      operationLog.record('member.left', { actorId: actor.id, bookId: match[1] });
      sendJson(res, 200, result);
      return;
    }

    if ((match = /^\/api\/books\/([^/]+)\/restore$/.exec(apiPath))) {
      if (method !== 'POST') throw methodNotAllowed('POST');
      sendJson(res, 200, await core.restoreBook(actor, match[1]));
      return;
    }

    if ((match = /^\/api\/books\/([^/]+)\/permanent$/.exec(apiPath))) {
      if (method !== 'DELETE') throw methodNotAllowed('DELETE');
      sendJson(res, 200, await core.permanentDeleteBook(actor, match[1]));
      return;
    }

    if ((match = /^\/api\/books\/([^/]+)$/.exec(apiPath))) {
      if (method === 'GET') { sendJson(res, 200, { book: await core.getBook(actor, match[1]) }); return; }
      if (method === 'PATCH') { sendJson(res, 200, { book: await core.updateBook(actor, match[1], body) }); return; }
      if (method === 'DELETE') { sendJson(res, 200, await core.deleteBook(actor, match[1])); return; }
      throw methodNotAllowed('GET, PATCH, DELETE');
    }

    if ((match = /^\/api\/chapters\/([^/]+)\/history\/([^/]+)\/restore$/.exec(apiPath))) {
      if (method !== 'POST') throw methodNotAllowed('POST');
      sendJson(res, 200, await core.restoreHistory(actor, match[1], match[2]));
      return;
    }

    if ((match = /^\/api\/chapters\/([^/]+)\/history\/([^/]+)$/.exec(apiPath))) {
      if (method !== 'GET') throw methodNotAllowed('GET');
      sendJson(res, 200, { snapshot: await core.getSnapshot(actor, match[1], match[2]) });
      return;
    }

    if ((match = /^\/api\/chapters\/([^/]+)\/history$/.exec(apiPath))) {
      if (method !== 'GET') throw methodNotAllowed('GET');
      sendJson(res, 200, await core.listHistory(actor, match[1]));
      return;
    }

    if ((match = /^\/api\/chapters\/([^/]+)\/convert$/.exec(apiPath))) {
      if (method !== 'POST') throw methodNotAllowed('POST');
      sendJson(res, 200, await core.convertChapter(actor, match[1], body));
      return;
    }

    if ((match = /^\/api\/chapters\/([^/]+)\/restore$/.exec(apiPath))) {
      if (method !== 'POST') throw methodNotAllowed('POST');
      sendJson(res, 200, await core.restoreChapter(actor, match[1]));
      return;
    }

    if ((match = /^\/api\/chapters\/([^/]+)\/permanent$/.exec(apiPath))) {
      if (method !== 'DELETE') throw methodNotAllowed('DELETE');
      sendJson(res, 200, await core.permanentDeleteChapter(actor, match[1]));
      return;
    }

    if ((match = /^\/api\/chapters\/([^/]+)$/.exec(apiPath))) {
      if (method === 'GET') { sendJson(res, 200, { chapter: await core.getChapter(actor, match[1]) }); return; }
      if (method === 'PATCH') { sendJson(res, 200, await core.updateChapter(actor, match[1], body)); return; }
      if (method === 'DELETE') { sendJson(res, 200, await core.deleteChapter(actor, match[1])); return; }
      throw methodNotAllowed('GET, PATCH, DELETE');
    }

    if (apiPath === '/api/search' && method === 'GET') {
      const limit = query.limit !== undefined && Number.isFinite(Number(query.limit)) ? Number(query.limit) : 50;
      sendJson(res, 200, await core.search(actor, {
        q: query.q || '',
        bookId: query.bookId || undefined,
        tags: query.tags ? query.tags.split(',').map((tag) => tag.trim()).filter(Boolean) : undefined,
        docType: query.docType || undefined,
        limit
      }));
      return;
    }

    if (apiPath === '/api/search/replace' && method === 'POST') {
      const payload = body || {};
      sendJson(res, 200, await core.replaceInChapters(actor, {
        query: payload.query,
        replacement: payload.replacement,
        bookId: payload.bookId || undefined,
        docType: payload.docType || undefined,
        tags: Array.isArray(payload.tags) ? payload.tags : undefined,
        chapterIds: Array.isArray(payload.chapterIds) ? payload.chapterIds : undefined
      }));
      return;
    }

    if (apiPath === '/api/tags' && method === 'GET') {
      sendJson(res, 200, await core.listTags(actor));
      return;
    }

    /* ------------------------------- 历史版本与备份 ------------------------------- */

    if (apiPath === '/api/library/export' && method === 'GET') {
      const payload = await backup.exportLibrary(actor, query.bookId ?? null);
      res.setHeader('Content-Disposition', `attachment; filename="ling-library-${Date.now()}.json"`);
      sendJson(res, 200, payload);
      return;
    }

    if (apiPath === '/api/library/import' && method === 'POST') {
      const result = await backup.importLibrary(actor, body);
      broadcast('library:changed', { reason: 'imported', actorId: actor.id });
      sendJson(res, 201, result);
      return;
    }

    if (apiPath === '/api/backups') {
      requireAdmin(actor);
      if (method === 'GET') {
        const status = backup.status();
        sendJson(res, 200, {
          backups: describeBackups(),
          autoIntervalMs: status.intervalMs,
          autoIntervalHours: status.intervalMs > 0 ? Math.round(status.intervalMs / 360000) / 10 : 0,
          keepAuto: status.keepAuto,
          lastError: status.lastError,
          lastAutoAt: status.lastAutoAt,
          lastAttemptAt: status.lastAttemptAt,
          nextAutoAt: status.nextAutoAt
        });
        return;
      }
      if (method === 'POST') { sendJson(res, 201, { backup: await backup.createManualBackup({ reason: body.reason || '手动完整备份' }) }); return; }
      throw methodNotAllowed('GET, POST');
    }

    if ((match = /^\/api\/backups\/([^/]+)\/verify$/.exec(apiPath))) {
      if (method !== 'POST') throw methodNotAllowed('POST');
      requireBookroomManager(actor);
      sendJson(res, 200, await backup.restoreBackup(match[1], {
        desktopAuthMode: options.desktopIndex ? (localMode ? 'local' : 'multi') : null,
        verifyOnly: true
      }));
      return;
    }

    if ((match = /^\/api\/backups\/([^/]+)\/restore$/.exec(apiPath))) {
      if (method !== 'POST') throw methodNotAllowed('POST');
      requireBookroomManager(actor);
      const result = await backup.restoreBackup(match[1], {
        actorId: actor.id,
        desktopAuthMode: options.desktopIndex ? (localMode ? 'local' : 'multi') : null
      });
      backup.core = core;
      operationLog.record('backup.restored', { actorId: actor.id });
      broadcast('plugins.changed', {});
      broadcast('library:reset', { reason: 'backup-restored', restoredBy: actor.id });
      sendJson(res, 200, result);
      return;
    }

    if ((match = /^\/api\/backups\/([^/]+)\/download$/.exec(apiPath))) {
      if (method !== 'GET') throw methodNotAllowed('GET');
      requireAdmin(actor);
      const item = backup.index.backups.find((entry) => entry.id === match[1]);
      if (!item) throw notFoundError('没有找到这份备份');
      const filePath = path.join(backup.dir, item.filename);
      res.setHeader('Content-Disposition', `attachment; filename="${item.filename}"`);
      await serveFile(req, res, filePath, 'no-store');
      return;
    }

    if ((match = /^\/api\/backups\/([^/]+)$/.exec(apiPath))) {
      if (method !== 'DELETE') throw methodNotAllowed('DELETE');
      requireBookroomManager(actor);
      sendJson(res, 200, backup.deleteBackup(match[1], { actorId: actor.id }));
      return;
    }

    /* ---------------------------------- 插件 ---------------------------------- */

    const pluginState = () => ({
      plugins: pluginHost.getPlugins(),
      archived: pluginHost.getArchivedPlugins(),
      host: pluginHost.getRuntimeInfo()
    });
    const publishPluginState = (extra = {}) => {
      // Invalidate, don't push archive contents, settings or executable paths through SSE.
      broadcast('plugins.changed', {});
      sendJson(res, 200, { ...extra, ...pluginState() });
    };

    if (apiPath === '/api/plugins' && method === 'GET') {
      sendJson(res, 200, pluginState());
      return;
    }

    if (apiPath === '/api/plugins/reload' && method === 'POST') {
      requireAdmin(actor);
      await pluginHost.reload();
      publishPluginState();
      return;
    }

    if ((match = /^\/api\/plugins\/([^/]+)\/enabled$/.exec(apiPath))) {
      if (method !== 'PUT') throw methodNotAllowed('PUT');
      requireAdmin(actor);
      const plugin = await pluginHost.setEnabled(match[1], body && body.enabled);
      publishPluginState({ plugin });
      return;
    }

    if ((match = /^\/api\/plugins\/([^/]+)$/.exec(apiPath))) {
      if (method !== 'DELETE') throw methodNotAllowed('DELETE');
      requireAdmin(actor);
      const archived = await pluginHost.uninstall(match[1]);
      publishPluginState({ archive: archived });
      return;
    }

    if ((match = /^\/api\/plugins\/([^/]+)\/rollback$/.exec(apiPath))) {
      if (method !== 'POST') throw methodNotAllowed('POST');
      requireAdmin(actor);
      const plugin = await pluginHost.rollback(match[1], body && body.hash);
      publishPluginState({ plugin });
      return;
    }

    if ((match = /^\/api\/plugins\/([^/]+)\/restore$/.exec(apiPath))) {
      if (method !== 'POST') throw methodNotAllowed('POST');
      requireAdmin(actor);
      const plugin = await pluginHost.restore(match[1], body && body.hash);
      publishPluginState({ plugin });
      return;
    }

    if ((match = /^\/api\/plugins\/([^/]+)\/settings$/.exec(apiPath))) {
      const pluginId = match[1];
      if (method === 'GET') {
        const bookId = query.bookId || null;
        if (bookId && store.getBookRole(bookId, actor.id) === null) throw forbiddenError('你没有访问这本书的权限');
        sendJson(res, 200, {
          pluginId,
          schema: pluginHost.getSettingsSchema(pluginId).fields,
          values: pluginHost.getSettings(pluginId, { userId: actor.id, bookId }),
          bookId
        });
        return;
      }
      if (method === 'PUT' || method === 'PATCH') {
        const bookId = body.bookId || query.bookId || null;
        const values = await pluginHost.updateSettings(pluginId, body.values || body, { actor, bookId });
        sendJson(res, 200, { pluginId, values, bookId });
        return;
      }
      throw methodNotAllowed('GET, PUT, PATCH');
    }

    if (apiPath === '/api/library') throw methodNotAllowed('GET');
    if (apiPath.startsWith('/api/')) throw notFoundError('接口不存在');
    throw methodNotAllowed();
  }

  const server = http.createServer((req, res) => {
    (async () => {
      setSecurityHeaders(res);
      const method = String(req.method || 'GET').toUpperCase();
      try {
        const requestUrl = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
        let pathname;
        try { pathname = decodeURIComponent(requestUrl.pathname); }
        catch { throw new AppError('BAD_REQUEST', '地址编码不合法', { status: 400 }); }

        if (pathname === '/api' || pathname.startsWith('/api/')) {
          await handleApi(req, res, method, pathname, requestUrl);
          return;
        }
        if (pathname.startsWith('/plugin-assets/')) {
          if (method !== 'GET' && method !== 'HEAD') throw methodNotAllowed('GET, HEAD');
          await handlePluginAsset(req, res, pathname);
          return;
        }
        if (method !== 'GET' && method !== 'HEAD') throw methodNotAllowed('GET, HEAD');
        await handleStatic(req, res, pathname);
      } catch (error) {
        if (res.writableEnded) return;
        if (res.headersSent) { res.destroy(); return; }
        if (!(error instanceof AppError)) logger.error(`[server] ${method} ${req.url} 处理失败：`, error);
        sendError(res, error);
      }
    })();
  });

  server.on('upgrade', (req, socket, head) => {
    let pathname = '';
    try { pathname = new URL(req.url || '/', 'http://localhost').pathname; } catch { /* ignore */ }
    if (pathname === '/collab') collab.handleUpgrade(req, socket, head);
    else socket.destroy();
  });

  return {
    server, core, store, auth, collab, access, backup, pluginHost, dataDir, publicDir, pluginsDir, localMode,
    broadcast,
    async listen(port = 0, hostname = '127.0.0.1') {
      await new Promise((resolve, reject) => {
        const onError = (error) => { server.off('listening', onListening); reject(error); };
        const onListening = () => { server.off('error', onError); resolve(); };
        server.once('error', onError);
        server.once('listening', onListening);
        server.listen(port, hostname);
      });
      const address = server.address();
      const actualPort = typeof address === 'object' && address ? address.port : port;
      const urlHost = hostname === '0.0.0.0' || hostname === '::' ? '127.0.0.1' : hostname;
      const displayHost = urlHost.includes(':') ? `[${urlHost}]` : urlHost;
      return { port: actualPort, url: `http://${displayHost}:${actualPort}` };
    },
    async close() {
      backup.close();
      for (const client of sseClients) { try { client.res.end(); } catch { /* ignore */ } }
      sseClients.clear();
      await collab.close();
      if (server.listening) {
        await new Promise((resolve) => {
          server.close(() => resolve());
          server.closeIdleConnections?.();
        });
      }
      await pluginHost.deactivateAll();
      store.catalog?.close();
    }
  };
}
