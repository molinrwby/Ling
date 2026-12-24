import { AUDIO_TYPES, MAX_AUDIO_BYTES, MAX_PLAYLIST_TRACKS } from './audio-formats.mjs';

function button(title, run, label) {
  const element = document.createElement('button');
  element.type = 'button';
  element.textContent = title;
  if (label) element.setAttribute('aria-label', label);
  element.onclick = run;
  return element;
}

async function uploadTrack(file, signal) {
  if (file.size > MAX_AUDIO_BYTES) throw new Error('每首音频最多 32 MiB。');
  const query = new URLSearchParams({ filename: file.name });
  const result = await fetch('/api/ext/music-companion/library/upload?' + query, {
    method: 'POST', headers: { 'Content-Type': 'application/octet-stream', Accept: 'application/json' }, body: file, signal
  });
  const data = await result.json().catch(() => null);
  if (!result.ok || !data?.track) throw new Error(data?.error?.message || `上传失败（HTTP ${result.status}）。`);
  return data;
}

const trackLabel = track => [track.title, track.artist].filter(Boolean).join(' · ');
const sizeLabel = bytes => `${(bytes / 1024 ** 2).toLocaleString('zh-CN', { maximumFractionDigits: 2 })} MiB`;

export function attachMusicLibrary(root, { api, play, reloadDaily }) {
  const find = selector => root.querySelector(selector);
  const area = find('[data-library-area]');
  const upload = find('[data-music-upload]');
  const files = find('[data-music-files]');
  const editor = find('[data-track-editor]');
  const search = find('[data-track-search]');
  const title = find('[data-playlist-title]');
  const report = find('[data-library-message]');
  const stop = new AbortController();
  let index = new Map();
  let daily;
  let draft = { date: '', expectedId: null, trackIds: [] };
  let dirty = false;
  let busy = false;
  let editing;
  let loading;

  files.accept = Object.keys(AUDIO_TYPES).join(',');
  const setReport = message => { if (!stop.signal.aborted) report.textContent = message; };

  function updateDaily(value, reset = false) {
    daily = value;
    if (!dirty || reset || draft.date !== value.date) {
      draft = { date: value.date, expectedId: value.playlist?.id ?? null, trackIds: [...(value.playlist?.trackIds || [])] };
      title.value = value.playlist?.title || '今日推荐';
      dirty = false;
    }
    render();
  }

  async function refresh() {
    if (loading) return loading;
    loading = (async () => {
      const { tracks } = await api.get('/library');
      if (stop.signal.aborted) return;
      index = new Map(tracks.map(track => [track.id, track]));
      render();
    })().finally(() => { loading = null; });
    return loading;
  }

  async function act(action) {
    if (busy) return;
    busy = true;
    area.disabled = true;
    setReport('正在处理…');
    try { await action(); }
    catch (error) { setReport(error.message || '操作失败，请重试。'); }
    finally { busy = false; area.disabled = false; }
  }

  function render() {
    if (stop.signal.aborted) return;
    const selected = find('[data-playlist-tracks]');
    selected.replaceChildren();
    draft.trackIds.forEach((id, position) => {
      const row = document.createElement('li');
      const name = document.createElement('span');
      name.textContent = index.has(id) ? trackLabel(index.get(id)) : '曲目 ' + (position + 1);
      const move = offset => {
        const next = position + offset;
        [draft.trackIds[position], draft.trackIds[next]] = [draft.trackIds[next], draft.trackIds[position]];
        dirty = true;
        render();
      };
      const up = button('上移', () => move(-1), `上移《${name.textContent}》`);
      const down = button('下移', () => move(1), `下移《${name.textContent}》`);
      up.disabled = position === 0;
      down.disabled = position === draft.trackIds.length - 1;
      row.append(name, up, down, button('移出', () => {
        draft.trackIds.splice(position, 1);
        dirty = true;
        render();
      }, `从歌单移出《${name.textContent}》`));
      selected.append(row);
    });
    find('[data-playlist-status]').textContent = daily
      ? `${daily.date} · ${daily.playlist ? '已发布' : '待发布'} · 已选 ${draft.trackIds.length} 首` : '';
    find('[data-publish-playlist]').disabled = !draft.trackIds.length;
    find('[data-withdraw-playlist]').hidden = !daily?.playlist;
    find('[data-reset-playlist]').hidden = !dirty;

    const list = find('[data-library-tracks]');
    const tracks = [...index.values()];
    const query = search.value.trim().toLocaleLowerCase();
    let shown = 0;
    list.replaceChildren();
    for (const track of tracks) {
      const label = trackLabel(track);
      if (query && !label.toLocaleLowerCase().includes(query)) continue;
      shown++;
      const row = document.createElement('li');
      const name = button(label, () => play(track), `试听《${label}》`);
      name.className = 'lm-track-name';
      name.title = label;
      const added = draft.trackIds.includes(track.id);
      const add = button(added ? '已选' : '加入', () => {
        if (draft.trackIds.length >= MAX_PLAYLIST_TRACKS) return;
        draft.trackIds.push(track.id);
        dirty = true;
        render();
      }, `加入《${label}》`);
      add.disabled = added || draft.trackIds.length >= MAX_PLAYLIST_TRACKS;
      row.append(name, add, button('编辑', () => {
        editing = track.id;
        find('[data-edit-title]').value = track.title;
        find('[data-edit-artist]').value = track.artist;
        editor.hidden = false;
        find('[data-edit-title]').focus();
      }, `编辑《${label}》`), button('删除', () => {
        if (daily?.playlist?.trackIds.includes(track.id)) {
          setReport('请先从今日歌单移除此曲并重新发布，或撤下今日歌单。');
          return;
        }
        if (!window.confirm(`永久删除《${label}》的服务器文件？`)) return;
        void act(async () => {
          await api.delete('/library/' + track.id);
          index.delete(track.id);
          draft.trackIds = draft.trackIds.filter(id => id !== track.id);
          if (editing === track.id) closeEditor();
          render();
          setReport('音频已删除。');
        });
      }, `删除《${label}》`));
      list.append(row);
    }
    find('[data-library-count]').textContent = `${tracks.length} 首 · ${sizeLabel(tracks.reduce((sum, track) => sum + track.bytes, 0))}`;
    find('[data-library-empty]').textContent = shown ? '' : query ? '没有匹配的曲目。' : '曲库还没有音频。';
  }

  function closeEditor() { editor.hidden = true; editing = null; }
  find('[data-edit-cancel]').onclick = closeEditor;
  title.oninput = () => { dirty = true; find('[data-reset-playlist]').hidden = false; };
  search.oninput = render;
  find('[data-reset-playlist]').onclick = () => { void act(async () => {
    const value = await reloadDaily();
    updateDaily(value, true);
    await refresh();
    setReport('已加载服务器上的今日歌单。');
  }); };
  upload.onsubmit = event => {
    event.preventDefault();
    const pending = [...files.files];
    if (!pending.length) return;
    void act(async () => {
      let created = 0, skipped = 0;
      const failures = [];
      for (const file of pending) {
        if (stop.signal.aborted) return;
        setReport(`正在上传 ${file.name}…`);
        try {
          const result = await uploadTrack(file, stop.signal);
          if (result.created) created++;
          else skipped++;
          index.set(result.track.id, result.track);
        } catch (error) { failures.push(`${file.name}（${error.message}）`); }
      }
      upload.reset();
      render();
      const failure = failures.length ? `，${failures.length} 首失败。${failures[0]}` : '。';
      setReport(`已上传 ${created} 首，跳过已有音频 ${skipped} 首${failure}`);
    });
  };
  editor.onsubmit = event => {
    event.preventDefault();
    if (!editing) return;
    void act(async () => {
      const { track } = await api.patch('/library/' + editing, {
        title: find('[data-edit-title]').value, artist: find('[data-edit-artist]').value
      });
      index.set(track.id, track);
      closeEditor();
      render();
      await reloadDaily();
      setReport('曲目信息已保存。');
    });
  };
  find('[data-playlist-form]').onsubmit = event => {
    event.preventDefault();
    void act(async () => {
      const value = await api.put('/daily-playlist', { ...draft, title: title.value });
      updateDaily(value, true);
      await reloadDaily();
      setReport('今日歌单已发布。');
    });
  };
  find('[data-withdraw-playlist]').onclick = () => {
    if (!daily?.playlist || !window.confirm('撤下今日歌单？已上传的音频会保留在曲库。')) return;
    void act(async () => {
      const value = await api.post('/daily-playlist/withdraw', { date: daily.date, expectedId: daily.playlist.id });
      updateDaily(value, true);
      await reloadDaily();
      setReport('今日歌单已撤下。');
    });
  };
  return { updateDaily, refresh, dispose() { stop.abort(); } };
}
