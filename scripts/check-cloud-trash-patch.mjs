// Read-only preflight for a disposable checkout of the reported deployment revision.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const [checkout] = process.argv.slice(2);
if (!checkout || process.argv.length !== 3) {
  console.error('Usage: node scripts/check-cloud-trash-patch.mjs <isolated checkout>');
  process.exit(2);
}
const patch = fileURLToPath(new URL('../docs/cloud-trash-070e582.patch', import.meta.url));
try {
  const cwd = realpathSync(checkout);
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  if (realpathSync(git('rev-parse', '--show-toplevel')) !== cwd) throw Error('Pass the checkout root');
  if (git('rev-parse', 'HEAD') !== '070e58214a9872325777bc0ae0b570b07bf1bc96') throw Error('Checkout is not the verified 070e582 baseline');
  const files = ['src/core.mjs', 'src/store.mjs'];
  const content = readFileSync(patch, 'utf8').replace(/\r\n/g, '\n');
  const apply = (...args) => execFileSync('git', ['apply', ...args, '-'], {
    cwd, input: content, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe']
  });
  const entries = apply('--numstat', '-z').split('\0').filter(Boolean);
  const listed = entries.map(entry => /^\d+\t\d+\t([^\t]+)$/.exec(entry)?.[1]).sort();
  if (listed.length !== files.length || files.some((file, index) => file !== listed[index])) {
    throw Error('Candidate patch must change only src/core.mjs and src/store.mjs');
  }
  if (createHash('sha256').update(content).digest('hex') !== '0ab2f4ab203fe29db033b7030dab3b61d8b4a9cac2e9880609c711ee8878abad') {
    throw Error('Candidate patch does not match the rehearsed SHA-256');
  }
  if (git('status', '--porcelain=v1', '--', ...files)) throw Error('The target files already contain changes');
  apply('--check', '--index');
  console.log('PASS: candidate applies to the verified baseline; no files modified. This is not deployment approval.');
} catch (error) {
  console.error(`Preflight refused: ${error.stderr?.trim() || error.message}`);
  process.exitCode = 1;
}
