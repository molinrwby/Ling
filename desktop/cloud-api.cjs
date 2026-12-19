'use strict';

const { normalizeCloudBookroomUrl } = require('./lib.cjs');
const WebSocket = require('ws');
const methods = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
const maxJsonBytes = 16 * 1024 * 1024;
const DEVICE_COOKIE = '__Host-ling_device';
const maxDeviceCookieAge = 31 * 24 * 60 * 60;

async function readJson(response) {
  if (!response.body) throw new Error('服务器未返回翎书房接口数据');
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    if (Number(response.headers.get('content-length')) > maxJsonBytes) throw new Error('云端书房响应过大');
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxJsonBytes) throw new Error('云端书房响应过大');
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally { reader.releaseLock(); }
  return JSON.parse(Buffer.concat(chunks, size).toString('utf8'));
}

// The caller selects the bookroom once; an API request cannot change it.
function createCloudApi(address, { fetch, sessionCookies, deviceCookies, allowHttp = false } = {}) {
  if (typeof fetch !== 'function') throw new TypeError('A bookroom session fetch is required');
  const base = new URL(normalizeCloudBookroomUrl(address, { allowHttp }));
  const isSecure = base.protocol === 'https:';
  const cookieUrl = base.origin + '/';
  const hasVault = isSecure && sessionCookies && deviceCookies && deviceCookies !== sessionCookies;
  async function copyDeviceCookie(source, destination) {
    const now = Date.now() / 1000;
    const entries = await source.get({ url: cookieUrl, name: DEVICE_COOKIE });
    const cookie = entries.length === 1 ? entries[0] : null;
    if (!cookie || cookie.secure !== true || cookie.httpOnly !== true || cookie.hostOnly !== true ||
        cookie.path !== '/' || cookie.sameSite !== 'strict' || cookie.session !== false ||
        !/^[A-Za-z0-9_-]{43}$/.test(cookie.value) || !Number.isFinite(cookie.expirationDate) ||
        cookie.expirationDate <= now || cookie.expirationDate > now + maxDeviceCookieAge) {
      await destination.remove(cookieUrl, DEVICE_COOKIE);
      return;
    }
    await destination.set({ url: cookieUrl, name: DEVICE_COOKIE, value: cookie.value, path: '/',
      secure: true, httpOnly: true, sameSite: 'strict', expirationDate: cookie.expirationDate });
  }
  let initializing;
  const ready = () => hasVault ? (initializing ||= copyDeviceCookie(deviceCookies, sessionCookies)) : Promise.resolve();
  let identityWrites = Promise.resolve();
  function resolve(route) {
    if (typeof route !== 'string' || route.length > 4096 || !route.startsWith('/api/') || /[#\\\x00-\x20\x7f]/.test(route)) {
      throw new Error('无效的书房接口路径');
    }
    const pathname = route.split('?')[0];
    for (const segment of pathname.split('/')) {
      const decoded = decodeURIComponent(segment);
      if (decoded === '.' || decoded === '..' || /[/\\%\x00-\x1f\x7f]/.test(decoded)) throw new Error('无效的书房接口路径');
    }
    const target = new URL(route.slice(1), base);
    if (target.origin !== base.origin || !target.pathname.startsWith(`${base.pathname}api/`)) throw new Error('书房接口超出连接范围');
    return target.href;
  }
  async function request(route, { method = 'GET', body, signal } = {}) {
    if (!methods.has(method) || (method === 'GET' && body !== undefined)) throw new Error('无效的请求方法');
    const target = resolve(route);
    const apiPath = decodeURIComponent(new URL(target).pathname.slice(base.pathname.length - 1));
    const deviceRoute = /^\/api\/auth\/device-accounts(?:\/|$)/.test(apiPath);
    if (!isSecure && (deviceRoute && method !== 'GET' || apiPath === '/api/auth/login' && body?.remember === true)) {
      return { status: 403, data: { error: { code: 'FORBIDDEN', message: '管理此设备记住的账号需要 HTTPS' } } };
    }
    const perform = async () => {
      await ready();
      const response = await fetch(target, {
        method, signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
        redirect: 'error', credentials: 'include', cache: 'no-store',
        headers: { Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body)
      });
      const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
      if (response.status !== 204 && type !== 'application/json') {
        await response.body?.cancel();
        throw new Error('服务器未返回翎书房接口数据');
      }
      const result = { status: response.status, data: response.status === 204 ? null : await readJson(response) };
      if (hasVault && response.ok && method !== 'GET' && /^\/api\/auth\//.test(apiPath)) {
        await copyDeviceCookie(sessionCookies, deviceCookies);
        await deviceCookies.flushStore();
      }
      return result;
    };
    if (!(hasVault && method !== 'GET' && /^\/api\/auth\//.test(apiPath))) return perform();
    const result = identityWrites.then(perform);
    identityWrites = result.catch(() => {});
    return result;
  }
  async function openEvents({ signal } = {}) {
    await ready();
    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(), 15000);
    let response;
    try {
      response = await fetch(resolve('/api/events'), {
        signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal,
        redirect: 'error', credentials: 'include', cache: 'no-store',
        headers: { Accept: 'text/event-stream' }
      });
    } finally { clearTimeout(deadline); }
    if (!response.ok || !response.body || response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'text/event-stream') {
      await response.body?.cancel();
      throw new Error(`无法打开书房事件流（${response.status}）`);
    }
    return response.body;
  }
  async function openCollaboration(chapterId) {
    if (typeof chapterId !== 'string' || !/^ch_[A-Za-z0-9-]{1,117}$/.test(chapterId)) throw new Error('无效的协作章节');
    const target = new URL('collab', base);
    target.searchParams.set('chapter', chapterId);
    const cookies = await sessionCookies?.get({ url: target.href, name: 'ling_session' });
    if (cookies?.length !== 1 || !/^[A-Za-z0-9_-]{1,512}$/.test(cookies[0].value)) throw new Error('请先登录云端书房');
    target.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
    return new WebSocket(target, { headers: { Cookie: `ling_session=${cookies[0].value}`, Origin: base.origin },
      followRedirects: false, handshakeTimeout: 15000, maxPayload: 4 * 1024 * 1024, perMessageDeflate: false });
  }
  return { request, openEvents, openCollaboration };
}

module.exports = { createCloudApi };
