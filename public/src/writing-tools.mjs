const AUTO_HEADING_RE = /^(?:[ \t\u3000]*)(?:(?:第[零一二三四五六七八九十百千万两〇0-9]{1,9}[章节回卷节集部话])(?:[\s：:·—\-、.，,].{0,80})?|(?:序章|楔子|引子|前言|尾声|终章|后记|番外(?:\s*[一二三四五六七八九十0-9]*)?)(?:[\s：:·—\-].{0,60})?|(?:Chapter|Prologue|Epilogue)\s*[0-9IVXLC]*(?:[\s：:.\-].{0,80})?)[ \t\u3000]*$/i;
const MD_HEADING_RE = /^#{1,2}\s+(.+?)\s*#*\s*$/;
const MAX_IMPORT_CHAPTERS = 500;

export function countDraftWords(text) {
  const s = String(text || '');
  const cjk = (s.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g) || []).length;
  const latin = (s.replace(/[\u4e00-\u9fff\u3400-\u4dbf]/g, ' ').match(/[A-Za-z0-9_]+/g) || []).length;
  return cjk + latin;
}

function normalizeNewlines(raw) {
  return String(raw || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

function cleanTitle(line, fallback) {
  const cleaned = String(line || '').replace(/^#{1,6}\s+/, '').replace(/\s*#+\s*$/, '').trim().slice(0, 120);
  return cleaned || fallback;
}

export function splitManuscriptIntoChapters(rawText, { mode = 'auto', customPattern = '', defaultTitle = '导入章节' } = {}) {
  const text = normalizeNewlines(rawText);
  if (!text.trim()) return { chapters: [], warning: '文件内容为空。' };

  const fallbackTitle = cleanTitle(defaultTitle, '导入章节');
  if (mode === 'single') {
    const content = text.trim();
    return { chapters: [{ title: fallbackTitle, content, wordCount: countDraftWords(content) }], warning: '' };
  }

  let customRe = null;
  if (mode === 'regex') {
    const pattern = String(customPattern || '').trim();
    if (!pattern) return { chapters: [], warning: '请输入用于识别章节标题的正则表达式。' };
    try {
      customRe = new RegExp(pattern, 'i');
    } catch (error) {
      return { chapters: [], warning: `正则表达式无效：${error.message}` };
    }
  }

  const lines = text.split('\n');
  const buildFromIndices = (matches) => {
    if (!matches.length) {
      const content = text.trim();
      return { chapters: [{ title: fallbackTitle, content, wordCount: countDraftWords(content) }], warning: '未检测到章节标题，已合并为单章。' };
    }
    const chapters = [];
    const preface = lines.slice(0, matches[0].line).join('\n').trim();
    if (preface) {
      chapters.push({ title: '序言', content: preface, wordCount: countDraftWords(preface) });
    }
    for (let i = 0; i < matches.length; i += 1) {
      const start = matches[i].line + 1;
      const end = i + 1 < matches.length ? matches[i + 1].line : lines.length;
      const title = cleanTitle(matches[i].title, `第 ${chapters.length + 1} 章`);
      const content = lines.slice(start, end).join('\n').trim();
      chapters.push({ title, content, wordCount: countDraftWords(content) });
    }
    if (chapters.length > MAX_IMPORT_CHAPTERS) {
      return {
        chapters: chapters.slice(0, MAX_IMPORT_CHAPTERS),
        warning: `检测到 ${chapters.length} 章，已截取前 ${MAX_IMPORT_CHAPTERS} 章。`
      };
    }
    return { chapters, warning: '' };
  };

  const scan = (matcher, respectFences = false) => {
    const hits = [];
    let inFence = false;
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (respectFences && /^\s*(```|~~~)/.test(line)) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      const title = matcher(line);
      if (title != null) hits.push({ line: i, title });
    }
    return hits;
  };

  if (mode === 'markdown') {
    const hits = scan((line) => {
      const m = line.match(MD_HEADING_RE);
      return m ? m[1] : null;
    }, true);
    return buildFromIndices(hits);
  }

  if (mode === 'regex') {
    const hits = scan((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.length > 140) return null;
      return customRe.test(trimmed) ? trimmed : null;
    }, false);
    return buildFromIndices(hits);
  }

  // auto mode: prefer Chinese/English chapter headings, fallback to Markdown headings
  const autoHits = scan((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.length > 100) return null;
    return AUTO_HEADING_RE.test(trimmed) ? trimmed : null;
  }, true);
  if (autoHits.length) return buildFromIndices(autoHits);

  const mdHits = scan((line) => {
    const m = line.match(MD_HEADING_RE);
    return m ? m[1] : null;
  }, true);
  return buildFromIndices(mdHits);
}

function fixChinesePunctuationLine(line) {
  return line
    .replace(/\.{6}/g, '……')
    .replace(/\.{3}/g, '……')
    .replace(/--+/g, '——');
}

export function typesetChineseText(rawText, { docType = 'plain', indent = true, normalizeBlankLines = true, fixPunctuation = false } = {}) {
  const original = String(rawText ?? '');
  const normalized = normalizeNewlines(original);
  const lines = normalized.split('\n');
  const out = [];
  let inFence = false;
  let blankRun = 0;

  for (let i = 0; i < lines.length; i += 1) {
    let line = lines[i].replace(/[ \t\u3000]+$/g, '');

    if (docType === 'markdown' && /^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      blankRun = 0;
      out.push(line);
      continue;
    }
    if (inFence) {
      out.push(lines[i]);
      continue;
    }

    if (!line.trim()) {
      blankRun += 1;
      if (!normalizeBlankLines || blankRun <= 1) out.push('');
      continue;
    }
    blankRun = 0;

    if (docType === 'markdown') {
      const isStructural = /^\s*(?:#{1,6}\s|>\s?|[-*+]\s|\d+\.\s|[-*_]{3,}\s*$|\|)/.test(line);
      if (!isStructural && fixPunctuation) line = fixChinesePunctuationLine(line);
      out.push(line);
    } else {
      let body = line.replace(/^[ \t\u3000]+/g, '');
      if (fixPunctuation) body = fixChinesePunctuationLine(body);
      out.push(indent ? `\u3000\u3000${body}` : body);
    }
  }

  while (out.length && out[0] === '') out.shift();
  while (out.length && out[out.length - 1] === '') out.pop();

  const text = out.join('\n');
  return {
    text,
    changed: text !== original
  };
}
