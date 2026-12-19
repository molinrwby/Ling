import path from 'node:path';
import { atomicWriteJson, nowIso, readJson } from './util.mjs';

export function revisionExcerpt(before, after, limit = 1000) {
  let start = 0;
  const shortest = Math.min(before.length, after.length);
  while (start < shortest && before[start] === after[start]) start++;
  let tail = 0;
  while (tail < shortest - start && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
  const clip = text => {
    const end = text.length - tail;
    return text.slice(start, Math.min(end, start + limit)) + (end - start > limit ? '…' : '');
  };
  return { line: 1 + (before.slice(0, start).match(/\n/g)?.length || 0), before: clip(before), after: clip(after) };
}

export function createChapterRevisions(dataDir) {
  const fileFor = id => path.join(dataDir, 'chapter-revisions', `${id}.json`);
  const list = id => /^[\w-]{1,120}$/.test(id) ? readJson(fileFor(id), '章节修订', []) : [];
  function record(before, after, actorId) {
    if (!/^[\w-]{1,120}$/.test(after.id) || before.content === after.content) return;
    const rows = list(after.id);
    rows.unshift({ rev: after.rev, createdAt: nowIso(), actorId: actorId || null,
      ...revisionExcerpt(before.content || '', after.content || '') });
    atomicWriteJson(fileFor(after.id), rows.slice(0, 100));
  }
  return { record, list };
}
