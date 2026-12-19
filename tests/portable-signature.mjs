// Verify real files without executing an installer or contacting an update feed.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';

const { verifyPinnedInstaller } = createRequire(import.meta.url)('../desktop/update.cjs');
const [packageDir, certificateSha256, productVersion] = process.argv.slice(2);
assert.ok(packageDir && /^[A-Fa-f0-9]{64}$/.test(certificateSha256 || '') && productVersion,
  'Usage: node tests/portable-signature.mjs <extracted package> <WebView2Loader signer SHA-256> <ProductVersion>');
const expected = certificateSha256.toUpperCase();
const different = (expected[0] === '0' ? '1' : '0') + expected.slice(1);
const signed = path.resolve(packageDir, 'WebView2Loader.dll');
const unsigned = path.resolve(packageDir, '启动翎.exe');

assert.equal(await verifyPinnedInstaller(signed, [expected], { expectedVersion: productVersion }), true,
  'Microsoft-signed component must match its certificate and embedded version');
assert.equal(await verifyPinnedInstaller(signed, [expected], { expectedVersion: `${productVersion}-mismatch` }), false,
  'a matching certificate alone must not authorize the wrong embedded version');
assert.equal(await verifyPinnedInstaller(signed, [different]), false, 'a valid signature with the wrong certificate must be rejected');
assert.equal(await verifyPinnedInstaller(unsigned, [expected]), false, 'the unsigned preview launcher must be rejected');
console.log('PASS: Authenticode accepts the pinned signer and expected version; rejects wrong versions, wrong pins and unsigned files');
