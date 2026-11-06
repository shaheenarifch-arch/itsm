import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { appendFile } from 'node:fs/promises';
import { join } from 'node:path';

export const COOKIE_NAME = 'itsm_session';
export const ADMIN = 'Administrator';
export const ELEVATE_MINUTES = 30;
/** Stand-in role while an admin is not elevated: counts as an agent, not as an admin. */
export const ADMIN_IDLE = 'Administrator (not elevated)';
const idleRoles = (base) => [...base.filter((r) => r !== ADMIN), ADMIN_IDLE];

/**
 * Admins sign in WITHOUT their admin role ("elevate role" turns it on for 30 minutes).
 * baseRoles keeps the full set; roles is what every permission check sees.
 */
export function withElevationGate(user, gate) {
  const base = user.roles ?? [];
  if (!gate || !base.includes(ADMIN)) return { ...user, baseRoles: base, canElevate: base.includes(ADMIN) };
  return { ...user, baseRoles: base, roles: idleRoles(base), canElevate: true, elevatedUntil: null };
}
export function elevate(user) {
  user.roles = [...user.baseRoles];
  user.elevatedUntil = Date.now() + ELEVATE_MINUTES * 60_000;
}
export function dropElevation(user) {
  const base = user.baseRoles ?? user.roles ?? [];
  user.roles = base.includes(ADMIN) ? idleRoles(base) : base;
  user.elevatedUntil = null;
}

/** Server-side sessions; the cookie carries `id.signature` only. */
export class SessionStore {
  /** @param {{secret:string,ttlSeconds:number}} opts */
  constructor({ secret, ttlSeconds }) {
    this.secret = secret;
    this.ttlMs = ttlSeconds * 1000;
    this.sessions = new Map();
    this.timer = setInterval(() => this.sweep(), 60_000);
    this.timer.unref();
  }

  sign(id) {
    return createHmac('sha256', this.secret).update(id).digest('base64url');
  }

  create(user) {
    const id = randomBytes(24).toString('base64url');
    this.sessions.set(id, { user, expires: Date.now() + this.ttlMs });
    return `${id}.${this.sign(id)}`;
  }

  /** @returns {{id:string,user:object}|null} */
  verify(token) {
    if (typeof token !== 'string') return null;
    const [id, sig] = token.split('.');
    if (!id || !sig) return null;
    const a = Buffer.from(sig);
    const b = Buffer.from(this.sign(id));
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    const s = this.sessions.get(id);
    if (!s) return null;
    if (s.expires < Date.now()) {
      this.sessions.delete(id);
      return null;
    }
    // An elevated admin role lapses on its own: drop back to the base roles.
    if (s.user.elevatedUntil && s.user.elevatedUntil < Date.now()) dropElevation(s.user);
    return { id, user: s.user };
  }

  /** Replace the user on a live session (impersonation). Keeps the original for the way back. */
  swapUser(id, user, original) {
    const s = this.sessions.get(id);
    if (!s) return false;
    s.user = user;
    if (original !== undefined) s.original = original;
    return true;
  }

  original(id) { return this.sessions.get(id)?.original ?? null; }

  clearOriginal(id) { const s = this.sessions.get(id); if (s) delete s.original; }

  destroy(token) {
    const s = this.verify(token);
    if (s) this.sessions.delete(s.id);
  }

  sweep() {
    const now = Date.now();
    for (const [id, s] of this.sessions) if (s.expires < now) this.sessions.delete(id);
  }

  close() {
    clearInterval(this.timer);
  }
}

/** Fixed-window attempt limiter keyed by string. */
export class RateLimiter {
  constructor({ max, windowSeconds }) {
    this.max = max;
    this.windowMs = windowSeconds * 1000;
    this.hits = new Map();
  }

  /** @returns {number} seconds until allowed again, or 0 if allowed */
  blockedFor(key) {
    const h = this.hits.get(key);
    if (!h || h.reset <= Date.now()) return 0;
    return h.count >= this.max ? Math.ceil((h.reset - Date.now()) / 1000) : 0;
  }

  fail(key) {
    const now = Date.now();
    const h = this.hits.get(key);
    if (!h || h.reset <= now) this.hits.set(key, { count: 1, reset: now + this.windowMs });
    else h.count += 1;
    if (this.hits.size > 10_000) for (const [k, v] of this.hits) if (v.reset <= now) this.hits.delete(k);
  }

  clear(key) {
    this.hits.delete(key);
  }
}

/** Append-only JSON-lines audit log (logins, failures, logouts). Never records passwords. */
export class AuditLog {
  /** @param {string} dir @param {string} [name] */
  constructor(dir, name = 'auth.jsonl') {
    this.file = join(dir, name);
    this.chain = Promise.resolve();
    try {
      mkdirSync(dir, { recursive: true });
    } catch (e) {
      console.error(`audit log dir unavailable: ${e.message}`);
    }
  }

  write(event, fields) {
    const line = `${JSON.stringify({ ts: new Date().toISOString(), event, ...fields })}\n`;
    this.chain = this.chain
      .then(() => appendFile(this.file, line, { mode: 0o640 }))
      .catch((e) => console.error(`audit log write failed: ${e.message}`));
    return this.chain;
  }

  flush() {
    return this.chain;
  }
}
