import fs from 'node:fs';
import path from 'node:path';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import { WebSocketServer, WebSocket } from 'ws';
import { randomInt } from 'node:crypto';
import { AppError, forbiddenError } from './errors.mjs';
import { SESSION_COOKIE } from './auth.mjs';
import { atomicWrite, safeUnlink } from './util.mjs';
import { seedYDocFromChapter, extractCanonicalFromDoc } from './richtext.mjs';

const MESSAGE_SYNC = 0;
const MESSAGE_AWARENESS = 1;
const COLORS = ['#b55335', '#34775f', '#4c6fa8', '#9a6b2f', '#7b5ea7', '#a04b5f', '#3b8585', '#8b6d4b'];

function parseCookies(header) {
  const result = {};
  for (const part of String(header || '').split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    try { result[key] = decodeURIComponent(value); } catch { result[key] = value; }
  }
  return result;
}

function rejectUpgrade(socket, status, message) {
  if (socket.destroyed) return;
  const reason = status === 401 ? 'Unauthorized' : status === 403 ? 'Forbidden' : status === 404 ? 'Not Found' : status === 503 ? 'Service Unavailable' : 'Bad Request';
  try {
    socket.write(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(message)}\r\n\r\n${message}`);
  } catch { /* socket 可能已关闭 */ }
  socket.destroy();
}

function readAwarenessIds(bytes) {
  try {
    const decoder = decoding.createDecoder(bytes);
    decoding.readVarUint(decoder); // messageAwareness
    const update = decoding.readVarUint8Array(decoder);
    const inner = decoding.createDecoder(update);
    const count = decoding.readVarUint(inner);
    const ids = [];
    for (let i = 0; i < count; i += 1) {
      ids.push(decoding.readVarUint(inner));
      decoding.readVarUint(inner); // clock
      decoding.readVarString(inner); // JSON state
    }
    return ids;
  } catch {
    return [];
  }
}

function userColor(user) {
  let hash = 0;
  for (const char of user.id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return COLORS[hash % COLORS.length];
}

function publicCollaborator(user, role) {
  return { id: user.id, username: user.username, displayName: user.displayName, role, color: userColor(user) };
}

/**
 * 自托管实时协作服务：ws `/collab?chapter=<id>`，使用 Yjs 增量同步与 Awareness。
 * 鉴权在 HTTP Upgrade 阶段完成；viewer 为只读连接，不能写入文档。
 */
export class CollabService {
  constructor({ store, auth, logger = console, emit = null, onFlush = null, debounceMs = 450, snapshotEveryMs = 30_000 }) {
    this.store = store;
    this.auth = auth;
    this.logger = logger;
    this.emit = emit;
    this.debounceMs = debounceMs;
    this.snapshotEveryMs = snapshotEveryMs;
    this.rooms = new Map();
    // 由 application 注入：提交到 core 的 canonical 章节存储并广播事件。
    this.onFlush = onFlush;
    this.enabled = true;
    this.closed = false;
    this.wss = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: 4 * 1024 * 1024 });
  }

  _collabPath(chapterId) { return path.join(this.store.collabDir, `${chapterId}.bin`); }

  _ensureRoom(chapter, user, role) {
    let room = this.rooms.get(chapter.id);
    if (room) return room;
    if (chapter.docType === 'rich') {
      // 文档类型不可在同一房间内中途切换；由 core 在转换时 reloadChapter。
    }
    const doc = new Y.Doc();
    doc.clientID = randomInt(1, 0x7fffffff);
    const statePath = this._collabPath(chapter.id);
    let loadedFromDisk = false;
    if (fs.existsSync(statePath)) {
      try {
        const saved = fs.readFileSync(statePath);
        if (saved.length) { Y.applyUpdate(doc, new Uint8Array(saved), 'load'); loadedFromDisk = true; }
      } catch (error) {
        this.logger?.warn?.(`[collab] 章节 ${chapter.id} 的协作缓存无法读取，将从正文重建：${error.message}`);
        // 重新建一份干净文档；章节 canonical 正文始终在 chapters/ 下，不会被破坏。
        doc.destroy();
        this.rooms.delete(chapter.id);
        return this._seedFreshRoom(chapter);
      }
    }
    if (!loadedFromDisk) {
      const fresh = seedYDocFromChapter(chapter, doc);
      const initial = Buffer.from(Y.encodeStateAsUpdate(fresh));
      atomicWrite(statePath, initial);
    }
    room = {
      chapterId: chapter.id, bookId: chapter.bookId, docType: chapter.docType,
      doc, awareness: new awarenessProtocol.Awareness(doc), conns: new Map(),
      dirty: false, flushing: null, timer: null, disposed: false,
      lastFlushAt: 0, pendingActors: new Set(), lastResult: null,
      persistedStateBase64: Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64')
    };
    room.doc.on('update', (update, origin) => this._onDocUpdate(room, update, origin));
    room.awareness.on('update', ({ added, updated, removed }, origin) => {
      if (origin === 'local-init') return;
      if (origin && origin.readyState === WebSocket.OPEN) {
        const conn = room.conns.get(origin);
        if (conn) for (const id of [...added, ...updated]) conn.clientIds.add(id);
      }
      const changed = [...added, ...updated, ...removed];
      if (!changed.length) return;
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
      encoding.writeVarUint8Array(encoder, awarenessProtocol.encodeAwarenessUpdate(room.awareness, changed));
      this._broadcast(room, origin, encoding.toUint8Array(encoder));
    });
    this.rooms.set(chapter.id, room);
    return room;
  }

  _seedFreshRoom(chapter) {
    // 仅在缓存损坏时使用：丢弃旧缓存并用 canonical 内容重新播种。
    safeUnlink(this._collabPath(chapter.id));
    return this._ensureRoom(chapter, { id: 'system' }, 'owner');
  }

  _broadcast(room, except, bytes) {
    for (const [ws, conn] of room.conns) {
      if (ws !== except && ws.readyState === WebSocket.OPEN && conn.joined) {
        if (!this._syncConn(room, ws, conn)) continue;
        try { ws.send(bytes); } catch { /* 单条发送失败不影响其他连接 */ }
      }
    }
  }

  _sendMeta(room, message) {
    const text = JSON.stringify(message);
    for (const [ws, conn] of room.conns) {
      if (ws.readyState === WebSocket.OPEN && conn.joined) {
        if (!this._syncConn(room, ws, conn)) continue;
        try { ws.send(text); } catch { /* ignore */ }
      }
    }
  }

  _onDocUpdate(room, update, origin) {
    if (room.disposed || origin === 'load' || origin === 'seed') return;
    let actorId = null;
    if (origin && room.conns.has(origin)) {
      const conn = room.conns.get(origin);
      if (!conn.canWrite || conn.revoked) return; // 只读或已撤销的连接发来的更新永不生效
      actorId = conn.user.id;
      conn.joined = true;
    }
    room.pendingActors.add(actorId);
    room.dirty = true;
    const encoder = encoding.createEncoder();
    // 外层消息类型与客户端的 onmessage 分发协议一致：先 SYNC，再是 Sync Update。
    encoding.writeVarUint(encoder, MESSAGE_SYNC);
    syncProtocol.writeUpdate(encoder, update);
    this._broadcast(room, origin, encoding.toUint8Array(encoder));
    this._scheduleFlush(room);
  }

  _scheduleFlush(room) {
    if (room.timer || room.disposed) return;
    const delay = room.lastFlushAt && Date.now() - room.lastFlushAt > this.snapshotEveryMs ? 0 : this.debounceMs;
    room.timer = setTimeout(() => {
      room.timer = null;
      this._flushRoom(room).catch((error) => this.logger?.error?.(`[collab] 保存章节 ${room.chapterId} 失败：${error.message}`));
    }, delay);
    room.timer.unref?.();
  }

  async _flushRoom(room) {
    if (room.flushing) return room.flushing;
    if (room.disposed) return null;
    room.timer && clearTimeout(room.timer);
    room.timer = null;
    if (!room.dirty) return room.lastResult;
    // Install the in-flight promise before a synchronous writer can throw.
    room.flushing = Promise.resolve().then(async () => {
      room.dirty = false;
      const actors = room.pendingActors;
      room.pendingActors = new Set();
      const actorId = actors.size === 1 ? actors.values().next().value : null;
      const yState = Buffer.from(Y.encodeStateAsUpdate(room.doc));
      const previousYState = room.persistedStateBase64;
      let result = null;
      try {
        if (this.onFlush) result = await this.onFlush({ chapterId: room.chapterId, doc: room.doc, yState, previousYState, actorId });
        const statePath = this._collabPath(room.chapterId);
        const currentOnDisk = fs.existsSync(statePath) ? fs.readFileSync(statePath) : null;
        if (!currentOnDisk || !currentOnDisk.equals(yState)) atomicWrite(statePath, yState);
        room.lastFlushAt = Date.now();
        room.lastResult = result;
        room.persistedStateBase64 = yState.toString('base64');
      } catch (error) {
        room.dirty = true;
        for (const actor of actors) room.pendingActors.add(actor);
        this.logger?.error?.(`[collab] 提交章节 ${room.chapterId} 失败：${error.message}`);
        if (!room.disposed && !room.timer) {
          room.timer = setTimeout(() => { room.timer = null; this._flushRoom(room).catch(() => {}); }, 2000);
          room.timer.unref?.();
        }
        throw error;
      } finally {
        room.flushing = null;
      }
      if (process.env.LING_COLLAB_DEBUG) {
        this.logger?.info?.('[collab-debug] flush', JSON.stringify({ changed: result?.changed, contentLength: result?.chapter?.content?.length ?? null, dirty: room.dirty }));
      }
      if (result?.changed && result?.chapter) {
        this._sendMeta(room, { type: 'chapter-committed', chapterId: room.chapterId, chapter: result.chapter });
      }
      if (room.dirty && !room.disposed) this._scheduleFlush(room);
      return result;
    });
    return room.flushing;
  }

  async flushChapter(chapterId) {
    const room = this.rooms.get(chapterId);
    if (!room) return null;
    // Wait for any older write, then cover edits queued since its snapshot.
    // A failed write must reject the caller, not acknowledge the previous result.
    if (room.flushing) await room.flushing;
    if (room.disposed) throw new Error('章节已关闭，无法确认保存');
    if (room.dirty || room.flushing) await this._flushRoom(room);
    return room.lastResult;
  }

  async flushAll() {
    const results = [];
    const failures = [];
    for (const room of [...this.rooms.values()]) {
      if (room.disposed) continue;
      try { results.push(await this.flushChapter(room.chapterId)); }
      catch (error) { failures.push(error); }
    }
    if (failures.length) throw new AggregateError(failures, `${failures.length} 个章节未能保存`);
    return results;
  }

  /** 返回完整 Yjs 状态（base64）：有活跃房间用其最新状态，否则读取落盘的协作状态。 */
  async exportState(chapterId) {
    const room = this.rooms.get(chapterId);
    if (!room) {
      const file = this._collabPath(chapterId);
      if (!fs.existsSync(file)) return null;
      return fs.readFileSync(file).toString('base64');
    }
    await this.flushChapter(chapterId).catch(() => null);
    return Buffer.from(Y.encodeStateAsUpdate(room.doc)).toString('base64');
  }

  /** 外部（REST / 转换 / 历史恢复）改写 canonical 章节后，让所有房间丢弃旧内存并重新同步。 */
  async reloadChapter(chapterId, reason = '章节已更新，请重新同步') {
    const room = this.rooms.get(chapterId);
    if (!room) return;
    if (room.timer) { clearTimeout(room.timer); room.timer = null; }
    room.disposed = true;
    room.dirty = false;
    if (room.flushing) await room.flushing.catch(() => {});
    this.rooms.delete(chapterId);
    for (const [ws, conn] of room.conns) {
      try { ws.close(4100, reason); } catch { /* ignore */ }
    }
    room.conns.clear();
    try { awarenessProtocol.removeAwarenessStates(room.awareness, [...room.awareness.getStates().keys()], null); } catch { /* ignore */ }
    room.awareness.destroy();
    room.doc.destroy();
  }

  async removeChapter(chapterId) {
    await this.reloadChapter(chapterId, '章节已被删除');
    safeUnlink(this._collabPath(chapterId));
  }

  /** 在升级阶段校验 Cookie 会话、同源 Origin、章节权限。 */
  _authorizeUpgrade(req, url) {
    if (this.closed) return { error: 503, message: '协作服务正在关闭' };
    const origin = req.headers.origin;
    if (origin) {
      let originHost = null;
      try { originHost = new URL(origin).host; } catch { originHost = null; }
      if (!originHost || originHost !== req.headers.host) return { error: 403, message: '跨站连接已被拒绝' };
    }
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[SESSION_COOKIE];
    const session = this.auth.resolveSession(token);
    if (!session) return { error: 401, message: '请先登录后再连接协作编辑' };
    const chapterId = url.searchParams.get('chapter') || '';
    if (!/^ch_[A-Za-z0-9-]+$/.test(chapterId)) return { error: 400, message: '缺少有效的章节编号' };
    let chapter;
    let role;
    try {
      chapter = this.store.getChapter(chapterId);
      role = this.store.getBookRole(chapter.bookId, session.user.id);
    } catch {
      return { error: 404, message: '没有找到这一章，或它已被删除' };
    }
    if (!role) return { error: 403, message: '你没有阅读这本书的权限' };
    // resolveSession 返回 { user, session }；长连接复核必须绑定这条会话的 id，
    // 否则 isSessionActive 会因缺少 sessionId 而否定所有连接。
    return { chapter, role, user: session.user, sessionId: session.session.id, canWrite: role === 'owner' || role === 'editor' };
  }

  handleUpgrade(req, socket, head) {
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch { rejectUpgrade(socket, 400, '请求地址不正确'); return; }
    if (url.pathname !== '/collab') { rejectUpgrade(socket, 404, '未找到该 WebSocket 端点'); return; }
    const access = this._authorizeUpgrade(req, url);
    if (access.error) { rejectUpgrade(socket, access.error, access.message); return; }
    this.wss.handleUpgrade(req, socket, head, (ws) => {
      this._onConnection(ws, req, access).catch((error) => {
        this.logger?.error?.(`[collab] 建立连接失败：${error.message}`);
        try { ws.close(1011, '协作房间初始化失败'); } catch { /* ignore */ }
      });
    });
  }

  async _onConnection(ws, req, access) {
    if (this.closed) { ws.close(1001, '服务正在关闭'); return; }
    const { chapter, role, user, sessionId, canWrite } = access;
    let room = this.rooms.get(chapter.id);
    if (!room) {
      // 重新读取章节，避免升级校验与建立房间之间发生文档类型转换。
      const latest = this.store.getChapter(chapter.id);
      room = this._ensureRoom(latest, user, role);
    }
    const conn = { user, role, sessionId, canWrite, clientIds: new Set(), joined: false, color: userColor(user), revoked: false };
    room.conns.set(ws, conn);
    ws.binaryType = 'nodebuffer';
    ws.on('message', (data, isBinary) => this._onMessage(room, ws, data, isBinary));
    ws.on('close', () => this._onLeave(room, ws));
    ws.on('error', () => { /* close 事件随后会做清理 */ });

    // 同步协议：先发 SyncStep1（我们的状态向量），再发房间现有在线状态。
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_SYNC);
    syncProtocol.writeSyncStep1(encoder, room.doc);
    ws.send(encoding.toUint8Array(encoder));
    const knownClients = [...room.awareness.getStates().keys()];
    if (knownClients.length) {
      const awEncoder = encoding.createEncoder();
      encoding.writeVarUint(awEncoder, MESSAGE_AWARENESS);
      encoding.writeVarUint8Array(awEncoder, awarenessProtocol.encodeAwarenessUpdate(room.awareness, knownClients));
      ws.send(encoding.toUint8Array(awEncoder));
    }
    // 服务端不伪造远端光标：等客户端用自己的 awareness 上报姓名/光标。
    conn.joined = true;
    this.emit?.('presence.joined', { chapterId: chapter.id, userId: user.id, displayName: user.displayName });
  }

  _onMessage(room, ws, data, isBinary) {
    if (room.disposed) return;
    const conn = room.conns.get(ws);
    if (!conn) return;
    // 每条消息都按最新会话与书籍角色复核，避免权限变更后旧连接仍能写入。
    if (!this._syncConn(room, ws, conn)) return;
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    if (!isBinary) {
      // 文本消息只承载保活与显式落盘请求，不参与文档同步。
      const text = bytes.length < 200 ? Buffer.from(bytes).toString('utf8') : '';
      if (text === 'ping' && ws.readyState === WebSocket.OPEN) ws.send('pong');
      if (text === 'flush') {
        const result = this.flushChapter(room.chapterId)
          .then(() => 'flushed')
          .catch((error) => {
            this.logger?.warn?.(`[collab] 显式落盘失败：${error.message}`);
            return 'flush-error';
          });
        // The legacy wire protocol has no request IDs. Return replies in order.
        conn.replies = Promise.resolve(conn.replies).then(() => result).then(reply => {
          if (ws.readyState === WebSocket.OPEN) ws.send(reply);
        }).catch(error => this.logger?.warn?.(error.message));
      }
      return;
    }
    let messageType;
    try {
      const peekDecoder = decoding.createDecoder(bytes);
      messageType = decoding.readVarUint(peekDecoder);
    } catch { return; }
    const encoder = encoding.createEncoder();
    const decoder = decoding.createDecoder(bytes);
    try {
      if (messageType === MESSAGE_SYNC) {
        decoding.readVarUint(decoder); // 跳过 messageYjsSync
        const probe = decoding.createDecoder(bytes);
        decoding.readVarUint(probe);
        const syncType = decoding.readVarUint(probe);
        // viewer 只允许 SyncStep1（询问），不允许发送 Step2 或 Update。
        if (!conn.canWrite && syncType !== syncProtocol.messageYjsSyncStep1) return;
        if (conn.canWrite) conn.joined = true;
        encoding.writeVarUint(encoder, MESSAGE_SYNC);
        syncProtocol.readSyncMessage(decoder, encoder, room.doc, ws);
        if (encoding.length(encoder) > 1 && ws.readyState === WebSocket.OPEN) ws.send(encoding.toUint8Array(encoder));
      } else if (messageType === MESSAGE_AWARENESS) {
        decoding.readVarUint(decoder); // 跳过 messageAwareness，读取其后的状态更新负载
        const update = decoding.readVarUint8Array(decoder);
        // 防止客户端伪造其他连接的 clientID 清除在线状态：只接受该连接首次声明的 ID 或已有 ID。
        const ids = readAwarenessIds(bytes);
        for (const id of ids) {
          if (!conn.clientIds.size || conn.clientIds.has(id)) conn.clientIds.add(id);
        }
        awarenessProtocol.applyAwarenessUpdate(room.awareness, update, ws);
      }
    } catch (error) {
      this.logger?.warn?.(`[collab] 忽略无效的协作消息：${error.message}${process.env.LING_COLLAB_DEBUG ? `\n${error.stack}` : ''}`);
    }
  }

  _onLeave(room, ws) {
    const conn = room.conns.get(ws);
    if (!conn) return;
    room.conns.delete(ws);
    if (room.disposed) return;
    this._removePresence(room, conn);
    this.emit?.('presence.left', { chapterId: room.chapterId, userId: conn.user.id, displayName: conn.user.displayName });
    if (room.dirty && !room.timer) this._scheduleFlush(room);
  }

  _removePresence(room, conn) {
    if (!conn.clientIds.size) return;
    const ids = [...conn.clientIds];
    conn.clientIds.clear();
    try { awarenessProtocol.removeAwarenessStates(room.awareness, ids, null); } catch { /* ignore */ }
  }

  /**
   * 复核一条连接的会话、账号状态和书籍角色；失效时关闭，降级为只读时立即撤销写权限。
   * 返回该连接是否仍有权处于此房间。
   */
  _syncConn(room, ws, conn) {
    if (room.disposed || conn.revoked) return false;
    let sessionActive = false;
    let role = null;
    try {
      sessionActive = this.auth.isSessionActive(conn.user.id, conn.sessionId);
      if (sessionActive) {
        const chapter = this.store.getChapter(room.chapterId);
        if (chapter && chapter.bookId === room.bookId) role = this.store.getBookRole(room.bookId, conn.user.id);
      }
    } catch { sessionActive = false; role = null; }
    if (!sessionActive) {
      this._revokeConnection(room, ws, conn, 4401, '登录状态已失效，请重新登录');
      return false;
    }
    if (!role) {
      this._revokeConnection(room, ws, conn, 4403, '你已无权访问这本书');
      return false;
    }
    const nextCanWrite = role === 'owner' || role === 'editor';
    if (conn.canWrite && !nextCanWrite) {
      // 原本有写权限的连接被降为只读：不能只是悄悄忽略后续更新，否则客户端会把
      // 未获接受的本地编辑继续留在 Y.Doc 中，未来恢复权限时产生无法合并的分叉。
      // 4404 让客户端放弃旧文档并重新打开章节，以服务端权威内容进入只读模式。
      this._revokeConnection(room, ws, conn, 4404, '你的权限已改为只读，请重新打开章节');
      return false;
    }
    conn.role = role;
    conn.canWrite = nextCanWrite;
    return true;
  }

  _revokeConnection(room, ws, conn, code, reason) {
    if (conn.revoked) return;
    conn.revoked = true;
    conn.canWrite = false;
    this._removePresence(room, conn);
    try { ws.close(code, reason); } catch { /* 可能已经断开 */ }
    // 不回应关闭握手的客户端不能无限保留旧连接。
    const timer = setTimeout(() => {
      if (room.conns.get(ws) === conn) {
        try { ws.terminate?.(); } catch { /* ignore */ }
        this._onLeave(room, ws);
      }
    }, 1000);
    timer.unref?.();
  }

  /**
   * 成员角色、成员名单或会话发生变化后调用：立即同步所有当前连接。
   * 可按书籍过滤，省略 bookId 表示重新校验全部房间（如退出全部设备、停用账号）。
   */
  syncAuthorization(bookId = null) {
    const stats = { checked: 0, revoked: 0, changed: 0 };
    for (const room of this.rooms.values()) {
      if (room.disposed || (bookId && room.bookId !== bookId)) continue;
      for (const [ws, conn] of room.conns) {
        if (conn.revoked) continue;
        stats.checked += 1;
        const beforeRole = conn.role;
        const beforeCanWrite = conn.canWrite;
        if (!this._syncConn(room, ws, conn)) { stats.revoked += 1; continue; }
        if (beforeRole !== conn.role || beforeCanWrite !== conn.canWrite) stats.changed += 1;
      }
    }
    return stats;
  }

  /** 供测试与调试使用的只读摘要。 */
  getRoomInfo(chapterId) {
    const room = this.rooms.get(chapterId);
    if (!room) return null;
    return {
      chapterId, docType: room.docType, dirty: room.dirty,
      connections: [...room.conns.values()].filter((conn) => !conn.revoked).map((conn) => publicCollaborator(conn.user, conn.role)),
      awareness: [...room.awareness.getStates().entries()].map(([clientId, state]) => ({ clientId, state }))
    };
  }

  async close() {
    if (this.closed) return;
    this.closed = true;
    try { await this.flushAll(); }
    catch (error) { this.closed = false; throw error; }
    for (const room of this.rooms.values()) {
      room.disposed = true;
      if (room.timer) clearTimeout(room.timer);
      for (const ws of room.conns.keys()) { try { ws.close(1001, '服务正在关闭'); } catch { /* ignore */ } }
      room.conns.clear();
      try { room.awareness.destroy(); } catch { /* ignore */ }
      try { room.doc.destroy(); } catch { /* ignore */ }
    }
    this.rooms.clear();
    try { this.wss.close(); } catch { /* ignore */ }
  }
}

/**
 * 将房间的 Y.Doc 派生为 canonical 章节状态（供 core 提交保存）。
 * 返回 {content, html, docType}，并按需生成 Markdown 版本用于导出/转换。
 */
export function deriveChapterBodyFromDoc(doc, docType) {
  return extractCanonicalFromDoc(doc, docType);
}
