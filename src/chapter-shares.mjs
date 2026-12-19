import path from 'node:path';
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { atomicWriteJson, readJson } from './util.mjs';
import { forbiddenError, notFoundError, validationError, rateLimitError } from './errors.mjs';

const derive = promisify(scrypt);
const digest = token => createHash('sha256').update(token).digest('hex');

export function createChapterShares(dataDir, core, store) {
  const file = path.join(dataDir, 'chapter-shares.json');
  const read = () => readJson(file, '只读分享', []);
  const active = row => row.expiresAt > Date.now();
  const attempts = new Map();
  async function owner(actor, chapterId) {
    const access = await core.getChapterAccess(actor, chapterId);
    if (access.role !== 'owner') throw forbiddenError('只有书主可以管理分享');
    return access.chapter;
  }
  async function manage(actor, chapterId, method, id, body) {
    await owner(actor, chapterId);
    const rows = read().filter(active);
    if (method === 'GET') return { shares: rows.filter(row => row.chapterId === chapterId).map(({ id, expiresAt, passwordHash }) => ({ id, expiresAt, passwordProtected: Boolean(passwordHash) })) };
    if (method === 'DELETE') {
      const index = rows.findIndex(row => row.id === id && row.chapterId === chapterId);
      if (index < 0) throw notFoundError('分享不存在或已到期');
      rows.splice(index, 1);
      atomicWriteJson(file, rows);
      return { ok: true };
    }
    if (![1, 7, 30].includes(body.days)) throw validationError('有效期应为 1、7 或 30 天');
    const password = body.password ?? '';
    if (typeof password !== 'string' || password.length > 128 || (password.length > 0 && password.length < 8)) throw validationError('访问密码需为 8–128 字符，或留空');
    const salt = password ? randomBytes(16).toString('hex') : '';
    const passwordHash = password ? (await derive(password, salt, 32)).toString('hex') : '';
    const snapshot = await owner(actor, chapterId);
    const latest = read().filter(active);
    if (latest.length >= 100 || latest.filter(row => row.chapterId === chapterId).length >= 5) throw validationError('有效分享已达上限，请先撤销旧链接');
    const token = randomBytes(32).toString('hex');
    if (snapshot.content.length > 200000) throw validationError('本章超过试读分享长度上限');
    const row = { id: digest(token), chapterId, bookId: snapshot.bookId, ownerId: actor.id, title: snapshot.title, content: snapshot.content,
      expiresAt: Date.now() + body.days * 86400000, salt, passwordHash };
    atomicWriteJson(file, [...latest, row]);
    return { token, expiresAt: row.expiresAt };
  }
  async function open(body) {
    if (typeof body.token !== 'string' || !/^[a-f0-9]{64}$/.test(body.token)) throw notFoundError('分享无效或已到期');
    const id = digest(body.token);
    const find = () => {
      const row = read().find(row => row.id === id && active(row));
      if (!row) throw notFoundError('分享无效或已到期');
      try {
        store.getBook(row.bookId); // Reject books in the trash even if the chapter still exists.
        if (store.getChapter(row.chapterId).bookId === row.bookId && store.getBookRole(row.bookId, row.ownerId) === 'owner') return row;
      } catch { /* removed */ }
      throw notFoundError('分享无效或已到期');
    };
    const row = find();
    if (row.passwordHash) {
      const now = Date.now();
      for (const [key, item] of attempts) if (item.until <= now) attempts.delete(key);
      const item = attempts.get(id) || { count:0, until: now + 60000 };
      if (item.count >= 8) throw rateLimitError('请稍后重试', 60);
      if (typeof body.password !== 'string' || !body.password || body.password.length > 128) throw forbiddenError('需要访问密码');
      item.count++;
      attempts.set(id, item);
      const actual = await derive(body.password, row.salt, 32);
      if (!timingSafeEqual(actual, Buffer.from(row.passwordHash, 'hex'))) throw forbiddenError('访问密码错误');
      find(); // Revocation and expiry still apply during password verification.
    }
    return { title: row.title, content: row.content };
  }
  return { manage, open, clear: () => atomicWriteJson(file, []) };
}
