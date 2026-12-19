import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as Y from 'yjs';
import { createApplication } from '../src/application.mjs';
import {
  renderFragmentToHtml, renderFragmentToMarkdown,
  populateFragmentFromPlainText, populateFragmentFromMarkdown, fragmentToPlainText, markdownToPlainText
} from '../src/richtext.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PASSWORD = 'Owner-editor-2026!';
const LITERAL = '# 不是标题\n**不是粗体**\n- 不是列表\n<script>alert(1)</script>';

async function call(base, method, url, body, cookie = '') {
  const headers = { Accept: 'application/json' };
  if (cookie) headers.Cookie = cookie;
  const init = { method, headers };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const response = await fetch(base + url, init);
  const text = await response.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* 非 JSON */ }
  return { status: response.status, json, text };
}

async function boot() {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ling-editor-test-'));
  const dataDir = path.join(rootDir, 'data');
  const pluginsDir = path.join(rootDir, 'plugins');
  fs.cpSync(path.join(projectRoot, 'plugins'), pluginsDir, { recursive: true });
  const app = await createApplication({
    dataDir, pluginsDir,
    logger: { error() {}, warn() {}, log() {}, info() {} }
  });
  const { url: base } = await app.listen(0, '127.0.0.1');
  const register = await call(base, 'POST', '/api/auth/register', {
    username: 'owner_editor', password: PASSWORD, displayName: '三格式测试'
  });
  assert.equal(register.status, 201);
  const raw = register.headers?.getSetCookie?.()[0] || '';
  // register() 的返回值未暴露 headers，因此重新登录取得会话 Cookie。
  const login = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'owner_editor', password: PASSWORD })
  });
  assert.equal(login.status, 200);
  const cookie = (login.headers.getSetCookie?.()[0] || login.headers.get('set-cookie') || '').split(';')[0];
  assert.match(cookie, /^ling_session=/);
  return {
    app, base, cookie, raw,
    async close() {
      await app.close();
      fs.rmSync(rootDir, { recursive: true, force: true });
    }
  };
}

test('纯文本转富文本：只生成普通段落，不解析 Markdown 或 HTML', () => {
  const doc = new Y.Doc();
  const fragment = doc.getXmlFragment('default');
  populateFragmentFromPlainText(fragment, LITERAL);
  const html = renderFragmentToHtml(fragment);
  assert.equal((html.match(/<p>/g) || []).length, 4);
  assert.doesNotMatch(html, /<h1|<strong|<ul|<script/i);
  assert.match(html, /# 不是标题/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.equal(fragmentToPlainText(fragment), LITERAL);
  const md = renderFragmentToMarkdown(fragment);
  assert.match(md, /\\# 不是标题/);
  assert.match(md, /\\\*\\\*不是粗体\\\*\\\*/);
  assert.match(md, /\\- 不是列表/);
});

test('Markdown 转富文本保留列表和引用顺序，不读取未挂载 Yjs 节点', t => {
  const warnings = t.mock.method(console, 'warn', () => {});
  const doc = new Y.Doc();
  try {
    const fragment = doc.getXmlFragment('default');
    populateFragmentFromMarkdown(fragment, '- **第一项**\n- 第二项\n\n> 第一段\n>\n> 第二段');
    const html = renderFragmentToHtml(fragment);
    assert.match(html, /<strong>第一项<\/strong>[\s\S]*第二项/);
    assert.match(html, /<blockquote><p>第一段<\/p><p>第二段<\/p><\/blockquote>/);
    assert.equal(warnings.mock.calls.length, 0);
  } finally { doc.destroy(); }
});

test('Markdown 直接转纯文本：去除排版标记，反斜杠转义的字面符号不被误解析', () => {
  const source = '# 标题\n\n**加粗**和*斜体*\n\n- 第一项\n- 第二项\n\n> 引文\n\n[链接](https://example.com) 与 `code`';
  assert.equal(markdownToPlainText(source), '标题\n加粗和斜体\n- 第一项\n- 第二项\n引文\n链接 与 code');
  assert.equal(markdownToPlainText('\\*不是斜体\\* 与 \\`不是代码\\`'), '*不是斜体* 与 `不是代码`');
  // 富文本里的字面星号经 Markdown 转义后还能恢复，不会被误认成强调。
  const doc = new Y.Doc();
  populateFragmentFromPlainText(doc.getXmlFragment('default'), '*字面星号* 与 **字面粗体**');
  const markdown = renderFragmentToMarkdown(doc.getXmlFragment('default'));
  assert.equal(markdownToPlainText(markdown), '*字面星号* 与 **字面粗体**');
  doc.destroy();
});

test('三种文档格式：纯文本入库、转换保真与非法类型拒绝', async () => {
  const { base, cookie, close } = await boot();
  try {
    const book = await call(base, 'POST', '/api/books', { title: '三格式测试', docType: 'plain' }, cookie);
    assert.equal(book.status, 201);
    assert.equal(book.json.book.docType, 'plain');
    const bookId = book.json.book.id;
    const created = await call(base, 'POST', `/api/books/${bookId}/chapters`,
      { title: '纯文本章节', docType: 'plain', content: LITERAL }, cookie);
    assert.equal(created.status, 201);
    const chapterId = created.json.chapter.id;
    assert.equal(created.json.chapter.docType, 'plain');
    assert.equal(created.json.chapter.content, LITERAL);

    // 纯文本 → 富文本：所有符号保留为字面文本，只得到普通段落。
    const toRich = await call(base, 'POST', `/api/chapters/${chapterId}/convert`, { docType: 'rich' }, cookie);
    assert.equal(toRich.status, 200, JSON.stringify(toRich.json));
    assert.equal(toRich.json.chapter.docType, 'rich');
    assert.equal(toRich.json.chapter.content, LITERAL);
    assert.equal((toRich.json.chapter.html.match(/<p>/g) || []).length, 4);
    assert.doesNotMatch(toRich.json.chapter.html, /<h1|<strong|<ul|<script/i);

    // 富文本 → 纯文本：原始 # ** - 等字符完整恢复，不残留 HTML。
    const toPlain = await call(base, 'POST', `/api/chapters/${chapterId}/convert`, { docType: 'plain' }, cookie);
    assert.equal(toPlain.status, 200, JSON.stringify(toPlain.json));
    assert.equal(toPlain.json.chapter.docType, 'plain');
    assert.equal(toPlain.json.chapter.content, LITERAL);
    assert.equal(toPlain.json.chapter.html, '');

    // 纯文本 → Markdown 不改写内容；Markdown → 富文本才解析排版语法。
    const toMd = await call(base, 'POST', `/api/chapters/${chapterId}/convert`, { docType: 'markdown' }, cookie);
    assert.equal(toMd.status, 200);
    assert.equal(toMd.json.chapter.content, LITERAL);
    const mdBook = await call(base, 'POST', '/api/books', { title: 'Markdown 测试' }, cookie);
    const mdChapter = await call(base, 'POST', `/api/books/${mdBook.json.book.id}/chapters`,
      { title: '有排版的章节', docType: 'markdown', content: '# 标题\n**加粗**正文' }, cookie);
    assert.equal(mdChapter.json.chapter.docType, 'markdown');
    const mdRich = await call(base, 'POST', `/api/chapters/${mdChapter.json.chapter.id}/convert`, { docType: 'rich' }, cookie);
    assert.equal(mdRich.status, 200);
    assert.match(mdRich.json.chapter.html, /<h1[^>]*>标题<\/h1>/);
    assert.match(mdRich.json.chapter.html, /<strong[^>]*>加粗<\/strong>/);
    const plainBack = await call(base, 'POST', `/api/chapters/${mdChapter.json.chapter.id}/convert`, { docType: 'plain' }, cookie);
    assert.equal(plainBack.status, 200);
    assert.equal(plainBack.json.chapter.content, '标题\n加粗正文');
    // 已经是 Markdown 的章节也可以直接转纯文本，而不必先经过富文本。
    const directMd = await call(base, 'POST', `/api/books/${mdBook.json.book.id}/chapters`,
      { title: '直接去除标记', docType: 'markdown', content: '## 标题\n\n**加粗**正文' }, cookie);
    assert.equal(directMd.status, 201);
    const plainDirect = await call(base, 'POST', `/api/chapters/${directMd.json.chapter.id}/convert`, { docType: 'plain' }, cookie);
    assert.equal(plainDirect.status, 200);
    assert.equal(plainDirect.json.chapter.content, '标题\n加粗正文');

    // 纯文本里的 Markdown 符号在「纯文本 → 富文本 → Markdown → 纯文本」全程保持字面。
    const literalChapter = await call(base, 'POST', `/api/books/${bookId}/chapters`,
      { title: '字面往返', docType: 'plain', content: LITERAL }, cookie);
    const literalId = literalChapter.json.chapter.id;
    const literalRich = await call(base, 'POST', `/api/chapters/${literalId}/convert`, { docType: 'rich' }, cookie);
    assert.equal(literalRich.status, 200);
    const literalMd = await call(base, 'POST', `/api/chapters/${literalId}/convert`, { docType: 'markdown' }, cookie);
    assert.equal(literalMd.status, 200);
    assert.equal(literalMd.json.chapter.content, '\\# 不是标题\n\n\\*\\*不是粗体\\*\\*\n\n\\- 不是列表\n\n<script\\>alert\\(1\\)</script\\>');
    const literalPlain = await call(base, 'POST', `/api/chapters/${literalId}/convert`, { docType: 'plain' }, cookie);
    assert.equal(literalPlain.status, 200);
    assert.equal(literalPlain.json.chapter.content, LITERAL);

    const invalid = await call(base, 'POST', `/api/chapters/${chapterId}/convert`, { docType: 'word' }, cookie);
    assert.equal(invalid.status, 400);
    // 历史转换前快照仍可列出，证明显式转换不会静默覆盖原稿。
    const history = await call(base, 'GET', `/api/chapters/${chapterId}/history`, undefined, cookie);
    assert.equal(history.status, 200);
    assert.ok(history.json.history.length >= 2);
  } finally { await close(); }
});

test('编辑器插件：清单声明 editor 能力，默认三引擎启用且可独立停用', async () => {
  const { base, cookie, close, app } = await boot();
  try {
    const listed = await call(base, 'GET', '/api/plugins', undefined, cookie);
    assert.equal(listed.status, 200);
    const editors = listed.json.plugins.filter((plugin) => plugin.editor);
    assert.deepEqual(editors.map((plugin) => plugin.editor.type).sort(), ['markdown', 'plain', 'rich']);
    for (const plugin of editors) {
      assert.equal(plugin.enabled, true);
      assert.equal(plugin.capabilities.editor, true);
      assert.ok(plugin.clientUrl, `${plugin.id} 应提供 clientUrl`);
    }
    assert.ok(listed.json.plugins.some(p => p.id === 'music-companion'));
    const md = editors.find((plugin) => plugin.editor.type === 'markdown');
    const disabled = await call(base, 'PUT', `/api/plugins/${md.id}/enabled`, { enabled: false }, cookie);
    assert.equal(disabled.status, 200);
    const remaining = await call(base, 'GET', '/api/plugins', undefined, cookie);
    assert.equal(remaining.json.plugins.filter((plugin) => plugin.editor && plugin.enabled).length, 2);
    assert.equal(app.pluginHost.getPlugins().find((plugin) => plugin.id === md.id).enabled, false);
    // 插件清单中的类型是受控枚举，任意脚本注入或未知类型不会加载。
    const dir = path.join(app.pluginsDir, 'bad-editor');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({ id: 'bad-editor', name: '坏编辑器', version: '1.0.0', editor: { type: 'atom' } }));
    await app.pluginHost.reload();
    const rejected = app.pluginHost.getPlugins().find((plugin) => plugin.id === 'bad-editor');
    assert.ok(rejected);
    assert.equal(rejected.editor, null);
    assert.equal(rejected.capabilities.editor, false);
    assert.match(rejected.error, /editor\.type/);
  } finally { await close(); }
});

test('插件界面贡献：侧栏入口、右侧面板与更多菜单按序注册并可完整清理', async () => {
  const { ClientPluginHost } = await import('../public/js/plugin-host.js');
  const host = new ClientPluginHost({ getState: () => ({}) });
  const alpha = host._createContext({ id: 'alpha', name: '甲插件', version: '1.0.0' }, 1);
  const beta = host._createContext({ id: 'beta', name: '乙插件', version: '1.0.0' }, 1);
  host.contexts.push(alpha, beta); // _activate 正常加载时会登记上下文

  const removeCard = alpha.ui.addDashboardCard({ id: 'summary', title: ' 首页摘要 ', mount() {} });
  alpha.ui.addPanel({ id: 'summary', title: '工具摘要', mount() {} });
  assert.deepEqual(host.getDashboardCards().map(({ key, title }) => ({ key, title })), [{ key: 'alpha:summary', title: '首页摘要' }]);
  assert.equal(host.getPanels()[0].title, '工具摘要');
  assert.throws(() => alpha.ui.addDashboardCard({ id: 'summary', title: '重复', mount() {} }), /重复/);
  removeCard();
  assert.deepEqual(host.getDashboardCards(), []);

  // 有 order 时升序；相等时按注册顺序稳定排序。标签去除首尾空白并归属到插件。
  const removeFooter = alpha.ui.addSidebarItem({ id: 'footer', label: '  人物卡  ', order: 20, onClick() {} });
  alpha.ui.addSidebarItem({ id: 'later', label: '灵感', order: 30, onClick() {} });
  beta.ui.addSidebarItem({ id: 'same-order', label: '时间线', order: 20, onClick() {} });
  assert.deepEqual(host.getSidebarItems().map((item) => item.key), ['alpha:footer', 'beta:same-order', 'alpha:later']);
  assert.equal(host.getSidebarItems()[0].label, '人物卡');
  assert.equal(host.getSidebarItems()[0].pluginId, 'alpha');
  assert.equal(host.getSidebarItems()[0].order, 20);
  removeFooter();
  assert.deepEqual(host.getSidebarItems().map((item) => item.key), ['beta:same-order', 'alpha:later']);

  // 面板与菜单都提供合理默认值，并分别按 order 排序。
  alpha.ui.addInspectorPanel({ id: 'notes', title: '  资料侧栏  ', mount() {} });
  beta.ui.addInspectorPanel({ id: 'first', title: '快捷资料', icon: '签', order: 5, description: '随手记', mount() {} });
  assert.deepEqual(host.getInspectorPanels().map((item) => item.key), ['beta:first', 'alpha:notes']);
  assert.equal(host.getInspectorPanels()[1].title, '资料侧栏');
  assert.equal(host.getInspectorPanels()[1].description, '');
  assert.equal(host.getInspectorPanels()[1].icon, '');
  assert.equal(host.getInspectorPanels()[0].description, '随手记');

  alpha.ui.addMenuItem({ id: 'export-notes', label: '  导出卡片刻  ', onClick() {} });
  beta.ui.addMenuItem({ id: 'pick', label: '抽一张卡', group: '灵感', order: 1, onClick() {} });
  assert.deepEqual(host.getMenuItems().map((item) => item.key), ['beta:pick', 'alpha:export-notes']);
  assert.equal(host.getMenuItems()[1].label, '导出卡片刻');
  assert.equal(host.getMenuItems()[1].group, '插件');
  assert.equal(host.getMenuItems()[1].order, 100);
  assert.equal(host.getMenuItems()[0].group, '灵感');

  // 非法 id、缺失回调等错误在插件加载期就暴露，不会留下半注册的贡献。
  assert.throws(() => alpha.ui.addSidebarItem({ id: 'bad id', label: '坏入口', onClick() {} }), /sidebarItem\.id/);
  assert.throws(() => alpha.ui.addSidebarItem({ id: 'no-action', label: '坏入口' }), /sidebarItem\.onClick/);
  assert.throws(() => alpha.ui.addSidebarItem({ id: 'empty-label', label: '  ', onClick() {} }), /sidebarItem\.label/);
  assert.throws(() => alpha.ui.addInspectorPanel({ id: 'no-mount', title: '坏面板' }), /inspectorPanel\.mount/);
  assert.throws(() => alpha.ui.addInspectorPanel({ id: 'no-title', mount() {} }), /inspectorPanel\.title/);
  assert.throws(() => alpha.ui.addMenuItem({ id: 'no-action', label: '坏菜单' }), /menuItem\.onClick/);
  assert.throws(() => alpha.ui.addMenuItem({ id: 'no-label', onClick() {} }), /menuItem\.label/);

  // 宿主整体卸载/重载插件界面时，会停用上下文并清空所有贡献，不留下旧入口或面板。
  host.unload();
  assert.equal(alpha._isActive(), false);
  assert.equal(beta._isActive(), false);
  assert.equal(host.getSidebarItems().length, 0);
  assert.equal(host.getInspectorPanels().length, 0);
  assert.equal(host.getMenuItems().length, 0);
});
