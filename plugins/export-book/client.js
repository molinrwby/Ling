function safeFileName(name) {
  const cleaned = String(name || '未命名书籍')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/[. ]+$/g, '')
    .trim();
  return cleaned || '未命名书籍';
}

function displayTitle(chapter) {
  return (chapter.title || '').trim() || '未命名章节';
}

function buildTxt(book, chapters) {
  const lines = [];
  lines.push(book.title);
  if (book.author) lines.push(`作者：${book.author}`);
  if (book.description) {
    lines.push('');
    lines.push(...book.description.split('\n').map((line) => `　　${line}`));
  }
  for (const chapter of chapters) {
    lines.push('');
    lines.push('');
    lines.push(displayTitle(chapter));
    lines.push('');
    lines.push(chapter.content);
  }
  lines.push('');
  return lines.join('\n');
}

function buildMarkdown(book, chapters) {
  const lines = [];
  lines.push(`# ${book.title}`);
  lines.push('');
  if (book.author) lines.push(`> 作者：${book.author}`);
  if (book.author && book.description) lines.push('>');
  if (book.description) {
    lines.push(...book.description.split('\n').map((line) => (line ? `> ${line}` : '>')));
  }
  for (const chapter of chapters) {
    lines.push('');
    lines.push('---');
    lines.push('');
    lines.push(`## ${displayTitle(chapter)}`);
    lines.push('');
    lines.push(chapter.content);
  }
  lines.push('');
  return lines.join('\n');
}

export function activate(ctx) {
  let mounted = null;
  let format = 'txt';
  let busy = false;

  function currentState() {
    return ctx.app.getState();
  }

  function renderState() {
    if (!mounted) return;
    const state = currentState();
    const titleEl = mounted.querySelector('[data-export-book-title]');
    const metaEl = mounted.querySelector('[data-export-book-meta]');
    const button = mounted.querySelector('[data-export-submit]');
    const count = Number(state.activeChapterCount) || 0;
    const words = Number(state.activeBookWordCount) || 0;

    if (state.activeBookId) {
      titleEl.textContent = `《${state.activeBookTitle || '未命名书籍'}》`;
      metaEl.textContent = count > 0
        ? `${count} 章 · ${new Intl.NumberFormat('zh-CN').format(words)} 字`
        : '这本书还没有章节';
    } else {
      titleEl.textContent = '还没有打开任何书籍';
      metaEl.textContent = '先在左侧选择或新建一本书';
    }

    button.disabled = busy || !state.activeBookId || count === 0;
    button.textContent = busy ? '正在整理全书…' : `导出为 ${format === 'md' ? 'Markdown' : 'TXT'}`;
    mounted.querySelectorAll('input[name="export-format"]').forEach((input) => {
      input.checked = input.value === format;
    });
  }

  async function exportBook() {
    if (busy) return;
    busy = true;
    renderState();
    try {
      const state = currentState();
      if (!state.activeBookId) throw new Error('请先打开一本书。');
      // 先把正在写的文字落盘，保证导出的文件包含刚刚输入的内容。
      const saved = await ctx.app.saveCurrent();
      if (!saved) throw new Error('当前章节还没有保存成功，请先处理保存提示后再导出。');
      const { books } = await ctx.library.getLibrary();
      const book = books.find((item) => item.id === state.activeBookId);
      if (!book) throw new Error('这本书已不存在，请刷新后再试。');
      if (!book.chapters.length) throw new Error('这本书还没有章节，先写下一章再导出吧。');

      const chapters = [];
      for (const meta of book.chapters) {
        const { chapter } = await ctx.library.getChapter(meta.id);
        chapters.push(chapter);
      }

      const output = format === 'md' ? buildMarkdown(book, chapters) : buildTxt(book, chapters);
      const blob = new Blob([output], {
        type: format === 'md' ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8'
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${safeFileName(book.title)}.${format === 'md' ? 'md' : 'txt'}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      ctx.app.notify(`《${book.title}》已导出，共 ${chapters.length} 章。`, { type: 'success' });
    } catch (error) {
      ctx.app.notify(error.message || '导出失败，请稍后重试。', { type: 'error' });
    } finally {
      busy = false;
      renderState();
    }
  }

  ctx.ui.addPanel({
    id: 'export',
    title: '导出全书',
    description: '把当前书籍按原有章节顺序合并成一份文件，原稿不会被改动。',
    icon: 'download',
    mount(container) {
      container.innerHTML = [
        '<div class="export-panel">',
        '  <div class="export-current">',
        '    <span class="export-eyebrow">当前书籍</span>',
        '    <strong data-export-book-title>—</strong>',
        '    <span data-export-book-meta>—</span>',
        '  </div>',
        '  <div class="export-format" role="radiogroup" aria-label="导出格式">',
        '    <label class="export-option">',
        '      <input type="radio" name="export-format" value="txt" checked>',
        '      <span><strong>TXT 纯文本</strong><small>适合继续编辑，或发给任何阅读设备</small></span>',
        '    </label>',
        '    <label class="export-option">',
        '      <input type="radio" name="export-format" value="md">',
        '      <span><strong>Markdown</strong><small>带书名、作者与章节标题层级</small></span>',
        '    </label>',
        '  </div>',
        '  <button type="button" class="export-submit" data-export-submit disabled>导出为 TXT</button>',
        '  <p class="export-hint">导出在本机浏览器中完成，不会把书稿发送到任何外部服务。</p>',
        '</div>'
      ].join('\n');

      mounted = container;
      format = 'txt';
      container.querySelectorAll('input[name="export-format"]').forEach((input) => {
        input.addEventListener('change', () => {
          if (input.checked) {
            format = input.value === 'md' ? 'md' : 'txt';
            renderState();
          }
        });
      });
      container.querySelector('[data-export-submit]').addEventListener('click', exportBook);
      renderState();
      return () => {
        if (mounted === container) mounted = null;
      };
    }
  });

  ctx.ui.addCommand({
    id: 'open-export',
    title: '导出当前书籍…',
    hint: 'TXT / Markdown',
    keywords: ['导出', '下载', 'txt', 'markdown'],
    run() {
      ctx.ui.openPanel('export');
    }
  });

  ctx.on('state:changed', renderState);
}
