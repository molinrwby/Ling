import { randomUUID } from 'node:crypto';
import { MAX_FAVORITES, parsePlaylist } from './music-resources.mjs';

const admin = actor => actor?.role === 'owner' || actor?.role === 'admin';
const idValid = id => typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id);
const text = (value, max) => typeof value === 'string' && value.length <= max ? value.trim() : null;
const failure = (res, status, code, message) => {
  res.statusCode = status;
  return { error: { code, message } };
};

export function activate(ctx) {
  function route(method, path, handler, manage = false) {
    ctx.route(method, path, input => {
      const { actor, res } = input;
      if (!actor?.id || !input.accounts) return failure(res, 403, 'ACCOUNT_REQUIRED', '请连接多人书房并登录后使用音乐云端功能。');
      if (manage && !admin(actor)) return failure(res, 403, 'FORBIDDEN', '只有书房管理员能管理推荐。');
      return handler(input);
    });
  }
  function readRec({ sharedStorage, storage }) {
    const recommendation = sharedStorage.get('recommendation');
    return { recommendation, unread: !!recommendation && storage.get('seenRecommendation') !== recommendation.id };
  }
  function items(storage) { return storage.get('favorites', []); }
  function fields(body) {
    const link = text(body?.link, 2048), title = text(body?.title, 60), note = text(body?.note ?? '', 150);
    return link !== null && title !== null && note !== null ? { link, title, note } : null;
  }

  route('GET', '/state', input => ({
    ...readRec(input), favorites: items(input.storage),
    ...(admin(input.actor) ? { management: { draft: input.sharedStorage.get('draft') } } : {})
  }));
  route('GET', '/recommendation-status', input => ({ unread: readRec(input).unread }));
  route('POST', '/recommendation/seen', input => {
    const { body, res, storage } = input;
    const { recommendation } = readRec(input);
    if (!idValid(body?.id) || recommendation?.id !== body.id) {
      return failure(res, 409, 'RECOMMENDATION_CHANGED', '推荐已更新或撤下，请重新打开音乐查看。');
    }
    storage.set('seenRecommendation', recommendation.id);
    return { unread: false };
  });

  route('PUT', '/draft', ({ body, res, sharedStorage }) => {
    const draft = fields(body);
    if (!draft) return failure(res, 400, 'VALIDATION_ERROR', '草稿超出字数限制或字段格式无效。');
    sharedStorage.set('draft', draft);
    return { draft };
  }, true);
  route('POST', '/recommendation', ({ body, res, sharedStorage }) => {
    const candidate = fields(body);
    const resource = parsePlaylist(candidate?.link);
    if (!resource || !candidate.title) return failure(res, 400, 'VALIDATION_ERROR', '请填写标题并提供有效的网易云或 Spotify 歌单链接。');
    const draft = { ...candidate, link: resource.link };
    const recommendation = { ...draft, id: randomUUID() };
    sharedStorage.set('draft', draft);
    sharedStorage.set('recommendation', recommendation);
    return { recommendation, draft, unread: true };
  }, true);
  route('DELETE', '/recommendation/:id', ({ params, res, sharedStorage }) => {
    if (sharedStorage.get('recommendation')?.id !== params.id) {
      return failure(res, 409, 'RECOMMENDATION_CHANGED', '推荐已更新或撤下，请重新打开音乐查看。');
    }
    sharedStorage.set('recommendation', null);
    return { recommendation: null, unread: false };
  }, true);

  route('GET', '/favorites', ({ storage }) => ({ favorites: items(storage) }));
  route('POST', '/favorites', ({ body, res, storage }) => {
    const link = text(body?.link, 2048);
    const title = text(body?.title, 60);
    const resource = parsePlaylist(link);
    const replaceId = body?.replaceId;
    if (!resource || !title || (replaceId !== undefined && !idValid(replaceId))) {
      return failure(res, 400, 'VALIDATION_ERROR', '只能收藏有效的网易云或 Spotify 歌单。');
    }
    // This compare-and-write is synchronous; another request cannot change the list mid-operation.
    const favorites = items(storage);
    if (favorites.some(item => item.link === resource.link)) return { favorites, saved: false };
    const item = { id: randomUUID(), link: resource.link, title };
    if (replaceId !== undefined) {
      const index = favorites.findIndex(old => old.id === replaceId);
      if (index < 0 || favorites.length < MAX_FAVORITES) {
        return failure(res, 409, 'FAVORITES_CHANGED', '收藏列表已变化，请核对后再保存。');
      }
      favorites[index] = item;
    } else {
      if (favorites.length >= MAX_FAVORITES) {
        return failure(res, 409, 'FAVORITES_FULL', '已收藏 5 个歌单，请选择要替换的歌单。');
      }
      favorites.push(item);
    }
    storage.set('favorites', favorites);
    res.statusCode = 201;
    return { favorites, saved: true };
  });
  route('DELETE', '/favorites/:id', ({ params, res, storage }) => {
    const current = items(storage);
    const favorites = current.filter(item => item.id !== params.id);
    if (favorites.length === current.length) return failure(res, 404, 'NOT_FOUND', '你的收藏中没有这张歌单。');
    storage.set('favorites', favorites);
    return { favorites };
  });
}
