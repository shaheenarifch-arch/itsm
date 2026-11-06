// In-memory backend serving sample data from server/mock/*.json. No iTop needed.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { HttpError } from './errors.js';
import { ENTITIES, fieldByApi } from './mapping.js';

const dir = new URL('../mock/', import.meta.url);
const load = (name) => JSON.parse(readFileSync(fileURLToPath(new URL(name, dir)), 'utf8'));

/** @param {{mockPassword:string}} config */
export function createMockBackend(config) {
  const data = {
    incidents: load('incidents.json'),
    requests: load('requests.json'),
    changes: load('changes.json'),
    cis: load('cis.json'),
    users: load('users.json'),
    teams: load('teams.json'),
  };
  const lookups = load('lookups.json');
  const nameOf = (list, id) => list.find((x) => x.id === id)?.name ?? null;

  /** Resolve a ref id to {id,name}; null id clears. */
  function resolveRef(field, id) {
    if (id === null) return null;
    const table = { caller: data.users, agent: data.users, team: data.teams, service: lookups.services, organization: lookups.organizations };
    const name = nameOf(table[field] ?? [], id);
    if (name === null) throw new HttpError(400, 'validation_failed', 'Invalid reference', [{ field, message: `no such id ${id}` }]);
    return { id, name };
  }

  const shape = (ent, rec, detail) => {
    const out = { id: rec.id };
    for (const f of ent.fields) {
      if (f.detail && !detail) continue;
      if (rec[f.api] !== undefined) out[f.api] = rec[f.api];
    }
    return out;
  };

  const matches = (ent, rec, { q, filters }) => {
    for (const [k, vals] of Object.entries(filters)) {
      const f = fieldByApi(ent, k);
      const v = f.type === 'ref' ? rec[k]?.id : rec[k];
      if (!vals.includes(String(v))) return false;
    }
    if (q) {
      const needle = q.toLowerCase();
      if (!ent.search.some((s) => String(rec[s] ?? '').toLowerCase().includes(needle))) return false;
    }
    return true;
  };

  const find = (ent, id) => {
    const rec = data[ent.key].find((r) => r.id === id);
    if (!rec) throw new HttpError(404, 'not_found', `${ent.itop} ${id} not found`);
    return rec;
  };

  const stamp = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z');

  return {
    mode: 'mock',

    async checkCredentials(login, password) {
      const u = data.users.find((x) => x.login && x.login.toLowerCase() === String(login).toLowerCase());
      if (!u || password !== config.mockPassword) return null;
      return { login: u.login, name: u.name, email: u.email, contactId: u.id, roles: u.profiles ?? [] };
    },

    async lookupUser(login) {
      const u = data.users.find((x) => x.login && x.login.toLowerCase() === String(login).toLowerCase());
      return u ? { login: u.login, name: u.name, email: u.email, contactId: u.id, roles: u.profiles ?? [] } : null;
    },

    async list(ent, { filters, q, limit, offset }) {
      const all = data[ent.key].filter((r) => matches(ent, r, { q, filters }));
      return { items: all.slice(offset, offset + limit).map((r) => shape(ent, r, false)), total: all.length };
    },

    async get(ent, id) {
      return shape(ent, find(ent, id), true);
    },

    async create(ent, values, actor) {
      const list = data[ent.key];
      const id = Math.max(0, ...list.map((r) => r.id)) + 1;
      const now = stamp();
      const rec = {
        id, ref: `${ent.prefix}-${String(id).padStart(6, '0')}`, status: 'new', priority: null,
        impact: 2, urgency: 3, origin: 'portal', description: '', requestType: 'service_request',
        caller: actor.contactId ? { id: actor.contactId, name: actor.name } : null,
        team: null, agent: null, service: null, solution: null,
        createdAt: now, updatedAt: now, resolvedAt: null, closedAt: null, comments: [],
      };
      for (const [k, v] of Object.entries(values)) {
        const f = fieldByApi(ent, k);
        rec[k] = f.type === 'ref' ? resolveRef(k, v) : v;
      }
      rec.priority = Math.min(4, Math.max(1, Math.round((rec.impact + rec.urgency) / 2)));
      if (ent.key === 'incidents') delete rec.requestType;
      list.push(rec);
      return shape(ent, rec, true);
    },

    async update(ent, id, values) {
      const rec = find(ent, id);
      const next = { ...rec };
      for (const [k, v] of Object.entries(values)) {
        const f = fieldByApi(ent, k);
        next[k] = f.type === 'ref' ? resolveRef(k, v) : v;
      }
      if (values.status === 'resolved') next.resolvedAt = stamp();
      if (values.status === 'closed') next.closedAt = stamp();
      if (values.impact || values.urgency) next.priority = Math.min(4, Math.max(1, Math.round((next.impact + next.urgency) / 2)));
      next.updatedAt = stamp();
      Object.assign(rec, next);
      return shape(ent, rec, true);
    },

    async addComment(ent, id, message, actor) {
      const rec = find(ent, id);
      const c = { date: stamp(), author: actor.login, message };
      rec.comments.push(c);
      rec.updatedAt = c.date;
      return c;
    },

    async counts(ent, fields) {
      const rows = data[ent.key];
      const out = { total: rows.length };
      for (const f of fields) {
        out[f] = {};
        for (const r of rows) {
          const k = String(r[f] ?? 'none');
          out[f][k] = (out[f][k] ?? 0) + 1;
        }
      }
      return out;
    },
  };
}
export { ENTITIES };
