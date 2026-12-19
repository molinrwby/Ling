// Opt-in: requires the verified deployment rehearsal commit in local Git history.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../', import.meta.url));
const baseline = '070e58214a9872325777bc0ae0b570b07bf1bc96';
const patchName = 'cloud-trash-070e582.patch';
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

test('云端补丁预检：接受已演练内容，拒绝改动，且不修改目标文件', () => {
  const scratch = path.join(repo, '_tmp');
  mkdirSync(scratch, { recursive: true });
  const root = mkdtempSync(path.join(scratch, 'cloud-preflight-test-'));
  const checkout = path.join(root, 'checkout');
  const rollback = path.join(root, 'rollback');
  const script = path.join(root, 'scripts', 'check-cloud-trash-patch.mjs');
  const patch = path.join(root, 'docs', patchName);
  let added = false;
  let rollbackAdded = false;
  try {
    git(repo, 'worktree', 'add', '--detach', checkout, baseline);
    added = true;
    for (const dir of [path.dirname(script), path.dirname(patch)]) mkdirSync(dir);
    writeFileSync(script, readFileSync(path.join(repo, 'scripts', path.basename(script))));
    const original = readFileSync(path.join(repo, 'docs', patchName), 'utf8').replace(/\r\n/g, '\n');
    const run = (status, message) => {
      const result = spawnSync(process.execPath, [script, checkout], { encoding: 'utf8', timeout: 10000 });
      assert.ifError(result.error);
      assert.equal(result.status, status, result.stderr || result.stdout);
      assert.match(result.stdout + result.stderr, message);
    };
    for (const content of [original, original.replace(/\n/g, '\r\n')]) {
      writeFileSync(patch, content);
      run(0, /candidate applies/);
      assert.equal(git(checkout, 'status', '--porcelain'), '');
    }
    const changed = original.replace('这本书已被彻底删除', '书籍已被彻底删除');
    assert.notEqual(changed, original);
    writeFileSync(patch, changed);
    run(1, /rehearsed SHA-256/);
    assert.equal(git(checkout, 'status', '--porcelain'), '');
    writeFileSync(patch, original + 'diff --git a/extra.txt b/extra.txt\nnew file mode 100644\n--- /dev/null\n+++ b/extra.txt\n@@ -0,0 +1 @@\n+fixture\n');
    run(1, /must change only/);
    assert.equal(git(checkout, 'status', '--porcelain'), '');
    writeFileSync(patch, original);
    const target = path.join(checkout, 'src', 'core.mjs');
    const pristine = readFileSync(target);
    writeFileSync(target, '\n// local fixture change\n', { flag: 'a' });
    const before = readFileSync(target);
    run(1, /already contain changes/);
    assert.deepEqual(readFileSync(target), before);
    writeFileSync(target, pristine);
    run(0, /candidate applies/);

    // Test the actual checked patch, not the current workspace's server code.
    git(checkout, 'apply', patch);
    const regression = path.join(checkout, 'tests', 'trash-book.test.mjs');
    writeFileSync(regression, readFileSync(path.join(repo, 'tests', path.basename(regression))), { flag: 'wx' });
    git(repo, 'worktree', 'add', '--detach', rollback, baseline);
    rollbackAdded = true;
    const env = { ...process.env, LING_TEST_CLOUD_ROLLBACK_ROOT: rollback };
    const result = spawnSync(process.execPath, ['--test', regression], {
      cwd: checkout, env, encoding: 'utf8', timeout: 20000
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(git(rollback, 'status', '--porcelain'), '');
    git(checkout, 'apply', '--reverse', patch);
    assert.equal(git(checkout, 'status', '--porcelain', '--', 'src/core.mjs', 'src/store.mjs'), '');
    run(0, /candidate applies/);
  } finally {
    if (path.dirname(root) === scratch && path.basename(root).startsWith('cloud-preflight-test-')) {
      if (rollbackAdded) git(repo, 'worktree', 'remove', rollback);
      if (added) git(repo, 'worktree', 'remove', '--force', checkout);
      rmSync(root, { recursive: true, force: true, maxRetries: 3 });
    }
  }
});
