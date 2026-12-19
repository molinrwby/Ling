'use strict';
const path = require('node:path');
const { writeFile } = require('node:fs/promises');
const { validateUpdateConfig } = require('../desktop/update.cjs');

module.exports = async function embedUpdateConfig(context, env = process.env) {
  if (context.electronPlatformName !== 'win32') return;
  const { LING_BUILD_UPDATE_FEED: feed, LING_BUILD_UPDATE_PUBLISHER: publisher,
    LING_BUILD_UPDATE_CERT_SHA256: pin } = env;
  if ([feed, publisher, pin].every(value => value === undefined)) return;
  if (context.packager.forceCodeSigning !== true || !context.targets.some(target => target.name === 'nsis')) {
    throw Error('Embedding an update configuration requires a forced-signing NSIS build');
  }
  const { url, publishers, pins } = validateUpdateConfig({ provider: 'generic', url: feed,
    publisherName: publisher, signerCertificateSha256: pin }, feed);
  const file = path.join(context.packager.getResourcesDir(context.appOutDir), 'app-update.yml');
  // JSON is valid YAML. Do not overwrite builder-generated or preexisting configuration.
  await writeFile(file, JSON.stringify({ provider: 'generic', url, publisherName: publishers,
    signerCertificateSha256: pins, updaterCacheDirName: 'ling-writing-updater' }, null, 2) + '\n', { flag: 'wx' });
};
