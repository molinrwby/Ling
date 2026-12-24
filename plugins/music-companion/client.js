import { createSpotifyPlayback, spotifyPlaybackBody, spotifyRedirectUri } from './spotify-playback.mjs';
import { attachMusicLibrary } from './library-client.mjs';

const types = { song: '单曲', track: '单曲', album: '专辑', playlist: '歌单' };

// Only forward a validated resource ID, never the shared query, tracking token or prose.
export function parseMusic(text) {
  const raw = text.match(/https?:\/\/[^\s<>"'，。！、）】]+|spotify:(?:track|album|playlist):[a-zA-Z0-9]+/i)?.[0];
  if (!raw) return null;
  let url;
  try { url = new URL(raw); } catch { return null; }
  if (url.username || url.password || url.port) return null;
  if (url.hostname === 'open.spotify.com' || url.protocol === 'spotify:') {
    const path = url.protocol === 'spotify:' ? '/' + url.pathname.replace(':', '/') : url.pathname;
    const match = path.match(/^\/(?:intl-[a-zA-Z-]+\/)?(?:embed\/)?(track|album|playlist)\/([a-zA-Z0-9]{22})\/?$/);
    if (!match) return null;
    const [, kind, id] = match;
    return { label: `Spotify · ${types[kind]}`, link: `https://open.spotify.com/${kind}/${id}`,
      src: `https://open.spotify.com/embed/${kind}/${id}`, height: kind === 'track' ? 152 : 352 };
  }
  if (!['music.163.com', 'y.music.163.com', 'm.music.163.com'].includes(url.hostname)) return null;
  const route = url.hash.startsWith('#/') ? url.hash.slice(1) : url.pathname + url.search;
  const match = route.match(/^\/(?:m\/|share\/)?(song|album|playlist)(?:\/(\d+))?\/?(?:\?(.*))?$/);
  if (!match) return null;
  const [, kind, pathId, query] = match;
  const id = pathId || new URLSearchParams(query).get('id');
  if (!/^[1-9]\d{0,19}$/.test(id)) return null;
  const type = { song: 2, album: 1, playlist: 0 }[kind];
  const height = kind === 'song' ? 66 : 300;
  return { label: `网易云音乐 · ${types[kind]}`, link: `https://music.163.com/${kind}?id=${id}`,
    src: `https://music.163.com/outchain/player?type=${type}&id=${id}&auto=0&height=${height}`, height: height + 20 };
}

export function activate(ctx) {
  const key = `ling.music.v1:${ctx.app.getState().userId || 'local'}`;
  let history = [];
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (Array.isArray(saved)) history = saved.filter(item => typeof item?.name === 'string' &&
      typeof item.link === 'string' && parseMusic(item.link)?.link === item.link).slice(0, 8);
  } catch { /* Storage may be unavailable in a private window. */ }

  const dock = document.createElement('section');
  dock.className = 'ling-music';
  dock.hidden = true;
  dock.setAttribute('aria-label', '随笺听');
  dock.innerHTML = `
    <div class="lm-card">
      <div class="lm-row"><strong>♫　随笺听</strong><button type="button" data-fold>收起 ↓</button></div>
      <div data-now hidden>
        <div class="lm-row"><b data-title></b><button type="button" data-stop>停止</button></div>
        <div data-player></div>
        <div class="lm-row" data-spotify hidden>
          <button type="button" data-spotify-action>连接 Spotify</button>
          <button type="button" data-spotify-disconnect hidden>断开</button>
        </div>
        <small data-spotify-info hidden></small>
        <div class="lm-row" data-volume>
          <button type="button" data-mute>静音</button>
          <input type="range" min="0" max="100" aria-label="音乐音量">
          <output></output>
        </div>
        <button type="button" data-volume-help hidden>音量</button>
        <small data-volume-info hidden></small>
        <div class="lm-row"><span data-source></span><a target="_blank" rel="noopener noreferrer">去原站听 ↗</a></div>
      </div>
      <details class="lm-daily" data-daily hidden>
        <summary>每日推荐</summary>
        <div class="lm-row"><span data-daily-title></span><button type="button" data-refresh-daily>刷新</button></div>
        <div data-daily-list></div>
      </details>
      <form data-load-link>
        <label>网易云音乐 / Spotify<input required maxlength="2048" autocomplete="off" placeholder="粘贴单曲、专辑或歌单分享链接"></label>
        <div class="lm-row"><input maxlength="32" aria-label="音乐备注" placeholder="备注（如：雨夜写作）"><button class="lm-primary">载入</button></div>
      </form>
      <p role="status" data-message></p>
      <details class="lm-library" data-music-library hidden>
        <summary>管理音乐</summary>
        <fieldset data-library-area>
          <form data-playlist-form>
            <label>今日歌单<input data-playlist-title maxlength="80" required></label>
            <small data-playlist-status></small>
            <ol data-playlist-tracks></ol>
            <div class="lm-library-actions">
              <button type="submit" class="lm-primary" data-publish-playlist disabled>发布今日歌单</button>
              <button type="button" data-withdraw-playlist hidden>撤下</button>
              <button type="button" data-reset-playlist hidden>重新加载已发布歌单</button>
            </div>
          </form>
          <form data-music-upload>
            <label>上传音频<input data-music-files type="file" multiple required></label>
            <div class="lm-row"><small>每首最多 32 MiB</small><button type="submit">上传</button></div>
          </form>
          <div class="lm-library-catalog">
            <div class="lm-row"><strong>曲库</strong><small data-library-count></small></div>
            <input type="search" aria-label="搜索曲库" placeholder="搜索曲名或艺人" data-track-search>
            <small data-library-empty></small>
            <ul data-library-tracks></ul>
          </div>
          <form data-track-editor hidden>
            <label>曲名<input data-edit-title maxlength="120" required></label>
            <label>艺人<input data-edit-artist maxlength="120"></label>
            <div class="lm-library-actions"><button type="submit">保存</button><button type="button" data-edit-cancel>取消</button></div>
          </form>
        </fieldset>
        <p role="status" data-library-message></p>
      </details>
      <details data-history><summary>最近使用</summary><div data-list></div></details>
      <small>在播放器内点播放，收起后继续听。若只能试听或无法加载，请去原站播放。</small>
    </div>`;
  const find = selector => dock.querySelector(selector);
  const card = find('.lm-card'), now = find('[data-now]');
  const player = find('[data-player]'), list = find('[data-list]'), message = find('[data-message]');
  const [input, note] = dock.querySelectorAll('[data-load-link] input');
  let current = null;
  let resource = null;
  let statusRoot = null;
  let audio = null;
  let spotify = null;
  let spotifyMode = false;
  let spotifyPaused = false;
  let spotifyBusy = false;
  let config = null;
  let configLoading;
  let libraryPanel;
  let cloudInfo;
  let disposed = false;
  const bridge = window.lingMusic;
  const agent = window.navigator.userAgent;
  const deviceVolumeOnly = /iPad|iPhone|iPod/.test(agent) ||
    (window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1);
  const range = find('input[type=range]'), info = find('[data-volume-info]');
  const muteButtons = dock.querySelectorAll('[data-mute]');
  let volume = 70, previous = 70, request = 0, editedVolume = false;
  try {
    const saved = localStorage.getItem(`${key}:volume`);
    if (saved !== null && /^([0-9]{1,2}|100)$/.test(saved)) volume = Number(saved);
  } catch { /* Keep the default volume. */ }

  async function syncVolume(remember = false) {
    if (volume) previous = volume;
    range.value = String(volume);
    find('output').textContent = `${volume}%`;
    muteButtons.forEach(button => { button.textContent = volume ? '静音' : '恢复'; });
    if (!hasVolume()) return;
    const id = ++request;
    try {
      let active = true;
      if (audio) audio.volume = volume / 100;
      else if (spotifyMode) await spotify.setVolume(volume / 100);
      else active = await bridge.setVolume(volume, remember === true);
      if (id !== request) return;
      info.hidden = active;
      info.textContent = active ? '' : '音量将在播放时尝试应用，若无效请使用系统音量合成器。';
    } catch {
      if (id !== request) return;
      info.hidden = false;
      info.textContent = '无法调节当前播放器，请使用设备音量。';
    }
  }
  function changeVolume(value) {
    if (!Number.isFinite(value) || !hasVolume()) return;
    editedVolume = true;
    volume = value;
    try { localStorage.setItem(`${key}:volume`, String(volume)); } catch { /* session only */ }
    syncVolume(true);
  }
  function hasVolume() {
    if (audio) return !deviceVolumeOnly;
    if (spotifyMode) return !deviceVolumeOnly && Boolean(spotify?.connected);
    return Boolean(bridge?.setVolume);
  }
  function renderVolume() {
    request += 1;
    const available = hasVolume();
    find('[data-volume]').hidden = !available;
    find('[data-volume-help]').hidden = available;
    info.hidden = available;
    info.textContent = available ? '' : /Windows/.test(agent)
      ? '请在播放器内调节，或手动打开 Windows 设置 → 系统 → 声音 → 音量合成器。系统调节可能影响整个应用的音量。'
      : '请通过播放器或设备音量键调节声音。';
  }
  renderVolume();
  range.oninput = () => changeVolume(range.valueAsNumber);
  muteButtons.forEach(button => { button.onclick = () => changeVolume(volume ? 0 : previous); });
  find('[data-volume-help]').onclick = () => { show(); info.scrollIntoView({ block: 'nearest' }); };
  bridge?.getVolume?.().then(saved => {
    if (disposed || editedVolume || !Number.isInteger(saved) || saved <= 0 || saved > 100) return;
    volume = saved;
    void syncVolume();
  }).catch(() => {});

  function show() {
    dock.hidden = card.hidden = false;
    if (!current) input.focus();
    void refreshSources();
  }
  function fold() {
    dock.hidden = card.hidden = true;
  }
  function syncStatus() {
    if (!statusRoot) return;
    statusRoot.hidden = !current;
    const title = find('[data-title]').textContent;
    statusRoot.querySelector('[data-music-show]').title = title || '打开随笺听';
  }
  function stop() {
    clearPlayback();
    current = null;
    resource = null;
    now.hidden = true;
    message.textContent = '';
    syncStatus();
    renderSpotify();
  }
  function clearPlayback() {
    audio?.pause();
    audio = null;
    if (spotifyMode) void Promise.resolve(spotify?.pause()).catch(() => {});
    spotifyMode = false;
    player.replaceChildren();
    renderVolume();
  }
  function drawList() {
    list.replaceChildren();
    find('[data-history]').hidden = !history.length;
    for (const item of history) {
      const row = document.createElement('div');
      row.className = 'lm-row';
      const choose = document.createElement('button');
      choose.textContent = item.name;
      choose.title = item.link;
      choose.onclick = () => load(parseMusic(item.link), item.name);
      const remove = document.createElement('button');
      remove.textContent = '移除';
      remove.setAttribute('aria-label', `移除记录：${item.name}`);
      remove.onclick = () => { history = history.filter(entry => entry !== item); save(); };
      row.append(choose, remove);
      list.append(row);
    }
  }
  function save() {
    drawList();
    try { localStorage.setItem(key, JSON.stringify(history)); }
    catch { message.textContent = '无法保存记录，本次仍可使用。'; }
  }
  function mountEmbed(active) {
    const frame = document.createElement('iframe');
    frame.name = 'ling-music-player';
    frame.onload = () => { if (!disposed && resource === active) void syncVolume(); };
    frame.title = active.label + '播放器';
    frame.allow = 'autoplay; encrypted-media; fullscreen; picture-in-picture';
    frame.referrerPolicy = 'no-referrer';
    frame.height = active.height;
    frame.src = active.src;
    player.replaceChildren(frame);
  }
  function load(active, name) {
    const { link, label } = active;
    if (current !== link) {
      clearPlayback();
      current = link;
      resource = active;
      mountEmbed(active);
    }
    name ||= history.find(item => item.link === link)?.name || `${label} · ${link.split(/[=/]/).pop().slice(-6)}`;
    find('[data-title]').textContent = name;
    syncStatus();
    find('[data-source]').textContent = label;
    const original = find('a');
    original.hidden = false;
    original.href = link;
    now.hidden = false;
    find('[data-history]').open = false;
    message.textContent = '';
    history = [{ link, name }, ...history.filter(item => item.link !== link)].slice(0, 8);
    save();
    card.scrollTop = 0;
    renderSpotify();
    void refreshSources();
  }
  function renderSpotify() {
    const eligible = Boolean(resource && spotifyPlaybackBody(resource.link) && !bridge?.setVolume);
    const redirect = window.isSecureContext && spotifyRedirectUri(window.location);
    const action = find('[data-spotify-action]');
    find('[data-spotify]').hidden = !eligible || !config?.spotifyClientId || !redirect;
    action.disabled = spotifyBusy;
    action.textContent = spotifyBusy ? '请稍候…' : '连接 Spotify';
    if (!spotifyBusy && spotify?.connected) {
      action.textContent = spotifyMode ? (spotifyPaused ? '继续' : '暂停') : '用 Spotify 网页播放';
    }
    find('[data-spotify-disconnect]').hidden = !spotify;
    const availability = find('[data-spotify-info]');
    const hint = !redirect ? 'Spotify 网页音量需要 HTTPS。' : !config?.spotifyClientId ? '书房尚未配置 Spotify 网页播放。' : '';
    availability.hidden = !eligible || config === null || !hint;
    availability.textContent = hint;
  }
  find('[data-spotify-action]').onclick = async () => {
    if (spotifyBusy || !resource || !config?.spotifyClientId) return;
    const target = resource;
    let replacingEmbed = false;
    spotifyBusy = true;
    renderSpotify();
    try {
      if (!spotify?.connected) {
        spotify?.disconnect();
        if (spotifyMode) {
          spotifyMode = false;
          mountEmbed(target);
          renderVolume();
        }
        spotify = createSpotifyPlayback({
          clientId: config.spotifyClientId,
          onState: state => {
            if (state) spotifyPaused = state.paused;
            if (!state && spotifyMode) {
              renderVolume();
              void syncVolume();
            }
            renderSpotify();
          },
          onError: error => { if (!disposed) message.textContent = error.message; }
        });
        await spotify.connect(deviceVolumeOnly ? 1 : volume / 100);
      } else if (spotifyMode) {
        await (spotifyPaused ? spotify.resume() : spotify.pause());
      } else {
        replacingEmbed = true;
        player.replaceChildren();
        await spotify.play(target.link);
        if (resource !== target || disposed) {
          await spotify?.pause();
          return;
        }
        spotifyMode = true;
        spotifyPaused = false;
        renderVolume();
        void syncVolume();
      }
      if (!disposed) message.textContent = '';
    } catch (error) {
      if (!disposed && resource === target) {
        message.textContent = error.message;
        if (replacingEmbed) mountEmbed(target);
      }
    } finally {
      spotifyBusy = false;
      if (!disposed) renderSpotify();
    }
  };
  find('[data-spotify-disconnect]').onclick = () => {
    spotify?.disconnect();
    spotify = null;
    if (spotifyMode && resource) {
      spotifyMode = false;
      mountEmbed(resource);
      renderVolume();
    }
    renderSpotify();
  };

  function loadDaily(track, nextTracks = []) {
    clearPlayback();
    const element = document.createElement('audio');
    element.controls = true;
    element.preload = 'none';
    element.setAttribute('aria-label', track.title);
    element.src = '/api/ext/music-companion/daily-audio/' + encodeURIComponent(track.id);
    element.onerror = () => { if (audio === element) message.textContent = '这首音频当前不可播放，请刷新今日歌单。'; };
    element.onended = () => { if (audio === element && nextTracks.length) loadDaily(nextTracks[0], nextTracks.slice(1)); };
    audio = element;
    resource = null;
    current = track.id;
    player.append(element);
    find('[data-title]').textContent = track.title;
    find('[data-source]').textContent = track.artist || '书房曲库';
    find('a').hidden = true;
    now.hidden = false;
    message.textContent = '';
    renderVolume();
    void syncVolume();
    syncStatus();
    renderSpotify();
    void element.play().catch(() => {});
  }

  async function reloadDaily() {
    const value = await ctx.api.get('/daily-audio');
    if (disposed) return value;
    const list = find('[data-daily-list]');
    find('[data-daily-title]').textContent = value.playlist?.title || value.date;
    list.replaceChildren();
    value.tracks.forEach((track, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = track.artist ? `${track.title} · ${track.artist}` : track.title;
      button.onclick = () => loadDaily(track, value.tracks.slice(index + 1));
      list.append(button);
    });
    if (!value.tracks.length) list.textContent = '今日歌单尚未发布。';
    libraryPanel?.updateDaily(value);
    return value;
  }

  async function refreshSources() {
    if (!ctx.api?.get || configLoading) return configLoading;
    configLoading = (async () => {
      if (!config) {
        try {
          [config, cloudInfo] = await Promise.all([ctx.api.get('/player-config'), window.lingCloud?.info().catch(() => null)]);
        }
        catch { return; }
      }
      if (disposed) return;
      renderSpotify();
      if (!config.dailyAudio) return;
      const details = find('[data-daily]');
      details.hidden = false;
      if (cloudInfo?.address) {
        const link = document.createElement('a');
        link.href = cloudInfo.address;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = '在浏览器打开书房，播放或管理每日推荐 ↗';
        find('[data-refresh-daily]').hidden = true;
        find('[data-daily-list]').replaceChildren(link);
        return;
      }
      const management = find('[data-music-library]');
      management.hidden = !config.canManageMusic;
      if (config.canManageMusic && !libraryPanel) libraryPanel = attachMusicLibrary(dock, { api: ctx.api, play: loadDaily, reloadDaily });
      try {
        await reloadDaily();
      } catch {
        if (!disposed) find('[data-daily-list]').textContent = '无法读取每日推荐，请刷新重试。';
      }
      if (management.open) refreshLibrary();
    })().finally(() => { configLoading = null; });
    return configLoading;
  }
  function refreshLibrary() {
    void libraryPanel?.refresh().catch(() => { if (!disposed) find('[data-library-message]').textContent = '无法读取曲库，请重新打开管理音乐。'; });
  }
  find('[data-refresh-daily]').onclick = () => { void refreshSources(); };
  find('[data-music-library]').ontoggle = event => { if (event.target.open) refreshLibrary(); };
  find('[data-load-link]').onsubmit = event => {
    event.preventDefault();
    const resource = parseMusic(input.value);
    if (!resource) {
      message.textContent = '请使用 music.163.com 或 open.spotify.com 的完整作品链接。短链接请先在浏览器打开，再复制地址。';
      return;
    }
    load(resource, note.value.trim());
    event.target.reset();
  };
  find('[data-fold]').onclick = fold;
  dock.querySelectorAll('[data-stop]').forEach(button => { button.onclick = stop; });
  dock.onkeydown = event => {
    if (event.key === 'Escape' && !event.isComposing) { event.stopPropagation(); fold(); }
  };
  drawList();
  ctx.ui.addStatusItem?.({
    id: 'player',
    render(root) {
      statusRoot = root;
      root.classList.add('lm-status');
      root.innerHTML = '<button class="plugin-status-control" type="button" data-music-show>♫ 随笺听</button><button class="plugin-status-control" type="button" aria-label="停止随笺听音乐" data-music-stop>停止</button>';
      root.querySelector('[data-music-show]').onclick = show;
      root.querySelector('[data-music-stop]').onclick = stop;
      syncStatus();
      return () => { if (statusRoot === root) statusRoot = null; };
    }
  });
  ctx.ui.addCommand({
    id: 'open', title: '打开随笺听 · 音乐', showInTools: true,
    hint: '打开写作伴奏播放器', keywords: ['网易云', 'Spotify', '伴奏'], run: show
  });
  ctx.ui.addCommand({ id: 'stop', title: '停止随笺听音乐', run: stop });
  document.body.append(dock);
  return () => {
    disposed = true;
    libraryPanel?.dispose();
    spotify?.disconnect();
    audio?.pause();
    dock.remove();
  };
}
