import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readOfficialNotes } from '../src/release-notes.mjs';

const read = path => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));
const { version, androidVersionCode } = read('src/release-version.json');
assert.match(version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
assert.ok(Number.isInteger(androidVersionCode) && androidVersionCode > 0 && androidVersionCode <= 2100000000,
  'Invalid Android versionCode');
const pkg = read('package.json');
const lock = read('package-lock.json');
for (const [name, value] of [['package.json', pkg.version], ['package-lock.json', lock.version],
  ['package-lock.json root', lock.packages?.['']?.version]]) {
  assert.equal(value, version, `${name} must match src/release-version.json`);
}
const notes = readOfficialNotes(new URL('../src/official-release-notes.json', import.meta.url), version);
assert.equal(notes[0]?.version, version, `Add a published update announcement for ${version}`);
console.log(`Ling release ${version} (Android versionCode ${androidVersionCode})`);
