// Inspect an unpacked Windows build without launching it or contacting its feed.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const updaterRequire = createRequire(require.resolve('electron-updater'));
const { load } = updaterRequire('js-yaml');
const { validateUpdateConfig } = require('../desktop/update.cjs');

export async function checkUpdateConfig(directory, feed, publisher, pin) {
  assert.ok(typeof publisher === 'string' && publisher.trim(), 'Expected a trusted publisher name');
  assert.ok(typeof pin === 'string' && /^[a-f0-9]{64}$/i.test(pin), 'Expected a trusted certificate SHA-256');
  const file = path.resolve(directory, 'resources', 'app-update.yml');
  const config = load(await readFile(file, 'utf8'));
  const { publishers, pins } = validateUpdateConfig(config, feed);
  // A release with multiple authorized signers needs a separate explicit review.
  assert.deepEqual(publishers, [publisher], 'Packaged publisher differs from the independently confirmed publisher');
  assert.deepEqual(pins, [pin.toUpperCase()], 'Packaged pin differs from the independently confirmed certificate');
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  try {
    if (process.argv.length !== 6) throw new Error('Usage: node scripts/check-update-config.mjs <unpacked build> <expected HTTPS feed> <expected publisher> <expected certificate SHA-256>');
    await checkUpdateConfig(...process.argv.slice(2));
    console.log('Packaged update configuration matches. No network, signature or installation checks performed.');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
