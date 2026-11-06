// Backend that talks to iTop through its REST/JSON API using a service account.
// Docs: https://www.itophub.io/wiki/page?id=latest:advanced:rest
import { HttpError, UNAVAILABLE, scrub } from './errors.js';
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
      console.error(`back end request failed: ${e.message}`); // detail stays in the server log only
      throw new HttpError(502, 'upstream_unavailable', UNAVAILABLE);
    }
    if (json.code !== 0) {
      console.error(`back end error ${json.code}: ${json.message}`);
      throw new HttpError(502, 'upstream_error', UNAVAILABLE);
    }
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

  async function lookupUser(login, strict) {
      // Tolerate "not allowed" answers, but not outages.
      const optional = async (fn) => {
        try { return await fn(); } catch (e) {
          if (e.code === 'upstream_unavailable') throw e;
          return null;
        }
      };
      const user = await optional(async () => objectsOf(await rest('core/get', {
        class: 'User',
        key: `SELECT User WHERE login = ${oqlStr(login)}`,
        output_fields: 'contactid,profile_list',
      }))[0]?.fields);
      if (strict && !user) return null;
      const contactId = Number(user?.contactid) || null;
      const personKey = contactId ?? (login.includes('@') ? `SELECT Person WHERE email = ${oqlStr(login)}` : null);
      const person = personKey === null ? null : await optional(async () => objectsOf(await rest('core/get', {
        class: 'Person', key: personKey, output_fields: 'first_name,name,friendlyname,email',
      }))[0]);
      const p = person?.fields ?? {};
      const roles = (user?.profile_list ?? [])
        .map((r) => r.profile ?? r.profileid_friendlyname ?? r.friendlyname)
        .filter(Boolean);
      return {
        login,
        name: p.friendlyname || [p.first_name, p.name].filter(Boolean).join(' ') || login,
        email: p.email || null,
        contactId: contactId ?? (Number(person?.key) || null),
        roles,
      };
    }

  return {
    mode: 'itop',

    /**
     * Sign-in must work with a service account that has no Administrator profile, so
     * the User class is NOT required. The person (contact) record gives name/email/contact id;
     * profiles (roles) are read only if the account is allowed to, otherwise roles are empty.
     * If nothing can be read, the login name alone is used.
     */
    async checkCredentials(login, password) {
      const res = await rest('core/check_credentials', { user: login, password });
      if (res.authorized !== true) return null;
      return lookupUser(login, false);
    },

    /** A user's identity and roles by login, without a password (used for impersonation: strict = must exist). */
    lookupUser: (login) => lookupUser(login, true),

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
      if (!obj || obj.code !== 0) throw new HttpError(502, 'upstream_error', `The service desk refused this: ${scrub(obj?.message ?? 'unknown reason')}`);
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
        if (obj.code !== 0) throw new HttpError(502, 'upstream_error', `The service desk refused this: ${scrub(obj.message)}`);
      }
      if (status) {
        const r = await rest('core/apply_stimulus', {
          class: ent.itop, key: id, stimulus: ent.transitions[status], fields: stimulusFields, comment, output_fields: 'id',
        });
        const [obj] = objectsOf(r);
        if (!obj) throw new HttpError(404, 'not_found', `${ent.itop} ${id} not found`);
        if (obj.code !== 0) throw new HttpError(409, 'transition_refused', `Can't move this to ${status}: ${scrub(obj.message)}`);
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
      if (obj.code !== 0) throw new HttpError(502, 'upstream_error', `The service desk refused this: ${scrub(obj.message)}`);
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
