// The cloud catalog authorizes activation; the local host supplies trusted executable assets.
export function projectCloudPlugins(remote, local) {
  const installed = new Map(local.map(plugin => [plugin.id, plugin]));
  const counts = new Map();
  for (const plugin of remote) counts.set(plugin?.id, (counts.get(plugin?.id) || 0) + 1);
  return remote.filter(plugin => typeof plugin?.id === 'string' && /^[a-z0-9][a-z0-9-]{0,48}$/.test(plugin.id) && counts.get(plugin.id) === 1).map(plugin => {
    const trusted = installed.get(plugin.id);
    const enabled = plugin.enabled === true;
    const active = enabled && plugin.active === true && plugin.compatibility?.ok !== false;
    const compatible = trusted && typeof trusted.version === 'string' && trusted.version !== '' &&
      trusted.version === plugin.version && trusted.compatibility?.ok !== false;
    const expectedPrefix = `/plugin-assets/${encodeURIComponent(plugin.id)}/`;
    const localPath = path => typeof path === 'string' && path.startsWith(expectedPrefix) &&
      !/[?#\\\x00-\x20\x7f]/.test(path) && path.slice(expectedPrefix.length).split('/').every(segment => {
        try {
          const decoded = decodeURIComponent(segment);
          return decoded && decoded !== '.' && decoded !== '..' && !/[/\\%\x00-\x1f\x7f]/.test(decoded);
        } catch { return false; }
      });
    const hasClient = Boolean(plugin.clientUrl);
    const clientUrl = active && hasClient && compatible && localPath(trusted.clientUrl) ? trusted.clientUrl : null;
    return { ...plugin, enabled, active, clientUrl,
      styles: clientUrl && Array.isArray(trusted.styles) ? trusted.styles.filter(localPath) : [],
      localClientUnavailable: Boolean(active && hasClient && !clientUrl)
    };
  });
}
