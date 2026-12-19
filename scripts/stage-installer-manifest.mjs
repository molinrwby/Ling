// Create a local candidate manifest only. Does not execute or upload anything.
import assert from 'node:assert/strict';
import { link, lstat, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import updater from '../desktop/update.cjs';

export async function stageManifest(installer, pin, verify = updater.verifyPinnedInstaller) {
  const file = path.resolve(installer);
  const name = path.basename(file);
  const match = /^Ling-Setup-((?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8}))-x64\.exe$/.exec(name);
  assert.ok(match, 'Expected a stable Ling-Setup-<version>-x64.exe filename');
  assert.match(pin, /^[a-f0-9]{64}$/i, 'A known signer certificate SHA-256 is required');
  const before = await lstat(file, { bigint: true });
  assert.ok(before.isFile() && before.size > 0n && before.size <= BigInt(Number.MAX_SAFE_INTEGER), 'Expected a regular installer file');
  assert.equal(await verify(file, [pin.toUpperCase()], { expectedVersion: match[1] }), true, 'Installer signature, certificate pin or embedded version did not verify');
  const sha512 = await updater.installerSha512(file);
  const after = await lstat(file, { bigint: true });
  for (const key of ['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs']) {
    assert.equal(after[key], before[key], 'Installer changed while validating; no manifest written');
  }
  const manifest = path.join(path.dirname(file), 'latest.yml');
  // JSON is valid YAML, and preserves the types expected by electron-updater.
  const draftDir = await mkdtemp(path.join(path.dirname(file), '.ling-manifest-'));
  try {
    const draft = path.join(draftDir, 'latest.yml');
    await writeFile(draft, JSON.stringify({ version: match[1], files: [{ url: name, sha512, size: Number(before.size) }] }, null, 2) + '\n', { flag: 'wx' });
    // Publish only after the write closes, and never replace an existing file.
    await link(draft, manifest);
  } finally {
    await rm(draftDir, { recursive: true, force: true });
  }
  return manifest;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  try {
    if (process.platform !== 'win32' || process.argv.length !== 4) throw new Error('Windows usage: node scripts/stage-installer-manifest.mjs <signed installer> <trusted certificate SHA-256>');
    const manifest = await stageManifest(process.argv[2], process.argv[3]);
    console.log(`Candidate manifest: ${manifest}. Not published; verify the installer version and test the signed upgrade before release.`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
