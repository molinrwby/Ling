import { createEditorRuntime } from '/dist/editor-engines.js';

export function activate(ctx) {
  return ctx.ui.addEditor({
    id: 'rich',
    docType: 'rich',
    label: '富文本',
    description: '所见即所得的富文本编辑器，提供排版、字体字号、高亮、表格和插件内容块。',
    create: (options) => createEditorRuntime({ ...options, engine: 'rich' })
  });
}
