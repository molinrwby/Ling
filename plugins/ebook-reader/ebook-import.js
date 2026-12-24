// EPUB import is intentionally text-only. Archive members are never written to
// disk, resolved against the network, or inserted into the reader document.
const MiB = 1024 * 1024;
const EPUB_LIMIT = 128 * MiB;
const TXT_LIMIT = 32 * MiB;
const MEMBER_LIMIT = 8 * MiB;
const EPUB_TEXT_LIMIT = 64 * MiB;
const ENTRY_LIMIT = 20000;
const CHAPTER_LIMIT = 12000;

const utf8 = new TextDecoder('utf-8', { fatal: true });
const volumeHeading = /^(?:第[ 　]*[0-9０-９零〇一二三四五六七八九十百千万两壹贰叁肆伍陆柒捌玖拾佰仟]+[ 　]*(?:卷|部|册)|(?:卷|部|册)[ 　]*[0-9０-９零〇一二三四五六七八九十百千万两]+|[上中下前后](?:卷|部|册)|(?:volume|book|part)\s+(?:\d+|[ivxlcdm]+)(?=\s|$|[：:.-]))/iu;
const chapterHeading = /^(?:第[ 　]*[0-9０-９零〇一二三四五六七八九十百千万两壹贰叁肆伍陆柒捌玖拾佰仟]+[ 　]*(?:章|节|回|话|集|篇)|(?:chapter|prologue|epilogue)\b|(?:序章|序言|前言|楔子|引子|尾声|后记|番外)(?=$|[ 　：:（(【—-]|[一二三四五六七八九十0-9]))/iu;

function problem(message) {
  return new Error(message);
}

function label(s) {
  return String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 240);
}

function normalizeText(s) {
  return s.replace(/\r\n?/g, '\n').replace(/\u0000/g, '').replace(/\u2028/g, '\n').replace(/\u2029/g, '\n\n');
}

function newBook(title, author, format) {
  return { title, author, format, volumes: [] };
}

function chapterWriter(book) {
  let lastGroup;
  let count = 0;
  return (group, title, text) => {
    if (!text.trim()) return;
    if (++count > CHAPTER_LIMIT) throw problem('章节太多，超过导入上限。');
    if (group !== lastGroup || !book.volumes.length) {
      book.volumes.push({ title: group?.title || '正文', chapters: [] });
      lastGroup = group;
    }
    book.volumes.at(-1).chapters.push({ title: label(title) || `章节 ${count}`, text });
  };
}

function checkBook(book) {
  if (!book.volumes.length) throw problem('没有找到可导入的正文文本。');
  return book;
}

function decodeTxt(bytes) {
  try {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le', { fatal: true }).decode(bytes);
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be', { fatal: true }).decode(bytes);
    try {
      return utf8.decode(bytes);
    } catch {
      return new TextDecoder('gb18030', { fatal: true }).decode(bytes);
    }
  } catch {
    throw problem('无法识别 TXT 编码；请使用 UTF-8 或 GB18030。');
  }
}

async function importTxt(file, title) {
  const decoded = decodeTxt(new Uint8Array(await file.arrayBuffer()));
  if (/[\u0000-\u0008\u000b\u000e-\u001f]/u.test(decoded)) throw problem('此 TXT 包含二进制数据或使用了不支持的编码。');
  const book = newBook(title, '', 'txt');
  const add = chapterWriter(book);
  let group;
  let heading = '';
  let text = normalizeText(decoded);
  // Strip a de facto title BOM following a GB18030 decode, if present.
  if (text.startsWith('\uFEFF')) text = text.slice(1);
  let textStart = 0;
  let rowStart = 0;
  let foundHeading = false;
  const flush = (end) => {
    // Keep wide ideographic indentation inside a paragraph.
    const body = text.slice(textStart, end).trimEnd().replace(/^\n+/u, '');
    add(group, heading || (foundHeading && !group ? '前置内容' : '正文'), body);
  };
  while (rowStart < text.length) {
    const newline = text.indexOf('\n', rowStart);
    const rowEnd = newline < 0 ? text.length : newline;
    const next = rowEnd + 1;
    if (rowEnd - rowStart <= 96) {
      const row = text.slice(rowStart, rowEnd).trim().replace(/^#+\s+|^[【\[]|[】\]]$/gu, '');
      const isVolume = row.length <= 64 && volumeHeading.test(row);
      const isChapter = chapterHeading.test(row);
      // Reject likely short narrative sentences rather than splitting on
      // a reference such as “第一章讲述了……”。
      if ((isVolume || isChapter) && !/[。！？!?；;]$/u.test(row)) {
        foundHeading = true;
        flush(rowStart);
        if (isVolume) {
          group = { title: row };
          heading = '';
        } else {
          heading = row;
        }
        textStart = next;
      }
    }
    rowStart = next;
  }
  flush(text.length);
  if (!book.volumes.length && text.trim()) add(undefined, '正文', text.trim());
  return checkBook(book);
}

function zipProblem() {
  return problem('EPUB 压缩包损坏，或使用了不支持的 ZIP 结构。');
}

const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  for (let bit = 0; bit < 8; bit++) i = (i >>> 1) ^ (0xedb88320 & -(i & 1));
  return i;
});

function crc32(bytes) {
  let crc = -1;
  for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
  return (crc ^ -1) >>> 0;
}

async function inflateMember(blob, size) {
  let decompressor;
  try {
    decompressor = new DecompressionStream('deflate-raw');
  } catch {
    throw problem('当前浏览器不支持 EPUB 解压，请使用新版 Chromium、Edge 或 Firefox。');
  }
  // Small input chunks let us enforce the expanded-size limit before a
  // dishonest ZIP header can make a single transform buffer huge output.
  let packedOffset = 0;
  const input = new ReadableStream({
    async pull(controller) {
      if (packedOffset >= blob.size) return controller.close();
      const next = packedOffset + 4096;
      controller.enqueue(new Uint8Array(await blob.slice(packedOffset, next).arrayBuffer()));
      packedOffset = next;
    },
  });
  const reader = input.pipeThrough(decompressor).getReader();
  const bytes = new Uint8Array(size);
  let filled = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value.length > size - filled) throw zipProblem();
      bytes.set(value, filled);
      filled += value.length;
    }
  } catch {
    await reader.cancel().catch(() => {});
    throw zipProblem();
  } finally {
    reader.releaseLock();
  }
  if (filled !== size) throw zipProblem();
  return bytes;
}

async function openZip(file) {
  // EPUB normally uses conventional ZIP byte offsets. Resolve local offsets
  // from the central directory (also works with ZIP data descriptors).
  const tailStart = Math.max(0, file.size - 22 - 65535);
  const tail = new DataView(await file.slice(tailStart).arrayBuffer());
  let end = tail.byteLength - 22;
  while (end >= 0 && (tail.getUint32(end, true) !== 0x06054b50 || end + 22 + tail.getUint16(end + 20, true) !== tail.byteLength)) end--;
  if (end < 0) throw zipProblem();
  const count = tail.getUint16(end + 10, true);
  const directorySize = tail.getUint32(end + 12, true);
  const directoryStart = tail.getUint32(end + 16, true);
  if (tail.getUint16(end + 4, true) || tail.getUint16(end + 6, true) || tail.getUint16(end + 8, true) !== count ||
      count > ENTRY_LIMIT || directorySize > MEMBER_LIMIT || directoryStart + directorySize > tailStart + end) throw zipProblem();
  const directory = new DataView(await file.slice(directoryStart, directoryStart + directorySize).arrayBuffer());
  const entries = new Map();
  let offset = 0;
  for (let i = 0; i < count; i++) {
    if (offset + 46 > directorySize || directory.getUint32(offset, true) !== 0x02014b50) throw zipProblem();
    const nameLength = directory.getUint16(offset + 28, true);
    const extraLength = directory.getUint16(offset + 30, true);
    const commentLength = directory.getUint16(offset + 32, true);
    const next = offset + 46 + nameLength + extraLength + commentLength;
    if (!nameLength || next > directorySize || directory.getUint16(offset + 34, true)) throw zipProblem();
    let name;
    try {
      name = utf8.decode(new Uint8Array(directory.buffer, offset + 46, nameLength));
    } catch {
      // EPUB entry names are UTF-8. Ignore unrelated legacy ZIP entries.
      offset = next;
      continue;
    }
    if (!name.endsWith('/')) {
      if (entries.has(name)) throw zipProblem();
      entries.set(name, {
        flags: directory.getUint16(offset + 8, true),
        method: directory.getUint16(offset + 10, true),
        crc: directory.getUint32(offset + 16, true),
        packed: directory.getUint32(offset + 20, true),
        size: directory.getUint32(offset + 24, true),
        offset: directory.getUint32(offset + 42, true),
      });
    }
    offset = next;
  }
  let expanded = 0;
  return {
    has: (path) => entries.has(path),
    async read(path) {
      const ent = entries.get(path);
      if (!ent) throw problem(`EPUB 缺少文件：${label(path)}`);
      if (ent.flags & 0x41) throw problem('无法打开加密的 EPUB 正文。');
      if (ent.size > MEMBER_LIMIT || ent.packed > MEMBER_LIMIT || (expanded += ent.size) > EPUB_TEXT_LIMIT) {
        throw problem('EPUB 解包后的正文太大，超过导入上限。');
      }
      if (ent.offset + 30 > directoryStart) throw zipProblem();
      const header = new DataView(await file.slice(ent.offset, ent.offset + 30).arrayBuffer());
      if (header.getUint32(0, true) !== 0x04034b50 || header.getUint16(6, true) !== ent.flags || header.getUint16(8, true) !== ent.method) throw zipProblem();
      const nameLength = header.getUint16(26, true);
      const start = ent.offset + 30 + nameLength + header.getUint16(28, true);
      if (!nameLength || start + ent.packed > directoryStart) throw zipProblem();
      const localName = new Uint8Array(await file.slice(ent.offset + 30, ent.offset + 30 + nameLength).arrayBuffer());
      try {
        if (utf8.decode(localName) !== path) throw zipProblem();
      } catch {
        throw zipProblem();
      }
      const blob = file.slice(start, start + ent.packed);
      let bytes;
      if (ent.method === 0 && ent.packed === ent.size) bytes = new Uint8Array(await blob.arrayBuffer());
      else if (ent.method === 8) bytes = await inflateMember(blob, ent.size);
      else throw zipProblem();
      if (crc32(bytes) !== ent.crc) throw zipProblem();
      return bytes;
    },
  };
}

// Interpret publication URLs only as in-memory ZIP paths. This deliberately
// rejects external links and traversal above the publication root.
function localTarget(base, href) {
  if (typeof href !== 'string') return null;
  const raw = href.trim();
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/)|[\\\x00-\x1f]/iu.test(raw)) return null;
  const hash = raw.indexOf('#');
  const rawPath = (hash < 0 ? raw : raw.slice(0, hash)).split('?')[0];
  const parts = rawPath.startsWith('/') ? [] : base.split('/').slice(0, -1);
  try {
    for (const rawPart of rawPath.split('/')) {
      const part = decodeURIComponent(rawPart);
      if (!part || part === '.') continue;
      if (/[\\/\x00-\x1f]/u.test(part)) return null;
      if (part === '..') {
        if (!parts.length) return null;
        parts.pop();
      } else {
        parts.push(part);
      }
    }
    return { path: rawPath ? parts.join('/') : base, id: hash < 0 ? '' : decodeURIComponent(raw.slice(hash + 1)) };
  } catch {
    return null;
  }
}

const childrenNamed = (node, name) => Array.from(node?.children ?? []).filter(child => child.localName === name);
const childNamed = (node, name) => childrenNamed(node, name)[0];
const findNamed = (node, name) => node.getElementsByTagNameNS('*', name)[0];

function decodeXmlBytes(bytes) {
  try {
    if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0x3c && bytes[1] === 0)) {
      return new TextDecoder('utf-16le', { fatal: true }).decode(bytes);
    }
    if ((bytes[0] === 0xfe && bytes[1] === 0xff) || (bytes[0] === 0 && bytes[1] === 0x3c)) {
      return new TextDecoder('utf-16be', { fatal: true }).decode(bytes);
    }
    const head = new TextDecoder().decode(bytes.subarray(0, 200));
    const encoding = /^\s*<\?xml\s[^?]*\bencoding\s*=\s*["']([-\w]+)["']/i.exec(head)?.[1] ?? 'utf-8';
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    throw problem('无法识别 EPUB 文档编码。');
  }
}

function parseXml(source, path, html = false) {
  // No DTD processing or detached document with active HTML resources.
  if (/<!ENTITY\s|<!DOCTYPE[^>]*\[/i.test(source)) throw problem(`EPUB 文档含不支持的 XML 实体声明：${label(path)}`);
  const neutral = source.replace(/<!DOCTYPE\s+[^>]*>/i, '');
  const xml = new DOMParser().parseFromString(neutral, 'application/xml');
  if (!findNamed(xml, 'parsererror')) return xml;
  if (html) {
    // Legacy EPUBs can contain HTML-style named entities, omitted end tags,
    // etc. Template contents live in an inert document and are never attached.
    const template = document.createElement('template');
    template.innerHTML = neutral;
    const root = template.content;
    // The template HTML parser flattens the outer html/head/body tags. Remove
    // head-only nodes, and preserve their title for document-title fallback.
    return { body: root, title: root.querySelector('title'), htmlFallback: true };
  }
  throw problem(`无法读取 EPUB 文档结构：${label(path)}`);
}

async function readDocument(zip, path, html = false) {
  return parseXml(decodeXmlBytes(await zip.read(path)), path, html);
}

const blocks = new Set('address article aside blockquote dd details dialog div dl dt figcaption figure footer h1 h2 h3 h4 h5 h6 header hr li main nav ol p pre section summary table td th tr ul'.split(' '));
const omit = new Set('script style iframe object embed svg math template head title meta base link noscript rp rt audio video source'.split(' '));

function documentText(info) {
  const body = info.htmlFallback ? info.body : findNamed(info, 'body') ?? info.documentElement;
  const title = label((info.htmlFallback ? info.title : findNamed(info, 'title'))?.textContent?.slice(0, 240));
  const ids = new Map();
  let firstHeading = '';
  let length = 0;
  const words = [];
  let pendingBreaks = 0;
  const flushBreak = () => {
    if (length && pendingBreaks) {
      words.push(pendingBreaks === 2 ? '\n\n' : '\n');
      length += pendingBreaks;
    }
    pendingBreaks = 0;
  };

  // A TreeWalker avoids recursive descent through attacker-controlled depth.
  const walker = body.ownerDocument.createTreeWalker(body, 5, {
    acceptNode(node) {
      return node.nodeType === 1 && (omit.has(node.localName.toLowerCase()) || node.hasAttribute('hidden')) ? 2 : 1;
    },
  });
  let node = walker.currentNode;
  const blockParents = [];
  let visited = 0;
  while (node) {
    if (++visited > 200000) throw problem('EPUB 正文结构过于复杂，超过导入上限。');
    if (node.nodeType === 1) {
      const name = node.localName.toLowerCase();
      if (blocks.has(name)) {
        pendingBreaks = Math.max(pendingBreaks, 2);
        blockParents.push(node);
      }
      // Mark before the pending break so slices land on the beginning of
      // the block; its whitespace will be trimmed when each slice is saved.
      const id = node.getAttribute('id') ?? node.getAttribute('xml:id') ?? (name === 'a' ? node.getAttribute('name') : null);
      if (id && id.length <= 1024 && !ids.has(id)) ids.set(id, length);
      if (!firstHeading && /^h[1-6]$/.test(name)) firstHeading = label(node.textContent?.slice(0, 240));
      if (name === 'br') pendingBreaks = Math.min(2, pendingBreaks + 1);
    } else if (node.nodeType === 3 || node.nodeType === 4) {
      const value = node.nodeValue.replace(/[\t\n\r\f ]+/g, ' ');
      if (value !== ' ' || (length && !pendingBreaks)) {
        flushBreak();
        words.push(value);
        length += value.length;
      }
    }
    const next = walker.firstChild();
    if (next) {
      node = next;
      continue;
    }
    while (node) {
      if (node === blockParents.at(-1)) {
        blockParents.pop();
        pendingBreaks = Math.max(pendingBreaks, 2);
      }
      if (node === body) {
        node = null;
        break;
      }
      const sibling = walker.nextSibling();
      if (sibling) {
        node = sibling;
        break;
      }
      node = walker.parentNode();
    }
  }
  return { text: words.join(''), ids, title: firstHeading || title };
}

function tocNodes(root, path, kind) {
  let count = 0;
  const itemName = kind === 'nav' ? 'li' : 'navPoint';
  function walk(list, depth) {
    const result = [];
    for (const item of childrenNamed(list, itemName)) {
      if (depth > 24) throw problem('EPUB 的目录层级太深。');
      if (++count > CHAPTER_LIMIT) throw problem('EPUB 的目录条目过多。');
      const anchor = kind === 'nav'
        ? childNamed(item, 'a') ?? childNamed(item, 'span')
        : childNamed(childNamed(item, 'navLabel'), 'text');
      const title = label(anchor?.textContent?.slice(0, 240));
      const href = kind === 'nav' ? anchor?.getAttribute('href') : childNamed(item, 'content')?.getAttribute('src');
      const nested = kind === 'nav' ? childNamed(item, 'ol') ?? childNamed(item, 'ul') : item;
      result.push({ title, target: localTarget(path, href), children: nested ? walk(nested, depth + 1) : [] });
    }
    return result;
  }
  return walk(root, 1);
}

function tocIndex(nodes, zip) {
  const entries = new Map();
  function walk(list, group, ancestors) {
    let flatGroup = group;
    for (const node of list) {
      const isVolume = volumeHeading.test(node.title);
      const isGroup = (node.children.length > 0 || isVolume) && !!node.title;
      const names = isGroup ? [...ancestors, node.title] : ancestors;
      const nextGroup = isGroup ? { title: label(names.join(' / ')) } : flatGroup;
      if (isVolume && !node.children.length) flatGroup = nextGroup;
      else if (node.children.length) flatGroup = group;
      if (node.target?.path && zip.has(node.target.path)) {
        if (!entries.has(node.target.path)) entries.set(node.target.path, []);
        entries.get(node.target.path).push({ id: node.target.id, title: node.title, group: nextGroup, isGroup });
      }
      if (node.children.length) walk(node.children, nextGroup, names);
    }
  }
  walk(nodes, undefined, []);
  return entries;
}

async function getToc(zip, manifest, spine, warnings) {
  const navEntry = Array.from(manifest.values()).find(item => item.properties.includes('nav'));
  const ncxEntry = manifest.get(spine?.getAttribute('toc')) ??
    Array.from(manifest.values()).find(item => item.type === 'application/x-dtbncx+xml');
  if (navEntry && zip.has(navEntry.path)) {
    try {
      const doc = await readDocument(zip, navEntry.path, true);
      const navs = doc.htmlFallback ? doc.body.querySelectorAll('nav') : doc.getElementsByTagNameNS('*', 'nav');
      const toc = Array.from(navs).find(nav =>
        (nav.getAttributeNS('http://www.idpf.org/2007/ops', 'type') ?? nav.getAttribute('epub:type') ?? '').split(/\s+/).includes('toc') ||
        (nav.getAttribute('role') ?? '').split(/\s+/).includes('doc-toc'));
      const nodes = tocNodes(childNamed(toc, 'ol') ?? childNamed(toc, 'ul'), navEntry.path, 'nav');
      const index = tocIndex(nodes, zip);
      if (index.size) return index;
    } catch (error) {
      warnings.push(error);
    }
  }
  if (ncxEntry && zip.has(ncxEntry.path)) {
    try {
      const doc = await readDocument(zip, ncxEntry.path);
      return tocIndex(tocNodes(findNamed(doc, 'navMap'), ncxEntry.path, 'ncx'), zip);
    } catch (error) {
      warnings.push(error);
    }
  }
  return new Map();
}

const readableTypes = new Set(['application/xhtml+xml', 'text/html', 'text/plain']);

async function importEpub(file, filenameTitle) {
  const zip = await openZip(file);
  const containerPath = 'META-INF/container.xml';
  const container = await readDocument(zip, containerPath);
  const rootfiles = Array.from(container.getElementsByTagNameNS('*', 'rootfile'));
  const root = rootfiles.find(x => x.getAttribute('media-type') === 'application/oebps-package+xml') ?? rootfiles[0];
  const opf = localTarget('', root?.getAttribute('full-path'))?.path;
  if (!opf) throw problem('EPUB 缺少有效的书籍索引。');
  const pkg = await readDocument(zip, opf);
  const metadata = childNamed(pkg.documentElement, 'metadata');
  const titles = childrenNamed(metadata, 'title');
  const mainTitleId = childrenNamed(metadata, 'meta').find(node =>
    node.getAttribute('property') === 'title-type' && node.textContent.trim() === 'main')?.getAttribute('refines');
  const title = label((titles.find(node => mainTitleId && `#${node.getAttribute('id')}` === mainTitleId) ?? titles[0])?.textContent) || filenameTitle;
  const creators = childrenNamed(metadata, 'creator');
  const authorIds = new Set(childrenNamed(metadata, 'meta').filter(node =>
    node.getAttribute('property') === 'role' && node.textContent.trim() === 'aut').map(node => node.getAttribute('refines')));
  const authors = creators.filter(node => authorIds.has(`#${node.getAttribute('id')}`) ||
    node.getAttributeNS('http://www.idpf.org/2007/opf', 'role') === 'aut');
  const author = label((authors.length ? authors : creators).map(node => label(node.textContent)).filter(Boolean).join('、'));
  const manifest = new Map();
  for (const node of childrenNamed(childNamed(pkg.documentElement, 'manifest'), 'item')) {
    const id = node.getAttribute('id');
    const target = localTarget(opf, node.getAttribute('href'));
    if (!id || !target?.path) continue;
    manifest.set(id, {
      path: target.path,
      type: (node.getAttribute('media-type') ?? '').trim().toLowerCase(),
      properties: (node.getAttribute('properties') ?? '').trim().split(/\s+/),
      fallback: node.getAttribute('fallback'),
    });
  }
  const spine = childNamed(pkg.documentElement, 'spine');
  const refs = childrenNamed(spine, 'itemref');
  if (!refs.length) throw problem('EPUB 缺少正文阅读顺序。');
  if (refs.length > CHAPTER_LIMIT) throw problem('EPUB 的正文条目过多。');
  const tocWarnings = [];
  const byPath = await getToc(zip, manifest, spine, tocWarnings);
  const book = newBook(title, author, 'epub');
  const add = chapterWriter(book);
  const seen = new Set();
  let activeGroup;
  for (const ref of refs) {
    let item = manifest.get(ref.getAttribute('idref'));
    // Follow the OPF fallback chain for formats this text-only reader omits.
    for (let n = 0; item && !readableTypes.has(item.type) && n < 24; n++) item = manifest.get(item.fallback);
    if (!item || !readableTypes.has(item.type) || seen.has(item.path)) continue;
    const chapterRefs = byPath.get(item.path) ?? [];
    if (ref.getAttribute('linear') === 'no' && !chapterRefs.length) continue;
    if (item.properties.includes('nav') && !chapterRefs.length) continue;
    seen.add(item.path);
    const raw = item.type === 'text/plain'
      ? { text: normalizeText(decodeTxt(await zip.read(item.path))), ids: new Map(), title: '' }
      : documentText(await readDocument(zip, item.path, true));
    if (!raw.text.trim()) continue;
    const marks = new Map();
    for (const ch of chapterRefs) {
      const offset = ch.id ? raw.ids.get(ch.id) : 0;
      if (offset === undefined) continue;
      const existing = marks.get(offset);
      // Prefer the chapter title when both parent and child use one target.
      if (!existing || (existing.isGroup && !ch.isGroup)) marks.set(offset, ch);
    }
    const ordered = Array.from(marks.keys()).sort((a, b) => a - b);
    if (!ordered.length) {
      if (volumeHeading.test(raw.title)) activeGroup = { title: raw.title };
      add(activeGroup, chapterRefs[0]?.title || raw.title, raw.text.trim());
      continue;
    }
    if (ordered[0] > 0) {
      const preface = raw.text.slice(0, ordered[0]).trim();
      if (preface) add(marks.get(ordered[0]).group ?? activeGroup, raw.title, preface);
    }
    for (let i = 0; i < ordered.length; i++) {
      const offset = ordered[i];
      const { group, title: chapterTitle, isGroup } = marks.get(offset);
      activeGroup = group;
      const body = raw.text.slice(offset, ordered[i + 1]).trim();
      // A structural volume landing page frequently has only its own title.
      // Avoid emitting that as a chapter if actual children follow; retain
      // a genuine prologue or other text located at the volume anchor.
      if (isGroup && label(body) === chapterTitle && body.length <= 240) continue;
      add(group, chapterTitle || raw.title, body);
    }
  }
  if (!book.volumes.length && tocWarnings.length) throw tocWarnings[0];
  return checkBook(book);
}

/** Read a browser File as a plain-text ebook. Never renders book markup. */
export async function importTextBook(file, { recommendation = false } = {}) {
  if (!file || typeof file.name !== 'string' || typeof file.arrayBuffer !== 'function' || typeof file.slice !== 'function') {
    throw problem('请选择 EPUB 或 TXT 文件。');
  }
  const match = /\.(epub|txt)$/i.exec(file.name);
  if (!match) throw problem('仅支持 EPUB 或 TXT 文件。');
  const format = match[1].toLowerCase();
  if (!Number.isSafeInteger(file.size) || file.size < 1) throw problem('文件为空，无法导入。');
  const limit = recommendation ? 100 * MiB : format === 'epub' ? EPUB_LIMIT : TXT_LIMIT;
  if (file.size > limit) throw problem(`文件过大；${format.toUpperCase()} 上限为 ${limit / MiB} MB。`);
  const title = label(file.name.slice(0, match.index)) || '未命名电子书';
  return format === 'epub' ? importEpub(file, title) : importTxt(file, title);
}
