import path from 'node:path';
import { atomicWriteJson, nowIso, readJson } from './util.mjs';

const events = new Set([
  'book.created', 'book.deleted', 'book.restored', 'book.purged',
  'book.plugin-access.updated',
  'chapter.created', 'chapter.deleted', 'chapter.restored', 'chapter.purged',
  'chapter.restored-version', 'chapter.converted', 'member.added', 'member.updated',
  'member.removed', 'book.transferred', 'member.left', 'backup.restored', 'share.created', 'share.revoked'
]);

export function createOperationLog(dataDir, logger) {
  const file = path.join(dataDir, 'operation-log.json');
  const read = () => readJson(file, '操作日志', []);
  const safeId = value => typeof value === 'string' && /^[\w-]{1,120}$/.test(value) ? value : null;
  return {
    record(event, payload) {
      if (!events.has(event)) return;
      try {
        const entries = read();
        const row = { event, at: nowIso(), actorId: safeId(payload.actorId),
          bookId: safeId(payload.bookId ?? payload.book?.id), chapterId: safeId(payload.chapterId ?? payload.chapter?.id) };
        if (event === 'book.transferred' && Array.isArray(payload.bookIds)) Object.assign(row, {
          bookIds: payload.bookIds.map(safeId).filter(Boolean), sourceUserId: safeId(payload.sourceUserId),
          targetUserId: safeId(payload.targetUserId), reason: typeof payload.reason === 'string' ? payload.reason.slice(0, 160) : null
        });
        entries.unshift(row);
        atomicWriteJson(file, entries.slice(0, 1000));
      } catch (error) { logger.error(`[翎] 操作日志写入失败：${error.message}`); }
    },
    list(event) { return read().filter(row => !event || row.event === event).slice(0, 100); }
  };
}
