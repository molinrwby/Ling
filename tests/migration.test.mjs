import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store, LIBRARY_VERSION, backupBeforeMigration } from '../src/store.mjs';

function legacyFixture(root, { chapters = 2 } = {}) {
  const dataDir = path.join(root, 'data');
  const chaptersDir = path.join(dataDir, 'chapters');
  fs.mkdirSync(chaptersDir, { recursive: true });
  const ids = [];
  const rawChapters = new Map();
  for (let i = 0; i < chapters; i += 1) {
    const id = `legacy-${String(i).padStart(3, '0')}`;
    ids.push(id);
    const raw = { id, bookId: 'legacy-book', title: `旧章 ${i + 1}`, content: `旧正文 ${i}：**仍按 Markdown 保存**`, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z' };
    rawChapters.set(id, raw);
    fs.writeFileSync(path.join(chaptersDir, `${id}.json`), JSON.stringify(raw, null, 2));
  }
  const legacy = { version: 1, books: [{ id: 'legacy-book', title: '旧书房', author: '旧作者', description: 'v1 迁移样例', chapterIds: ids, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z' }], meta: { createdAt: '2026-01-01T00:00:00.000Z' } };
  const rawLibrary = `${JSON.stringify(legacy, null, 2)}\n`;
  fs.writeFileSync(path.join(dataDir, 'library.json'), rawLibrary);
  return { dataDir, legacy, rawLibrary, rawChapters, ids };
}

test('v1 书库升级前强制快照：清单校验、完整旧库保留、迁移结果可追溯且不重复迁移', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ling-migrate-guard-'));
  try {
    const fx = legacyFixture(root);
    const dataDir = fx.dataDir;
    const extras = {
      'history/legacy-000.json': '[{"id":"old-snapshot"}]\n',
      'collab/legacy-000.bin': Buffer.from([0, 1, 2, 255]),
      'plugin-data/inspiration-inbox/user.json': '{"notes":["迁移前便签"]}\n',
      'plugin-history/archive.json': '{"archived":true}\n',
      'plugin-config.json': '{"enabled":["inspiration-inbox"]}\n',
      'plugin-lifecycle.json': '{"uninstalled":[]}\n',
      'auth.json': '{"users":[]}\n',
      'app-settings.json': '{"registrationEnabled":false}\n',
      'accounts.json': '{"legacyAccounts":true}\n'
    };
    for (const [relative, value] of Object.entries(extras)) {
      const file = path.join(dataDir, ...relative.split('/'));
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, value);
    }
    const store = new Store(dataDir).init();
    assert.equal(store.library.version, LIBRARY_VERSION);
    assert.equal(store.library.meta.migratedFromVersion, 1);
    assert.ok(Date.parse(store.library.meta.migratedAt) > 0);
    assert.match(store.library.meta.migrationBackup, /^migrations-backup\/v1-library-/);
    const backupDir = path.join(dataDir, ...store.library.meta.migrationBackup.split('/'));
    assert.equal(fs.readFileSync(path.join(backupDir, 'library.json'), 'utf8'), fx.rawLibrary, '备份中的旧索引应与原始字节完全一致');
    for (const [id, raw] of fx.rawChapters) assert.deepEqual(JSON.parse(fs.readFileSync(path.join(backupDir, 'chapters', `${id}.json`), 'utf8')), raw);
    for (const [relative, value] of Object.entries(extras)) {
      assert.deepEqual(fs.readFileSync(path.join(backupDir, ...relative.split('/'))), Buffer.isBuffer(value) ? value : Buffer.from(value), `应备份 ${relative}`);
    }
    const manifest = JSON.parse(fs.readFileSync(path.join(backupDir, 'manifest.json'), 'utf8'));
    assert.equal(manifest.format, 'ling-migration-backup');
    assert.equal(manifest.version, 1);
    assert.equal(manifest.label, 'v1-library');
    assert.equal(manifest.fileCount, 1 + fx.ids.length + Object.keys(extras).length);
    assert.ok(manifest.totalBytes > fx.rawLibrary.length);
    assert.ok(manifest.items.some((item) => item.name === 'chapters' && item.files === fx.ids.length));
    assert.ok(manifest.items.some((item) => item.name === 'plugin-history' && item.files === 1));
    assert.ok(!manifest.items.some((item) => item.name === 'migrations-backup' || item.name === 'backups'), '备份不应递归包含历史备份目录');

    // 当前库被升级为 v2，章节补全可安全读取的默认字段，正文一字不改。
    assert.deepEqual(store.library.books[0].members, []);
    assert.deepEqual(store.library.books[0].volumes, []);
    assert.equal(store.library.books[0].ownerId, null);
    assert.equal(store.library.books[0].defaultDocType, 'markdown');
    assert.deepEqual(store.library.books[0].outline, { summary: '', cards: [] });
    assert.deepEqual(store.library.trash, { chapters: [] });
    for (const [id, raw] of fx.rawChapters) {
      const migrated = JSON.parse(fs.readFileSync(path.join(dataDir, 'chapters', `${id}.json`), 'utf8'));
      assert.equal(migrated.content, raw.content);
      assert.equal(migrated.docType, 'markdown');
      assert.equal(migrated.html, '');
      assert.deepEqual(migrated.tags, []);
      assert.equal(migrated.volumeId, null);
    }
    // 已升级书库再次启动不再迁移，也不生成多余快照。
    const backupsBefore = fs.readdirSync(path.join(dataDir, 'migrations-backup')).filter((name) => !name.startsWith('.'));
    const again = new Store(dataDir).init();
    assert.equal(again.library.version, 2);
    assert.equal(again.library.meta.migrationBackup, store.library.meta.migrationBackup);
    assert.deepEqual(fs.readdirSync(path.join(dataDir, 'migrations-backup')).filter((name) => !name.startsWith('.')), backupsBefore);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('迁移前备份失败必须硬中止：原始 v1 索引与章节不得被改写，临时目录被清理', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ling-migrate-fail-'));
  try {
    const fx = legacyFixture(root, { chapters: 3 });
    // 让备份目录的父级路径被一个普通文件占用，mkdir 必然失败，验证迁移不会“先改后备份”。
    fs.writeFileSync(path.join(fx.dataDir, 'migrations-backup'), 'occupied');
    assert.throws(() => new Store(fx.dataDir).init(), /迁移前备份失败，已中止迁移以保护原数据/);
    assert.equal(fs.readFileSync(path.join(fx.dataDir, 'library.json'), 'utf8'), fx.rawLibrary, '失败后原始索引字节不变');
    for (const [id, raw] of fx.rawChapters) assert.deepEqual(JSON.parse(fs.readFileSync(path.join(fx.dataDir, 'chapters', `${id}.json`), 'utf8')), raw, '失败后章节不应被部分升级');
    assert.equal(fs.readFileSync(path.join(fx.dataDir, 'migrations-backup'), 'utf8'), 'occupied', '失败时不能破坏占用路径');
    assert.equal(backupBeforeMigration instanceof Function, true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('旧大书库迁移演练：千余文件/章节快照完整，升级耗时与结果在合理范围', { timeout: 30000 }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ling-migrate-large-'));
  try {
    const chapterCount = 360;
    const fx = legacyFixture(root, { chapters: chapterCount });
    // 给旧章节增加富文本历史/协作/插件数据，模拟真实部署的混合目录。
    fs.mkdirSync(path.join(fx.dataDir, 'history'), { recursive: true });
    for (let i = 0; i < 60; i += 1) {
      fs.writeFileSync(path.join(fx.dataDir, 'history', `h-${i}.json`), JSON.stringify([{ id: `snap-${i}`, content: '旧历史'.repeat(200) }]));
      fs.mkdirSync(path.join(fx.dataDir, 'plugin-data', 'daily-goal'), { recursive: true });
      fs.writeFileSync(path.join(fx.dataDir, 'plugin-data', 'daily-goal', `entry-${i}.json`), JSON.stringify({ day: i, count: i * 13 }));
    }
    const started = performance.now();
    const store = new Store(fx.dataDir).init();
    const elapsed = Math.round(performance.now() - started);
    const backupDir = path.join(fx.dataDir, ...store.library.meta.migrationBackup.split('/'));
    const manifest = JSON.parse(fs.readFileSync(path.join(backupDir, 'manifest.json'), 'utf8'));
    assert.equal(store.library.books[0].chapterIds.length, chapterCount);
    assert.equal(manifest.items.find((item) => item.name === 'chapters').files, chapterCount);
    assert.equal(manifest.fileCount, 1 + chapterCount + 60 + 60);
    assert.equal(fs.readdirSync(path.join(backupDir, 'chapters')).length, chapterCount);
    for (const id of fx.ids) assert.equal(JSON.parse(fs.readFileSync(path.join(fx.dataDir, 'chapters', `${id}.json`), 'utf8')).docType, 'markdown');
    assert.ok(elapsed < 25000, `应远低于测试超时（实际 ${elapsed}ms）`);
    // 迁移后的存储可重新打开并无损读取章节。
    const reopened = new Store(fx.dataDir).init();
    assert.equal(reopened.library.books[0].title, '旧书房');
    assert.equal(reopened.getChapter('legacy-000').content.includes('**仍按 Markdown 保存**'), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
