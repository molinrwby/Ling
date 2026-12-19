export const MAX_FAVORITES = 5;
const types = { song: '单曲', track: '单曲', album: '专辑', playlist: '歌单' };

// Only forward a validated resource ID, never the shared query, tracking token or prose.
export function parseMusic(text) {
  const raw = typeof text === 'string' && text.match(/https?:\/\/[^\s<>"'，。！、）】]+|spotify:(?:track|album|playlist):[a-zA-Z0-9]+/i)?.[0];
  if (!raw) return null;
  let url;
  try { url = new URL(raw); } catch { return null; }
  if (url.username || url.password || url.port) return null;
  if (url.hostname === 'open.spotify.com' || url.protocol === 'spotify:') {
    const path = url.protocol === 'spotify:' ? '/' + url.pathname.replace(':', '/') : url.pathname;
    const match = path.match(/^\/(?:intl-[a-zA-Z-]+\/)?(?:embed\/)?(track|album|playlist)\/([a-zA-Z0-9]{22})\/?$/);
    if (!match) return null;
    const [, kind, id] = match;
    return { label: `Spotify · ${types[kind]}`, link: `https://open.spotify.com/${kind}/${id}`,
      src: `https://open.spotify.com/embed/${kind}/${id}`, height: kind === 'track' ? 152 : 352 };
  }
  if (!['music.163.com', 'y.music.163.com', 'm.music.163.com'].includes(url.hostname)) return null;
  const route = url.hash.startsWith('#/') ? url.hash.slice(1) : url.pathname + url.search;
  const match = route.match(/^\/(?:m\/|share\/)?(song|album|playlist)(?:\/(\d+))?\/?(?:\?(.*))?$/);
  if (!match) return null;
  const [, kind, pathId, query] = match;
  const id = pathId || new URLSearchParams(query).get('id');
  if (!/^[1-9]\d{0,19}$/.test(id)) return null;
  const type = { song: 2, album: 1, playlist: 0 }[kind];
  const height = kind === 'song' ? 66 : 300;
  return { label: `网易云音乐 · ${types[kind]}`, link: `https://music.163.com/${kind}?id=${id}`,
    src: `https://music.163.com/outchain/player?type=${type}&id=${id}&auto=0&height=${height}`, height: height + 20 };
}

export function parsePlaylist(text) {
  const resource = parseMusic(text);
  return resource?.link.includes('/playlist') ? resource : null;
}
