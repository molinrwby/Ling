const GRAPH_KEY = 'relationships-v1';
const DEFAULT_PREFERENCES = Object.freeze({ mode: 'auto', shareTitle: false });
const MODES = new Set(['auto', 'away', 'dnd', 'invisible']);
const ACTIONS = new Set(['accept', 'reject', 'cancel']);
const ACTIVITY_RANK = new Map([['away', 0], ['online', 1], ['focus', 2], ['reading', 3], ['writing', 4]]);
const ID = /^[A-Za-z0-9_-]{1,80}$/;
const USERNAME = /^[A-Za-z0-9_]{3,24}$/;
const HEARTBEAT_TTL = 90_000;
const REQUEST_TTL = 30 * 24 * 60 * 60_000;
const SEND_WINDOW = 60_000;
const MAX_SENDS = 6;
const MAX_DEVICES = 8;
const MAX_FRIENDS = 100;
const MAX_INCOMING = 50;
const MAX_OUTGOING = 20;
const CHAT_KEY = 'private-chat-v1';
const CHAT_TTL = 72 * 60 * 60_000;
const CHAT_IMAGE_BYTES = 256 * 1024;
const CHAT_IMAGE_SIDE = 1600;
const CHAT_TEXT_LENGTH = 2000;
const CHAT_SEND_LIMIT = 20;
const CHAT_THREAD_LIMIT = 200;
const CHAT_SENDER_LIMIT = 300;
const CHAT_GLOBAL_LIMIT = 2000;
const CHAT_THREAD_BYTES = 1024 * 1024;
const CHAT_SENDER_BYTES = 2 * 1024 * 1024;
const CHAT_GLOBAL_BYTES = 8 * 1024 * 1024;

const validId = (value) => typeof value === 'string' && ID.test(value);
// Prefix storage keys so IDs that also name object prototype properties are safe.
const accountKey = (id) => `u:${id}`;
const preferenceKey = (id) => `preferences:${id}`;
const profile = ({ id, displayName, username }) => ({ id, displayName, username });
const canShareBook = (status) => status === 'writing' || status === 'reading' || status === 'focus';

function fail(res, status, code, message) {
  res.statusCode = status;
  return { error: { code, message } };
}

function unavailable(res) {
  return fail(res, 403, 'FRIENDS_UNAVAILABLE', '好友功能需要书库服务器账号。');
}

function validation(res, message) {
  return fail(res, 400, 'VALIDATION_ERROR', message);
}

function graphFor(storage) {
  return storage.get(GRAPH_KEY, {});
}

function contacts(graph, id) {
  return graph[accountKey(id)] ?? {};
}

function contact(graph, from, to) {
  return contacts(graph, from)[accountKey(to)];
}

// Shared authorization rule for future server-side social actions. Callers must
// first authenticate the actor, then check the current graph at action time.
export function areMutualFriends(storage, first, second) {
  return mutualInGraph(graphFor(storage), first, second);
}

function mutualInGraph(graph, first, second) {
  if (!validId(first) || !validId(second) || first === second) return false;
  const edge = contact(graph, first, second);
  const reverse = contact(graph, second, first);
  return edge?.kind === 'friend' && reverse?.kind === 'friend' &&
    typeof edge.since === 'string' && edge.since === reverse.since;
}

function liveRelationship(edge, now) {
  return edge && (edge.kind === 'friend' || edge.expiresAt > now);
}

function count(graph, id, kind, now) {
  return Object.values(contacts(graph, id)).filter((edge) => edge.kind === kind && liveRelationship(edge, now)).length;
}

function setPair(graph, first, second, a, b) {
  const keyA = accountKey(first);
  const keyB = accountKey(second);
  if (a) {
    (graph[keyA] ??= {})[keyB] = a;
    (graph[keyB] ??= {})[keyA] = b;
  } else {
    if (graph[keyA]) {
      delete graph[keyA][keyB];
      if (Object.keys(graph[keyA]).length === 0) delete graph[keyA];
    }
    if (graph[keyB]) {
      delete graph[keyB][keyA];
      if (Object.keys(graph[keyB]).length === 0) delete graph[keyB];
    }
  }
}

function prunePending(graph, id, now) {
  for (const [key, edge] of Object.entries(contacts(graph, id))) {
    if (!liveRelationship(edge, now)) setPair(graph, id, key.slice(2));
  }
}

function preferencesFor(storage, id) {
  const preferences = storage.get(preferenceKey(id), DEFAULT_PREFERENCES);
  return {
    mode: MODES.has(preferences?.mode) ? preferences.mode : 'auto',
    shareTitle: preferences?.shareTitle === true
  };
}

// IDs cannot contain a colon, so the unordered pair has one collision-free key.
const chatPair = (first, second) => first < second ? `${first}:${second}` : `${second}:${first}`;
const chatMessage = ({ recommendation, ...row }) => ({ ...row, read: row.read === true,
  ...(recommendation ? { recommendation: { kind: recommendation.kind, title: recommendation.title, author: recommendation.author,
    ...(recommendation.kind === 'character' ? { snapshot: recommendation.snapshot } : {}) } } : {}) });
const validImageSize = (width, height) => width > 0 && height > 0 && width <= CHAT_IMAGE_SIDE && height <= CHAT_IMAGE_SIDE;

function jpegImage(bytes) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return false;
  let frame = false, scanned = false, inScan = false;
  for (let i = 2; i < bytes.length;) {
    if (bytes[i++] !== 0xff) {
      if (inScan) continue;
      return false;
    }
    while (bytes[i] === 0xff) i++;
    const marker = bytes[i++];
    if (inScan && (marker === 0 || (marker >= 0xd0 && marker <= 0xd7))) continue;
    inScan = false;
    if (marker === 0xd9) return scanned && i === bytes.length;
    if (i + 2 > bytes.length) return false;
    const size = bytes.readUInt16BE(i);
    if (size < 2 || i + size > bytes.length) return false;
    if (marker === 0xc0 || marker === 0xc2) {
      if (frame || size < 8 || bytes[i + 2] !== 8 ||
          !validImageSize(bytes.readUInt16BE(i + 5), bytes.readUInt16BE(i + 3))) return false;
      const components = bytes[i + 7];
      if ((components !== 1 && components !== 3) || size !== 8 + 3 * components) return false;
      frame = true;
    } else if (marker === 0xda) {
      if (!frame || size < 8 || size !== 6 + 2 * bytes[i + 2]) return false;
      inScan = scanned = true;
    } else if (marker === 0xe0) {
      // Allow the plain browser encoder's JFIF header, not embedded thumbnails,
      // EXIF, free-form comments or other application-specific metadata.
      if (size !== 16 || bytes.toString('latin1', i + 2, i + 7) !== 'JFIF\0' || bytes[i + 14] || bytes[i + 15]) return false;
    } else if (![0xc4, 0xdb, 0xdd].includes(marker)) return false;
    i += size;
  }
  return false;
}

function webpImage(bytes) {
  if (bytes.length < 26 || bytes.toString('ascii', 0, 4) !== 'RIFF' ||
      bytes.toString('ascii', 8, 12) !== 'WEBP' || bytes.readUInt32LE(4) !== bytes.length - 8) return false;
  let offset = 12;
  function chunk() {
    if (offset + 8 > bytes.length) return null;
    const type = bytes.toString('latin1', offset, offset + 4);
    const first = offset + 8;
    const last = first + bytes.readUInt32LE(offset + 4);
    offset = last + ((last - first) % 2);
    if (offset > bytes.length || (offset !== last && bytes[last] !== 0)) return null;
    return { type, data: bytes.subarray(first, last) };
  }
  // Accept either one simple still image, or the browser encoder's static
  // VP8X/ALPH/VP8 layout. Extra chunks can carry metadata or animation.
  let image = chunk(), width, height;
  if (image?.type === 'VP8X') {
    const header = image.data;
    if (header.length !== 10 || header.readUInt32LE(0) !== 0x10) return false;
    width = header.readUIntLE(4, 3) + 1;
    height = header.readUIntLE(7, 3) + 1;
    if (!validImageSize(width, height)) return false;
    const alpha = chunk();
    if (alpha?.type !== 'ALPH' || alpha.data.length <= 1 || (alpha.data[0] & 0xc3) > 1) return false;
    if ((alpha.data[0] & 3) === 0 && alpha.data.length !== width * height + 1) return false;
    image = chunk();
  }
  if (!image || offset !== bytes.length) return false;
  const { type, data } = image;
  if (type === 'VP8 ' && data.length > 10) {
    const frame = data.readUIntLE(0, 3);
    const w = data.readUInt16LE(6) & 0x3fff, h = data.readUInt16LE(8) & 0x3fff;
    return (frame & 1) === 0 && (frame >> 5) <= data.length - 10 && data.readUIntBE(3, 3) === 0x9d012a &&
      validImageSize(w, h) && (width === undefined || (width === w && height === h));
  }
  if (type === 'VP8L' && width === undefined && data.length > 5 && data[0] === 0x2f) {
    const header = data.readUInt32LE(1);
    return header >>> 29 === 0 && validImageSize((header & 0x3fff) + 1, ((header >>> 14) & 0x3fff) + 1);
  }
  return false;
}

function validChatImage(image) {
  if (typeof image !== 'string' || image.length > Math.ceil(CHAT_IMAGE_BYTES / 3) * 4 + 23) return false;
  const match = /^data:image\/(jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(image);
  if (!match) return false;
  const [, format, encoded] = match;
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length > CHAT_IMAGE_BYTES || bytes.toString('base64') !== encoded || match[0] !== image) return false;
  return (format === 'jpeg' ? jpegImage : webpImage)(bytes);
}

function chatPayload(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || !validId(body.id)) return null;
  if (Object.hasOwn(body, 'recommendation')) {
    const { recommendation: rec } = body;
    if (Object.keys(body).length !== 2 || !rec || typeof rec !== 'object') return null;
    if (['shelf', 'manuscript'].includes(rec.kind) && validId(rec.sourceId)) {
      return { id: body.id, recommendation: { kind: rec.kind, sourceId: rec.sourceId } };
    }
    if (rec.kind === 'local' && typeof rec.title === 'string' && rec.title.trim() && rec.title.length <= 200 &&
        typeof rec.author === 'string' && rec.author.length <= 160) {
      return { id: body.id, recommendation: { kind: 'local', title: rec.title.trim(), author: rec.author.trim() } };
    }
    if (rec.kind === 'character' && typeof rec.title === 'string' && rec.title.trim() && rec.title.length <= 120 &&
        typeof rec.snapshot === 'object' && rec.snapshot && JSON.stringify(rec.snapshot).length <= 20_000) {
      return { id: body.id, recommendation: { kind: 'character', title: rec.title.trim(), snapshot: rec.snapshot } };
    }
    return null;
  }
  const text = Object.hasOwn(body, 'text'), image = Object.hasOwn(body, 'image');
  if (text === image || Object.keys(body).some((key) => key !== 'id' && key !== 'text' && key !== 'image')) return null;
  if (image) return validChatImage(body.image) ? { id: body.id, image: body.image } : null;
  if (typeof body.text !== 'string' || body.text.length > CHAT_TEXT_LENGTH) return null;
  const value = body.text.trim();
  return value ? { id: body.id, text: value } : null;
}

function chatUnavailable(res) {
  return fail(res, 503, 'CHAT_UNAVAILABLE', '服务器暂不支持短期聊天存储，请稍后重试。');
}

export function activate(ctx) {
  const presence = new Map();
  const sends = new Map();
  const chatSends = new Map();
  const messageSizes = new WeakMap();
  let chatStorage;
  let threads = {};
  let nextExpiry = Infinity;
  let disposed = false;
  let graphRevision = 0;

  function messageSize(row) {
    let size = messageSizes.get(row);
    if (size === undefined) {
      // Reserve receipt bytes when admitting messages, even for legacy rows.
      size = Buffer.byteLength(JSON.stringify({ ...row, read: false }));
      messageSizes.set(row, size);
    }
    return size;
  }

  function deriveExpiry(current) {
    let expiry = Infinity;
    for (const thread of Object.values(current)) {
      for (const message of thread.messages) expiry = Math.min(expiry, message.ts + CHAT_TTL);
    }
    return expiry;
  }

  function commitChat(current) {
    const expiry = deriveExpiry(current);
    chatStorage.set(CHAT_KEY, Object.keys(current).length ? current : undefined);
    threads = current;
    nextExpiry = expiry;
  }

  function pruneChat(now) {
    if (!chatStorage || nextExpiry > now) return;
    const current = { ...threads };
    for (const [key, thread] of Object.entries(threads)) {
      const messages = thread.messages.filter((message) => message.ts + CHAT_TTL > now);
      if (!messages.length) delete current[key];
      else if (messages.length !== thread.messages.length) current[key] = { ...thread, messages };
    }
    commitChat(current);
  }

  try {
    const storage = ctx.ephemeralStorage;
    if (storage) {
      const existing = storage.get(CHAT_KEY, {});
      nextExpiry = deriveExpiry(existing);
      threads = existing;
      chatStorage = storage;
    }
  } catch {
    // Fail closed without disabling the original friend/presence routes.
    chatStorage = undefined;
    ctx.log?.('短期聊天存储初始化失败。');
  }
  try { pruneChat(Date.now()); }
  catch { ctx.log?.('短期聊天存储启动清理失败，将重试。'); }

  function chatSession({ actor, accounts, sessionId, res }) {
    res.setHeader('Cache-Control', 'no-store');
    if (!accounts || !validId(actor?.id)) return unavailable(res);
    if (disposed || !sessionId || !accounts.isSessionActive(actor.id, sessionId)) {
      return fail(res, 401, 'UNAUTHORIZED', '登录会话已失效。');
    }
    return chatStorage ? null : chatUnavailable(res);
  }

  function chatAccess(input) {
    const error = chatSession(input);
    if (error) return error;
    const { actor, accounts, params, res } = input;
    const peer = params.peer;
    if (!validId(peer)) return validation(res, '好友标识不合法。');
    const graph = graphFor(input.sharedStorage);
    if (!mutualInGraph(graph, actor.id, peer) || !accounts.findById(peer)) {
      return fail(res, 404, 'CHAT_NOT_FOUND', '找不到这段好友会话。');
    }
    return { key: chatPair(actor.id, peer), since: contact(graph, actor.id, peer).since };
  }

  // The host dispatches the first matching route. Keep the literal before :peer.
  ctx.route('GET', '/chat/unread', (input) => {
    const error = chatSession(input);
    if (error) return error;
    const { actor, accounts, res } = input;
    try { pruneChat(Date.now()); }
    catch { return chatUnavailable(res); }
    const graph = graphFor(input.sharedStorage);
    const unread = Object.create(null);
    for (const [key, edge] of Object.entries(contacts(graph, actor.id))) {
      const peer = key.slice(2);
      if (!mutualInGraph(graph, actor.id, peer) || !accounts.findById(peer)) continue;
      const thread = threads[chatPair(actor.id, peer)];
      if (thread?.since !== edge.since) continue;
      let pending = 0;
      for (const row of thread.messages) if (row.senderId === peer && row.read !== true) pending++;
      if (pending) unread[peer] = pending;
    }
    return { unread };
  });

  ctx.route('GET', '/chat/:peer', (input) => {
    const access = chatAccess(input);
    if (access.error) return access;
    try { pruneChat(Date.now()); }
    catch { return chatUnavailable(input.res); }
    const thread = threads[access.key];
    return { messages: thread?.since === access.since ? thread.messages.map(chatMessage) : [] };
  });

  ctx.route('GET', '/chat/:peer/recommendations', input => {
    const access = chatAccess(input);
    if (access.error) return access;
    const shelf = (input.readingShelf?.list() || []).map(({ id, title, author }) => ({ id, title, author }));
    const manuscripts = (input.readingBooks?.listOwn() || []).filter(book => input.readingBooks.owned(book.id)?.volumes.length)
      .map(({ id, title }) => ({ id, title }));
    return { shelf, manuscripts };
  });

  function recommendationAccess(input) {
    const access = chatAccess(input);
    if (access.error) return access;
    const thread = threads[access.key];
    const row = thread?.since === access.since && thread.messages.find(message => message.id === input.params.messageId &&
      message.senderId === input.params.sender && message.recommendation && message.ts + CHAT_TTL > Date.now());
    return row || fail(input.res, 404, 'RECOMMENDATION_UNAVAILABLE', '这条荐书已过期或不可访问。');
  }

  ctx.route('GET', '/chat/:peer/recommendations/:sender/:messageId', input => {
    const row = recommendationAccess(input);
    if (row.error) return row;
    const { kind, sourceId, ownerKey } = row.recommendation;
    if (kind === 'shelf' && input.readingShelf?.get(sourceId)) return { shelfId: sourceId };
    const book = kind === 'manuscript' && input.readingBooks?.owned(sourceId, row.senderId, ownerKey);
    if (book) {
      const { ownerKey: _, ...publicBook } = book;
      return { book: publicBook };
    }
    return fail(input.res, 404, 'RECOMMENDATION_UNAVAILABLE', '书籍已下架或书稿已不可阅读。');
  });

  ctx.route('GET', '/chat/:peer/recommendations/:sender/:messageId/chapters/:chapterId', input => {
    const row = recommendationAccess(input);
    if (row.error) return row;
    const rec = row.recommendation;
    const text = rec.kind === 'manuscript' ? input.readingBooks?.chapter(rec.sourceId, row.senderId, input.params.chapterId, rec.ownerKey) : null;
    return typeof text === 'string' ? { text } : fail(input.res, 404, 'RECOMMENDATION_UNAVAILABLE', '此章节已不可阅读。');
  });

  ctx.route('POST', '/chat/:peer/read', (input) => {
    const access = chatAccess(input);
    if (access.error) return access;
    const { body, params, res } = input;
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
        Object.keys(body).some((key) => key !== 'ids') || !Array.isArray(body.ids) ||
        body.ids.length > CHAT_THREAD_LIMIT || !body.ids.every(validId)) {
      return validation(res, '请提供不超过 200 个合法的消息标识。');
    }
    try { pruneChat(Date.now()); }
    catch { return chatUnavailable(res); }
    const { key, since } = access;
    const thread = threads[key];
    if (thread?.since !== since) return { readIds: [] };
    const wanted = new Set(body.ids);
    const readIds = [];
    let changed = false;
    const messages = thread.messages.map((row) => {
      if (row.senderId !== params.peer || !wanted.has(row.id)) return row;
      readIds.push(row.id);
      if (row.read === true) return row;
      changed = true;
      return { ...row, read: true };
    });
    if (changed) {
      try { commitChat({ ...threads, [key]: { ...thread, messages } }); }
      catch { return chatUnavailable(res); }
    }
    return { readIds };
  });

  // No awaits between auth, deduplication, quotas, and commit: opposite-direction
  // and simultaneous sends share one ordered log under the host's single process.
  ctx.route('POST', '/chat/:peer', (input) => {
    const access = chatAccess(input);
    if (access.error) return access;
    const { res, actor } = input;
    const now = Date.now();
    try { pruneChat(now); }
    catch { return chatUnavailable(res); }
    const payload = chatPayload(input.body);
    if (!payload) return validation(res, '请发送有效的文字、表情图片或荐书。');
    const { key, since } = access;
    const thread = threads[key];
    const messages = thread?.since === since ? thread.messages : [];
    const previous = messages.find((row) => row.senderId === actor.id && row.id === payload.id);
    if (previous) {
      const a = previous.recommendation, b = payload.recommendation;
      const sameBook = a?.kind === b?.kind && a?.sourceId === b?.sourceId && (b?.kind !== 'local' || (a.title === b.title && a.author === b.author));
      if (previous.text === payload.text && previous.image === payload.image && sameBook) return { message: chatMessage(previous) };
      return fail(res, 409, 'CHAT_ID_CONFLICT', '这条消息的标识已使用。');
    }
    const times = (chatSends.get(actor.id) ?? []).filter((time) => now - time < SEND_WINDOW);
    if (times.length >= CHAT_SEND_LIMIT) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil((times[0] + SEND_WINDOW - now) / 1000))));
      return fail(res, 429, 'RATE_LIMITED', '发送太频繁，请稍后重试。');
    }
    const rec = payload.recommendation;
    if (rec && rec.kind !== 'local') {
      const book = rec.kind === 'shelf' ? input.readingShelf?.get(rec.sourceId) : input.readingBooks?.owned(rec.sourceId);
      if (!book || (rec.kind === 'manuscript' && !book.volumes.length)) return fail(res, 404, 'RECOMMENDATION_UNAVAILABLE', '只能推荐已上架的书籍或自己的书稿。');
      Object.assign(rec, { title: book.title, author: book.author || '', ...(book.ownerKey ? { ownerKey: book.ownerKey } : {}) });
    }
    const message = { ...payload, senderId: actor.id, ts: now, read: false };
    const bytes = messageSize(message);
    let globalCount = 1, globalBytes = bytes, senderCount = 1, senderBytes = bytes, threadBytes = bytes;
    for (const [pair, current] of Object.entries(threads)) {
      if (pair === key && current.since !== since) continue;
      for (const row of current.messages) {
        const storedBytes = messageSize(row);
        globalCount++;
        globalBytes += storedBytes;
        if (row.senderId === actor.id) { senderCount++; senderBytes += storedBytes; }
        if (pair === key) threadBytes += storedBytes;
      }
    }
    if (messages.length >= CHAT_THREAD_LIMIT || threadBytes > CHAT_THREAD_BYTES ||
        senderCount > CHAT_SENDER_LIMIT || senderBytes > CHAT_SENDER_BYTES ||
        globalCount > CHAT_GLOBAL_LIMIT || globalBytes > CHAT_GLOBAL_BYTES) {
      return fail(res, 429, 'CHAT_STORAGE_LIMIT', '近期聊天容量已达上限，请等待旧消息到期后重试。');
    }
    const ordered = [...messages, message].sort((first, second) => first.ts - second.ts);
    try { commitChat({ ...threads, [key]: { since, messages: ordered } }); }
    catch { return chatUnavailable(res); }
    chatSends.set(actor.id, [...times, now]);
    return { message: chatMessage(message) };
  });

  // All graph mutations are synchronous and pairwise, so opposite-direction
  // sends cannot create crossed requests, and acceptance is always mutual.
  function updateGraph(storage, change) {
    storage.update(GRAPH_KEY, (graph) => {
      change(graph);
      return graph;
    }, {});
    graphRevision++;
  }

  function devicesFor(userId, now, accounts) {
    const devices = presence.get(userId);
    if (!devices) return null;
    for (const [key, beat] of devices) {
      if (beat.expiresAt <= now || (accounts && !accounts.isSessionActive(userId, beat.sessionId))) devices.delete(key);
    }
    if (devices.size) return devices;
    presence.delete(userId);
    return null;
  }

  const sweep = setInterval(() => {
    const now = Date.now();
    for (const userId of presence.keys()) devicesFor(userId, now);
    for (const [userId, times] of sends) if (now - times.at(-1) >= SEND_WINDOW) sends.delete(userId);
    for (const [userId, times] of chatSends) if (now - times.at(-1) >= SEND_WINDOW) chatSends.delete(userId);
    try { pruneChat(now); }
    catch { ctx.log?.('短期聊天存储定时清理失败，将重试。'); }
  }, 30_000);
  sweep.unref?.();

  function visiblePresence(userId, storage, accounts, now) {
    const preferences = preferencesFor(storage, userId);
    if (preferences.mode === 'invisible') return { status: 'offline' };
    const devices = devicesFor(userId, now, accounts);
    if (!devices) return { status: 'offline' };
    if (preferences.mode !== 'auto') return { status: preferences.mode };

    let selected;
    for (const beat of devices.values()) {
      if (!selected || ACTIVITY_RANK.get(beat.activity) > ACTIVITY_RANK.get(selected.activity) ||
          (beat.activity === selected.activity && beat.expiresAt >= selected.expiresAt)) selected = beat;
    }
    return {
      status: selected.activity,
      ...(preferences.shareTitle && selected.bookId && canShareBook(selected.activity) && { beat: selected })
    };
  }

  ctx.route('GET', '/overview', async ({ actor, accounts, sharedStorage, sessionId, res }) => {
    res.setHeader('Cache-Control', 'no-store');
    const overview = { friends: [], incoming: [], outgoing: [], preferences: { ...DEFAULT_PREFERENCES } };
    if (!accounts || !actor?.id) return { ...overview, available: false };
    const id = actor.id;
    if (disposed || !sessionId || !accounts.isSessionActive(id, sessionId)) {
      return fail(res, 401, 'UNAUTHORIZED', '登录会话已失效。');
    }
    const now = Date.now();
    let revision = graphRevision;
    let graph = graphFor(sharedStorage);
    const currentGraph = () => {
      if (revision !== graphRevision) {
        revision = graphRevision;
        graph = graphFor(sharedStorage);
      }
      return graph;
    };
    const checks = [];
    for (const [key, edge] of Object.entries(contacts(graph, id))) {
      const peerId = key.slice(2);
      if (!mutualInGraph(graph, id, peerId)) continue;
      if (!accounts.findById(peerId)) continue;
      const { beat } = visiblePresence(peerId, sharedStorage, accounts, now);
      if (beat) checks.push({ key, peerId, edge, beat });
    }

    // Resolve only explicitly shared titles. With the synchronous metadata
    // bridge, do not yield between the permission checks and the response.
    // If a host uses an async bridge, keep the number of reads in flight bounded.
    const titles = new Map();
    for (let i = 0; i < checks.length; i += 8) {
      if (disposed || !accounts.isSessionActive(id, sessionId)) break;
      const snapshot = currentGraph();
      const pending = [];
      for (const { key, peerId, edge, beat } of checks.slice(i, i + 8)) {
        if (!accounts.findById(peerId) || contact(snapshot, id, peerId)?.since !== edge.since ||
            visiblePresence(peerId, sharedStorage, accounts, Date.now()).beat !== beat) continue;
        const addTitle = (title) => {
          if (typeof title === 'string' && title.trim()) titles.set(key, { title, beat, since: edge.since });
        };
        try {
          const title = accounts.getBookTitle(peerId, beat.bookId);
          if (typeof title?.then === 'function') pending.push(Promise.resolve(title).then(addTitle, () => {}));
          else addTitle(title);
        } catch {
          // An inaccessible/unavailable title must not surface or take down the list.
        }
      }
      if (pending.length) await Promise.all(pending);
    }

    if (disposed || !accounts.isSessionActive(id, sessionId)) return fail(res, 401, 'UNAUTHORIZED', '登录会话已失效。');
    // A removal, privacy change, logout, book switch or TTL expiry during an
    // asynchronous lookup must not let an older presence snapshot escape.
    const finalGraph = currentGraph();
    const finalNow = Date.now();
    overview.preferences = preferencesFor(sharedStorage, id);
    for (const [key, edge] of Object.entries(contacts(finalGraph, id))) {
      if (!liveRelationship(edge, finalNow)) continue;
      const peer = accounts.findById(key.slice(2));
      if (!peer) continue;
      const item = profile(peer);
      if (edge.kind === 'friend') {
        if (!mutualInGraph(finalGraph, id, peer.id)) continue;
        const { status, beat } = visiblePresence(peer.id, sharedStorage, accounts, finalNow);
        const candidate = titles.get(key);
        overview.friends.push({ ...item, status,
          ...(beat && candidate?.beat === beat && candidate.since === edge.since && { title: candidate.title })
        });
      } else if (edge.kind === 'incoming' || edge.kind === 'outgoing') {
        overview[edge.kind].push(item);
      }
    }
    return overview;
  });

  ctx.route('POST', '/requests', ({ actor, accounts, sharedStorage, body, res }) => {
    if (!accounts || !actor?.id) return unavailable(res);
    const username = typeof body?.username === 'string' ? body.username.trim() : '';
    if (!USERNAME.test(username)) return validation(res, '请输入 3–24 位字母、数字或下划线组成的账号。');

    const now = Date.now();
    const times = (sends.get(actor.id) ?? []).filter((time) => now - time < SEND_WINDOW);
    if (times.length >= MAX_SENDS) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil((times[0] + SEND_WINDOW - now) / 1000))));
      return fail(res, 429, 'RATE_LIMITED', '好友申请过于频繁，请稍后重试。');
    }
    times.push(now);
    sends.set(actor.id, times);

    // The send response deliberately does not distinguish missing accounts,
    // existing requests or friendships, self requests, or a full recipient inbox.
    const peer = accounts.findByUsername(username);
    if (peer && peer.id !== actor.id) {
      const graph = graphFor(sharedStorage);
      const canSend = (current) => !liveRelationship(contact(current, actor.id, peer.id), now) &&
        count(current, actor.id, 'outgoing', now) < MAX_OUTGOING && count(current, peer.id, 'incoming', now) < MAX_INCOMING &&
        count(current, actor.id, 'friend', now) < MAX_FRIENDS && count(current, peer.id, 'friend', now) < MAX_FRIENDS;
      if (canSend(graph)) updateGraph(sharedStorage, (current) => {
        prunePending(current, actor.id, now);
        prunePending(current, peer.id, now);
        if (!canSend(current)) return;
        const expiresAt = now + REQUEST_TTL;
        setPair(current, actor.id, peer.id, { kind: 'outgoing', expiresAt }, { kind: 'incoming', expiresAt });
      });
    }
    return { ok: true };
  });

  ctx.route('POST', '/requests/:id', ({ actor, accounts, sharedStorage, params, body, res }) => {
    if (!accounts || !actor?.id) return unavailable(res);
    const peerId = params.id;
    const action = body?.action;
    if (!validId(peerId) || !ACTIONS.has(action)) return validation(res, '好友申请操作不合法。');

    const now = Date.now();
    const graph = graphFor(sharedStorage);
    const expected = action === 'cancel' ? 'outgoing' : 'incoming';
    const edge = contact(graph, actor.id, peerId);
    if (edge?.kind !== expected || !liveRelationship(edge, now) || (action === 'accept' && !accounts.findById(peerId))) {
      return fail(res, 404, 'NOT_FOUND', '找不到这条待处理的好友申请。');
    }
    if (action === 'accept' && (count(graph, actor.id, 'friend', now) >= MAX_FRIENDS || count(graph, peerId, 'friend', now) >= MAX_FRIENDS)) {
      return fail(res, 409, 'FRIEND_LIMIT', '好友数量已达上限，暂时无法接受这条申请。');
    }
    updateGraph(sharedStorage, (current) => {
      if (action === 'accept') {
        // A distinct marker detects a remove/re-add during an in-flight overview.
        const friendship = { kind: 'friend', since: `${now}-${Math.random().toString(36).slice(2)}` };
        setPair(current, actor.id, peerId, friendship, friendship);
      } else setPair(current, actor.id, peerId);
    });
    return { ok: true };
  });

  ctx.route('DELETE', '/friends/:id', ({ actor, accounts, sharedStorage, params, res }) => {
    if (!accounts || !actor?.id) return unavailable(res);
    if (!validId(params.id)) return validation(res, '好友标识不合法。');
    if (contact(graphFor(sharedStorage), actor.id, params.id)?.kind === 'friend') {
      updateGraph(sharedStorage, (current) => setPair(current, actor.id, params.id));
      const key = chatPair(actor.id, params.id);
      if (chatStorage && threads[key]) {
        const current = { ...threads };
        delete current[key];
        try { commitChat(current); }
        catch { ctx.log?.('删除好友后未能删除短期会话，历史不可再访问。'); }
      }
    }
    return { ok: true };
  });

  ctx.route('PUT', '/preferences', ({ actor, accounts, sharedStorage, body, res }) => {
    if (!accounts || !actor?.id) return unavailable(res);
    if (!MODES.has(body?.mode) || typeof body?.shareTitle !== 'boolean') return validation(res, '状态或书名共享设置不合法。');
    const preferences = { mode: body.mode, shareTitle: body.shareTitle };
    sharedStorage.set(preferenceKey(actor.id), preferences);
    // Discard stale book signals when privacy tightens; a new heartbeat is
    // required to advertise a title after returning to automatic sharing.
    if (preferences.mode !== 'auto' || !preferences.shareTitle) {
      for (const beat of presence.get(actor.id)?.values() ?? []) delete beat.bookId;
    }
    return { preferences };
  });

  ctx.route('POST', '/presence', ({ actor, accounts, sharedStorage, sessionId, body, res }) => {
    if (!accounts || !actor?.id) return unavailable(res);
    if (disposed || !sessionId || !accounts.isSessionActive(actor.id, sessionId)) {
      return fail(res, 401, 'UNAUTHORIZED', '登录会话已失效。');
    }
    const { device, activity, activeBookId } = body ?? {};
    if (!validId(device) || !ACTIVITY_RANK.has(activity) || (activeBookId != null && !validId(activeBookId))) {
      return validation(res, '设备标识、活动或书籍标识不合法。');
    }
    const now = Date.now();
    const devices = devicesFor(actor.id, now, accounts) ?? new Map();
    const key = `${sessionId}:${device}`;
    if (!devices.has(key) && devices.size >= MAX_DEVICES) {
      return fail(res, 429, 'DEVICE_LIMIT', '活动设备数量已达上限，请关闭不用的页面或稍后重试。');
    }
    const preferences = preferencesFor(sharedStorage, actor.id);
    const bookId = preferences.mode === 'auto' && preferences.shareTitle && canShareBook(activity) ? activeBookId : null;
    // Never store a book title, token or presence history on disk.
    const previous = devices.get(key);
    if (previous?.activity === activity && (previous.bookId ?? null) === (bookId ?? null)) {
      previous.expiresAt = now + HEARTBEAT_TTL;
    } else {
      devices.set(key, { sessionId, activity, bookId, expiresAt: now + HEARTBEAT_TTL });
    }
    presence.set(actor.id, devices);
    return { ok: true };
  });

  return () => {
    disposed = true;
    clearInterval(sweep);
    presence.clear();
    sends.clear();
    chatSends.clear();
    threads = {};
  };
}
