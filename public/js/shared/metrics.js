const CJK_PATTERN = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff]/g;
const LATIN_WORD_PATTERN = /[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g;

/**
 * 字数：中日韩字符按“字”计，连续的拉丁字母 / 数字按一个词计，
 * 标点与空白不计入。编辑器、书库和插件使用的都是这一口径。
 */
export function countWords(text) {
  if (typeof text !== 'string' || text.length === 0) return 0;
  const cjk = text.match(CJK_PATTERN);
  const latin = text.match(LATIN_WORD_PATTERN);
  return (cjk ? cjk.length : 0) + (latin ? latin.length : 0);
}

/** 字符数：不计空白，标点照常计入。 */
export function countCharacters(text) {
  if (typeof text !== 'string' || text.length === 0) return 0;
  return Array.from(text.replace(/\s/g, '')).length;
}

export function formatCount(value) {
  return new Intl.NumberFormat('zh-CN').format(Math.max(0, Number(value) || 0));
}
