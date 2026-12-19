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
        <div class="lm-row" data-volume>
          <button type="button" data-mute>静音</button>
          <input type="range" min="0" max="100" aria-label="音乐音量">
          <output></output>
        </div>
        <small data-volume-info hidden></small>
        <div class="lm-row"><span data-source></span><a target="_blank" rel="noopener noreferrer">去原站听 ↗</a></div>
      </div>
      <form>
        <label>网易云音乐 / Spotify<input required maxlength="2048" autocomplete="off" placeholder="粘贴单曲、专辑或歌单分享链接"></label>
        <div class="lm-row"><input maxlength="32" aria-label="音乐备注" placeholder="备注（如：雨夜写作）"><button class="lm-primary">载入</button></div>
      </form>
      <p role="status"></p>
      <details><summary>最近使用</summary><div data-list></div></details>
      <small>在播放器内点播放，收起后继续听。若只能试听或无法加载，请去原站播放。</small>
    </div>
    <div class="lm-mini" hidden><button type="button" data-open>♫ 随笺听</button><button type="button" data-mute>静音</button><button type="button" data-stop>停止</button></div>`;
  const find = selector => dock.querySelector(selector);
  const card = find('.lm-card'), mini = find('.lm-mini'), now = find('[data-now]');
  const player = find('[data-player]'), list = find('[data-list]'), message = find('p');
  const [input, note] = dock.querySelectorAll('form input');
  let current = null;
  const range = find('input[type=range]'), info = find('[data-volume-info]');
  const muteButtons = dock.querySelectorAll('[data-mute]');
  let volume = 70, previous = 70, request = 0, editedVolume = false;
  try {
    const saved = localStorage.getItem(`${key}:volume`);
    if (saved !== null && /^([0-9]{1,2}|100)$/.test(saved)) volume = Number(saved);
  } catch { /* Keep the default volume. */ }

  async function syncVolume(remember = false) {
    if (!window.lingMusic?.setVolume) return;
    if (volume) previous = volume;
    range.value = String(volume);
    find('output').textContent = `${volume}%`;
    muteButtons.forEach(button => { button.textContent = volume ? '静音' : '恢复'; });
    const id = ++request;
    try {
      const active = await window.lingMusic.setVolume(volume, remember === true);
      if (id !== request) return;
      info.hidden = active;
      info.textContent = active ? '' : '音量将在播放时尝试应用，若无效请使用系统音量合成器。';
    } catch {
      if (id !== request) return;
      info.hidden = false;
      info.textContent = '无法调节当前播放器，请使用系统音量合成器。';
    }
  }
  function changeVolume(value) {
    editedVolume = true;
    volume = value;
    try { localStorage.setItem(`${key}:volume`, String(volume)); } catch { /* session only */ }
    syncVolume(true);
  }
  if (window.lingMusic?.setVolume) {
    range.oninput = () => changeVolume(range.valueAsNumber);
    muteButtons.forEach(button => { button.onclick = () => changeVolume(volume ? 0 : previous); });
    if (window.lingMusic.getVolume) {
      window.lingMusic.getVolume().then(saved => {
        if (editedVolume || !Number.isInteger(saved) || saved <= 0 || saved > 100) return;
        volume = saved;
        syncVolume();
      }).catch(() => {});
    }
  } else {
    find('[data-volume]').hidden = true;
    info.hidden = false;
    const windows = /Windows/.test(window.navigator.userAgent);
    info.textContent = windows
      ? '请在播放器内调节，或手动打开 Windows 设置 → 系统 → 声音 → 音量合成器。系统调节可能影响整个应用的音量。'
      : '请通过播放器或设备音量键调节声音。';
    muteButtons.forEach(button => {
      button.textContent = '音量';
      button.onclick = () => { show(); info.scrollIntoView({ block: 'nearest' }); };
    });
    find('[data-volume]').after(find('[data-mute]'));
  }

  function show() {
    dock.hidden = card.hidden = false;
    mini.hidden = true;
    if (!current) input.focus();
  }
  function fold() {
    card.hidden = true;
    dock.hidden = mini.hidden = !current;
  }
  function stop() {
    player.replaceChildren();
    current = null;
    now.hidden = true;
    message.textContent = '';
    if (card.hidden) fold();
  }
  function drawList() {
    list.replaceChildren();
    find('details').hidden = !history.length;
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
  function load(resource, name) {
    const { link, label, src, height } = resource;
    if (current !== link) {
      const frame = document.createElement('iframe');
      frame.name = 'ling-music-player';
      frame.onload = syncVolume;
      frame.title = label + '播放器';
      frame.allow = 'autoplay; encrypted-media; fullscreen; picture-in-picture';
      frame.referrerPolicy = 'no-referrer';
      frame.height = height;
      frame.src = src;
      player.replaceChildren(frame);
      current = link;
    }
    name ||= history.find(item => item.link === link)?.name || `${label} · ${link.split(/[=/]/).pop().slice(-6)}`;
    find('[data-title]').textContent = name;
    find('[data-source]').textContent = label;
    find('a').href = link;
    now.hidden = false;
    find('details').open = false;
    message.textContent = '';
    history = [{ link, name }, ...history.filter(item => item.link !== link)].slice(0, 8);
    save();
    card.scrollTop = 0;
  }
  find('form').onsubmit = event => {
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
  find('[data-open]').onclick = show;
  dock.querySelectorAll('[data-stop]').forEach(button => { button.onclick = stop; });
  dock.onkeydown = event => {
    if (event.key === 'Escape' && !event.isComposing) { event.stopPropagation(); fold(); }
  };
  drawList();
  // 宿主按钮和顶栏事件委托可能分发同一次点击，不要把刚打开的浮窗再次收起。
  const handledClicks = new WeakSet();
  ctx.ui.addHeaderAction({ id: 'open', icon: '♫', label: '音乐', title: '随笺听 · 写作伴奏',
    onClick({ event } = {}) {
      if (event && handledClicks.has(event)) return;
      if (event) handledClicks.add(event);
      if (dock.hidden || card.hidden) show();
      else fold();
    } });
  ctx.ui.addCommand({ id: 'open', title: '打开随笺听 · 音乐', keywords: ['网易云', 'Spotify', '伴奏'], run: show });
  ctx.ui.addCommand({ id: 'stop', title: '停止随笺听音乐', run: stop });
  document.body.append(dock);
  return () => dock.remove();
}
