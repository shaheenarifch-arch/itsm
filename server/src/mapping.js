// Mapping between iTop classes/attributes and the stable JSON shape of this API.
// Documented in README.md ("Field mapping"). Change iTop attribute names HERE only.
//
// Field spec: { api, itop, type, ro?, w?, enum?, filter?, detail? }
//   type   string | text | int | date | ref | log
//   w      where the field is writable: 'c' create, 'u' update, 'cu' both (default), '' read-only
//   detail only returned by GET /:id (not in lists)
//   filter usable as ?api=value[,value] filter

import { HttpError } from './errors.js';

const ro = { ro: true, w: '' };

/** Lifecycle changes in iTop are stimuli, not attribute writes. API status -> stimulus. */
const TICKET_TRANSITIONS = {
  assigned: 'ev_assign',
  pending: 'ev_pending',
  resolved: 'ev_resolve',
  closed: 'ev_close',
};

const ORIGINS = ['mail', 'phone', 'portal', 'monitoring'];

const ticketFields = (extra = []) => [
  { api: 'ref', itop: 'ref', type: 'string', ...ro },
  { api: 'title', itop: 'title', type: 'string', filter: false },
  { api: 'description', itop: 'description', type: 'text' },
  { api: 'status', itop: 'status', type: 'string', w: 'u', filter: true },
  { api: 'impact', itop: 'impact', type: 'int', enum: [1, 2, 3], filter: true },
  { api: 'urgency', itop: 'urgency', type: 'int', enum: [1, 2, 3, 4], filter: true },
  { api: 'priority', itop: 'priority', type: 'int', filter: true, ...ro },
  { api: 'origin', itop: 'origin', type: 'string', enum: ORIGINS, filter: true },
  ...extra,
  { api: 'caller', itop: 'caller_id', type: 'ref', filter: true },
  { api: 'team', itop: 'team_id', type: 'ref', filter: true },
  { api: 'agent', itop: 'agent_id', type: 'ref', filter: true },
  { api: 'service', itop: 'service_id', type: 'ref', filter: true },
  { api: 'solution', itop: 'solution', type: 'text', w: 'u', detail: true },
  { api: 'createdAt', itop: 'start_date', type: 'date', ...ro },
  { api: 'updatedAt', itop: 'last_update', type: 'date', ...ro },
  { api: 'resolvedAt', itop: 'resolution_date', type: 'date', ...ro },
  { api: 'closedAt', itop: 'close_date', type: 'date', ...ro },
  { api: 'comments', itop: 'public_log', type: 'log', detail: true, ...ro },
];

/** @typedef {{api:string,itop:string,type:string,ro?:boolean,w?:string,enum?:Array<string|number>,filter?:boolean,detail?:boolean}} Field */
/** @typedef {{key:string,path:string,itop:string,fields:Field[],search:string[],required:string[],create:boolean,update:boolean,transitions?:Record<string,string>,prefix?:string}} Entity */

/** @type {Record<string, Entity>} */
export const ENTITIES = {
  incidents: {
    key: 'incidents', path: 'incidents', itop: 'Incident', prefix: 'I',
    fields: ticketFields(),
    search: ['title', 'ref', 'description'],
    required: ['title', 'description'],
    create: true, update: true, transitions: TICKET_TRANSITIONS,
  },
  requests: {
    key: 'requests', path: 'requests', itop: 'UserRequest', prefix: 'R',
    fields: ticketFields([
      { api: 'requestType', itop: 'request_type', type: 'string', enum: ['incident', 'service_request'], filter: true },
    ]),
    search: ['title', 'ref', 'description'],
    required: ['title', 'description'],
    create: true, update: true, transitions: TICKET_TRANSITIONS,
  },
  changes: {
    key: 'changes', path: 'changes', itop: 'Change', prefix: 'C',
    fields: [
      { api: 'ref', itop: 'ref', type: 'string', ...ro },
      { api: 'title', itop: 'title', type: 'string', ...ro },
      { api: 'description', itop: 'description', type: 'text', ...ro },
      { api: 'status', itop: 'status', type: 'string', filter: true, ...ro },
      { api: 'category', itop: 'category', type: 'string', filter: true, ...ro },
      { api: 'type', itop: 'finalclass', type: 'string', filter: true, ...ro },
      { api: 'requestor', itop: 'requestor_id', type: 'ref', filter: true, ...ro },
      { api: 'manager', itop: 'manager_id', type: 'ref', filter: true, ...ro },
      { api: 'createdAt', itop: 'creation_date', type: 'date', ...ro },
      { api: 'updatedAt', itop: 'last_update', type: 'date', ...ro },
      { api: 'startAt', itop: 'start_date', type: 'date', ...ro },
      { api: 'endAt', itop: 'end_date', type: 'date', ...ro },
    ],
    search: ['title', 'ref', 'description'],
    required: [], create: false, update: false,
  },
  cis: {
    key: 'cis', path: 'cis', itop: 'FunctionalCI',
    fields: [
      { api: 'name', itop: 'name', type: 'string', ...ro },
      { api: 'description', itop: 'description', type: 'text', ...ro },
      { api: 'type', itop: 'finalclass', type: 'string', filter: true, ...ro },
      { api: 'status', itop: 'status', type: 'string', filter: true, ...ro },
      { api: 'criticality', itop: 'business_criticity', type: 'string', filter: true, ...ro },
      { api: 'organization', itop: 'org_id', type: 'ref', filter: true, ...ro },
      { api: 'location', itop: 'location_id', type: 'ref', filter: true, ...ro },
      { api: 'productionAt', itop: 'move2production', type: 'date', ...ro },
    ],
    search: ['name', 'description'],
    required: [], create: false, update: false,
  },
  assets: {
    key: 'assets', path: 'assets', itop: 'PhysicalDevice',
    fields: [
      { api: 'name', itop: 'name', type: 'string', ...ro },
      { api: 'status', itop: 'status', type: 'string', filter: true, ...ro },
      { api: 'serialNumber', itop: 'serialnumber', type: 'string', ...ro },
      { api: 'model', itop: 'model_id', type: 'ref', filter: true, ...ro },
      { api: 'location', itop: 'location_id', type: 'ref', filter: true, ...ro },
      { api: 'organization', itop: 'org_id', type: 'ref', filter: true, ...ro },
      { api: 'type', itop: 'finalclass', type: 'string', filter: true, ...ro },
    ],
    search: ['name', 'serialnumber'],
    required: [], create: false, update: false,
  },
  users: {
    key: 'users', path: 'users', itop: 'Person',
    fields: [
      { api: 'name', itop: 'friendlyname', type: 'string', ...ro },
      { api: 'firstName', itop: 'first_name', type: 'string', ...ro },
      { api: 'lastName', itop: 'name', type: 'string', ...ro },
      { api: 'email', itop: 'email', type: 'string', ...ro },
      { api: 'phone', itop: 'phone', type: 'string', ...ro },
      { api: 'function', itop: 'function', type: 'string', ...ro },
      { api: 'status', itop: 'status', type: 'string', filter: true, ...ro },
      { api: 'organization', itop: 'org_id', type: 'ref', filter: true, ...ro },
    ],
    search: ['name', 'firstName', 'lastName', 'email'],
    required: [], create: false, update: false,
  },
  teams: {
    key: 'teams', path: 'teams', itop: 'Team',
    fields: [
      { api: 'name', itop: 'name', type: 'string', ...ro },
      { api: 'email', itop: 'email', type: 'string', ...ro },
      { api: 'phone', itop: 'phone', type: 'string', ...ro },
      { api: 'status', itop: 'status', type: 'string', filter: true, ...ro },
      { api: 'organization', itop: 'org_id', type: 'ref', filter: true, ...ro },
    ],
    search: ['name', 'email'],
    required: [], create: false, update: false,
  },
};

/** @param {Entity} ent @param {string} api */
export const fieldByApi = (ent, api) => ent.fields.find((f) => f.api === api);

/** iTop attribute names to request. @param {Entity} ent @param {boolean} detail */
export function outputFields(ent, detail) {
  const out = new Set();
  for (const f of ent.fields) {
    if (f.detail && !detail) continue;
    out.add(f.itop);
    if (f.type === 'ref') out.add(`${f.itop}_friendlyname`);
  }
  return [...out].join(',');
}

const toIsoDate = (v) => (v ? `${String(v).replace(' ', 'T')}Z` : null); // iTop server assumed UTC

/** Convert one iTop core/get object to the API shape. @param {Entity} ent */
export function toApi(ent, obj) {
  const src = obj.fields || {};
  const out = { id: Number(obj.key ?? src.id) };
  for (const f of ent.fields) {
    const v = src[f.itop];
    if (f.detail && v === undefined) continue;
    switch (f.type) {
      case 'ref': {
        const id = Number(v);
        out[f.api] = v && id ? { id, name: src[`${f.itop}_friendlyname`] ?? '' } : null;
        break;
      }
      case 'int':
        out[f.api] = v === '' || v == null ? null : Number(v);
        break;
      case 'date':
        out[f.api] = toIsoDate(v);
        break;
      case 'log':
        out[f.api] = ((v && v.entries) || []).map((e) => ({
          date: toIsoDate(e.date),
          author: e.user_login || '',
          message: e.message ?? '',
        }));
        break;
      default:
        out[f.api] = v === undefined || v === '' ? null : v;
    }
  }
  return out;
}

/**
 * Validate an API request body and return clean API-keyed values.
 * @param {Entity} ent @param {unknown} body @param {'create'|'update'} mode
 */
export function parseBody(ent, body, mode) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'invalid_body', 'Body must be a JSON object');
  }
  const flag = mode === 'create' ? 'c' : 'u';
  const values = {};
  const errors = [];
  for (const [k, raw] of Object.entries(body)) {
    const f = fieldByApi(ent, k);
    if (!f || !(f.w ?? 'cu').includes(flag)) {
      errors.push({ field: k, message: 'unknown or read-only field' });
      continue;
    }
    let v = raw;
    if (f.type === 'ref') {
      if (v !== null && typeof v === 'object') v = v.id;
      if (v !== null && !(Number.isInteger(v) && v > 0)) errors.push({ field: k, message: 'must be a positive integer id or null' });
    } else if (f.type === 'int') {
      if (!Number.isInteger(v)) errors.push({ field: k, message: 'must be an integer' });
    } else if (typeof v !== 'string') {
      errors.push({ field: k, message: 'must be a string' });
    } else if (v.length > 20000) {
      errors.push({ field: k, message: 'too long' });
    }
    if (f.enum && !f.enum.includes(v)) errors.push({ field: k, message: `must be one of ${f.enum.join(', ')}` });
    if (k === 'status' && ent.transitions && !(typeof v === 'string' && v in ent.transitions)) {
      errors.push({ field: k, message: `status can only be set to one of ${Object.keys(ent.transitions).join(', ')}` });
    }
    values[k] = v;
  }
  if (mode === 'create') {
    for (const r of ent.required) {
      if (typeof values[r] !== 'string' || !values[r].trim()) errors.push({ field: r, message: 'required' });
    }
  } else if (Object.keys(values).length === 0 && errors.length === 0) {
    errors.push({ field: '*', message: 'no fields to update' });
  }
  if (errors.length) throw new HttpError(400, 'validation_failed', 'Invalid request body', errors);
  return values;
}

/** API-keyed values -> iTop attribute map. @param {Entity} ent */
export function toItopFields(ent, values) {
  const out = {};
  for (const [k, v] of Object.entries(values)) {
    const f = fieldByApi(ent, k);
    out[f.itop] = f.type === 'ref' ? (v === null ? '' : v) : v;
  }
  return out;
}

/** Parse ?limit/&offset. */
export function parsePaging(query) {
  const num = (name, def, min, max) => {
    if (query[name] === undefined) return def;
    const n = Number(query[name]);
    if (!Number.isInteger(n) || n < min || n > max) {
      throw new HttpError(400, 'invalid_query', `${name} must be an integer between ${min} and ${max}`);
    }
    return n;
  };
  return { limit: num('limit', 50, 1, 200), offset: num('offset', 0, 0, 5000) };
}

/**
 * Parse ?q and field filters. Returns { q, filters: {api: string[]} } with typed validation.
 * @param {Entity} ent
 */
export function parseFilters(ent, query) {
  const filters = {};
  for (const [k, raw] of Object.entries(query)) {
    if (k === 'limit' || k === 'offset' || k === 'q') continue;
    const f = fieldByApi(ent, k);
    if (!f || !f.filter) throw new HttpError(400, 'invalid_query', `Unknown filter: ${k}`);
    const vals = String(raw).split(',').map((s) => s.trim()).filter(Boolean);
    if (!vals.length || vals.length > 20) throw new HttpError(400, 'invalid_query', `Bad value for filter ${k}`);
    if ((f.type === 'ref' || f.type === 'int') && !vals.every((s) => /^\d+$/.test(s))) {
      throw new HttpError(400, 'invalid_query', `Filter ${k} expects integers`);
    }
    filters[k] = vals;
  }
  const q = typeof query.q === 'string' ? query.q.trim().slice(0, 200) : '';
  return { q, filters };
}
