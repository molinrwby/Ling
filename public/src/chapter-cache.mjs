/** Preserve existing database names unless a separate bookroom explicitly supplies a scope. */
export function chapterCacheName(chapterId, scope = null) {
  if (scope === null) return `ling-chapter-${chapterId}`;
  const { bookroom, account } = scope;
  if (typeof bookroom !== 'string' || !bookroom || typeof account !== 'string' || !account) {
    throw new Error('云端离线缓存必须明确区分书房及账号');
  }
  return `ling-cloud-chapter:${JSON.stringify([bookroom, account, chapterId])}`;
}
