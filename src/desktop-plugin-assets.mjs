import fs from 'node:fs/promises';
import path from 'node:path';
import { normalizePluginCompatibility } from './compat.mjs';

const ID = /^[a-z0-9][a-z0-9-]{0,48}$/;
const VERSION = /^[a-zA-Z0-9][a-zA-Z0-9._+-]{0,39}$/;
const MIME = new Map(Object.entries({
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.html': 'text/html; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif', '.woff2': 'font/woff2', '.woff': 'font/woff',
  '.wasm': 'application/wasm', '.bin': 'application/octet-stream', '.json': 'application/json; charset=utf-8',
  '.bcmap': 'application/octet-stream', '.ttf': 'font/ttf', '.pfb': 'application/octet-stream'
}));

function safeParts(value) {
  if (typeof value !== 'string') return null;
  const parts = value.split('/');
  // Require portable filenames; forbid encoded/Windows path semantics and dot segments.
  return parts.every(part => part && !part.startsWith('.') && !/[. ]$/.test(part) &&
    !/[\\%:?#\x00-\x1f\x7f]/.test(part)) ? parts : null;
}

async function fileInside(base, relative) {
  const parts = safeParts(relative);
  if (!parts) return null;
  const candidate = path.join(base, ...parts);
  try {
    const real = await fs.realpath(candidate);
    // No symlink/junction aliases, including aliases targeting another bundled plugin.
    return real === candidate && (await fs.stat(real)).isFile() ? real : null;
  } catch { return null; }
}

// Use only the runtime's packaged plugins directory, never the local host's enabled list,
// saved plugin state, or any paths advertised by the connected server.
export function createDesktopPluginAssets(pluginsDir) {
  const root = path.resolve(pluginsDir);
  async function readPlugin(id) {
    if (!ID.test(id)) return null;
    const dir = path.join(root, id);
    try {
      if (await fs.realpath(dir) !== dir) return null;
      const file = await fileInside(dir, 'plugin.json');
      if (!file) return null;
      const manifest = JSON.parse(await fs.readFile(file, 'utf8'));
      if (manifest?.id !== id || typeof manifest.version !== 'string' || !VERSION.test(manifest.version) ||
          !normalizePluginCompatibility(manifest).compatible || !/\.(?:m?js)$/i.test(manifest.client) ||
          !await fileInside(dir, manifest.client)) return null;
      return { dir, manifest };
    } catch { return null; }
  }

  return {
    async list() {
      let entries;
      try { entries = await fs.readdir(root, { withFileTypes: true }); } catch { return []; }
      const plugins = await Promise.all(entries.filter(entry => entry.isDirectory()).map(async ({ name: id }) => {
        const record = await readPlugin(id);
        if (!record) return null;
        const { dir, manifest } = record;
        const url = relative => `/plugin-assets/${id}/${encodeURIComponent(manifest.version)}/${safeParts(relative).map(encodeURIComponent).join('/')}`;
        const styles = Array.isArray(manifest.styles) ? await Promise.all(manifest.styles.map(async style => (
          /\.css$/i.test(style) && await fileInside(dir, style) ? url(style) : null
        ))) : [];
        return { id, version: manifest.version, clientUrl: url(manifest.client), styles: styles.filter(Boolean) };
      }));
      return plugins.filter(Boolean);
    },
    async read(route, method) {
      let parts;
      try { parts = route.split('?')[0].slice('/plugin-assets/'.length).split('/').map(decodeURIComponent); }
      catch { return null; }
      if (parts.some(part => part.includes('/') || !safeParts(part))) return null;
      const [id, version, ...rest] = parts;
      if (!version || !rest.length) return null;
      const relative = rest.join('/');
      const contentType = MIME.get(path.extname(relative).toLowerCase());
      if (!contentType) return null;
      const record = await readPlugin(id);
      if (!record || record.manifest.version !== version || relative.toLowerCase() === 'plugin.json' ||
          relative.toLowerCase() === record.manifest.server?.toLowerCase?.()) return null;
      const file = await fileInside(record.dir, relative);
      if (!file) return null;
      try { return { contentType, body: method === 'HEAD' ? undefined : await fs.readFile(file) }; }
      catch { return null; }
    }
  };
}
