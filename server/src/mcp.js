// ITSM's own MCP server (Streamable HTTP, JSON-RPC 2.0). Phase 1: personal access tokens, tools that map
// to existing API endpoints. Every call runs as the token's owner (their roles), through the same backend
// as the REST API. There is no super-user token. See README "MCP server".
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { HttpError, scrub } from './errors.js';
import { ENTITIES, parseBody, parseFilters, parsePaging } from './mapping.js';

const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const SESSION_TTL_MS = 30 * 60_000;
const SECRET_KEY = /pass|secret|token|authorization|api[-_]?key|cookie/i;

export const isAgent = (roles) => (roles ?? []).some((r) => !/^portal/i.test(r));
export const isAdmin = (roles) => (roles ?? []).some((r) => /administrator/i.test(r));

/** Mask secrets and cut long strings before anything reaches the audit log. */
export function maskArgs(v, depth = 0) {
  if (depth > 4) return '[deep]';
  if (Array.isArray(v)) return v.slice(0, 50).map((x) => maskArgs(x, depth + 1));
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, SECRET_KEY.test(k) ? '***' : maskArgs(x, depth + 1)]));
  }
  if (typeof v === 'string') return v.length > 300 ? `${v.slice(0, 300)}…` : v;
  return v;
}

const err = (code, message, data) => ({ code, message, ...(data ? { data } : {}) });
const rpcError = (id, code, message, data) => ({ jsonrpc: '2.0', id: id ?? null, error: err(code, message, data) });
const rpcResult = (id, result) => ({ jsonrpc: '2.0', id, result });

const entOf = (type) => ({ incident: 'incidents', request: 'requests', change: 'changes', ci: 'cis' })[type];
const TYPES = ['incident', 'request', 'change', 'ci'];
const uri = (type, id) => `itsm://${type}/${id}`;
const OPEN = 'new,assigned,pending';

const ref = { type: 'integer', minimum: 1 };
const paging = {
  limit: { type: 'integer', minimum: 1, maximum: 50, description: 'Max rows (default 20)' },
  offset: { type: 'integer', minimum: 0, maximum: 5000 },
};
const str = (description, extra = {}) => ({ type: 'string', description, ...extra });
const obj = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const previewProp = { preview: { type: 'boolean', description: 'true = show the change without applying it' } };

/** Normalise tool args that are filters into a query object understood by parseFilters/parsePaging. */
function queryOf(args, keys) {
  const q = {};
  for (const k of keys) if (args[k] !== undefined && args[k] !== '') q[k] = String(Array.isArray(args[k]) ? args[k].join(',') : args[k]);
  q.limit = String(args.limit ?? 20);
  if (args.offset !== undefined) q.offset = String(args.offset);
  return q;
}

/**
 * @param {{config:object, backend:object, store:import('./mcp-store.js').McpStore, audit:{write:Function}}} deps
 */
export function createMcp({ config, backend, store, audit }) {
  const sessions = new Map(); // id -> {tokenId, expires}
  const hits = new Map(); // tokenId -> {count, reset}
  const recent = []; // in-memory tail for the admin log view

  // ---------- helpers used by tools
  const getRecord = async (type, idOrRef) => {
    const ent = ENTITIES[entOf(type)];
    if (/^\d{1,12}$/.test(String(idOrRef))) return { type, ...(await backend.get(ent, Number(idOrRef))) };
    const { items } = await backend.list(ent, { q: String(idOrRef).slice(0, 100), filters: {}, limit: 20, offset: 0 });
    const hit = items.find((r) => r.ref && r.ref.toLowerCase() === String(idOrRef).toLowerCase());
    if (!hit) throw new HttpError(404, 'not_found', `${type} ${idOrRef} not found`);
    return { type, ...(await backend.get(ent, hit.id)) };
  };
  const brief = (type, r) => ({ type, id: r.id, ref: r.ref ?? null, title: r.title ?? r.name ?? null, status: r.status ?? null, uri: uri(type, r.id) });
  const listOf = async (ent, query) => {
    const { q, filters } = parseFilters(ent, query);
    const { limit, offset } = parsePaging(query);
    return backend.list(ent, { q, filters, limit, offset });
  };

  const incidentFilters = ['q', 'status', 'priority', 'team', 'agent', 'caller', 'service'];

  /**
   * Tool definition: { name, title, description, scope, inputSchema, annotations, run(args, ctx), approval? }
   * `approval`: always returns a pending approval; `apply(args, ctx)` runs only after a human approves in ITSM.
   */
  const tools = [
    {
      name: 'search', title: 'Search records', scope: 'read', readOnly: true,
      description: 'Search incidents, requests, changes and configuration items by text. Returns short matches with itsm:// links.',
      inputSchema: obj({ query: str('Text to search for', { minLength: 1, maxLength: 200 }), types: { type: 'array', items: { enum: TYPES } }, limit: paging.limit }, ['query']),
      async run(a) {
        const types = a.types?.length ? a.types : TYPES;
        const limit = Math.min(a.limit ?? 10, 50);
        const out = [];
        for (const t of types) {
          if (!TYPES.includes(t)) throw new HttpError(400, 'validation_failed', `unknown type ${t}`);
          const { items } = await backend.list(ENTITIES[entOf(t)], { q: a.query.trim(), filters: {}, limit, offset: 0 });
          out.push(...items.map((r) => brief(t, r)));
        }
        return { results: out.slice(0, limit * types.length) };
      },
    },
    {
      name: 'get_record', title: 'Get a record', scope: 'read', readOnly: true,
      description: 'Get one incident, request, change or CI by numeric id or reference (e.g. I-000012).',
      inputSchema: obj({ type: { enum: TYPES }, id: { type: ['string', 'integer'], description: 'Numeric id or reference' } }, ['type', 'id']),
      async run(a) {
        if (!TYPES.includes(a.type)) throw new HttpError(400, 'validation_failed', 'unknown type');
        const r = await getRecord(a.type, a.id);
        return { ...r, uri: uri(a.type, r.id) };
      },
    },
    {
      name: 'list_incidents', title: 'List incidents', scope: 'read', readOnly: true,
      description: 'List incidents. Filters take comma-separated values: status (new,assigned,pending,resolved,closed), priority (1-4), team/agent/caller/service (numeric ids).',
      inputSchema: obj({ q: str('Free text'), status: str('Comma-separated statuses'), priority: str('Comma-separated priorities'), team: str('Team id(s)'), agent: str('Agent id(s)'), caller: str('Caller id(s)'), service: str('Service id(s)'), ...paging }),
      async run(a) {
        const r = await listOf(ENTITIES.incidents, queryOf(a, incidentFilters));
        return { total: r.total, items: r.items.map((i) => ({ ...i, uri: uri('incident', i.id) })) };
      },
    },
    {
      name: 'my_work', title: 'My open work', scope: 'read', readOnly: true,
      description: 'Open incidents and requests assigned to me. (Group queues arrive with team membership in a later phase.)',
      inputSchema: obj({ limit: paging.limit }),
      async run(a, ctx) {
        if (!ctx.user.contactId) throw new HttpError(400, 'no_person', 'Your account is not linked to a person record');
        const out = {};
        for (const [k, t] of [['incidents', 'incident'], ['requests', 'request']]) {
          const r = await listOf(ENTITIES[k], { status: OPEN, agent: String(ctx.user.contactId), limit: String(a.limit ?? 20) });
          out[k] = { total: r.total, items: r.items.map((i) => ({ ...i, uri: uri(t, i.id) })) };
        }
        return out;
      },
    },
    {
      name: 'lookup_ci', title: 'Look up configuration items', scope: 'read', readOnly: true,
      description: 'Search the CMDB by name or description; optional type, status, criticality filters.',
      inputSchema: obj({ q: str('Name or description'), type: str('CI class'), status: str('Status'), criticality: str('Business criticality'), ...paging }),
      async run(a) {
        const r = await listOf(ENTITIES.cis, queryOf(a, ['q', 'type', 'status', 'criticality']));
        return { total: r.total, items: r.items.map((i) => ({ ...i, uri: uri('ci', i.id) })) };
      },
    },
    {
      name: 'stats', title: 'Service desk statistics', scope: 'read', readOnly: true,
      description: 'Counts of incidents, requests and changes by status and priority.',
      inputSchema: obj({}),
      async run() {
        const [i, r, c] = await Promise.all([
          backend.counts(ENTITIES.incidents, ['status', 'priority']),
          backend.counts(ENTITIES.requests, ['status', 'priority']),
          backend.counts(ENTITIES.changes, ['status']),
        ]);
        return { incidents: i, requests: r, changes: c };
      },
    },
    {
      name: 'create_incident', title: 'Create an incident', scope: 'write',
      description: 'Create an incident. Use preview:true to see exactly what would be created first.',
      inputSchema: obj({ title: str('Short summary', { maxLength: 250 }), description: str('Details'), impact: { enum: [1, 2, 3] }, urgency: { enum: [1, 2, 3, 4] }, team: ref, service: ref, ...previewProp }, ['title', 'description']),
      async run(a, ctx) {
        const { preview, ...body } = a;
        const values = parseBody(ENTITIES.incidents, body, 'create');
        if (preview) return { preview: true, action: 'create incident', proposed: values };
        const r = await backend.create(ENTITIES.incidents, values, ctx.user);
        return { ...r, uri: uri('incident', r.id) };
      },
    },
    {
      name: 'update_incident', title: 'Update an incident', scope: 'write',
      description: 'Change fields of an incident (title, description, impact, urgency, status, solution, team, agent, service). Status "closed" is not allowed here; use close_incidents, which needs human approval. Use preview:true to see the change first.',
      inputSchema: obj({ id: ref, title: str('Title'), description: str('Description'), impact: { enum: [1, 2, 3] }, urgency: { enum: [1, 2, 3, 4] }, status: { enum: ['assigned', 'pending', 'resolved'] }, solution: str('Solution'), team: { type: ['integer', 'null'] }, agent: { type: ['integer', 'null'] }, service: { type: ['integer', 'null'] }, ...previewProp }, ['id']),
      async run(a, ctx) {
        const { id, preview, ...body } = a;
        if (body.status === 'closed') throw new HttpError(403, 'approval_required', 'Closing needs human approval: use close_incidents');
        const values = parseBody(ENTITIES.incidents, body, 'update');
        if (preview) {
          const cur = await backend.get(ENTITIES.incidents, id);
          return { preview: true, action: `update incident ${id}`, changes: Object.fromEntries(Object.entries(values).map(([k, v]) => [k, { from: cur[k] ?? null, to: v }])) };
        }
        const r = await backend.update(ENTITIES.incidents, id, values, ctx.user);
        return { ...r, uri: uri('incident', r.id) };
      },
    },
    {
      name: 'assign', title: 'Assign an incident', scope: 'write',
      description: 'Assign an incident to an agent and/or team (numeric ids; null clears). Use preview:true first.',
      inputSchema: obj({ id: ref, agent: { type: ['integer', 'null'] }, team: { type: ['integer', 'null'] }, ...previewProp }, ['id']),
      async run(a, ctx) {
        const body = {};
        if (a.agent !== undefined) body.agent = a.agent;
        if (a.team !== undefined) body.team = a.team;
        const values = parseBody(ENTITIES.incidents, body, 'update');
        if (a.preview) {
          const cur = await backend.get(ENTITIES.incidents, a.id);
          return { preview: true, action: `assign incident ${a.id}`, changes: Object.fromEntries(Object.entries(values).map(([k, v]) => [k, { from: cur[k] ?? null, to: v }])) };
        }
        const r = await backend.update(ENTITIES.incidents, a.id, values, ctx.user);
        return { ...r, uri: uri('incident', r.id) };
      },
    },
    {
      name: 'add_comment', title: 'Comment on an incident', scope: 'write',
      description: 'Add a public comment to an incident. Use preview:true to review the text first.',
      inputSchema: obj({ id: ref, message: str('Comment text', { minLength: 1, maxLength: 10000 }), ...previewProp }, ['id', 'message']),
      async run(a, ctx) {
        if (typeof a.message !== 'string' || !a.message.trim() || a.message.length > 10000) throw new HttpError(400, 'validation_failed', 'message must be a non-empty string (max 10000 chars)');
        if (a.preview) return { preview: true, action: `comment on incident ${a.id}`, proposed: { message: a.message } };
        return backend.addComment(ENTITIES.incidents, a.id, a.message, ctx.user);
      },
    },
    {
      name: 'close_incidents', title: 'Close incidents (needs approval)', scope: 'write', destructive: true, approval: true,
      description: 'Close one or more incidents. Never applied directly: this creates a pending approval that a person must approve in ITSM (Integrations → MCP).',
      inputSchema: obj({ ids: { type: 'array', items: ref, minItems: 1, maxItems: 50 }, reason: str('Why', { maxLength: 500 }) }, ['ids']),
      validate(a) {
        if (!Array.isArray(a.ids) || !a.ids.length || a.ids.length > 50 || !a.ids.every((n) => Number.isInteger(n) && n > 0)) {
          throw new HttpError(400, 'validation_failed', 'ids must be 1-50 positive integers');
        }
      },
      summary: (a) => `Close ${a.ids.length} incident(s): ${a.ids.join(', ')}`,
      async apply(a, ctx) {
        const done = [];
        for (const id of a.ids) done.push(await backend.update(ENTITIES.incidents, id, { status: 'closed' }, ctx.user).then(() => ({ id, ok: true }), (e) => ({ id, ok: false, error: e.message })));
        return { closed: done };
      },
    },
  ];
  const toolByName = new Map(tools.map((t) => [t.name, t]));

  const visibleTools = (rec) => tools.filter((t) =>
    rec.scopes.includes(t.scope) && !store.settings.disabledTools.includes(t.name));

  const toolDescriptor = (t) => ({
    name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema,
    annotations: { readOnlyHint: !!t.readOnly, destructiveHint: !!t.destructive, idempotentHint: !!t.readOnly, openWorldHint: false },
  });

  // ---------- validation of args against the (simple) schema
  function checkArgs(t, args) {
    const s = t.inputSchema;
    if (args === undefined) args = {};
    if (!args || typeof args !== 'object' || Array.isArray(args)) throw new HttpError(400, 'validation_failed', 'arguments must be an object');
    const errors = [];
    for (const r of s.required) if (args[r] === undefined) errors.push(`${r} is required`);
    for (const [k, v] of Object.entries(args)) {
      const p = s.properties[k];
      if (!p) { errors.push(`unknown argument ${k}`); continue; }
      const types = [].concat(p.type ?? []);
      const actual = v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v;
      if (types.length && !types.some((x) => x === actual || (x === 'number' && actual === 'integer'))) errors.push(`${k} must be ${types.join('|')}`);
      if (p.enum && !p.enum.includes(v)) errors.push(`${k} must be one of ${p.enum.join(', ')}`);
      if (p.minimum !== undefined && typeof v === 'number' && v < p.minimum) errors.push(`${k} must be >= ${p.minimum}`);
      if (p.maximum !== undefined && typeof v === 'number' && v > p.maximum) errors.push(`${k} must be <= ${p.maximum}`);
      if (typeof v === 'string' && p.maxLength && v.length > p.maxLength) errors.push(`${k} too long`);
    }
    if (errors.length) throw new HttpError(400, 'validation_failed', errors.join('; '));
    return args;
  }

  // ---------- audit
  function log(rec, entry) {
    const line = { client: rec.name, tokenId: rec.id, user: rec.login, ...entry };
    audit.write('mcp_call', line);
    recent.push({ ts: new Date().toISOString(), event: 'mcp_call', ...line });
    if (recent.length > 200) recent.shift();
  }

  async function readLogs(limit = 100) {
    try {
      await audit.flush?.();
      const lines = (await readFile(audit.file, 'utf8')).split('\n').filter(Boolean);
      return lines.slice(-2000).map((l) => { try { return JSON.parse(l); } catch { return null; } })
        .filter((e) => e?.event === 'mcp_call').slice(-limit).reverse();
    } catch { return [...recent].reverse().slice(0, limit); }
  }

  // ---------- rate limit + sessions
  function rateCheck(rec) {
    const now = Date.now();
    let h = hits.get(rec.id);
    if (!h || h.reset <= now) { h = { count: 0, reset: now + 60_000 }; hits.set(rec.id, h); }
    h.count += 1;
    if (hits.size > 5000) for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
    return h.count > config.mcpRatePerMinute ? Math.ceil((h.reset - now) / 1000) : 0;
  }

  function sweep() {
    const now = Date.now();
    for (const [id, s] of sessions) if (s.expires < now) sessions.delete(id);
  }

  // ---------- resources / prompts
  const resourceTemplates = TYPES.map((t) => ({
    uriTemplate: `itsm://${t}/{id}`, name: `${t}`, title: `ITSM ${t}`, description: `A ${t} by numeric id`, mimeType: 'application/json',
  }));

  async function listResources() {
    const r = await listOf(ENTITIES.incidents, { status: OPEN, limit: '20' });
    return {
      resources: [
        { uri: 'itsm://dashboard/summary', name: 'summary', title: 'Service desk summary', description: 'Counts by status and priority', mimeType: 'application/json' },
        ...r.items.map((i) => ({ uri: uri('incident', i.id), name: i.ref ?? String(i.id), title: i.title, mimeType: 'application/json' })),
      ],
    };
  }

  async function readResource(u) {
    if (typeof u !== 'string') throw new HttpError(400, 'validation_failed', 'uri required');
    if (u === 'itsm://dashboard/summary') return { uri: u, mimeType: 'application/json', text: JSON.stringify(await toolByName.get('stats').run({}, {})) };
    const m = /^itsm:\/\/(incident|request|change|ci)\/(\d{1,12})$/.exec(u);
    if (!m) throw new HttpError(404, 'not_found', 'Unknown resource');
    return { uri: u, mimeType: 'application/json', text: JSON.stringify(await getRecord(m[1], m[2])) };
  }

  const prompts = [
    {
      name: 'triage_incident', title: 'Triage this incident', description: 'Assess priority, likely cause and next steps for an incident.',
      arguments: [{ name: 'id', description: 'Incident id', required: true }],
      text: (a) => `Triage incident ${a.id}. Read it with get_record (type incident, id ${a.id}), look up related CIs with lookup_ci, then propose: priority and why, likely cause, the team to assign, and next steps. Use preview:true on any change and wait for my OK.`,
    },
    {
      name: 'draft_change_plan', title: 'Draft a change plan', description: 'Draft implementation, test and back-out steps for a change.',
      arguments: [{ name: 'summary', description: 'What is changing', required: true }],
      text: (a) => `Draft a change plan for: ${a.summary}. Include scope, affected CIs (use lookup_ci), risk, implementation steps, test steps, a back-out plan and a communication note.`,
    },
    {
      name: 'post_incident_review', title: 'Write a post-incident review', description: 'Blameless review of a resolved incident.',
      arguments: [{ name: 'id', description: 'Incident id', required: true }],
      text: (a) => `Write a blameless post-incident review for incident ${a.id}. Read it with get_record, then cover timeline, impact, root cause, what went well, what to improve, and follow-up actions with owners.`,
    },
  ];

  // ---------- approvals (decided by a human via the REST admin routes, never via MCP)
  async function decideApproval(id, decision, actor) {
    const a = store.approval(id);
    if (!a) throw new HttpError(404, 'not_found', 'Approval not found');
    if (a.status !== 'pending') throw new HttpError(409, 'already_decided', `Already ${a.status}`);
    if (decision !== 'approve' && decision !== 'reject') throw new HttpError(400, 'validation_failed', 'decision must be approve or reject');
    a.status = decision === 'approve' ? 'approved' : 'rejected';
    a.decidedBy = actor.login;
    a.decidedAt = new Date().toISOString();
    if (decision === 'approve') {
      try { a.result = await toolByName.get(a.tool).apply(a.args, { user: a.requester }); } catch (e) { a.status = 'failed'; a.result = { error: scrub(e.message) }; }
    }
    store.save();
    audit.write('mcp_approval', { id, tool: a.tool, decision, by: actor.login, requestedBy: a.requester.login });
    return publicApproval(a);
  }
  const publicApproval = ({ requester, ...a }) => ({ ...a, requestedBy: requester.login });

  // ---------- JSON-RPC dispatch
  async function callTool(rec, params) {
    const t = toolByName.get(params?.name);
    if (!t || !visibleTools(rec).includes(t)) {
      throw Object.assign(new Error('unknown tool'), { rpc: err(-32602, `Unknown or unavailable tool: ${String(params?.name).slice(0, 80)}`) });
    }
    const ctx = { user: rec.user };
    if (!isAgent(rec.user.roles)) {
      return { isError: true, content: [{ type: 'text', text: 'Forbidden: your role cannot use ITSM tools.' }] };
    }
    const started = Date.now();
    const argsMasked = maskArgs(params.arguments);
    try {
      const args = checkArgs(t, params.arguments);
      let out;
      if (t.approval) {
        t.validate(args);
        const a = store.addApproval({ tool: t.name, args, summary: t.summary(args), requester: rec.user, tokenId: rec.id, client: rec.name });
        out = { status: 'pending_approval', approvalId: a.id, message: 'Nothing was changed. A person must approve this in ITSM (Integrations → MCP → Approvals).' };
      } else {
        out = await t.run(args, ctx);
      }
      log(rec, { tool: t.name, args: argsMasked, result: 'ok', ms: Date.now() - started });
      return { content: [{ type: 'text', text: JSON.stringify(out) }], structuredContent: out };
    } catch (e) {
      const msg = e instanceof HttpError ? scrub(e.message) : 'Internal error';
      if (!(e instanceof HttpError)) console.error(e);
      log(rec, { tool: t.name, args: argsMasked, result: 'error', error: msg, ms: Date.now() - started });
      return { isError: true, content: [{ type: 'text', text: msg }] };
    }
  }

  async function dispatch(rec, sessionId, msg) {
    const { id, method, params } = msg;
    switch (method) {
      case 'initialize': {
        sweep();
        if (sessions.size >= config.mcpMaxSessions) throw Object.assign(new Error('busy'), { http: 503 });
        const proto = PROTOCOLS.includes(params?.protocolVersion) ? params.protocolVersion : PROTOCOLS[0];
        const sid = randomUUID();
        sessions.set(sid, { tokenId: rec.id, expires: Date.now() + SESSION_TTL_MS });
        return {
          sessionId: sid,
          result: rpcResult(id, {
            protocolVersion: proto,
            capabilities: { tools: { listChanged: false }, resources: { listChanged: false, subscribe: false }, prompts: { listChanged: false } },
            serverInfo: { name: 'ITSM', title: 'ITSM', version: '0.1.0' },
            instructions: 'ITSM service desk. Calls run as the signed-in user. Read tools are open; write tools need a write token. Use preview:true to show a change before applying. Closing and other destructive actions return a pending approval a person must approve in ITSM.',
          }),
        };
      }
      case 'ping': return { result: rpcResult(id, {}) };
      case 'tools/list': return { result: rpcResult(id, { tools: visibleTools(rec).map(toolDescriptor) }) };
      case 'tools/call': return { result: rpcResult(id, await callTool(rec, params)) };
      case 'resources/list': return { result: rpcResult(id, await listResources()) };
      case 'resources/templates/list': return { result: rpcResult(id, { resourceTemplates }) };
      case 'resources/read': {
        try {
          return { result: rpcResult(id, { contents: [await readResource(params?.uri)] }) };
        } catch (e) {
          if (e instanceof HttpError) return { result: rpcError(id, e.status === 404 ? -32002 : -32602, scrub(e.message)) };
          throw e;
        }
      }
      case 'prompts/list': return { result: rpcResult(id, { prompts: prompts.map(({ text, ...p }) => p) }) };
      case 'prompts/get': {
        const p = prompts.find((x) => x.name === params?.name);
        if (!p) return { result: rpcError(id, -32602, 'Unknown prompt') };
        const a = params.arguments ?? {};
        for (const arg of p.arguments) {
          if (arg.required && (typeof a[arg.name] !== 'string' || !a[arg.name].trim())) return { result: rpcError(id, -32602, `Missing argument: ${arg.name}`) };
        }
        const clean = Object.fromEntries(Object.entries(a).map(([k, v]) => [k, String(v).slice(0, 500)]));
        return { result: rpcResult(id, { description: p.description, messages: [{ role: 'user', content: { type: 'text', text: p.text(clean) } }] }) };
      }
      default:
        return { result: rpcError(id, -32601, `Method not found: ${String(method).slice(0, 80)}`) };
    }
  }

  /**
   * Handle POST /mcp. Returns {status, body?, headers?}.
   * @param {object} rec authenticated token record
   */
  async function handle(rec, body, sessionId) {
    if (Array.isArray(body) || !body || typeof body !== 'object' || body.jsonrpc !== '2.0' || typeof body.method !== 'string') {
      return { status: 400, body: rpcError(body?.id, -32600, 'Invalid Request') };
    }
    if (body.method !== 'initialize' && sessionId) {
      const s = sessions.get(sessionId);
      if (!s || s.tokenId !== rec.id || s.expires < Date.now()) return { status: 404, body: rpcError(body.id, -32001, 'Session not found; initialize again') };
      s.expires = Date.now() + SESSION_TTL_MS;
    }
    if (body.id === undefined) return { status: 202 }; // notification (e.g. notifications/initialized)
    const wait = rateCheck(rec);
    if (wait) {
      log(rec, { tool: body.params?.name ?? body.method, result: 'rate_limited' });
      return { status: 429, headers: { 'Retry-After': String(wait) }, body: rpcError(body.id, -32000, 'Rate limit exceeded', { retryAfterSeconds: wait }) };
    }
    try {
      const out = await dispatch(rec, sessionId, body);
      return { status: 200, body: out.result, headers: out.sessionId ? { 'Mcp-Session-Id': out.sessionId } : undefined };
    } catch (e) {
      if (e.http === 503) return { status: 503, headers: { 'Retry-After': '30' }, body: rpcError(body.id, -32000, 'Too many active MCP sessions, try again shortly') };
      if (e.rpc) return { status: 200, body: { jsonrpc: '2.0', id: body.id, error: e.rpc } };
      console.error(e);
      return { status: 200, body: rpcError(body.id, -32603, 'Internal error') };
    }
  }

  return {
    handle, decideApproval, publicApproval, readLogs, tools, toolDescriptor,
    sessionCount: () => { sweep(); return sessions.size; },
    docs: () => tools.map((t) => ({ ...toolDescriptor(t), scope: t.scope, needsApproval: !!t.approval })),
  };
}
