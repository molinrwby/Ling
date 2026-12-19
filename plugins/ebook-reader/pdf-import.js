const PDFJS_ROOT = new URL('./vendor/pdfjs/', import.meta.url);
const MAX_FILE_BYTES = 150 * 1024 * 1024;
const MAX_PAGES = 10_000;
const MAX_BOOKMARKS = 2_000;
const MAX_OUTLINE_DEPTH = 20;
const MAX_CANVAS_PIXELS = 12_000_000;
const MAX_CANVAS_SIDE = 8_192;
let pdfjsPromise;

function getPdfJs() {
  return pdfjsPromise ??= import('./vendor/pdfjs/pdf.min.mjs').then(pdfjs => {
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.mjs', PDFJS_ROOT).href;
    return pdfjs;
  });
}

function checkBlob(blob) {
  if (!(blob instanceof Blob) || !blob.size) throw new Error('PDF 文件为空或无效。');
  if (blob.size > MAX_FILE_BYTES) throw new Error('PDF 文件超过 150 MB 导入上限。');
}

function friendlyError(error, pdfjs) {
  if (error instanceof pdfjs.PasswordException || error?.name === 'PasswordException') {
    return new Error('这份 PDF 受密码或权限保护。请从合法来源获取可直接打开的副本。', { cause: error });
  }
  if (error?.name === 'InvalidPDFException') {
    return new Error('无法解析 PDF：文件可能损坏或不是有效的 PDF。', { cause: error });
  }
  return error;
}

async function loadDocument(blob) {
  checkBlob(blob);
  const pdfjs = await getPdfJs();
  const task = pdfjs.getDocument({
    data: new Uint8Array(await blob.arrayBuffer()),
    cMapUrl: new URL('cmaps/', PDFJS_ROOT).href,
    cMapPacked: true,
    iccUrl: new URL('iccs/', PDFJS_ROOT).href,
    standardFontDataUrl: new URL('standard_fonts/', PDFJS_ROOT).href,
    wasmUrl: new URL('wasm/', PDFJS_ROOT).href,
    // This reader never mounts a viewer, scripting sandbox or interactive layer.
    isEvalSupported: false,
    enableXfa: false,
    disableWorkerRendering: true,
    canvasMaxAreaInBytes: 4 * MAX_CANVAS_PIXELS,
    maxImageSize: 32_000_000,
  });
  try {
    const document = await task.promise;
    if (!Number.isInteger(document.numPages) || document.numPages < 1 || document.numPages > MAX_PAGES) {
      throw new Error('PDF 页数无效或超过 10,000 页导入上限。');
    }
    return { task, document, pdfjs };
  } catch (error) {
    await task.destroy().catch(() => {});
    throw friendlyError(error, pdfjs);
  }
}

function cleanLabel(value) {
  return typeof value === 'string'
    ? value.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 240)
    : '';
}

async function getBookmarkPage(document, item) {
  if (!item || item.url || item.unsafeUrl || item.action || item.attachment || item.setOCGState) return null;
  try {
    const destination = typeof item.dest === 'string' ? await document.getDestination(item.dest) : item.dest;
    if (!Array.isArray(destination)) return null;
    const target = destination[0];
    const index = Number.isInteger(target) ? target : target && typeof target === 'object'
      ? await document.getPageIndex(target) : -1;
    return index >= 0 && index < document.numPages ? index + 1 : null;
  } catch {
    return null;
  }
}

async function getOutlineVolumes(document, outline) {
  const volumes = [];
  let visited = 0;
  async function collect(items, depth) {
    const chapters = [];
    if (!Array.isArray(items) || depth > MAX_OUTLINE_DEPTH) return chapters;
    for (const item of items) {
      if (visited >= MAX_BOOKMARKS) break;
      visited++;
      const page = await getBookmarkPage(document, item);
      if (page !== null) chapters.push({ title: cleanLabel(item.title) || `第 ${page} 页`, text: '', page });
      chapters.push(...await collect(item?.items, depth + 1));
    }
    return chapters;
  }
  let ungrouped = [];
  const flush = () => {
    if (ungrouped.length) volumes.push({ title: '', chapters: ungrouped });
    ungrouped = [];
  };
  if (Array.isArray(outline)) for (const item of outline) {
    if (visited >= MAX_BOOKMARKS) break;
    visited++;
    const title = cleanLabel(item?.title);
    const page = await getBookmarkPage(document, item);
    const own = page === null ? [] : [{ title: title || `第 ${page} 页`, text: '', page }];
    const children = await collect(item?.items, 1);
    if (title && children.length) {
      flush();
      volumes.push({ title, chapters: [...own, ...children] });
    } else {
      ungrouped.push(...own, ...children);
    }
  }
  flush();
  return volumes;
}

export async function importPdfBook(file) {
  const { task, document, pdfjs } = await loadDocument(file);
  try {
    const metadata = await document.getMetadata().catch(() => null);
    const title = cleanLabel(metadata?.info?.Title) || cleanLabel(metadata?.metadata?.get('dc:title')) ||
      cleanLabel(file.name?.replace(/\.pdf$/i, '')) || '未命名 PDF';
    const author = cleanLabel(metadata?.info?.Author) || cleanLabel(metadata?.metadata?.get('dc:creator'));
    const volumes = await getOutlineVolumes(document, await document.getOutline().catch(() => null));
    const hasOutline = volumes.length > 0;
    return {
      title, author, format: 'pdf', pdf: file.slice(0, file.size, 'application/pdf'), pageCount: document.numPages,
      hasOutline, volumes: hasOutline ? volumes : [{ title: '', chapters: [{ title: '第 1 页', text: '', page: 1 }] }],
    };
  } catch (error) {
    throw friendlyError(error, pdfjs);
  } finally {
    await task.destroy().catch(() => {});
  }
}

export async function openPdfReader(pdfBlob) {
  const { task, document, pdfjs } = await loadDocument(pdfBlob);
  const renders = new WeakMap();
  let disposed = false;
  let destruction;
  const abortError = () => new DOMException('渲染已取消。', 'AbortError');
  return {
    pageCount: document.numPages,
    async renderPage(page, canvas, { signal, maxWidth, scale = 1 } = {}) {
      if (disposed || signal?.aborted) throw abortError();
      if (!Number.isInteger(page) || page < 1 || page > document.numPages) throw new RangeError('无效的 PDF 页码。');
      const previous = renders.get(canvas);
      previous?.cancel();
      const render = { cancelled: false, task: null, cancel() { this.cancelled = true; this.task?.cancel(); } };
      const abort = () => render.cancel();
      renders.set(canvas, render);
      signal?.addEventListener('abort', abort, { once: true });
      const ensureActive = () => { if (render.cancelled || disposed || signal?.aborted) throw abortError(); };
      let staging;
      try {
        const pageProxy = await document.getPage(page);
        ensureActive();
        const natural = pageProxy.getViewport({ scale: 1 });
        if (!(natural.width > 0 && natural.height > 0 && Number.isFinite(natural.width * natural.height))) {
          throw new Error('这页 PDF 的尺寸无效。');
        }
        const fit = Number.isFinite(maxWidth) && maxWidth > 0 ? Math.min(1, maxWidth / natural.width) : 1;
        const ratio = Math.min(canvas.ownerDocument.defaultView?.devicePixelRatio || 1, 3);
        const pixelScale = Math.min(
          fit * (Number.isFinite(scale) && scale > 0 ? scale : 1) * ratio,
          Math.sqrt(MAX_CANVAS_PIXELS / natural.width / natural.height),
          MAX_CANVAS_SIDE / Math.max(natural.width, natural.height),
        );
        const viewport = pageProxy.getViewport({ scale: pixelScale });
        staging = canvas.ownerDocument.createElement('canvas');
        staging.width = Math.max(1, Math.floor(viewport.width));
        staging.height = Math.max(1, Math.floor(viewport.height));
        const canvasContext = staging.getContext('2d', { alpha: false });
        if (!canvasContext) throw new Error('浏览器无法创建 PDF 绘图画布。');
        render.task = pageProxy.render({ canvasContext, viewport, annotationMode: pdfjs.AnnotationMode.DISABLE });
        await render.task.promise;
        ensureActive();
        canvas.width = staging.width;
        canvas.height = staging.height;
        const output = canvas.getContext('2d');
        if (!output) throw new Error('浏览器无法显示 PDF 绘图画布。');
        output.drawImage(staging, 0, 0);
        return { width: canvas.width / ratio, height: canvas.height / ratio };
      } catch (error) {
        if (render.cancelled || disposed || signal?.aborted || error?.name === 'RenderingCancelledException') throw abortError();
        throw friendlyError(error, pdfjs);
      } finally {
        signal?.removeEventListener('abort', abort);
        if (renders.get(canvas) === render) renders.delete(canvas);
        if (staging) staging.width = staging.height = 0;
      }
    },
    destroy() {
      disposed = true;
      return destruction ??= task.destroy();
    },
  };
}
