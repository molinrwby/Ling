// Compare an extracted Windows preview with the checkout. Does not run it.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { extractFile } = createRequire(import.meta.url)('@electron/asar');
const [directory] = process.argv.slice(2);
if (!directory || process.argv.length !== 3) {
  console.error('Usage: node scripts/audit-portable-source.mjs <extracted preview directory>');
  process.exit(2);
}

const source = fileURLToPath(new URL('../', import.meta.url));
const resources = path.resolve(directory, 'win-unpacked', 'resources');
const archive = path.join(resources, 'app.asar');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const serverModules = readdirSync(path.join(source, 'src'), { withFileTypes: true })
  .filter(entry => entry.isFile() && entry.name.endsWith('.mjs'))
  .map(entry => `src/${entry.name}`).sort();
const files = {
  unpacked: [...serverModules, 'public/index.html', 'public/dist/app.css', 'public/dist/app.js',
    'public/dist/editor-engines.js', 'public/src/snapshot-sync.mjs', 'plugins/music-companion/client.js'],
  asar: ['desktop/main.cjs', 'desktop/lib.cjs', 'desktop/update.cjs',
    'desktop/music-preload.cjs', 'desktop/music-volume.cjs']
};

let differs = false;
let unreadable = false;
for (const [location, list] of Object.entries(files)) {
  for (const file of list) {
    try {
      const current = hash(readFileSync(path.join(source, file)));
      const packaged = hash(location === 'asar' ? extractFile(archive, file)
        : readFileSync(path.join(resources, 'app.asar.unpacked', file)));
      const equal = packaged === current;
      differs ||= !equal;
      console.log(`${equal ? 'MATCH' : 'DIFF '} ${location} ${file}`);
      if (!equal) console.log(`  package=${packaged}\n  source =${current}`);
    } catch (error) {
      unreadable = true;
      console.error(`ERROR ${location} ${file}: ${error.message}`);
    }
  }
}
process.exitCode = unreadable ? 2 : differs ? 1 : 0;
