import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { AppError, forbiddenError, notFoundError, validationError } from './errors.mjs';
import { atomicWrite, atomicWriteJson, clone, nowIso, readJson, safeUnlink } from './util.mjs';
import { Doc, applyUpdate, encodeStateAsUpdate } from 'yjs';
import { extractCanonicalFromDoc } from './richtext.mjs';
import { DOC_TYPES, LIBRARY_VERSION } from './store.mjs';

export const BACKUP_FORMAT = 'ling-server-backup';
export const BACKUP_VERSION = 1;
export const LIBRARY_EXPORT_FORMAT = 'ling-library-export';
export const LIBRARY_EXPORT_VERSION = 2;
const MAX_EXPORT_BYTES = 10 * 1024 * 1024;
// 完整备份包括书稿、历史/协作、插件源码快照与数据、账号及界面设置。
// 自动快照自身（backups/）和迁移留档（migrations-backup/）不递归进入备份。
const BACKUP_FILE_ITEMS = [
  'library.json', 'plugin-config.json', 'plugin-lifecycle.json',
  'accounts.json', 'auth.json', 'app-settings.json', 'operation-log.json'
];
const BACKUP_DIRECTORY_ITEMS = [
  'chapters', 'history', 'collab', 'plugin-data', 'plugin-history', 'chapter-comments', 'chapter-revisions'
];
const BACKUP_ITEMS = [...BACKUP_FILE_ITEMS, ...BACKUP_DIRECTORY_ITEMS];
// v0.2 早期版本生成的归档遗漏了目录前缀；恢复旧备份时按条目特征归位，
// 不依赖、也不改写磁盘上的旧归档文件。
const LEGACY_BACKUP_ITEMS = ['library.json', 'chapters', 'history', 'collab', 'plugin-data', 'plugin-config.json'];
const BACKUP_ITEM_SET = new Set(BACKUP_ITEMS);
const BACKUP_DIRECTORY_SET = new Set(BACKUP_DIRECTORY_ITEMS);

function walkFiles(dir, prefix = '', result = []) {
  if (!fs.existsSync(dir)) return result;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.endsWith('.tmp') || entry.name.startsWith('.')) continue;
    const absolute = path.join(dir, entry.name);
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) walkFiles(absolute, relative, result);
    else if (entry.isFile()) result.push({ absolute, relative });
  }
  return result;
}

function corruptBackup(message) {
  return new AppError('BACKUP_CORRUPTED', message, { status: 500 });
}

function decodeBackupFile(value, relative) {
  if (typeof value !== 'string') throw corruptBackup(`备份文件内容损坏：${relative}`);
  const data = Buffer.from(value, 'base64');
  // Buffer.from tolerates invalid characters and truncated padding. Archives
  // written by 翎 use canonical base64; reject damage before replacing files.
  if (data.toString('base64') !== value) throw corruptBackup(`备份文件编码不正确：${relative}`);
  return data;
}

function validateRestoredLibrary(data) {
  let library;
  try { library = JSON.parse(data.toString('utf8')); }
  catch { throw corruptBackup('备份中的书库索引无法解析'); }
  if (!library || ![1, LIBRARY_VERSION].includes(library.version)) {
    throw corruptBackup('备份中的书库版本不受支持');
  }
  const books = library.version === 1 ? (library.books || []) : library.books;
  if (!Array.isArray(books) || books.some(book => !book || typeof book.id !== 'string' || !Array.isArray(book.chapterIds))) {
    throw corruptBackup('备份中的书籍记录格式不正确');
  }
  return new Set([
    ...books.flatMap(book => book.chapterIds),
    ...(library.version === LIBRARY_VERSION && Array.isArray(library.trash?.chapters)
      ? library.trash.chapters.map(record => record?.id)
      : [])
  ]);
}

function validateRestoredChapters(ids, files) {
  for (const id of ids) {
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]+$/.test(id)) throw corruptBackup('备份中的章节编号不正确');
    const data = files.get(`chapters/${id}.json`);
    if (!data) throw corruptBackup(`备份缺少章节正文：${id}`);
    let chapter;
    try { chapter = JSON.parse(data.toString('utf8')); }
    catch { throw corruptBackup(`备份中的章节无法解析：${id}`); }
    if (chapter?.id !== id || typeof chapter.content !== 'string') throw corruptBackup(`备份中的章节记录不正确：${id}`);
  }
}

function validateRestoredAuth(data) {
  if (!data) return;
  let auth;
  try { auth = JSON.parse(data.toString('utf8')); }
  catch { throw corruptBackup('备份中的账号文件无法解析'); }
  if (auth?.version !== 1) throw corruptBackup('备份中的账号文件版本不受支持');
  for (const key of ['users', 'invites', 'sessions']) {
    if (!Array.isArray(auth[key]) || auth[key].some(record => !record || typeof record !== 'object' || Array.isArray(record))) {
      throw corruptBackup('备份中的账号记录格式不正确');
    }
  }
}

function validateRestoredSettings(data) {
  if (!data) return;
  let settings;
  try { settings = JSON.parse(data.toString('utf8')); }
  catch { throw corruptBackup('备份中的应用设置无法解析'); }
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    throw corruptBackup('备份中的应用设置必须是对象');
  }
}

export function assertNoInterruptedRestore(dataDir) {
  let entries;
  try { entries = fs.readdirSync(dataDir, { withFileTypes: true }); }
  catch (error) { if (error.code === 'ENOENT') return; throw error; }
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith('.restore-')) continue;
    const marker = path.join(dataDir, entry.name, 'swap-pending');
    if (fs.lstatSync(marker, { throwIfNoEntry: false })) {
      let hint = '';
      try {
        const stat = fs.lstatSync(marker);
        if (stat.isFile() && stat.size <= 1024) {
          const { safetyBackupId } = JSON.parse(fs.readFileSync(marker, 'utf8')) ?? {};
          if (typeof safetyBackupId === 'string' && /^bak_[A-Za-z0-9_-]{1,100}$/.test(safetyBackupId)) hint = `（恢复前备份编号：${safetyBackupId}）`;
        }
      } catch { /* Old or unreadable markers still block startup. */ }
      throw new AppError('BACKUP_RESTORE_INTERRUPTED', `检测到未完成的书库恢复。请保留当前书库和恢复暂存目录 ${entry.name}，核对恢复前备份${hint}后再启动。`, { status: 503 });
    }
  }
}

function replaceBackupRoots(dataDir, roots, files, safetyBackupId) {
  // Stage on the same filesystem so the final moves do not copy manuscript bytes.
  const stage = fs.mkdtempSync(path.join(dataDir, '.restore-'));
  const incoming = path.join(stage, 'incoming');
  const previous = path.join(stage, 'previous');
  const marker = path.join(stage, 'swap-pending');
  const installed = [], displaced = [];
  let retainStage = false;
  try {
    fs.mkdirSync(incoming);
    fs.mkdirSync(previous);
    for (const file of files) {
      const target = path.join(incoming, ...file.relative.split('/'));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, file.data, { flag: 'wx' });
    }
    fs.writeFileSync(marker, JSON.stringify({ safetyBackupId }), { flag: 'wx' });
    try {
      for (const root of roots) {
        const target = path.join(dataDir, root);
        if (fs.lstatSync(target, { throwIfNoEntry: false })) {
          fs.renameSync(target, path.join(previous, root));
          displaced.push(root);
        }
        const replacement = path.join(incoming, root);
        if (fs.existsSync(replacement)) {
          fs.renameSync(replacement, target);
          installed.push(root);
        }
      }
      fs.unlinkSync(marker);
    } catch (cause) {
      const failures = [];
      for (const root of installed.reverse()) {
        try { fs.renameSync(path.join(dataDir, root), path.join(incoming, root)); }
        catch (error) { failures.push(error); }
      }
      for (const root of displaced.reverse()) {
        try { fs.renameSync(path.join(previous, root), path.join(dataDir, root)); }
        catch (error) { failures.push(error); }
      }
      // A completed rollback no longer blocks startup, even if the staging
      // directory itself cannot be removed (for example, while a file is open).
      if (!failures.length) {
        try { fs.unlinkSync(marker); }
        catch (error) { if (error.code !== 'ENOENT') failures.push(error); }
      }
      if (failures.length) {
        retainStage = true;
        throw new AggregateError([cause, ...failures], `恢复未完成，待回退文件保留在 ${stage}`);
      }
      throw cause;
    }
  } finally {
    if (!retainStage) {
      try { fs.rmSync(stage, { recursive: true, force: true }); }
      catch { /* A leftover staging directory must not invalidate a successful swap. */ }
    }
  }
}

/**
 * 将归档条目规范为数据目录下的相对路径。
 * - 新归档已是 chapters/x、plugin-data/p/x 等带前缀路径。
 * - 旧归档是平铺名字（ch_xxx.json、ch_xxx/….json、ch_xxx.bin、daily-goal/….json），
 *   根据文件所在概念的命名规则归位；通道 / 历史 / 章节也可按书库中的章节 ID 识别。
 * 无论新老格式，路径都只能落在允许恢复的根之下。
 */
function normalizeArchiveRelative(relative, libraryChapterIds = new Set()) {
  if (typeof relative !== 'string' || !relative) throw corruptBackup('备份包含无效路径');
  const normalized = relative.replaceAll('\\', '/');
  const parts = normalized.split('/');
  if (parts.some((part) => part === '..' || part === '.' || part === '' || part.includes('\0'))) {
    throw corruptBackup(`备份包含不允许恢复的路径：${relative}`);
  }
  if (process.platform === 'win32' && parts.some(part =>
    /[<>:"|?*\x00-\x1f]|[. ]$/.test(part) ||
    /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i.test(part)
  )) throw corruptBackup(`备份包含 Windows 不支持的路径：${relative}`);
  const [root, ...rest] = parts;
  if (BACKUP_ITEM_SET.has(root)) {
    if (BACKUP_DIRECTORY_SET.has(root) && rest.length === 0) throw corruptBackup(`备份包含不完整的目录条目：${relative}`);
    if (!BACKUP_DIRECTORY_SET.has(root) && rest.length !== 0) throw corruptBackup(`备份中的文件条目不能作为目录：${relative}`);
    return normalized;
  }

  // 旧平铺章节文件：ch_<id>.json
  if (parts.length === 1 && /^ch_[A-Za-z0-9_-]+\.json$/.test(root)) return `chapters/${root}`;
  if (parts.length === 1 && /^ch_[A-Za-z0-9_-]+\.bin$/.test(root)) return `collab/${root}`;
  // 旧平铺历史文件：ch_<id>/<version>.json
  if (rest.length > 0 && /^ch_[A-Za-z0-9_-]+$/.test(root)) return `history/${normalized}`;
  // 旧平铺插件数据：daily-goal/user-xxx.json、pomodoro-timer.json 等。
  // 此处允许的插件目录名只接受常规标识符，拒绝盘符、URL 斜杠编码等异常条目。
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(root)) throw corruptBackup(`备份包含不允许恢复的路径：${relative}`);
  if (rest.length > 0 && libraryChapterIds.has(root)) return `history/${normalized}`;
  if (parts.length === 1 && (root.endsWith('.json') || root.endsWith('.bin'))) {
    const legacyId = root.replace(/\.(json|bin)$/, '');
    if (legacyId && libraryChapterIds.has(legacyId)) return `${root.endsWith('.bin') ? 'collab' : 'chapters'}/${root}`;
  }
  return `plugin-data/${normalized}`;
}

function libraryChapterIdsFromArchive(files) {
  const ids = new Set();
  try {
    if (typeof files?.['library.json'] !== 'string') return ids;
    const library = JSON.parse(Buffer.from(files['library.json'], 'base64').toString('utf8'));
    for (const book of Array.isArray(library?.books) ? library.books : []) {
      for (const id of Array.isArray(book?.chapterIds) ? book.chapterIds : []) if (typeof id === 'string') ids.add(id);
      for (const chapter of Array.isArray(book?.chapters) ? book.chapters : []) if (typeof chapter?.id === 'string') ids.add(chapter.id);
    }
    for (const chapter of Array.isArray(library?.trash?.chapters) ? library.trash.chapters : []) {
      if (typeof chapter === 'string') ids.add(chapter);
      else if (typeof chapter?.id === 'string') ids.add(chapter.id);
    }
  } catch { /* 格式错误会在恢复校验/重新加载时被拒绝，这里只用于旧归档归类。 */ }
  return ids;
}

function validateExportChapter(raw, index) {
  if (!raw || typeof raw !== 'object' || typeof raw.title !== 'string' || typeof raw.content !== 'string') {
    throw validationError(`导入失败：第 ${index + 1} 章缺少标题或正文`);
  }
  if (!DOC_TYPES.includes(raw.docType)) throw validationError(`导入失败：第 ${index + 1} 章的文档类型无效`);
  if (!Array.isArray(raw.tags || [])) throw validationError(`导入失败：第 ${index + 1} 章的标签格式无效`);
}

/** 定时完整备份、恢复与整库导入导出。 */
export class BackupService {
  constructor({ store, core, collab = null, logger = console, intervalMs = 6 * 60 * 60 * 1000, keepAuto = 14, initialDelayMs = 60_000, onRestore = null }) {
    this.store = store;
    this.core = core;
    this.collab = collab;
    this.logger = logger;
    // 0 表示明确关闭自动备份（测试、嵌入式部署或只想手动备份时使用）。
    this.intervalMs = Number.isFinite(Number(intervalMs)) && Number(intervalMs) >= 0 ? Math.floor(Number(intervalMs)) : 6 * 60 * 60 * 1000;
    this.keepAuto = Number.isInteger(Number(keepAuto)) && Number(keepAuto) >= 1 ? Math.floor(Number(keepAuto)) : 14;
    this.initialDelayMs = Number.isFinite(Number(initialDelayMs)) && Number(initialDelayMs) >= 0 ? Math.floor(Number(initialDelayMs)) : 60_000;
    this.onRestore = onRestore;
    this.dir = path.join(store.dataDir, 'backups');
    this.indexPath = path.join(this.dir, 'index.json');
    this.index = [];
    this.timer = null;
    this.initialTimer = null;
    this.running = false;
    this.lastError = null;
    this.lastAutoAt = null;
    this.lastAttemptAt = null;
    this.nextAutoAt = null;
  }

  init() {
    fs.mkdirSync(this.dir, { recursive: true });
    this.index = readJson(this.indexPath, '备份索引', { version: 1, backups: [] });
    if (!this.index || !Array.isArray(this.index.backups)) this.index = { version: 1, backups: [] };
    const existing = new Set(fs.readdirSync(this.dir).filter((name) => name.endsWith('.json') && name !== 'index.json'));
    this.index.backups = this.index.backups.filter((item) => existing.has(item.filename));
    return this;
  }

  _persistIndex() { atomicWriteJson(this.indexPath, this.index); }

  publicBackup(item) {
    return {
      id: item.id, createdAt: item.createdAt, reason: item.reason, kind: item.kind,
      size: item.size, fileCount: item.fileCount, signature: item.signature || null
    };
  }

  listBackups() {
    return [...this.index.backups].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).map((item) => this.publicBackup(item));
  }

  status() {
    return {
      intervalMs: this.intervalMs,
      keepAuto: this.keepAuto,
      running: this.running,
      lastError: this.lastError,
      lastAutoAt: this.lastAutoAt,
      lastAttemptAt: this.lastAttemptAt,
      nextAutoAt: this.nextAutoAt
    };
  }

  deleteBackup(id, { actorId = null } = {}) {
    if (this.running) throw new AppError('BACKUP_BUSY', '另一项备份或恢复任务正在进行，请稍后再试', { status: 409 });
    const item = this.index.backups.find((entry) => entry.id === id);
    if (!item) throw notFoundError('没有找到这份备份');
    safeUnlink(path.join(this.dir, item.filename));
    this.index.backups = this.index.backups.filter((entry) => entry.id !== id);
    this._persistIndex();
    this.logger?.info?.(`[翎] 已删除备份 ${id}（操作者 ${actorId || 'system'}）`);
    return { ok: true, id };
  }

  _collectFiles() {
    const files = {};
    for (const name of BACKUP_ITEMS) {
      const target = path.join(this.store.dataDir, name);
      if (!fs.existsSync(target)) continue;
      const stat = fs.statSync(target);
      if (stat.isDirectory()) {
        for (const file of walkFiles(target, name)) files[file.relative] = fs.readFileSync(file.absolute).toString('base64');
      } else if (stat.isFile()) files[name] = fs.readFileSync(target).toString('base64');
    }
    return files;
  }

  _signature() {
    const hash = createHash('sha1');
    const libraryPath = path.join(this.store.dataDir, 'library.json');
    if (fs.existsSync(libraryPath)) hash.update(fs.readFileSync(libraryPath));
    const chaptersDir = path.join(this.store.dataDir, 'chapters');
    if (fs.existsSync(chaptersDir)) {
      for (const name of fs.readdirSync(chaptersDir).filter((item) => item.endsWith('.json')).sort()) {
        hash.update(name);
        hash.update(fs.readFileSync(path.join(chaptersDir, name)));
      }
    }
    return hash.digest('hex');
  }

  _prune() {
    const autos = this.index.backups.filter((item) => item.kind === 'auto').sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    const remove = autos.slice(this.keepAuto);
    if (!remove.length) return;
    const ids = new Set(remove.map((item) => item.id));
    for (const item of remove) safeUnlink(path.join(this.dir, item.filename));
    this.index.backups = this.index.backups.filter((item) => !ids.has(item.id));
  }

  createBackup({ kind = 'manual', reason = '手动完整备份' } = {}) {
    if (!['manual', 'auto', 'pre-restore'].includes(kind)) throw validationError('未知的备份类型');
    fs.mkdirSync(this.dir, { recursive: true });
    const now = new Date();
    const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
    const id = `bak_${stamp}_${randomUUID().slice(0, 8)}`;
    const createdAt = now.toISOString();
    const files = this._collectFiles();
    const signature = this._signature();
    const archive = {
      format: BACKUP_FORMAT, version: BACKUP_VERSION, id, createdAt, kind, reason,
      // roots 明确记录本次完整备份所涵盖的数据根；缺省说明是旧归档。
      roots: BACKUP_ITEMS,
      files
    };
    const filename = `${id}.json`;
    const filePath = path.join(this.dir, filename);
    atomicWriteJson(filePath, archive);
    const size = fs.statSync(filePath).size;
    const item = { id, filename, createdAt, kind, reason, size, fileCount: Object.keys(files).length, signature };
    this.index.backups.push(item);
    this._prune();
    this._persistIndex();
    return this.publicBackup(item);
  }

  async createManualBackup({ reason = '手动完整备份' } = {}) {
    if (this.running) throw new AppError('BACKUP_BUSY', '另一项备份或恢复任务正在进行，请稍后再试', { status: 409 });
    this.running = true;
    try {
      await this.flushPendingEdits();
      return this.createBackup({ kind: 'manual', reason });
    } finally {
      this.running = false;
    }
  }

  async flushPendingEdits() {
    try { await this.collab?.flushAll(); }
    catch (cause) {
      this.logger?.error?.(`[backup] 备份前保存失败：${cause.message}`);
      throw new AppError('BACKUP_SAVE_FAILED', '有章节未能保存，本次未创建备份。请检查存储后重试。', { status: 503 });
    }
  }

  _readArchive(id) {
    if (typeof id !== 'string' || !/^bak_[A-Za-z0-9_-]+$/.test(id)) throw notFoundError('没有找到这份备份');
    const item = this.index.backups.find((entry) => entry.id === id);
    if (!item) throw notFoundError('没有找到这份备份');
    const filePath = path.join(this.dir, item.filename);
    let archive;
    try { archive = JSON.parse(fs.readFileSync(filePath, 'utf8')); }
    catch { throw new AppError('BACKUP_CORRUPTED', '备份文件无法读取或已损坏', { status: 500 }); }
    if (!archive || archive.format !== BACKUP_FORMAT || archive.version !== BACKUP_VERSION ||
        !archive.files || typeof archive.files !== 'object' || Array.isArray(archive.files)) {
      throw new AppError('BACKUP_CORRUPTED', '备份文件格式不正确或版本不受支持', { status: 500 });
    }
    return { archive, item };
  }

  async restoreBackup(id, { actorId = null, desktopAuthMode = null, verifyOnly = false } = {}) {
    if (this.running) throw new AppError('BACKUP_BUSY', '另一项备份或恢复任务正在进行，请稍后再试', { status: 409 });
    assertNoInterruptedRestore(this.store.dataDir);
    this.running = true;
    try {
      const { archive, item } = this._readArchive(id);
      // 先校验备份内容的所有路径，防止路径穿越写入数据目录之外。
      const validated = [];
      const targetPaths = new Set();
      const filesystemPaths = new Set();
      const pathKey = relative => process.platform === 'win32' ? relative.toLowerCase() : relative;
      const libraryChapterIds = libraryChapterIdsFromArchive(archive.files);
      for (const [relative, base64] of Object.entries(archive.files)) {
        const normalized = normalizeArchiveRelative(relative, libraryChapterIds);
        const key = pathKey(normalized);
        if (filesystemPaths.has(key)) throw corruptBackup(`备份包含重复的目标路径：${normalized}`);
        filesystemPaths.add(key);
        targetPaths.add(normalized);
        validated.push({ relative: normalized, data: decodeBackupFile(base64, normalized) });
      }
      for (const relative of targetPaths) {
        for (let slash = relative.indexOf('/'); slash !== -1; slash = relative.indexOf('/', slash + 1)) {
          if (filesystemPaths.has(pathKey(relative.slice(0, slash)))) throw corruptBackup(`备份中的文件与目录条目冲突：${relative}`);
        }
      }
      const libraryFile = validated.find((file) => file.relative === 'library.json');
      if (!libraryFile) throw corruptBackup('备份缺少书库索引');
      const filesByPath = new Map(validated.map(file => [file.relative, file.data]));
      validateRestoredChapters(validateRestoredLibrary(libraryFile.data), filesByPath);
      // 新归档明确带有 roots，缺失某个目录代表当时没有该数据（恢复时应清掉后来新增的）；
      // 旧归档只能按它当时已知的六类数据恢复，不能误删旧的账号与插件生命周期数据。
      const declaredRoots = Array.isArray(archive.roots) && archive.roots.length
        ? archive.roots.filter((name) => BACKUP_ITEM_SET.has(name))
        : LEGACY_BACKUP_ITEMS;
      const cleanupRoots = new Set(declaredRoots);
      for (const file of validated) cleanupRoots.add(file.relative.split('/')[0]);

      // A running desktop process cannot change authentication mode in place.
      const restoresAccounts = targetPaths.has('auth.json') || targetPaths.has('accounts.json');
      if ((desktopAuthMode === 'local' && restoresAccounts) ||
          (desktopAuthMode === 'multi' && cleanupRoots.has('auth.json') && !targetPaths.has('auth.json'))) {
        throw new AppError('BACKUP_AUTH_MODE_MISMATCH', '备份与当前桌面书库的账号模式不兼容，未恢复任何数据。', { status: 409 });
      }
      validateRestoredAuth(filesByPath.get('auth.json'));
      validateRestoredSettings(filesByPath.get('app-settings.json'));

      if (verifyOnly) return { ok: true, verified: this.publicBackup(item), fileCount: validated.length };

      // Restoring library/account data must never reactivate revoked device grants.
      const authFile = validated.find((file) => file.relative === 'auth.json');
      if (authFile) {
        const restoredAuth = JSON.parse(authFile.data.toString('utf8'));
        if (Array.isArray(restoredAuth.sessions)) restoredAuth.sessions = restoredAuth.sessions.filter((row) => !row?.deviceHash);
        authFile.data = Buffer.from(JSON.stringify(restoredAuth), 'utf8');
      }

      // 先保存所有编辑，再留一份“恢复前”备份，最后替换数据。
      if (this.collab) await this.collab.flushAll();
      const safety = this.createBackup({ kind: 'pre-restore', reason: `恢复到 ${item.createdAt} 的备份前自动保存` });
      if (this.collab) {
        for (const room of [...this.collab.rooms.values()]) await this.collab.reloadChapter(room.chapterId, '正在从备份恢复，请稍候重连');
      }
      replaceBackupRoots(this.store.dataDir, cleanupRoots, validated, safety.id);
      this.store.init();
      this.core?.resetCaches?.();
      // 账号、偏好与插件宿主在内存中各有缓存；恢复包含它们时由应用重新加载。
      if (this.onRestore) await this.onRestore({ archive, item, safetyBackup: safety });
      this.logger?.info?.(`[翎] 已从备份 ${archive.id} 恢复（操作者 ${actorId || 'system'}），恢复前快照：${safety.id}`);
      return { ok: true, restored: this.publicBackup(item), safetyBackup: safety };
    } finally {
      this.running = false;
    }
  }

  async runAutoBackup({ force = false } = {}) {
    if (this.running) return { skipped: true, reason: 'busy' };
    this.running = true;
    this.lastAttemptAt = new Date().toISOString();
    try {
      await this.flushPendingEdits();
      const signature = this._signature();
      const latestAuto = [...this.index.backups].filter((item) => item.kind === 'auto').sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
      if (!force && latestAuto && latestAuto.signature === signature) {
        this.lastError = null;
        return { skipped: true, reason: 'unchanged' };
      }
      const backup = this.createBackup({ kind: 'auto', reason: '定时自动备份' });
      this.lastError = null;
      this.lastAutoAt = backup.createdAt;
      return { skipped: false, backup };
    } catch (error) {
      this.lastError = error.message;
      this.logger?.error?.(`[backup] 自动备份失败：${error.message}`);
      throw error;
    } finally {
      this.running = false;
    }
  }

  start() {
    if (this.timer || this.intervalMs <= 0) return;
    const scheduleNext = () => { this.nextAutoAt = new Date(Date.now() + this.intervalMs).toISOString(); };
    this.timer = setInterval(() => {
      scheduleNext();
      this.runAutoBackup().catch(() => {});
    }, this.intervalMs);
    this.timer.unref?.();
    scheduleNext();
    // 启动后延迟做一次检查；内容未变则跳过。检查不改变下一次周期备份的时间。
    this.initialTimer = setTimeout(() => { this.runAutoBackup().catch(() => {}); }, Math.min(this.initialDelayMs, this.intervalMs));
    this.initialTimer.unref?.();
  }

  close() {
    if (this.timer) clearInterval(this.timer);
    if (this.initialTimer) clearTimeout(this.initialTimer);
    this.timer = null;
    this.initialTimer = null;
    this.nextAutoAt = null;
  }

  /* -------------------------- 用户书稿导出 / 导入 -------------------------- */

  async exportLibrary(actor, bookId = null) {
    if (!actor) throw forbiddenError('请先登录');
    const library = bookId !== null ? { books: [{ id: bookId }] }
      : this.core ? await this.core.getLibrary(actor) : this.store.getLibrary(actor.id);
    const books = [];
    for (const meta of library.books) {
      const book = this.core ? await this.core.getBook(actor, meta.id) : this.store.getBook(meta.id);
      const chapters = [];
      for (const chapterMeta of book.chapters) {
        // Authorize the chapter before flushing and keep other books out of this export.
        if (this.collab) {
          if (this.core) await this.core.getChapter(actor, chapterMeta.id);
          try { await this.collab.flushChapter(chapterMeta.id); }
          catch (error) {
            this.logger?.warn?.(`[backup] 导出前保存失败：${error.message}`);
            throw new AppError('EXPORT_SAVE_FAILED', '所选书稿尚未保存，未生成导出文件。请检查存储后重试。', { status: 503 });
          }
        }
        const chapter = this.core ? await this.core.getChapter(actor, chapterMeta.id) : this.store.getChapter(chapterMeta.id);
        const yState = chapter.docType === 'rich' && this.collab?.exportState ? await this.collab.exportState(chapter.id).catch(() => null) : null;
        chapters.push({
          title: chapter.title, content: chapter.content, html: chapter.html || '',
          docType: chapter.docType, volumeId: chapter.volumeId || null, tags: chapter.tags || [], yState
        });
      }
      books.push({
        title: book.title, author: book.author, description: book.description, defaultDocType: book.defaultDocType,
        volumes: (book.volumes || []).map((volume) => ({ id: volume.id, title: volume.title })),
        // 给大纲卡片附上章节序号，导入时据此映射到新生成的章节 id。
        outline: {
          ...(book.outline || { summary: '', cards: [] }),
          cards: (book.outline?.cards || []).map((card) => ({
            ...card,
            chapterIndex: book.chapters.findIndex((item) => item.id === card.chapterId)
          }))
        },
        chapters
      });
    }
    const payload = { format: LIBRARY_EXPORT_FORMAT, version: LIBRARY_EXPORT_VERSION, exportedAt: nowIso(), app: '翎', books };
    const bytes = Buffer.byteLength(JSON.stringify(payload));
    if (bytes > MAX_EXPORT_BYTES) throw new AppError('EXPORT_TOO_LARGE', '书库超过 10MB，暂无法通过浏览器一次性导出，请使用服务端完整备份', { status: 413 });
    return payload;
  }

  async importLibrary(actor, rawPayload) {
    if (!actor) throw forbiddenError('请先登录');
    const payload = rawPayload && rawPayload.format === undefined && rawPayload.payload ? rawPayload.payload : rawPayload;
    if (!payload || payload.format !== LIBRARY_EXPORT_FORMAT) throw validationError('这不是翎导出的书库文件');
    if (payload.version !== LIBRARY_EXPORT_VERSION) throw validationError(`不支持的书库导出版本：${String(payload.version)}`);
    if (!Array.isArray(payload.books) || payload.books.length === 0) throw validationError('书库文件中没有可导入的书籍');
    if (payload.books.length > 200) throw validationError('一次最多导入 200 本书');
    const totalChapters = payload.books.reduce((sum, book) => sum + (Array.isArray(book?.chapters) ? book.chapters.length : 0), 0);
    if (totalChapters > 5000) throw validationError('一次最多导入 5000 个章节');
    // 先完整校验结构，避免导入到一半才发现坏数据。
    payload.books.forEach((book, bookIndex) => {
      if (!book || typeof book !== 'object' || typeof book.title !== 'string' || !book.title.trim()) throw validationError(`导入失败：第 ${bookIndex + 1} 本书缺少书名`);
      if (!Array.isArray(book.chapters)) throw validationError(`导入失败：《${book.title}》缺少章节列表`);
      book.chapters.forEach((chapter, chapterIndex) => validateExportChapter(chapter, chapterIndex));
    });

    const imported = [];
    let chapterCount = 0;
    for (const source of payload.books) {
      const volumeMap = new Map();
      const chapterMap = new Map();
      const created = await this.core.createBook(actor, {
        title: source.title,
        author: typeof source.author === 'string' ? source.author : '',
        description: typeof source.description === 'string' ? source.description : '',
        defaultDocType: DOC_TYPES.includes(source.defaultDocType) ? source.defaultDocType : 'markdown'
      });
      for (const volume of Array.isArray(source.volumes) ? source.volumes : []) {
        if (!volume || typeof volume.title !== 'string' || !volume.title.trim()) continue;
        try {
          const result = await this.core.createVolume(actor, created.id, { title: volume.title });
          if (typeof volume.id === 'string') volumeMap.set(volume.id, result.volume.id);
        } catch { /* 跳过不合法的旧分卷名，不阻断全书导入 */ }
      }
      for (const sourceChapter of source.chapters) {
        const volumeId = sourceChapter.volumeId && volumeMap.has(sourceChapter.volumeId) ? volumeMap.get(sourceChapter.volumeId) : null;
        const result = await this.core.createChapter(actor, created.id, {
          title: sourceChapter.title, content: sourceChapter.content,
          volumeId, tags: Array.isArray(sourceChapter.tags) ? sourceChapter.tags : [],
          docType: sourceChapter.docType
        });
        const newChapterId = result.chapter.id;
        if (sourceChapter.docType === 'rich') {
          // 导入富文本：优先恢复 Yjs 状态，保持格式、表格与图片；否则至少保留纯文本。
          if (typeof sourceChapter.yState === 'string') {
            try {
              const doc = new Doc();
              applyUpdate(doc, Buffer.from(sourceChapter.yState, 'base64'), 'load');
              const derived = extractCanonicalFromDoc(doc, 'rich');
              this.store.applyDerivedChapterBody(newChapterId, { content: derived.content, html: derived.html });
              atomicWrite(path.join(this.store.collabDir, `${newChapterId}.bin`), Buffer.from(encodeStateAsUpdate(doc)));
              doc.destroy();
            } catch {
              if (typeof sourceChapter.html === 'string') this.store.applyDerivedChapterBody(newChapterId, { content: sourceChapter.content, html: sourceChapter.html });
            }
          } else if (typeof sourceChapter.html === 'string') {
            this.store.applyDerivedChapterBody(newChapterId, { content: sourceChapter.content, html: sourceChapter.html });
          }
        }
        chapterMap.set(sourceChapter, newChapterId);
        chapterCount += 1;
      }
      const outline = source.outline && typeof source.outline === 'object' ? source.outline : null;
      if (outline) {
        const mappedCards = (Array.isArray(outline.cards) ? outline.cards.slice(0, 200) : []).map((card) => ({
          title: typeof card?.title === 'string' && card.title.trim() ? card.title : '未命名卡片',
          content: typeof card?.content === 'string' ? card.content : '',
          status: card?.status, color: typeof card?.color === 'string' ? card.color : '',
          chapterId: card && Number.isInteger(card.chapterIndex) && source.chapters[card.chapterIndex]
            ? chapterMap.get(source.chapters[card.chapterIndex]) || null : null
        }));
        try { await this.core.setOutline(actor, created.id, { summary: typeof outline.summary === 'string' ? outline.summary : '', cards: mappedCards }); } catch { /* 大纲损坏不应阻断正文导入 */ }
      }
      imported.push(await this.core.getBook(actor, created.id));
    }
    return { ok: true, imported: { books: imported.length, chapters: chapterCount }, books: imported };
  }
}
