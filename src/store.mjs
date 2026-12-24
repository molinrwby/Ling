import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { AppError, conflictError, notFoundError, validationError } from './errors.mjs';
import { countWords } from '../public/js/shared/metrics.js';
import { atomicWriteJson, clone, nowIso, readJson, safeUnlink } from './util.mjs';
import { APP_VERSION, LIBRARY_VERSION } from './compat.mjs';
import { currentGrants, manuscriptGrant, normalizeManuscriptGrants, requireManuscriptOwner, sliceManuscriptPreview } from './manuscript-access.mjs';

export { APP_VERSION, LIBRARY_VERSION };
export const BOOK_ROLES = ['editor', 'viewer'];
export const CARD_STATUSES = ['idea', 'planned', 'writing', 'done'];
export const DOC_TYPES = ['plain', 'markdown', 'rich'];
export const LIMITS = {
  bookTitle: 100,
  author: 80,
  description: 2000,
  chapterTitle: 200,
  content: 2_000_000,
  tags: 24,
  tagLength: 24,
  volumeTitle: 60,
  outlineSummary: 6000,
  cardTitle: 120,
  cardContent: 5000,
  maxCards: 200,
  maxSnapshots: 60
};

function requireObject(value, label = '请求内容') {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw validationError(`${label}必须是一个 JSON 对象`);
  }
  return value;
}

function normalizeLine(value, label, maxLength, { required = false } = {}) {
  if (typeof value !== 'string') throw validationError(`${label}必须是文本`);
  const clean = value.replace(/[\u0000\r\n\t]+/g, ' ').trim();
  if (required && clean.length === 0) throw validationError(`${label}不能为空`);
  if (clean.length > maxLength) throw validationError(`${label}不能超过 ${maxLength} 个字符`);
  return clean;
}

function normalizeDescription(value) {
  if (value === undefined) return '';
  if (typeof value !== 'string') throw validationError('书籍简介必须是文本');
  const clean = value.replace(/\u0000/g, '').replace(/\r\n?/g, '\n').trim();
  if (clean.length > LIMITS.description) throw validationError(`书籍简介不能超过 ${LIMITS.description} 个字符`);
  return clean;
}

function normalizeContent(value) {
  if (typeof value !== 'string') throw validationError('正文必须是文本');
  const clean = value.replace(/\u0000/g, '').replace(/\r\n?/g, '\n');
  if (clean.length > LIMITS.content) throw validationError(`单章正文不能超过 ${LIMITS.content.toLocaleString('en-US')} 个字符`);
  return clean;
}

function normalizeHtml(value) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw validationError('富文本预览必须是文本');
  if (value.length > LIMITS.content * 4) throw validationError('富文本内容过大');
  return value.replace(/\u0000/g, '');
}

function normalizeRev(value) {
  if (value === undefined) return undefined;
  if (!Number.isInteger(value) || value < 1) throw validationError('rev 必须是正整数');
  return value;
}

function normalizeDocType(value, fallback = 'markdown') {
  if (value === undefined || value === null) return fallback;
  if (!DOC_TYPES.includes(value)) throw validationError('文档类型只能是 plain、markdown 或 rich');
  return value;
}

function normalizeTags(value, fallback = []) {
  if (value === undefined) return [...fallback];
  if (!Array.isArray(value)) throw validationError('章节标签必须是文本数组');
  const result = [];
  for (const raw of value) {
    if (typeof raw !== 'string') throw validationError('章节标签必须是文本数组');
    const tag = raw.replace(/[\u0000\r\n\t]+/g, ' ').trim().replace(/^#/, '');
    if (!tag) continue;
    if (tag.length > LIMITS.tagLength) throw validationError(`单个标签不能超过 ${LIMITS.tagLength} 个字符`);
    if (!result.includes(tag)) result.push(tag);
    if (result.length > LIMITS.tags) throw validationError(`标签最多 ${LIMITS.tags} 个`);
  }
  return result;
}

function normalizeIdList(value, label) {
  if (!Array.isArray(value) || value.some((id) => typeof id !== 'string')) throw validationError(`${label}必须是 id 数组`);
  return value;
}

const MIGRATION_BACKUP_ITEMS = [
  'library.json', 'chapters', 'history', 'collab',
  'plugin-config.json', 'plugin-data', 'plugin-history', 'plugin-lifecycle.json',
  'accounts.json', 'auth.json', 'app-settings.json'
];

/** 统计单文件或目录树的文件数与字节数，用于迁移备份清单核验。 */
function migrationItemStats(target) {
  const stat = fs.statSync(target);
  if (!stat.isDirectory()) return { files: 1, bytes: stat.size };
  let files = 0;
  let bytes = 0;
  for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
    if (entry.isFile()) { files += 1; bytes += fs.statSync(path.join(target, entry.name)).size; }
    else if (entry.isDirectory()) {
      const nested = migrationItemStats(path.join(target, entry.name));
      files += nested.files;
      bytes += nested.bytes;
    }
  }
  return { files, bytes };
}

/**
 * 迁移前同步备份旧数据。先写入临时目录，校验文件数和字节数并写入清单后再原子改名；
 * 任一步骤失败都会清理临时目录并抛错，调用方据此中止迁移，绝不继续改写原数据。
 * 返回相对 dataDir 的备份位置（使用正斜杠），供迁移元数据记录与审计。
 */
export function backupBeforeMigration(dataDir, label = 'pre-migration') {
  const source = path.resolve(dataDir);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupRoot = path.join(source, 'migrations-backup');
  const target = path.join(backupRoot, `${label}-${stamp}-${randomUUID().slice(0, 6)}`);
  const temp = path.join(backupRoot, `.${label}-${randomUUID()}.tmp`);
  const createdAt = nowIso();
  try {
    fs.mkdirSync(backupRoot, { recursive: true });
    fs.mkdirSync(temp, { recursive: true });
    const items = [];
    for (const name of MIGRATION_BACKUP_ITEMS) {
      const from = path.join(source, name);
      if (!fs.existsSync(from)) continue;
      const expected = migrationItemStats(from);
      const to = path.join(temp, name);
      fs.cpSync(from, to, { recursive: true, force: true, errorOnExist: false });
      const actual = migrationItemStats(to);
      if (actual.files !== expected.files || actual.bytes !== expected.bytes) {
        throw new Error(`原文件与备份不一致：${name}`);
      }
      items.push({ name, type: fs.statSync(from).isDirectory() ? 'directory' : 'file', files: expected.files, bytes: expected.bytes });
    }
    if (!items.some((item) => item.name === 'library.json')) throw new Error('没有找到需要备份的 library.json');
    const manifest = {
      format: 'ling-migration-backup',
      version: 1,
      label,
      createdAt,
      fileCount: items.reduce((sum, item) => sum + item.files, 0),
      totalBytes: items.reduce((sum, item) => sum + item.bytes, 0),
      items
    };
    atomicWriteJson(path.join(temp, 'manifest.json'), manifest);
    fs.renameSync(temp, target);
  } catch (error) {
    try { fs.rmSync(temp, { recursive: true, force: true }); } catch { /* 保留原始错误 */ }
    throw new Error(`迁移前备份失败，已中止迁移以保护原数据：${error.message}`);
  }
  return path.relative(source, target).replaceAll(path.sep, '/');
}

function migrateV1Library(library, { backup = null, migratedAt = nowIso() } = {}) {
  const migrated = clone(library);
  migrated.version = LIBRARY_VERSION;
  migrated.books = (migrated.books || []).map((book) => ({
    ...book,
    ownerId: null,
    members: [],
    defaultDocType: 'markdown',
    volumes: [],
    outline: { summary: '', cards: [] },
    trashedAt: null,
    trashedBy: null
  }));
  migrated.trash = { chapters: [] };
  if (!migrated.meta || typeof migrated.meta !== 'object') migrated.meta = {};
  migrated.meta.migratedFromVersion = 1;
  migrated.meta.migratedAt = migratedAt;
  migrated.meta.migrationBackup = backup;
  return migrated;
}

export class Store {
  constructor(dataDir) {
    this.dataDir = path.resolve(dataDir);
    this.libraryPath = path.join(this.dataDir, 'library.json');
    this.chaptersDir = path.join(this.dataDir, 'chapters');
    this.historyDir = path.join(this.dataDir, 'history');
    this.collabDir = path.join(this.dataDir, 'collab');
    this.pluginDataDir = path.join(this.dataDir, 'plugin-data');
    this.pluginConfigPath = path.join(this.dataDir, 'plugin-config.json');
    this.backupsDir = path.join(this.dataDir, 'backups');
    this.library = null;
  }

  init() {
    // init is called again after a full restore, even when chapter IDs match.
    this.catalog?.clear();
    fs.mkdirSync(this.chaptersDir, { recursive: true });
    fs.mkdirSync(this.historyDir, { recursive: true });
    fs.mkdirSync(this.collabDir, { recursive: true });
    fs.mkdirSync(this.pluginDataDir, { recursive: true });

    if (!fs.existsSync(this.libraryPath)) {
      this.library = { version: LIBRARY_VERSION, books: [], trash: { chapters: [] }, meta: { createdAt: nowIso() } };
      this._persist();
      return this;
    }

    let raw;
    try {
      raw = JSON.parse(fs.readFileSync(this.libraryPath, 'utf8'));
    } catch (error) {
      throw new Error(`书库文件无法解析，已停止写入以保护原文件：${this.libraryPath}（${error.message}）`);
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('书库文件格式不正确：顶层应是一个对象。');
    if (raw.version === 1) {
      // 强制先完整备份并校验，再允许任何章节或索引写入；备份失败时 init() 直接抛错。
      const migrationBackup = backupBeforeMigration(this.dataDir, 'v1-library');
      this.library = migrateV1Library(raw, { backup: migrationBackup });
      for (const book of this.library.books) {
        for (const chapterId of book.chapterIds || []) {
          const filePath = path.join(this.chaptersDir, `${chapterId}.json`);
          if (!fs.existsSync(filePath)) continue;
          const chapter = JSON.parse(fs.readFileSync(filePath, 'utf8'));
          chapter.volumeId = chapter.volumeId ?? null;
          chapter.tags = Array.isArray(chapter.tags) ? chapter.tags : [];
          chapter.docType = DOC_TYPES.includes(chapter.docType) ? chapter.docType : 'markdown';
          chapter.html = typeof chapter.html === 'string' ? chapter.html : '';
          atomicWriteJson(filePath, chapter);
        }
      }
      this._persist();
    } else if (raw.version === LIBRARY_VERSION) {
      this.library = raw;
    } else {
      throw new Error(`不支持的书库版本：${String(raw.version)}。当前版本为 ${LIBRARY_VERSION}。`);
    }

    if (!Array.isArray(this.library.books)) throw new Error('书库文件格式不正确：books 应为数组。');
    if (!this.library.trash || !Array.isArray(this.library.trash.chapters)) this.library.trash = { chapters: [] };
    if (!this.library.meta || typeof this.library.meta !== 'object') this.library.meta = {};
    for (const book of this.library.books) {
      if (!book || typeof book.id !== 'string' || !Array.isArray(book.chapterIds)) {
        throw new Error('书库文件格式不正确：存在缺少 id 或 chapterIds 的书籍记录。');
      }
      this._normalizeBookRecord(book);
    }
    return this;
  }

  _normalizeBookRecord(book) {
    if (!Array.isArray(book.members)) book.members = [];
    if (!Array.isArray(book.volumes)) book.volumes = [];
    if (!book.outline || typeof book.outline !== 'object') book.outline = { summary: '', cards: [] };
    if (!Array.isArray(book.outline.cards)) book.outline.cards = [];
    if (typeof book.outline.summary !== 'string') book.outline.summary = '';
    if (!DOC_TYPES.includes(book.defaultDocType)) book.defaultDocType = 'markdown';
    if (book.ownerId === undefined) book.ownerId = null;
    if (!('trashedAt' in book)) book.trashedAt = null;
    if (!('trashedBy' in book)) book.trashedBy = null;
    return book;
  }

  _persist() { atomicWriteJson(this.libraryPath, this.library); }

  _chapterPath(chapterId) { return path.join(this.chaptersDir, `${chapterId}.json`); }

  _normalizeChapterRecord(chapter) {
    chapter.volumeId = chapter.volumeId ?? null;
    chapter.tags = Array.isArray(chapter.tags) ? chapter.tags : [];
    chapter.docType = DOC_TYPES.includes(chapter.docType) ? chapter.docType : 'markdown';
    chapter.html = typeof chapter.html === 'string' ? chapter.html : '';
    return chapter;
  }

  _getBookRef(bookId) {
    const book = this.library.books.find((item) => item.id === bookId && !item.trashedAt);
    if (!book) throw notFoundError('没有找到这本书');
    return book;
  }

  _getAnyBookRef(bookId) {
    const book = this.library.books.find((item) => item.id === bookId);
    if (!book) throw notFoundError('没有找到这本书');
    return book;
  }

  _locateChapter(chapterId, { allowTrashed = false } = {}) {
    for (const book of this.library.books) {
      const index = book.chapterIds.indexOf(chapterId);
      if (index !== -1) {
        if (book.trashedAt && !allowTrashed) break;
        return { book, index };
      }
    }
    if (allowTrashed) {
      const record = this.library.trash.chapters.find((item) => item.id === chapterId);
      if (record) {
        const book = this.library.books.find((item) => item.id === record.bookId);
        if (book) return { book, index: record.index, trashed: true };
      }
    }
    throw notFoundError('没有找到这一章');
  }

  _readChapter(chapterId, { allowTrashed = false } = {}) {
    try {
      const chapter = JSON.parse(fs.readFileSync(this._chapterPath(chapterId), 'utf8'));
      if (!chapter || chapter.id !== chapterId) throw new Error(`章节文件内容与文件名不一致：${chapterId}`);
      if (!allowTrashed) {
        const trashed = this.library.trash.chapters.some((item) => item.id === chapterId);
        if (trashed) throw notFoundError('没有找到这一章');
      }
      return this._normalizeChapterRecord(chapter);
    } catch (error) {
      if (error instanceof AppError) throw error;
      if (error.code === 'ENOENT') throw notFoundError('没有找到这一章');
      throw error;
    }
  }

  _writeChapter(chapter) {
    atomicWriteJson(this._chapterPath(chapter.id), chapter);
    this.catalog?.forget(chapter.id);
  }

  _catalogMeta(id) {
    const read = () => this._chapterMeta(this._readChapter(id));
    if (!this.catalog || this.library.trash.chapters.some(c => c.id === id)) return read();
    const stat = fs.statSync(this._chapterPath(id), { bigint: true, throwIfNoEntry: false });
    if (!stat) return read();
    return this.catalog.lookup(id, `${stat.ino}:${stat.mtimeNs}:${stat.ctimeNs}:${stat.size}`, read);
  }

  _chapterMeta(chapter) {
    return {
      id: chapter.id,
      bookId: chapter.bookId,
      title: chapter.title,
      wordCount: countWords(chapter.content),
      volumeId: chapter.volumeId || null,
      tags: [...(chapter.tags || [])],
      docType: chapter.docType || 'markdown',
      createdAt: chapter.createdAt,
      updatedAt: chapter.updatedAt,
      rev: chapter.rev
    };
  }

  _bookView(book) {
    const chapters = book.chapterIds.map((chapterId) => this._catalogMeta(chapterId));
    return {
      id: book.id,
      title: book.title,
      author: book.author,
      description: book.description,
      createdAt: book.createdAt,
      updatedAt: book.updatedAt,
      rev: book.rev,
      ownerId: book.ownerId || null,
      members: clone(book.members || []),
      volumes: clone(book.volumes || []),
      defaultDocType: book.defaultDocType || 'markdown',
      docType: book.defaultDocType || 'markdown',
      outline: clone(book.outline || { summary: '', cards: [] }),
      chapters,
      chapterCount: chapters.length,
      wordCount: chapters.reduce((total, chapter) => total + chapter.wordCount, 0)
    };
  }

  _touchBook(book) {
    book.updatedAt = nowIso();
    book.rev += 1;
  }

  /* ------------------------------ 书稿可见性 ------------------------------ */

  getBookRole(bookId, userId) {
    const book = this._getAnyBookRef(bookId);
    if (!book.ownerId) return 'owner';
    if (book.ownerId === userId) return 'owner';
    const member = (book.members || []).find((item) => item.userId === userId);
    return member ? member.role : null;
  }

  getAllBookAccess() {
    return this.library.books.filter((book) => !book.trashedAt).map((book) => ({
      id: book.id,
      ownerId: book.ownerId || null,
      members: clone(book.members || [])
    }));
  }

  ownsAnyBook(userId) { return this.library.books.some((book) => book.ownerId === userId); }

  listBooksForDisposition(ownerId) {
    return this.library.books.filter(book => book.ownerId === ownerId).map(book => ({
      id: book.id, title: book.title, updatedAt: book.updatedAt, trashedAt: book.trashedAt || null,
      ownerId: book.ownerId, collaboratorCount: (book.members || []).length
    }));
  }

  transferBooksForDisposition(sourceId, targetId, bookIds) {
    const previous = this.library;
    const owned = previous.books.filter(book => book.ownerId === sourceId);
    const selected = bookIds === null ? new Set(owned.map(book => book.id)) : new Set(bookIds);
    const affected = owned.filter(book => selected.has(book.id));
    if (affected.length !== selected.size) throw conflictError('部分书稿已不属于该用户，请刷新后重试');
    if (affected.length) {
      const timestamp = nowIso();
      this.library = {
        ...previous,
        books: previous.books.map(book => {
          if (!selected.has(book.id)) return book;
          const updated = { ...book, ownerId: targetId, updatedAt: timestamp, rev: book.rev + 1,
            members: (book.members || []).filter(member => member.userId !== targetId && member.userId !== sourceId) };
          // A new book owner must opt in before the prior owner's plugin grants can be used.
          delete updated.pluginAccess;
          delete updated.readingOffer;
          updated.readingOwnerKey = randomUUID();
          return updated;
        })
      };
      try { this._persist(); }
      catch (error) { this.library = previous; throw error; }
    }
    return { transferredIds: affected.map(book => book.id), remainingCount: owned.length - affected.length };
  }

  getLibrary(userId = null) {
    const books = this.library.books.filter((book) => !book.trashedAt && (!userId || this.getBookRole(book.id, userId)));
    return { books: books.map((book) => this._bookView(book)) };
  }

  getBook(bookId) { return this._bookView(this._getBookRef(bookId)); }

  getManuscriptPolicy(bookId, actorId, { localMode = false } = {}) {
    const book = this._getBookRef(bookId);
    requireManuscriptOwner(book, actorId, localMode);
    return { grants: currentGrants(book) };
  }

  setManuscriptPolicy(bookId, actorId, grants, { localMode = false } = {}) {
    const book = this._getBookRef(bookId);
    requireManuscriptOwner(book, actorId, localMode);
    const normalized = normalizeManuscriptGrants(grants);
    if (normalized.some((grant) => grant.chapterIds.some((id) => !book.chapterIds.includes(id)))) {
      throw validationError('所选章节必须属于本书且未进入回收站');
    }
    const previous = book.pluginAccess;
    if (normalized.length) book.pluginAccess = { ownerId: book.ownerId ?? null, grants: normalized };
    else delete book.pluginAccess;
    try { this._persist(); }
    catch (error) {
      if (previous === undefined) delete book.pluginAccess;
      else book.pluginAccess = previous;
      throw error;
    }
    return { grants: clone(normalized) };
  }

  _eligibleManuscriptGrant(book, { pluginId, actorId, localMode, ownerIsActive }) {
    if (!actorId || book.trashedAt || !(book.ownerId ? ownerIsActive(book.ownerId) : localMode)) return null;
    const grant = manuscriptGrant(book, pluginId);
    if (!grant) return null;
    if (book.ownerId === actorId || (localMode && !book.ownerId)) return grant;
    return grant.audience === 'members' && book.members.some((entry) => entry.userId === actorId && BOOK_ROLES.includes(entry.role)) ? grant : null;
  }

  _manuscriptProjection(book, grant) {
    const selected = new Set(grant.chapterIds);
    const chapters = book.chapterIds.filter((id) => selected.has(id))
      .map((id) => ({ id, title: this._catalogMeta(id).title }));
    return { id: book.id, title: book.title, author: book.author, description: book.description, access: grant.access, chapters };
  }

  listPluginManuscripts(scope) {
    const books = [];
    for (const book of this.library.books) {
      const grant = this._eligibleManuscriptGrant(book, scope);
      if (grant) books.push(this._manuscriptProjection(book, grant));
    }
    return books;
  }

  getPluginManuscript(scope, bookId) {
    const book = this.library.books.find((item) => item.id === bookId);
    const grant = book && this._eligibleManuscriptGrant(book, scope);
    return grant ? this._manuscriptProjection(book, grant) : null;
  }

  getPluginManuscriptChapter(scope, bookId, chapterId) {
    const book = this.library.books.find((item) => item.id === bookId);
    const grant = book && this._eligibleManuscriptGrant(book, scope);
    if (!grant || !grant.chapterIds.includes(chapterId) || !book.chapterIds.includes(chapterId)) return null;
    const { id, title, content } = this._readChapter(chapterId);
    const text = content ?? '';
    return { id, bookId, title, ...(grant.access === 'preview' ? sliceManuscriptPreview(text) : { content: text, truncated: false }) };
  }

  getVisibleBookTitle(bookId, userId) {
    const book = this.library.books.find((item) => item.id === bookId && !item.trashedAt);
    if (!book || !userId) return null;
    if (book.ownerId && book.ownerId !== userId && !(book.members || []).some((member) => member.userId === userId)) return null;
    return book.title;
  }

  getReadingBook(bookId, ownerId, ownerKey) {
    const book = this.library.books.find(item => item.id === bookId && !item.trashedAt && item.ownerId === ownerId);
    if (!book || (ownerKey !== undefined && ownerKey !== (book.readingOwnerKey || 'original'))) return null;
    const volumes = (book.volumes || []).map(({ id, title }) => ({ id, title, chapters: [] }));
    const loose = { title: '正文', chapters: [] };
    const byId = new Map(volumes.map(volume => [volume.id, volume]));
    for (const id of book.chapterIds) {
      const chapter = this._catalogMeta(id);
      (byId.get(chapter.volumeId) || loose).chapters.push({ id, title: chapter.title });
    }
    return { id: book.id, title: book.title, author: book.author, format: 'DRAFT', ownerKey: book.readingOwnerKey || 'original',
      volumes: [...volumes, loose].filter(volume => volume.chapters.length).map(({ title, chapters }) => ({ title, chapters })) };
  }

  getReadingChapter(bookId, ownerId, chapterId, ownerKey) {
    const book = this.library.books.find(item => item.id === bookId && !item.trashedAt && item.ownerId === ownerId);
    if (!book || (ownerKey !== undefined && ownerKey !== (book.readingOwnerKey || 'original')) || !book.chapterIds.includes(chapterId)) return null;
    return this._readChapter(chapterId).content ?? '';
  }

  readingOffers(ownerIsActive) {
    return this.library.books.filter(book => !book.trashedAt && book.readingOffer && book.ownerId && ownerIsActive(book.ownerId))
      .map(({ id, title, author, ownerId, readingOffer }) => ({ bookId: id, title, author, ownerId, ...readingOffer }));
  }

  setReadingOffer(bookId, ownerId, offer) {
    const book = this._getBookRef(bookId);
    if (book.ownerId !== ownerId) throw forbiddenError('只有书主可以授权推荐自己的书稿');
    const previous = book.readingOffer;
    if (offer) book.readingOffer = offer;
    else delete book.readingOffer;
    try { this._persist(); }
    catch (error) {
      if (previous) book.readingOffer = previous;
      else delete book.readingOffer;
      throw error;
    }
  }

  claimLegacyBooks(userId) {
    let count = 0;
    for (const book of this.library.books) {
      if (!book.ownerId) {
        book.ownerId = userId;
        book.updatedAt = nowIso();
        count += 1;
      }
    }
    if (count) this._persist();
    return count;
  }

  addMember(bookId, userId, role, addedBy = null) {
    if (!BOOK_ROLES.includes(role)) throw validationError('成员角色只能是 editor 或 viewer');
    const book = this._getBookRef(bookId);
    if (book.ownerId === userId) throw validationError('书主已经在成员中');
    const existing = book.members.find((item) => item.userId === userId);
    if (existing) existing.role = role;
    else book.members.push({ userId, role, addedAt: nowIso(), addedBy });
    book.updatedAt = nowIso();
    this._persist();
    return this._bookView(book);
  }

  removeMember(bookId, userId) {
    const book = this._getBookRef(bookId);
    book.members = book.members.filter((item) => item.userId !== userId);
    book.updatedAt = nowIso();
    this._persist();
    return this._bookView(book);
  }

  transferOwner(bookId, newOwnerId, previousOwnerId) {
    const book = this._getBookRef(bookId);
    if (!newOwnerId) throw validationError('必须指定新的书主');
    if (book.ownerId !== newOwnerId) {
      delete book.pluginAccess;
      delete book.readingOffer;
      book.readingOwnerKey = randomUUID();
    }
    book.ownerId = newOwnerId;
    book.members = book.members.filter((item) => item.userId !== newOwnerId);
    if (previousOwnerId && previousOwnerId !== newOwnerId) {
      const existing = book.members.find((item) => item.userId === previousOwnerId);
      if (existing) existing.role = 'editor';
      else book.members.push({ userId: previousOwnerId, role: 'editor', addedAt: nowIso(), addedBy: newOwnerId });
    }
    book.updatedAt = nowIso();
    this._persist();
    return this._bookView(book);
  }

  /* ------------------------------ 书籍 ------------------------------ */

  createBook(input, { ownerId = null } = {}) {
    const data = requireObject(input);
    const title = normalizeLine(data.title, '书名', LIMITS.bookTitle, { required: true });
    const author = data.author === undefined ? '' : normalizeLine(data.author, '作者', LIMITS.author);
    const description = normalizeDescription(data.description);
    const defaultDocType = normalizeDocType(data.defaultDocType ?? data.docType, 'markdown');
    const timestamp = nowIso();
    const book = {
      id: `bk_${randomUUID()}`,
      title, author, description,
      ownerId,
      members: [],
      defaultDocType,
      volumes: [],
      outline: { summary: '', cards: [] },
      createdAt: timestamp,
      updatedAt: timestamp,
      rev: 1,
      chapterIds: [],
      trashedAt: null,
      trashedBy: null
    };
    this.library.books.push(book);
    this._persist();
    return this._bookView(book);
  }

  updateBook(bookId, patch) {
    const book = this._getBookRef(bookId);
    const data = requireObject(patch);
    const rev = normalizeRev(data.rev);
    if (rev !== undefined && rev !== book.rev) throw conflictError('这本书的资料已在别处更新，请先查看最新版本', this._bookView(book));

    let changed = false;
    if (Object.prototype.hasOwnProperty.call(data, 'title')) {
      const title = normalizeLine(data.title, '书名', LIMITS.bookTitle, { required: true });
      if (title !== book.title) { book.title = title; changed = true; }
    }
    if (Object.prototype.hasOwnProperty.call(data, 'author')) {
      const author = normalizeLine(data.author, '作者', LIMITS.author);
      if (author !== book.author) { book.author = author; changed = true; }
    }
    if (Object.prototype.hasOwnProperty.call(data, 'description')) {
      const description = normalizeDescription(data.description);
      if (description !== book.description) { book.description = description; changed = true; }
    }
    if (data.defaultDocType !== undefined || data.docType !== undefined) {
      const defaultDocType = normalizeDocType(data.defaultDocType ?? data.docType, book.defaultDocType);
      if (defaultDocType !== book.defaultDocType) { book.defaultDocType = defaultDocType; changed = true; }
    }
    if (changed) { this._touchBook(book); this._persist(); }
    return this._bookView(book);
  }

  deleteBook(bookId, { actorId = null } = {}) {
    const book = this._getBookRef(bookId);
    const view = this._bookView(book);
    book.trashedAt = nowIso();
    book.trashedBy = actorId;
    delete book.readingOffer;
    book.readingOwnerKey = randomUUID();
    book.updatedAt = book.trashedAt;
    this._persist();
    return view;
  }

  restoreBook(bookId) {
    const book = this._getAnyBookRef(bookId);
    if (!book.trashedAt) throw conflictError('这本书不在回收站中');
    if (this.library.books.some((item) => item.id !== bookId && !item.trashedAt && item.title === book.title)) {
      throw conflictError('书架上已经有同名的书，请先重命名后再恢复');
    }
    book.trashedAt = null;
    book.trashedBy = null;
    book.updatedAt = nowIso();
    this._persist();
    return this._bookView(book);
  }

  trashedBookChapterIds(bookId) {
    const book = this._getAnyBookRef(bookId);
    if (!book.trashedAt) throw conflictError('请先将书籍移入回收站再彻底删除');
    const chapterIds = new Set(book.chapterIds);
    for (const record of this.library.trash.chapters) if (record.bookId === bookId) chapterIds.add(record.id);
    return chapterIds;
  }

  permanentDeleteBook(bookId) {
    const chapterIds = this.trashedBookChapterIds(bookId);
    for (const chapterId of chapterIds) {
      safeUnlink(this._chapterPath(chapterId));
      this.catalog?.forget(chapterId);
      safeUnlink(path.join(this.collabDir, `${chapterId}.bin`));
      safeUnlink(path.join(this.dataDir, 'chapter-comments', `${chapterId}.json`));
      safeUnlink(path.join(this.dataDir, 'chapter-revisions', `${chapterId}.json`));
      fs.rmSync(path.join(this.historyDir, chapterId), { recursive: true, force: true });
    }
    this.library.trash.chapters = this.library.trash.chapters.filter((item) => item.bookId !== bookId);
    this.library.books = this.library.books.filter((item) => item.id !== bookId);
    this._persist();
    return { ok: true, id: bookId };
  }

  /* ------------------------------ 章节、卷与结构 ------------------------------ */

  _nextChapterTitle(book) {
    const used = new Set(book.chapterIds.map((chapterId) => this._readChapter(chapterId).title));
    let number = book.chapterIds.length + 1;
    while (used.has(`第 ${number} 章`)) number += 1;
    return `第 ${number} 章`;
  }

  _resolveVolumeId(book, value) {
    if (value === undefined) return undefined;
    if (value === null || value === '') return null;
    if (typeof value !== 'string') throw validationError('卷编号必须是文本');
    if (!book.volumes.some((volume) => volume.id === value)) throw validationError('指定的分卷不存在');
    return value;
  }

  createChapter(bookId, input = {}) {
    const book = this._getBookRef(bookId);
    const data = requireObject(input);
    const title = data.title === undefined ? this._nextChapterTitle(book) : normalizeLine(data.title, '章节标题', LIMITS.chapterTitle);
    const content = data.content === undefined ? '' : normalizeContent(data.content);
    const volumeId = this._resolveVolumeId(book, data.volumeId) ?? null;
    const tags = normalizeTags(data.tags, []);
    const docType = normalizeDocType(data.docType, book.defaultDocType || 'markdown');
    const timestamp = nowIso();
    const chapter = {
      id: `ch_${randomUUID()}`,
      bookId, title, content,
      html: '',
      volumeId, tags, docType,
      createdAt: timestamp,
      updatedAt: timestamp,
      rev: 1
    };
    this._writeChapter(chapter);
    book.chapterIds.push(chapter.id);
    book.updatedAt = timestamp;
    this._persist();
    return clone(chapter);
  }

  getChapter(chapterId) {
    const { index: _index } = this._locateChapter(chapterId);
    return clone(this._readChapter(chapterId));
  }

  updateChapter(chapterId, patch) {
    const { book } = this._locateChapter(chapterId);
    const current = this._readChapter(chapterId);
    const data = requireObject(patch);
    const rev = normalizeRev(data.rev);
    if (rev !== undefined && rev !== current.rev) throw conflictError('这一章已在别处更新，请先处理版本冲突', current);

    let changed = false;
    if (Object.prototype.hasOwnProperty.call(data, 'title')) {
      const title = normalizeLine(data.title, '章节标题', LIMITS.chapterTitle);
      if (title !== current.title) { current.title = title; changed = true; }
    }
    if (Object.prototype.hasOwnProperty.call(data, 'tags')) {
      const tags = normalizeTags(data.tags, current.tags);
      if (JSON.stringify(tags) !== JSON.stringify(current.tags)) { current.tags = tags; changed = true; }
    }
    if (Object.prototype.hasOwnProperty.call(data, 'volumeId')) {
      const volumeId = this._resolveVolumeId(book, data.volumeId) ?? null;
      if (volumeId !== current.volumeId) { current.volumeId = volumeId; changed = true; }
    }
    if (Object.prototype.hasOwnProperty.call(data, 'docType')) {
      const docType = normalizeDocType(data.docType, current.docType);
      if (docType !== current.docType) throw validationError('切换文档类型请使用转换接口，以便保留备份');
    }
    if (Object.prototype.hasOwnProperty.call(data, 'content')) {
      const content = normalizeContent(data.content);
      if (current.docType === 'rich' && content !== current.content) {
        throw validationError('富文本章节的正文必须通过协作编辑或转换更新，不能直接用纯文本覆盖');
      }
      if (content !== current.content) { current.content = content; changed = true; }
    }
    if (Object.prototype.hasOwnProperty.call(data, 'html') && typeof data.html === 'string' && current.docType === 'rich') {
      const html = normalizeHtml(data.html);
      if (html !== current.html) { current.html = html; changed = true; }
    }
    if (changed) {
      const timestamp = nowIso();
      current.updatedAt = timestamp;
      current.rev += 1;
      this._writeChapter(current);
      book.updatedAt = timestamp;
      this._persist();
    }
    return clone(current);
  }

  /** 协作房间或转换流程写入派生的 canonical 状态（由 core 记录历史）。 */
  applyDerivedChapterBody(chapterId, { content, html, docType } = {}) {
    const { book } = this._locateChapter(chapterId);
    const current = this._readChapter(chapterId);
    const previous = clone(current);
    let changed = false;
    if (content !== undefined) {
      const clean = normalizeContent(content);
      if (clean !== current.content) { current.content = clean; changed = true; }
    }
    if (html !== undefined) {
      const clean = normalizeHtml(html);
      if (clean !== current.html) { current.html = clean; changed = true; }
    }
    if (docType !== undefined) {
      const clean = normalizeDocType(docType, current.docType);
      if (clean !== current.docType) { current.docType = clean; changed = true; }
    }
    if (!changed) return { chapter: clone(current), previous, book: this._bookView(book), changed: false };
    current.updatedAt = nowIso();
    current.rev += 1;
    this._writeChapter(current);
    book.updatedAt = current.updatedAt;
    this._persist();
    return { chapter: clone(current), previous, book: this._bookView(book), changed: true };
  }

  deleteChapter(chapterId, { actorId = null } = {}) {
    const { book, index } = this._locateChapter(chapterId);
    const chapter = this._readChapter(chapterId);
    book.chapterIds = book.chapterIds.filter((id) => id !== chapterId);
    this.library.trash.chapters.push({
      id: chapterId, bookId: book.id, index,
      title: chapter.title, deletedAt: nowIso(), deletedBy: actorId
    });
    book.updatedAt = nowIso();
    this._persist();
    return { chapter: clone(chapter), book: this._bookView(book) };
  }

  restoreChapter(chapterId) {
    const recordIndex = this.library.trash.chapters.findIndex((item) => item.id === chapterId);
    if (recordIndex === -1) throw notFoundError('回收站里没有这一章');
    const record = this.library.trash.chapters[recordIndex];
    const book = this._getBookRef(record.bookId);
    if (book.chapterIds.includes(chapterId)) throw conflictError('这一章已经恢复');
    if (!fs.existsSync(this._chapterPath(chapterId))) throw notFoundError('章节备份文件不存在，无法恢复');
    const chapter = this._readChapter(chapterId, { allowTrashed: true });
    const index = Math.max(0, Math.min(record.index ?? book.chapterIds.length, book.chapterIds.length));
    book.chapterIds.splice(index, 0, chapterId);
    this.library.trash.chapters.splice(recordIndex, 1);
    book.updatedAt = nowIso();
    this._persist();
    return { chapter: clone(chapter), book: this._bookView(book) };
  }

  permanentDeleteChapter(chapterId) {
    const index = this.library.trash.chapters.findIndex((item) => item.id === chapterId);
    if (index === -1) throw notFoundError('回收站里没有这一章');
    this.library.trash.chapters.splice(index, 1);
    safeUnlink(this._chapterPath(chapterId));
    this.catalog?.forget(chapterId);
    safeUnlink(path.join(this.collabDir, `${chapterId}.bin`));
    safeUnlink(path.join(this.dataDir, 'chapter-comments', `${chapterId}.json`));
    safeUnlink(path.join(this.dataDir, 'chapter-revisions', `${chapterId}.json`));
    fs.rmSync(path.join(this.historyDir, chapterId), { recursive: true, force: true });
    this._persist();
    return { ok: true, id: chapterId };
  }

  getTrash() {
    const trashedBookIds = new Set(this.library.books.filter((book) => book.trashedAt).map((book) => book.id));
    return {
      books: this.library.books.filter((book) => book.trashedAt).map((book) => ({
        ...this._bookView(book), deletedAt: book.trashedAt, deletedBy: book.trashedBy
      })),
      chapters: this.library.trash.chapters.filter((record) => !trashedBookIds.has(record.bookId)).map((record) => {
        const book = this.library.books.find((item) => item.id === record.bookId);
        let chapter = null;
        try { chapter = this._readChapter(record.id, { allowTrashed: true }); } catch { chapter = null; }
        return {
          id: record.id,
          bookId: record.bookId,
          bookTitle: book ? book.title : '未知书籍',
          title: chapter ? chapter.title : record.title,
          wordCount: chapter ? countWords(chapter.content) : 0,
          docType: chapter ? chapter.docType : 'markdown',
          deletedAt: record.deletedAt,
          deletedBy: record.deletedBy
        };
      })
    };
  }

  reorderChapters(bookId, input) {
    const book = this._getBookRef(bookId);
    const data = requireObject(input);
    const rev = normalizeRev(data.rev);
    if (rev !== undefined && rev !== book.rev) throw conflictError('这本书的章节顺序已在别处更新，请先刷新', this._bookView(book));
    if (!Array.isArray(data.chapterIds) || data.chapterIds.some((id) => typeof id !== 'string')) {
      throw validationError('chapterIds 必须是章节 id 数组');
    }
    const next = data.chapterIds;
    const current = book.chapterIds;
    const sameSet = next.length === current.length && new Set(next).size === next.length && next.every((id) => current.includes(id));
    if (!sameSet) throw validationError('新的章节顺序必须恰好包含当前书籍的全部章节，且不能重复');

    let changed = false;
    if (next.some((id, index) => id !== current[index])) {
      book.chapterIds = [...next];
      changed = true;
    }
    if (data.chapterVolumes !== undefined) {
      const map = requireObject(data.chapterVolumes, 'chapterVolumes');
      for (const [chapterId, volumeValue] of Object.entries(map)) {
        if (!current.includes(chapterId)) throw validationError('chapterVolumes 只能引用当前书籍的章节');
        const volumeId = this._resolveVolumeId(book, volumeValue) ?? null;
        const chapter = this._readChapter(chapterId);
        if ((chapter.volumeId || null) !== volumeId) {
          chapter.volumeId = volumeId;
          chapter.updatedAt = nowIso();
          this._writeChapter(chapter);
          changed = true;
        }
      }
    }
    if (changed) {
      book.updatedAt = nowIso();
      book.rev += 1;
      this._persist();
    }
    return this._bookView(book);
  }

  createVolume(bookId, input = {}) {
    const book = this._getBookRef(bookId);
    const data = requireObject(input);
    const title = normalizeLine(data.title, '分卷标题', LIMITS.volumeTitle, { required: true });
    const volume = { id: `vol_${randomUUID()}`, title, createdAt: nowIso() };
    book.volumes.push(volume);
    this._touchBook(book);
    this._persist();
    return { volume: clone(volume), book: this._bookView(book) };
  }

  _locateVolume(volumeId) {
    for (const book of this.library.books) {
      if (book.trashedAt) continue;
      const index = book.volumes.findIndex((volume) => volume.id === volumeId);
      if (index !== -1) return { book, index, volume: book.volumes[index] };
    }
    throw notFoundError('没有找到这个分卷');
  }

  updateVolume(volumeId, input = {}) {
    const { book, volume } = this._locateVolume(volumeId);
    const data = requireObject(input);
    const title = normalizeLine(data.title ?? volume.title, '分卷标题', LIMITS.volumeTitle, { required: true });
    if (title !== volume.title) {
      volume.title = title;
      this._touchBook(book);
      this._persist();
    }
    return { volume: clone(volume), book: this._bookView(book) };
  }

  deleteVolume(volumeId) {
    const { book, index } = this._locateVolume(volumeId);
    for (const chapterId of book.chapterIds) {
      const chapter = this._readChapter(chapterId);
      if (chapter.volumeId === volumeId) {
        chapter.volumeId = null;
        chapter.updatedAt = nowIso();
        this._writeChapter(chapter);
      }
    }
    book.volumes.splice(index, 1);
    this._touchBook(book);
    this._persist();
    return { book: this._bookView(book) };
  }

  setOutline(bookId, input = {}) {
    const book = this._getBookRef(bookId);
    const data = requireObject(input, '大纲');
    const rev = normalizeRev(data.rev);
    if (rev !== undefined && rev !== book.rev) throw conflictError('大纲已在别处更新，请先刷新', this._bookView(book));
    if (data.summary !== undefined && (typeof data.summary !== 'string' || data.summary.length > LIMITS.outlineSummary)) {
      throw validationError(`大纲摘要不能超过 ${LIMITS.outlineSummary} 个字符`);
    }
    if (data.cards !== undefined && !Array.isArray(data.cards)) throw validationError('情节卡片必须是数组');
    const cardsInput = data.cards === undefined ? book.outline.cards : data.cards;
    if (cardsInput.length > LIMITS.maxCards) throw validationError(`情节卡片最多 ${LIMITS.maxCards} 张`);
    const existingIds = new Map(book.outline.cards.map((card) => [card.id, card]));
    const usedIds = new Set();
    const cards = cardsInput.map((raw, index) => {
      const card = requireObject(raw, `第 ${index + 1} 张卡片`);
      const id = typeof card.id === 'string' && /^card_[A-Za-z0-9-]+$/.test(card.id) && !usedIds.has(card.id)
        ? card.id
        : `card_${randomUUID()}`;
      usedIds.add(id);
      const title = normalizeLine(card.title ?? existingIds.get(id)?.title ?? '未命名卡片', '卡片标题', LIMITS.cardTitle, { required: true });
      if (card.content !== undefined && (typeof card.content !== 'string' || card.content.length > LIMITS.cardContent)) {
        throw validationError(`卡片内容不能超过 ${LIMITS.cardContent} 个字符`);
      }
      const content = String(card.content ?? '').replace(/\u0000/g, '');
      const status = CARD_STATUSES.includes(card.status) ? card.status : 'idea';
      let chapterId = card.chapterId ?? null;
      if (chapterId !== null && !book.chapterIds.includes(chapterId)) chapterId = null;
      return { id, title, content, status, chapterId, color: typeof card.color === 'string' ? card.color.slice(0, 24) : '', order: index };
    });
    const summary = data.summary === undefined ? book.outline.summary : data.summary.replace(/\u0000/g, '');
    if (summary !== book.outline.summary || JSON.stringify(cards) !== JSON.stringify(book.outline.cards)) {
      book.outline = { summary, cards };
      this._touchBook(book);
      this._persist();
    }
    return this._bookView(book);
  }

  /* ------------------------------ 历史版本 ------------------------------ */

  _historyDir(chapterId) {
    const safe = /^ch_[A-Za-z0-9-]+$/.test(chapterId) ? chapterId : null;
    if (!safe) throw validationError('章节编号不合法');
    return path.join(this.historyDir, safe);
  }

  snapshotMeta(snapshot) {
    return {
      id: snapshot.id,
      chapterId: snapshot.chapterId,
      createdAt: snapshot.createdAt,
      createdBy: snapshot.createdBy || null,
      reason: snapshot.reason,
      title: snapshot.title,
      wordCount: snapshot.wordCount ?? countWords(snapshot.content || ''),
      docType: snapshot.docType || 'markdown',
      contentLength: (snapshot.content || '').length,
      preview: (snapshot.content || '').replace(/\s+/g, ' ').slice(0, 100)
    };
  }

  addSnapshot(chapterId, data = {}) {
    this._historyDir(chapterId);
    const dir = this._historyDir(chapterId);
    fs.mkdirSync(dir, { recursive: true });
    const createdAt = data.createdAt || nowIso();
    const id = `ver_${randomUUID()}`;
    const snapshot = {
      id, chapterId, createdAt,
      createdBy: data.createdBy || null,
      reason: data.reason || '自动快照',
      title: data.title || '',
      content: typeof data.content === 'string' ? data.content : '',
      html: typeof data.html === 'string' ? data.html : '',
      docType: normalizeDocType(data.docType, 'markdown'),
      yState: typeof data.yState === 'string' ? data.yState : null,
      wordCount: countWords(typeof data.content === 'string' ? data.content : '')
    };
    atomicWriteJson(path.join(dir, `${Date.now()}-${id}.json`), snapshot);
    this._pruneHistory(chapterId);
    return this.snapshotMeta(snapshot);
  }

  _pruneHistory(chapterId) {
    const dir = this._historyDir(chapterId);
    let files;
    try { files = fs.readdirSync(dir).filter((name) => name.endsWith('.json')).sort(); } catch { return; }
    while (files.length > LIMITS.maxSnapshots) {
      const oldest = files.shift();
      safeUnlink(path.join(dir, oldest));
    }
  }

  listHistory(chapterId) {
    const dir = this._historyDir(chapterId);
    if (!fs.existsSync(dir)) return [];
    const snapshots = [];
    for (const file of fs.readdirSync(dir).filter((name) => name.endsWith('.json'))) {
      try {
        const snapshot = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
        if (snapshot && snapshot.chapterId === chapterId) snapshots.push(snapshot);
      } catch { /* 跳过损坏的快照，不影响其他版本 */ }
    }
    snapshots.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)) || String(b.id).localeCompare(String(a.id)));
    return snapshots.map((snapshot) => this.snapshotMeta(snapshot));
  }

  getSnapshot(chapterId, versionId) {
    if (typeof versionId !== 'string' || !/^ver_[A-Za-z0-9-]+$/.test(versionId)) throw notFoundError('没有找到这个历史版本');
    const dir = this._historyDir(chapterId);
    let files = [];
    try { files = fs.readdirSync(dir); } catch { files = []; }
    for (const file of files) {
      if (!file.endsWith(`-${versionId}.json`)) continue;
      try {
        const snapshot = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
        if (snapshot && snapshot.chapterId === chapterId && snapshot.id === versionId) return snapshot;
      } catch { /* 尝试下一个同名文件 */ }
    }
    throw notFoundError('没有找到这个历史版本');
  }
}
