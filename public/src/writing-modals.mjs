import { splitManuscriptIntoChapters, typesetChineseText } from './writing-tools.mjs';

export function createWritingModals({
  api,
  state,
  els,
  id,
  esc,
  notify,
  getErrorMessage,
  canEdit,
  openModal,
  setModalError,
  refreshLibrary,
  openChapter
}) {
  async function openBookPluginAccessModal(bookId) {
    const book = state.books.find((item) => item.id === bookId); if (!book) return;
    let data;
    try { data = await api.get(`/api/books/${encodeURIComponent(bookId)}/plugin-access`); }
    catch (error) {
      if (error?.status === 404) await refreshLibrary({ keepEditor: true });
      notify(getErrorMessage(error), { type: 'error' }); return;
    }
    const grants = Array.isArray(data?.grants) ? data.grants : [];
    const byId = new Map(grants.map((grant) => [String(grant.pluginId), grant]));
    const known = state.plugins.filter((plugin) => plugin.capabilities?.manuscripts === true);
    const knownIds = new Set(known.map((plugin) => plugin.id));
    const entries = [
      ...known.map((plugin) => ({ id: plugin.id, name: plugin.name || plugin.id, status: plugin.enabled ? '' : '已停用' })),
      ...grants.filter((grant) => !knownIds.has(String(grant.pluginId))).map((grant) => ({ id: String(grant.pluginId), name: String(grant.pluginId), status: '未加载' }))
    ];
    const chapters = (book.chapters || []).filter((chapter) => !chapter.trashedAt);
    const validChapterIds = new Set(chapters.map((chapter) => chapter.id));
    const choices = entries.map((entry) => {
      const grant = byId.get(entry.id) || {};
      const audience = grant.audience === 'members' ? 'members' : 'self';
      const access = ['metadata', 'preview', 'read'].includes(grant.access) ? grant.access : '';
      const selectedSet = new Set((Array.isArray(grant.chapterIds) ? grant.chapterIds : []).filter((chapterId) => validChapterIds.has(chapterId)));
      const needsChapters = access === 'preview' || access === 'read';
      const chapterList = chapters.length
        ? chapters.map((chapter, index) => `<label class="plugin-access-chapter"><input type="checkbox" data-plugin-access-chapter="${esc(entry.id)}" value="${esc(chapter.id)}" ${selectedSet.has(chapter.id) ? 'checked' : ''}><span>${index + 1}. ${esc(chapter.title || '未命名章节')}</span></label>`).join('')
        : '<p class="hint-text">当前书稿还没有可选章节，请先创建章节或选择「仅书籍/章节元数据」。</p>';
      return `<fieldset class="plugin-access-row" data-plugin-access-item="${esc(entry.id)}"><legend>${esc(entry.name)} <small>${esc(entry.id)}${entry.status ? ` · ${esc(entry.status)}` : ''}</small></legend><label class="field-label">可访问范围<select name="audience" data-plugin-access-audience="${esc(entry.id)}"><option value="self" ${audience === 'self' ? 'selected' : ''}>仅我（书主）</option><option value="members" ${audience === 'members' ? 'selected' : ''}>本书协作成员</option></select></label><label class="field-label">访问级别<select name="access" data-plugin-access-level="${esc(entry.id)}"><option value="" ${!access ? 'selected' : ''}>拒绝访问</option><option value="metadata" ${access === 'metadata' ? 'selected' : ''}>仅书籍/章节元数据</option><option value="preview" ${access === 'preview' ? 'selected' : ''}>正文摘要预览（需选章节）</option><option value="read" ${access === 'read' ? 'selected' : ''}>读取完整正文（需选章节）</option></select></label><div class="plugin-access-chapters" data-plugin-access-chapters="${esc(entry.id)}" ${needsChapters ? '' : 'hidden'}><div class="plugin-access-chapters-head"><span data-plugin-access-count="${esc(entry.id)}">已选 ${selectedSet.size} / ${chapters.length} 章</span>${chapters.length ? `<span class="plugin-access-chapter-btns"><button type="button" class="link-btn" data-plugin-chapters-all="${esc(entry.id)}">全选</button><button type="button" class="link-btn" data-plugin-chapters-none="${esc(entry.id)}">清空</button></span>` : ''}</div><div class="plugin-access-chapter-list">${chapterList}</div><p class="hint-text">新增章节不会自动获得授权；每条授权最多选择 500 个章节。</p></div></fieldset>`;
    }).join('');
    let revokeConfirmed = false;
    const resetConfirm = () => {
      revokeConfirmed = false;
      const warn = els.modalBody.querySelector('[data-plugin-access-warn]');
      if (warn) { warn.hidden = true; warn.textContent = ''; }
      const submitBtn = els.modalActions.querySelector('[data-modal-submit]');
      if (submitBtn) submitBtn.textContent = '保存授权';
      setModalError('');
    };
    const updateCount = (pluginId) => {
      const count = els.modalBody.querySelectorAll(`[data-plugin-access-chapter="${CSS.escape(pluginId)}"]:checked`).length;
      const badge = els.modalBody.querySelector(`[data-plugin-access-count="${CSS.escape(pluginId)}"]`);
      if (badge) badge.textContent = `已选 ${count} / ${chapters.length} 章`;
    };
    openModal({
      title: `插件访问授权 · ${book.title || '未命名书籍'}`, wide: true, submitLabel: '保存授权',
      body: `${choices || '<p class="empty-line">当前没有可授权的插件。请在插件清单中安装或启用，并在 plugin.json 声明 manuscriptAccess: true。</p>'}<p class="hint-text">默认拒绝访问。未修改的已有授权（含已停用插件）会保留；改为「拒绝访问」可撤销授权。</p><div class="admin-warning" data-plugin-access-warn hidden></div><div class="form-error" hidden></div>`,
      onSubmit: async () => {
        setModalError('');
        const out = [];
        const revokedNames = [];
        for (const entry of entries) {
          const access = els.modalBody.querySelector(`[data-plugin-access-level="${CSS.escape(entry.id)}"]`)?.value || '';
          if (!access) {
            if (byId.has(entry.id)) revokedNames.push(entry.name);
            continue;
          }
          const audience = els.modalBody.querySelector(`[data-plugin-access-audience="${CSS.escape(entry.id)}"]`)?.value === 'members' ? 'members' : 'self';
          const needsChapters = access === 'preview' || access === 'read';
          const chapterIds = needsChapters
            ? [...els.modalBody.querySelectorAll(`[data-plugin-access-chapter="${CSS.escape(entry.id)}"]:checked`)].map((input) => input.value)
            : [];
          if (needsChapters && chapterIds.length === 0) {
            setModalError(`请为「${entry.name}」至少勾选 1 个章节，或将访问级别改为「仅书籍/章节元数据」/「拒绝访问」。`);
            return false;
          }
          if (chapterIds.length > 500) {
            setModalError(`「${entry.name}」选择的章节数超过 500 章上限。`);
            return false;
          }
          out.push({ pluginId: entry.id, audience, access, chapterIds });
        }
        if (revokedNames.length > 0 && !revokeConfirmed) {
          revokeConfirmed = true;
          const warn = els.modalBody.querySelector('[data-plugin-access-warn]');
          if (warn) {
            warn.textContent = `即将撤销「${revokedNames.join('、')}」的书稿访问授权（撤销后对后续读取立即生效，不会追回已送达的内容）。请再次点击「确认保存授权」继续。`;
            warn.hidden = false;
          }
          const submitBtn = els.modalActions.querySelector('[data-modal-submit]');
          if (submitBtn) submitBtn.textContent = '确认保存授权';
          return false;
        }
        try {
          await api.put(`/api/books/${encodeURIComponent(bookId)}/plugin-access`, { grants: out });
        } catch (error) {
          if (error?.status === 404) await refreshLibrary({ keepEditor: true });
          throw error;
        }
        notify('插件访问授权已保存。');
      }
    });
    els.modalBody.onchange = (event) => {
      const levelSelect = event.target.closest('[data-plugin-access-level]');
      if (levelSelect) {
        const pluginId = levelSelect.dataset.pluginAccessLevel;
        const box = els.modalBody.querySelector(`[data-plugin-access-chapters="${CSS.escape(pluginId)}"]`);
        if (box) box.hidden = !(levelSelect.value === 'preview' || levelSelect.value === 'read');
        resetConfirm();
        return;
      }
      const chapterInput = event.target.closest('[data-plugin-access-chapter]');
      if (chapterInput) {
        updateCount(chapterInput.dataset.pluginAccessChapter);
        resetConfirm();
        return;
      }
      if (event.target.closest('[data-plugin-access-audience]')) resetConfirm();
    };
    els.modalBody.onclick = (event) => {
      const allBtn = event.target.closest('[data-plugin-chapters-all]');
      const noneBtn = event.target.closest('[data-plugin-chapters-none]');
      if (!allBtn && !noneBtn) return;
      const pluginId = allBtn ? allBtn.dataset.pluginChaptersAll : noneBtn.dataset.pluginChaptersNone;
      const checked = Boolean(allBtn);
      const inputs = [...els.modalBody.querySelectorAll(`[data-plugin-access-chapter="${CSS.escape(pluginId)}"]`)];
      inputs.forEach((input, idx) => { input.checked = checked && idx < 500; });
      updateCount(pluginId);
      resetConfirm();
    };
  }

  function openTypesetModal() {
    if (!state.chapter || !state.editorRuntime) { notify('请先打开一个章节。'); return; }
    if (!canEdit() || state.editorReadOnly) { notify('当前章节为只读状态，不能排版。', { type: 'error' }); return; }
    const docType = state.chapter.docType || 'markdown';
    if (docType === 'rich') {
      notify('富文本章节保留可视化排版，请使用富文本工具栏调整格式。', { type: 'info' });
      return;
    }
    const isPlain = docType === 'plain';
    openModal({
      title: `中文一键排版 · ${state.chapter.title || '当前章节'}`,
      submitLabel: '应用排版',
      body: `<form id="typeset-form" class="form-stack">
        <p class="hint-text">整理当前${isPlain ? '纯文本' : ' Markdown '}章节的段落与空行；支持按 <kbd>Ctrl+Z</kbd> 一键撤销。</p>
        ${isPlain ? '<label class="disposition-book-row"><input type="checkbox" name="indent" checked><span>段首自动加两个全角空格（　　）</span></label>' : '<p class="hint-text">Markdown 模式会自动保护代码块、标题、引用和列表结构。</p>'}
        <label class="disposition-book-row"><input type="checkbox" name="normalizeBlankLines" checked><span>清理行尾多余空格，并将连续空行合并为单个空行</span></label>
        <label class="disposition-book-row"><input type="checkbox" name="fixPunctuation"><span>标点规范（<code>...</code> → <code>……</code>，<code>--</code> → <code>——</code>）</span></label>
        <div class="form-error" hidden></div>
      </form>`,
      onSubmit: async () => {
        const form = id('typeset-form');
        const currentText = state.editorRuntime?.getDocumentText?.() ?? '';
        const result = typesetChineseText(currentText, {
          docType,
          indent: isPlain && Boolean(form?.querySelector('[name="indent"]')?.checked),
          normalizeBlankLines: Boolean(form?.querySelector('[name="normalizeBlankLines"]')?.checked),
          fixPunctuation: Boolean(form?.querySelector('[name="fixPunctuation"]')?.checked)
        });
        if (!result.changed) {
          notify('当前章节排版已经很整洁，无需改动。');
          return;
        }
        state.editorRuntime.replaceDocumentText(result.text);
        notify('已完成一键排版（可按 Ctrl+Z 撤销）。');
      }
    });
  }

  function openImportManuscriptModal(bookId) {
    const book = state.books.find((item) => item.id === bookId); if (!book) return;
    if (!['owner', 'editor'].includes(book.role)) { notify('只有书主和编辑者可以导入文稿。', { type: 'error' }); return; }
    let rawText = '';
    let fileName = '';
    let parsed = { chapters: [], warning: '' };
    const defaultDocType = book.defaultDocType === 'plain' ? 'plain' : 'markdown';
    const volumes = (book.volumes || []).map((v) => `<option value="${esc(v.id)}">${esc(v.title)}</option>`).join('');
    openModal({
      title: `导入文稿（自动分章） · ${book.title || '未命名书籍'}`,
      wide: true,
      submitLabel: '开始导入',
      body: `<form id="import-manuscript-form" class="form-stack">
        <p class="hint-text">选择本地 <code>.txt</code> 或 <code>.md</code> 文稿，自动识别章回标题并批量创建章节（单次最多 500 章）。</p>
        <label class="field-label">选择文稿文件<input type="file" name="file" accept=".txt,.md,.markdown,text/plain,text/markdown" required></label>
        <div class="plugin-access-row" style="margin:0">
          <label class="field-label">分章方式<select name="mode">
            <option value="auto" selected>智能识别（第X章/回/节、序章、Chapter 等）</option>
            <option value="markdown">按 Markdown 一/二级标题（# / ##）</option>
            <option value="single">整篇合并为单个章节</option>
            <option value="regex">自定义标题正则</option>
          </select></label>
          <label class="field-label">章节格式<select name="docType">
            <option value="plain" ${defaultDocType === 'plain' ? 'selected' : ''}>纯文本</option>
            <option value="markdown" ${defaultDocType === 'markdown' ? 'selected' : ''}>Markdown</option>
          </select></label>
          <label class="field-label" data-import-regex-wrap hidden style="grid-column:1 / -1">自定义正则（匹配整行作为章节标题）<input type="text" name="customPattern" placeholder="例如：^第[0-9]+话"></label>
          <label class="field-label" style="grid-column:1 / -1">导入到分卷<select name="volumeId"><option value="">未分卷</option>${volumes}</select></label>
        </div>
        <div data-import-summary class="hint-text">尚未选择文件。</div>
        <div data-import-preview class="import-preview-list" hidden></div>
        <div class="form-error" hidden></div>
      </form>`,
      onSubmit: async () => {
        setModalError('');
        if (!rawText.trim()) { setModalError('请先选择一个非空的 TXT 或 Markdown 文件。'); return false; }
        if (!parsed.chapters.length) { setModalError(parsed.warning || '未能解析出有效章节。'); return false; }
        const form = id('import-manuscript-form');
        const docType = form?.querySelector('[name="docType"]')?.value === 'plain' ? 'plain' : 'markdown';
        const volumeId = form?.querySelector('[name="volumeId"]')?.value || null;
        const summaryEl = els.modalBody.querySelector('[data-import-summary]');
        let firstCreatedId = null;
        let created = 0;
        for (const ch of parsed.chapters) {
          if (summaryEl) summaryEl.textContent = `正在导入 ${created + 1} / ${parsed.chapters.length}：${ch.title}…`;
          const res = await api.post(`/api/books/${encodeURIComponent(bookId)}/chapters`, {
            title: ch.title,
            content: ch.content,
            docType,
            volumeId
          });
          if (!firstCreatedId && res?.chapter?.id) firstCreatedId = res.chapter.id;
          created += 1;
        }
        await refreshLibrary({ bookId, keepEditor: true });
        if (firstCreatedId) await openChapter(bookId, firstCreatedId);
        notify(`已成功导入 ${created} 个章节。`);
      }
    });
    const refreshPreview = () => {
      const form = id('import-manuscript-form');
      const mode = form?.querySelector('[name="mode"]')?.value || 'auto';
      const customPattern = form?.querySelector('[name="customPattern"]')?.value || '';
      const regexWrap = els.modalBody.querySelector('[data-import-regex-wrap]');
      if (regexWrap) regexWrap.hidden = mode !== 'regex';
      const summaryEl = els.modalBody.querySelector('[data-import-summary]');
      const previewEl = els.modalBody.querySelector('[data-import-preview]');
      if (!rawText) {
        if (summaryEl) summaryEl.textContent = '尚未选择文件。';
        if (previewEl) previewEl.hidden = true;
        return;
      }
      const baseTitle = fileName.replace(/\.(txt|md|markdown)$/i, '') || '导入章节';
      parsed = splitManuscriptIntoChapters(rawText, { mode, customPattern, defaultTitle: baseTitle });
      const totalWords = parsed.chapters.reduce((sum, ch) => sum + (ch.wordCount || 0), 0);
      if (summaryEl) {
        summaryEl.textContent = parsed.chapters.length
          ? `识别到 ${parsed.chapters.length} 章，约 ${totalWords.toLocaleString()} 字${parsed.warning ? `（${parsed.warning}）` : ''}`
          : (parsed.warning || '未解析到章节。');
      }
      if (previewEl) {
        if (!parsed.chapters.length) { previewEl.hidden = true; previewEl.innerHTML = ''; }
        else {
          previewEl.hidden = false;
          previewEl.innerHTML = parsed.chapters.slice(0, 60).map((ch, idx) => `<div class="import-preview-row"><span>${idx + 1}. ${esc(ch.title)}</span><small>${ch.wordCount} 字</small></div>`).join('')
            + (parsed.chapters.length > 60 ? `<div class="import-preview-row"><span>… 其余 ${parsed.chapters.length - 60} 章</span><small></small></div>` : '');
        }
      }
      setModalError('');
    };
    els.modalBody.onchange = async (event) => {
      const fileInput = event.target.closest('input[type="file"]');
      if (fileInput) {
        const file = fileInput.files?.[0];
        if (!file) { rawText = ''; fileName = ''; refreshPreview(); return; }
        if (file.size > 20 * 1024 * 1024) { setModalError('单个文稿文件不能超过 20 MB。'); return; }
        fileName = file.name || '';
        rawText = await file.text();
        const docTypeSelect = els.modalBody.querySelector('[name="docType"]');
        if (docTypeSelect && /\.(md|markdown)$/i.test(fileName)) docTypeSelect.value = 'markdown';
        refreshPreview();
        return;
      }
      if (event.target.closest('[name="mode"]')) refreshPreview();
    };
    els.modalBody.oninput = (event) => {
      if (event.target.closest('[name="customPattern"]')) refreshPreview();
    };
  }

  return { openBookPluginAccessModal, openTypesetModal, openImportManuscriptModal };
}
