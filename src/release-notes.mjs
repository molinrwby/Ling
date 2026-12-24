import path from 'node:path';
import { atomicWriteJson, readJson } from './util.mjs';
import { conflictError, unauthorizedError, validationError } from './errors.mjs';

const route = '/api/release-notes';
const stableVersion = /^(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})$/;
const isVersion = (v) => typeof v === 'string' && stableVersion.test(v);
const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

function compareVersions(a, b) {
  const aa = a.split('.').map(Number);
  const bb = b.split('.').map(Number);
  return aa[0] - bb[0] || aa[1] - bb[1] || aa[2] - bb[2];
}

function text(value, max, label) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error(`正式发布记录的${label}无效`);
  return value.trim();
}

function isPublishTime(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false;
  const time = new Date(value);
  return Number.isFinite(+time) && time.toISOString() === value;
}

export function readOfficialNotes(file, appVersion, now = Date.now()) {
  const manifest = readJson(file, '正式发布记录', { schemaVersion: 1, releases: [] });
  if (manifest?.schemaVersion !== 1 || !Array.isArray(manifest.releases)) throw new Error('正式发布记录格式无效');
  if (!isVersion(appVersion)) return [];

  const releases = [];
  const versions = new Set();
  for (const entry of manifest.releases) {
    // A draft/candidate is not a published record even when its display version is numeric.
    if (entry?.status !== 'published') continue;
    if (!isVersion(entry.version) || !isPublishTime(entry.publishedAt)) throw new Error('正式发布版本或发布时间无效');
    if (compareVersions(entry.version, appVersion) > 0 || +new Date(entry.publishedAt) > now) continue;
    if (versions.has(entry.version)) throw new Error('正式发布版本重复');
    versions.add(entry.version);
    if (!Array.isArray(entry.changes) || !entry.changes.length || entry.changes.length > 30) throw new Error('正式发布记录的更新条目无效');
    releases.push({
      version: entry.version,
      publishedAt: entry.publishedAt,
      title: text(entry.title, 100, '标题'),
      changes: entry.changes.map((item) => ({ title: text(item?.title, 100, '条目标题'), description: text(item?.description, 1500, '正文') })),
    });
  }
  return releases.sort((a, b) => compareVersions(b.version, a.version));
}

export function createReleaseNotes({ dataDir, appVersion, notesFile = path.join(dataDir, 'release-notes.json'), now = Date.now }) {
  const confirmationsFile = path.join(dataDir, 'release-notes-confirmations.json');
  const bundled = new URL('./official-release-notes.json', import.meta.url);
  function readReleases() {
    const time = now();
    const releases = new Map(readOfficialNotes(notesFile, appVersion, time).map(entry => [entry.version, entry]));
    for (const entry of readOfficialNotes(bundled, appVersion, time)) releases.set(entry.version, entry);
    return [...releases.values()].sort((a, b) => compareVersions(b.version, a.version));
  }
  function readConfirmations() {
    const state = readJson(confirmationsFile, '发布记录确认', { schemaVersion: 1, accounts: {} });
    if (state?.schemaVersion !== 1 || !isObject(state.accounts) || !Object.values(state.accounts).every(isVersion)) throw new Error('发布记录确认格式无效');
    return new Map(Object.entries(state.accounts));
  }
  function identify(accountId) {
    if (typeof accountId !== 'string' || !accountId) throw unauthorizedError();
  }
  return {
    history(accountId) {
      identify(accountId);
      return { accountId, releases: readReleases() };
    },
    unread(accountId) {
      identify(accountId);
      const releases = readReleases();
      const lastConfirmedVersion = readConfirmations().get(accountId) || null;
      const unread = lastConfirmedVersion
        ? releases.filter(({ version }) => compareVersions(version, lastConfirmedVersion) > 0)
        : releases.slice(0, 1);
      return { accountId, lastConfirmedVersion, releases: unread };
    },
    confirm(accountId, request) {
      identify(accountId);
      // The account echoed from GET guards against a cookie changing mid-dialog. It is never a target identifier.
      if (request?.accountId !== accountId) throw conflictError('登录账号已切换，请重新打开更新公告');
      const version = request?.version;
      if (!isVersion(version) || !readReleases().some((entry) => entry.version === version)) throw validationError('只能确认当前可见的正式发布版本');
      const accounts = readConfirmations();
      const confirmed = accounts.get(accountId);
      if (confirmed && compareVersions(confirmed, version) >= 0) return { lastConfirmedVersion: confirmed };
      accounts.set(accountId, version);
      atomicWriteJson(confirmationsFile, { schemaVersion: 1, accounts: Object.fromEntries(accounts) });
      return { lastConfirmedVersion: version };
    },
  };
}

// Called after application-level origin, no-store and session checks.
export async function handleReleaseNotesApi({ apiPath, method, req, res, actor, releaseNotes, readJsonBody, sendJson, methodNotAllowed }) {
  if (![route, `${route}/unread`, `${route}/confirm`].includes(apiPath)) return false;
  if (!actor?.id) throw unauthorizedError();
  if (apiPath === `${route}/confirm`) {
    if (method !== 'POST') throw methodNotAllowed('POST');
    sendJson(res, 200, releaseNotes.confirm(actor.id, await readJsonBody(req)));
  } else {
    if (method !== 'GET') throw methodNotAllowed('GET');
    sendJson(res, 200, apiPath === route ? releaseNotes.history(actor.id) : releaseNotes.unread(actor.id));
  }
  return true;
}
