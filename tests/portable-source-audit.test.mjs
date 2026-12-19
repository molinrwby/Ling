import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, readdirSync, unlinkSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { createPackage } = createRequire(import.meta.url)('@electron/asar');
const project = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const script = path.join(project, 'scripts/audit-portable-source.mjs');

test('便携包源码验收：接受完整副本，区分界面差异与缺失文件', async () => {
  const scratch = path.join(project, '_tmp');
  mkdirSync(scratch, { recursive: true });
  const root = mkdtempSync(path.join(scratch, 'portable-audit-test-'));
  const resources = path.join(root, 'win-unpacked/resources');
  const unpacked = path.join(resources, 'app.asar.unpacked');
  const asarInput = path.join(root, 'asar-input');
  function copy(base, files) {
    for (const file of files) {
      const dest = path.join(base, file);
      mkdirSync(path.dirname(dest), { recursive: true });
      copyFileSync(path.join(project, file), dest);
    }
  }
  function audit(status) {
    const result = spawnSync(process.execPath, [script, root], { encoding: 'utf8', timeout: 10000 });
    assert.ifError(result.error);
    assert.equal(result.status, status, result.stdout + result.stderr);
    return result;
  }
  try {
    const serverModules = readdirSync(path.join(project, 'src'), { withFileTypes: true })
      .filter(entry => entry.isFile() && entry.name.endsWith('.mjs')).map(entry => `src/${entry.name}`);
    copy(unpacked, [...serverModules, 'public/index.html', 'public/dist/app.css',
      'public/dist/app.js', 'public/dist/editor-engines.js', 'public/src/snapshot-sync.mjs', 'plugins/music-companion/client.js']);
    copy(asarInput, ['desktop/main.cjs', 'desktop/lib.cjs', 'desktop/update.cjs', 'desktop/music-preload.cjs', 'desktop/music-volume.cjs']);
    await createPackage(asarInput, path.join(resources, 'app.asar'));
    const matching = audit(0).stdout;
    assert.equal(matching.match(/^MATCH /gm)?.length, serverModules.length + 11);
    for (const module of serverModules) assert.ok(matching.includes(`MATCH unpacked ${module}\n`));
    appendFileSync(path.join(unpacked, 'src/richtext.mjs'), '\n// test difference\n');
    assert.match(audit(1).stdout, /^DIFF  unpacked src\/richtext\.mjs$/m);
    appendFileSync(path.join(unpacked, 'public/dist/app.css'), '\n/* test difference */\n');
    assert.match(audit(1).stdout, /^DIFF  unpacked public\/dist\/app\.css$/m);
    unlinkSync(path.join(unpacked, 'public/index.html'));
    assert.match(audit(2).stderr, /^ERROR unpacked public\/index\.html:/m);
  } finally {
    if (path.dirname(root) === scratch && path.basename(root).startsWith('portable-audit-test-')) {
      // Let the ASAR output stream finish closing before removing its directory.
      await rm(root, { recursive: true, force: true, maxRetries: 5 });
    }
  }
});
