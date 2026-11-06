// File-backed state for the MCP server: personal access tokens (hashed), settings, pending approvals.
// One small JSON file, written atomically. Token secrets are never stored, only their SHA-256.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const TOKEN_PREFIX = 'itsm_pat_';
export const SCOPES = ['read', 'write'];
export const MAX_TOKENS_PER_USER = 10;
const MAX_APPROVALS = 500;

export const hashToken = (t) => createHash('sha256').update(t).digest('hex');
const today = () => new Date().toISOString().slice(0, 10);

export class McpStore {
  /** @param {string} dir */
  constructor(dir) {
    this.file = join(dir, 'mcp-state.json');
    this.state = { settings: { enabled: true, disabledTools: [] }, tokens: [], approvals: [] };
    try {
      mkdirSync(dir, { recursive: true });
      const saved = JSON.parse(readFileSync(this.file, 'utf8'));
      this.state = { ...this.state, ...saved, settings: { ...this.state.settings, ...saved.settings } };
    } catch { /* first run */ }
    this.lastSave = 0;
  }

  save(force = true) {
    if (!force && Date.now() - this.lastSave < 60_000) return;
    this.lastSave = Date.now();
    try {
      const tmp = `${this.file}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.state), { mode: 0o600 });
      renameSync(tmp, this.file);
    } catch (e) {
      console.error(`mcp state write failed: ${e.message}`);
    }
  }

  get settings() { return this.state.settings; }

  /** Create a token. Returns the secret ONCE plus the public record. */
  createToken(user, { name, scopes, expiresInDays }, fixedSecret) {
    const secret = fixedSecret ?? TOKEN_PREFIX + randomBytes(32).toString('base64url');
    const rec = {
      id: randomUUID(),
      hash: hashToken(secret),
      name,
      scopes,
      login: user.login,
      user: { login: user.login, name: user.name, email: user.email, contactId: user.contactId, roles: user.roles },
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + expiresInDays * 86_400_000).toISOString(),
      lastUsedAt: null,
      revokedAt: null,
      disabled: false,
      usage: {},
    };
    this.state.tokens.push(rec);
    this.save();
    return { secret, token: this.publicToken(rec) };
  }

  publicToken(t) {
    const { hash, user, usage, ...rest } = t;
    return { ...rest, callsToday: usage[today()] ?? 0, active: this.isActive(t) };
  }

  isActive(t) {
    return !t.revokedAt && !t.disabled && Date.parse(t.expiresAt) > Date.now();
  }

  activeCount(login) {
    return this.state.tokens.filter((t) => t.login === login && this.isActive(t)).length;
  }

  listFor(login) { return this.state.tokens.filter((t) => t.login === login).map((t) => this.publicToken(t)); }

  listAll() { return this.state.tokens.map((t) => ({ ...this.publicToken(t), login: t.login, userName: t.user.name })); }

  /** @returns {object|null} full record when the secret matches an active token */
  find(secret) {
    if (typeof secret !== 'string' || !secret.startsWith(TOKEN_PREFIX) || secret.length > 200) return null;
    const h = hashToken(secret);
    const t = this.state.tokens.find((x) => x.hash === h);
    return t && this.isActive(t) ? t : null;
  }

  touch(t) {
    t.lastUsedAt = new Date().toISOString();
    const d = today();
    t.usage = { [d]: (t.usage[d] ?? 0) + 1 };
    this.save(false);
  }

  /** Revoke (or kill-switch) a token. `login` restricts to the owner's tokens. */
  revoke(id, login) {
    const t = this.state.tokens.find((x) => x.id === id && (!login || x.login === login));
    if (!t) return null;
    t.revokedAt ??= new Date().toISOString();
    this.save();
    return t;
  }

  setDisabled(id, disabled) {
    const t = this.state.tokens.find((x) => x.id === id);
    if (!t) return null;
    t.disabled = !!disabled;
    this.save();
    return t;
  }

  updateSettings(patch) {
    Object.assign(this.state.settings, patch);
    this.save();
    return this.state.settings;
  }

  addApproval(a) {
    const rec = { id: randomUUID(), status: 'pending', createdAt: new Date().toISOString(), ...a };
    this.state.approvals.push(rec);
    if (this.state.approvals.length > MAX_APPROVALS) this.state.approvals.splice(0, this.state.approvals.length - MAX_APPROVALS);
    this.save();
    return rec;
  }

  approval(id) { return this.state.approvals.find((a) => a.id === id) ?? null; }
}
