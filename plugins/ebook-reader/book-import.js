const formats = new Set(['epub', 'txt', 'pdf']);

export async function importBook(file, options) {
  if (!file || typeof file.arrayBuffer !== 'function') throw new Error('请选择电子书文件。');
  const format = file.name?.split('.').pop()?.toLowerCase();
  if (!formats.has(format)) throw new Error('预览版支持 EPUB、TXT、PDF。MOBI、AZW3 等格式请先转换为无 DRM 的 EPUB。');
  if (!file.size) throw new Error('该文件为空，无法导入。');
  const book = format === 'pdf'
    ? await (await import('./pdf-import.js')).importPdfBook(file)
    : await (await import('./ebook-import.js')).importTextBook(file, options);
  const id = globalThis.crypto?.randomUUID?.() ?? [...crypto.getRandomValues(new Uint8Array(16))].map(byte => byte.toString(16).padStart(2, '0')).join('');
  return { ...book, id };
}

export async function openPdfReader(blob) {
  return (await import('./pdf-import.js')).openPdfReader(blob);
}
