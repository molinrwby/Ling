// 可替换编辑器运行时的共享实现。内置插件仅选择引擎；第三方插件也可以调用
// window.LingEditorEngines.createEditorRuntime({ ..., engine: 'plain'|'markdown'|'rich' })
// 并注册自己的编辑器提供者。此文件由构建脚本独立输出，不随 app.js 预加载。
export { createEditorRuntime, clearChapterOfflineCache, CollabProvider } from './editor.js';
// 扩展与独立传输测试须使用同一个 Yjs 实例，避免跨包构造器不一致。
export { Doc as SharedDoc } from 'yjs';
