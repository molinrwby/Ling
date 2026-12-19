import * as Y from 'yjs';

/**
 * 纯 JavaScript 的富文本 Yjs 辅助函数：不依赖 DOM，可在服务端完成
 * 初始导入、历史快照、导出、纯文本提取与 Markdown 转换。
 */

export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

function htmlAttr(name, value) {
  if (value === undefined || value === null || value === false || value === '') return '';
  if (value === true) return ` ${name}`;
  return ` ${name}="${escapeHtml(value)}"`;
}

function styleDecls(attrs = {}) {
  const styles = [];
  if (attrs.textAlign) styles.push(`text-align:${attrs.textAlign}`);
  if (attrs.color) styles.push(`color:${attrs.color}`);
  if (attrs.fontFamily) styles.push(`font-family:${attrs.fontFamily}`);
  if (attrs.highlight) {
    const color = typeof attrs.highlight === 'object' ? attrs.highlight.color : attrs.highlight;
    if (color) styles.push(`background-color:${color}`);
  }
  if (attrs.fontSize) styles.push(`font-size:${attrs.fontSize}`);
  return styles.length ? styles.join(';') : '';
}

function wrapHtmlMarks(inner, attrs = {}) {
  let output = inner;
  if (!output) return output;
  if (attrs.code) output = `<code>${output}</code>`;
  if (attrs.italic) output = `<em>${output}</em>`;
  if (attrs.bold) output = `<strong>${output}</strong>`;
  if (attrs.underline) output = `<u>${output}</u>`;
  if (attrs.strike) output = `<s>${output}</s>`;
  // Tiptap 的颜色、字体、字号共用 textStyle 标记，Yjs delta 中把它们嵌套在
  // attrs.textStyle 下；同时兼容直接写在行内标记上的旧数据。
  const textStyle = attrs.textStyle && typeof attrs.textStyle === 'object' ? attrs.textStyle : {};
  const color = attrs.color || textStyle.color;
  const fontFamily = attrs.fontFamily || textStyle.fontFamily;
  const fontSize = attrs.fontSize || textStyle.fontSize;
  const highlight = typeof attrs.highlight === 'object' ? attrs.highlight?.color : attrs.highlight;
  if (color || fontFamily || fontSize) {
    const styles = [];
    if (color) styles.push(`color:${color}`);
    if (fontFamily) styles.push(`font-family:${fontFamily}`);
    if (fontSize) styles.push(`font-size:${fontSize}`);
    output = `<span style="${escapeHtml(styles.join(';'))}">${output}</span>`;
  }
  if (highlight && highlight !== true) {
    output = `<mark data-color="${escapeHtml(highlight)}" style="background-color:${escapeHtml(highlight)};color:inherit">${output}</mark>`;
  } else if (attrs.highlight === true) {
    output = `<mark>${output}</mark>`;
  }
  if (attrs.link) {
    const link = typeof attrs.link === 'object' ? attrs.link : { href: String(attrs.link) };
    const href = link.href || '';
    if (/^(https?:|mailto:|#|\/)/i.test(href)) {
      output = `<a href="${escapeHtml(href)}"${htmlAttr('target', link.target || '_blank')}${htmlAttr('rel', 'noopener noreferrer nofollow')}>${output}</a>`;
    }
  }
  return output;
}

function inlineTextHtml(node) {
  if (typeof node === 'string') return escapeHtml(node);
  if (node instanceof Y.XmlText) {
    const deltas = node.toDelta();
    return deltas.map((op) => {
      if (typeof op.insert === 'string') return wrapHtmlMarks(escapeHtml(op.insert), op.attributes || {});
      if (op.insert && typeof op.insert === 'object') {
        if (op.insert.hardBreak || (op.insert instanceof Y.XmlElement && op.insert.nodeName === 'hardBreak')) return '<br>';
        if (op.insert.image) return `<img${htmlAttr('src', op.insert.image.src)}${htmlAttr('alt', op.insert.image.alt)}${htmlAttr('title', op.insert.image.title)}>`;
      }
      return '';
    }).join('');
  }
  if (node instanceof Y.XmlElement) return elementHtml(node, true);
  return '';
}

function childrenInlineHtml(node) {
  if (!node || typeof node.toArray !== 'function') return '';
  return node.toArray().map(inlineTextHtml).join('');
}

function elementHtml(element, inlineContext = false) {
  const name = element.nodeName;
  const attrs = element.getAttributes() || {};
  const children = () => childrenInlineHtml(element);
  switch (name) {
    case 'paragraph': {
      const align = attrs.textAlign ? ` style="text-align:${escapeHtml(attrs.textAlign)}"` : '';
      return `<p${align}>${children() || '<br>'}</p>`;
    }
    case 'heading': {
      const level = Math.min(6, Math.max(1, Number(attrs.level) || 1));
      const align = attrs.textAlign ? ` style="text-align:${escapeHtml(attrs.textAlign)}"` : '';
      return `<h${level}${align}>${children()}</h${level}>`;
    }
    case 'bulletList': return `<ul>${children()}</ul>`;
    case 'orderedList': return `<ol${attrs.start ? htmlAttr('start', attrs.start) : ''}>${children()}</ol>`;
    case 'listItem': return `<li>${children()}</li>`;
    case 'blockquote': return `<blockquote>${children()}</blockquote>`;
    case 'codeBlock': {
      const lang = attrs.language ? ` class="language-${escapeHtml(attrs.language)}"` : '';
      return `<pre><code${lang}>${escapeHtml(element.textContent || '')}</code></pre>`;
    }
    case 'horizontalRule': return '<hr>';
    case 'hardBreak': return '<br>';
    case 'image': return `<img${htmlAttr('src', attrs.src)}${htmlAttr('alt', attrs.alt || '')}${htmlAttr('title', attrs.title)}>`;
    case 'pluginBlock': {
      // 插件内容块是 atom，内容全在属性里；canonical 导出/历史/缓存重建都必须带上，
      // 否则插件停用或房间从章节重建时会只剩一个空的占位节点。
      const pluginId = String(attrs.pluginId || '');
      const blockId = String(attrs.blockId || '');
      const title = String(attrs.title || '');
      const body = String(attrs.body || '');
      return `<div${htmlAttr('data-ling-plugin-block', `${pluginId}:${blockId}`)}${htmlAttr('data-plugin-id', pluginId)}${htmlAttr('data-block-id', blockId)}${htmlAttr('data-title', title)}${htmlAttr('data-body', body)}${htmlAttr('data-node', name)} class="ling-plugin-block"><strong>${escapeHtml(title)}</strong><p>${escapeHtml(body)}</p></div>`;
    }
    case 'table': return `<table><tbody>${children()}</tbody></table>`;
    case 'tableRow': return `<tr>${children()}</tr>`;
    case 'tableHeader': return `<th${attrs.colspan ? htmlAttr('colspan', attrs.colspan) : ''}${attrs.rowspan ? htmlAttr('rowspan', attrs.rowspan) : ''}>${children()}</th>`;
    case 'tableCell': return `<td${attrs.colspan ? htmlAttr('colspan', attrs.colspan) : ''}${attrs.rowspan ? htmlAttr('rowspan', attrs.rowspan) : ''}>${children()}</td>`;
    case 'taskList': return `<ul data-type="taskList">${children()}</ul>`;
    case 'taskItem': return `<li data-checked="${attrs.checked ? 'true' : 'false'}">${children()}</li>`;
    default: {
      const span = styleDecls(attrs);
      return `<div${span ? ` style="${escapeHtml(span)}"` : ''}${htmlAttr('data-node', name)}>${children()}</div>`;
    }
  }
}

export function renderFragmentToHtml(fragment) {
  if (!fragment) return '';
  if (typeof fragment.toArray !== 'function') return '';
  return fragment.toArray().map((node) => (node instanceof Y.XmlElement ? elementHtml(node) : inlineTextHtml(node))).join('');
}

function inlineMarkdownText(text) {
  return String(text ?? '').replace(/([\\`*_{}\[\]()#+\-.!|>])/g, '\\$1');
}

function mdWrap(text, marker) { return text ? `${marker}${text}${marker}` : ''; }

function inlineTextMarkdown(node) {
  if (typeof node === 'string') return inlineMarkdownText(node);
  if (node instanceof Y.XmlText) {
    return node.toDelta().map((op) => {
      if (typeof op.insert !== 'string') return op.insert?.hardBreak ? '  \n' : '';
      const attrs = op.attributes || {};
      let output = inlineMarkdownText(op.insert);
      if (attrs.code) output = `\`${op.insert.replaceAll('`', '\\`')}\``;
      else {
        if (attrs.bold) output = `**${output}**`;
        if (attrs.italic) output = `_${output}_`;
        if (attrs.strike) output = `~~${output}~~`;
      }
      if (attrs.link) {
        const href = typeof attrs.link === 'object' ? attrs.link.href : String(attrs.link);
        if (href) output = `[${output}](${href})`;
      }
      return output;
    }).join('');
  }
  if (node instanceof Y.XmlElement) return elementMarkdown(node, true);
  return '';
}

function childrenInlineMarkdown(node) {
  if (!node || typeof node.toArray !== 'function') return '';
  return node.toArray().map(inlineTextMarkdown).join('');
}

function elementMarkdown(element, inlineContext = false) {
  const name = element.nodeName;
  const attrs = element.getAttributes() || {};
  const children = () => childrenInlineMarkdown(element);
  switch (name) {
    case 'paragraph': return children();
    case 'heading': return `${'#'.repeat(Math.min(6, Math.max(1, Number(attrs.level) || 1)))} ${children()}`;
    case 'bulletList': return (element.toArray?.() || []).filter((item) => item instanceof Y.XmlElement).map((item) => {
      const content = childrenInlineMarkdown(item).split('\n').join('\n  ');
      return `- ${content}`;
    }).join('\n');
    case 'orderedList': return (element.toArray?.() || []).filter((item) => item instanceof Y.XmlElement).map((item, index) => {
      const content = childrenInlineMarkdown(item).split('\n').join('\n   ');
      return `${Number(attrs.start) + index || index + 1}. ${content}`;
    }).join('\n');
    case 'listItem': return children();
    case 'blockquote': return children().split('\n').map((line) => `> ${line}`).join('\n');
    case 'codeBlock': return `\`\`\`${attrs.language || ''}\n${element.textContent || ''}\n\`\`\``;
    case 'horizontalRule': return '---';
    case 'hardBreak': return '  \n';
    case 'image': return `![${(attrs.alt || '').replaceAll(']', '\\]')}](${attrs.src || ''})`;
    case 'pluginBlock': {
      // 插件不可用时仍让 Markdown 导出保留块标题与正文，而不是悄悄丢掉整块。
      const title = String(attrs.title || '').trim();
      const body = String(attrs.body || '').trim();
      if (!title && !body) return '';
      return `> ${title ? `**${inlineMarkdownText(title)}**\n>\n` : ''}> ${inlineMarkdownText(body).replaceAll('\n', '\n> ')}`;
    }
    case 'table': {
      const rows = (element.toArray?.() || []).filter((row) => row instanceof Y.XmlElement && row.nodeName === 'tableRow');
      if (!rows.length) return '';
      const cellsFor = (row) => (row.toArray?.() || []).filter((cell) => cell instanceof Y.XmlElement).map((cell) => childrenInlineMarkdown(cell).replaceAll('|', '\\|').replace(/\n/g, ' '));
      const header = cellsFor(rows[0]);
      const lines = [`| ${header.join(' | ')} |`, `| ${header.map(() => '---').join(' | ')} |`];
      for (const row of rows.slice(1)) lines.push(`| ${cellsFor(row).join(' | ')} |`);
      return lines.join('\n');
    }
    case 'taskItem': return `- [${attrs.checked ? 'x' : ' '}] ${children()}`;
    default: return children();
  }
}

export function renderFragmentToMarkdown(fragment) {
  if (!fragment || typeof fragment.toArray !== 'function') return '';
  const blocks = [];
  for (const node of fragment.toArray()) {
    if (node instanceof Y.XmlElement) {
      if (node.nodeName === 'taskList') {
        const items = (node.toArray?.() || []).filter((item) => item instanceof Y.XmlElement && item.nodeName === 'taskItem');
        blocks.push(items.map((item) => `- [${item.getAttribute('checked') ? 'x' : ' '}] ${childrenInlineMarkdown(item)}`).join('\n'));
      } else blocks.push(elementMarkdown(node));
    } else {
      const text = inlineTextMarkdown(node);
      if (text) blocks.push(text);
    }
  }
  return blocks.filter((block) => block !== '').join('\n\n');
}

export function fragmentToPlainText(fragment) {
  if (!fragment || typeof fragment.toArray !== 'function') return '';
  const lines = [];
  const walkBlocks = (node) => {
    if (!(node instanceof Y.XmlElement)) return '';
    const name = node.nodeName;
    const inline = () => (node.toArray?.() || []).map(inlinePlain).join('');
    if (name === 'paragraph' || name === 'heading') return inline();
    if (name === 'codeBlock') return node.textContent || '';
    if (name === 'bulletList' || name === 'orderedList' || name === 'taskList') {
      return (node.toArray?.() || []).filter((item) => item instanceof Y.XmlElement).map((item, index) => {
        const prefix = name === 'orderedList' ? `${index + 1}. ` : name === 'taskList' ? `- [${item.getAttribute('checked') ? 'x' : ' '}] ` : '- ';
        return prefix + walkBlocks(item).trim();
      }).join('\n');
    }
    if (name === 'listItem' || name === 'blockquote') {
      return (node.toArray?.() || []).map((child) => child instanceof Y.XmlElement ? walkBlocks(child) : inlinePlain(child)).filter(Boolean).join('\n');
    }
    if (name === 'tableRow') {
      return (node.toArray?.() || []).filter((cell) => cell instanceof Y.XmlElement).map((cell) => walkBlocks(cell).trim()).join('\t');
    }
    if (name === 'table') return (node.toArray?.() || []).filter((row) => row instanceof Y.XmlElement).map((row) => walkBlocks(row)).join('\n');
    if (name === 'horizontalRule') return '---';
    if (name === 'image') return node.getAttribute('alt') || '';
    if (name === 'pluginBlock') return [node.getAttribute('title') || '', node.getAttribute('body') || ''].filter(Boolean).join('\n');
    if (name === 'hardBreak') return '\n';
    return (node.toArray?.() || []).map((child) => child instanceof Y.XmlElement ? walkBlocks(child) : inlinePlain(child)).join('');
  };
  const inlinePlain = (node) => {
    if (typeof node === 'string') return node;
    if (node instanceof Y.XmlText) {
      return node.toDelta().map((op) => typeof op.insert === 'string' ? op.insert : op.insert?.hardBreak ? '\n' : op.insert?.image?.alt || '').join('');
    }
    if (node instanceof Y.XmlElement) return walkBlocks(node);
    return '';
  };
  for (const node of fragment.toArray()) {
    if (node instanceof Y.XmlElement) {
      const text = walkBlocks(node);
      if (text !== '') lines.push(text);
    } else {
      const text = inlinePlain(node);
      if (text) lines.push(text);
    }
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd();
}

/* ------------------------- Markdown -> Y.XmlFragment ------------------------- */

const MARKDOWN_ESCAPABLE = '\\`*_{}[]()#+-.!|>~';
const MARKDOWN_ESCAPE_BASE = 0xE000;

function protectMarkdownEscapes(text) {
  let output = '';
  for (let index = 0; index < text.length; index += 1) {
    const next = text[index + 1];
    if (text[index] === '\\' && next !== undefined && MARKDOWN_ESCAPABLE.includes(next)) {
      output += String.fromCharCode(MARKDOWN_ESCAPE_BASE + MARKDOWN_ESCAPABLE.indexOf(next));
      index += 1;
    } else output += text[index];
  }
  return output;
}

function restoreMarkdownEscapes(text) {
  return text.replace(/[\uE000-\uE02F]/g, (character) => MARKDOWN_ESCAPABLE[character.charCodeAt(0) - MARKDOWN_ESCAPE_BASE] || character);
}

function appendInline(parent, markdown) {
  markdown = protectMarkdownEscapes(markdown);
  const nodes = [];
  // 支持 **粗体**、*斜体*、`代码`、[链接](url)、~~删除线~~ 的常用写法。
  const pattern = /(\*\*[^*\n]+\*\*|\*[^*\n]+\*|`[^`\n]+`|\[[^\]\n]+\]\([^)\n]+\)|~~[^~\n]+~~)/g;
  let cursor = 0;
  let match;
  while ((match = pattern.exec(markdown))) {
    if (match.index > cursor) nodes.push(new Y.XmlText(restoreMarkdownEscapes(markdown.slice(cursor, match.index))));
    const token = restoreMarkdownEscapes(match[0]);
    let text = token;
    let attrs = null;
    if (token.startsWith('**')) { text = token.slice(2, -2); attrs = { bold: true }; }
    else if (token.startsWith('~~')) { text = token.slice(2, -2); attrs = { strike: true }; }
    else if (token.startsWith('`')) { text = token.slice(1, -1); attrs = { code: true }; }
    else if (token.startsWith('*')) { text = token.slice(1, -1); attrs = { italic: true }; }
    else if (token.startsWith('[')) {
      const split = token.indexOf('](');
      text = token.slice(1, split);
      const href = token.slice(split + 2, -1);
      attrs = { link: { href, target: '_blank' } };
      // 链接文字里的强调不继续解析，避免丢失目标 URL。
    }
    const yText = new Y.XmlText(text);
    if (attrs) yText.format(0, text.length, attrs);
    nodes.push(yText);
    cursor = pattern.lastIndex;
  }
  if (cursor < markdown.length) nodes.push(new Y.XmlText(restoreMarkdownEscapes(markdown.slice(cursor))));
  // This parent is newly created and not yet attached to the Y.Doc.
  if (nodes.length) parent.insert(0, nodes);
}

function createElement(name, attrs = {}) {
  const element = new Y.XmlElement(name);
  for (const [key, value] of Object.entries(attrs)) if (value !== undefined && value !== null) element.setAttribute(key, value);
  return element;
}

export function populateFragmentFromMarkdown(fragment, markdown) {
  const lines = String(markdown || '').replace(/\r\n?/g, '\n').split('\n');
  let index = 0;
  const addParagraph = (text) => {
    const paragraph = createElement('paragraph');
    if (text) appendInline(paragraph, text);
    fragment.insert(fragment.length, [paragraph]);
  };
  while (index < lines.length) {
    const line = lines[index];
    if (/^\s*$/.test(line)) { index += 1; continue; }
    const fence = line.match(/^```\s*([\w+#.-]*)\s*$/);
    if (fence) {
      const code = [];
      index += 1;
      while (index < lines.length && !/^```\s*$/.test(lines[index])) { code.push(lines[index]); index += 1; }
      index += 1;
      const codeBlock = createElement('codeBlock', fence[1] ? { language: fence[1] } : {});
      const text = new Y.XmlText(code.join('\n'));
      codeBlock.insert(0, [text]);
      fragment.insert(fragment.length, [codeBlock]);
      continue;
    }
    const heading = line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (heading) {
      const node = createElement('heading', { level: heading[1].length });
      appendInline(node, heading[2]);
      fragment.insert(fragment.length, [node]);
      index += 1;
      continue;
    }
    if (/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
      fragment.insert(fragment.length, [createElement('horizontalRule')]);
      index += 1;
      continue;
    }
    if (/^\s*>\s?/.test(line)) {
      const quoteLines = [];
      while (index < lines.length && /^\s*>\s?/.test(lines[index])) { quoteLines.push(lines[index].replace(/^\s*>\s?/, '')); index += 1; }
      const quote = createElement('blockquote');
      addParagraphsTo(quote, quoteLines);
      fragment.insert(fragment.length, [quote]);
      continue;
    }
    const bullet = line.match(/^\s*[-+*]\s+(.*)$/);
    const ordered = line.match(/^\s*(\d+)[.)]\s+(.*)$/);
    if (bullet || ordered) {
      const isOrdered = Boolean(ordered);
      const list = createElement(isOrdered ? 'orderedList' : 'bulletList', isOrdered && ordered[1] !== '1' ? { start: Number(ordered[1]) } : {});
      const itemPattern = isOrdered ? /^\s*\d+[.)]\s+(.*)$/ : /^\s*[-+*]\s+(.*)$/;
      const items = [];
      while (index < lines.length && itemPattern.test(lines[index])) {
        const item = createElement('listItem');
        const paragraph = createElement('paragraph');
        appendInline(paragraph, lines[index].match(itemPattern)[1]);
        item.insert(0, [paragraph]);
        items.push(item);
        index += 1;
      }
      list.insert(0, items);
      fragment.insert(fragment.length, [list]);
      continue;
    }
    const paragraphLines = [line.trim()];
    index += 1;
    while (index < lines.length && !/^\s*$/.test(lines[index]) &&
      !/^(#{1,6})\s+|^```|^\s*>\s?|^\s*[-+*]\s+|^\s*\d+[.)]\s+|^\s*([-*_])(?:\s*\1){2,}\s*$/.test(lines[index])) {
      paragraphLines.push(lines[index].trim());
      index += 1;
    }
    addParagraph(paragraphLines.join(' '));
  }

  function addParagraphsTo(target, sourceLines) {
    let buffer = [];
    const paragraphs = [];
    const flush = () => {
      if (!buffer.length) return;
      const p = createElement('paragraph');
      appendInline(p, buffer.join(' '));
      paragraphs.push(p);
      buffer = [];
    };
    for (const source of sourceLines) {
      if (/^\s*$/.test(source)) flush();
      else buffer.push(source.trim());
    }
    flush();
    if (paragraphs.length) target.insert(0, paragraphs);
  }
}

/**
 * Markdown → 纯文本：去掉标题、强调、链接、列表等排版标记，保留可读文字。
 * 通过同一套离线解析器读取，因此反斜杠转义的字面符号（例如 \*、\#）
 * 会恢复成用户原本输入的字符，而不会在再转换时变成格式。
 */
export function markdownToPlainText(markdown) {
  const doc = new Y.Doc();
  try {
    const fragment = doc.getXmlFragment('default');
    populateFragmentFromMarkdown(fragment, markdown);
    return fragmentToPlainText(fragment);
  } finally { doc.destroy(); }
}

/**
 * 纯文本转富文本时不做任何 Markdown 解析：每一行保留为普通段落，
 * 避免纯文本里的 *、#、反引号等字符被意外当成排版语法。
 */
export function populateFragmentFromPlainText(fragment, plainText) {
  const lines = String(plainText || '').replace(/\r\n?/g, '\n').split('\n');
  for (const line of lines) {
    const paragraph = createElement('paragraph');
    if (line) paragraph.insert(0, [new Y.XmlText(line)]);
    fragment.insert(fragment.length, [paragraph]);
  }
}

/** 根据章节当前文档类型与内容，创建 / 补齐一个 Y.Doc。 */
export function seedYDocFromChapter(chapter, existingDoc = null) {
  const doc = existingDoc || new Y.Doc();
  if (chapter.docType === 'rich') {
    const fragment = doc.getXmlFragment('default');
    if (fragment.length === 0 && chapter.content) populateFragmentFromMarkdown(fragment, chapter.content);
  } else {
    const text = doc.getText('content');
    if (text.length === 0 && chapter.content) text.insert(0, chapter.content);
  }
  return doc;
}

/** 从房间 Y.Doc 提取 canonical 章节状态。 */
export function extractCanonicalFromDoc(doc, docType) {
  if (docType === 'rich') {
    const fragment = doc.getXmlFragment('default');
    return {
      content: fragmentToPlainText(fragment),
      html: renderFragmentToHtml(fragment),
      markdown: renderFragmentToMarkdown(fragment)
    };
  }
  const text = doc.getText('content').toString();
  return { content: text, html: '', markdown: text };
}

/** 将章节当前 canonical 内容转换到目标类型（用于显式转换与历史恢复）。 */
export function convertDocument(docType, content, html = '') {
  if (docType === 'rich') {
    // 现有 canonical 的 content 是 Markdown 原文；用轻量解析器转为 Y.XmlFragment。
    const doc = new Y.Doc();
    const fragment = doc.getXmlFragment('default');
    populateFragmentFromMarkdown(fragment, content || '');
    return extractCanonicalFromDoc(doc, 'rich');
  }
  return { content: content || '', html: '', markdown: content || '' };
}
