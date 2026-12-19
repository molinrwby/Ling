const PHASES = ['focus', 'short', 'long'];
const PHASE_LABEL = { focus: '专注', short: '短休息', long: '长休息' };
const PHASE_KICKER = { focus: '专注时间', short: '短休息', long: '长休息' };
const SETTING_KEYS = ['focusMinutes', 'shortBreakMinutes', 'longBreakMinutes', 'longBreakEvery'];
const LIMITS = {
  focusMinutes: { min: 1, max: 180, label: '专注时长' },
  shortBreakMinutes: { min: 1, max: 60, label: '短休息时长' },
  longBreakMinutes: { min: 1, max: 120, label: '长休息时长' },
  longBreakEvery: { min: 2, max: 10, label: '长休息间隔' }
};
const QUOTES = {
  focus: [
    '先把这一页写下来，别急着写得好。',
    '一次只做一件事，让文字慢慢长出来。',
    '把心里的嘈杂留在钟声之外。',
    '不需要灵感降临，只需要现在坐下。'
  ],
  short: [
    '站起来走走，看看窗外最远的那棵树。',
    '喝一口水，让眼睛也歇一会儿。',
    '别急着回来，这几分钟属于你。'
  ],
  long: [
    '走远一点吧，灵感也需要透透气。',
    '让手和眼睛都放松一会儿，故事会等你。',
    '离开屏幕，去做一件和文字无关的小事。'
  ]
};
const PREF_SOUND = 'ling.pomodoro.sound';
const PREF_NOTIFY = 'ling.pomodoro.notify';
const RING_RADIUS = 88;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

function readPrefs() {
  let sound = true;
  let notify = false;
  try {
    const savedSound = localStorage.getItem(PREF_SOUND);
    const savedNotify = localStorage.getItem(PREF_NOTIFY);
    if (savedSound === '0' || savedSound === '1') sound = savedSound === '1';
    if (savedNotify === '0' || savedNotify === '1') notify = savedNotify === '1';
  } catch {
    // 隐私模式禁用了 localStorage 时使用默认偏好。
  }
  return { sound, notify };
}

function writePref(key, value) {
  try {
    localStorage.setItem(key, value ? '1' : '0');
  } catch {
    // 偏好写入失败不影响计时功能。
  }
}

function formatTime(ms) {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function parseDateKey(key) {
  const [year, month, day] = String(key).split('-').map(Number);
  return new Date(year, month - 1, day, 12, 0, 0);
}

function template() {
  const c = RING_CIRCUMFERENCE.toFixed(2);
  return `
    <div class="pomo-alert" data-pomo-alert hidden>
      <span data-pomo-alert-text></span>
      <button type="button" class="pomo-alert-retry" data-pomo-retry>重试</button>
    </div>
    <div class="pomo-tabs" role="tablist" aria-label="计时阶段">
      ${PHASES.map((phase) => `<button type="button" class="pomo-tab" role="tab" data-pomo-phase="${phase}">${PHASE_LABEL[phase]}</button>`).join('')}
    </div>
    <div class="pomo-main">
      <div class="pomo-ring-wrap">
        <svg class="pomo-ring" viewBox="0 0 200 200" aria-hidden="true">
          <circle class="pomo-ring-track" cx="100" cy="100" r="${RING_RADIUS}" stroke-dasharray="${c}"></circle>
          <circle class="pomo-ring-progress" data-pomo-ring cx="100" cy="100" r="${RING_RADIUS}" stroke-dasharray="${c}" stroke-dashoffset="0"></circle>
        </svg>
        <div class="pomo-center">
          <span class="pomo-kicker" data-pomo-kicker>专注时间</span>
          <span class="pomo-time" data-pomo-time role="timer">25:00</span>
          <span class="pomo-state" data-pomo-state>准备好，就开始吧</span>
        </div>
      </div>
      <div class="pomo-side">
        <div class="pomo-cycle">
          <span class="pomo-cycle-label">这一轮</span>
          <span class="pomo-cycle-dots" data-pomo-cycle-dots aria-hidden="true"></span>
          <span class="pomo-cycle-text" data-pomo-cycle-text></span>
        </div>
        <p class="pomo-quote" data-pomo-quote></p>
        <div class="pomo-controls">
          <button type="button" class="pomo-btn pomo-btn-ghost pomo-btn-small" data-pomo-action="reset">重置</button>
          <button type="button" class="pomo-btn pomo-btn-primary" data-pomo-action="toggle">开始专注</button>
          <button type="button" class="pomo-btn pomo-btn-ghost pomo-btn-small" data-pomo-action="skip">跳过</button>
        </div>
      </div>
    </div>
    <div class="pomo-stats" data-pomo-stats></div>
    <details class="pomo-settings" data-pomo-settings>
      <summary>
        <span class="pomo-settings-title">计时设置</span>
        <span class="pomo-settings-summary" data-pomo-settings-summary></span>
      </summary>
      <div class="pomo-settings-body">
        <form class="pomo-form" data-pomo-form novalidate>
          <label class="pomo-field">
            <span class="pomo-field-label">专注</span>
            <span class="pomo-input-wrap"><input type="number" name="focusMinutes" min="${LIMITS.focusMinutes.min}" max="${LIMITS.focusMinutes.max}" step="1" inputmode="numeric" autocomplete="off" required><em>分钟</em></span>
          </label>
          <label class="pomo-field">
            <span class="pomo-field-label">短休息</span>
            <span class="pomo-input-wrap"><input type="number" name="shortBreakMinutes" min="${LIMITS.shortBreakMinutes.min}" max="${LIMITS.shortBreakMinutes.max}" step="1" inputmode="numeric" autocomplete="off" required><em>分钟</em></span>
          </label>
          <label class="pomo-field">
            <span class="pomo-field-label">长休息</span>
            <span class="pomo-input-wrap"><input type="number" name="longBreakMinutes" min="${LIMITS.longBreakMinutes.min}" max="${LIMITS.longBreakMinutes.max}" step="1" inputmode="numeric" autocomplete="off" required><em>分钟</em></span>
          </label>
          <label class="pomo-field">
            <span class="pomo-field-label">长休息间隔</span>
            <span class="pomo-input-wrap"><input type="number" name="longBreakEvery" min="${LIMITS.longBreakEvery.min}" max="${LIMITS.longBreakEvery.max}" step="1" inputmode="numeric" autocomplete="off" required><em>个番茄</em></span>
          </label>
          <button type="submit" class="pomo-btn pomo-btn-save">保存设置</button>
        </form>
        <p class="pomo-form-error" data-pomo-form-error role="alert" hidden></p>
        <div class="pomo-toggles">
          <label class="pomo-toggle"><input type="checkbox" data-pomo-pref="sound"><span>结束提示音</span></label>
          <label class="pomo-toggle"><input type="checkbox" data-pomo-pref="notify"><span>桌面通知</span></label>
          <span class="pomo-toggle-note">仅在页面处于后台时弹出桌面通知</span>
        </div>
        <p class="pomo-settings-note">当前这一段计时不会因修改设置而被打断；新时长从下一段开始生效。</p>
      </div>
    </details>
    <p class="pomo-hint">计时由服务端按结束时刻校准，刷新页面或切到别的书，番茄仍在走。</p>
    <span class="pomo-sr-only" data-pomo-announcer aria-live="polite"></span>
  `;
}

export function activate(ctx) {
  const pluginId = ctx.plugin.id;
  const tabId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const prefs = readPrefs();
  const supportsNotify = typeof window !== 'undefined' && 'Notification' in window;
  let soundEnabled = prefs.sound;
  let notifyEnabled = Boolean(
    prefs.notify
    && supportsNotify
    && window.Notification.permission === 'granted'
  );

  let state = null;
  let serverOffset = 0;
  let busy = false;
  let disposed = false;
  let mutationVersion = 0;
  let refreshPromise = null;
  let loadError = '';
  let finishRetryAt = 0;
  let errorShownForRun = '';
  let ticker = null;
  let audioContext = null;

  let statusRoot = null;
  let statusTextEl = null;
  let statusHidden = true;
  let lastStatusText = '';
  let headerButton = null;

  let panelRoot = null;
  let els = null;
  let detailsOpen = false;
  let settingsDirty = false;
  let lastFilledRevision = null;
  let lastCycleKey = '';
  let lastStatsKey = '';
  let lastQuoteKey = '';
  let lastSettingsKey = '';

  let channel = null;
  const cleanups = [];

  function notify(message, options) {
    try {
      ctx.app.notify(message, options);
    } catch (error) {
      ctx.log('通知失败', error);
    }
  }

  function logError(context, error) {
    try {
      ctx.log(context, error);
    } catch {
      // 忽略日志失败，避免打断计时。
    }
  }

  // ---- 音频提示 ----------------------------------------------------------

  function ensureAudio() {
    if (!soundEnabled) return null;
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return null;
    try {
      if (!audioContext) audioContext = new Ctor();
      if (audioContext.state === 'suspended') audioContext.resume().catch(() => {});
      return audioContext;
    } catch {
      return null;
    }
  }

  function closeAudio() {
    if (audioContext && typeof audioContext.close === 'function') {
      try {
        audioContext.close().catch(() => {});
      } catch {
        // ignore
      }
    }
    audioContext = null;
  }

  function playChime(phase) {
    if (!soundEnabled) return;
    const audio = ensureAudio();
    if (!audio) return;
    try {
      const notes = phase === 'focus' ? [659.25, 783.99, 987.77] : [783.99, 659.25];
      const start = audio.currentTime + 0.04;
      notes.forEach((frequency, index) => {
        const oscillator = audio.createOscillator();
        const gain = audio.createGain();
        oscillator.type = 'sine';
        oscillator.frequency.value = frequency;
        const at = start + index * 0.17;
        gain.gain.setValueAtTime(0.0001, at);
        gain.gain.exponentialRampToValueAtTime(0.14, at + 0.035);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.55);
        oscillator.connect(gain);
        gain.connect(audio.destination);
        oscillator.start(at);
        oscillator.stop(at + 0.6);
      });
    } catch (error) {
      logError('提示音播放失败', error);
    }
  }

  function announce(text) {
    if (panelRoot && els && els.announcer) els.announcer.textContent = text;
  }

  function showDesktopNotification(completed) {
    if (
      !notifyEnabled
      || !supportsNotify
      || window.Notification.permission !== 'granted'
      || (!document.hidden && document.hasFocus())
    ) {
      return;
    }
    let title;
    let body;
    if (completed.phase === 'focus') {
      title = '专注完成，休息一下吧';
      body = completed.nextPhase === 'long'
        ? '这一轮做得很完整。接下来是长休息，起身走一走。'
        : '这一颗番茄已经收下。接下来是短休息，放松一下眼睛。';
    } else if (completed.phase === 'short') {
      title = '短休息结束，回来写字吧';
      body = `新的专注时间已经准备好，这次是 ${state.settings.focusMinutes} 分钟。`;
    } else {
      title = '长休息结束，回来写字吧';
      body = '新的一轮已经准备好，去写下接下来的一段吧。';
    }
    try {
      const notification = new window.Notification(title, {
        body,
        tag: `ling-pomodoro-${completed.phase}`,
        silent: true
      });
      notification.onclick = () => {
        window.focus();
        notification.close();
      };
    } catch (error) {
      logError('桌面通知失败', error);
    }
  }

  function handleCompleted(completed) {
    const nextLabel = PHASE_LABEL[completed.nextPhase] || '下一段';
    let message;
    if (completed.phase === 'focus') {
      message = `专注完成，今日第 ${state.today.focusSessions} 个番茄已收下。接下来是${nextLabel}。`;
    } else if (completed.phase === 'short') {
      message = `短休息结束，接下来是${nextLabel}，这次 ${state.settings.focusMinutes} 分钟。`;
    } else {
      message = `长休息结束，接下来是${nextLabel}，新的一轮开始了。`;
    }
    notify(message);
    announce(message);
    playChime(completed.phase);
    showDesktopNotification(completed);
  }

  // ---- 状态同步 ----------------------------------------------------------

  function broadcast() {
    if (!channel) return;
    try {
      channel.postMessage({ type: 'state-changed', source: tabId });
    } catch {
      // BroadcastChannel 在页面关闭的瞬间可能抛错，不影响本地计时。
    }
  }

  function applyPayload(payload, announceCompletion) {
    if (!payload || !payload.state || !payload.state.timer || !payload.state.settings) {
      throw new Error('计时数据格式不完整');
    }
    state = payload.state;
    serverOffset = Number.isFinite(state.now) ? state.now - Date.now() : 0;
    loadError = '';
    finishRetryAt = 0;
    errorShownForRun = '';
    syncState();
    if (payload.completed && announceCompletion) handleCompleted(payload.completed);
  }

  async function refresh() {
    if (disposed) return;
    if (refreshPromise) return refreshPromise;
    const versionAtStart = mutationVersion;
    refreshPromise = (async () => {
      try {
        const payload = await ctx.api.get('/state');
        if (disposed || versionAtStart !== mutationVersion) return;
        applyPayload(payload, true);
      } catch (error) {
        if (disposed || versionAtStart !== mutationVersion) return;
        loadError = (error && error.message) || '读取番茄钟状态失败';
        syncPanel();
      } finally {
        refreshPromise = null;
      }
    })();
    return refreshPromise;
  }

  async function performAction(action, extra) {
    if (busy || disposed) return;
    busy = true;
    mutationVersion += 1;
    syncPanel();
    try {
      const payload = await ctx.api.post('/timer/action', { action, ...(extra || {}) });
      if (disposed) return;
      applyPayload(payload, true);
      broadcast();
    } catch (error) {
      if (disposed) return;
      if (error && ['TIMER_NOT_RUNNING', 'TIMER_NOT_FINISHED', 'TIMER_RUNNING'].includes(error.code)) {
        await refresh();
      } else {
        const message = (error && error.message) || '操作没有成功，请再试一次。';
        if (error && error.status === 0) loadError = message;
        notify(message, { type: 'error' });
      }
    } finally {
      if (!disposed) {
        busy = false;
        mutationVersion += 1;
        syncPanel();
      }
    }
  }

  async function finishTimer(runId) {
    if (busy || disposed) return;
    busy = true;
    mutationVersion += 1;
    syncPanel();
    try {
      const payload = await ctx.api.post('/timer/action', { action: 'finish', runId });
      if (disposed) return;
      applyPayload(payload, true);
      broadcast();
    } catch (error) {
      if (disposed) return;
      if (error && ['TIMER_NOT_RUNNING', 'TIMER_NOT_FINISHED', 'TIMER_RUNNING'].includes(error.code)) {
        await refresh();
      } else {
        loadError = (error && error.message) || '无法连接到番茄钟服务';
        finishRetryAt = Date.now() + 3000;
        if (errorShownForRun !== runId) {
          errorShownForRun = runId;
          notify('番茄钟到点了，但暂时没能连上服务，稍后会自动重试。', { type: 'error' });
        }
      }
    } finally {
      if (!disposed) {
        busy = false;
        mutationVersion += 1;
        syncPanel();
        if (state && state.timer.status === 'running' && state.timer.endsAt - (Date.now() + serverOffset) <= 0 && finishRetryAt <= Date.now()) {
          finishRetryAt = Date.now() + 3000;
        }
      }
    }
  }

  function tick() {
    if (disposed || !state) return;
    syncClock();
    const remaining = state.timer.endsAt - (Date.now() + serverOffset);
    if (
      state.timer.status === 'running'
      && remaining <= 0
      && !busy
      && Date.now() >= finishRetryAt
    ) {
      finishTimer(state.timer.runId);
    }
  }

  async function toggleTimer() {
    if (!state) {
      await refresh();
      if (!state) return;
    }
    if (!busy) {
      ensureAudio();
      const status = state.timer.status;
      await performAction(status === 'running' ? 'pause' : status === 'paused' ? 'resume' : 'start');
    }
  }

  async function selectPhase(phase) {
    if (!state || busy) return;
    if (state.timer.status !== 'idle') {
      if (state.timer.phase !== phase) {
        notify('计时进行中，先重置或等这一段结束，再切换计时阶段。', { type: 'error' });
      }
      return;
    }
    if (state.timer.phase !== phase) await performAction('select-phase', { phase });
  }

  // ---- 主界面渲染 --------------------------------------------------------

  function cachePanel(root) {
    const pick = (selector) => root.querySelector(selector);
    return {
      time: pick('[data-pomo-time]'),
      kicker: pick('[data-pomo-kicker]'),
      stateText: pick('[data-pomo-state]'),
      ring: pick('[data-pomo-ring]'),
      tabs: Array.from(root.querySelectorAll('[data-pomo-phase]')),
      primary: pick('[data-pomo-action="toggle"]'),
      reset: pick('[data-pomo-action="reset"]'),
      skip: pick('[data-pomo-action="skip"]'),
      cycleDots: pick('[data-pomo-cycle-dots]'),
      cycleText: pick('[data-pomo-cycle-text]'),
      quote: pick('[data-pomo-quote]'),
      stats: pick('[data-pomo-stats]'),
      settings: pick('[data-pomo-settings]'),
      settingsSummary: pick('[data-pomo-settings-summary]'),
      form: pick('[data-pomo-form]'),
      formError: pick('[data-pomo-form-error]'),
      alert: pick('[data-pomo-alert]'),
      alertText: pick('[data-pomo-alert-text]'),
      soundToggle: pick('[data-pomo-pref="sound"]'),
      notifyToggle: pick('[data-pomo-pref="notify"]'),
      announcer: pick('[data-pomo-announcer]')
    };
  }

  function clockValues() {
    const timer = state.timer;
    const remaining = timer.status === 'running'
      ? Math.max(0, timer.endsAt - (Date.now() + serverOffset))
      : timer.remainingMs;
    return { remaining, timeText: formatTime(remaining) };
  }

  function stateTextFor(timer) {
    if (timer.status === 'running') return timer.phase === 'focus' ? '正在专注，先把这一页写下来' : '正在休息，离开屏幕一会儿';
    if (timer.status === 'paused') return '已暂停，随时可以回来';
    return timer.phase === 'focus' ? '准备好，就开始吧' : '该休息一下了';
  }

  function syncClock() {
    if (!state) {
      if (panelRoot && els) {
        els.time.textContent = '--:--';
        els.kicker.textContent = '番茄钟';
        els.stateText.textContent = loadError ? '暂时读不到计时' : '正在读取计时…';
        els.ring.style.strokeDashoffset = '0';
      }
      syncStatus();
      return;
    }
    const timer = state.timer;
    const { remaining, timeText } = clockValues();
    if (panelRoot && els) {
      panelRoot.dataset.phase = timer.phase;
      panelRoot.dataset.status = timer.status;
      if (els.time.textContent !== timeText) els.time.textContent = timeText;
      els.time.setAttribute('aria-label', `剩余 ${timeText}`);
      const kicker = PHASE_KICKER[timer.phase] || PHASE_KICKER.focus;
      if (els.kicker.textContent !== kicker) els.kicker.textContent = kicker;
      const stateText = stateTextFor(timer);
      if (els.stateText.textContent !== stateText) els.stateText.textContent = stateText;
      const ratio = timer.durationMs > 0 ? Math.min(1, Math.max(0, remaining / timer.durationMs)) : 0;
      els.ring.style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - ratio));
    }
    syncStatus();
  }

  function statusText() {
    if (!state || state.timer.status === 'idle') return '';
    const { timeText } = clockValues();
    const label = PHASE_LABEL[state.timer.phase] || '专注';
    return state.timer.status === 'paused'
      ? `${label}已暂停 · ${timeText}`
      : `${label} ${timeText}`;
  }

  function syncStatus() {
    if (!statusRoot) return;
    const show = Boolean(state && state.timer.status !== 'idle');
    if (statusRoot.hidden === show) statusRoot.hidden = !show;
    if (!show) {
      if (lastStatusText !== '') {
        lastStatusText = '';
        if (statusTextEl) statusTextEl.textContent = '';
      }
      return;
    }
    const text = statusText();
    if (lastStatusText !== text) {
      lastStatusText = text;
      statusTextEl.textContent = text;
    }
    statusRoot.dataset.phase = state.timer.phase;
    statusRoot.dataset.status = state.timer.status;
    statusRoot.title = state.timer.status === 'paused'
      ? '番茄钟已暂停，打开「扩展」继续'
      : '番茄钟正在计时，打开「扩展」查看';
  }

  function syncHeader() {
    if (!headerButton) {
      headerButton = document.querySelector(`[data-plugin-action="${pluginId}:toggle"]`);
    }
    if (!headerButton || !state) return;
    const timer = state.timer;
    const label = PHASE_LABEL[timer.phase] || '专注';
    let title = '番茄钟：开始或暂停计时';
    if (timer.status === 'running') title = `番茄钟：${label}中，点击暂停`;
    else if (timer.status === 'paused') title = `番茄钟：${label}已暂停，点击继续`;
    else title = `番茄钟：开始${label}`;
    headerButton.title = title;
    headerButton.setAttribute('aria-label', title);
    headerButton.dataset.pomodoroPhase = timer.phase;
    headerButton.dataset.pomodoroStatus = timer.status;
  }

  function statsHtml(today, days) {
    const maxMs = Math.max(1, ...days.map((day) => day.focusMs || 0));
    const weekdayNames = '日一二三四五六';
    const bars = days.map((day) => {
      const date = parseDateKey(day.date);
      const label = day.date === today.date ? '今天' : `周${weekdayNames[date.getDay()]}`;
      const minutes = Math.round((day.focusMs || 0) / 60000);
      const height = day.focusMs > 0 ? Math.max(6, Math.round((day.focusMs / maxMs) * 100)) : 0;
      const title = `${date.getMonth() + 1}月${date.getDate()}日 · ${day.focusSessions || 0} 个番茄 · ${minutes} 分钟`;
      return `
        <div class="pomo-day${day.date === today.date ? ' is-today' : ''}" title="${title}" aria-label="${title}">
          <span class="pomo-day-value">${day.focusSessions > 0 ? `${day.focusSessions} 个` : ''}</span>
          <span class="pomo-day-track"><span class="pomo-day-bar" style="height:${height}%"></span></span>
          <span class="pomo-day-label">${label}</span>
        </div>`;
    }).join('');
    const totalMinutes = Math.round((today.focusMs || 0) / 60000);
    return `
      <div class="pomo-today">
        <div class="pomo-today-main">
          <span class="pomo-today-label">今日已专注</span>
          <span class="pomo-today-count"><strong data-pomo-today-sessions>${today.focusSessions || 0}</strong> 个番茄</span>
          <span class="pomo-today-minutes">共 <strong data-pomo-today-minutes>${totalMinutes}</strong> 分钟</span>
        </div>
        <div class="pomo-week" role="img" aria-label="最近七天完成番茄数">${bars}</div>
      </div>`;
  }

  function fillSettingsInputs() {
    if (!els || !state) return;
    const form = els.form;
    for (const key of SETTING_KEYS) {
      const input = form.elements[key];
      if (input) input.value = String(state.settings[key]);
    }
    lastFilledRevision = state.revision;
  }

  function showFormError(message) {
    if (!els) return;
    els.formError.textContent = message || '';
    els.formError.hidden = !message;
  }

  function syncPanel() {
    if (!panelRoot || !els) return;
    const timer = state ? state.timer : null;
    const status = timer ? timer.status : 'idle';
    const phase = timer ? timer.phase : 'focus';

    const alertVisible = Boolean(loadError);
    if (els.alert.hidden === alertVisible) els.alert.hidden = !alertVisible;
    if (alertVisible && els.alertText.textContent !== `番茄钟暂时失联：${loadError}`) {
      els.alertText.textContent = `番茄钟暂时失联：${loadError}`;
    }

    for (const tab of els.tabs) {
      const tabPhase = tab.dataset.pomoPhase;
      const active = tabPhase === phase;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-selected', String(active));
      const locked = Boolean(state) && status !== 'idle' && !active;
      tab.classList.toggle('is-locked', locked);
      tab.setAttribute('aria-disabled', String(locked));
    }

    if (!state) {
      els.primary.textContent = '开始专注';
      els.primary.disabled = true;
      els.reset.disabled = true;
      els.skip.disabled = true;
    } else {
      els.primary.textContent = status === 'running'
        ? '暂停'
        : status === 'paused'
          ? '继续'
          : phase === 'focus' ? '开始专注' : '开始休息';
      els.primary.disabled = busy;
      els.reset.disabled = busy || status === 'idle';
      els.skip.disabled = busy;
    }
    panelRoot.dataset.busy = busy ? 'true' : 'false';

    if (els.notifyToggle) {
      els.notifyToggle.disabled = !supportsNotify;
      els.notifyToggle.checked = notifyEnabled;
    }
    if (els.soundToggle) els.soundToggle.checked = soundEnabled;

    if (state) {
      const every = state.settings.longBreakEvery;
      const cycleCount = state.cycleCount;
      const cycleKey = `${every}:${cycleCount}:${phase}`;
      if (cycleKey !== lastCycleKey) {
        lastCycleKey = cycleKey;
        els.cycleDots.innerHTML = Array.from({ length: every }, (_, index) => (
          `<span class="pomo-dot${index < cycleCount ? ' is-done' : ''}"></span>`
        )).join('');
      }
      const cycleText = phase === 'long'
        ? '长休息时间'
        : cycleCount >= every
          ? '这一轮已经完成'
          : `第 ${Math.min(cycleCount + 1, every)} / ${every} 个番茄`;
      if (els.cycleText.textContent !== cycleText) els.cycleText.textContent = cycleText;

      const quoteKey = `${phase}:${cycleCount}`;
      if (quoteKey !== lastQuoteKey) {
        lastQuoteKey = quoteKey;
        const list = QUOTES[phase] || QUOTES.focus;
        els.quote.textContent = list[cycleCount % list.length];
      }

      const settingsKey = `${state.settings.focusMinutes}/${state.settings.shortBreakMinutes}/${state.settings.longBreakMinutes}:${state.settings.longBreakEvery}`;
      if (settingsKey !== lastSettingsKey) {
        lastSettingsKey = settingsKey;
        els.settingsSummary.textContent = `${state.settings.focusMinutes} / ${state.settings.shortBreakMinutes} / ${state.settings.longBreakMinutes} 分钟 · 每 ${state.settings.longBreakEvery} 个番茄长休息`;
      }

      if (state.revision !== lastFilledRevision && !settingsDirty) fillSettingsInputs();

      const statsKey = JSON.stringify([state.today, state.days]);
      if (statsKey !== lastStatsKey) {
        lastStatsKey = statsKey;
        els.stats.innerHTML = statsHtml(state.today, state.days);
      }
    }
    els.settings.open = detailsOpen;
  }

  function syncState() {
    syncClock();
    if (panelRoot) syncPanel();
    syncHeader();
  }

  // ---- 面板事件 ----------------------------------------------------------

  function handlePanelClick(event) {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    if (target.closest('[data-pomo-retry]')) {
      refresh();
      return;
    }
    const tab = target.closest('[data-pomo-phase]');
    if (tab) {
      selectPhase(tab.dataset.pomoPhase);
      return;
    }
    const actionButton = target.closest('[data-pomo-action]');
    if (!actionButton) return;
    ensureAudio();
    const action = actionButton.dataset.pomoAction;
    if (action === 'toggle') {
      toggleTimer();
    } else if (action === 'reset') {
      performAction('reset');
    } else if (action === 'skip') {
      performAction('skip');
    }
  }

  function handlePanelInput(event) {
    const target = event.target;
    if (target && target.closest && target.closest('[data-pomo-form]')) {
      settingsDirty = true;
      if (els && !els.formError.hidden) showFormError('');
    }
  }

  function handlePanelChange(event) {
    const target = event.target;
    if (!target || !target.matches) return;
    if (target.matches('[data-pomo-pref="sound"]')) {
      soundEnabled = target.checked;
      writePref(PREF_SOUND, soundEnabled);
      if (soundEnabled) ensureAudio();
      else closeAudio();
      notify(soundEnabled ? '已开启结束提示音。' : '已关闭结束提示音。');
      return;
    }
    if (target.matches('[data-pomo-pref="notify"]')) {
      updateNotifyPreference(target);
    }
  }

  async function updateNotifyPreference(target) {
    if (!target.checked) {
      notifyEnabled = false;
      writePref(PREF_NOTIFY, false);
      notify('已关闭桌面通知。');
      return;
    }
    if (!supportsNotify) {
      notifyEnabled = false;
      target.checked = false;
      notify('这个浏览器不支持桌面通知。', { type: 'error' });
      return;
    }
    let permission = window.Notification.permission;
    if (permission === 'default') {
      try {
        permission = await window.Notification.requestPermission();
      } catch {
        permission = 'denied';
      }
    }
    if (disposed) return;
    if (permission === 'granted') {
      notifyEnabled = true;
      target.checked = true;
      writePref(PREF_NOTIFY, true);
      notify('已开启桌面通知：页面在后台时也会提醒你。');
    } else {
      notifyEnabled = false;
      target.checked = false;
      writePref(PREF_NOTIFY, false);
      notify('没有获得通知权限，仍会在页面内提醒。');
    }
  }

  async function handleSettingsSubmit(event) {
    event.preventDefault();
    if (!state || busy || !els) return;
    const values = {};
    for (const key of SETTING_KEYS) {
      const input = els.form.elements[key];
      const raw = String(input.value).trim();
      const value = Number(raw);
      const limit = LIMITS[key];
      if (raw === '' || !Number.isInteger(value) || value < limit.min || value > limit.max) {
        showFormError(`${limit.label}需要是 ${limit.min}–${limit.max} 之间的整数。`);
        notify(`${limit.label}需要是 ${limit.min}–${limit.max} 之间的整数。`, { type: 'error' });
        input.focus();
        return;
      }
      values[key] = value;
    }
    showFormError('');
    busy = true;
    mutationVersion += 1;
    syncPanel();
    try {
      const payload = await ctx.api.put('/settings', values);
      if (disposed) return;
      settingsDirty = false;
      applyPayload(payload, true);
      broadcast();
      notify('计时设置已保存。');
    } catch (error) {
      if (disposed) return;
      if (error && error.status === 400 && error.message) showFormError(error.message);
      notify((error && error.message) || '保存计时设置失败。', { type: 'error' });
    } finally {
      if (!disposed) {
        busy = false;
        mutationVersion += 1;
        syncPanel();
      }
    }
  }

  function handlePanelToggle(event) {
    if (event.target === els?.settings) detailsOpen = event.target.open;
  }

  function mountPanel(root) {
    panelRoot = root;
    // 宿主传入的是卡片的 .plugin-card-body 挂载区；加上 .pomo 才能启用本插件的
    // 主题变量、运行/暂停状态样式和窄屏容器查询（手机抽屉里圆环与按钮改为上下排布）。
    root.classList.add('pomo');
    root.innerHTML = template();
    els = cachePanel(root);
    detailsOpen = false;
    settingsDirty = false;
    lastFilledRevision = null;
    lastCycleKey = '';
    lastStatsKey = '';
    lastQuoteKey = '';
    lastSettingsKey = '';
    showFormError('');
    root.addEventListener('click', handlePanelClick);
    root.addEventListener('input', handlePanelInput);
    root.addEventListener('change', handlePanelChange);
    root.addEventListener('submit', handleSettingsSubmit);
    root.addEventListener('toggle', handlePanelToggle, true);
    syncState();
    if (!state) refresh();
    return () => {
      root.removeEventListener('click', handlePanelClick);
      root.removeEventListener('input', handlePanelInput);
      root.removeEventListener('change', handlePanelChange);
      root.removeEventListener('submit', handleSettingsSubmit);
      root.removeEventListener('toggle', handlePanelToggle, true);
      root.classList.remove('pomo');
      panelRoot = null;
      els = null;
      settingsDirty = false;
    };
  }

  // ---- 宿主槽位 ----------------------------------------------------------

  ctx.ui.addHeaderAction({
    id: 'toggle',
    label: '番茄钟',
    icon: '◷',
    title: '番茄钟：开始或暂停计时',
    onClick: async () => {
      ensureAudio();
      await toggleTimer();
      if (!state) notify(loadError || '番茄钟暂时还没有准备好。', { type: 'error' });
    }
  });

  ctx.ui.addStatusItem({
    id: 'countdown',
    render(root) {
      statusRoot = root;
      root.classList.add('pomo-status');
      root.innerHTML = '<span data-pomo-status-text></span>';
      statusTextEl = root.querySelector('[data-pomo-status-text]');
      statusHidden = true;
      lastStatusText = '';
      root.hidden = true;
      return () => {
        root.classList.remove('pomo-status');
        root.hidden = true;
        if (statusRoot === root) {
          statusRoot = null;
          statusTextEl = null;
        }
      };
    }
  });

  ctx.ui.addPanel({
    id: 'timer',
    title: '番茄钟',
    description: '把一段文字写进二十五分钟里。专注、休息，再回到故事里。',
    icon: 'target',
    mount: mountPanel
  });

  ctx.ui.addCommand({
    id: 'toggle-timer',
    title: '番茄钟：开始 / 暂停',
    hint: '专注计时',
    keywords: ['pomodoro', '番茄钟', '专注', '计时'],
    run: async () => {
      ensureAudio();
      await toggleTimer();
    }
  });

  ctx.ui.addCommand({
    id: 'open-timer',
    title: '番茄钟：打开计时面板',
    hint: '扩展中心',
    keywords: ['pomodoro', '番茄钟', '计时面板'],
    run: () => ctx.ui.openPanel('timer')
  });

  ctx.ui.addCommand({
    id: 'reset-timer',
    title: '番茄钟：重置当前计时',
    hint: '回到这一段开头',
    keywords: ['pomodoro', '番茄钟', '重置'],
    run: async () => {
      if (!state) await refresh();
      if (state && state.timer.status !== 'idle') await performAction('reset');
    }
  });

  const offState = ctx.on('state:changed', () => syncHeader());
  if (typeof offState === 'function') cleanups.push(offState);

  if (typeof BroadcastChannel === 'function') {
    try {
      channel = new BroadcastChannel('ling:pomodoro-timer');
      channel.addEventListener('message', (event) => {
        if (!event.data || event.data.type !== 'state-changed' || event.data.source === tabId) return;
        refresh();
      });
      cleanups.push(() => {
        try {
          channel.close();
        } catch {
          // ignore
        }
        channel = null;
      });
    } catch {
      channel = null;
    }
  }

  const onVisibility = () => {
    if (!document.hidden) refresh();
  };
  const onFocus = () => refresh();
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('focus', onFocus);
  cleanups.push(() => {
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('focus', onFocus);
  });

  ticker = window.setInterval(tick, 250);
  cleanups.push(() => {
    if (ticker !== null) window.clearInterval(ticker);
    ticker = null;
    closeAudio();
    disposed = true;
  });

  refresh();

  return () => {
    for (const cleanup of cleanups.splice(0).reverse()) {
      try {
        cleanup();
      } catch (error) {
        logError('清理番茄钟失败', error);
      }
    }
  };
}
