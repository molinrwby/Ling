import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { BackupService } from '../src/backup.mjs';
import { Store } from '../src/store.mjs';
import { createApplication } from '../src/application.mjs';

const quietLogger = { error() {}, warn() {}, log() {}, info() {} };
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(predicate, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await delay(15);
  }
  throw new Error('等待条件超时');
}
const autos = (service) => service.listBackups().filter((item) => item.kind === 'auto');

test('备份预检：仅书主可用，校验成功和失败都不替换书稿或新增快照', async () => {
  const { root, dataDir } = tempData('ling-backup-verify-');
  let app;
  try {
    app = await createApplication({ dataDir, authMode: 'multi', pluginsDir: path.join(root, 'plugins'), logger: quietLogger, backupIntervalMs: 0 });
    const { url } = await app.listen(0, '127.0.0.1');
    const request = (route, body, cookie) => fetch(`${url}/api/${route}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
      body: JSON.stringify(body), signal: AbortSignal.timeout(5000)
    });
    const password = 'Verify-test-2026!';
    const owner = await request('auth/register', { username: 'verify_owner', password });
    assert.equal(owner.status, 201);
    const ownerCookie = owner.headers.get('set-cookie').split(';')[0];
    const inviteResponse = await request('auth/invites', { role: 'member', maxUses: 1, expiresInHours: 1 }, ownerCookie);
    assert.equal(inviteResponse.status, 201);
    const { invite } = await inviteResponse.json();
    const member = await request('auth/register', { username: 'verify_member', password, inviteCode: invite.code });
    assert.equal(member.status, 201);
    const memberCookie = member.headers.get('set-cookie').split(';')[0];
    const created = await request('backups', {}, ownerCookie);
    assert.equal(created.status, 201);
    const { backup } = await created.json();
    const verify = `backups/${backup.id}/verify`;
    const chapterPath = path.join(dataDir, 'chapters', 'c1.json');
    app.store.updateChapter('c1', { content: '备份后写下的正文' });
    const original = fs.readFileSync(chapterPath);
    const indexPath = path.join(app.backup.dir, 'index.json');
    const index = fs.readFileSync(indexPath);
    assert.equal((await request(verify, {})).status, 401);
    assert.equal((await request(verify, {}, memberCookie)).status, 403);
    const valid = await request(verify, {}, ownerCookie);
    assert.equal(valid.status, 200);
    const checked = await valid.json();
    assert.deepEqual(Object.keys(checked).sort(), ['fileCount', 'ok', 'verified']);
    assert.equal(checked.verified.id, backup.id);
    assert.ok(checked.fileCount > 0);
    const record = app.backup.index.backups.find(item => item.id === backup.id);
    const archivePath = path.join(app.backup.dir, record.filename);
    const archive = JSON.parse(fs.readFileSync(archivePath, 'utf8'));
    delete archive.files['chapters/c1.json'];
    fs.writeFileSync(archivePath, JSON.stringify(archive));
    const invalid = await request(verify, {}, ownerCookie);
    assert.equal(invalid.status, 500);
    assert.equal((await invalid.json()).error.code, 'BACKUP_CORRUPTED');
    assert.deepEqual(fs.readFileSync(chapterPath), original);
    assert.deepEqual(fs.readFileSync(indexPath), index);
    assert.equal(app.backup.listBackups().length, 1);
  } finally {
    await app?.close();
    if (path.dirname(root) === path.resolve(os.tmpdir()) && path.basename(root).startsWith('ling-backup-verify-')) {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
});

test('恢复时进程突然退出：真实替换流程留下原索引，重启拒绝初始化', () => {
  const { root, dataDir } = tempData('ling-restore-process-exit-');
  const run = (code, ...args) => spawnSync(process.execPath, ['--input-type=module', '-e', code, dataDir, ...args], {
    encoding: 'utf8', timeout: 10000, windowsHide: true
  });
  try {
    const store = new Store(dataDir).init();
    const service = new BackupService({ store, core: null, logger: quietLogger, intervalMs: 0 }).init();
    const backup = service.createBackup();
    store.updateChapter('c1', { content: '备份后写的原稿' });
    const originalIndex = fs.readFileSync(store.libraryPath);
    const crash = run(`
      import fs from 'node:fs';
      import path from 'node:path';
      import { BackupService } from ${JSON.stringify(new URL('../src/backup.mjs', import.meta.url).href)};
      import { Store } from ${JSON.stringify(new URL('../src/store.mjs', import.meta.url).href)};
      const [dataDir, id] = process.argv.slice(1);
      const store = new Store(dataDir).init();
      const service = new BackupService({ store, core: null, intervalMs: 0 }).init();
      const rename = fs.renameSync;
      fs.renameSync = (from, to) => {
        rename(from, to);
        if (from === store.libraryPath && path.basename(path.dirname(to)) === 'previous') process.exit(42);
      };
      await service.restoreBackup(id);
    `, backup.id);
    assert.ifError(crash.error);
    assert.equal(crash.status, 42, crash.stderr);
    assert.equal(fs.existsSync(store.libraryPath), false);
    const stages = fs.readdirSync(dataDir).filter(name => name.startsWith('.restore-'));
    assert.equal(stages.length, 1);
    const stage = path.join(dataDir, stages[0]);
    const marker = JSON.parse(fs.readFileSync(path.join(stage, 'swap-pending'), 'utf8'));
    const backupIndex = JSON.parse(fs.readFileSync(path.join(dataDir, 'backups', 'index.json'), 'utf8'));
    const safety = backupIndex.backups.find(item => item.id === marker.safetyBackupId);
    assert.equal(safety?.kind, 'pre-restore');
    const archive = JSON.parse(fs.readFileSync(path.join(dataDir, 'backups', safety.filename), 'utf8'));
    assert.equal(JSON.parse(Buffer.from(archive.files['chapters/c1.json'], 'base64')).content, '备份后写的原稿');
    assert.deepEqual(fs.readFileSync(path.join(stage, 'previous', 'library.json')), originalIndex);
    const restart = run(`
      import { createApplication } from ${JSON.stringify(new URL('../src/application.mjs', import.meta.url).href)};
      try {
        const app = await createApplication({ dataDir: process.argv[1], backupIntervalMs: 0 });
        await app.close();
        process.exitCode = 2;
      } catch (error) {
        console.error(error.code, error.message);
        process.exitCode = 1;
      }
    `);
    assert.ifError(restart.error);
    assert.equal(restart.status, 1, restart.stderr);
    assert.match(restart.stderr, /BACKUP_RESTORE_INTERRUPTED/);
    assert.ok(restart.stderr.includes(`恢复前备份编号：${safety.id}`));
    assert.equal(fs.existsSync(store.libraryPath), false);
    assert.equal(fs.existsSync(path.join(dataDir, 'auth.json')), false);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, 'chapters', 'c1.json'), 'utf8')).content, '备份后写的原稿');
  } finally {
    if (path.dirname(root) === path.resolve(os.tmpdir()) && path.basename(root).startsWith('ling-restore-process-exit-')) {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
});

test('恢复替换中断：重启不初始化空书库，也不清理保留的原始文件', async () => {
  const { root, dataDir } = tempData('ling-restore-interrupted-');
  try {
    const stage = path.join(dataDir, '.restore-test');
    const previous = path.join(stage, 'previous');
    const library = path.join(dataDir, 'library.json');
    const saved = fs.readFileSync(library);
    fs.mkdirSync(previous, { recursive: true });
    fs.renameSync(library, path.join(previous, 'library.json'));
    fs.writeFileSync(path.join(stage, 'swap-pending'), '1');
    await assert.rejects(createApplication({ dataDir, logger: quietLogger, backupIntervalMs: 0 }), {
      code: 'BACKUP_RESTORE_INTERRUPTED'
    });
    assert.equal(fs.existsSync(library), false);
    assert.equal(fs.existsSync(path.join(dataDir, 'auth.json')), false);
    assert.deepEqual(fs.readFileSync(path.join(previous, 'library.json')), saved);
    fs.renameSync(path.join(previous, 'library.json'), library);
    fs.unlinkSync(path.join(stage, 'swap-pending'));
    // A staging directory without a pending swap is not itself a startup error.
    const app = await createApplication({ dataDir, logger: quietLogger, backupIntervalMs: 0 });
    try { assert.equal(app.store.getChapter('c1').content, '初始正文'); }
    finally { await app.close(); }
  } finally {
    if (path.dirname(root) === path.resolve(os.tmpdir()) && path.basename(root).startsWith('ling-restore-interrupted-')) {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
});

test('整库恢复：暂存写入失败不改原稿，替换中途失败回退已移动文件', async () => {
  const { root, dataDir } = tempData('ling-restore-write-');
  try {
    const store = new Store(dataDir).init();
    const service = new BackupService({ store, core: null, logger: quietLogger, intervalMs: 0 }).init();
    const backup = service.createBackup();
    const chapterPath = path.join(dataDir, 'chapters', 'c1.json');
    store.updateChapter('c1', { content: '备份之后写下的正文' });
    const originals = [store.libraryPath, chapterPath].map(file => [file, fs.readFileSync(file)]);
    const originalWrite = fs.writeFileSync;
    const originalRename = fs.renameSync;
    const originalRemove = fs.rmSync;
    for (const phase of ['stage', 'swap', 'swap-cleanup']) {
      let injected = false;
      try {
        fs.writeFileSync = (file, ...args) => {
          if (phase === 'stage' && String(file).startsWith(path.join(dataDir, '.restore-'))) {
            injected = true;
            throw new Error('simulated staging failure');
          }
          return originalWrite(file, ...args);
        };
        fs.renameSync = (from, to) => {
          if (phase !== 'stage' && !injected && to === path.join(dataDir, 'chapters') &&
              from.startsWith(path.join(dataDir, '.restore-')) && path.basename(path.dirname(from)) === 'incoming') {
            injected = true;
            throw new Error('simulated replacement failure');
          }
          return originalRename(from, to);
        };
        fs.rmSync = (file, ...args) => {
          if (phase === 'swap-cleanup' && String(file).startsWith(path.join(dataDir, '.restore-'))) {
            throw new Error('simulated staging cleanup failure');
          }
          return originalRemove(file, ...args);
        };
        await assert.rejects(service.restoreBackup(backup.id), /simulated (staging|replacement) failure/);
      } finally {
        fs.writeFileSync = originalWrite;
        fs.renameSync = originalRename;
        fs.rmSync = originalRemove;
      }
      assert.ok(injected);
      for (const [file, bytes] of originals) assert.deepEqual(fs.readFileSync(file), bytes);
      const stages = fs.readdirSync(dataDir).filter(name => name.startsWith('.restore-'));
      assert.equal(stages.length, phase === 'swap-cleanup' ? 1 : 0);
      if (phase === 'swap-cleanup') {
        assert.equal(fs.existsSync(path.join(dataDir, stages[0], 'swap-pending')), false);
        const reopened = await createApplication({ dataDir, authMode: 'local', logger: quietLogger, backupIntervalMs: 0 });
        try { assert.equal(reopened.store.getChapter('c1').content, '备份之后写下的正文'); }
        finally { await reopened.close(); }
      }
    }
    assert.equal((await service.restoreBackup(backup.id)).ok, true);
    assert.equal(store.getChapter('c1').content, '初始正文');
  } finally {
    if (path.dirname(root) === path.resolve(os.tmpdir()) && path.basename(root).startsWith('ling-restore-write-')) {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
});

test('桌面整库恢复拒绝切换账号模式，原书稿、账号和备份索引不变', async () => {
  const local = tempData('ling-restore-local-');
  const multi = tempData('ling-restore-multi-');
  const open = (dataDir) => {
    const store = new Store(dataDir).init();
    return new BackupService({ store, core: null, logger: quietLogger, intervalMs: 0 }).init();
  };
  try {
    fs.writeFileSync(path.join(multi.dataDir, 'auth.json'), JSON.stringify({ version: 1, users: [], invites: [], sessions: [] }));
    const localService = open(local.dataDir);
    const multiService = open(multi.dataDir);
    const localBackup = localService.createBackup();
    const multiBackup = multiService.createBackup();
    for (const [source, target, backup, mode] of [
      [multiService, localService, multiBackup, 'local'],
      [localService, multiService, localBackup, 'multi']
    ]) {
      const item = source.index.backups.find(entry => entry.id === backup.id);
      fs.copyFileSync(path.join(source.dir, item.filename), path.join(target.dir, item.filename));
      target.index.backups.push({ ...item });
      const files = ['library.json', 'chapters/c1.json', ...(mode === 'multi' ? ['auth.json'] : [])];
      const before = files.map(name => fs.readFileSync(path.join(target.store.dataDir, name)));
      const count = target.listBackups().length;
      await assert.rejects(target.restoreBackup(backup.id, { desktopAuthMode: mode }), {
        code: 'BACKUP_AUTH_MODE_MISMATCH', status: 409
      });
      assert.deepEqual(files.map(name => fs.readFileSync(path.join(target.store.dataDir, name))), before);
      assert.equal(target.listBackups().length, count);
      assert.equal(fs.existsSync(path.join(target.store.dataDir, 'auth.json')), mode === 'multi');
    }
    assert.equal((await localService.restoreBackup(localBackup.id, { desktopAuthMode: 'local' })).ok, true);
    assert.equal((await multiService.restoreBackup(multiBackup.id, { desktopAuthMode: 'multi' })).ok, true);
  } finally {
    for (const { root } of [local, multi]) fs.rmSync(root, { recursive: true, force: true });
  }
});

function tempData(prefix) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const dataDir = path.join(root, 'data');
  fs.mkdirSync(path.join(dataDir, 'chapters'), { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'library.json'), JSON.stringify({ version: 2, books: [{ id: 'book-1', chapterIds: ['c1'], title: '书稿' }], trash: { chapters: [] }, meta: {} }));
  fs.writeFileSync(path.join(dataDir, 'chapters', 'c1.json'), JSON.stringify({ id: 'c1', title: '第一章', content: '初始正文', docType: 'markdown' }));
  return { root, dataDir };
}

test('定时备份：内容去重、仅保留最近 N 份、失败可恢复且关闭后不再运行', { timeout: 15000 }, async () => {
  const { root, dataDir } = tempData('ling-backup-auto-');
  const service = new BackupService({ store: { dataDir }, logger: quietLogger, intervalMs: 35, initialDelayMs: 10, keepAuto: 2 }).init();
  assert.equal(service.timer, null);
  try {
    service.start();
    assert.ok(service.timer, '应启动周期定时器');
    assert.ok(Date.parse(service.nextAutoAt) > Date.now() - 5, '应公布下一次自动备份时间');
    await waitFor(() => autos(service).length >= 1);
    const firstIds = autos(service).map((item) => item.id);
    const firstAt = service.lastAutoAt;
    assert.equal(autos(service).length, 1);
    assert.equal(autos(service)[0].signature.length, 40);
    assert.ok(Date.parse(firstAt) > 0);

    // 连续多个周期内容未变化：全部跳过，不堆积重复备份。
    await delay(120);
    assert.equal(autos(service).length, 1);
    assert.equal(service.lastAutoAt, firstAt);
    assert.equal(service.lastError, null);

    // 书稿变化产生新备份；超过保留份数时只淘汰最旧的 auto，手动备份不受影响。
    const manual = service.createBackup({ kind: 'manual', reason: '保留检查' });
    fs.writeFileSync(path.join(dataDir, 'chapters', 'c1.json'), JSON.stringify({ id: 'c1', title: '第一章', content: '第二版正文', docType: 'markdown' }));
    await waitFor(() => autos(service).length >= 2);
    assert.equal(autos(service).length, 2, '在保留上限内应先保留第一份自动备份');
    assert.ok(autos(service).some((item) => item.id === firstIds[0]));
    const secondIds = autos(service).map((item) => item.id);
    // 再变化一次产生第 3 份 auto，此时才应淘汰最旧一份，并保留手动备份。
    fs.writeFileSync(path.join(dataDir, 'chapters', 'c1.json'), JSON.stringify({ id: 'c1', title: '第一章', content: '第三版正文', docType: 'markdown' }));
    await waitFor(() => autos(service).length === 2 && autos(service).some((item) => !secondIds.includes(item.id)));
    assert.equal(autos(service).length, 2);
    assert.equal(autos(service).some((item) => item.id === firstIds[0]), false);
    assert.ok(service.listBackups().some((item) => item.id === manual.id && item.kind === 'manual'));
    const lastGood = service.lastAutoAt;

    // 写入失败时记录 lastError 且不破坏已有备份，下一次成功自动清除错误。
    const realCreate = service.createBackup.bind(service);
    service.createBackup = () => { throw new Error('模拟磁盘已满'); };
    fs.writeFileSync(path.join(dataDir, 'chapters', 'c1.json'), JSON.stringify({ id: 'c1', title: '第一章', content: '第四版正文', docType: 'markdown' }));
    await assert.rejects(() => service.runAutoBackup({ force: true }), /模拟磁盘已满/);
    assert.equal(service.lastError, '模拟磁盘已满');
    assert.equal(service.lastAutoAt, lastGood);
    assert.equal(autos(service).length, 2);
    service.createBackup = realCreate;
    const recovered = await service.runAutoBackup();
    assert.equal(recovered.skipped, false);
    assert.equal(service.lastError, null);
    assert.equal(autos(service).length, 2);

    service.close();
    const countAfterClose = service.listBackups().length;
    fs.writeFileSync(path.join(dataDir, 'chapters', 'c1.json'), JSON.stringify({ id: 'c1', title: '第一章', content: '关闭定时器后的正文', docType: 'markdown' }));
    await delay(110);
    assert.equal(service.listBackups().length, countAfterClose, 'close 后不应再产生后台备份');
    assert.equal(service.nextAutoAt, null);
  } finally {
    service.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('自动备份参数：显式 0 关闭调度，保留策略可由应用选项配置，状态接口公布进度', { timeout: 15000 }, async () => {
  const { root, dataDir } = tempData('ling-backup-options-');
  const pluginsDir = path.join(root, 'empty-plugins');
  fs.mkdirSync(pluginsDir, { recursive: true });
  const app = await createApplication({ dataDir, pluginsDir, logger: quietLogger, authMode: 'local', backupIntervalMs: 0, backupKeepAuto: 3, backupInitialDelayMs: 0 });
  try {
    assert.equal(app.backup.intervalMs, 0);
    assert.equal(app.backup.keepAuto, 3);
    assert.equal(app.backup.timer, null, '0 必须关闭定时器，不能被默认值覆盖');
    assert.equal(app.backup.initialTimer, null);
    const { url } = await app.listen(0, '127.0.0.1');
    const response = await fetch(`${url}/api/backups`, { headers: { Accept: 'application/json' } });
    assert.equal(response.status, 200);
    const json = await response.json();
    assert.equal(json.autoIntervalMs, 0);
    assert.equal(json.autoIntervalHours, 0);
    assert.equal(json.keepAuto, 3);
    assert.equal(json.nextAutoAt, null);
    assert.equal(json.lastAutoAt, null);
    assert.equal(json.lastError, null);
  } finally {
    await app.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('大库完整备份与恢复：保留大量章节、历史与插件数据，并在恢复前自动留快照', { timeout: 30000 }, async () => {
  const { root, dataDir } = tempData('ling-backup-large-');
  const chapterIds = [];
  const payloadChunk = '潮声在旧码头回荡，灯影落在稿纸上。'.repeat(1400); // 每章约 2.4 万字，120 章约 286 万字
  try {
    for (let i = 0; i < 120; i += 1) {
      const id = `bulk-${String(i).padStart(3, '0')}`;
      chapterIds.push(id);
      fs.writeFileSync(path.join(dataDir, 'chapters', `${id}.json`), JSON.stringify({ id, bookId: 'book-1', title: `第 ${i + 1} 章`, content: `${payloadChunk}\n【章节标记 ${i}】`, docType: 'markdown' }));
    }
    const library = { version: 2, books: [{ id: 'book-1', title: '长篇压测书', chapterIds, ownerId: null, members: [], volumes: [], outline: { summary: '', cards: [] } }], trash: { chapters: [] }, meta: { marker: 'before-backup' } };
    fs.writeFileSync(path.join(dataDir, 'library.json'), JSON.stringify(library));
    fs.mkdirSync(path.join(dataDir, 'history'), { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'history', 'bulk-000.json'), JSON.stringify([{ id: 'snap-0', content: '历史版本' }]));
    fs.mkdirSync(path.join(dataDir, 'plugin-data', 'inspiration-inbox'), { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'plugin-data', 'inspiration-inbox', 'user.json'), JSON.stringify({ notes: ['旧便签'] }));
    fs.mkdirSync(path.join(dataDir, 'collab'), { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'collab', 'bulk-000.bin'), Buffer.from([1, 2, 3, 4]));

    const store = new Store(dataDir).init();
    const service = new BackupService({ store, core: null, collab: null, logger: quietLogger, intervalMs: 0 }).init();
    const backup = service.createBackup({ kind: 'manual', reason: '大库演练' });
    // tempData 预置的 c1 章节 + 120 个批量章节 + 书库索引 + 历史 + 插件数据 + 协作缓存。
    assert.equal(backup.fileCount, 121 + 1 + 1 + 1 + 1);
    assert.ok(backup.size > 10 * 1024 * 1024, '归档体积应超过 10MB，覆盖大库场景');

    // 模拟恢复前数据已发生改动、孤立章节和被删除的插件数据。
    fs.writeFileSync(path.join(dataDir, 'chapters', 'bulk-000.json'), JSON.stringify({ id: 'bulk-000', title: '已改写', content: '恢复前已被改写', docType: 'markdown' }));
    fs.rmSync(path.join(dataDir, 'chapters', 'bulk-119.json'));
    fs.writeFileSync(path.join(dataDir, 'chapters', 'orphan-new.json'), JSON.stringify({ id: 'orphan-new', title: '恢复前新增', content: '不应留下', docType: 'plain' }));
    fs.writeFileSync(path.join(dataDir, 'plugin-data', 'inspiration-inbox', 'user.json'), JSON.stringify({ notes: ['恢复前新增'] }));
    fs.writeFileSync(path.join(dataDir, 'library.json'), JSON.stringify({ version: 2, books: [{ id: 'book-1', title: '被改动', chapterIds: ['bulk-000'], ownerId: null, members: [], volumes: [], outline: { summary: '', cards: [] } }], trash: { chapters: [] }, meta: { marker: 'mutated' } }));

    const started = Date.now();
    const result = await service.restoreBackup(backup.id, { actorId: 'test-owner' });
    const elapsed = Date.now() - started;
    assert.equal(result.ok, true);
    assert.equal(result.restored.id, backup.id);
    assert.equal(result.safetyBackup.kind, 'pre-restore');
    assert.equal(store.library.version, 2);
    assert.equal(store.library.books[0].title, '长篇压测书');
    assert.equal(store.library.books[0].chapterIds.length, 120);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, 'chapters', 'bulk-000.json'), 'utf8')).content.startsWith('潮声'), true);
    assert.equal(fs.existsSync(path.join(dataDir, 'chapters', 'bulk-119.json')), true);
    assert.equal(fs.existsSync(path.join(dataDir, 'chapters', 'orphan-new.json')), false, '恢复应移除当前状态中多出的章节');
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dataDir, 'plugin-data', 'inspiration-inbox', 'user.json'), 'utf8')), { notes: ['旧便签'] });
    assert.equal(fs.existsSync(path.join(dataDir, 'history', 'bulk-000.json')), true);
    assert.deepEqual([...fs.readFileSync(path.join(dataDir, 'collab', 'bulk-000.bin'))], [1, 2, 3, 4]);
    // 恢复前状态被自动保存为 pre-restore 快照，且可以读取其归档条目。
    const safety = service.index.backups.find((item) => item.id === result.safetyBackup.id);
    assert.ok(safety && safety.kind === 'pre-restore');
    const safetyArchive = JSON.parse(fs.readFileSync(path.join(service.dir, safety.filename), 'utf8'));
    assert.ok(safetyArchive.files['chapters/orphan-new.json']);
    assert.ok(safetyArchive.files['library.json']);
    assert.ok(elapsed < 30000, `120 章、>10MB 归档的恢复应在超时内完成（实际 ${elapsed}ms）`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('旧平铺归档可兼容恢复：章节/历史/协作/插件数据自动归位，且不误删新版本账号与插件快照', { timeout: 15000 }, async () => {
  const { root, dataDir } = tempData('ling-backup-legacy-');
  try {
    const store = new Store(dataDir).init();
    const service = new BackupService({ store, core: null, collab: null, logger: quietLogger, intervalMs: 0 }).init();
    // 模拟旧归档生成之后才出现的新版数据，恢复旧备份时不应被删除。
    const currentAuth = JSON.stringify({ version: 1, users: [{ id: 'current-owner', role: 'owner' }], invites: [], sessions: [] });
    fs.writeFileSync(path.join(dataDir, 'auth.json'), currentAuth);
    fs.writeFileSync(path.join(dataDir, 'plugin-lifecycle.json'), JSON.stringify({ marker: 'current-lifecycle' }));
    fs.mkdirSync(path.join(dataDir, 'plugin-history', 'daily-goal'), { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'plugin-history', 'daily-goal', 'snapshot.json'), '{"keep":true}');

    const encode = (value) => Buffer.from(value).toString('base64');
    const legacyLibrary = { version: 2, books: [{ id: 'book-1', chapterIds: ['ch_legacy'], title: '旧备份书' }], trash: { chapters: [] }, meta: { legacyFlat: true } };
    const files = {
      'library.json': encode(JSON.stringify(legacyLibrary)),
      'plugin-config.json': encode(JSON.stringify({ enabled: { 'daily-goal': true } })),
      'ch_legacy.json': encode(JSON.stringify({ id: 'ch_legacy', bookId: 'book-1', title: '旧章节', content: '旧备份正文', docType: 'plain' })),
      'ch_legacy/1700000000000-ver_1.json': encode(JSON.stringify([{ id: 'snap-1', content: '更早的旧稿' }])),
      'ch_legacy.bin': encode(Buffer.from([9, 8, 7, 6])),
      'daily-goal/user-u1.json': encode(JSON.stringify({ daily: 800 })),
      'daily-goal.json': encode(JSON.stringify({ legacyPluginPreference: 1 }))
    };
    const id = 'bak_20261215T000000Z_legacy01';
    const filename = `${id}.json`;
    const archivePath = path.join(service.dir, filename);
    fs.writeFileSync(archivePath, JSON.stringify({ format: 'ling-server-backup', version: 1, id, createdAt: '2026-12-15T00:00:00.000Z', kind: 'manual', reason: '旧版平铺归档', files }));
    service.index.backups.push({ id, filename, createdAt: '2026-12-15T00:00:00.000Z', kind: 'manual', reason: '旧版平铺归档', size: fs.statSync(archivePath).size, fileCount: Object.keys(files).length });

    const result = await service.restoreBackup(id, { actorId: 'test-owner' });
    assert.equal(result.ok, true);
    assert.equal(store.library.meta.legacyFlat, true);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, 'chapters', 'ch_legacy.json'), 'utf8')).content, '旧备份正文');
    assert.equal(fs.existsSync(path.join(dataDir, 'history', 'ch_legacy', '1700000000000-ver_1.json')), true);
    assert.deepEqual([...fs.readFileSync(path.join(dataDir, 'collab', 'ch_legacy.bin'))], [9, 8, 7, 6]);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dataDir, 'plugin-data', 'daily-goal', 'user-u1.json'), 'utf8')), { daily: 800 });
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dataDir, 'plugin-data', 'daily-goal.json'), 'utf8')), { legacyPluginPreference: 1 });
    // 旧平铺归档不包含账号/插件快照等新版根，恢复时不应误删它们。
    assert.equal(fs.readFileSync(path.join(dataDir, 'auth.json'), 'utf8'), currentAuth);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, 'plugin-lifecycle.json'), 'utf8')).marker, 'current-lifecycle');
    assert.equal(fs.existsSync(path.join(dataDir, 'plugin-history', 'daily-goal', 'snapshot.json')), true);
    // 平铺键不应残留在数据根；恢复前快照应是新的结构化格式，能覆盖账号与插件历史。
    assert.equal(fs.existsSync(path.join(dataDir, 'ch_legacy.json')), false);
    assert.equal(fs.existsSync(path.join(dataDir, 'ch_legacy')), false);
    const safety = service.index.backups.find((item) => item.id === result.safetyBackup.id);
    const safetyArchive = JSON.parse(fs.readFileSync(path.join(service.dir, safety.filename), 'utf8'));
    assert.ok(safetyArchive.files['auth.json']);
    assert.ok(safetyArchive.files['chapters/c1.json']);
    assert.ok(safetyArchive.files['plugin-history/daily-goal/snapshot.json']);
    assert.ok(Array.isArray(safetyArchive.roots) && safetyArchive.roots.includes('plugin-history'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('备份恢复拒绝路径穿越与重复目标路径，且不覆盖现有数据', { timeout: 15000 }, async () => {
  const { root, dataDir } = tempData('ling-backup-path-');
  try {
    const store = new Store(dataDir).init();
    const service = new BackupService({ store, core: null, collab: null, logger: quietLogger, intervalMs: 0 }).init();
    const encode = (value) => Buffer.from(value).toString('base64');
    const makeArchive = (id, files) => {
      const filename = `${id}.json`;
      const archivePath = path.join(service.dir, filename);
      fs.writeFileSync(archivePath, JSON.stringify({ format: 'ling-server-backup', version: 1, id, kind: 'manual', files }));
      service.index.backups.push({ id, filename, createdAt: '2026-12-16T00:00:00.000Z', kind: 'manual', reason: '测试', size: fs.statSync(archivePath).size });
    };
    makeArchive('bak_bad_traversal', { 'library.json': encode('{}'), '../escaped.json': encode('x') });
    makeArchive('bak_bad_duplicate', { 'library.json': encode('{}'), 'chapters/c1.json': encode('new'), 'chapters\\c1.json': encode('new') });
    for (const id of ['bak_bad_traversal', 'bak_bad_duplicate']) {
      await assert.rejects(() => service.restoreBackup(id), (error) => error.code === 'BACKUP_CORRUPTED');
    }
    assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, 'chapters', 'c1.json'), 'utf8')).content, '初始正文');
    assert.equal(fs.existsSync(path.join(root, 'escaped.json')), false);
    const encodeJson = value => encode(JSON.stringify(value));
    const library = JSON.parse(fs.readFileSync(path.join(dataDir, 'library.json'), 'utf8'));
    const indexed = encodeJson(library);
    const trashed = encodeJson({ ...library, trash: { chapters: [{ id: 'ch_trashed', bookId: 'book-1' }] } });
    const chapter = encodeJson({ id: 'c1', content: '归档正文' });
    for (const [id, extra, message] of [
      ['bak_file_as_directory', { 'auth.json/entry.json': encode('{}') }, /文件条目不能作为目录/],
      ['bak_invalid_base64', { 'plugin-data/fixture/value.json': 'e!30=' }, /备份文件编码不正确/],
      ['bak_missing_base64_padding', { 'plugin-data/fixture/value.json': 'e30' }, /备份文件编码不正确/],
      ['bak_file_directory_collision', { 'plugin-data/p/settings.json': encode('{}'), 'plugin-data/p/settings.json/extra.json': encode('{}') }, /文件与目录条目冲突/],
      ...(process.platform === 'win32' ? [
        ['bak_win_case_collision', { 'plugin-data/p/Settings.json': encode('{}'), 'plugin-data/p/settings.json': encode('{}') }, /重复的目标路径/],
        ['bak_win_case_parent', { 'plugin-data/p/Settings.json': encode('{}'), 'plugin-data/p/settings.json/extra.json': encode('{}') }, /文件与目录条目冲突/],
        ['bak_win_reserved', { 'plugin-data/p/CON.json': encode('{}') }, /Windows 不支持的路径/],
        ['bak_win_trailing', { 'plugin-data/p/settings.json.': encode('{}') }, /Windows 不支持的路径/],
        ['bak_win_stream', { 'plugin-data/p/settings.json:extra': encode('{}') }, /Windows 不支持的路径/]
      ] : [])
    ]) {
      makeArchive(id, { 'library.json': indexed, 'chapters/c1.json': chapter, ...extra });
      const before = service.listBackups();
      await assert.rejects(service.restoreBackup(id), { code: 'BACKUP_CORRUPTED', message });
      assert.deepEqual(service.listBackups(), before);
      assert.equal(store.getChapter('c1').content, '初始正文');
    }
    const settingsPath = path.join(dataDir, 'app-settings.json');
    const originalSettings = JSON.stringify({ theme: 'dark' });
    fs.writeFileSync(settingsPath, originalSettings);
    for (const [id, settings, message] of [
      ['bak_bad_settings_json', '{', /应用设置无法解析/],
      ['bak_bad_settings_shape', '[]', /应用设置必须是对象/]
    ]) {
      makeArchive(id, { 'library.json': indexed, 'chapters/c1.json': chapter, 'app-settings.json': encode(settings) });
      const backups = service.listBackups();
      await assert.rejects(service.restoreBackup(id), { code: 'BACKUP_CORRUPTED', message });
      assert.equal(fs.readFileSync(settingsPath, 'utf8'), originalSettings);
      assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, 'chapters/c1.json'), 'utf8')).content, '初始正文');
      assert.deepEqual(service.listBackups(), backups);
    }
    const originalAuth = JSON.stringify({ version: 1, users: [], invites: [], sessions: [] });
    const authPath = path.join(dataDir, 'auth.json');
    fs.writeFileSync(authPath, originalAuth);
    for (const [id, auth, message] of [
      ['bak_bad_auth_json', '{', /账号文件无法解析/],
      ['bak_bad_auth_version', '{"version":999}', /账号文件版本不受支持/],
      ['bak_bad_auth_record', '{"version":1,"users":[null],"invites":[],"sessions":[]}', /账号记录格式不正确/]
    ]) {
      makeArchive(id, { 'library.json': indexed, 'chapters/c1.json': chapter, 'auth.json': encode(auth) });
      const backups = service.listBackups();
      await assert.rejects(service.restoreBackup(id, { desktopAuthMode: 'multi' }), { code: 'BACKUP_CORRUPTED', message });
      assert.equal(fs.readFileSync(authPath, 'utf8'), originalAuth);
      assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, 'chapters/c1.json'), 'utf8')).content, '初始正文');
      assert.deepEqual(service.listBackups(), backups);
    }
    for (const [id, files, message] of [
      ['bak_missing_body', { 'library.json': indexed }, /缺少章节正文：c1/],
      ['bak_missing_trash_body', { 'library.json': trashed, 'chapters/c1.json': chapter }, /缺少章节正文：ch_trashed/],
      ['bak_bad_body_json', { 'library.json': indexed, 'chapters/c1.json': encode('{') }, /章节无法解析：c1/],
      ['bak_wrong_chapter_id', { 'library.json': indexed, 'chapters/c1.json': encodeJson({ id: 'other', content: '正文' }) }, /章节记录不正确：c1/]
    ]) {
      makeArchive(id, files);
      const originalIndex = fs.readFileSync(path.join(dataDir, 'library.json'));
      const originalChapter = fs.readFileSync(path.join(dataDir, 'chapters', 'c1.json'));
      const backups = service.listBackups();
      await assert.rejects(service.restoreBackup(id), { code: 'BACKUP_CORRUPTED', message });
      assert.deepEqual(fs.readFileSync(path.join(dataDir, 'library.json')), originalIndex);
      assert.deepEqual(fs.readFileSync(path.join(dataDir, 'chapters', 'c1.json')), originalChapter);
      assert.deepEqual(service.listBackups(), backups);
    }
    for (const [id, index, message] of [
      ['bak_bad_index_json', '{', /索引无法解析/],
      ['bak_bad_index_version', '{"version":999,"books":[]}', /版本不受支持/],
      ['bak_bad_index_books', '{"version":2,"books":[{"id":"book-1"}]}', /书籍记录格式不正确/]
    ]) {
      makeArchive(id, { 'library.json': encode(index), 'chapters/c1.json': encode('not original') });
      const before = service.listBackups();
      const originalIndex = fs.readFileSync(path.join(dataDir, 'library.json'));
      const originalChapter = fs.readFileSync(path.join(dataDir, 'chapters', 'c1.json'));
      await assert.rejects(service.restoreBackup(id), { code: 'BACKUP_CORRUPTED', message });
      assert.deepEqual(service.listBackups(), before);
      assert.deepEqual(fs.readFileSync(path.join(dataDir, 'library.json')), originalIndex);
      assert.deepEqual(fs.readFileSync(path.join(dataDir, 'chapters', 'c1.json')), originalChapter);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
