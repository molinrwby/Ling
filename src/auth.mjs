import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { AppError, conflictError, forbiddenError, notFoundError, rateLimitError, unauthorizedError, validationError } from './errors.mjs';
import { atomicWriteJson, clone, nowIso, readJson } from './util.mjs';

const scryptAsync = promisify(scryptCallback);
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };
export const SESSION_COOKIE = 'ling_session';
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 10 * 60 * 1000;
const LOGIN_MAX_FAILURES = 10;
const USERNAME_RE = /^[A-Za-z0-9_]{3,24}$/;
const HASH_RE = /^scrypt\$\d+\$\d+\$\d+\$[0-9a-f]+\$[0-9a-f]+$/;
export const ROLES = ['owner', 'steward', 'admin', 'member'];

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function normalizeIp(ip) {
  const text = String(ip || 'unknown');
  return text.startsWith('::ffff:') ? text.slice(7) : text;
}

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const derived = await scryptAsync(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, maxmem: 64 * 1024 * 1024 });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('hex')}$${Buffer.from(derived).toString('hex')}`;
}

async function verifyPassword(password, encoded) {
  if (typeof encoded !== 'string' || !HASH_RE.test(encoded)) return false;
  const [, nRaw, rRaw, pRaw, saltHex, hashHex] = encoded.split('$');
  try {
    const expected = Buffer.from(hashHex, 'hex');
    const derived = await scryptAsync(password, Buffer.from(saltHex, 'hex'), expected.length, {
      N: Number(nRaw), r: Number(rRaw), p: Number(pRaw), maxmem: 64 * 1024 * 1024
    });
    const actual = Buffer.from(derived);
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

function publicUser(user) {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    role: user.role,
    disabled: Boolean(user.disabled),
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt || null,
    preferences: user.preferences && typeof user.preferences === 'object' && !Array.isArray(user.preferences) ? clone(user.preferences) : {}
  };
}

function publicSession(session, currentDigest) {
  return {
    id: session.id,
    createdAt: session.createdAt || null,
    lastSeenAt: session.lastSeenAt || session.createdAt || null,
    expiresAt: session.expiresAt || null,
    current: Boolean(currentDigest && session.tokenHash === currentDigest),
    device: String(session.userAgent || '').slice(0, 200),
    ip: String(session.ip || '').slice(0, 80)
  };
}

function inviteStatus(invite) {
  if (invite.revokedAt) return 'revoked';
  if (Date.parse(invite.expiresAt) <= Date.now()) return 'expired';
  if ((invite.uses || 0) >= invite.maxUses) return 'used';
  return 'active';
}

function publicInvite(invite) {
  return {
    id: invite.id,
    role: invite.role,
    roleLabel: invite.role === 'admin' ? '管理员' : '成员',
    maxUses: invite.maxUses,
    uses: invite.uses || 0,
    expiresAt: invite.expiresAt,
    createdAt: invite.createdAt,
    createdBy: invite.createdBy,
    revokedAt: invite.revokedAt || null,
    status: inviteStatus(invite)
  };
}

/**
 * 本地优先的账号、邀请码、会话与权限服务。不依赖任何外部认证平台。
 */
export class AuthService {
  constructor({ dataDir, store = null, logger = console }) {
    this.dataDir = path.resolve(dataDir);
    this.store = store;
    this.logger = logger;
    this.authPath = path.join(this.dataDir, 'auth.json');
    this.settingsPath = path.join(this.dataDir, 'app-settings.json');
    this.auth = null;
    this.settings = { allowRegistration: false, registrationApplicationsOpen: false };
    this.loginAttempts = new Map();
  }

  init() {
    this.auth = readJson(this.authPath, '账号', { version: 1, users: [], invites: [], sessions: [], registrationRequests: [] });
    if (!this.auth || typeof this.auth !== 'object') throw new Error('账号数据文件格式不正确。');
    if (this.auth.version !== 1) throw new Error(`不支持的账号数据版本：${String(this.auth.version)}`);
    for (const key of ['users', 'invites', 'sessions', 'registrationRequests']) if (!Array.isArray(this.auth[key])) this.auth[key] = [];
    const before = this.auth.sessions.length;
    const now = Date.now();
    this.auth.sessions = this.auth.sessions.filter((session) => Date.parse(session.expiresAt) > now && this.auth.users.some((user) => user.id === session.userId));
    if (!fs.existsSync(this.authPath)) atomicWriteJson(this.authPath, this.auth);
    else if (before !== this.auth.sessions.length) this._persistAuth();

    this.settings = readJson(this.settingsPath, '应用设置', { allowRegistration: false, registrationApplicationsOpen: false });
    if (!this.settings || typeof this.settings !== 'object') this.settings = { allowRegistration: false };
    if (typeof this.settings.allowRegistration !== 'boolean') this.settings.allowRegistration = false;
    if (typeof this.settings.registrationApplicationsOpen !== 'boolean') this.settings.registrationApplicationsOpen = false;
    if (!fs.existsSync(this.settingsPath)) atomicWriteJson(this.settingsPath, this.settings);
    return this;
  }

  _persistAuth() { atomicWriteJson(this.authPath, this.auth); }
  _persistSettings() { atomicWriteJson(this.settingsPath, this.settings); }

  _activeOwners() { return this.auth.users.filter((user) => user.role === 'owner' && !user.disabled); }
  hasUsers() { return this.auth.users.length > 0; }

  getBootstrap() {
    return {
      needsSetup: this.auth.users.length === 0,
      registrationOpen: this.settings.allowRegistration,
      totalUsers: this.auth.users.length
    };
  }

  findUserById(id) { return this.auth.users.find((user) => user.id === id) || null; }

  _findInviteByCode(code) {
    if (typeof code !== 'string' || code.length < 6 || code.length > 80) return null;
    const digest = sha256(code.trim());
    return this.auth.invites.find((invite) => invite.codeHash === digest) || null;
  }

  _validateInvite(code) {
    const invite = this._findInviteByCode(code);
    if (!invite) throw new AppError('INVITE_INVALID', '邀请码无效，请向书主或管理员确认', { status: 400 });
    const status = inviteStatus(invite);
    if (status !== 'active') {
      const message = status === 'expired' ? '邀请码已过期' : status === 'revoked' ? '邀请码已被撤销' : '邀请码已经被使用完';
      throw new AppError('INVITE_UNAVAILABLE', message, { status: 400 });
    }
    return invite;
  }

  _validateRegistrationInput(input) {
    const username = typeof input.username === 'string' ? input.username.trim() : '';
    if (!USERNAME_RE.test(username)) throw validationError('用户名需为 3–24 位字母、数字或下划线');
    const displayName = typeof input.displayName === 'string' && input.displayName.trim()
      ? input.displayName.trim()
      : username;
    if (displayName.length > 30) throw validationError('显示名称不能超过 30 个字符');
    const password = input.password;
    if (typeof password !== 'string' || password.length < 8 || password.length > 128) throw validationError('密码长度需为 8–128 位');
    return { username, displayName, password };
  }

  async register(input = {}, { ip = null } = {}) {
    const { username, displayName, password } = this._validateRegistrationInput(input);
    const code = typeof input.inviteCode === 'string' ? input.inviteCode.trim() : '';
    const isFirstBoot = this.auth.users.length === 0;
    const usernameKey = username.toLowerCase();
    if (this.auth.users.some((user) => user.username.toLowerCase() === usernameKey)) throw new AppError('USERNAME_TAKEN', '这个用户名已经有人使用', { status: 409 });

    const validateDirectRegistration = () => {
      if (!this.hasUsers()) return null;
      if (code) return this._validateInvite(code);
      if (this.settings.registrationApplicationsOpen) throw forbiddenError('无邀请码注册需提交审批申请，请重新提交');
      if (!this.settings.allowRegistration) throw forbiddenError('本站不开放自由注册，请使用邀请码');
      return null;
    };
    if (!isFirstBoot) validateDirectRegistration();

    const passwordHash = await hashPassword(password);

    // await 期间可能有并发注册：重新检查首个用户、重名与邀请码余量，避免超卖邀请码。
    const invite = validateDirectRegistration();
    if (this.auth.users.some((user) => user.username.toLowerCase() === usernameKey)) throw new AppError('USERNAME_TAKEN', '这个用户名已经有人使用', { status: 409 });

    const timestamp = nowIso();
    const user = {
      id: `usr_${randomUUID()}`,
      username, displayName, passwordHash,
      role: this.auth.users.length === 0 ? 'owner' : invite?.role === 'admin' ? 'admin' : 'member',
      disabled: false,
      createdAt: timestamp,
      updatedAt: timestamp
    };
    this.auth.users.push(user);
    if (invite) {
      invite.uses = (invite.uses || 0) + 1;
      invite.usedBy = [...(invite.usedBy || []), user.id];
      invite.lastUsedAt = timestamp;
    }
    this._persistAuth();
    if (user.role === 'owner' && this.store) this.store.claimLegacyBooks(user.id);
    this.logger?.info?.(`[翎] 新账号 ${user.username} 已注册（${user.role}）`);
    return publicUser(user);
  }

  async login(input = {}, { ip = null, userAgent = '' } = {}) {
    const username = typeof input.username === 'string' ? input.username.trim() : '';
    const password = typeof input.password === 'string' ? input.password : '';
    const ipKey = normalizeIp(ip);
    const attemptKey = `${ipKey}|${username.toLowerCase()}`;
    const now = Date.now();
    const recent = (this.loginAttempts.get(attemptKey) || []).filter((time) => now - time < LOGIN_WINDOW_MS);
    if (recent.length >= LOGIN_MAX_FAILURES) {
      const retryAfterSeconds = Math.max(1, Math.ceil((LOGIN_WINDOW_MS - (now - recent[0])) / 1000));
      throw rateLimitError('登录尝试过于频繁，请稍后再试', retryAfterSeconds);
    }
    const user = this.auth.users.find((item) => item.username.toLowerCase() === username.toLowerCase());
    const passwordHashAtStart = user?.passwordHash;
    let valid = false;
    if (user && !user.disabled && username && password) valid = await verifyPassword(password, user.passwordHash);
    else await verifyPassword(password || 'invalid-password', 'scrypt$16384$8$1$00$00'); // 让不存在的账号也耗时，降低枚举风险
    if (!valid || !user || this.findUserById(user.id) !== user || user.disabled || user.passwordHash !== passwordHashAtStart) {
      recent.push(now);
      this.loginAttempts.set(attemptKey, recent);
      throw new AppError('INVALID_CREDENTIALS', '用户名或密码不正确', { status: 401 });
    }
    this.loginAttempts.delete(attemptKey);
    const token = randomBytes(32).toString('base64url');
    const createdAt = nowIso();
    const expiresAt = new Date(now + SESSION_TTL_MS).toISOString();
    const session = {
      id: `ses_${randomUUID()}`,
      tokenHash: sha256(token),
      userId: user.id,
      createdAt, expiresAt, lastSeenAt: createdAt,
      userAgent: String(userAgent || '').slice(0, 200),
      ip: ipKey
    };
    this.auth.sessions.push(session);
    // 防止异常情况下会话无限增长。
    if (this.auth.sessions.length > 5000) this.auth.sessions = this.auth.sessions.slice(-5000);
    user.lastLoginAt = createdAt;
    this._persistAuth();
    return { token, expiresAt, user: publicUser(user) };
  }

  resolveSession(token) {
    if (typeof token !== 'string' || token.length < 20) return null;
    const digest = sha256(token);
    const session = this.auth.sessions.find((item) => item.tokenHash === digest);
    if (!session) return null;
    const now = Date.now();
    if (Date.parse(session.expiresAt) <= now) {
      this.auth.sessions = this.auth.sessions.filter((item) => item !== session);
      this._persistAuth();
      return null;
    }
    const user = this.findUserById(session.userId);
    if (!user || user.disabled) return null;
    let dirty = false;
    if (now - Date.parse(session.lastSeenAt || 0) > 60_000) {
      session.lastSeenAt = new Date(now).toISOString();
      dirty = true;
    }
    if (Date.parse(session.expiresAt) - now < SESSION_TTL_MS - 24 * 60 * 60 * 1000) {
      session.expiresAt = new Date(now + SESSION_TTL_MS).toISOString();
      dirty = true;
    }
    if (dirty) this._persistAuth();
    return { user, session };
  }

  /**
   * 只读地判断会话是否仍然有效，不滑动续期、不修改存储。
   * 供已建立的长连接（SSE / WebSocket）在每次收发前复核权限使用。
   */
  isSessionActive(userId, sessionId) {
    if (!userId || !sessionId) return false;
    const session = this.auth.sessions.find((item) => item.id === sessionId && item.userId === userId);
    if (!session || Date.parse(session.expiresAt) <= Date.now()) return false;
    const user = this.auth.users.find((item) => item.id === userId);
    return Boolean(user && !user.disabled);
  }

  logout(token) {
    if (typeof token !== 'string' || !token) return { ok: true };
    const digest = sha256(token);
    const before = this.auth.sessions.length;
    this.auth.sessions = this.auth.sessions.filter((session) => session.tokenHash !== digest);
    if (before !== this.auth.sessions.length) this._persistAuth();
    return { ok: true };
  }

  logoutAll(userId) {
    const before = this.auth.sessions.length;
    this.auth.sessions = this.auth.sessions.filter((session) => session.userId !== userId);
    if (before !== this.auth.sessions.length) this._persistAuth();
    return { ok: true };
  }

  listSessions(userId, currentToken = null) {
    const currentDigest = currentToken ? sha256(currentToken) : null;
    const now = Date.now();
    return this.auth.sessions
      .filter((session) => session.userId === userId && Date.parse(session.expiresAt) > now)
      .sort((a, b) => Number(Boolean(currentDigest && b.tokenHash === currentDigest)) - Number(Boolean(currentDigest && a.tokenHash === currentDigest))
        || String(b.lastSeenAt || b.createdAt || '').localeCompare(String(a.lastSeenAt || a.createdAt || '')))
      .map((session) => publicSession(session, currentDigest));
  }

  revokeSession(userId, sessionId, currentToken = null) {
    const target = this.auth.sessions.find((session) => session.id === sessionId && session.userId === userId);
    if (!target) throw notFoundError('没有找到这条登录记录，可能已经退出');
    const current = Boolean(currentToken && target.tokenHash === sha256(currentToken));
    this.auth.sessions = this.auth.sessions.filter((session) => session !== target);
    this._persistAuth();
    return { ok: true, revoked: 1, current };
  }

  revokeOtherSessions(userId, currentToken = null) {
    const keep = currentToken ? sha256(currentToken) : null;
    const before = this.auth.sessions.length;
    this.auth.sessions = this.auth.sessions.filter((session) => session.userId !== userId || (keep && session.tokenHash === keep));
    const revoked = before - this.auth.sessions.length;
    if (revoked > 0) this._persistAuth();
    return { ok: true, revoked };
  }

  async changePassword(userId, input = {}, currentToken = null) {
    const user = this.findUserById(userId);
    if (!user) throw unauthorizedError();
    const currentPassword = typeof input.currentPassword === 'string' ? input.currentPassword : '';
    const newPassword = typeof input.newPassword === 'string' ? input.newPassword : '';
    if (!(await verifyPassword(currentPassword, user.passwordHash))) throw new AppError('INVALID_CREDENTIALS', '当前密码不正确', { status: 400 });
    if (newPassword.length < 8 || newPassword.length > 128) throw validationError('新密码长度需为 8–128 位');
    if (newPassword === currentPassword) throw validationError('新密码不能与当前密码相同');
    const passwordHashAtStart = user.passwordHash;
    const newHash = await hashPassword(newPassword);
    if (user.passwordHash !== passwordHashAtStart) throw new AppError('CONCURRENT_UPDATE', '账号状态已变化，请重试', { status: 409 });
    user.passwordHash = newHash;
    user.updatedAt = nowIso();
    const currentDigest = currentToken ? sha256(currentToken) : null;
    this.auth.sessions = this.auth.sessions.filter((session) => session.userId !== userId || (currentDigest && session.tokenHash === currentDigest));
    this._persistAuth();
    return { ok: true };
  }

  listUsers() { return this.auth.users.map(publicUser); }

  getPreferences(userId) {
    const user = this.auth.users.find((item) => item.id === userId);
    if (!user) throw notFoundError('没有找到这个用户');
    return user.preferences && typeof user.preferences === 'object' && !Array.isArray(user.preferences) ? clone(user.preferences) : {};
  }

  setPreferences(userId, value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw validationError('界面偏好必须是一个对象');
    if (JSON.stringify(value).length > 32768) throw validationError('界面偏好数据过大');
    const user = this.auth.users.find((item) => item.id === userId);
    if (!user) throw notFoundError('没有找到这个用户');
    user.preferences = clone(value);
    this._persistAuth();
    return clone(user.preferences);
  }

  _requireAdmin(actor) {
    if (!actor || !['owner', 'admin', 'steward'].includes(actor.role)) throw forbiddenError('只有管理员可以管理成员与邀请');
  }

  _requireOwner(actor) { if (!actor || !['owner', 'steward'].includes(actor.role)) throw forbiddenError('只有书房主人或主理可以执行此操作'); }

  listRegistrationRequests(actor) { this._requireAdmin(actor); return this.auth.registrationRequests.filter((r) => r.status === 'pending').map(publicRegistrationRequest); }

  async createRegistrationRequest(input = {}, { ip = null } = {}) {
    if (!this.settings.registrationApplicationsOpen) throw forbiddenError('注册申请未开放');
    const data = this._validateRegistrationInput(input);
    const address = normalizeIp(ip);
    const validate = () => {
      if (!this.settings.registrationApplicationsOpen) throw forbiddenError('注册申请未开放');
      if (this.auth.users.some((u) => u.username.toLowerCase() === data.username.toLowerCase())) throw new AppError('USERNAME_TAKEN', '这个用户名已经有人使用', { status: 409 });
      const pending = this.auth.registrationRequests.filter((r) => r.status === 'pending');
      if (pending.some((r) => r.username.toLowerCase() === data.username.toLowerCase())) throw new AppError('APPLICATION_EXISTS', '该用户名已有待审核申请', { status: 409 });
      if (pending.length >= 200 || pending.filter((r) => r.ip === address && Date.parse(r.createdAt) > Date.now() - 3600000).length >= 10) throw new AppError('REGISTRATION_LIMIT', '申请过多，请稍后再试', { status: 429 });
    };
    validate();
    const passwordHash = await hashPassword(data.password);
    validate();
    const request = { id: `rqa_${randomUUID()}`, username: data.username, displayName: data.displayName, passwordHash, status: 'pending', createdAt: nowIso(), ip: address };
    this.auth.registrationRequests.push(request); this._persistAuth();
    return publicRegistrationRequest(request);
  }

  decideRegistrationRequest(actor, id, decision) {
    this._requireAdmin(actor); const request = this.auth.registrationRequests.find((r) => r.id === id);
    if (!request) throw notFoundError('没有找到这条注册申请');
    if (request.status !== 'pending') throw conflictError('该申请已经处理');
    if (!['approve', 'reject'].includes(decision)) throw validationError('decision 必须是 approve 或 reject');
    if (decision === 'approve' && this.auth.users.some((u) => u.username.toLowerCase() === request.username.toLowerCase())) throw conflictError('用户名已被占用，请拒绝此申请');
    request.status = decision === 'approve' ? 'approved' : 'rejected'; request.decidedAt = nowIso(); request.decidedBy = actor.id;
    if (decision === 'approve') { const user = { id: `usr_${randomUUID()}`, username: request.username, displayName: request.displayName, passwordHash: request.passwordHash, role: 'member', disabled: false, createdAt: request.createdAt, updatedAt: nowIso() }; this.auth.users.push(user); request.userId = user.id; }
    this.auth.registrationRequests = this.auth.registrationRequests.filter((r) => r !== request);
    this._persistAuth(); return publicRegistrationRequest(request);
  }

  setRegistrationApplicationsOpen(actor, open) { this._requireOwner(actor); if (typeof open !== 'boolean') throw validationError('open 必须是布尔值'); this.settings.registrationApplicationsOpen = open; this._persistSettings(); return { registrationApplicationsOpen: open }; }

  _activeAdminCount() {
    return this.auth.users.filter((user) => (user.role === 'owner' || user.role === 'admin') && !user.disabled).length;
  }

  updateUser(actor, targetId, patch = {}) {
    this._requireAdmin(actor);
    const target = this.findUserById(targetId);
    if (!target) throw notFoundError('没有找到这个用户');
    if (actor.role !== 'owner' && (actor.role !== 'steward' || actor.id === target.id || ['owner', 'steward'].includes(target.role))) throw forbiddenError('没有权限修改此账号');
    const roleChanged = patch.role !== undefined && patch.role !== target.role;
    const disabledChanged = patch.disabled !== undefined && Boolean(patch.disabled) !== Boolean(target.disabled);
    if (patch.role !== undefined) {
      if (!ROLES.includes(patch.role)) throw validationError('无效的书房角色');
      if (actor.role !== 'owner') {
        if (target.id === actor.id || ['owner', 'steward'].includes(target.role) || patch.role === 'owner' || patch.role === 'steward') throw forbiddenError('只有书主可以调整书主或主理身份');
      }
      if (target.role === 'owner' && patch.role !== 'owner' && this._activeOwners().length <= 1) throw conflictError('至少要保留一位书主');
      if (target.id === actor.id && patch.role !== 'owner') throw conflictError('不能降低自己的书主身份');
      target.role = patch.role;
    }
    if (patch.displayName !== undefined) {
      if (typeof patch.displayName !== 'string' || !patch.displayName.trim() || patch.displayName.trim().length > 30) throw validationError('显示名称长度需为 1–30 个字符');
      target.displayName = patch.displayName.trim();
    }
    if (patch.disabled !== undefined) {
      if (typeof patch.disabled !== 'boolean') throw validationError('disabled 必须是布尔值');
      if (patch.disabled && target.id === actor.id) throw conflictError('不能禁用自己的账号');
      if (patch.disabled) {
        if (target.role === 'owner' && this._activeOwners().length <= 1) throw conflictError('至少要保留一位可用的书主');
        if ((target.role === 'owner' || target.role === 'admin') && this._activeAdminCount() <= 1) throw conflictError('至少要保留一位可用的管理员');
      }
      if (patch.disabled && !target.disabled) {
        target.disabled = true;
        this.auth.sessions = this.auth.sessions.filter((session) => session.userId !== target.id);
      } else if (!patch.disabled) {
        target.disabled = false;
      }
    }
    target.updatedAt = nowIso();
    if (roleChanged || disabledChanged) target.passwordResetVersion = (target.passwordResetVersion || 0) + 1;
    this._persistAuth();
    return publicUser(target);
  }

  _requireDisabledManagedAccount(actor, targetId, action) {
    const manager = actor?.id && this.findUserById(actor.id);
    if (!manager || manager.disabled) throw forbiddenError('没有权限管理账号');
    this._requireOwner(manager);
    const target = this.findUserById(targetId);
    if (!target) throw notFoundError('没有找到这个用户');
    if (manager.id === target.id) throw conflictError(`不能${action}自己的账号`);
    if (target.role === 'owner' || (target.role === 'steward' && manager.role !== 'owner')) {
      throw forbiddenError(`没有权限${action}此账号`);
    }
    if (!target.disabled) throw conflictError(`请先停用该用户再${action}`);
    return { manager, target };
  }

  _canReceiveDisposedBooks(manager, sourceId, recipient) {
    return Boolean(recipient && !recipient.disabled && recipient.id !== sourceId && recipient.id !== manager.id && (
      manager.role === 'owner' || ['admin', 'member'].includes(recipient.role)
    ));
  }

  listBookDisposition(actor, sourceId) {
    const { manager, target } = this._requireDisabledManagedAccount(actor, sourceId, '处置');
    return {
      books: this.store.listBooksForDisposition(target.id),
      recipients: this.auth.users.filter(user => this._canReceiveDisposedBooks(manager, target.id, user)).map(publicUser)
    };
  }

  transferBookDisposition(actor, sourceId, input) {
    const { manager, target } = this._requireDisabledManagedAccount(actor, sourceId, '处置');
    const recipient = typeof input.targetUserId === 'string' ? this.findUserById(input.targetUserId) : null;
    if (!this._canReceiveDisposedBooks(manager, target.id, recipient)) throw validationError('请选择有权管理的可用账号作为新书主');
    const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
    if (!reason || reason.length > 160 || /[\x00-\x1f\x7f]/.test(reason)) throw validationError('处置原因需为 1–160 个字符的单行文字');
    const all = input.all === true;
    const ids = input.bookIds;
    if ((input.all !== undefined && input.all !== true && input.all !== false)
      || (all ? ids !== undefined : (!Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== 'string' || !/^bk_[\w-]{1,120}$/.test(id)) || new Set(ids).size !== ids.length))) {
      throw validationError('请选择要转让的书稿，或明确选择全部转让');
    }
    return { ...this.store.transferBooksForDisposition(target.id, recipient.id, all ? null : ids), reason };
  }

  deleteUser(actor, targetId) {
    const { target } = this._requireDisabledManagedAccount(actor, targetId, '删除');
    const ownedCount = this.store?.listBooksForDisposition(target.id).length || 0;
    if (ownedCount) {
      throw conflictError(`该用户仍拥有 ${ownedCount} 本书稿（含回收站），请先通过“处置书稿”转让书主`);
    }

    // 书稿、协作者和历史记录按用户 ID 保留；删除账号不会转让书稿或影响审计历史。
    // 普通会话和设备记住的登录授权都保存在 sessions 中，一起持久化清理。
    const previous = this.auth;
    this.auth = {
      ...previous,
      users: previous.users.filter((user) => user !== target),
      sessions: previous.sessions.filter((session) => session.userId !== target.id)
    };
    try { this._persistAuth(); }
    catch (error) { this.auth = previous; throw error; }
    return { ok: true };
  }

  createInvite(actor, input = {}) {
    this._requireAdmin(actor);
    const role = input.role === undefined ? 'member' : input.role;
    if (!['member', 'admin'].includes(role)) throw validationError('邀请角色只能是 member 或 admin');
    if (role === 'admin') this._requireOwner(actor);
    const maxUses = input.maxUses === undefined ? 1 : input.maxUses;
    if (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 100) throw validationError('可使用次数需为 1–100 的整数');
    const expiresInHours = input.expiresInHours === undefined ? 24 * 7 : input.expiresInHours;
    if (typeof expiresInHours !== 'number' || !Number.isFinite(expiresInHours) || expiresInHours < 0.1 || expiresInHours > 24 * 365) throw validationError('有效期需在 0.1 小时到 1 年之间');
    const rawCode = randomBytes(9).toString('base64url');
    const createdAt = nowIso();
    const invite = {
      id: `inv_${randomUUID()}`,
      codeHash: sha256(rawCode),
      role, maxUses, uses: 0,
      createdBy: actor.id,
      creatorName: actor.displayName,
      createdAt,
      expiresAt: new Date(Date.now() + Math.round(expiresInHours * 3600 * 1000)).toISOString(),
      revokedAt: null,
      usedBy: []
    };
    this.auth.invites.push(invite);
    this._persistAuth();
    return { ...publicInvite(invite), code: rawCode };
  }

  listInvites() {
    this.auth.invites.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    return this.auth.invites.map(publicInvite);
  }

  revokeInvite(actor, inviteId) {
    this._requireAdmin(actor);
    const invite = this.auth.invites.find((item) => item.id === inviteId);
    if (!invite) throw notFoundError('没有找到这个邀请');
    if (!invite.revokedAt) invite.revokedAt = nowIso();
    this._persistAuth();
    return publicInvite(invite);
  }

  setRegistrationOpen(actor, open) {
    this._requireOwner(actor);
    if (typeof open !== 'boolean') throw validationError('allowRegistration 必须是布尔值');
    this.settings.allowRegistration = open;
    this._persistSettings();
    return { allowRegistration: open };
  }
}

function publicRegistrationRequest({ id, username, displayName, status, createdAt, decidedAt, userId }) {
  return { id, username, displayName, status, createdAt, decidedAt, userId };
}

export { publicUser };
