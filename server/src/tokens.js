// Personal access tokens (PATs) and MCP settings. Persisted as JSON in ITSM_DATA_DIR.
// Only the SHA-256 hash of a token is stored; the plain token is returned once, at creation.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { HttpError } from './errors.js';

export const TOKEN_PREFIX = 'itsm_pat_';
export const SCOPES = ['read', 'write'];
export const MAX_ACTIVE_PER_USER = 10;
export const MAX_DAYS = 90;
export const DEFAULT_DAYS = 30;

const sha = (t) => createHash('sha256').update(t).digest('hex');

/** Role helpers. The back end has no per-user rights, so ITSM decides here. */
export const isAdmin = (user) => (user.roles ?? []).includes('Administrator');
export const isAgent = (user) => (user.roles ?? []).some((r) => !/^portal/i.test(r));
export const canWrite = (user) => (user.roles ?? []).some((r) => !/^portal|read.?only|viewer/i.test(r));

export class TokenStore {
  /** @param {string} dir */
  constructor(dir) {
    this.file = join(dir, 'mcp-state.json');
    this.state = { enabled: true, tokens: [] };
    try {
      mkdirSync(dir, { recursive: true });
      if (existsSync(this.file)) this.state = { enabled: true, tokens: [], ...JSON.parse(readFileSync(this.file, 'utf8')) };
    } catch (e) {
      console.error(`mcp state unavailable: ${e.message}`);
    }
    this.byHash = new Map(this.state.tokens.map((t) => [t.hash, t]));
  }

  persist() {
    try {
      const tmp = `${this.file}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.state), { mode: 0o600 });
      renameSync(tmp, this.file);
    } catch (e) {
      console.error(`mcp state write failed: ${e.message}`);
    }
  }

  get enabled() { return this.state.enabled; }

  setEnabled(v) {
    this.state.enabled = !!v;
    this.persist();
  }

  isActive(t, now = Date.now()) {
    return !t.revokedAt && Date.parse(t.expiresAt) > now;
  }

  /** @returns {{token:string, meta:object}} the plain token is only available here */
  create(user, { name, scope, expiresInDays }) {
    if (typeof name !== 'string' || !name.trim() || name.length > 80) throw new HttpError(400, 'validation_failed', 'name is required (max 80 chars)');
    if (!SCOPES.includes(scope)) throw new HttpError(400, 'validation_failed', `scope must be one of ${SCOPES.join(', ')}`);
    const days = expiresInDays ?? DEFAULT_DAYS;
    if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS) throw new HttpError(400, 'validation_failed', `expiresInDays must be 1-${MAX_DAYS}`);
    if (scope === 'write' && !canWrite(user)) throw new HttpError(403, 'forbidden', 'Your role cannot create write tokens');
    const active = this.state.tokens.filter((t) => t.login === user.login && this.isActive(t)).length;
    if (active >= MAX_ACTIVE_PER_USER) throw new HttpError(409, 'too_many_tokens', `Revoke an old token first (max ${MAX_ACTIVE_PER_USER} active)`);
    const token = TOKEN_PREFIX + randomBytes(32).toString('base64url');
    const now = new Date();
    const rec = {
      id: randomUUID(), hash: sha(token), hint: token.slice(-4), name: name.trim(), scope, login: user.login,
      user: { login: user.login, name: user.name, email: user.email, contactId: user.contactId ?? null, roles: user.roles ?? [] },
      createdAt: now.toISOString(), expiresAt: new Date(now.getTime() + days * 86400_000).toISOString(),
      revokedAt: null, lastUsedAt: null, lastClient: null,
    };
    this.state.tokens.push(rec);
    this.byHash.set(rec.hash, rec);
    this.persist();
    return { token, meta: this.publicMeta(rec) };
  }

  /** Resolve a bearer token. Returns the record or null (unknown, expired, revoked). */
  verify(token) {
    if (typeof token !== 'string' || !token.startsWith(TOKEN_PREFIX) || token.length > 200) return null;
    const rec = this.byHash.get(sha(token));
    return rec && this.isActive(rec) ? rec : null;
  }

  touch(rec, client) {
    rec.lastUsedAt = new Date().toISOString();
    if (client) rec.lastClient = client;
  }

  publicMeta(t, withOwner = false) {
    return {
      id: t.id, name: t.name, scope: t.scope, hint: `…${t.hint}`, createdAt: t.createdAt, expiresAt: t.expiresAt,
      lastUsedAt: t.lastUsedAt, lastClient: t.lastClient, status: t.revokedAt ? 'revoked' : this.isActive(t) ? 'active' : 'expired',
      ...(withOwner ? { owner: t.login } : {}),
    };
  }

  list(login) {
    return this.state.tokens.filter((t) => t.login === login).map((t) => this.publicMeta(t));
  }

  listAll() {
    return this.state.tokens.map((t) => this.publicMeta(t, true));
  }

  /** @param {string} id @param {string|null} owner null = any owner (admin) */
  revoke(id, owner) {
    const t = this.state.tokens.find((x) => x.id === id && (owner === null || x.login === owner));
    if (!t) throw new HttpError(404, 'not_found', 'Not found');
    if (!t.revokedAt) t.revokedAt = new Date().toISOString();
    this.persist();
    return t;
  }

  clients() {
    const out = new Map();
    for (const t of this.state.tokens) {
      if (!t.lastClient) continue;
      const c = out.get(t.lastClient) ?? { client: t.lastClient, tokens: 0, lastUsedAt: null };
      c.tokens += 1;
      if (!c.lastUsedAt || (t.lastUsedAt && t.lastUsedAt > c.lastUsedAt)) c.lastUsedAt = t.lastUsedAt;
      out.set(t.lastClient, c);
    }
    return [...out.values()];
  }
}
