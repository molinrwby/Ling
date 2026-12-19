import test from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import { extractCanonicalFromDoc, renderFragmentToHtml, renderFragmentToMarkdown, fragmentToPlainText } from '../src/richtext.mjs';

function richDocWithPluginBlock() {
  const doc = new Y.Doc();
  const fragment = doc.getXmlFragment('default');
  const lead = new Y.XmlElement('paragraph');
  lead.insert(0, [new Y.XmlText('正文还在。')]);
  const block = new Y.XmlElement('pluginBlock');
  for (const [key, value] of Object.entries({
    pluginId: 'story-cards', blockId: 'scene-card', title: '雨夜归航 · 补记', body: '灯亮了，归人终于靠岸。\n人物：林舟、旧船主。'
  })) block.setAttribute(key, value);
  fragment.insert(0, [lead, block]);
  return { doc, fragment };
}

test('插件内容块：canonical 原文、HTML、Markdown 和纯文本都保留自定义属性与正文', () => {
  const { doc, fragment } = richDocWithPluginBlock();
  const canonical = extractCanonicalFromDoc(doc, 'rich');
  assert.match(canonical.content, /雨夜归航 · 补记/);
  assert.match(canonical.content, /灯亮了，归人终于靠岸。/);
  assert.match(canonical.content, /人物：林舟、旧船主。/);
  assert.match(canonical.html, /data-ling-plugin-block="story-cards:scene-card"/);
  assert.match(canonical.html, /data-title="雨夜归航 · 补记"/);
  assert.match(canonical.html, /<p>灯亮了，归人终于靠岸。\n人物：林舟、旧船主。<\/p>/);
  assert.match(canonical.markdown, /\*\*雨夜归航 · 补记\*\*/);
  assert.match(canonical.markdown, /灯亮了，归人终于靠岸。/);
  // 重新从 Yjs 文档提取多次，结果应稳定且与块相邻的普通段落不受影响。
  assert.equal(renderFragmentToHtml(fragment), canonical.html);
  assert.equal(renderFragmentToMarkdown(fragment), canonical.markdown);
  assert.equal(fragmentToPlainText(fragment), canonical.content);
  assert.match(canonical.content, /^正文还在。\n雨夜归航/);
});

test('插件内容块：属性里的 HTML 与 Markdown 字符被安全转义', () => {
  const doc = new Y.Doc();
  const fragment = doc.getXmlFragment('default');
  const block = new Y.XmlElement('pluginBlock');
  block.setAttribute('pluginId', 'safe'); block.setAttribute('blockId', 'card');
  block.setAttribute('title', '<img src=x onerror=alert(1)>');
  block.setAttribute('body', '"引号" & *星号* [链接](javascript:alert(1))');
  fragment.insert(0, [block]);
  const html = renderFragmentToHtml(fragment);
  assert.equal(html.includes('<img'), false);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /&quot;引号&quot; &amp; \*星号\*/);
  const md = renderFragmentToMarkdown(fragment);
  assert.match(md, /\\\*星号\\\*/);
  assert.match(fragmentToPlainText(fragment), /<img src=x onerror=alert\(1\)>/);
  assert.match(fragmentToPlainText(fragment), /星号/);
});

test('富文本标记：textStyle 中的字号、字体与颜色写入 canonical HTML', () => {
  const doc = new Y.Doc();
  const fragment = doc.getXmlFragment('default');
  const paragraph = new Y.XmlElement('paragraph');
  const text = new Y.XmlText();
  paragraph.insert(0, [text]);
  fragment.insert(0, [paragraph]);
  const sample = '山间的雾，比钟声更早到来。';
  text.insert(0, sample);
  text.format(0, sample.length, { bold: true, textStyle: { color: '#b23a1f', fontFamily: 'KaiTi', fontSize: '24px' } });
  const canonical = extractCanonicalFromDoc(doc, 'rich');
  assert.match(canonical.html, /<span style="color:#b23a1f;font-family:KaiTi;font-size:24px"><strong>山间的雾，比钟声更早到来。<\/strong><\/span>/);
  assert.equal(canonical.content, sample);
  assert.equal(fragmentToPlainText(fragment), sample);
});
