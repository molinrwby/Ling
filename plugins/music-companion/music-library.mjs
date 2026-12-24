import fs from 'node:fs';
import { open } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { AUDIO_TYPES, MAX_AUDIO_BYTES, MAX_PLAYLIST_TRACKS } from './audio-formats.mjs';

const idPattern = /^[0-9a-f]{64}$/;
const dateFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit'
});

export function musicDate(now = new Date()) {
  const { year, month, day } = Object.fromEntries(dateFormat.formatToParts(now).map(part => [part.type, part.value]));
  return `${year}-${month}-${day}`;
}

export class MusicLibraryError extends Error {
  constructor(status, code, message) {
    super(message);
    Object.assign(this, { status, code });
  }
}

const invalid = message => new MusicLibraryError(400, 'VALIDATION_ERROR', message);
const missing = () => new MusicLibraryError(404, 'NOT_FOUND', '这首音频已不存在。');
const tooLarge = () => new MusicLibraryError(413, 'PAYLOAD_TOO_LARGE', '每首音频最多 32 MiB。');

function text(value, max, required = true) {
  const clean = typeof value === 'string' ? value.trim() : null;
  if (clean === null || (required && !clean) || clean.length > max || /[\u0000-\u001f\u007f]/.test(clean)) {
    throw invalid(`请填写有效的文字，最多 ${max} 个字符。`);
  }
  return clean;
}

function optionalFile(file) {
  try { return fs.lstatSync(file); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

function readJson(file) {
  if (!optionalFile(file)?.isFile()) return null;
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function unlinkIfPresent(file) {
  try { fs.unlinkSync(file); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

function writeJson(file, data) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(data), { flag: 'wx', mode: 0o600 });
    fs.renameSync(temporary, file);
  } finally { unlinkIfPresent(temporary); }
}

function looksLikeAudio(header, ext) {
  const tag = header.toString('latin1');
  switch (ext) {
    case '.mp3': return tag.startsWith('ID3') || (header[0] === 0xff && (header[1] & 0xe0) === 0xe0 && (header[1] & 0x06) !== 0);
    case '.aac': return header[0] === 0xff && (header[1] & 0xf6) === 0xf0;
    case '.m4a': return tag.slice(4, 8) === 'ftyp';
    case '.flac': return tag.startsWith('fLaC');
    case '.wav': return /^(RIFF|RF64)/.test(tag) && tag.slice(8, 12) === 'WAVE';
    case '.ogg':
    case '.opus': return tag.startsWith('OggS');
    default: return false;
  }
}

export function createMusicLibrary(directory, { clock = () => new Date(), log = () => {} } = {}) {
  const playlistPath = path.join(directory, 'daily.json');

  function trackRecord(id) {
    if (typeof id !== 'string' || !idPattern.test(id)) return null;
    const folder = path.join(directory, id);
    if (!optionalFile(folder)?.isDirectory()) return null;
    const metadata = readJson(path.join(folder, 'track.json'));
    if (!metadata || !Object.hasOwn(AUDIO_TYPES, metadata.ext)) return null;
    const file = path.join(folder, 'audio' + metadata.ext);
    const stat = optionalFile(file);
    if (!stat?.isFile() || !stat.size) return null;
    return {
      track: { id, title: metadata.title, artist: metadata.artist, bytes: stat.size },
      folder, file, ext: metadata.ext, type: AUDIO_TYPES[metadata.ext]
    };
  }

  function currentPlaylist(date) {
    const playlist = readJson(playlistPath);
    return playlist?.date === date ? playlist : null;
  }

  function daily() {
    const date = musicDate(clock());
    const playlist = currentPlaylist(date);
    const tracks = playlist?.trackIds.map(id => trackRecord(id)?.track).filter(Boolean) || [];
    return { date, playlist, tracks };
  }

  function resolve(id, canManage) {
    if (!canManage && !currentPlaylist(musicDate(clock()))?.trackIds.includes(id)) return null;
    return trackRecord(id);
  }

  function library() {
    if (!optionalFile(directory)?.isDirectory()) return [];
    return fs.readdirSync(directory).filter(id => idPattern.test(id)).map(id => trackRecord(id)?.track)
      .filter(Boolean).sort((a, b) => a.title.localeCompare(b.title, 'zh-CN') || a.id.localeCompare(b.id));
  }

  async function upload(req, filename, authorize) {
    const name = text(filename, 255);
    const ext = path.extname(name).toLowerCase();
    if (!Object.hasOwn(AUDIO_TYPES, ext)) throw new MusicLibraryError(415, 'UNSUPPORTED_MEDIA_TYPE', '请选择支持的标准音频文件。');
    if (req.headers['content-type'] !== 'application/octet-stream') {
      throw new MusicLibraryError(415, 'UNSUPPORTED_MEDIA_TYPE', '请选择音频文件后上传。');
    }
    if (Number(req.headers['content-length']) > MAX_AUDIO_BYTES) throw tooLarge();
    const title = text(name.slice(0, -ext.length).slice(0, 120), 120);
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const temporary = fs.mkdtempSync(path.join(directory, 'upload-'));
    const file = path.join(temporary, 'audio' + ext);
    const metadata = path.join(temporary, 'track.json');
    let committed = false;
    try {
      const target = await open(file, 'wx', 0o600);
      const hash = createHash('sha256');
      const header = Buffer.alloc(16);
      let size = 0;
      try {
        for await (const chunk of req.iterator({ destroyOnReturn: false })) {
          if (size < header.length) chunk.copy(header, size, 0, Math.min(chunk.length, header.length - size));
          size += chunk.length;
          if (size > MAX_AUDIO_BYTES) throw tooLarge();
          hash.update(chunk);
          await target.writeFile(chunk);
        }
      } finally { await target.close(); }
      if (size < 16 || !looksLikeAudio(header, ext)) throw invalid('文件内容与所选音频格式不匹配。');
      authorize();
      const id = hash.digest('hex');
      const existing = trackRecord(id);
      if (existing) return { track: existing.track, created: false };
      const folder = path.join(directory, id);
      if (optionalFile(folder)?.isDirectory()) {
        // A previous removal may have freed the audio before its metadata was removed.
        unlinkIfPresent(path.join(folder, 'track.json'));
        fs.rmdirSync(folder);
      }
      fs.writeFileSync(metadata, JSON.stringify({ title, artist: '', ext }), { flag: 'wx', mode: 0o600 });
      fs.renameSync(temporary, folder);
      committed = true;
      return { track: { id, title, artist: '', bytes: size }, created: true };
    } finally {
      if (!committed) {
        unlinkIfPresent(file);
        unlinkIfPresent(metadata);
        fs.rmdirSync(temporary);
      }
    }
  }

  function edit(id, body) {
    const record = trackRecord(id);
    if (!record) throw missing();
    const title = text(body?.title, 120), artist = text(body?.artist ?? '', 120, false);
    writeJson(path.join(record.folder, 'track.json'), { title, artist, ext: record.ext });
    return { ...record.track, title, artist };
  }

  function remove(id) {
    const record = trackRecord(id);
    if (!record) throw missing();
    if (currentPlaylist(musicDate(clock()))?.trackIds.includes(id)) {
      throw new MusicLibraryError(409, 'TRACK_IN_PLAYLIST', '请先从今日歌单移除此曲并重新发布，或撤下今日歌单。');
    }
    fs.unlinkSync(record.file);
    try {
      unlinkIfPresent(path.join(record.folder, 'track.json'));
      fs.rmdirSync(record.folder);
    } catch (error) { log('音频已删除，曲目目录清理失败。', error.code); }
  }

  function publish(body, withdraw = false) {
    const date = musicDate(clock());
    const current = currentPlaylist(date);
    if (date !== body?.date || (current?.id ?? null) !== body?.expectedId) {
      throw new MusicLibraryError(409, 'PLAYLIST_CHANGED', '日期或已发布歌单已变化，请刷新后再操作。');
    }
    if (withdraw) { unlinkIfPresent(playlistPath); return; }
    const title = text(body.title, 80);
    const ids = body.trackIds;
    if (!Array.isArray(ids) || !ids.length || ids.length > MAX_PLAYLIST_TRACKS || new Set(ids).size !== ids.length) {
      throw invalid(`歌单需要包含 1–${MAX_PLAYLIST_TRACKS} 首不同的曲目。`);
    }
    if (!ids.every(id => trackRecord(id))) throw invalid('曲库已变化，请刷新后重新选曲。');
    writeJson(playlistPath, { id: randomUUID(), date, title, trackIds: ids });
  }

  return { daily, library, upload, edit, remove, publish, resolve };
}

export function audioRange(value, size) {
  if (value === undefined) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!match || (!match[1] && !match[2])) return false;
  const from = match[1] ? Number(match[1]) : null;
  const to = match[2] ? Number(match[2]) : null;
  if ([from, to].some(number => number !== null && !Number.isSafeInteger(number))) return false;
  const start = from ?? Math.max(0, size - to);
  const end = from === null || to === null ? size - 1 : Math.min(size - 1, to);
  return start <= end ? { start, end } : false;
}
