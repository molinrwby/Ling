import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { hashPassword } from './auth.mjs';
import { AppError, forbiddenError, notFoundError, rateLimitError, validationError } from './errors.mjs';

const REQUEST_TTL_MS = 24 * 60 * 60 * 1000;
const APPROVAL_TTL_MS = 30 * 60 * 1000;
const WINDOW_MS = 15 * 60 * 1000;
const MAX_REQUESTS = 2_000;
const MAX_KEYS = 4_000;
const MAX_CODE_FAILURES = 5;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CREDENTIAL = /^[A-Za-z0-9_-]{43}$/;
const USERNAME = /^[A-Za-z0-9_]{3,24}$/;
const SCOPES = new Map([
  ['owner', ['steward', 'admin', 'member']],
  ['steward', ['admin', 'member']],
  ['admin', ['member']]
]);
const RESETTABLE_ROLES = SCOPES.get('owner');

const digest = (value) => createHash('sha256').update(value).digest('hex');
const iso = (value) => new Date(value).toISOString();
const credentialKey = (value) => typeof value === 'string' && CREDENTIAL.test(value) ? digest(value) : null;
const codeKey = (id, code) => digest(`${id}:${code}`);
const unusable = () => new AppError('PASSWORD_RESET_UNAVAILABLE', '这项重置申请不可用，请检查申请是否已获批准或已过期', { status: 400 });
const ipKey = (ip) => typeof ip === 'string' && ip ? ip.toLowerCase().replace(/^::ffff:/, '').slice(0, 80) : 'unknown';
const versionOf = (user) => user.passwordResetVersion ?? 0;

function newCode() {
  return Array.from(randomBytes(8), (byte) => CODE_ALPHABET[byte & 31]).join('');
}

function canReview(actor, target) {
  return Boolean(actor && target && !actor.disabled && !target.disabled && actor.id !== target.id
    && SCOPES.get(actor.role)?.includes(target.role));
}

export class PasswordResetService {
  constructor({ auth, now = Date.now, passwordHasher = hashPassword }) {
    this.auth = auth;
    this.now = now;
    this.passwordHasher = passwordHasher;
    this.rows = [];
    this.windows = new Map();
    this.expiredWindowsAt = 0;
    this.completing = new Set();
  }

  // Recovery credentials must not be resurrected by restarting or restoring a backup.
  // Keep throttles intact across a live restore; stale in-flight completions recheck row identity.
  invalidateAll() { this.rows = []; }

  _take(keys, now) {
    if (now >= this.expiredWindowsAt) {
      for (const [key, bucket] of this.windows) if (now >= bucket.until) this.windows.delete(key);
      this.expiredWindowsAt = now + 60_000;
    }
    const reject = (until) => { throw rateLimitError('密码重置操作过于频繁，请稍后再试', Math.max(1, Math.ceil((until - now) / 1_000))); };
    let newKeys = 0;
    for (const [key, max] of keys) {
      const bucket = this.windows.get(key);
      if (!bucket || now >= bucket.until) {
        if (!bucket) newKeys++;
      } else if (bucket.count >= max) reject(bucket.until);
    }
    if (this.windows.size + newKeys > MAX_KEYS) reject(now + 60_000);
    for (const [key] of keys) {
      const bucket = this.windows.get(key);
      if (bucket && now < bucket.until) bucket.count++;
      else this.windows.set(key, { count: 1, until: now + WINDOW_MS });
    }
  }

  _target(row) {
    const user = row.userId && this.auth.findUserById(row.userId);
    return user && !user.disabled && RESETTABLE_ROLES.includes(user.role) && user.role === row.role
      && versionOf(user) === row.resetVersion && typeof user.passwordHash === 'string'
      && digest(user.passwordHash) === row.passwordFingerprint ? user : null;
  }

  _reviewer(actor) {
    const current = actor?.id && this.auth.findUserById(actor.id);
    if (!current || current.disabled || !SCOPES.has(current.role)) throw forbiddenError('只有有权管理该账号的人员可以处理密码重置');
    return current;
  }

  _approved(row, target, now) {
    const approver = row.approvedBy && this.auth.findUserById(row.approvedBy);
    return Boolean(row.status === 'approved' && now < row.approvalExpiresAt
      && approver && versionOf(approver) === row.approverVersion && canReview(approver, target));
  }

  _findCredential(value, now) {
    const key = credentialKey(value);
    return key && this.rows.find((row) => row.credentialHash === key && now < row.expiresAt);
  }

  _reviewRow(actor, id, now) {
    const current = this._reviewer(actor);
    const row = this.rows.find((item) => item.id === id && now < item.expiresAt && item.status !== 'rejected');
    const target = row && this._target(row);
    if (!canReview(current, target)) throw notFoundError('没有可处理的密码重置申请');
    return { current, row, target };
  }

  _listed(row, target) {
    return {
      id: row.id, userId: target.id, username: target.username, displayName: target.displayName, role: target.role,
      status: row.status, createdAt: iso(row.createdAt), expiresAt: iso(row.approvalExpiresAt ?? row.expiresAt),
      approvedAt: row.approvedAt === undefined ? null : iso(row.approvedAt)
    };
  }

  request(input, { ip } = {}) {
    const username = input?.username;
    const now = this.now();
    const name = typeof username === 'string' && username.length <= 64 ? username.trim().toLowerCase() : '';
    const validName = USERNAME.test(name);
    this._take([['request:all', 300], [`request:ip:${ipKey(ip)}`, 30], [`request:name:${validName ? name : '<invalid>'}`, 8]], now);
    const rows = this.rows.filter((row) => now < row.expiresAt);
    if (rows.length >= MAX_REQUESTS) {
      const expires = Math.min(...rows.map((row) => row.expiresAt));
      throw rateLimitError('密码重置申请过多，请稍后再试', Math.max(1, Math.ceil((expires - now) / 1_000)));
    }
    const user = validName && this.auth.auth.users.find((item) => item.username.toLowerCase() === name);
    const target = user && !user.disabled && RESETTABLE_ROLES.includes(user.role) && typeof user.passwordHash === 'string' ? user : null;
    const id = `rst_${randomUUID()}`;
    const credential = randomBytes(32).toString('base64url');
    const verificationCode = newCode();
    const expiresAt = now + REQUEST_TTL_MS;
    // Decoys are retained and expire like real applications; the approval list has no decoys.
    const row = {
      id, userId: target?.id ?? null, role: target?.role ?? null, resetVersion: target ? versionOf(target) : null,
      passwordFingerprint: digest(target?.passwordHash ?? credential),
      credentialHash: digest(credential), verificationCodeHash: codeKey(id, verificationCode),
      status: 'pending', createdAt: now, expiresAt, codeFailures: 0
    };
    this.rows = [...rows, row];
    return { id, credential, verificationCode, status: 'pending', expiresAt: iso(expiresAt) };
  }

  status(input, { ip } = {}) {
    const credential = input?.credential;
    const now = this.now();
    this._take([[`status:ip:${ipKey(ip)}`, 600]], now);
    const row = this._findCredential(credential, now);
    if (!row) return { status: 'unavailable', expiresAt: null };
    if (row.status !== 'approved') return { status: 'pending', expiresAt: iso(row.expiresAt) };
    if (!this._approved(row, this._target(row), now)) return { status: 'unavailable', expiresAt: null };
    return { status: 'approved', expiresAt: iso(row.approvalExpiresAt) };
  }

  list(actor) {
    const current = this._reviewer(actor);
    const now = this.now();
    return this.rows.filter((row) => now < row.expiresAt && row.status !== 'rejected')
      .flatMap((row) => {
        const target = this._target(row);
        return canReview(current, target) && (row.status === 'pending' || this._approved(row, target, now))
          ? [this._listed(row, target)] : [];
      }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  approve(actor, id, input) {
    const { verificationCode, identityVerified } = input ?? {};
    const now = this.now();
    const { current, row, target } = this._reviewRow(actor, id, now);
    if (row.status !== 'pending' || row.codeFailures >= MAX_CODE_FAILURES) throw unusable();
    if (identityVerified !== true) throw validationError('请先通过独立可信渠道核实本人，再输入由本人读出的核对码');
    this._take([[`approve:actor:${current.id}`, 60]], now);
    const code = typeof verificationCode === 'string' && verificationCode.length <= 16
      ? verificationCode.trim().toUpperCase().replace(/-/g, '') : '';
    if (!timingSafeEqual(Buffer.from(codeKey(id, code), 'hex'), Buffer.from(row.verificationCodeHash, 'hex'))) {
      row.codeFailures++;
      throw new AppError('PASSWORD_RESET_CODE_MISMATCH', '核对码不匹配，请向已核实的申请人重新确认', { status: 400 });
    }
    const approved = { ...row, status: 'approved', approvedBy: current.id, approverVersion: versionOf(current), approvedAt: now,
      approvalExpiresAt: Math.min(row.expiresAt, now + APPROVAL_TTL_MS) };
    this.rows = this.rows.map((item) => item === row ? approved : item);
    return this._listed(approved, target);
  }

  reject(actor, id) {
    const now = this.now();
    const { row, current } = this._reviewRow(actor, id, now);
    this.rows = this.rows.map((item) => item === row
      ? { ...row, status: 'rejected', rejectedBy: current.id, rejectedAt: now } : item);
    return { ok: true };
  }

  async complete(input, { ip } = {}) {
    const { credential, newPassword } = input ?? {};
    const now = this.now();
    this._take([[`complete:ip:${ipKey(ip)}`, 50]], now);
    const row = this._findCredential(credential, now);
    const target = row?.status === 'approved' && this._target(row);
    if (!target || !this._approved(row, target, now) || this.completing.has(target.id)) throw unusable();
    if (typeof newPassword !== 'string' || newPassword.length < 8 || newPassword.length > 128) {
      throw validationError('新密码长度需为 8–128 位');
    }
    this.completing.add(target.id);
    try {
      const updatedHash = await this.passwordHasher(newPassword);
      // No await from the recheck through commit. Approval, account, password, sessions and
      // credential consumption all refer to the current state, not an earlier async snapshot.
      const finishedAt = this.now();
      const currentRow = this._findCredential(credential, finishedAt);
      const current = currentRow === row && this._target(row);
      if (!current || !this._approved(row, current, finishedAt)) throw unusable();
      const state = this.auth.auth;
      const previous = { hash: current.passwordHash, updatedAt: current.updatedAt, sessions: state.sessions };
      current.passwordHash = updatedHash;
      current.updatedAt = iso(finishedAt);
      state.sessions = state.sessions.filter((session) => session.userId !== current.id);
      try {
        this.auth._persistAuth();
      } catch (error) {
        current.passwordHash = previous.hash;
        if (previous.updatedAt === undefined) delete current.updatedAt;
        else current.updatedAt = previous.updatedAt;
        state.sessions = previous.sessions;
        throw error;
      }
      // Consume the completed request only after durable password/session commit; sibling
      // credentials can never complete due to the changed password fingerprint.
      this.rows = this.rows.filter((item) => item !== row);
      return { ok: true };
    } finally {
      this.completing.delete(target.id);
    }
  }
}
