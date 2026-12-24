import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApplication } from '../src/application.mjs';
import {
  DEFAULT_SETTINGS,
  SETTING_LIMITS,
  applyAction,
  applySettings,
  buildState,
  createInitialState,
  durationForPhase,
  normalizeState,
  validateSettings
} from '../plugins/pomodoro-timer/server.mjs';

const MIN = 60 * 1000;
const T0 = new Date(2026, 11, 16, 10, 0, 0).getTime();
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const quietLogger = { error() {}, warn() {}, log() {}, info() {} };

function dayKey(ms) {
  const date = new Date(ms);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function customSettings(overrides = {}) {
  return { focusMinutes: 50, shortBreakMinutes: 10, longBreakMinutes: 30, longBreakEvery: 3, ...overrides };
}

async function boot() {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ling-pomodoro-'));
  const dataDir = path.join(rootDir, 'data');
  const pluginsDir = path.join(rootDir, 'plugins');
  fs.cpSync(path.join(projectRoot, 'plugins'), pluginsDir, { recursive: true });
  const app = await createApplication({ dataDir, pluginsDir, logger: quietLogger, authMode: 'local' });
  const address = await app.listen(0, '127.0.0.1');
  return {
    app,
    base: address.url,
    dataDir,
    pluginsDir,
    close: async () => {
      await app.close();
      fs.rmSync(rootDir, { recursive: true, force: true });
    }
  };
}

async function call(base, method, url, body) {
  const init = { method, headers: {} };
  if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const response = await fetch(base + url, init);
  const text = await response.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* 非 JSON 响应 */ }
  return { status: response.status, json, text };
}

test('番茄钟：默认状态、阶段时长与设置校验', () => {
  assert.deepEqual(DEFAULT_SETTINGS, {
    focusMinutes: 25,
    shortBreakMinutes: 5,
    longBreakMinutes: 15,
    longBreakEvery: 4
  });
  assert.deepEqual(Object.keys(SETTING_LIMITS), Object.keys(DEFAULT_SETTINGS));
  assert.equal(durationForPhase(DEFAULT_SETTINGS, 'focus'), 25 * MIN);
  assert.equal(durationForPhase(DEFAULT_SETTINGS, 'short'), 5 * MIN);
  assert.equal(durationForPhase(DEFAULT_SETTINGS, 'long'), 15 * MIN);

  const initial = createInitialState();
  const view = buildState(initial, T0);
  assert.equal(view.revision, 0);
  assert.equal(view.now, T0);
  assert.deepEqual(view.settings, DEFAULT_SETTINGS);
  assert.deepEqual(
    { phase: view.timer.phase, status: view.timer.status, durationMs: view.timer.durationMs, remainingMs: view.timer.remainingMs, endsAt: view.timer.endsAt, runId: view.timer.runId },
    { phase: 'focus', status: 'idle', durationMs: 25 * MIN, remainingMs: 25 * MIN, endsAt: null, runId: null }
  );
  assert.equal(view.cycleCount, 0);
  assert.deepEqual(view.today, { date: '2026-12-16', focusSessions: 0, focusMs: 0 });
  assert.equal(view.days.length, 7);
  assert.equal(view.days[0].date, '2026-12-10');
  assert.equal(view.days.at(-1).date, '2026-12-16');
  assert.ok(view.days.every((day) => day.focusSessions === 0 && day.focusMs === 0));

  assert.deepEqual(validateSettings(DEFAULT_SETTINGS), { ok: true, settings: DEFAULT_SETTINGS });
  assert.equal(validateSettings(null).message, '请填写完整的计时设置。');
  assert.equal(validateSettings([]).message, '请填写完整的计时设置。');
  const invalidCases = [
    [{ focusMinutes: 0 }, 'focusMinutes', '专注时长必须是 1–180 之间的整数'],
    [{ focusMinutes: 181 }, 'focusMinutes', '专注时长必须是 1–180 之间的整数'],
    [{ focusMinutes: 1.5 }, 'focusMinutes', '专注时长必须是 1–180 之间的整数'],
    [{ shortBreakMinutes: 0 }, 'shortBreakMinutes', '短休息时长必须是 1–60 之间的整数'],
    [{ shortBreakMinutes: 61 }, 'shortBreakMinutes', '短休息时长必须是 1–60 之间的整数'],
    [{ longBreakMinutes: 121 }, 'longBreakMinutes', '长休息时长必须是 1–120 之间的整数'],
    [{ longBreakEvery: 1 }, 'longBreakEvery', '长休息间隔必须是 2–10 之间的整数'],
    [{ longBreakEvery: 11 }, 'longBreakEvery', '长休息间隔必须是 2–10 之间的整数'],
    [{ longBreakEvery: '4' }, 'longBreakEvery', '长休息间隔必须是 2–10 之间的整数']
  ];
  for (const [patch, field, message] of invalidCases) {
    const result = validateSettings({ ...DEFAULT_SETTINGS, ...patch });
    assert.equal(result.ok, false, JSON.stringify(patch));
    assert.equal(result.field, field);
    assert.equal(result.message, message);
  }
});

test('番茄钟：开始、暂停、继续与重置走同一条状态机', () => {
  let result = applyAction(createInitialState(), { action: 'start' }, T0);
  assert.equal(result.error, null);
  assert.equal(result.completed, null);
  assert.equal(result.alreadyAdvanced, false);
  assert.equal(result.state.timer.status, 'running');
  assert.equal(result.state.timer.endsAt, T0 + 25 * MIN);
  assert.equal(result.state.timer.durationMs, 25 * MIN);
  assert.equal(typeof result.state.timer.runId, 'string');
  assert.ok(result.state.timer.runId.length > 0);
  assert.equal(result.state.revision, 1);
  assert.equal(buildState(result.state, T0 + 5000).timer.remainingMs, 25 * MIN - 5000);

  const repeatedStart = applyAction(result.state, { action: 'start' }, T0 + 1000);
  assert.equal(repeatedStart.error, null);
  assert.equal(repeatedStart.state.timer.endsAt, T0 + 25 * MIN);
  assert.equal(repeatedStart.state.revision, 1, '运行中重复点开始不应重置计时');

  result = applyAction(result.state, { action: 'pause' }, T0 + 65 * 1000);
  assert.equal(result.error, null);
  assert.equal(result.state.timer.status, 'paused');
  assert.equal(result.state.timer.remainingMs, 25 * MIN - 65 * 1000);
  assert.equal(result.state.timer.endsAt, null);
  assert.equal(result.state.revision, 2);
  assert.equal(buildState(result.state, T0 + 400 * 1000).timer.remainingMs, 25 * MIN - 65 * 1000, '暂停期间剩余时间不流逝');

  const pausedRound = applyAction(result.state, { action: 'pause' }, T0 + 70 * 1000);
  assert.equal(pausedRound.error, null);
  assert.equal(pausedRound.state.revision, 2, '已暂停时重复暂停应为空操作');

  const pauseAt = T0 + 300 * 1000;
  result = applyAction(result.state, { action: 'resume' }, pauseAt);
  assert.equal(result.error, null);
  assert.equal(result.state.timer.status, 'running');
  assert.equal(result.state.timer.endsAt, pauseAt + (25 * MIN - 65 * 1000));
  assert.equal(result.state.revision, 3);

  const reset = applyAction(result.state, { action: 'reset' }, pauseAt + 10 * 1000);
  assert.equal(reset.error, null);
  assert.equal(reset.completed, null);
  assert.equal(reset.state.timer.status, 'idle');
  assert.equal(reset.state.timer.phase, 'focus');
  assert.equal(reset.state.timer.remainingMs, 25 * MIN);
  assert.equal(reset.state.timer.endsAt, null);
  assert.equal(reset.state.timer.runId, null);
  assert.equal(reset.state.revision, 4);
  assert.equal(applyAction(reset.state, { action: 'reset' }, pauseAt + 20 * 1000).state.revision, 4, '空闲时重置不应改动状态');
  assert.equal(applyAction(reset.state, { action: 'pause' }, pauseAt + 20 * 1000).state.timer.status, 'idle');

  const freshStart = applyAction(createInitialState(), { action: 'start' }, T0);
  const pauseAfterDue = applyAction(freshStart.state, { action: 'pause' }, T0 + 25 * MIN);
  assert.equal(pauseAfterDue.error, null);
  assert.equal(pauseAfterDue.completed.phase, 'focus');
  assert.equal(pauseAfterDue.completed.nextPhase, 'short');
  assert.equal(pauseAfterDue.state.timer.phase, 'short');
  assert.equal(pauseAfterDue.state.timer.status, 'idle', '到点暂停不能暂停尚未开始的休息');
  assert.equal(pauseAfterDue.state.timer.remainingMs, 5 * MIN);
  assert.equal(pauseAfterDue.state.timer.endsAt, null);
  assert.equal(pauseAfterDue.state.timer.runId, null);
  assert.equal(pauseAfterDue.state.days['2026-12-16'].focusSessions, 1);
});

test('番茄钟：手动开始每一段，四个专注完成一个循环且休息不增加专注次数', () => {
  let state = applyAction(createInitialState(), { action: 'start' }, T0).state;
  let cursor = T0;
  for (let index = 1; index <= 4; index += 1) {
    assert.equal(state.timer.phase, 'focus');
    assert.equal(state.timer.status, 'running');
    const runId = state.timer.runId;
    const focusEnd = cursor + 25 * MIN;

    const early = applyAction(state, { action: 'finish', runId }, focusEnd - 1);
    assert.equal(early.error.code, 'TIMER_NOT_FINISHED');
    assert.equal(early.error.status, 409);
    assert.equal(early.state.timer.status, 'running');
    assert.equal(early.state.revision, state.revision, '未到点的 finish 不应改动状态');
    assert.deepEqual(
      early.state.days['2026-12-16'],
      index === 1 ? undefined : { focusSessions: index - 1, focusMs: (index - 1) * 25 * MIN }
    );

    const focusDone = applyAction(state, { action: 'finish', runId }, focusEnd);
    assert.equal(focusDone.error, null);
    assert.deepEqual(focusDone.completed, {
      phase: 'focus',
      plannedMs: 25 * MIN,
      completedAt: focusEnd,
      nextPhase: index === 4 ? 'long' : 'short'
    });
    assert.equal(focusDone.state.timer.status, 'idle');
    assert.equal(focusDone.state.timer.phase, index === 4 ? 'long' : 'short');
    assert.equal(focusDone.state.timer.endsAt, null);
    assert.equal(focusDone.state.timer.runId, null);
    assert.equal(focusDone.state.cycleCount, index);
    assert.deepEqual(focusDone.state.days['2026-12-16'], { focusSessions: index, focusMs: index * 25 * MIN });
    const focusView = buildState(focusDone.state, focusEnd);
    assert.equal(focusView.timer.remainingMs, (index === 4 ? 15 : 5) * MIN);
    assert.equal(focusView.timer.durationMs, (index === 4 ? 15 : 5) * MIN);
    assert.equal(focusView.today.focusSessions, index);
    assert.equal(focusView.today.focusMs, index * 25 * MIN);
    assert.equal(focusView.days.at(-1).focusSessions, index);

    const duplicate = applyAction(focusDone.state, { action: 'finish', runId }, focusEnd + 200);
    assert.equal(duplicate.error, null);
    assert.equal(duplicate.completed, null);
    assert.equal(duplicate.alreadyAdvanced, true);
    assert.equal(duplicate.state.revision, focusDone.state.revision);
    assert.equal(duplicate.state.days['2026-12-16'].focusSessions, index);
    const breakPhase = index === 4 ? 'long' : 'short';
    const breakMinutes = index === 4 ? 15 : 5;
    const breakStart = focusEnd + 2 * MIN;
    assert.equal(buildState(duplicate.state, breakStart).timer.remainingMs, breakMinutes * MIN, '等待开始期间不消耗休息时长');
    const startedBreak = applyAction(duplicate.state, { action: 'start' }, breakStart);
    assert.equal(startedBreak.error, null);
    assert.equal(startedBreak.completed, null);
    state = startedBreak.state;
    assert.equal(state.timer.phase, breakPhase);
    assert.equal(state.timer.status, 'running');
    const breakRunId = state.timer.runId;
    assert.ok(breakRunId);
    assert.notEqual(breakRunId, runId);
    const breakEnd = breakStart + breakMinutes * MIN;
    assert.equal(state.timer.endsAt, breakEnd);
    const breakDone = applyAction(state, { action: 'finish', runId: breakRunId }, breakEnd);
    assert.equal(breakDone.error, null);
    assert.deepEqual(breakDone.completed, {
      phase: breakPhase,
      plannedMs: breakMinutes * MIN,
      completedAt: breakEnd,
      nextPhase: 'focus'
    });
    assert.equal(breakDone.state.timer.status, 'idle');
    assert.equal(breakDone.state.timer.endsAt, null);
    assert.equal(breakDone.state.timer.runId, null);
    assert.equal(breakDone.state.timer.phase, 'focus');
    assert.equal(breakDone.state.timer.durationMs, 25 * MIN);
    assert.equal(breakDone.state.cycleCount, index === 4 ? 0 : index);
    assert.equal(breakDone.state.days['2026-12-16'].focusSessions, index, '休息结束不应增加番茄数');
    assert.equal(breakDone.state.days['2026-12-16'].focusMs, index * 25 * MIN);
    const breakDuplicate = applyAction(breakDone.state, { action: 'finish', runId: breakRunId }, breakEnd + 1);
    assert.equal(breakDuplicate.alreadyAdvanced, true);
    assert.equal(breakDuplicate.state.days['2026-12-16'].focusSessions, index);
    state = breakDuplicate.state;
    if (index < 4) {
      cursor = breakEnd + MIN;
      const nextFocus = applyAction(state, { action: 'start' }, cursor);
      assert.equal(nextFocus.error, null);
      assert.equal(nextFocus.state.timer.endsAt, cursor + 25 * MIN);
      state = nextFocus.state;
    }
  }
  assert.equal(state.cycleCount, 0, '长休息结束后开启新的一轮');
  assert.equal(state.timer.phase, 'focus');
  assert.equal(state.timer.status, 'idle');
});

test('番茄钟：长时间离线不补算错过的循环，回到下一阶段待开始', () => {
  const started = applyAction(createInitialState(), { action: 'start' }, T0);
  const late = applyAction(started.state, { action: 'finish', runId: started.state.timer.runId }, T0 + 120 * MIN);
  assert.equal(late.completed.phase, 'focus');
  assert.equal(late.state.timer.phase, 'short');
  assert.equal(late.state.timer.status, 'idle');
  assert.equal(late.state.days['2026-12-16'].focusSessions, 1);
});

test('番茄钟：跳过、切换阶段与到点瞬间跳过只推进一次', () => {
  let result = applyAction(createInitialState(), { action: 'skip' }, T0);
  assert.equal(result.error, null);
  assert.equal(result.completed, null);
  assert.equal(result.state.timer.phase, 'short');
  assert.equal(result.state.timer.status, 'idle');
  assert.equal(result.state.timer.remainingMs, 5 * MIN);
  assert.equal(result.state.cycleCount, 0);
  assert.equal(Object.keys(result.state.days).length, 0, '跳过专注不应记入统计');

  result = applyAction(result.state, { action: 'skip' }, T0 + 1);
  assert.equal(result.state.timer.phase, 'focus');
  assert.equal(result.state.timer.remainingMs, 25 * MIN);

  result = applyAction(result.state, { action: 'select-phase', phase: 'long' }, T0 + 2);
  assert.equal(result.error, null);
  assert.equal(result.state.timer.phase, 'long');
  assert.equal(result.state.timer.status, 'idle');
  assert.equal(result.state.timer.durationMs, 15 * MIN);
  const beforeInvalid = result.state.revision;
  const invalidPhase = applyAction(result.state, { action: 'select-phase', phase: 'nap' }, T0 + 3);
  assert.equal(invalidPhase.error.code, 'INVALID_PHASE');
  assert.equal(invalidPhase.error.status, 400);
  assert.equal(invalidPhase.state.revision, beforeInvalid);

  const running = applyAction(result.state, { action: 'start' }, T0 + 4);
  assert.equal(running.error, null);
  assert.equal(running.state.timer.phase, 'long');
  const denied = applyAction(running.state, { action: 'select-phase', phase: 'focus' }, T0 + 5);
  assert.equal(denied.error.code, 'TIMER_RUNNING');
  assert.equal(denied.error.status, 409);
  assert.equal(denied.state.timer.phase, 'long');
  assert.equal(denied.state.timer.status, 'running');

  const paused = applyAction(running.state, { action: 'pause' }, T0 + 6);
  assert.equal(paused.state.timer.status, 'paused');
  assert.equal(paused.state.timer.remainingMs, 15 * MIN - 2);
  const switched = applyAction(paused.state, { action: 'select-phase', phase: 'focus' }, T0 + 7);
  assert.equal(switched.error, null);
  assert.equal(switched.state.timer.phase, 'focus');
  assert.equal(switched.state.timer.status, 'idle');
  assert.equal(switched.state.timer.remainingMs, 25 * MIN);

  const longCycle = normalizeState({ ...createInitialState(), cycleCount: 4, timer: { phase: 'long', status: 'idle' } }, T0);
  const longSkipped = applyAction(longCycle, { action: 'skip' }, T0);
  assert.equal(longSkipped.error, null);
  assert.equal(longSkipped.state.cycleCount, 0, '跳过等待中的长休息也开启新的一轮');
  assert.equal(longSkipped.state.timer.phase, 'focus');
  assert.equal(longSkipped.state.timer.status, 'idle');

  const started = applyAction(createInitialState(), { action: 'start' }, T0);
  const due = T0 + 25 * MIN;
  const skippedAtDue = applyAction(started.state, { action: 'skip' }, due);
  assert.equal(skippedAtDue.error, null);
  assert.equal(skippedAtDue.completed.phase, 'focus');
  assert.equal(skippedAtDue.completed.nextPhase, 'short');
  assert.equal(skippedAtDue.state.timer.phase, 'short', '到点结算后不再把刚得到的短休息顺手跳过');
  assert.equal(skippedAtDue.state.timer.status, 'idle');
  assert.equal(skippedAtDue.state.timer.endsAt, null);
  assert.equal(skippedAtDue.state.timer.runId, null);
  assert.equal(skippedAtDue.state.days['2026-12-16'].focusSessions, 1);
  assert.equal(skippedAtDue.state.cycleCount, 1);

  const unknown = applyAction(skippedAtDue.state, { action: 'dance' }, due + 1);
  assert.equal(unknown.error.code, 'INVALID_ACTION');
  assert.equal(unknown.error.status, 400);
});

test('番茄钟：设置只影响下一段或空闲计时，到点错误请求仍先落账', () => {
  const changed = applySettings(createInitialState(), customSettings(), T0);
  assert.equal(changed.error, null);
  assert.equal(changed.completed, null);
  assert.deepEqual(changed.state.settings, customSettings());
  assert.equal(changed.state.timer.status, 'idle');
  assert.equal(changed.state.timer.phase, 'focus');
  assert.equal(changed.state.timer.durationMs, 50 * MIN);
  assert.equal(changed.state.timer.remainingMs, 50 * MIN);
  assert.equal(changed.state.revision, 1);

  const invalidSettings = applySettings(changed.state, customSettings({ longBreakEvery: 12 }), T0 + 1);
  assert.equal(invalidSettings.error.code, 'VALIDATION_ERROR');
  assert.equal(invalidSettings.error.status, 400);
  assert.equal(invalidSettings.error.message, '长休息间隔必须是 2–10 之间的整数');
  assert.equal(invalidSettings.state.revision, changed.state.revision);
  assert.deepEqual(invalidSettings.state.settings, customSettings());

  const started = applyAction(changed.state, { action: 'start' }, T0 + 1000);
  assert.equal(started.error, null);
  const nextSettings = { ...DEFAULT_SETTINGS };
  const duringRun = applySettings(started.state, nextSettings, T0 + 2 * MIN);
  assert.equal(duringRun.error, null);
  assert.deepEqual(duringRun.state.settings, nextSettings);
  assert.equal(duringRun.state.timer.status, 'running');
  assert.equal(duringRun.state.timer.durationMs, 50 * MIN, '运行中改时长不改变当前这一段');
  assert.equal(duringRun.state.timer.endsAt, started.state.timer.endsAt);
  assert.equal(duringRun.state.revision, started.state.revision + 1);

  const focusEnd = started.state.timer.endsAt;
  const finished = applyAction(duringRun.state, { action: 'finish', runId: started.state.timer.runId }, focusEnd);
  assert.equal(finished.error, null);
  assert.equal(finished.completed.plannedMs, 50 * MIN, '统计按这一段原本的计划时长结算');
  assert.equal(finished.completed.nextPhase, 'short');
  assert.equal(finished.state.timer.phase, 'short');
  assert.equal(finished.state.timer.remainingMs, 5 * MIN, '新设置从下一段开始生效');
  assert.equal(finished.state.settings.focusMinutes, 25);
  assert.equal(finished.state.days['2026-12-16'].focusMs, 50 * MIN);

  const p0 = applyAction(createInitialState(), { action: 'start' }, T0);
  const p1 = applyAction(p0.state, { action: 'pause' }, T0 + 5 * MIN);
  assert.equal(p1.state.timer.status, 'paused');
  assert.equal(p1.state.timer.remainingMs, 20 * MIN);
  const p2 = applySettings(p1.state, customSettings(), T0 + 6 * MIN);
  assert.equal(p2.error, null);
  assert.equal(p2.state.timer.status, 'paused');
  assert.equal(p2.state.timer.durationMs, 25 * MIN);
  assert.equal(p2.state.timer.remainingMs, 20 * MIN, '暂停中改时长保留当前剩余时间');
  assert.equal(p2.state.settings.focusMinutes, 50);
  const resumed = applyAction(p2.state, { action: 'resume' }, T0 + 10 * MIN);
  assert.equal(resumed.error, null);
  const pausedRunDue = resumed.state.timer.endsAt;
  assert.equal(pausedRunDue, T0 + 30 * MIN);
  assert.equal(resumed.state.timer.durationMs, 25 * MIN);

  const invalidAtDue = applySettings(resumed.state, customSettings({ focusMinutes: 0 }), pausedRunDue);
  assert.equal(invalidAtDue.error.code, 'VALIDATION_ERROR');
  assert.equal(invalidAtDue.error.message, '专注时长必须是 1–180 之间的整数');
  assert.equal(invalidAtDue.completed.phase, 'focus', '即使新设置无效，到点的专注仍先结算');
  assert.equal(invalidAtDue.completed.plannedMs, 25 * MIN);
  assert.equal(invalidAtDue.state.timer.phase, 'short');
  assert.equal(invalidAtDue.state.timer.status, 'idle');
  assert.equal(invalidAtDue.state.timer.endsAt, null);
  assert.equal(invalidAtDue.state.timer.runId, null);
  assert.equal(invalidAtDue.state.timer.remainingMs, 10 * MIN);
  assert.equal(invalidAtDue.state.days['2026-12-16'].focusSessions, 1);
  assert.equal(invalidAtDue.state.days['2026-12-16'].focusMs, 25 * MIN);
  assert.equal(invalidAtDue.state.settings.focusMinutes, 50, '无效设置不覆盖原设置');
});

test('番茄钟：损坏的持久化数据保守回退，不拖垮激活', () => {
  assert.deepEqual(normalizeState(null, T0), createInitialState());
  assert.deepEqual(normalizeState('broken', T0), createInitialState());
  const today = '2026-12-16';
  const normalized = normalizeState({
    revision: -5,
    settings: { focusMinutes: 999, shortBreakMinutes: 10, longBreakMinutes: 'long', longBreakEvery: 7 },
    timer: { phase: 'short', status: 'paused', durationMs: 600000, remainingMs: 0 },
    cycleCount: 99,
    days: {
      [today]: { focusSessions: 3, focusMs: 1800000 },
      nope: { focusSessions: 9, focusMs: 999 },
      '2026-12-15': { focusSessions: -1, focusMs: 'x' }
    }
  }, T0);
  assert.equal(normalized.revision, 0);
  assert.deepEqual(normalized.settings, { focusMinutes: 25, shortBreakMinutes: 10, longBreakMinutes: 15, longBreakEvery: 7 });
  assert.equal(normalized.cycleCount, 7);
  assert.equal(normalized.timer.phase, 'short');
  assert.equal(normalized.timer.status, 'idle');
  assert.equal(normalized.timer.durationMs, 10 * MIN);
  assert.equal(normalized.timer.remainingMs, 10 * MIN);
  assert.deepEqual(normalized.days, { [today]: { focusSessions: 3, focusMs: 1800000 } });

  const running = normalizeState({
    ...createInitialState(),
    timer: { phase: 'focus', status: 'running', durationMs: 1500000, endsAt: T0 + 1500000, startedAt: T0, runId: 'run-1' }
  }, T0 + 5000);
  assert.equal(running.timer.status, 'running');
  assert.equal(running.timer.endsAt, T0 + 1500000);
  assert.equal(buildState(running, T0 + 5000).timer.remainingMs, 1495000);
  assert.equal(normalizeState({ ...createInitialState(), timer: { phase: 'focus', status: 'running', durationMs: 1500000, endsAt: T0, runId: '' } }, T0).timer.status, 'idle');
});

test('番茄钟：插件接口注册、校验错误与运行控制的 HTTP 往返', async () => {
  const { base, close } = await boot();
  try {
    const listed = await call(base, 'GET', '/api/plugins');
    assert.equal(listed.status, 200);
    const plugin = listed.json.plugins.find((item) => item.id === 'pomodoro-timer');
    assert.ok(plugin);
    assert.equal(plugin.name, '番茄钟');
    assert.equal(plugin.active, true);
    assert.equal(plugin.enabled, true);
    assert.equal(plugin.error, null);
    assert.equal(plugin.capabilities.server, true);
    assert.equal(plugin.capabilities.client, true);
    assert.deepEqual(plugin.capabilities.routes, ['GET /state', 'POST /timer/action', 'PUT /settings']);

    const asset = await call(base, 'GET', plugin.clientUrl);
    assert.equal(asset.status, 200);
    assert.match(asset.text, /ling:pomodoro-timer/);
    assert.match(asset.text, /addPanel/);

    const initial = await call(base, 'GET', '/api/ext/pomodoro-timer/state');
    assert.equal(initial.status, 200);
    assert.equal(initial.json.completed, null);
    assert.equal(initial.json.state.timer.phase, 'focus');
    assert.equal(initial.json.state.timer.status, 'idle');
    assert.equal(initial.json.state.timer.durationMs, 25 * MIN);
    assert.equal(initial.json.state.timer.remainingMs, 25 * MIN);
    assert.equal(initial.json.state.today.date, dayKey(Date.now()));
    assert.equal(initial.json.state.today.focusSessions, 0);
    assert.equal(initial.json.state.days.length, 7);
    assert.deepEqual(initial.json.state.settings, DEFAULT_SETTINGS);

    const badAction = await call(base, 'POST', '/api/ext/pomodoro-timer/timer/action', { action: 'dance' });
    assert.equal(badAction.status, 400);
    assert.equal(badAction.json.error.code, 'INVALID_ACTION');
    assert.equal(typeof badAction.json.error.message, 'string');
    const badPhase = await call(base, 'POST', '/api/ext/pomodoro-timer/timer/action', { action: 'select-phase', phase: 'tea' });
    assert.equal(badPhase.status, 400);
    assert.equal(badPhase.json.error.code, 'INVALID_PHASE');
    const missingRoute = await call(base, 'GET', '/api/ext/pomodoro-timer/unknown');
    assert.equal(missingRoute.status, 404);

    const settings = { focusMinutes: 1, shortBreakMinutes: 1, longBreakMinutes: 1, longBreakEvery: 2 };
    const badSettings = await call(base, 'PUT', '/api/ext/pomodoro-timer/settings', { ...settings, focusMinutes: 0 });
    assert.equal(badSettings.status, 400);
    assert.equal(badSettings.json.error.code, 'VALIDATION_ERROR');
    assert.equal(badSettings.json.error.message, '专注时长必须是 1–180 之间的整数');
    const afterBad = await call(base, 'GET', '/api/ext/pomodoro-timer/state');
    assert.deepEqual(afterBad.json.state.settings, DEFAULT_SETTINGS);

    const saved = await call(base, 'PUT', '/api/ext/pomodoro-timer/settings', settings);
    assert.equal(saved.status, 200);
    assert.equal(saved.json.error, undefined);
    assert.deepEqual(saved.json.state.settings, settings);
    assert.equal(saved.json.state.timer.durationMs, 60 * 1000);
    assert.equal(saved.json.state.timer.remainingMs, 60 * 1000);

    const started = await call(base, 'POST', '/api/ext/pomodoro-timer/timer/action', { action: 'start' });
    assert.equal(started.status, 200);
    assert.equal(started.json.state.timer.status, 'running');
    assert.equal(started.json.state.timer.phase, 'focus');
    assert.equal(typeof started.json.state.timer.runId, 'string');
    assert.ok(started.json.state.timer.endsAt > started.json.state.now);

    const early = await call(base, 'POST', '/api/ext/pomodoro-timer/timer/action', { action: 'finish', runId: started.json.state.timer.runId });
    assert.equal(early.status, 409);
    assert.equal(early.json.error.code, 'TIMER_NOT_FINISHED');
    const denySwitch = await call(base, 'POST', '/api/ext/pomodoro-timer/timer/action', { action: 'select-phase', phase: 'focus' });
    assert.equal(denySwitch.status, 409);
    assert.equal(denySwitch.json.error.code, 'TIMER_RUNNING');

    const paused = await call(base, 'POST', '/api/ext/pomodoro-timer/timer/action', { action: 'pause' });
    assert.equal(paused.status, 200);
    assert.equal(paused.json.state.timer.status, 'paused');
    assert.equal(paused.json.state.timer.endsAt, null);
    assert.ok(paused.json.state.timer.remainingMs > 0 && paused.json.state.timer.remainingMs <= 60 * 1000);
    const finishPaused = await call(base, 'POST', '/api/ext/pomodoro-timer/timer/action', { action: 'finish', runId: started.json.state.timer.runId });
    assert.equal(finishPaused.status, 409);
    assert.equal(finishPaused.json.error.code, 'TIMER_NOT_RUNNING');

    const resumed = await call(base, 'POST', '/api/ext/pomodoro-timer/timer/action', { action: 'resume' });
    assert.equal(resumed.status, 200);
    assert.equal(resumed.json.state.timer.status, 'running');
    const reset = await call(base, 'POST', '/api/ext/pomodoro-timer/timer/action', { action: 'reset' });
    assert.equal(reset.status, 200);
    assert.equal(reset.json.state.timer.status, 'idle');
    assert.equal(reset.json.state.timer.phase, 'focus');
    assert.equal(reset.json.state.timer.durationMs, 60 * 1000);
    assert.equal(reset.json.state.timer.remainingMs, 60 * 1000);
    assert.equal(reset.json.state.timer.endsAt, null);
    assert.equal(reset.json.state.today.focusSessions, 0);
  } finally {
    await close();
  }
});

test('番茄钟：服务重启后到期计时只自动结算一次并保留设置', async () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ling-pomodoro-restart-'));
  const dataDir = path.join(rootDir, 'data');
  const pluginsDir = path.join(rootDir, 'plugins');
  fs.cpSync(path.join(projectRoot, 'plugins'), pluginsDir, { recursive: true });
  const start = async () => {
    const app = await createApplication({ dataDir, pluginsDir, logger: quietLogger, authMode: 'local' });
    const address = await app.listen(0, '127.0.0.1');
    return { app, base: address.url };
  };
  let first = null;
  let second = null;
  try {
    first = await start();
    const settings = { focusMinutes: 1, shortBreakMinutes: 1, longBreakMinutes: 1, longBreakEvery: 2 };
    const saved = await call(first.base, 'PUT', '/api/ext/pomodoro-timer/settings', settings);
    assert.equal(saved.status, 200);
    const started = await call(first.base, 'POST', '/api/ext/pomodoro-timer/timer/action', { action: 'start' });
    assert.equal(started.status, 200);
    const runId = started.json.state.timer.runId;
    assert.equal(typeof runId, 'string');
    await first.app.close();
    first = null;

    const storagePath = path.join(dataDir, 'plugin-data', 'pomodoro-timer.json');
    const raw = JSON.parse(fs.readFileSync(storagePath, 'utf8'));
    assert.deepEqual(raw.state.settings, settings);
    assert.equal(raw.state.timer.status, 'running');
    assert.equal(raw.state.timer.runId, runId);
    const expiredAt = Date.now() - 1500;
    raw.state.timer.endsAt = expiredAt;
    raw.state.timer.remainingMs = 0;
    fs.writeFileSync(storagePath, JSON.stringify(raw, null, 2));

    second = await start();
    const afterRestart = await call(second.base, 'GET', '/api/ext/pomodoro-timer/state');
    assert.equal(afterRestart.status, 200);
    assert.deepEqual(afterRestart.json.completed, {
      phase: 'focus',
      plannedMs: 60 * 1000,
      completedAt: expiredAt,
      nextPhase: 'short'
    });
    assert.equal(afterRestart.json.state.timer.phase, 'short');
    assert.equal(afterRestart.json.state.timer.status, 'idle');
    assert.equal(afterRestart.json.state.timer.endsAt, null);
    assert.equal(afterRestart.json.state.timer.runId, null);
    assert.equal(afterRestart.json.state.timer.durationMs, 60 * 1000);
    assert.equal(afterRestart.json.state.timer.remainingMs, MIN);
    assert.equal(afterRestart.json.state.cycleCount, 1);
    assert.deepEqual(afterRestart.json.state.settings, settings);
    assert.equal(afterRestart.json.state.today.focusSessions, 1);
    assert.equal(afterRestart.json.state.today.focusMs, 60 * 1000);

    const again = await call(second.base, 'GET', '/api/ext/pomodoro-timer/state');
    assert.equal(again.json.completed, null);
    assert.equal(again.json.state.today.focusSessions, 1);
    assert.equal(again.json.state.today.focusMs, 60 * 1000);
    const lateFinish = await call(second.base, 'POST', '/api/ext/pomodoro-timer/timer/action', { action: 'finish', runId });
    assert.equal(lateFinish.status, 200);
    assert.equal(lateFinish.json.alreadyAdvanced, true);
    assert.equal(lateFinish.json.completed, null);
    assert.equal(lateFinish.json.state.today.focusSessions, 1);

    const persisted = JSON.parse(fs.readFileSync(storagePath, 'utf8'));
    assert.equal(persisted.state.timer.status, 'idle');
    assert.equal(persisted.state.timer.phase, 'short');
    assert.deepEqual(persisted.state.settings, settings);
    const recorded = Object.values(persisted.state.days).filter((day) => day.focusSessions === 1 && day.focusMs === 60 * 1000);
    assert.equal(recorded.length, 1);

    const breakStarted = await call(second.base, 'POST', '/api/ext/pomodoro-timer/timer/action', { action: 'start' });
    assert.equal(breakStarted.status, 200);
    assert.equal(breakStarted.json.completed, null);
    const { state } = breakStarted.json;
    assert.equal(state.timer.phase, 'short');
    assert.equal(state.timer.status, 'running');
    assert.equal(state.timer.endsAt, state.now + MIN);
    assert.ok(state.timer.runId);
    assert.notEqual(state.timer.runId, runId);

    const oldFinish = await call(second.base, 'POST', '/api/ext/pomodoro-timer/timer/action', { action: 'finish', runId });
    assert.equal(oldFinish.status, 200);
    assert.equal(oldFinish.json.alreadyAdvanced, true);
    assert.equal(oldFinish.json.completed, null);
    assert.equal(oldFinish.json.state.timer.runId, state.timer.runId);
    assert.equal(oldFinish.json.state.timer.endsAt, state.timer.endsAt);
    assert.equal(oldFinish.json.state.today.focusSessions, 1);
  } finally {
    if (first) await first.app.close().catch(() => {});
    if (second) await second.app.close().catch(() => {});
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
});
