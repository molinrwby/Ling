import path from 'node:path';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { atomicWriteJson, readJson, nowIso } from './util.mjs';
import { forbiddenError, notFoundError, validationError } from './errors.mjs';

export function createChapterComments(dataDir, core) {
  const directory = path.join(dataDir, 'chapter-comments');
  async function pending(actor) {
    const { books } = await core.getLibrary(actor);
    const files = new Set(fs.existsSync(directory) ? fs.readdirSync(directory) : []);
    let count = 0;
    const items = [];
    for (const book of books) for (const chapter of book.chapters) {
      const name = `${chapter.id}.json`;
      if (!/^[\w-]{1,120}$/.test(chapter.id) || !files.has(name)) continue;
      for (const thread of readJson(path.join(directory, name), '章节批注', [])) {
        if (thread.resolved) continue;
        count++;
        if (items.length < 5 || thread.createdAt > items.at(-1).createdAt) {
          items.push({ chapterId: chapter.id, chapterTitle: chapter.title, bookId: book.id,
            bookTitle: book.title, createdAt: thread.createdAt });
          items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          if (items.length > 5) items.pop();
        }
      }
    }
    return { count, items };
  }
  async function handle(actor, chapterId, method, threadId, body) {
    // Authorization precedes all reads and writes, including on removed chapters.
    const { chapter, role } = await core.getChapterAccess(actor, chapterId);
    if (!/^[\w-]{1,120}$/.test(chapter.id)) throw notFoundError();
    const file = path.join(directory, `${chapter.id}.json`);
    const threads = readJson(file, '章节批注', []);
    if (method === 'GET' && !threadId) return { threads };
    const author = { id: actor.id, name: actor.displayName || actor.username };
    const checkedText = (value, max, label) => {
      const text = typeof value === 'string' ? value.trim() : '';
      if (!text || text.length > max) throw validationError(`${label}应为 1–${max} 字符`);
      return text;
    };
    const entry = () => ({ id: randomUUID(), author, text: checkedText(body.text, 2000, '批注'), createdAt: nowIso() });
    let thread;
    if (method === 'POST' && !threadId) {
      if (threads.length >= 500) throw validationError('本章批注已达上限');
      const quote = checkedText(body.quote, 500, '引用');
      const matches = chapter.content.includes(quote);
      thread = { ...entry(), quote, revision: chapter.rev, matchesAtCreation: matches, resolved: false, replies: [] };
      threads.unshift(thread);
    } else {
      thread = threads.find(item => item.id === threadId);
      if (!thread) throw notFoundError('找不到这条批注');
      if (method === 'POST') {
        if (thread.replies.length >= 100) throw validationError('此批注的回复已达上限');
        thread.replies.push(entry());
      } else if (method === 'PATCH') {
        if (actor.id !== thread.author.id && role !== 'owner') throw forbiddenError('只能由批注作者或书主更改处理状态');
        if (typeof body.resolved !== 'boolean') throw validationError('处理状态必须是布尔值');
        thread.resolved = body.resolved;
      } else throw notFoundError();
    }
    atomicWriteJson(file, threads);
    return { thread };
  }
  return { handle, pending };
}
