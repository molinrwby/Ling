import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

if (!process.argv[2]) throw Error('Usage: node tests/native-electron-probe.mjs <electron executable>');
const executable = path.resolve(process.argv[2]);
const scratch = path.resolve('_tmp');
mkdirSync(scratch, { recursive: true });
const profile = mkdtempSync(path.join(scratch, 'native-probe-'));
// Isolate Chromium's profile before Electron loads the JS entry point.
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  !['ELECTRON_RUN_AS_NODE', 'TEMP', 'TMP'].includes(key.toUpperCase())));
env.TEMP = env.TMP = profile;
env.LING_NATIVE_PROBE_PROFILE = profile;
const entry = process.argv[3] === '--cloud-inline' ? './desktop-cloud-inline-probe.cjs' : './native-electron-probe.cjs';
const result = spawnSync(executable, [`--user-data-dir=${profile}`, '--enable-logging=stderr', fileURLToPath(new URL(entry, import.meta.url)), profile], {
  env, cwd: profile, encoding: 'utf8', timeout: 15000, windowsHide: true
});
const status = result.status === null ? null : `0x${(result.status >>> 0).toString(16).padStart(8, '0')}`;
let fileLog = '';
try { fileLog = readFileSync(path.join(profile, 'native-probe.log'), 'utf8'); }
catch (error) { if (error.code !== 'ENOENT') throw error; }
const passed = result.status === 0 && [result.stdout, fileLog].some(log =>
  log?.split(/\r?\n/).includes('PROBE: renderer passed'));
const report = { passed, status, signal: result.signal, error: result.error?.message, stdout: result.stdout, stderr: result.stderr, fileLog };
writeFileSync(path.join(profile, 'probe.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
console.log('Probe artifacts:', profile);
process.exitCode = passed ? 0 : 1;
