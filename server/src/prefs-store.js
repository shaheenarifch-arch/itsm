// Per-user preferences for the UI: theme, page size, time zone, list columns, saved lists, favourites.
// One small JSON file in the data dir, keyed by login, written atomically.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { HttpError } from './errors.js';

export const DEFAULTS = { theme: 'system', pageSize: 20, timeZone: 'auto', columns: {}, savedLists: [], favorites: [] };
const SETS = ['incidents', 'requests', 'changes', 'cmdb'];
const KEY = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
const bad = (m) => new HttpError(400, 'validation_failed', m);

/** Validate a (partial) preferences object; returns the clean fields that were given. */
export function checkPrefs(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw bad('preferences must be an object');
  const out = {};
  if ('theme' in v) { if (!['system', 'light', 'dark'].includes(v.theme)) throw bad('theme: system, light or dark'); out.theme = v.theme; }
  if ('pageSize' in v) { if (![10, 20, 50, 100].includes(v.pageSize)) throw bad('pageSize: 10, 20, 50 or 100'); out.pageSize = v.pageSize; }
  if ('timeZone' in v) {
    if (v.timeZone !== 'auto') {
      try { new Intl.DateTimeFormat('en-US', { timeZone: v.timeZone }); } catch { throw bad('timeZone must be auto or an IANA zone like America/New_York'); }
    }
    out.timeZone = v.timeZone;
  }
  if ('columns' in v) {
    if (!v.columns || typeof v.columns !== 'object') throw bad('columns must be an object of list -> column keys');
    out.columns = {};
    for (const [set, cols] of Object.entries(v.columns)) {
      if (!SETS.includes(set)) throw bad(`columns: unknown list ${set}`);
      if (!Array.isArray(cols) || !cols.length || cols.length > 20 || !cols.every((c) => KEY.test(c))) throw bad(`columns.${set}: 1 to 20 column keys`);
      out.columns[set] = cols;
    }
  }
  if ('savedLists' in v) {
    if (!Array.isArray(v.savedLists) || v.savedLists.length > 30) throw bad('savedLists: up to 30');
    out.savedLists = v.savedLists.map((l, i) => {
      if (!l || typeof l.name !== 'string' || !l.name.trim() || l.name.length > 60) throw bad(`savedLists[${i}].name is required (max 60)`);
      if (!SETS.includes(l.set)) throw bad(`savedLists[${i}].set must be one of ${SETS.join(', ')}`);
      const state = JSON.stringify(l.state ?? {});
      if (state.length > 4000) throw bad(`savedLists[${i}].state is too big`);
      return { id: typeof l.id === 'string' ? l.id.slice(0, 40) : `l${Date.now()}${i}`, name: l.name.trim(), set: l.set, state: JSON.parse(state) };
    });
  }
  if ('favorites' in v) {
    if (!Array.isArray(v.favorites) || v.favorites.length > 30 || !v.favorites.every((f) => typeof f === 'string' && /^[a-z0-9:_-]{1,60}$/i.test(f))) {
      throw bad('favorites: up to 30 page ids');
    }
    out.favorites = [...new Set(v.favorites)];
  }
  return out;
}

export class PrefsStore {
  constructor(dir) {
    this.file = join(dir, 'prefs.json');
    this.state = {};
    try { mkdirSync(dir, { recursive: true }); this.state = JSON.parse(readFileSync(this.file, 'utf8')); } catch { /* first run */ }
  }

  get(login) { return { ...DEFAULTS, ...(this.state[login] ?? {}) }; }

  update(login, partial) {
    const next = { ...this.get(login), ...checkPrefs(partial) };
    this.state[login] = next;
    try {
      const tmp = `${this.file}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.state), { mode: 0o600 });
      renameSync(tmp, this.file);
    } catch (e) { console.error(`prefs write failed: ${e.message}`); }
    return next;
  }
}
