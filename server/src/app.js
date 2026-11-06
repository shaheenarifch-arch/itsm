import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { HttpError, scrub } from './errors.js';
import {
  ENTITIES, parseBody, parseFilters, parsePaging,
} from './mapping.js';
import { createStudio } from './studio.js';
import { createMcp } from './mcp.js';
import { TokenStore, isAdmin, isAgent } from './tokens.js';
import {
  AuditLog, COOKIE_NAME, RateLimiter, SessionStore,
} from './security.js';

const MAX_BODY = 100 * 1024;
const REPLY = Symbol('reply');
const reply = (status, body) => ({ [REPLY]: true, status, body });

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

async function readJson(req) {
  const ctype = (req.headers['content-type'] || '').split(';')[0].trim();
  if (ctype !== 'application/json') throw new HttpError(415, 'unsupported_media_type', 'Content-Type must be application/json');
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) throw new HttpError(413, 'payload_too_large', 'Body too large');
    chunks.push(c);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'invalid_json', 'Body is not valid JSON');
  }
}

const idParam = (v) => {
  if (!/^\d{1,12}$/.test(v)) throw new HttpError(404, 'not_found', 'Not found');
  return Number(v);
};

/**
 * @param {{config:object, backend:object, audit?:AuditLog}} deps
 */
export function createApp({ config, backend, audit }) {
  const sessions = new SessionStore({ secret: config.sessionSecret, ttlSeconds: config.sessionTtlSeconds });
  const audit_ = audit ?? new AuditLog(config.logDir);
  const limitIp = new RateLimiter({ max: config.loginMaxAttempts * 4, windowSeconds: config.loginWindowSeconds });
  const limitPair = new RateLimiter({ max: config.loginMaxAttempts, windowSeconds: config.loginWindowSeconds });
  let statsCache = null;
  const studio = createStudio(config);
  const tokens = new TokenStore(config.dataDir);
  const mcpAudit = new AuditLog(config.logDir, 'mcp.jsonl');

  const mcpStore = new McpStore(config.dataDir);
  const mcp = createMcp({ config, backend, store: mcpStore, audit: audit_ });
  const MOCK_TOKEN = 'itsm_pat_mock_test_agent_token_not_for_production';
  if (config.mock && !mcpStore.find(MOCK_TOKEN)) {
    // Seed (#13): one test client + token for the test agent user. Mock mode only.
    backend.checkCredentials('alice', config.mockPassword).then((u) => {
      if (u) mcpStore.createToken(u, { name: 'Test agent (mock)', scopes: ['read', 'write'], expiresInDays: 365 }, MOCK_TOKEN);
    });
  }

  const clientIp = (req) => {
    if (config.trustProxy) {
      const xff = req.headers['x-forwarded-for'];
      if (xff) return String(xff).split(',').pop().trim(); // last hop = added by our Caddy
    }
    return req.socket.remoteAddress || 'unknown';
  };

  const cookieAttrs = (maxAge) =>
    `Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${config.cookieSecure ? '; Secure' : ''}`;

  const mcp = createMcp({ config, backend, store: tokens, audit: mcpAudit, getStats: () => getStats(), clientIp });

  /** @type {Array<{method:string,re:RegExp,keys:string[],auth:boolean,fn:Function}>} */
  const routes = [];
  const route = (method, path, auth, fn) => {
    const keys = [];
    const re = new RegExp(`^${path.replace(/:(\w+)/g, (_, k) => (keys.push(k), '([^/]+)'))}$`);
    routes.push({ method, re, keys, auth, fn });
  };

  // ---- auth
  route('POST', '/api/auth/login', false, async (ctx) => {
    const { login, password } = ctx.body ?? {};
    if (typeof login !== 'string' || typeof password !== 'string' || !login || !password || login.length > 200 || password.length > 512) {
      throw new HttpError(400, 'validation_failed', 'login and password are required strings');
    }
    const ip = clientIp(ctx.req);
    const ua = String(ctx.req.headers['user-agent'] || '').slice(0, 200);
    const pairKey = `${ip}|${login.toLowerCase()}`;
    const wait = Math.max(limitIp.blockedFor(ip), limitPair.blockedFor(pairKey));
    if (wait) {
      audit_.write('login_rate_limited', { login, ip, userAgent: ua });
      ctx.res.setHeader('Retry-After', String(wait));
      const minutes = Math.max(1, Math.ceil(wait / 60));
      throw new HttpError(429, 'rate_limited', `Too many attempts, try again in ${minutes} min`, { retryAfterSeconds: wait });
    }
    const user = await backend.checkCredentials(login, password);
    if (!user) {
      limitIp.fail(ip);
      limitPair.fail(pairKey);
      audit_.write('login_failed', { login, ip, userAgent: ua, reason: 'invalid_credentials' });
      throw new HttpError(401, 'invalid_credentials', 'Wrong username or password');
    }
    limitPair.clear(pairKey);
    const token = sessions.create(user);
    audit_.write('login', { login: user.login, ip, userAgent: ua });
    ctx.res.setHeader('Set-Cookie', `${COOKIE_NAME}=${token}; ${cookieAttrs(config.sessionTtlSeconds)}`);
    return { user: publicUser(user) };
  });

  route('POST', '/api/auth/logout', false, async (ctx) => {
    const s = sessions.verify(parseCookies(ctx.req.headers.cookie)[COOKIE_NAME]);
    if (s) {
      audit_.write('logout', { login: s.user.login, ip: clientIp(ctx.req) });
      sessions.destroy(parseCookies(ctx.req.headers.cookie)[COOKIE_NAME]);
    }
    ctx.res.setHeader('Set-Cookie', `${COOKIE_NAME}=; ${cookieAttrs(0)}`);
    return reply(204);
  });

  const publicUser = (u) => ({ login: u.login, name: u.name, email: u.email, roles: u.roles });
  route('GET', '/api/me', true, (ctx) => publicUser(ctx.session.user));
  route('GET', '/healthz', false, () => ({ ok: true, mode: backend.mode }));

  // ---- generic entity routes
  const base = (ent) => `/api/${ent.path}`;
  for (const ent of Object.values(ENTITIES)) {
    route('GET', base(ent), true, async (ctx) => {
      const { limit, offset } = parsePaging(ctx.query);
      const { q, filters } = parseFilters(ent, ctx.query);
      const { items, total } = await backend.list(ent, { q, filters, limit, offset });
      return { items, total, limit, offset };
    });
    route('GET', `${base(ent)}/:id`, true, (ctx) => backend.get(ent, idParam(ctx.params.id)));
    if (ent.create) {
      route('POST', base(ent), true, async (ctx) =>
        reply(201, await backend.create(ent, parseBody(ent, ctx.body, 'create'), ctx.session.user)));
    }
    if (ent.update) {
      route('PATCH', `${base(ent)}/:id`, true, (ctx) =>
        backend.update(ent, idParam(ctx.params.id), parseBody(ent, ctx.body, 'update'), ctx.session.user));
    }
  }

  route('POST', '/api/incidents/:id/comments', true, async (ctx) => {
    const id = idParam(ctx.params.id);
    const msg = ctx.body?.message;
    if (typeof msg !== 'string' || !msg.trim() || msg.length > 10000) {
      throw new HttpError(400, 'validation_failed', 'message must be a non-empty string (max 10000 chars)');
    }
    return reply(201, await backend.addComment(ENTITIES.incidents, id, msg, ctx.session.user));
  });

  async function getStats() {
    if (statsCache && statsCache.at > Date.now() - 30_000) return statsCache.body;
    const [incidents, requests, changes] = await Promise.all([
      backend.counts(ENTITIES.incidents, ['status', 'priority']),
      backend.counts(ENTITIES.requests, ['status', 'priority']),
      backend.counts(ENTITIES.changes, ['status']),
    ]);
    const body = {
      generatedAt: new Date().toISOString(),
      incidents: { total: incidents.total, byStatus: incidents.status, byPriority: incidents.priority },
      requests: { total: requests.total, byStatus: requests.status, byPriority: requests.priority },
      changes: { total: changes.total, byStatus: changes.status },
    };
    statsCache = { at: Date.now(), body };
    return body;
  }
  route('GET', '/api/stats/summary', true, () => getStats());

  // ---- access tokens (Profile > Access tokens) and MCP admin
  const requireAgent = (ctx) => {
    if (!isAgent(ctx.session.user)) throw new HttpError(403, 'forbidden', 'Your role cannot use access tokens');
  };
  const requireAdmin = (ctx) => {
    if (!isAdmin(ctx.session.user)) throw new HttpError(403, 'forbidden', 'Administrator role required');
  };
  const tokenAudit = (ctx, event, extra = {}) => audit_.write(event, { login: ctx.session.user.login, ip: clientIp(ctx.req), ...extra });
  route('GET', '/api/tokens', true, (ctx) => {
    requireAgent(ctx);
    return { items: tokens.list(ctx.session.user.login) };
  });
  route('POST', '/api/tokens', true, (ctx) => {
    requireAgent(ctx);
    const { token, meta } = tokens.create(ctx.session.user, ctx.body ?? {});
    tokenAudit(ctx, 'token_created', { token: meta.id, scope: meta.scope, expiresAt: meta.expiresAt });
    return reply(201, { ...meta, token }); // the only time the plain token is ever returned
  });
  route('DELETE', '/api/tokens/:id', true, (ctx) => {
    requireAgent(ctx);
    tokens.revoke(ctx.params.id, ctx.session.user.login);
    tokenAudit(ctx, 'token_revoked', { token: ctx.params.id });
    return reply(204);
  });
  route('GET', '/api/admin/mcp', true, (ctx) => {
    requireAdmin(ctx);
    return {
      enabled: config.mcpEnabled && tokens.enabled, endpoint: `${config.publicUrl}/mcp`,
      tokens: tokens.listAll(), clients: tokens.clients(),
      limits: { perMinute: config.mcpRatePerMinute, writesPerMinute: config.mcpWriteRatePerMinute },
    };
  });
  route('PATCH', '/api/admin/mcp', true, (ctx) => {
    requireAdmin(ctx);
    if (typeof ctx.body?.enabled !== 'boolean') throw new HttpError(400, 'validation_failed', 'enabled must be true or false');
    tokens.setEnabled(ctx.body.enabled);
    tokenAudit(ctx, 'mcp_toggled', { enabled: ctx.body.enabled });
    return { enabled: config.mcpEnabled && tokens.enabled };
  });
  route('DELETE', '/api/admin/mcp/tokens/:id', true, (ctx) => {
    requireAdmin(ctx);
    tokens.revoke(ctx.params.id, null);
    tokenAudit(ctx, 'token_revoked', { token: ctx.params.id, byAdmin: true });
    return reply(204);
  });
  route('GET', '/api/admin/mcp/logs', true, async (ctx) => {
    requireAdmin(ctx);
    await mcpAudit.flush();
    const limit = parsePaging(ctx.query).limit;
    let lines = [];
    try { lines = readFileSync(mcpAudit.file, 'utf8').trim().split('\n').filter(Boolean).slice(-limit).reverse(); } catch { /* no log yet */ }
    return { items: lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean) };
  });

  // ---- MCP server (Streamable HTTP) + access tokens + admin
  const requireAdmin = (ctx) => {
    if (!isAdmin(ctx.session.user.roles)) throw new HttpError(403, 'forbidden', 'Administrator role required');
  };
  const mcpAudit = (ctx, event, extra = {}) => audit_.write(event, { login: ctx.session.user.login, ip: clientIp(ctx.req), ...extra });

  route('POST', '/mcp', false, async (ctx) => {
    const auth = String(ctx.req.headers.authorization || '');
    const m = /^Bearer (\S+)$/i.exec(auth);
    const rec = m ? mcpStore.find(m[1]) : null;
    if (!rec) {
      ctx.res.setHeader('WWW-Authenticate', 'Bearer realm="ITSM"');
      audit_.write('mcp_auth_failed', { ip: clientIp(ctx.req) });
      throw new HttpError(401, 'unauthenticated', 'A valid access token is required');
    }
    if (!mcpStore.settings.enabled) throw new HttpError(403, 'mcp_disabled', 'The MCP server is switched off');
    mcpStore.touch(rec);
    const out = await mcp.handle(rec, ctx.body, ctx.req.headers['mcp-session-id']);
    for (const [k, v] of Object.entries(out.headers ?? {})) ctx.res.setHeader(k, v);
    return reply(out.status, out.body);
  });

  route('GET', '/api/tokens', true, (ctx) => ({ items: mcpStore.listFor(ctx.session.user.login) }));
  route('POST', '/api/tokens', true, async (ctx) => {
    const u = ctx.session.user;
    if (u.impersonatedBy) throw new HttpError(403, 'forbidden', 'Impersonation sessions cannot create access tokens');
    if (!isAgent(u.roles)) throw new HttpError(403, 'forbidden', 'Your role cannot create access tokens');
    const { name, scopes, expiresInDays = 30 } = ctx.body ?? {};
    if (typeof name !== 'string' || !name.trim() || name.length > 80) throw new HttpError(400, 'validation_failed', 'name is required (max 80 chars)');
    if (!Array.isArray(scopes) || !scopes.length || !scopes.every((x) => SCOPES.includes(x))) throw new HttpError(400, 'validation_failed', `scopes must be a list of: ${SCOPES.join(', ')}`);
    if (!Number.isInteger(expiresInDays) || expiresInDays < 1 || expiresInDays > 365) throw new HttpError(400, 'validation_failed', 'expiresInDays must be 1-365');
    if (mcpStore.activeCount(u.login) >= MAX_TOKENS_PER_USER) throw new HttpError(409, 'too_many_tokens', `Limit of ${MAX_TOKENS_PER_USER} active tokens reached; revoke one first`);
    const { secret, token } = mcpStore.createToken(u, { name: name.trim(), scopes: [...new Set(scopes)], expiresInDays });
    mcpAudit(ctx, 'token_created', { tokenId: token.id, name: token.name, scopes: token.scopes });
    return reply(201, { ...token, token: secret, note: 'Copy this token now. It is shown once and cannot be retrieved later.' });
  });
  route('POST', '/api/tokens/:id/revoke', true, (ctx) => {
    const t = mcpStore.revoke(ctx.params.id, ctx.session.user.login);
    if (!t) throw new HttpError(404, 'not_found', 'Not found');
    mcpAudit(ctx, 'token_revoked', { tokenId: t.id });
    return mcpStore.publicToken(t);
  });

  route('GET', '/api/mcp/admin', true, (ctx) => {
    requireAdmin(ctx);
    return {
      serverUrl: config.mcpPublicUrl,
      settings: mcpStore.settings,
      activeSessions: mcp.sessionCount(),
      tools: mcp.docs(),
      clients: mcpStore.listAll(),
      approvals: mcpStore.state.approvals.slice(-100).reverse().map(mcp.publicApproval),
    };
  });
  route('PATCH', '/api/mcp/settings', true, (ctx) => {
    requireAdmin(ctx);
    const { enabled, disabledTools } = ctx.body ?? {};
    const patch = {};
    if (enabled !== undefined) {
      if (typeof enabled !== 'boolean') throw new HttpError(400, 'validation_failed', 'enabled must be boolean');
      patch.enabled = enabled;
    }
    if (disabledTools !== undefined) {
      const known = new Set(mcp.tools.map((t) => t.name));
      if (!Array.isArray(disabledTools) || !disabledTools.every((n) => known.has(n))) throw new HttpError(400, 'validation_failed', 'disabledTools must be a list of tool names');
      patch.disabledTools = [...new Set(disabledTools)];
    }
    if (!Object.keys(patch).length) throw new HttpError(400, 'validation_failed', 'nothing to update');
    mcpAudit(ctx, 'mcp_settings', patch);
    return mcpStore.updateSettings(patch);
  });
  route('POST', '/api/mcp/clients/:id/revoke', true, (ctx) => {
    requireAdmin(ctx);
    const t = mcpStore.revoke(ctx.params.id);
    if (!t) throw new HttpError(404, 'not_found', 'Not found');
    mcpAudit(ctx, 'token_revoked', { tokenId: t.id, owner: t.login, byAdmin: true });
    return mcpStore.publicToken(t);
  });
  route('POST', '/api/mcp/clients/:id/disable', true, (ctx) => {
    requireAdmin(ctx);
    const disabled = ctx.body?.disabled !== false;
    const t = mcpStore.setDisabled(ctx.params.id, disabled);
    if (!t) throw new HttpError(404, 'not_found', 'Not found');
    mcpAudit(ctx, 'mcp_client_kill_switch', { tokenId: t.id, disabled });
    return mcpStore.publicToken(t);
  });
  route('GET', '/api/mcp/logs', true, async (ctx) => {
    requireAdmin(ctx);
    return { items: await mcp.readLogs(100) };
  });
  route('POST', '/api/mcp/approvals/:id/decision', true, async (ctx) => {
    requireAdmin(ctx);
    return mcp.decideApproval(ctx.params.id, ctx.body?.decision, ctx.session.user);
  });

  // ---- studio (proxy to the AI builder; the service token never leaves this server)
  const studioAudit = (ctx, event, extra = {}) => audit_.write(event, { login: ctx.session.user.login, ip: clientIp(ctx.req), ...extra });
  route('POST', '/api/studio/sessions', true, async (ctx) => {
    const s = await studio.start(ctx.session.user, ctx.body);
    studioAudit(ctx, 'studio_start', { mode: s.mode, session: s.id });
    return reply(201, s);
  });
  route('GET', '/api/studio/sessions/:id', true, (ctx) => studio.get(ctx.session.user, ctx.params.id));
  route('POST', '/api/studio/sessions/:id/answers', true, (ctx) => studio.answers(ctx.session.user, ctx.params.id, ctx.body));
  route('POST', '/api/studio/sessions/:id/plan', true, async (ctx) => {
    const out = await studio.plan(ctx.session.user, ctx.params.id, ctx.body);
    studioAudit(ctx, 'studio_plan', { session: ctx.params.id, decision: ctx.body?.decision });
    return out;
  });
  route('POST', '/api/studio/sessions/:id/gates/:gate', true, async (ctx) => {
    const out = await studio.gate(ctx.session.user, ctx.params.id, ctx.params.gate, ctx.body);
    studioAudit(ctx, 'studio_gate', { session: ctx.params.id, gate: ctx.params.gate, decision: ctx.body?.decision });
    return out;
  });
  route('GET', '/api/studio/sessions/:id/checkpoints/:cp', true, (ctx) => studio.checkpoint(ctx.session.user, ctx.params.id, ctx.params.cp));
  route('POST', '/api/studio/sessions/:id/checkpoints/:cp/restore', true, async (ctx) => {
    const out = await studio.restore(ctx.session.user, ctx.params.id, ctx.params.cp);
    studioAudit(ctx, 'studio_restore', { session: ctx.params.id, checkpoint: ctx.params.cp });
    return out;
  });

  // ---- request pipeline
  function applyCors(req, res) {
    const origin = req.headers.origin;
    if (!origin) return true;
    const allowed = config.allowedOrigins.includes(origin);
    if (allowed) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.setHeader('Access-Control-Max-Age', '600');
    }
    res.setHeader('Vary', 'Origin');
    return allowed;
  }

  function send(res, status, body) {
    if (status === 204 || body === undefined) {
      res.writeHead(status);
      res.end();
      return;
    }
    const payload = JSON.stringify(body);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(payload) });
    res.end(payload);
  }

  async function handle(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      const url = new URL(req.url, 'http://x');
      if (url.pathname === '/mcp') return await mcp.handleHttp(req, res);
      const originOk = applyCors(req, res);
      if (req.method === 'OPTIONS') {
        if (!originOk) throw new HttpError(403, 'origin_not_allowed', 'Origin not allowed');
        return send(res, 204);
      }
      if (!originOk && req.method !== 'GET') throw new HttpError(403, 'origin_not_allowed', 'Origin not allowed');

      let matchedPath = false;
      for (const r of routes) {
        const m = r.re.exec(url.pathname);
        if (!m) continue;
        matchedPath = true;
        if (r.method !== req.method) continue;
        const ctx = {
          req, res, query: Object.fromEntries(url.searchParams), params: Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])),
          body: undefined, session: null,
        };
        if (r.auth) {
          const s = sessions.verify(parseCookies(req.headers.cookie)[COOKIE_NAME]);
          if (!s) throw new HttpError(401, 'unauthenticated', 'Login required');
          ctx.session = s;
        }
        if (req.method === 'POST' || req.method === 'PATCH') {
          if (url.pathname !== '/api/auth/logout') ctx.body = await readJson(req);
        }
        const out = await r.fn(ctx);
        if (out?.[REPLY]) return send(res, out.status, out.body);
        return send(res, 200, out);
      }
      throw matchedPath
        ? new HttpError(405, 'method_not_allowed', 'Method not allowed')
        : new HttpError(404, 'not_found', 'Not found');
    } catch (e) {
      if (e instanceof HttpError) {
        return send(res, e.status, { error: { code: e.code, message: scrub(e.message), ...(e.details ? { details: e.details } : {}) } });
      }
      console.error(e);
      return send(res, 500, { error: { code: 'internal_error', message: 'Internal server error' } });
    }
  }

  const server = createServer(handle);
  server.requestTimeout = 30_000;
  server.headersTimeout = 10_000;
  return {
    server,
    audit: audit_,
    mcpAudit,
    tokens,
    sessions,
    mcpStore,
    async close() {
      sessions.close();
      await new Promise((r) => server.close(r));
      server.closeAllConnections?.();
      await audit_.flush();
      await mcpAudit.flush();
    },
  };
}
