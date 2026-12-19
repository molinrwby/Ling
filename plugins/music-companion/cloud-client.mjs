import { MAX_FAVORITES, parsePlaylist } from './music-resources.mjs';

export const RECOMMENDATION_POLL_MS = 45_000;

export function attachCloudMusic({ api, dock, root, saveButton, load }) {
  root.hidden = false;
  root.innerHTML = `
    <section class="lm-section lm-recommendation" aria-label="书房推荐">
      <div class="lm-row"><h3>书房推荐 <span data-new hidden>· 新</span></h3><button type="button" data-refresh aria-label="刷新书房推荐和我的歌单">刷新</button></div>
      <div data-recommendation>打开音乐时加载。</div>
    </section>
    <section class="lm-section" aria-label="我的歌单">
      <h3>我的歌单 <span data-count></span></h3>
      <div data-favorites></div>
      <small>仅自己可见，同一书房账号跨设备同步。</small>
    </section>
    <details class="lm-section" data-manage hidden>
      <summary>管理书房推荐</summary>
      <p>发布给全体成员，不弹窗、不打断播放。</p>
      <form data-draft>
        <label>歌单链接<input name="link" maxlength="2048" placeholder="网易云音乐或 Spotify 歌单链接" autocomplete="off"></label>
        <label>推荐标题<input name="title" maxlength="60"></label>
        <label>推荐语（可选）<textarea rows="2" name="note" maxlength="150"></textarea></label>
        <div class="lm-controls"><button type="button" data-save-draft>保存草稿</button><button class="lm-primary" type="submit">发布并推送</button><button type="button" data-withdraw>撤下当前推荐</button></div>
      </form>
    </details>
    <p data-cloud-message role="status"></p>
    <dialog data-replace aria-label="选择要替换的歌单">
      <form data-replace-form>
        <h3>已收藏 5 个歌单</h3>
        <p data-replace-text></p>
        <label>选择要替换的歌单<select required data-replace-list></select></label>
        <div class="lm-controls"><button type="button" data-cancel-replace>取消</button><button class="lm-primary" type="submit">确认替换</button></div>
      </form>
    </dialog>`;
  const find = selector => root.querySelector(selector);
  const draftForm = find('[data-draft]'), manage = find('[data-manage]');
  const dialog = find('[data-replace]'), replaceList = find('[data-replace-list]');
  const feedback = find('[data-cloud-message]');
  const request = new AbortController();
  const options = { signal: request.signal };
  let data = null, playing = null, pending = null, busy = false, loading = false, opened = false;
  let draftDirty = false, pollTicket = 0, polling = false;

  const say = (value, error = false) => {
    feedback.textContent = value;
    feedback.classList.toggle('is-error', error);
  };
  function make(tag, value) {
    const node = document.createElement(tag);
    if (value !== undefined) node.textContent = value;
    return node;
  }
  function action(label, run) {
    const node = make('button', label);
    node.type = 'button';
    node.onclick = run;
    return node;
  }
  function badge(unread) {
    dock.toggleAttribute('data-new-recommendation', !!unread);
  }
  function restoreDraft(draft) {
    for (const field of ['link', 'title', 'note']) draftForm.elements.namedItem(field).value = draft?.[field] || '';
    draftDirty = false;
  }
  function drawSave() {
    saveButton.hidden = !playing;
    const duplicate = !!data?.favorites.some(item => item.link === playing?.link);
    saveButton.textContent = duplicate ? '已在我的歌单' : '保存到我的歌单';
    saveButton.disabled = busy || loading || !data || duplicate;
  }
  function play(item) {
    const resource = parsePlaylist(item.link);
    if (resource) load(resource, item.title);
  }
  function draw() {
    const rec = data?.recommendation, favorites = data?.favorites ?? [];
    const recRoot = find('[data-recommendation]'), favoritesRoot = find('[data-favorites]');
    recRoot.replaceChildren();
    find('[data-new]').hidden = !data?.unread;
    if (rec) {
      const controls = make('div');
      controls.className = 'lm-controls';
      controls.append(action('打开播放器', () => {
        play(rec);
        if (data?.recommendation?.id === rec.id && data.unread) markSeen(rec);
      }));
      if (data.unread) controls.append(action('标为已读', () => markSeen(rec)));
      recRoot.append(make('b', rec.title));
      if (rec.note) recRoot.append(make('p', rec.note));
      recRoot.append(controls);
    } else recRoot.textContent = data ? '目前没有书房推荐。' : '暂未读取书房推荐。';
    find('[data-count]').textContent = data ? `${favorites.length} / ${MAX_FAVORITES}` : '';
    favoritesRoot.replaceChildren();
    if (!favorites.length) favoritesRoot.textContent = data ? '还没有收藏的歌单。' : '暂未读取你的收藏。';
    for (const item of favorites) {
      const row = make('div');
      row.className = 'lm-row lm-favorite';
      const remove = action('移除', () => mutate(async () => {
        data.favorites = (await api.delete(`/favorites/${encodeURIComponent(item.id)}`, options)).favorites;
        draw();
        say(`已移除「${item.title}」。`);
      }));
      remove.setAttribute('aria-label', `移除歌单：${item.title}`);
      row.append(make('b', item.title), action('打开播放器', () => play(item)), remove);
      favoritesRoot.append(row);
    }
    manage.hidden = !data?.management;
    find('[data-withdraw]').disabled = !rec;
    drawSave();
  }

  async function refresh({ keepFeedback = false } = {}) {
    if (busy || loading || request.signal.aborted) return;
    loading = true;
    pollTicket++;
    drawSave();
    try {
      const next = await api.get('/state', options);
      if (request.signal.aborted) return;
      data = next;
      if (!draftDirty && data.management) restoreDraft(data.management.draft);
      badge(data.unread);
      draw();
      if (!keepFeedback && feedback.classList.contains('is-error')) say('');
    } catch (error) {
      if (!request.signal.aborted) say(error.message || '无法加载云端歌单，请重新打开音乐重试。', true);
    } finally {
      loading = false;
      if (!request.signal.aborted) drawSave();
    }
  }
  async function checkBadge() {
    if (document.hidden || busy || loading || polling || request.signal.aborted) return;
    const ticket = ++pollTicket;
    polling = true;
    try {
      const status = await api.get('/recommendation-status', options);
      if (ticket === pollTicket && !request.signal.aborted) badge(status.unread);
    } catch { /* Passive checks never show errors or touch the open music panel. */ }
    finally { polling = false; }
  }
  async function mutate(action) {
    if (busy || loading || request.signal.aborted) return;
    busy = true;
    pollTicket++;
    let refreshAfter = false, checkBadgeSoon = false;
    drawSave();
    try { await action(); }
    catch (error) {
      if (!request.signal.aborted) {
        say(error.message || '云端操作失败。', true);
        if (error.code === 'RECOMMENDATION_CHANGED') checkBadgeSoon = true;
        if (error.code === 'FAVORITES_CHANGED' || error.status === 404) {
          cancelReplacement();
          refreshAfter = true;
        }
      }
    } finally {
      busy = false;
      if (!request.signal.aborted) drawSave();
    }
    if (refreshAfter && opened) await refresh({ keepFeedback: true });
    if (checkBadgeSoon) checkBadge();
  }
  function markSeen(rec) {
    return mutate(async () => {
      const result = await api.post('/recommendation/seen', { id: rec.id }, options);
      data.unread = result.unread;
      badge(data.unread);
      draw();
      say('已读；不会自动播放或收藏。');
    });
  }
  function askReplacement(item) {
    pending = { ...item };
    find('[data-replace-text]').textContent = `要保存「${item.title}」，请手动选择要替换的旧歌单。`;
    const blank = make('option', '请选择');
    blank.value = '';
    replaceList.replaceChildren(blank);
    for (const old of data.favorites) {
      const option = make('option', old.title);
      option.value = old.id;
      replaceList.append(option);
    }
    replaceList.value = '';
    if (!dialog.open) dialog.showModal();
  }
  function cancelReplacement() {
    if (!dialog.open) return false;
    dialog.close();
    pending = null;
    return true;
  }
  async function saveFavorite(item, replaceId) {
    try {
      const result = await api.post('/favorites', { ...item, replaceId }, options);
      data.favorites = result.favorites;
      cancelReplacement();
      draw();
      say(result.saved ? (replaceId ? `已替换为「${item.title}」。` : `已保存「${item.title}」。`) : '这张歌单已经收藏。');
    } catch (error) {
      if (error.code !== 'FAVORITES_FULL') throw error;
      // Another device may have filled the final slot; always offer its latest list.
      data.favorites = (await api.get('/favorites', options)).favorites;
      draw();
      if (opened && data.favorites.length >= MAX_FAVORITES) askReplacement(item);
      else say('收藏列表已更新，请再次选择保存。');
    }
  }
  saveButton.onclick = () => {
    if (!playing || !data || busy || loading) return;
    const item = playing;
    return mutate(() => saveFavorite(item));
  };
  find('[data-cancel-replace]').onclick = cancelReplacement;
  dialog.oncancel = event => { event.preventDefault(); cancelReplacement(); };
  find('[data-replace-form]').onsubmit = event => {
    event.preventDefault();
    if (pending && replaceList.value && data.favorites.some(item => item.id === replaceList.value)) {
      return mutate(() => saveFavorite(pending, replaceList.value));
    }
  };

  function draftInputs() {
    return Object.fromEntries(['link', 'title', 'note'].map(field => [field, draftForm.elements.namedItem(field).value]));
  }
  draftForm.oninput = () => { draftDirty = true; };
  find('[data-refresh]').onclick = () => refresh();
  find('[data-save-draft]').onclick = () => mutate(async () => {
    const submitted = draftInputs();
    const { draft } = await api.put('/draft', submitted, options);
    if (JSON.stringify(draftInputs()) === JSON.stringify(submitted)) restoreDraft(draft);
    say('草稿已保存，不会发给成员。');
  });
  draftForm.onsubmit = event => {
    event.preventDefault();
    return mutate(async () => {
      const submitted = draftInputs();
      const { draft, recommendation, unread } = await api.post('/recommendation', submitted, options);
      if (JSON.stringify(draftInputs()) === JSON.stringify(submitted)) restoreDraft(draft);
      Object.assign(data, { recommendation, unread });
      badge(unread);
      draw();
      say('已发布；成员通过音乐入口看到新推荐，不会打断播放。');
    });
  };
  find('[data-withdraw]').onclick = () => mutate(async () => {
    const id = data.recommendation?.id;
    if (!id) return;
    Object.assign(data, await api.delete(`/recommendation/${encodeURIComponent(id)}`, options));
    badge(data.unread);
    draw();
    say('已撤下推荐；成员的收藏和播放器不受影响。');
  });

  const timer = setInterval(checkBadge, RECOMMENDATION_POLL_MS);
  document.addEventListener('visibilitychange', checkBadge);
  window.addEventListener('focus', checkBadge);
  checkBadge();
  return {
    open() { opened = true; return refresh(); },
    fold() { opened = false; cancelReplacement(); },
    current(item) { playing = parsePlaylist(item?.link) ? item : null; drawSave(); },
    cancelReplacement,
    dispose() {
      request.abort();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', checkBadge);
      window.removeEventListener('focus', checkBadge);
      cancelReplacement();
      badge(false);
    }
  };
}
