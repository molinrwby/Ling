import { forbiddenError, validationError } from './errors.mjs';

const pluginIdPattern = /^[a-z0-9][a-z0-9-]{0,48}$/;
const scopeIdPattern = /^[A-Za-z0-9_-]{1,80}$/;
const validId = (value, pattern) => typeof value === 'string' && pattern.test(value);
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

export function normalizeManuscriptGrants(grants) {
  if (!Array.isArray(grants) || grants.length > 32) throw validationError('grants 必须是最多包含 32 项的数组');
  const plugins = new Set();
  return grants.map((grant) => {
    if (!object(grant) || Object.keys(grant).some((key) => !['pluginId', 'audience', 'access', 'chapterIds'].includes(key))) {
      throw validationError('插件授权包含无效字段');
    }
    const { pluginId, audience, access, chapterIds = [] } = grant;
    if (!validId(pluginId, pluginIdPattern) || plugins.has(pluginId)) throw validationError('插件 ID 不合法或重复');
    if (!['self', 'members'].includes(audience)) throw validationError('授权范围只能是 self 或 members');
    if (!['metadata', 'preview', 'read'].includes(access)) throw validationError('授权级别只能是 metadata、preview 或 read');
    if (!Array.isArray(chapterIds) || chapterIds.length > 500 || chapterIds.some((id) => !validId(id, scopeIdPattern))
      || new Set(chapterIds).size !== chapterIds.length || (access === 'metadata' ? chapterIds.length !== 0 : chapterIds.length === 0)) {
      throw validationError('元数据权限不得选择章节，试读或阅读权限需选择 1–500 个不重复的章节');
    }
    plugins.add(pluginId);
    return { pluginId, audience, access, chapterIds: [...chapterIds] };
  });
}

export function requireManuscriptOwner(book, actorId, localMode) {
  if (!actorId || (book.ownerId !== actorId && !(localMode && book.ownerId == null))) {
    throw forbiddenError('只有书主可以管理这本书的插件授权');
  }
}

export function manuscriptGrant(book, pluginId) {
  return currentGrants(book).find((grant) => grant.pluginId === pluginId) ?? null;
}

export function currentGrants(book) {
  if (!book.pluginAccess || book.pluginAccess.ownerId !== (book.ownerId ?? null)) return [];
  try { return normalizeManuscriptGrants(book.pluginAccess.grants); } catch { return []; }
}

export function sliceManuscriptPreview(content) {
  let end = 0;
  let count = 0;
  for (const point of content) {
    if (count++ === 1000) break;
    end += point.length;
  }
  return { content: content.slice(0, end), truncated: end < content.length };
}
