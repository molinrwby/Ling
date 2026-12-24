const SDK = 'https://sdk.scdn.co/spotify-player.js';
const ACCOUNTS = 'https://accounts.spotify.com';
const PLAY = 'https://api.spotify.com/v1/me/player/play';
const SCOPES = 'streaming user-read-email user-read-private user-modify-playback-state';
let sdkLoading;

export function spotifyRedirectUri(location) {
  if (location.protocol !== 'https:' && !(location.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(location.hostname))) {
    return null;
  }
  return new URL('/spotify-callback.html', location.origin).href;
}

export function spotifyPlaybackBody(link) {
  const match = /^https:\/\/open\.spotify\.com\/(track|playlist|album)\/([a-zA-Z0-9]{22})$/.exec(link);
  if (!match) return null;
  const uri = `spotify:${match[1]}:${match[2]}`;
  return match[1] === 'track' ? { uris: [uri] } : { context_uri: uri };
}

function loadSdk(browser) {
  if (browser.Spotify?.Player) return Promise.resolve(browser.Spotify);
  return sdkLoading ||= new Promise((resolve, reject) => {
    const script = browser.document.createElement('script');
    const previous = browser.onSpotifyWebPlaybackSDKReady;
    const callback = () => finish();
    function finish(error) {
      clearTimeout(timer);
      if (browser.onSpotifyWebPlaybackSDKReady === callback) browser.onSpotifyWebPlaybackSDKReady = previous;
      if (error) {
        script.remove();
        sdkLoading = null;
        reject(error);
      } else {
        resolve(browser.Spotify);
        previous?.();
      }
    }
    const unavailable = () => finish(new Error('Spotify 播放组件加载失败，请重试。'));
    const timer = setTimeout(unavailable, 15000);
    browser.onSpotifyWebPlaybackSDKReady = callback;
    script.src = SDK;
    script.async = true;
    script.onerror = unavailable;
    browser.document.head.append(script);
  });
}

function base64url(data, browser) {
  return browser.btoa(String.fromCharCode(...data)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function spotifyFetch(browser, url, options, signal) {
  signal.throwIfAborted();
  const controller = new AbortController();
  const abort = () => controller.abort(signal.reason);
  signal.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(() => controller.abort(), 15000);
  try { return await browser.fetch(url, { ...options, signal: controller.signal }); }
  finally { clearTimeout(timeout); signal.removeEventListener('abort', abort); }
}

async function tokenRequest(browser, fields, signal) {
  const response = await spotifyFetch(browser, ACCOUNTS + '/api/token', {
    method: 'POST', body: new URLSearchParams(fields)
  }, signal);
  if (!response.ok) throw new Error('Spotify 登录或续期失败，请重新连接。');
  const data = await response.json();
  if (typeof data.access_token !== 'string' || !data.access_token || !Number.isFinite(data.expires_in) || data.expires_in <= 0) {
    throw new Error('Spotify 返回的登录信息无效。');
  }
  return data;
}

async function authorize(browser, clientId, redirectUri, signal) {
  const popup = browser.open('about:blank', '_blank', 'popup,width=510,height=680');
  if (!popup) throw new Error('浏览器拦截了 Spotify 登录窗口，请允许弹窗后重试。');
  let bus;
  try {
    popup.opener = null;
    const state = base64url(browser.crypto.getRandomValues(new Uint8Array(32)), browser);
    const verifier = base64url(browser.crypto.getRandomValues(new Uint8Array(32)), browser);
    const digest = await browser.crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    signal.throwIfAborted();
    bus = new browser.BroadcastChannel('ling-spotify-' + state);
    const code = await new Promise((resolve, reject) => {
      const abort = () => finish(signal.reason);
      const timer = setTimeout(() => finish(new Error('Spotify 授权超时，请重新连接。')), 180000);
      function finish(error, result) {
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        if (error) reject(error); else resolve(result);
      }
      signal.addEventListener('abort', abort, { once: true });
      bus.onmessage = ({ data }) => {
        if (data?.state !== state) return;
        if (typeof data.code === 'string' && data.code && data.code.length <= 4096) finish(null, data.code);
        else finish(new Error('Spotify 授权没有完成。'));
      };
      const url = new URL(ACCOUNTS + '/authorize');
      url.search = new URLSearchParams({
        response_type: 'code', client_id: clientId, redirect_uri: redirectUri, scope: SCOPES,
        code_challenge_method: 'S256', code_challenge: base64url(new Uint8Array(digest), browser), state
      });
      try { popup.location.replace(url.href); } catch (error) { finish(error); }
    });
    return await tokenRequest(browser, {
      grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: verifier, client_id: clientId
    }, signal);
  } finally {
    bus?.close();
    try { popup.close(); } catch { /* Login window may already be closed. */ }
  }
}

export function createSpotifyPlayback({ clientId, browser = window, onState = () => {}, onError = () => {} }) {
  const redirectUri = spotifyRedirectUri(browser.location);
  let connection;
  let player;
  let deviceId;
  let resolveReady;
  let rejectReady;
  let refresh;
  let access;
  let refreshToken;
  let expiresAt;
  function update(data) {
    access = data.access_token;
    refreshToken = data.refresh_token || refreshToken;
    expiresAt = Date.now() + data.expires_in * 1000;
    return access;
  }
  function token(signal) {
    signal.throwIfAborted();
    if (access && expiresAt - Date.now() > 30000) return Promise.resolve(access);
    if (!refreshToken) return Promise.reject(new Error('Spotify 登录已过期，请重新连接。'));
    if (refresh) return refresh;
    const pending = tokenRequest(browser, {
      grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId
    }, signal).then(data => { signal.throwIfAborted(); return update(data); }).finally(() => {
      if (refresh === pending) refresh = null;
    });
    refresh = pending;
    return pending;
  }
  function disconnect() {
    const previous = connection;
    connection = null;
    previous?.abort();
    player?.disconnect();
    player = deviceId = resolveReady = rejectReady = access = refreshToken = refresh = null;
  }
  async function connect(volume) {
    if (!redirectUri || !browser.isSecureContext || !browser.BroadcastChannel) {
      throw new Error('Spotify 网页播放需要 HTTPS，或使用 127.0.0.1 回环地址和支持的浏览器。');
    }
    disconnect();
    const active = new AbortController();
    connection = active;
    const { signal } = active;
    try {
      update(await authorize(browser, clientId, redirectUri, signal));
      const sdk = await loadSdk(browser);
      signal.throwIfAborted();
      if (!sdk?.Player) throw new Error('Spotify 播放组件不可用。');
      player = new sdk.Player({
        name: '翎 · 随笺听', volume,
        getOAuthToken(callback) {
          token(signal).then(callback).catch(error => { if (!signal.aborted) onError(error); });
        }
      });
      player.addListener('ready', ({ device_id }) => {
        if (signal.aborted) return;
        deviceId = device_id;
        resolveReady?.();
        onState(null);
      });
      player.addListener('not_ready', () => {
        if (signal.aborted) return;
        deviceId = null;
        onState(null);
      });
      player.addListener('player_state_changed', state => { if (!signal.aborted) onState(state); });
      for (const [event, message] of [
        ['initialization_error', '当前浏览器无法启动 Spotify 播放器。'],
        ['authentication_error', 'Spotify 登录已失效，请重新连接。'],
        ['account_error', 'Spotify 网页播放需要 Premium，并且此账号须获应用授权。'],
        ['playback_error', 'Spotify 无法播放当前曲目。'],
        ['autoplay_failed', '请点击播放按钮启动 Spotify 播放。']
      ]) player.addListener(event, () => {
        if (signal.aborted) return;
        const error = new Error(message);
        if (rejectReady) rejectReady(error); else onError(error);
      });
      await new Promise((resolve, reject) => {
        let settled = false;
        const abort = () => finish(signal.reason);
        const timeout = setTimeout(() => finish(new Error('Spotify 播放器连接超时。')), 20000);
        function finish(error) {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          signal.removeEventListener('abort', abort);
          resolveReady = rejectReady = null;
          if (error) reject(error); else resolve();
        }
        resolveReady = () => finish();
        rejectReady = finish;
        signal.addEventListener('abort', abort, { once: true });
        Promise.resolve(player.connect()).then(ok => { if (!ok) finish(new Error('Spotify 播放器未能连接。')); }).catch(finish);
      });
    } catch (error) {
      if (connection === active) disconnect();
      throw error;
    }
  }
  return {
    connect, disconnect,
    get connected() { return Boolean(deviceId); },
    async play(link) {
      const body = spotifyPlaybackBody(link);
      if (!body || !deviceId || !connection) throw new Error('Spotify 播放设备未就绪，请重新连接。');
      const { signal } = connection;
      const target = deviceId;
      await player.activateElement();
      const bearer = await token(signal);
      const response = await spotifyFetch(browser, PLAY + '?' + new URLSearchParams({ device_id: target }), {
        method: 'PUT', body: JSON.stringify(body),
        headers: { Authorization: 'Bearer ' + bearer, 'Content-Type': 'application/json' }
      }, signal);
      if (!response.ok) throw new Error(`Spotify 无法开始播放（HTTP ${response.status}）。`);
    },
    setVolume(value) { return player?.setVolume(value); },
    pause() { return player?.pause(); },
    resume() { return player?.resume(); }
  };
}
