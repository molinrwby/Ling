import { createEditorRuntime } from '/dist/editor-engines.js';

export function activate(ctx) {
  return ctx.ui.addEditor({
    id: 'markdown',
    docType: 'markdown',
    label: 'Markdown',
    description: 'Markdown 写作：语法高亮、斜杠命令、划词格式条与常用快捷键。',
    create: (options) => createEditorRuntime({ ...options, engine: 'markdown' })
  });
}
