import path from 'node:path';
import { createRequire } from 'node:module';

function validMeta(meta, id) {
  return meta?.id === id && typeof meta.bookId === 'string' && typeof meta.title === 'string' &&
    Number.isSafeInteger(meta.wordCount) && meta.wordCount >= 0 &&
    Number.isSafeInteger(meta.rev) && meta.rev >= 0 &&
    (meta.volumeId === null || typeof meta.volumeId === 'string') &&
    Array.isArray(meta.tags) && meta.tags.every(tag => typeof tag === 'string') &&
    ['plain', 'markdown', 'rich'].includes(meta.docType) &&
    typeof meta.createdAt === 'string' && typeof meta.updatedAt === 'string';
}

// Disposable desktop catalogue. Never make a successful manuscript write
// depend on SQLite, nor treat a stale index as a backup of the manuscript.
export function openDesktopIndex(dataDir, logger = console) {
  let db;
  function disable(error) {
    try { db?.close(); } catch { /* retain the original diagnostic */ }
    db = null;
    if (error) logger.warn?.(`桌面目录索引不可用，改用书稿文件：${error.message}`);
  }
  try {
    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
    db = new DatabaseSync(path.join(dataDir, 'catalog.sqlite'));
    // This cache must never make a synchronous manuscript request wait for
    // another SQLite connection to release a lock.
    db.exec(`PRAGMA busy_timeout=0;
      PRAGMA secure_delete=ON;
      CREATE TABLE IF NOT EXISTS chapter_meta_v1(id TEXT PRIMARY KEY, stamp TEXT NOT NULL, meta TEXT NOT NULL)`);
    const get = db.prepare('SELECT meta FROM chapter_meta_v1 WHERE id=? AND stamp=?');
    const put = db.prepare('INSERT OR REPLACE INTO chapter_meta_v1 VALUES(?,?,?)');
    const remove = db.prepare('DELETE FROM chapter_meta_v1 WHERE id=?');
    return {
      lookup(id, stamp, read) {
        if (!db) return read();
        try {
          const row = get.get(id, stamp);
          if (row) {
            // A single malformed row should be rebuilt rather than disabling
            // the entire index for this session.
            let meta;
            try { meta = JSON.parse(row.meta); } catch { /* cache miss */ }
            if (validMeta(meta, id)) return meta;
          }
        } catch (error) { disable(error); }
        const meta = read();
        try { if (db) put.run(id, stamp, JSON.stringify(meta)); } catch (error) { disable(error); }
        return meta;
      },
      forget(id) { try { if (db) remove.run(id); } catch (error) { disable(error); } },
      clear() { try { db?.exec('DELETE FROM chapter_meta_v1'); } catch (error) { disable(error); } },
      close() { disable(); }
    };
  } catch (error) { disable(error); return null; }
}
