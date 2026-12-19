import { randomUUID } from 'node:crypto';

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const PHASES = ['focus', 'short', 'long'];

export const DEFAULT_SETTINGS = Object.freeze({
  focusMinutes: 25,
  shortBreakMinutes: 5,
  longBreakMinutes: 15,
  longBreakEvery: 4
});

export const SETTING_LIMITS = Object.freeze({
  focusMinutes: { min: 1, max: 180 },
  shortBreakMinutes: { min: 1, max: 60 },
  longBreakMinutes: { min: 1, max: 120 },
  longBreakEvery: { min: 2, max: 10 }
});

const SETTING_LABELS = {
  focusMinutes: '专注时长',
  shortBreakMinutes: '短休息时长',
  longBreakMinutes: '长休息时长',
  longBreakEvery: '长休息间隔'
};

function dayKey(value = Date.now()) {
  const date = value instanceof Date ? value : new Date(value);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function isDayKey(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function recentDayKeys(endDate) {
  const [year, month, day] = endDate.split('-').map(Number);
  const base = new Date(year, month - 1, day, 12, 0, 0);
  const keys = [];
  for (let offset = 6; offset >= 0; offset -= 1) {
    const date = new Date(base);
    date.setDate(base.getDate() - offset);
    keys.push(dayKey(date));
  }
  return keys;
}

export function durationForPhase(settings, phase) {
  if (phase === 'short') return settings.shortBreakMinutes * MINUTE_MS;
  if (phase === 'long') return settings.longBreakMinutes * MINUTE_MS;
  return settings.focusMinutes * MINUTE_MS;
}

function idleTimer(phase, settings) {
  const durationMs = durationForPhase(settings, phase);
  return {
    phase,
    status: 'idle',
    durationMs,
    remainingMs: durationMs,
    endsAt: null,
    startedAt: null,
    runId: null
  };
}

export function createInitialState() {
  return {
    version: 1,
    revision: 0,
    settings: { ...DEFAULT_SETTINGS },
    timer: idleTimer('focus', DEFAULT_SETTINGS),
    cycleCount: 0,
    days: {}
  };
}

export function validateSettings(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, field: null, message: '请填写完整的计时设置。' };
  }
  const settings = {};
  for (const [key, limit] of Object.entries(SETTING_LIMITS)) {
    const value = input[key];
    if (!Number.isInteger(value) || value < limit.min || value > limit.max) {
      return {
        ok: false,
        field: key,
        message: `${SETTING_LABELS[key]}必须是 ${limit.min}–${limit.max} 之间的整数`
      };
    }
    settings[key] = value;
  }
  return { ok: true, settings };
}

function normalizeSettings(raw) {
  const settings = { ...DEFAULT_SETTINGS };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return settings;
  for (const [key, limit] of Object.entries(SETTING_LIMITS)) {
    const value = raw[key];
    if (Number.isInteger(value) && value >= limit.min && value <= limit.max) settings[key] = value;
  }
  return settings;
}

function normalizeDays(raw) {
  const days = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return days;
  for (const [key, value] of Object.entries(raw)) {
    if (!isDayKey(key) || !value || typeof value !== 'object' || Array.isArray(value)) continue;
    const focusSessions = Number.isInteger(value.focusSessions) && value.focusSessions > 0 ? value.focusSessions : 0;
    const focusMs = Number.isInteger(value.focusMs) && value.focusMs > 0 ? value.focusMs : 0;
    if (focusSessions > 0 || focusMs > 0) days[key] = { focusSessions, focusMs };
  }
  return days;
}

/**
 * 把磁盘里的数据修整成一份可用的完整状态。对损坏或旧版字段采取保守回退，
 * 不会让一个异常的计时器拖垮整个插件。
 */
export function normalizeState(raw, now = Date.now()) {
  const initial = createInitialState();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return initial;

  const settings = normalizeSettings(raw.settings);
  const state = {
    version: 1,
    revision: Number.isInteger(raw.revision) && raw.revision >= 0 ? raw.revision : 0,
    settings,
    timer: null,
    cycleCount: Number.isInteger(raw.cycleCount)
      ? Math.max(0, Math.min(settings.longBreakEvery, raw.cycleCount))
      : 0,
    days: normalizeDays(raw.days)
  };

  const rawTimer = raw.timer && typeof raw.timer === 'object' && !Array.isArray(raw.timer) ? raw.timer : {};
  const phase = PHASES.includes(rawTimer.phase) ? rawTimer.phase : 'focus';
  const validDuration = Number.isFinite(rawTimer.durationMs) && rawTimer.durationMs > 0;

  if (
    rawTimer.status === 'running'
    && Number.isFinite(rawTimer.endsAt)
    && validDuration
    && typeof rawTimer.runId === 'string'
    && rawTimer.runId.length > 0
  ) {
    const durationMs = Math.round(rawTimer.durationMs);
    state.timer = {
      phase,
      status: 'running',
      durationMs,
      remainingMs: Math.max(0, rawTimer.endsAt - now),
      endsAt: rawTimer.endsAt,
      startedAt: Number.isFinite(rawTimer.startedAt) ? rawTimer.startedAt : rawTimer.endsAt - durationMs,
      runId: rawTimer.runId
    };
  } else if (
    rawTimer.status === 'paused'
    && validDuration
    && Number.isFinite(rawTimer.remainingMs)
    && rawTimer.remainingMs > 0
  ) {
    const durationMs = Math.round(rawTimer.durationMs);
    state.timer = {
      phase,
      status: 'paused',
      durationMs,
      remainingMs: Math.min(durationMs, Math.max(1, Math.round(rawTimer.remainingMs))),
      endsAt: null,
      startedAt: Number.isFinite(rawTimer.startedAt) ? rawTimer.startedAt : null,
      runId: typeof rawTimer.runId === 'string' && rawTimer.runId ? rawTimer.runId : null
    };
  } else {
    state.timer = idleTimer(phase, settings);
  }

  return state;
}

export function buildState(data, now = Date.now()) {
  const timer = data.timer;
  const remainingMs = timer.status === 'running'
    ? Math.max(0, timer.endsAt - now)
    : timer.remainingMs;
  const today = dayKey(now);
  const todayRecord = data.days[today] || { focusSessions: 0, focusMs: 0 };

  return {
    revision: data.revision,
    now,
    settings: { ...data.settings },
    timer: {
      phase: timer.phase,
      status: timer.status,
      durationMs: timer.durationMs,
      remainingMs,
      endsAt: timer.status === 'running' ? timer.endsAt : null,
      runId: timer.runId || null
    },
    cycleCount: data.cycleCount,
    today: {
      date: today,
      focusSessions: todayRecord.focusSessions || 0,
      focusMs: todayRecord.focusMs || 0
    },
    days: recentDayKeys(today).map((key) => {
      const record = data.days[key] || { focusSessions: 0, focusMs: 0 };
      return {
        date: key,
        focusSessions: record.focusSessions || 0,
        focusMs: record.focusMs || 0
      };
    })
  };
}

function recordFocus(state, completedAt, plannedMs) {
  const key = dayKey(completedAt);
  const previous = state.days[key] || { focusSessions: 0, focusMs: 0 };
  state.days[key] = {
    focusSessions: previous.focusSessions + 1,
    focusMs: previous.focusMs + plannedMs
  };
  const cutoff = dayKey(completedAt - 60 * DAY_MS);
  for (const oldKey of Object.keys(state.days)) {
    if (oldKey < cutoff) delete state.days[oldKey];
  }
}

/**
 * 结束正在运行且已经到点的一段。只推进到下一段的待开始状态，
 * 不会在用户离开期间自动开启下一段，也不会连续计出多个番茄。
 */
function completeRunningTimer(state) {
  const timer = state.timer;
  const completedAt = timer.endsAt;
  const phase = timer.phase;
  const plannedMs = timer.durationMs;
  let nextPhase = 'focus';

  if (phase === 'focus') {
    recordFocus(state, completedAt, plannedMs);
    state.cycleCount = Math.min(state.settings.longBreakEvery, state.cycleCount + 1);
    nextPhase = state.cycleCount >= state.settings.longBreakEvery ? 'long' : 'short';
  } else if (phase === 'long') {
    nextPhase = 'focus';
    state.cycleCount = 0;
  }

  state.timer = idleTimer(nextPhase, state.settings);
  state.revision += 1;
  return { phase, plannedMs, completedAt, nextPhase };
}

function reconcile(state, now) {
  if (state.timer.status === 'running' && state.timer.endsAt <= now) {
    return completeRunningTimer(state);
  }
  return null;
}

/**
 * 对番茄钟执行一次原子操作。纯函数：传入旧状态，返回新状态与结果；
 * `now` 可注入，方便测试暂停、到点和跨段逻辑。
 */
export function applyAction(input, command, now = Date.now()) {
  const state = normalizeState(input, now);
  const runIdBefore = state.timer.runId;
  const completed = reconcile(state, now);
  const action = command && typeof command === 'object' ? command.action : undefined;
  let alreadyAdvanced = false;
  let error = null;

  switch (action) {
    case 'start':
    case 'resume': {
      if (state.timer.status === 'idle') {
        const durationMs = durationForPhase(state.settings, state.timer.phase);
        state.timer = {
          ...state.timer,
          status: 'running',
          durationMs,
          remainingMs: durationMs,
          endsAt: now + durationMs,
          startedAt: now,
          runId: randomUUID()
        };
        state.revision += 1;
      } else if (state.timer.status === 'paused') {
        state.timer = {
          ...state.timer,
          status: 'running',
          endsAt: now + state.timer.remainingMs
        };
        state.revision += 1;
      }
      break;
    }
    case 'pause': {
      if (state.timer.status === 'running') {
        state.timer = {
          ...state.timer,
          status: 'paused',
          remainingMs: Math.max(1, state.timer.endsAt - now),
          endsAt: null
        };
        state.revision += 1;
      }
      break;
    }
    case 'reset': {
      if (state.timer.status !== 'idle') {
        state.timer = idleTimer(state.timer.phase, state.settings);
        state.revision += 1;
      }
      break;
    }
    case 'skip': {
      // 如果这一段恰好刚刚到点，reconcile 已经完成了它；此时跳过只返回下一段，
      // 不再把刚到手的休息一并跳掉。
      if (!completed) {
        const phase = state.timer.phase;
        const settings = state.settings;
        if (phase === 'focus') {
          state.timer = idleTimer(state.cycleCount >= settings.longBreakEvery ? 'long' : 'short', settings);
        } else if (phase === 'short') {
          state.timer = idleTimer('focus', settings);
        } else {
          state.cycleCount = 0;
          state.timer = idleTimer('focus', settings);
        }
        state.revision += 1;
      }
      break;
    }
    case 'select-phase': {
      const phase = command && command.phase;
      if (!PHASES.includes(phase)) {
        error = { status: 400, code: 'INVALID_PHASE', message: '未知的计时阶段' };
      } else if (state.timer.status === 'running') {
        error = { status: 409, code: 'TIMER_RUNNING', message: '计时进行中，请先暂停或重置，再切换计时阶段。' };
      } else if (state.timer.phase !== phase) {
        state.timer = idleTimer(phase, state.settings);
        state.revision += 1;
      }
      break;
    }
    case 'finish': {
      const runId = command && typeof command.runId === 'string' ? command.runId : '';
      if (runId && runIdBefore !== runId) {
        alreadyAdvanced = true;
      } else if (completed) {
        // 这一段刚刚到点，reconcile 已经完成结算。
      } else if (state.timer.status === 'running') {
        error = { status: 409, code: 'TIMER_NOT_FINISHED', message: '这一段还没有结束。' };
      } else {
        error = { status: 409, code: 'TIMER_NOT_RUNNING', message: '当前没有正在运行的计时。' };
      }
      break;
    }
    default:
      error = { status: 400, code: 'INVALID_ACTION', message: '未知的番茄钟操作' };
  }

  return { state, completed, alreadyAdvanced, error };
}

export function applySettings(input, settingsInput, now = Date.now()) {
  const state = normalizeState(input, now);
  const completed = reconcile(state, now);
  const validated = validateSettings(settingsInput);
  if (!validated.ok) {
    return {
      state,
      completed,
      error: { status: 400, code: 'VALIDATION_ERROR', message: validated.message }
    };
  }

  state.settings = validated.settings;
  state.cycleCount = Math.min(state.cycleCount, state.settings.longBreakEvery);
  if (state.timer.status === 'idle') {
    state.timer = idleTimer(state.timer.phase, state.settings);
  }
  state.revision += 1;
  return { state, completed, error: null };
}

export function activate(ctx) {
  function load(now) {
    return normalizeState(ctx.storage.get('state', null), now);
  }

  function save(state) {
    ctx.storage.set('state', state);
  }

  function envelope(state, now, completed = null, extra = {}) {
    return { ...extra, state: buildState(state, now), completed };
  }

  ctx.route('GET', '/state', async () => {
    const now = Date.now();
    const state = load(now);
    const completed = reconcile(state, now);
    if (completed) save(state);
    return envelope(state, now, completed);
  });

  ctx.route('POST', '/timer/action', async ({ body, res }) => {
    const now = Date.now();
    const outcome = applyAction(load(now), body, now);
    if (outcome.error) {
      if (outcome.completed) save(outcome.state);
      res.statusCode = outcome.error.status;
      return { error: { code: outcome.error.code, message: outcome.error.message } };
    }
    save(outcome.state);
    return envelope(
      outcome.state,
      now,
      outcome.completed,
      outcome.alreadyAdvanced ? { alreadyAdvanced: true } : {}
    );
  });

  ctx.route('PUT', '/settings', async ({ body, res }) => {
    const now = Date.now();
    const outcome = applySettings(load(now), body, now);
    if (outcome.error) {
      if (outcome.completed) save(outcome.state);
      res.statusCode = outcome.error.status;
      return { error: { code: outcome.error.code, message: outcome.error.message } };
    }
    save(outcome.state);
    return envelope(outcome.state, now, outcome.completed);
  });
}
