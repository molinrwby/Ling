// Directory access is explicit and lasts only while the dialog is open.
const pattern = /^ling-([a-f0-9]{64})\.json$/;
const indexPattern = /^ling-index-([a-f0-9]{64})\.json$/;
const limit = 10 * 1024 * 1024;
const maxChapters = 5000;

function validChapter(chapter) {
  return chapter && typeof chapter.title === 'string' && typeof chapter.content === 'string' &&
    ['plain', 'markdown', 'rich'].includes(chapter.docType) && Array.isArray(chapter.tags || []);
}

function validateChapters(chapters) {
  if (chapters.length > maxChapters) throw Error('章节数超过 5000');
  const invalid = chapters.findIndex(chapter => !validChapter(chapter));
  if (invalid !== -1) throw Error(`快照包含无效章节：第 ${invalid + 1} 章`);
}

function validateChapterHashes(hashes) {
  if (hashes.length > maxChapters) throw Error('章节数超过 5000');
  if (hashes.some(hash => typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash))) throw Error('无效的章节索引');
}

async function digest(value) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
}

async function fingerprint(payload) {
  if (payload?.format !== 'ling-library-export' || payload.version !== 2 ||
      !Array.isArray(payload.books) || payload.books.length !== 1 ||
      typeof payload.books[0]?.title !== 'string' || !payload.books[0].title.trim() || !Array.isArray(payload.books[0].chapters)) {
    throw Error('需要一份有效的单书快照');
  }
  return digest(payload.books);
}

async function readFile(handle, label) {
  try { return await handle.getFile(); }
  catch (cause) { throw new Error(`${label}尚未同步或不可读，请确认文件已下载到本地。`, { cause }); }
}

async function readJson(file, label) {
  let text;
  try { text = await file.text(); }
  catch (cause) { throw new Error(`${label}尚未同步或不可读，请确认文件已下载到本地。`, { cause }); }
  try { return JSON.parse(text); }
  catch (cause) { throw new Error(`${label}格式不完整或已损坏，请等待网盘同步后重试。`, { cause }); }
}

async function readManifest(handle) {
  const file = await readFile(handle, '快照文件');
  if (file.size > limit) throw Error('快照超过 10 MB');
  const data = await readJson(file, '快照文件');
  const incremental = indexPattern.exec(handle.name);
  const expected = (pattern.exec(handle.name) || incremental)?.[1];
  if (expected !== await fingerprint(data)) throw Error('快照内容校验失败，请等待网盘完成同步');
  const chapters = data.books[0].chapters;
  if (incremental) validateChapterHashes(chapters);
  else validateChapters(chapters);
  return data;
}

async function readPart(handle, hash, remaining, label = '章节文件') {
  const file = await readFile(handle, label);
  if (file.size > remaining) throw Error('重组后的快照超过 10 MB');
  const chapter = await readJson(file, label);
  if (await digest(chapter) !== hash) throw Error(`${label}校验失败，请等待网盘完成同步`);
  if (!validChapter(chapter)) throw Error(`${label}格式无效，无法接收`);
  return {chapter, size:file.size};
}

export async function readSnapshot(handle, directory) {
  const data = await readManifest(handle);
  if (!indexPattern.test(handle.name)) return data;
  const book = data.books[0];
  const hashes = book.chapters;
  book.chapters = [];
  let remaining = limit - new Blob([JSON.stringify(data)]).size;
  for (const hash of hashes) {
    let part;
    try { part = await directory.getFileHandle(`ling-part-${hash}.json`); }
    catch { throw Error(`第 ${book.chapters.length+1} 章尚未同步或不可读，未导入任何内容`); }
    const separator = book.chapters.length ? 1 : 0;
    const {chapter,size} = await readPart(part,hash,remaining - separator, `第 ${book.chapters.length+1} 章`);
    book.chapters.push(chapter);
    remaining -= size + separator;
  }
  return data;
}

async function writeOnce(directory, name, data, verify) {
  const text = JSON.stringify(data);
  if (new Blob([text]).size > limit) throw Error('快照超过 10 MB');
  let handle;
  try { handle = await directory.getFileHandle(name); }
  catch (e) { if (e.name !== 'NotFoundError') throw e; }
  if (handle) { await verify(handle); return false; }
  handle = await directory.getFileHandle(name, { create: true });
  const stream = await handle.createWritable();
  try { await stream.write(text); await stream.close(); }
  catch (e) {
    try { await stream.abort(); } catch { /* Preserve the original write error. */ }
    throw e;
  }
  await verify(handle);
  return true;
}

export async function publishSnapshot(directory, data) {
  const hash = await fingerprint(data);
  validateChapters(data.books[0].chapters);
  return writeOnce(directory, `ling-${hash}.json`, data, readManifest);
}

// Only advertise the new version after all its parts have been written and verified.
export async function publishIncremental(directory, data) {
  await fingerprint(data);
  const book = data.books[0];
  validateChapters(book.chapters);
  if (new Blob([JSON.stringify(data)]).size > limit) throw Error('快照超过 10 MB');
  const hashes = [];
  let added = 0;
  for (const chapter of book.chapters) {
    const hash = await digest(chapter);
    if (await writeOnce(directory, `ling-part-${hash}.json`, chapter, h => readPart(h,hash,limit))) added++;
    hashes.push(hash);
  }
  const index = {...data, books:[{...book,chapters:hashes}]};
  const written = await writeOnce(directory, `ling-index-${await fingerprint(index)}.json`, index, readManifest);
  return {added, reused: hashes.length-added, written};
}

export async function listSnapshots(directory) {
  const rows = [];
  let skipped = 0;
  for await (const h of directory.values()) {
    if (h.kind !== 'file' || !(pattern.test(h.name) || indexPattern.test(h.name))) continue;
    try {
      const data = await readManifest(h);
      rows.push({ handle: h, incremental:indexPattern.test(h.name), title: data.books[0].title, count: data.books[0].chapters.length,
        time: Date.parse(data.exportedAt) || 0 });
    } catch { skipped++; }
  }
  return { rows: rows.sort((a,b) => b.time - a.time), skipped };
}
