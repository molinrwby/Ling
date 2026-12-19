import test from 'node:test';
import assert from 'node:assert/strict';

test('扩展布局贡献：白名单校验、按序注册、隔离副本与卸载清理', async () => {
  const { ClientPluginHost, PLUGIN_LAYOUT_FIELDS } = await import('../public/js/plugin-host.js');
  const host = new ClientPluginHost({ getState: () => ({}) });
  host.plugins.push({ id: 'alpha', name: '甲插件' }, { id: 'beta', name: '乙插件' });
  const alpha = host._createContext({ id: 'alpha', name: '甲插件', version: '1.0.0' }, 1);
  const beta = host._createContext({ id: 'beta', name: '乙插件', version: '1.0.0' }, 1);
  host.contexts.push(alpha, beta);

  // 覆盖全部允许字段；只接收一组布局偏好，不携带可执行内容。
  const preferences = {
    accent: '#8b3a2f', bg: '#f5efe2', surface: '#faf5eb', paper: '#fffaf0', text: '#2c2c28',
    fontFamily: '"Noto Serif SC", Georgia, serif', fontSize: 21, lineHeight: 2.05, radius: 10,
    editorWidth: 920, sidebarWidth: 320, sidebarCollapsed: true, panelPosition: 'bottom',
    topbarOrder: ['theme-btn', 'search-btn', 'plugin-header-actions'], topbarHidden: ['trash-btn'],
    toolbarOrder: ['bold', 'highlight', 'redo', 'bold'], toolbarHidden: ['table'], statusOrder: ['plugins', 'book', 'chapter', 'saved', 'sync', 'palette'], statusHidden: ['saved', 'plugins']
  };
  assert.deepEqual([...PLUGIN_LAYOUT_FIELDS].sort(), Object.keys(preferences).sort(), '测试字段应与公开白名单同步');
  const removeReading = alpha.ui.addLayout({
    id: 'reading', name: '  灯下夜读  ', description: '  暖色纸张、大字号、底部面板  ', icon: ' 月 ', order: 20, preferences
  });
  beta.ui.addLayout({ id: 'focus', name: '专注工作台', order: 5, preferences: { sidebarCollapsed: true, toolbarHidden: ['table', 'image'] } });
  beta.ui.addLayout({ id: 'defaults', name: '默认顺序', preferences: { radius: 8 } });
  let layouts = host.getLayouts();
  assert.deepEqual(layouts.map((item) => item.key), ['beta:focus', 'alpha:reading', 'beta:defaults']);
  assert.equal(layouts[0].pluginName, '乙插件');
  assert.equal(layouts[0].order, 5);
  assert.equal(layouts[2].order, 100);
  assert.equal(layouts[2].name, '默认顺序');
  assert.equal(layouts[2].description, '');
  assert.equal(layouts[2].icon, '');
  assert.deepEqual(layouts[2].preferences, { radius: 8 });
  assert.equal(layouts[1].pluginId, 'alpha');
  assert.equal(layouts[1].pluginName, '甲插件');
  assert.equal(layouts[1].name, '灯下夜读');
  assert.equal(layouts[1].description, '暖色纸张、大字号、底部面板');
  assert.equal(layouts[1].icon, '月');
  assert.equal(layouts[1].preferences.fontFamily, '"Noto Serif SC", Georgia, serif');
  assert.equal(layouts[1].preferences.fontSize, 21);
  assert.deepEqual(layouts[1].preferences.toolbarOrder, ['bold', 'highlight', 'redo'], '偏好列表去重且保留原顺序');

  // getter 必须返回隔离副本，插件/控制台不能透过它改写宿主正在使用的偏好或键。
  layouts[1].name = '被外部改名';
  layouts[1].preferences.fontSize = 13;
  layouts[1].preferences.toolbarHidden.push('redo');
  layouts[1].name = '外部再次改名';
  const reread = host.getLayouts()[1];
  assert.equal(reread.name, '灯下夜读');
  assert.equal(reread.preferences.fontSize, 21);
  assert.deepEqual(reread.preferences.toolbarHidden, ['table']);

  // 移除函数只移除自身贡献，重复调用无副作用。
  removeReading();
  removeReading();
  assert.deepEqual(host.getLayouts().map((item) => item.key), ['beta:focus', 'beta:defaults']);

  // 任何非法声明在加载上下文时抛错，且不留下半注册的布局。
  const probe = (overrides = {}, preferenceOverrides = null) => alpha.ui.addLayout({
    id: 'probe', name: '探针', preferences: { fontSize: 20, ...(preferenceOverrides || {}) }, ...overrides
  });
  assert.throws(() => probe({ id: 'bad id' }), /layout\.id/);
  assert.throws(() => probe({ id: '' }), /layout\.id/);
  assert.throws(() => probe({ name: '   ' }), /layout\.name/);
  assert.throws(() => probe({ name: '长'.repeat(41) }), /layout\.name/);
  assert.throws(() => probe({ description: '长'.repeat(201) }), /layout\.description/);
  assert.throws(() => probe({ icon: '图标图标图标图标图标图标图' }), /layout\.icon/);
  assert.throws(() => probe({ order: 'first' }), /layout\.order/);
  assert.throws(() => probe({ preferences: null }), /layout\.preferences 必须是对象/);
  assert.throws(() => probe({ preferences: [] }), /layout\.preferences 必须是对象/);
  assert.throws(() => probe({ preferences: {} }), /至少需要一个布局字段/);
  for (const forbidden of ['customCss', 'pluginLayout', 'pluginLayoutBase', 'savedLayouts', 'shortcuts', 'pluginShortcuts', 'content', 'html', '__proto__']) {
    const bad = { fontSize: 20 };
    Object.defineProperty(bad, forbidden, { value: forbidden === 'fontSize' ? 20 : '#000', enumerable: true });
    assert.throws(() => probe({ preferences: bad }), /layout\.preferences 不支持字段/, `应拒绝 ${forbidden}`);
  }
  for (const bad of ['20', null, NaN, Infinity, 12, 33, 999]) assert.throws(() => probe({}, { fontSize: bad }), /layout\.preferences\.fontSize/);
  for (const bad of [1.2, 2.81, '2']) assert.throws(() => probe({}, { lineHeight: bad }), /layout\.preferences\.lineHeight/);
  for (const bad of [-1, 29, 12.5]) assert.throws(() => probe({}, { radius: bad }), /layout\.preferences\.radius/);
  for (const bad of [559, 1201]) assert.throws(() => probe({}, { editorWidth: bad }), /layout\.preferences\.editorWidth/);
  for (const bad of [229, 401]) assert.throws(() => probe({}, { sidebarWidth: bad }), /layout\.preferences\.sidebarWidth/);
  for (const bad of [1, 'true', 'false', null]) assert.throws(() => probe({}, { sidebarCollapsed: bad }), /layout\.preferences\.sidebarCollapsed/);
  for (const bad of ['top', 'center', '', null]) assert.throws(() => probe({}, { panelPosition: bad }), /layout\.preferences\.panelPosition/);
  for (const field of ['topbarOrder', 'topbarHidden', 'toolbarOrder', 'toolbarHidden', 'statusOrder', 'statusHidden']) {
    for (const bad of ['search-btn', {}, Array.from({ length: 65 }, (_, index) => `item-${index}`), [''], [1], ['a\nb'], ['x'.repeat(81)]]) {
      assert.throws(() => probe({}, { [field]: bad }), new RegExp(`layout\\.preferences\\.${field}`), `${field} 应拒绝非法列表 ${JSON.stringify(bad).slice(0, 20)}`);
    }
  }
  for (const field of ['accent', 'bg', 'surface', 'paper', 'text']) {
    for (const bad of [null, 12, {}, 'red; background:black', 'url(https://evil.example/x)', '<script>', 'x'.repeat(65)]) {
      assert.throws(() => probe({}, { [field]: bad }), new RegExp(`layout\\.preferences\\.${field}`), `${field} 应拒绝非法样式值`);
    }
  }
  for (const bad of [null, 12, 'Arial; } body { display:none', 'url(x.woff)', '@import "evil.css"', 'x'.repeat(161), 'Arial\nmonospace']) {
    assert.throws(() => probe({}, { fontFamily: bad }), /layout\.preferences\.fontFamily/);
  }
  assert.deepEqual(host.getLayouts().map((item) => item.key), ['beta:focus', 'beta:defaults'], '所有非法声明都不能留下半注册条目');

  // 卸载宿主贡献只清空注册表，不拥有或改写用户偏好；保留的偏好由应用层回退逻辑处理。
  host.unload();
  assert.equal(alpha._isActive(), false);
  assert.equal(beta._isActive(), false);
  assert.deepEqual(host.getLayouts(), []);
});
