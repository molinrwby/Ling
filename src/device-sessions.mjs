import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { publicUser, SESSION_TTL_MS } from './auth.mjs';
import { notFoundError, unauthorizedError } from './errors.mjs';

// A host-only credential, never a renderer/localStorage value or a general API session.
export const DEVICE_COOKIE = '__Host-ling_device';
export const DEVICE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_ACCOUNTS = 12;
const digest = value => createHash('sha256').update(value).digest('hex');
const credential = () => randomBytes(32).toString('base64url');
const validToken = token => typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token);
const freshId = () => `ses_${randomUUID()}`;

/**
 * Keep device grants in AuthService's existing revocation domain. A dormant row
 * has neither an API token hash nor its old live-session ID. Existing logout,
 * kick-out, password reset and disable logic invalidate grants by deleting rows.
 * No device credential is accepted by normal authenticated API routes.
 */
export class DeviceSessions {
  constructor(auth, { now = Date.now } = {}) {
    this.auth = auth;
    this.now = now;
  }

  _current(rows, token, now) {
    if (!validToken(token)) return null;
    const hash = digest(token);
    const row = rows.find(item => item.tokenHash === hash);
    if (!row || !(Date.parse(row.expiresAt) > now)) return null;
    const user = this.auth.findUserById(row.userId);
    return user && !user.disabled ? row : null;
  }

  _grant(row, now) {
    if (!row.deviceHash || !(Date.parse(row.deviceExpiresAt) > now) || !(Date.parse(row.expiresAt) > now)) return null;
    const user = this.auth.findUserById(row.userId);
    return user && !user.disabled && typeof user.passwordHash === 'string' && row.devicePasswordProof === digest(user.passwordHash) ? user : null;
  }

  _device(rows, deviceToken, current, now) {
    if (!validToken(deviceToken)) return null;
    const hash = digest(deviceToken);
    if (current && current.deviceHash !== hash) return null;
    return rows.some(row => row.deviceHash === hash && this._grant(row, now)) ? hash : null;
  }

  _save(rows) {
    const previous = this.auth.auth.sessions;
    this.auth.auth.sessions = rows;
    try { this.auth._persistAuth(); }
    catch (error) { this.auth.auth.sessions = previous; throw error; }
  }

  _deactivate(rows, deviceHash, current, keep, now) {
    return rows.flatMap(row => {
      if (row === keep || (row !== current && (!deviceHash || row.deviceHash !== deviceHash || !row.tokenHash))) return [row];
      // Preserve only valid grants on this exact device; copied/unrelated API
      // tokens do not create usable device grants or retain an active session.
      if (!deviceHash || row.deviceHash !== deviceHash || !this._grant(row, now)) return [];
      const { tokenHash: _removed, ...rest } = row;
      return [{ ...rest, id: freshId(), expiresAt: row.deviceExpiresAt }];
    });
  }

  _rotate(rows, active, previousHash, now) {
    const token = credential();
    const deviceHash = digest(token);
    let expiry = 0;
    const updated = rows.map(row => {
      if (row !== active && (!previousHash || row.deviceHash !== previousHash)) return row;
      if (this._grant(row, now)) expiry = Math.max(expiry, Date.parse(row.deviceExpiresAt));
      return { ...row, deviceHash };
    });
    this._save(updated);
    return { deviceToken: expiry ? token : null, deviceExpiresAt: expiry ? new Date(expiry).toISOString() : null };
  }

  list(deviceToken, currentToken) {
    const rows = this.auth.auth.sessions;
    const now = this.now();
    const current = this._current(rows, currentToken, now);
    const hash = this._device(rows, deviceToken, current, now);
    if (!hash) return [];
    const accounts = new Map();
    for (const row of rows) {
      if (row.deviceHash !== hash) continue;
      const user = this._grant(row, now);
      if (user && (!accounts.has(user.id) || row === current)) {
        accounts.set(user.id, { id: user.id, username: user.username, displayName: user.displayName, current: row === current });
      }
    }
    return [...accounts.values()].sort((a, b) => Number(b.current) - Number(a.current) || a.username.localeCompare(b.username));
  }

  /** Enroll only a session just created by password authentication. */
  attach(login, { deviceToken, currentToken, remember = false } = {}) {
    const rows = this.auth.auth.sessions;
    const now = this.now();
    const active = this._current(rows, login.token, now);
    if (!active || active.userId !== login.user.id) throw unauthorizedError();
    const current = this._current(rows, currentToken, now);
    const previousHash = this._device(rows, deviceToken, current, now);
    let next = this._deactivate(rows, previousHash, current, active, now);
    if (previousHash) next = next.filter(row => row === active || row.deviceHash !== previousHash || row.userId !== active.userId);
    if (!remember && !previousHash) {
      if (next.length !== rows.length) this._save(next);
      return { ...login, deviceToken: null, deviceExpiresAt: null };
    }
    const attached = remember ? {
      ...active,
      deviceHash: previousHash || 'pending',
      deviceExpiresAt: new Date(now + DEVICE_TTL_MS).toISOString(),
      devicePasswordProof: digest(this.auth.findUserById(active.userId).passwordHash)
    } : active;
    next = next.map(row => row === active ? attached : row);
    if (remember && previousHash) {
      const grants = next.filter(row => row !== attached && row.deviceHash === previousHash && this._grant(row, now));
      grants.sort((a, b) => Date.parse(b.deviceExpiresAt) - Date.parse(a.deviceExpiresAt));
      const excess = new Set(grants.slice(MAX_ACCOUNTS - 1));
      next = next.filter(row => !excess.has(row));
    }
    return { ...login, ...this._rotate(next, attached, previousHash, now) };
  }

  switch(deviceToken, currentToken, accountId, { userAgent, ip } = {}) {
    const rows = this.auth.auth.sessions;
    const now = this.now();
    const current = this._current(rows, currentToken, now);
    const hash = this._device(rows, deviceToken, current, now);
    if (!hash) throw unauthorizedError('请在此设备重新登录');
    const target = rows.find(row => row.deviceHash === hash && row.userId === accountId && this._grant(row, now));
    if (!target) throw notFoundError('此设备没有该账号的有效登录记录');
    const user = this._grant(target, now);
    const token = credential();
    const expiresAt = new Date(now + SESSION_TTL_MS).toISOString();
    const active = {
      ...target, id: freshId(), tokenHash: digest(token), expiresAt, lastSeenAt: new Date(now).toISOString(),
      ...(userAgent !== undefined ? { userAgent: String(userAgent || '').slice(0, 200) } : {}),
      ...(ip !== undefined ? { ip: String(ip || '').slice(0, 80) } : {})
    };
    const next = this._deactivate(rows, hash, current, target, now).map(row => row === target ? active : row);
    return { token, expiresAt, user: publicUser(user), ...this._rotate(next, active, hash, now) };
  }

  forget(deviceToken, currentToken, accountId) {
    const rows = this.auth.auth.sessions;
    const now = this.now();
    const current = this._current(rows, currentToken, now);
    const hash = this._device(rows, deviceToken, current, now);
    if (!hash) throw unauthorizedError('请在此设备重新登录');
    const target = rows.find(row => row.deviceHash === hash && row.userId === accountId && this._grant(row, now));
    if (!target) throw notFoundError('此设备没有该账号的有效登录记录');
    const next = rows.flatMap(row => {
      if (row.deviceHash !== hash || row.userId !== accountId) return [row];
      if (row !== current) return [];
      const { deviceExpiresAt: _deadline, devicePasswordProof: _proof, ...active } = row;
      return [active];
    });
    this._save(next);
    return { ok: true, current: target === current };
  }
}
