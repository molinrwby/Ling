import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/inspect-interrupted-restore.mjs', import.meta.url));
const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', timeout: 5000 });

test('恢复诊断只读：新旧标记、无效备份编号和未中断的目录', () => {
  const scratch = path.resolve('_tmp');
  fs.mkdirSync(scratch, { recursive: true });
  const root = fs.mkdtempSync(path.join(scratch, 'restore-inspector-'));
  try {
    const fixture = new Map([
      ['library.json', '本机索引'],
      ['.restore-new/swap-pending', '{"safetyBackupId":"bak_test"}'],
      ['.restore-new/previous/library.json', '原索引'],
      ['backups/bak_test.json', '正文不应出现在诊断输出中'],
      ['.restore-old/swap-pending', '1'],
      ['.restore-invalid/swap-pending', '{"safetyBackupId":"../other"}'],
      ['.restore-idle/incoming/library.json', '暂存索引']
    ]);
    for (const [name, content] of fixture) {
      const file = path.join(root, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content, { flag: 'wx' });
    }
    const report = run(root);
    assert.ifError(report.error);
    assert.equal(report.status, 0, report.stderr);
    assert.doesNotMatch(report.stdout, /正文不应出现|\.\.\/other/);
    const { currentLibraryIndexPresent, pendingRestores } = JSON.parse(report.stdout);
    assert.equal(currentLibraryIndexPresent, true);
    assert.deepEqual(pendingRestores.sort((a,b) => a.stage.localeCompare(b.stage)), [
      { stage: '.restore-invalid', originalIndexInStage: false, safetyBackupId: null, safetyBackupFilePresent: false },
      { stage: '.restore-new', originalIndexInStage: true, safetyBackupId: 'bak_test', safetyBackupFilePresent: true },
      { stage: '.restore-old', originalIndexInStage: false, safetyBackupId: null, safetyBackupFilePresent: false }
    ]);
    for (const [name, content] of fixture) assert.equal(fs.readFileSync(path.join(root,name), 'utf8'), content);
    const missing = run(path.join(root, 'nonexistent'));
    assert.equal(missing.status, 1);
    assert.equal(fs.existsSync(path.join(root, 'nonexistent')), false);
    assert.equal(run().status, 2);
  } finally {
    if (path.dirname(root) === scratch && path.basename(root).startsWith('restore-inspector-')) fs.rmSync(root, { recursive: true, force: true });
  }
});
