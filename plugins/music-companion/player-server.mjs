import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { audioRange, createMusicLibrary, MusicLibraryError } from './music-library.mjs';

const canManage = actor => ['owner', 'admin', 'steward'].includes(actor?.role);

function unavailable(res) {
  res.statusCode = 404;
  return { error: { code: 'NOT_FOUND', message: '这首音频当前不可播放。' } };
}

export function activate(ctx) {
  const clientId = (process.env.LING_SPOTIFY_CLIENT_ID || '').trim();
  const library = createMusicLibrary(ctx.filesDir, { log: ctx.log });
  function requireManager(actor) {
    if (!actor) throw new MusicLibraryError(401, 'UNAUTHORIZED', '请重新登录后操作。');
    if (!canManage(actor)) throw new MusicLibraryError(403, 'FORBIDDEN', '只有书房管理员可以管理音乐。');
  }
  function manage(method, path, handler, options) {
    ctx.route(method, path, async input => {
      try {
        requireManager(input.actor);
        return await handler(input);
      } catch (error) {
        if (!(error instanceof MusicLibraryError)) throw error;
        input.res.statusCode = error.status;
        return { error: { code: error.code, message: error.message } };
      } finally {
        if (options?.streamBody && !input.req.complete) input.req.resume();
      }
    }, options);
  }
  ctx.route('GET', '/player-config', ({ actor }) => ({
    spotifyClientId: /^[a-f0-9]{32}$/i.test(clientId) ? clientId : null, dailyAudio: true, canManageMusic: canManage(actor)
  }));
  ctx.route('GET', '/daily-audio', () => library.daily());
  manage('GET', '/library', () => ({ tracks: library.library() }));
  manage('POST', '/library/upload', async input => {
    const result = await library.upload(input.req, input.query.filename, () => requireManager(input.currentActor));
    input.res.statusCode = result.created ? 201 : 200;
    return result;
  }, { streamBody: true });
  manage('PATCH', '/library/:id', ({ params, body }) => ({ track: library.edit(params.id, body) }));
  manage('DELETE', '/library/:id', ({ params }) => { library.remove(params.id); });
  manage('PUT', '/daily-playlist', ({ body }) => { library.publish(body); return library.daily(); });
  manage('POST', '/daily-playlist/withdraw', ({ body }) => { library.publish(body, true); return library.daily(); });
  ctx.route('GET', '/daily-audio/:id', async ({ req, res, params, actor }) => {
    const entry = library.resolve(params.id, canManage(actor));
    if (!entry) return unavailable(res);
    let file;
    try {
      if (!(await lstat(entry.file)).isFile()) return unavailable(res);
      file = await open(entry.file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
      const stat = await file.stat();
      if (!stat.isFile() || stat.size <= 0) return unavailable(res);
      const range = audioRange(req.headers.range, stat.size);
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Accept-Ranges', 'bytes');
      if (range === false) {
        res.statusCode = 416;
        res.setHeader('Content-Range', `bytes */${stat.size}`);
        res.end();
        return;
      }
      res.setHeader('Content-Type', entry.type);
      if (range) {
        res.statusCode = 206;
        res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${stat.size}`);
      }
      res.setHeader('Content-Length', range ? range.end - range.start + 1 : stat.size);
      await pipeline(file.createReadStream(range || {}), res);
    } catch (error) {
      if (['ENOENT', 'ELOOP'].includes(error.code) && !res.headersSent) return unavailable(res);
      if (!res.destroyed) throw error;
    } finally { await file?.close(); }
  });
}
