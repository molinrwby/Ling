import test from 'node:test';
import assert from 'node:assert/strict';
import { splitManuscriptIntoChapters, typesetChineseText } from '../public/src/writing-tools.mjs';

test('自动分章：识别中文传统章回、序言与正文内容', () => {
  const raw = [
    '这是一段写在第一章之前的引子。',
    '',
    '第一章 雾港来客',
    '雨水打在码头石阶上。',
    '',
    '第二章 旧钥匙',
    '林雾推开了阁楼木门。',
    '番外 守塔人',
    '灯塔彻夜未熄。'
  ].join('\n');
  const result = splitManuscriptIntoChapters(raw, { mode: 'auto' });
  assert.equal(result.warning, '');
  assert.equal(result.chapters.length, 4);
  assert.equal(result.chapters[0].title, '序言');
  assert.equal(result.chapters[1].title, '第一章 雾港来客');
  assert.equal(result.chapters[2].title, '第二章 旧钥匙');
  assert.equal(result.chapters[3].title, '番外 守塔人');
  assert.ok(result.chapters[1].wordCount > 0);
});

test('自动分章：Markdown 模式忽略代码块中的 # 标题', () => {
  const raw = [
    '# 第一节 起步',
    '正文段落。',
    '```md',
    '# 这不是章节标题',
    '```',
    '## 第二节 继续',
    '另一段正文。'
  ].join('\n');
  const result = splitManuscriptIntoChapters(raw, { mode: 'markdown' });
  assert.equal(result.chapters.length, 2);
  assert.equal(result.chapters[0].title, '第一节 起步');
  assert.ok(result.chapters[0].content.includes('# 这不是章节标题'));
  assert.equal(result.chapters[1].title, '第二节 继续');
});

test('自动分章：自定义正则与非法正则处理', () => {
  const raw = '【幕一】开场\n灯光亮起。\n【幕二】尾声\n帷幕落下。';
  const ok = splitManuscriptIntoChapters(raw, { mode: 'regex', customPattern: '^【幕[一二三]】' });
  assert.equal(ok.chapters.length, 2);
  assert.equal(ok.chapters[0].title, '【幕一】开场');

  const bad = splitManuscriptIntoChapters(raw, { mode: 'regex', customPattern: '[invalid(' });
  assert.equal(bad.chapters.length, 0);
  assert.match(bad.warning, /正则表达式无效/);
});

test('中文一键排版：纯文本首行缩进、合并多余空行与标点规范', () => {
  const raw = '  第一段内容...   \r\n\r\n\r\n\r\n第二段--转折  \n\n';
  const formatted = typesetChineseText(raw, { docType: 'plain', indent: true, normalizeBlankLines: true, fixPunctuation: true });
  assert.equal(formatted.changed, true);
  assert.equal(formatted.text, '\u3000\u3000第一段内容……\n\n\u3000\u3000第二段——转折');
});

test('中文一键排版：Markdown 模式保护代码块、标题与列表结构', () => {
  const raw = '# 标题   \n\n\n\n- 列表项...\n\n普通段落...\n\n```js\nconst a = "a...b";   \n```\n';
  const formatted = typesetChineseText(raw, { docType: 'markdown', indent: true, normalizeBlankLines: true, fixPunctuation: true });
  assert.equal(formatted.changed, true);
  assert.equal(formatted.text, '# 标题\n\n- 列表项...\n\n普通段落……\n\n```js\nconst a = "a...b";   \n```');
});
