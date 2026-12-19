import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import * as Y from 'yjs';
import { AppError, conflictError, forbiddenError, notFoundError, validationError } from './errors.mjs';
import { countWords, countCharacters } from '../public/js/shared/metrics.js';
import { atomicWrite, safeUnlink } from './util.mjs';
import { extractCanonicalFromDoc, markdownToPlainText, populateFragmentFromMarkdown, populateFragmentFromPlainText, renderFragmentToMarkdown, seedYDocFromChapter, fragmentToPlainText } from './richtext.mjs';
import { DOC_TYPES } from './store.mjs';
import { createChapterRevisions } from './chapter-revisions.mjs';

function fingerprintOf(chapter) {
  return createHash('sha1').update(`${chapter.docType}\u0000${chapter.html || ''}\u0000${chapter.content || ''}`).digest('hex');
}

function roleAllows(role, need) {
  if (!role) return false;
  if (need === 'viewer') return ['owner', 'editor', 'viewer'].includes(role);
  if (need === 'editor') return ['owner', 'editor'].includes(role);
  if (need === 'owner') return role === 'owner';
  return false;
}

/** 字面量、不区分大小写的查找；替换内容不会被再次匹配，也不会解释 $ 等正则符号。 */
function literalMatches(text, needleLower) {
  if (!needleLower) return [];
  const haystack = text.toLocaleLowerCase();
  const matches = [];
  let from = 0;
  while (from <= haystack.length - needleLower.length) {
    const at = haystack.indexOf(needleLower, from);
    if (at < 0) break;
    matches.push([at, at + needleLower.length]);
    from = at + Math.max(1, needleLower.length);
  }
  return matches;
}

/**
 * 在一个 Y.XmlText 内替换文字。按 toDelta() 的格式分段重建文本，尽量保留未被
 * 替换部分的加粗、链接等 marks；替换串沿用命中起点的 marks。含内嵌对象时放弃，
 * 由调用方报告 skipped，绝不把未知内容降级成纯文本。
 */
function replaceInXmlText(xmlText, needleLower, replacement) {
  const delta = xmlText.toDelta();
  if (!delta.every((item) => typeof item.insert === 'string')) return { count: 0, skipped: '包含内嵌内容' };
  const original = delta.map((item) => ({ text: item.insert, attributes: item.attributes || null }));
  const fullText = original.map((item) => item.text).join('');
  const matches = literalMatches(fullText, needleLower);
  if (!matches.length) return { count: 0, skipped: null };
  const result = [];
  const attrKey = (attrs) => JSON.stringify(attrs || null);
  const push = (text, attributes) => {
    if (!text) return;
    const previous = result[result.length - 1];
    if (previous && attrKey(previous.attributes) === attrKey(attributes)) previous.insert += text;
    else result.push({ insert: text, attributes });
  };
  const appendSlice = (from, to) => {
    let pos = 0;
    for (const item of original) {
      const end = pos + item.text.length;
      if (end <= from) { pos = end; continue; }
      if (pos >= to) break;
      const a = Math.max(from, pos) - pos;
      const b = Math.min(to, end) - pos;
      push(item.text.slice(a, b), item.attributes);
      pos = end;
    }
  };
  const attributesAt = (offset) => {
    let pos = 0;
    for (const item of original) {
      if (offset < pos + item.text.length) return item.attributes;
      pos += item.text.length;
    }
    return null;
  };
  let cursor = 0;
  for (const [start, end] of matches) {
    appendSlice(cursor, start);
    push(replacement, attributesAt(start));
    cursor = end;
  }
  appendSlice(cursor, fullText.length);
  xmlText.delete(0, xmlText.length);
  let offset = 0;
  for (const item of result) {
    if (!item.insert) continue;
    xmlText.insert(offset, item.insert, item.attributes || undefined);
    offset += item.insert.length;
  }
  return { count: matches.length, skipped: null };
}

function replaceInRichNode(node, needleLower, replacement) {
  let count = 0; let skipped = null;
  const children = typeof node.toArray === 'function' ? node.toArray() : [];
  for (const child of children) {
    if (child instanceof Y.XmlText) {
      const outcome = replaceInXmlText(child, needleLower, replacement);
      count += outcome.count;
      if (outcome.skipped) skipped = outcome.skipped;
    } else if (child instanceof Y.XmlElement) {
      const outcome = replaceInRichNode(child, needleLower, replacement);
      count += outcome.count;
      if (outcome.skipped) skipped = outcome.skipped;
    }
  }
  return { count, skipped };
}

/**
 * 写作领域核心：所有书稿访问都从 actor 出发做权限判定，并负责章节结构、搜索、
 * 历史快照、类型转换与协作提交落盘。HTTP / 插件 / 协作房间都只通过这里改数据。
 */
export function createCore(store, emit = async () => {}, { collab = null } = {}) {
  const snapshotFingerprints = new Map();
  const revisions = createChapterRevisions(store.dataDir);
  function recordRevision(before, after, actorId) {
    try { revisions.record(before, after, actorId); }
    catch (error) { console.error(`[翎] 修订记录写入失败: ${error.message}`); }
  }
  function listRevisions(actor, chapterId) {
    const { chapter } = requireActiveChapter(actor, chapterId, 'viewer');
    return revisions.list(chapter.id);
  }

  async function emitSafe(event, payload) {
    try { await emit(event, payload); } catch (error) { console.error(`[翎] 事件派发失败 ${event}: ${error.message}`); }
  }

  function bookRole(actor, bookId) {
    if (!actor || !actor.id) return null;
    return store.getBookRole(bookId, actor.id);
  }

  function requireRole(actor, bookId, need) {
    const role = bookRole(actor, bookId);
    if (!roleAllows(role, need)) {
      if (!role) throw forbiddenError('你没有访问这本书的权限');
      throw forbiddenError(need === 'owner' ? '只有书主可以执行这项操作' : '你需要编辑权限才能执行这项操作');
    }
    return role;
  }

  function requireActiveChapter(actor, chapterId, need = 'viewer') {
    const chapter = store.getChapter(chapterId);
    const role = requireRole(actor, chapter.bookId, need);
    return { chapter, role };
  }

  /* ----------------------------- 快照辅助 ----------------------------- */

  async function snapshotFingerprint(chapterId) {
    if (snapshotFingerprints.has(chapterId)) return snapshotFingerprints.get(chapterId);
    let value = null;
    try {
      const latest = store.listHistory(chapterId)[0];
      if (latest) {
        const snapshot = store.getSnapshot(chapterId, latest.id);
        value = fingerprintOf(snapshot);
      }
    } catch { value = null; }
    snapshotFingerprints.set(chapterId, value);
    return value;
  }

  async function captureSnapshot(chapterId, chapter, { actorId = null, reason = '自动快照', yState = null, force = false } = {}) {
    if (!chapter) return null;
    if (!force && !chapter.content && !chapter.html) return null;
    const fingerprint = fingerprintOf(chapter);
    if (!force && (await snapshotFingerprint(chapterId)) === fingerprint) return null;
    const meta = store.addSnapshot(chapterId, {
      title: chapter.title, content: chapter.content, html: chapter.html || '',
      docType: chapter.docType, yState, createdBy: actorId, reason
    });
    snapshotFingerprints.set(chapterId, fingerprint);
    return meta;
  }

  async function captureCurrentBeforeChange(actor, chapter, reason) {
    let yState = null;
    if (chapter.docType === 'rich' && collab?.exportState) {
      try { yState = await collab.exportState(chapter.id); } catch { yState = null; }
    }
    return captureSnapshot(chapter.id, chapter, { actorId: actor?.id || null, reason, yState });
  }

  /* ----------------------------- 书库与书 ----------------------------- */

  async function getLibrary(actor) {
    if (!actor) throw forbiddenError('请先登录');
    const library = store.getLibrary(actor.id);
    // 列表投影属于 API 层：让每个客户端知道自己在每本书里的角色，界面才能正确显示与裁剪操作。
    return { ...library, books: library.books.map((book) => ({ ...book, role: bookRole(actor, book.id) })) };
  }

  async function getBook(actor, bookId) {
    requireRole(actor, bookId, 'viewer');
    return store.getBook(bookId);
  }

  async function createBook(actor, input) {
    const book = store.createBook(input, { ownerId: actor.id });
    await emitSafe('book.created', { book, actorId: actor.id });
    return book;
  }

  async function updateBook(actor, bookId, patch) {
    requireRole(actor, bookId, 'editor');
    const book = store.updateBook(bookId, patch);
    await emitSafe('book.updated', { book, actorId: actor.id });
    return book;
  }

  async function deleteBook(actor, bookId) {
    requireRole(actor, bookId, 'owner');
    // 先落盘所有待保存的协作编辑，再整本移入回收站。
    if (collab) {
      const book = store.getBook(bookId);
      for (const chapter of book.chapters) await collab.flushChapter(chapter.id);
    }
    const book = store.deleteBook(bookId, { actorId: actor.id });
    if (collab) {
      for (const chapter of book.chapters) await collab.reloadChapter(chapter.id, '这本书已被移入回收站');
    }
    await emitSafe('book.deleted', { book, actorId: actor.id });
    await emitSafe('trash.changed', { actorId: actor.id });
    return { ok: true, book };
  }

  async function getTrash(actor) {
    if (!actor) throw forbiddenError('请先登录');
    const trash = store.getTrash();
    const books = trash.books.filter((book) => bookRole(actor, book.id) === 'owner');
    const chapters = trash.chapters.filter((chapter) => bookRole(actor, chapter.bookId) === 'owner');
    return { books, chapters };
  }

  async function restoreBook(actor, bookId) {
    requireRole(actor, bookId, 'owner');
    const book = store.restoreBook(bookId);
    await emitSafe('book.restored', { book, actorId: actor.id });
    await emitSafe('trash.changed', { actorId: actor.id });
    return { book };
  }

  async function permanentDeleteBook(actor, bookId) {
    requireRole(actor, bookId, 'owner');
    const chapterIds = store.trashedBookChapterIds(bookId);
    if (collab) for (const chapterId of chapterIds) await collab.reloadChapter(chapterId, '这本书已被彻底删除');
    const result = store.permanentDeleteBook(bookId);
    for (const chapterId of chapterIds) snapshotFingerprints.delete(chapterId);
    await emitSafe('book.purged', { bookId, actorId: actor.id });
    await emitSafe('trash.changed', { actorId: actor.id });
    return result;
  }

  /* ----------------------------- 章节与结构 ----------------------------- */

  async function createChapter(actor, bookId, input = {}) {
    requireRole(actor, bookId, 'editor');
    const chapter = store.createChapter(bookId, input);
    const book = store.getBook(bookId);
    await emitSafe('chapter.created', { chapter, book, actorId: actor.id });
    return { chapter, book };
  }

  async function getChapter(actor, chapterId) {
    const { chapter, role } = requireActiveChapter(actor, chapterId, 'viewer');
    return { ...chapter, access: { role, canWrite: roleAllows(role, 'editor') } };
  }

  async function getChapterAccess(actor, chapterId) {
    const { chapter, role } = requireActiveChapter(actor, chapterId, 'viewer');
    const book = store.getBook(chapter.bookId);
    return { chapter, book, role, canWrite: roleAllows(role, 'editor') };
  }

  async function updateChapter(actor, chapterId, patch) {
    const { chapter: before } = requireActiveChapter(actor, chapterId, 'editor');
    if (collab) await collab.flushChapter(chapterId);
    const current = store.getChapter(chapterId);
    const data = patch && typeof patch === 'object' ? patch : {};
    const rev = data.rev;
    if (rev !== undefined && (!Number.isInteger(rev) || rev < 1)) throw validationError('rev 必须是正整数');
    if (rev !== undefined && rev !== current.rev) throw conflictError('这一章已在别处更新，请先处理版本冲突', current);
    const willChangeContent = Object.prototype.hasOwnProperty.call(data, 'content') && data.content !== current.content;
    if (willChangeContent && current.docType === 'rich') throw validationError('富文本章节请通过协作编辑或转换接口修改正文');

    if (willChangeContent) {
      await captureSnapshot(chapterId, current, { actorId: actor.id, reason: '修改前自动保存', yState: null });
    }
    const chapter = store.updateChapter(chapterId, data);
    recordRevision(current, chapter, actor.id);
    const book = store.getBook(chapter.bookId);
    if (willChangeContent && collab) await collab.reloadChapter(chapterId, '正文已在别处更新，正在重新载入');
    const countDelta = countWords(chapter.content) - countWords(before.content);
    const payload = {
      chapter, book, actorId: actor.id,
      delta: { words: countDelta, characters: countCharacters(chapter.content) - countCharacters(before.content) },
      previous: { title: before.title, wordCount: countWords(before.content) }
    };
    await emitSafe(willChangeContent ? 'chapter.saved' : 'chapter.updated', payload);
    return { chapter, book, delta: payload.delta };
  }

  async function deleteChapter(actor, chapterId) {
    const { chapter } = requireActiveChapter(actor, chapterId, 'editor');
    if (collab) await collab.flushChapter(chapterId);
    const current = store.getChapter(chapterId);
    await captureSnapshot(chapterId, current, { actorId: actor.id, reason: '移入回收站前的快照', force: true, yState: current.docType === 'rich' ? await collab?.exportState?.(chapterId).catch(() => null) : null });
    const { chapter: removed, book } = store.deleteChapter(chapterId, { actorId: actor.id });
    if (collab) await collab.reloadChapter(chapterId, '这一章已被移入回收站');
    await emitSafe('chapter.deleted', { chapter: removed, book, actorId: actor.id });
    await emitSafe('trash.changed', { actorId: actor.id });
    return { chapter: removed, book };
  }

  async function restoreChapter(actor, chapterId) {
    const index = store.library.trash.chapters.findIndex((item) => item.id === chapterId);
    if (index === -1) throw notFoundError('回收站里没有这一章');
    const record = store.library.trash.chapters[index];
    requireRole(actor, record.bookId, 'owner');
    let book = store.getBook(record.bookId);
    if (book.chapters.some((chapter) => chapter.id === chapterId)) throw conflictError('这一章已经恢复');
    const { chapter, book: updatedBook } = store.restoreChapter(chapterId);
    if (collab) await collab.reloadChapter(chapterId, '章节已从回收站恢复');
    snapshotFingerprints.delete(chapterId);
    await emitSafe('chapter.restored', { chapter, book: updatedBook, actorId: actor.id });
    await emitSafe('trash.changed', { actorId: actor.id });
    return { chapter, book: updatedBook };
  }

  async function permanentDeleteChapter(actor, chapterId) {
    const index = store.library.trash.chapters.findIndex((item) => item.id === chapterId);
    if (index === -1) throw notFoundError('回收站里没有这一章');
    const record = store.library.trash.chapters[index];
    requireRole(actor, record.bookId, 'owner');
    if (collab) await collab.reloadChapter(chapterId, '这一章已被彻底删除');
    const result = store.permanentDeleteChapter(chapterId);
    snapshotFingerprints.delete(chapterId);
    await emitSafe('chapter.purged', { chapterId, bookId: record.bookId, actorId: actor.id });
    await emitSafe('trash.changed', { actorId: actor.id });
    return result;
  }

  async function reorderChapters(actor, bookId, input) {
    requireRole(actor, bookId, 'editor');
    const book = store.reorderChapters(bookId, input);
    await emitSafe('chapters.reordered', { book, actorId: actor.id });
    return book;
  }

  async function createVolume(actor, bookId, input) {
    requireRole(actor, bookId, 'editor');
    const result = store.createVolume(bookId, input);
    await emitSafe('volume.created', { book: result.book, volume: result.volume, actorId: actor.id });
    return result;
  }

  async function updateVolume(actor, volumeId, input) {
    const located = store._locateVolume(volumeId);
    requireRole(actor, located.book.id, 'editor');
    const result = store.updateVolume(volumeId, input);
    await emitSafe('volume.updated', { book: result.book, volume: result.volume, actorId: actor.id });
    return result;
  }

  async function deleteVolume(actor, volumeId) {
    const located = store._locateVolume(volumeId);
    requireRole(actor, located.book.id, 'editor');
    const result = store.deleteVolume(volumeId);
    await emitSafe('volume.deleted', { book: result.book, volumeId, actorId: actor.id });
    return result;
  }

  async function setOutline(actor, bookId, input) {
    requireRole(actor, bookId, 'editor');
    const book = store.setOutline(bookId, input);
    await emitSafe('outline.updated', { book, actorId: actor.id });
    return book;
  }

  /* ----------------------------- 协作提交与历史版本 ----------------------------- */

  async function handleCollabFlush({ chapterId, doc, yState, previousYState = null, actorId = null }) {
    const current = store.getChapter(chapterId);
    const derived = extractCanonicalFromDoc(doc, current.docType);
    const nextContent = derived.content;
    const nextHtml = derived.html || '';
    if (nextContent === current.content && nextHtml === (current.html || '')) {
      return { changed: false, chapter: current };
    }
    const snapshot = await captureSnapshot(chapterId, current, {
      actorId, reason: '协作自动快照', yState: current.docType === 'rich' ? previousYState : null
    });
    const result = store.applyDerivedChapterBody(chapterId, {
      content: nextContent,
      ...(current.docType === 'rich' ? { html: nextHtml } : {})
    });
    const chapter = result.chapter;
    const book = result.book;
    const delta = {
      words: countWords(chapter.content) - countWords(current.content),
      characters: countCharacters(chapter.content) - countCharacters(current.content)
    };
    // The CRDT flush can merge multiple editors; last sender is not reliable attribution.
    recordRevision(current, chapter, null);
    // 事件由上层协作适配器统一广播（带 source:'collab'），避免插件把同一份正文计两次。
    return { changed: true, chapter, book, delta, snapshot };
  }

  async function listHistory(actor, chapterId) {
    requireActiveChapter(actor, chapterId, 'viewer');
    if (collab) await collab.flushChapter(chapterId).catch(() => null);
    return { history: store.listHistory(chapterId) };
  }

  async function getSnapshot(actor, chapterId, versionId) {
    requireActiveChapter(actor, chapterId, 'viewer');
    return store.getSnapshot(chapterId, versionId);
  }

  async function restoreHistory(actor, chapterId, versionId) {
    const { chapter: current } = requireActiveChapter(actor, chapterId, 'editor');
    if (collab) await collab.flushChapter(chapterId);
    const live = store.getChapter(chapterId);
    const snapshot = store.getSnapshot(chapterId, versionId);
    await captureCurrentBeforeChange(actor, live, '恢复历史版本前自动保存');

    let nextBody;
    let richState = null;
    if (snapshot.docType === 'rich') {
      if (snapshot.yState) {
        try {
          const doc = new Y.Doc();
          Y.applyUpdate(doc, Buffer.from(snapshot.yState, 'base64'), 'load');
          nextBody = extractCanonicalFromDoc(doc, 'rich');
          richState = Buffer.from(Y.encodeStateAsUpdate(doc));
          doc.destroy();
        } catch { richState = null; }
      }
      if (!nextBody) {
        // 极旧/无 Yjs 状态的快照：用 Markdown 解析回退（仅影响格式，不丢失文本）。
        const doc = new Y.Doc();
        populateFragmentFromMarkdown(doc.getXmlFragment('default'), snapshot.content || '');
        nextBody = extractCanonicalFromDoc(doc, 'rich');
        richState = Buffer.from(Y.encodeStateAsUpdate(doc));
        doc.destroy();
      }
    } else {
      nextBody = { content: snapshot.content || '', html: '' };
    }
    const result = store.applyDerivedChapterBody(chapterId, { docType: snapshot.docType, content: nextBody.content, html: snapshot.docType === 'rich' ? nextBody.html : '' });
    recordRevision(live, result.chapter, actor.id);
    const collabPath = path.join(store.collabDir, `${chapterId}.bin`);
    if (snapshot.docType === 'rich' && richState) atomicWrite(collabPath, richState);
    else safeUnlink(collabPath);
    if (collab) await collab.reloadChapter(chapterId, '历史版本已恢复，正在重新载入');
    snapshotFingerprints.set(chapterId, fingerprintOf(snapshot));
    const payload = {
      chapter: result.chapter, book: result.book, actorId: actor.id, versionId,
      delta: { words: countWords(result.chapter.content) - countWords(live.content), characters: countCharacters(result.chapter.content) - countCharacters(live.content) },
      previous: { title: live.title, wordCount: countWords(live.content) }
    };
    await emitSafe('chapter.restored-version', payload);
    await emitSafe('chapter.saved', { ...payload, restored: true });
    return { chapter: result.chapter, book: result.book };
  }

  async function convertChapter(actor, chapterId, input = {}) {
    const { chapter: current } = requireActiveChapter(actor, chapterId, 'editor');
    const target = input.docType || input.targetDocType;
    if (!DOC_TYPES.includes(target)) throw validationError('目标文档类型只能是 plain、markdown 或 rich');
    if (collab) await collab.flushChapter(chapterId);
    const live = store.getChapter(chapterId);
    if (live.docType === target) return { chapter: live, book: store.getBook(live.bookId), unchanged: true };
    const typeLabel = { plain: '纯文本', markdown: 'Markdown', rich: '富文本' };
    await captureCurrentBeforeChange(actor, live, `转换为${typeLabel[target]}前自动保存`);

    const collabPath = path.join(store.collabDir, `${chapterId}.bin`);
    let result;
    if (target === 'rich') {
      const doc = new Y.Doc();
      const fragment = doc.getXmlFragment('default');
      if (live.docType === 'plain') populateFragmentFromPlainText(fragment, live.content || '');
      else populateFragmentFromMarkdown(fragment, live.content || '');
      const derived = extractCanonicalFromDoc(doc, 'rich');
      atomicWrite(collabPath, Buffer.from(Y.encodeStateAsUpdate(doc)));
      doc.destroy();
      result = store.applyDerivedChapterBody(chapterId, { docType: 'rich', content: derived.content, html: derived.html });
    } else {
      // 用转换前最新的 Y.Doc（若房间存在）派生新正文；否则从当前章节派生。
      let doc = new Y.Doc();
      const exported = collab?.exportState ? await collab.exportState(chapterId).catch(() => null) : null;
      if (exported) Y.applyUpdate(doc, Buffer.from(exported, 'base64'), 'load');
      else seedYDocFromChapter(live, doc);
      const nextText = live.docType === 'rich'
        ? (target === 'plain' ? fragmentToPlainText(doc.getXmlFragment('default')) : renderFragmentToMarkdown(doc.getXmlFragment('default')))
        : live.docType === 'markdown' && target === 'plain'
          ? markdownToPlainText(live.content)
          : live.content;
      doc.destroy();
      safeUnlink(collabPath);
      result = store.applyDerivedChapterBody(chapterId, { docType: target, content: nextText, html: '' });
    }
    recordRevision(live, result.chapter, actor.id);
    if (collab) await collab.reloadChapter(chapterId, '章节文档类型已转换，正在重新载入');
    snapshotFingerprints.set(chapterId, fingerprintOf(live));
    const payload = { chapter: result.chapter, book: result.book, actorId: actor.id, from: live.docType, to: target };
    await emitSafe('chapter.converted', payload);
    await emitSafe('chapter.updated', payload);
    return { chapter: result.chapter, book: result.book, unchanged: false };
  }

  /* ----------------------------- 搜索与标签 ----------------------------- */

  async function search(actor, options = {}) {
    const query = typeof options.q === 'string' ? options.q.trim() : '';
    if (!query) return { query: '', total: 0, results: [] };
    if (query.length > 100) throw validationError('搜索关键词不能超过 100 个字符');
    const limit = Number.isInteger(options.limit) ? Math.min(200, Math.max(1, options.limit)) : 50;
    const needle = query.toLocaleLowerCase();
    const tagFilter = Array.isArray(options.tags) ? options.tags.filter((tag) => typeof tag === 'string' && tag) : [];
    const docTypeFilter = options.docType && DOC_TYPES.includes(options.docType) ? options.docType : null;
    const bookIdFilter = typeof options.bookId === 'string' && options.bookId ? options.bookId : null;
    if (bookIdFilter) requireRole(actor, bookIdFilter, 'viewer');

    const library = store.getLibrary(actor.id);
    const books = bookIdFilter ? library.books.filter((book) => book.id === bookIdFilter) : library.books;
    const results = [];
    let total = 0;
    for (const book of books) {
      for (const meta of book.chapters) {
        if (docTypeFilter && meta.docType !== docTypeFilter) continue;
        if (tagFilter.length && !tagFilter.every((tag) => meta.tags.includes(tag))) continue;
        const chapter = store.getChapter(meta.id);
        const titleLower = chapter.title.toLocaleLowerCase();
        const bodyLower = chapter.content.toLocaleLowerCase();
        const titleIndex = titleLower.indexOf(needle);
        const bodyIndex = bodyLower.indexOf(needle);
        if (titleIndex === -1 && bodyIndex === -1) continue;
        let occurrences = 0;
        let from = 0;
        while ((from = bodyLower.indexOf(needle, from)) !== -1) { occurrences += 1; from += Math.max(1, needle.length); }
        let snippet = '';
        let matchStart = -1;
        if (bodyIndex !== -1) {
          const start = Math.max(0, bodyIndex - 34);
          const end = Math.min(chapter.content.length, bodyIndex + query.length + 70);
          snippet = `${start > 0 ? '…' : ''}${chapter.content.slice(start, end).replace(/\s+/g, ' ').trim()}${end < chapter.content.length ? '…' : ''}`;
          const rawSlice = chapter.content.slice(start, end);
          const localIndex = rawSlice.toLocaleLowerCase().indexOf(needle);
          matchStart = localIndex !== -1 ? (start > 0 ? localIndex + 1 : localIndex) : -1;
        } else {
          snippet = chapter.content.replace(/\s+/g, ' ').trim().slice(0, 84);
        }
        total += 1;
        if (results.length < limit) {
          results.push({
            bookId: book.id, bookTitle: book.title, chapterId: chapter.id, chapterTitle: chapter.title,
            docType: chapter.docType, tags: chapter.tags,
            snippet, matchStart, occurrences, matchInTitle: titleIndex !== -1, updatedAt: chapter.updatedAt
          });
        }
      }
    }
    results.sort((a, b) => Number(b.matchInTitle) - Number(a.matchInTitle) || b.occurrences - a.occurrences || String(b.updatedAt).localeCompare(String(a.updatedAt)));
    return { query, total, limited: total > results.length, results };
  }

  /**
   * 批量字面量替换正文。沿用搜索的筛选条件（bookId/tags/docType/chapterIds），
   * 只处理调用者有编辑权限的章节；每章改动前留存快照，富文本在 Y.Doc 内改文字
   * 并立即落盘/断开旧协作房间，避免旧客户端状态把替换结果合并回来。
   */
  async function replaceInChapters(actor, options = {}) {
    if (!actor) throw forbiddenError('请先登录');
    const query = typeof options.query === 'string' ? options.query : '';
    const replacement = typeof options.replacement === 'string' ? options.replacement : '';
    if (!query.trim()) throw validationError('请输入要查找的内容');
    if (query.length > 100) throw validationError('搜索关键词不能超过 100 个字符');
    if (replacement.length > 1000) throw validationError('替换内容不能超过 1000 个字符');
    if (/\r|\n/.test(query)) throw validationError('批量替换的关键词不能包含换行');
    const needle = query.toLocaleLowerCase();
    const docTypeFilter = options.docType && DOC_TYPES.includes(options.docType) ? options.docType : null;
    const tagFilter = Array.isArray(options.tags) ? options.tags.filter((tag) => typeof tag === 'string' && tag) : [];
    const bookIdFilter = typeof options.bookId === 'string' && options.bookId ? options.bookId : null;
    if (bookIdFilter) requireRole(actor, bookIdFilter, 'viewer');
    const explicitIds = Array.isArray(options.chapterIds) ? new Set(options.chapterIds.filter((id) => typeof id === 'string')) : null;
    const library = store.getLibrary(actor.id);
    const books = bookIdFilter ? library.books.filter((book) => book.id === bookIdFilter) : library.books;
    const replaced = []; const skipped = [];
    let totalReplaced = 0;
    for (const book of books) {
      for (const meta of book.chapters) {
        if (explicitIds && !explicitIds.has(meta.id)) continue;
        if (docTypeFilter && meta.docType !== docTypeFilter) continue;
        if (tagFilter.length && !tagFilter.every((tag) => meta.tags.includes(tag))) continue;
        let candidate = store.getChapter(meta.id);
        if (!literalMatches(candidate.content || '', needle).length) continue;
        if (!roleAllows(bookRole(actor, book.id), 'editor')) {
          skipped.push({ chapterId: candidate.id, title: candidate.title, reason: '没有编辑权限' });
          continue;
        }
        if (collab) await collab.flushChapter(candidate.id);
        candidate = store.getChapter(meta.id);
        const count = literalMatches(candidate.content || '', needle).length;
        if (!count) continue;
        if (candidate.docType === 'rich') {
          let exported = null;
          if (collab?.exportState) exported = await collab.exportState(candidate.id).catch(() => null);
          const doc = new Y.Doc();
          try {
            if (exported) Y.applyUpdate(doc, Buffer.from(exported, 'base64'), 'load');
            else seedYDocFromChapter(candidate, doc);
            const outcome = replaceInRichNode(doc.getXmlFragment('default'), needle, replacement);
            if (!outcome.count) {
              skipped.push({ chapterId: candidate.id, title: candidate.title, reason: outcome.skipped || '未能在富文本内定位到完整文字片段' });
              continue;
            }
            await captureCurrentBeforeChange(actor, candidate, '批量替换前自动保存');
            const derived = extractCanonicalFromDoc(doc, 'rich');
            const nextState = Buffer.from(Y.encodeStateAsUpdate(doc));
            const collabPath = path.join(store.collabDir, `${candidate.id}.bin`);
            atomicWrite(collabPath, nextState);
            const applied = store.applyDerivedChapterBody(candidate.id, { content: derived.content, html: derived.html });
            recordRevision(candidate, applied.chapter, actor.id);
            if (collab) await collab.reloadChapter(candidate.id, '正文已批量替换，正在重新载入');
            await emitSafe('chapter.saved', {
              chapter: applied.chapter, book: applied.book, actorId: actor.id, batchReplace: true,
              delta: { words: countWords(applied.chapter.content) - countWords(candidate.content), characters: countCharacters(applied.chapter.content) - countCharacters(candidate.content) },
              previous: { title: candidate.title, wordCount: countWords(candidate.content) }
            });
            replaced.push({ bookId: book.id, chapterId: candidate.id, title: candidate.title, docType: candidate.docType, count: outcome.count });
            totalReplaced += outcome.count;
            if (outcome.skipped) skipped.push({ chapterId: candidate.id, title: candidate.title, reason: outcome.skipped });
          } finally { doc.destroy(); }
        } else {
          let next = candidate.content;
          for (const [start, end] of [...literalMatches(next, needle)].reverse()) {
            next = next.slice(0, start) + replacement + next.slice(end);
          }
          if (next === candidate.content) {
            skipped.push({ chapterId: candidate.id, title: candidate.title, reason: '未能定位到完整文字片段' });
            continue;
          }
          await updateChapter(actor, candidate.id, { content: next, rev: candidate.rev });
          replaced.push({ bookId: book.id, chapterId: candidate.id, title: candidate.title, docType: candidate.docType, count });
          totalReplaced += count;
        }
      }
    }
    return { query, replacement, totalReplaced, chapters: replaced, skipped };
  }

  async function listTags(actor) {
    if (!actor) throw forbiddenError('请先登录');
    const counts = new Map();
    for (const book of store.getLibrary(actor.id).books) {
      for (const chapter of book.chapters) {
        for (const tag of chapter.tags || []) counts.set(tag, (counts.get(tag) || 0) + 1);
      }
    }
    return { tags: [...counts.entries()].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'zh-CN')) };
  }

  /** 兼容旧插件 API 的按用户作用域门面；插件无法借此越过书稿权限。 */
  function forActor(actor) {
    return {
      getLibrary: () => getLibrary(actor),
      getBook: (bookId) => getBook(actor, bookId),
      createBook: (input) => createBook(actor, input),
      updateBook: (bookId, patch) => updateBook(actor, bookId, patch),
      deleteBook: (bookId) => deleteBook(actor, bookId),
      getChapter: (chapterId) => getChapter(actor, chapterId),
      createChapter: (bookId, input) => createChapter(actor, bookId, input),
      updateChapter: (chapterId, patch) => updateChapter(actor, chapterId, patch),
      deleteChapter: (chapterId) => deleteChapter(actor, chapterId),
      reorderChapters: (bookId, input) => reorderChapters(actor, bookId, input),
      setOutline: (bookId, input) => setOutline(actor, bookId, input),
      search: (options) => search(actor, options),
      listTags: () => listTags(actor),
      listHistory: (chapterId) => listHistory(actor, chapterId),
      getSnapshot: (chapterId, versionId) => getSnapshot(actor, chapterId, versionId),
      restoreHistory: (chapterId, versionId) => restoreHistory(actor, chapterId, versionId),
      convertChapter: (chapterId, input) => convertChapter(actor, chapterId, input),
      getTrash: () => getTrash(actor),
      restoreBook: (bookId) => restoreBook(actor, bookId),
      restoreChapter: (chapterId) => restoreChapter(actor, chapterId)
    };
  }

  function resetCaches() {
    snapshotFingerprints.clear();
  }

  return {
    store,
    emit: emitSafe,
    getLibrary, getBook, createBook, updateBook, deleteBook, getTrash, restoreBook, permanentDeleteBook,
    createChapter, getChapter, getChapterAccess, updateChapter, deleteChapter, restoreChapter, permanentDeleteChapter,
    reorderChapters, createVolume, updateVolume, deleteVolume, setOutline,
    handleCollabFlush, listHistory, getSnapshot, restoreHistory, convertChapter, listRevisions,
    search, replaceInChapters, listTags, forActor, resetCaches
  };
}
