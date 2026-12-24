const collator = new Intl.Collator('zh-CN', { numeric: true });
export const extensionSorts = [['default', '默认顺序'], ['name', '名称升序'], ['name-desc', '名称降序'], ['enabled', '已启用优先']];
export function catalogTags(plugin) {
  if (Array.isArray(plugin.tags)) return plugin.tags.length ? plugin.tags : ['未分类'];
  return [typeof plugin.tag === 'string' && plugin.tag.trim() || '未分类'];
}

export function filterExtensions(plugins, { query = '', tag = '', sort = 'default', status = '' } = {}) {
  const terms = query.normalize('NFKC').toLowerCase().trim().split(/\s+/).filter(Boolean);
  const results = plugins.filter(plugin => {
    const tags = catalogTags(plugin);
    if (tag && !tags.includes(tag)) return false;
    const hasError = Boolean(plugin.error || plugin.clientError || plugin.compatibility?.ok === false);
    if (status === 'active' && (!plugin.active || hasError)) return false;
    if (status === 'disabled' && plugin.enabled) return false;
    if (status === 'error' && !hasError) return false;
    if (!terms.length) return true;
    const text = [plugin.name, plugin.pluginName, plugin.id, plugin.description, plugin.author, plugin.keywords, ...tags].join(' ').normalize('NFKC').toLowerCase();
    return terms.every(term => text.includes(term));
  });
  const byName = (a, b) => collator.compare(a.name, b.name) || collator.compare(a.id, b.id);
  if (sort === 'name') results.sort(byName);
  if (sort === 'name-desc') results.sort((a, b) => byName(b, a));
  if (sort === 'enabled') results.sort((a, b) => Number(Boolean(b.enabled)) - Number(Boolean(a.enabled)) || byName(a, b));
  return results;
}

export function extensionTags(plugins) {
  return [...new Set(plugins.flatMap(catalogTags))].sort(collator.compare);
}
