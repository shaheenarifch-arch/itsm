// Backend that talks to iTop through its REST/JSON API using a service account.
// Docs: https://www.itophub.io/wiki/page?id=latest:advanced:rest
import { HttpError } from './errors.js';
import { ENTITIES, fieldByApi, outputFields, toApi, toItopFields } from './mapping.js';

/** Escape a string literal for OQL. */
export const oqlStr = (s) => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

/** @param {{itopUrl:string,itopUser:string,itopPassword:string}} config @param {typeof fetch} [fetchImpl] */
export function createItopBackend(config, fetchImpl = fetch) {
  async function rest(operation, params = {}) {
    const body = new URLSearchParams({
      version: '1.3',
      auth_user: config.itopUser,
      auth_pwd: config.itopPassword,
      json_data: JSON.stringify({ operation, ...params }),
    });
    let json;
    try {
      const res = await fetchImpl(config.itopUrl, { method: 'POST', body, signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      json = await res.json();
    } catch (e) {
      throw new HttpError(502, 'upstream_unavailable', `iTop request failed: ${e.message}`);
    }
    if (json.code !== 0) throw new HttpError(502, 'upstream_error', `iTop error ${json.code}: ${json.message}`);
    return json;
  }

  const objectsOf = (json) => Object.values(json.objects ?? {});

  /** Build OQL for list/count. */
  function buildOql(ent, { filters, q }) {
    const where = [];
    for (const [k, vals] of Object.entries(filters)) {
      const f = fieldByApi(ent, k);
      const lit = (v) => (f.type === 'ref' || f.type === 'int' ? String(Number(v)) : oqlStr(v));
      where.push(vals.length === 1 ? `${f.itop} = ${lit(vals[0])}` : `${f.itop} IN (${vals.map(lit).join(', ')})`);
    }
    if (q) {
      const like = ent.search.map((s) => `${fieldByApi(ent, s).itop} LIKE ${oqlStr(`%${q}%`)}`);
      where.push(`(${like.join(' OR ')})`);
    }
    return `SELECT ${ent.itop}${where.length ? ` WHERE ${where.join(' AND ')}` : ''}`;
  }

  async function getOne(ent, id) {
    const json = await rest('core/get', { class: ent.itop, key: id, output_fields: outputFields(ent, true) });
    const [obj] = objectsOf(json);
    if (!obj) throw new HttpError(404, 'not_found', `${ent.itop} ${id} not found`);
    return toApi(ent, obj);
  }

  async function orgOfPerson(personId) {
    const json = await rest('core/get', { class: 'Person', key: personId, output_fields: 'org_id' });
    return objectsOf(json)[0]?.fields?.org_id;
  }

  return {
    mode: 'itop',

    async checkCredentials(login, password) {
      const res = await rest('core/check_credentials', { user: login, password });
      if (res.authorized !== true) return null;
      const json = await rest('core/get', {
        class: 'User',
        key: `SELECT User WHERE login = ${oqlStr(login)}`,
        output_fields: 'login,contactid,contactid_friendlyname,first_name,last_name,email,profile_list',
      });
      const f = objectsOf(json)[0]?.fields ?? {};
      const roles = (f.profile_list ?? [])
        .map((p) => p.profile ?? p.profileid_friendlyname ?? p.friendlyname)
        .filter(Boolean);
      const fullName = [f.first_name, f.last_name].filter(Boolean).join(' ');
      return {
        login,
        name: f.contactid_friendlyname || fullName || login,
        email: f.email || null,
        contactId: Number(f.contactid) || null,
        roles,
      };
    },

    async list(ent, { filters, q, limit, offset }) {
      const key = buildOql(ent, { filters, q });
      const [page, count] = await Promise.all([
        rest('core/get', { class: ent.itop, key, output_fields: outputFields(ent, false), limit: offset + limit }),
        rest('core/get', { class: ent.itop, key, output_fields: 'id' }),
      ]);
      const items = objectsOf(page).slice(offset, offset + limit).map((o) => toApi(ent, o));
      return { items, total: objectsOf(count).length };
    },

    get: getOne,

    async create(ent, values, actor) {
      const fields = toItopFields(ent, values);
      if (ent.key === 'incidents' || ent.key === 'requests') {
        if (!('caller_id' in fields) && actor.contactId) fields.caller_id = actor.contactId;
        if (!fields.caller_id) throw new HttpError(400, 'validation_failed', 'caller is required', [{ field: 'caller', message: 'required' }]);
        const org = await orgOfPerson(fields.caller_id);
        if (org) fields.org_id = org;
      }
      const json = await rest('core/create', {
        class: ent.itop, fields, comment: `Created via ITSM API by ${actor.login}`, output_fields: outputFields(ent, true),
      });
      const [obj] = objectsOf(json);
      if (!obj || obj.code !== 0) throw new HttpError(502, 'upstream_error', `iTop refused create: ${obj?.message ?? 'unknown'}`);
      return toApi(ent, obj);
    },

    async update(ent, id, values, actor) {
      const { status, ...rest_ } = values;
      const comment = `Updated via ITSM API by ${actor.login}`;
      const fields = toItopFields(ent, rest_);
      const stimulusFields = {};
      if (status && 'solution' in fields) {
        stimulusFields.solution = fields.solution;
        delete fields.solution;
      }
      if (Object.keys(fields).length) {
        const r = await rest('core/update', { class: ent.itop, key: id, fields, comment, output_fields: 'id' });
        const [obj] = objectsOf(r);
        if (!obj) throw new HttpError(404, 'not_found', `${ent.itop} ${id} not found`);
        if (obj.code !== 0) throw new HttpError(502, 'upstream_error', `iTop refused update: ${obj.message}`);
      }
      if (status) {
        const r = await rest('core/apply_stimulus', {
          class: ent.itop, key: id, stimulus: ent.transitions[status], fields: stimulusFields, comment, output_fields: 'id',
        });
        const [obj] = objectsOf(r);
        if (!obj) throw new HttpError(404, 'not_found', `${ent.itop} ${id} not found`);
        if (obj.code !== 0) throw new HttpError(409, 'transition_refused', `iTop refused transition to ${status}: ${obj.message}`);
      }
      return getOne(ent, id);
    },

    async addComment(ent, id, message, actor) {
      const r = await rest('core/update', {
        class: ent.itop, key: id,
        fields: { public_log: { add_item: { message, format: 'text' } } },
        comment: `Comment via ITSM API by ${actor.login}`, output_fields: 'id',
      });
      const [obj] = objectsOf(r);
      if (!obj) throw new HttpError(404, 'not_found', `${ent.itop} ${id} not found`);
      if (obj.code !== 0) throw new HttpError(502, 'upstream_error', `iTop refused comment: ${obj.message}`);
      return { date: new Date().toISOString().replace(/\.\d+Z$/, 'Z'), author: actor.login, message };
    },

    async counts(ent, fields) {
      const itopFields = fields.map((f) => fieldByApi(ent, f).itop);
      const json = await rest('core/get', {
        class: ent.itop, key: `SELECT ${ent.itop}`, output_fields: itopFields.join(','), limit: 10000,
      });
      const objs = objectsOf(json);
      const out = { total: objs.length };
      fields.forEach((f, i) => {
        out[f] = {};
        for (const o of objs) {
          const k = String(o.fields?.[itopFields[i]] || 'none');
          out[f][k] = (out[f][k] ?? 0) + 1;
        }
      });
      return out;
    },
  };
}
export { ENTITIES };
