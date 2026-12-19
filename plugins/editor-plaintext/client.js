import { createEditorRuntime } from '/dist/editor-engines.js';

export function activate(ctx) {
  return ctx.ui.addEditor({
    id: 'plain',
    docType: 'plain',
    label: '纯文本',
    description: '不带标记的纯文本编辑器，保留换行与字面符号。',
    create: (options) => createEditorRuntime({ ...options, engine: 'plain' })
  });
}
