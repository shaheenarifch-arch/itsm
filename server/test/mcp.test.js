import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { start } from './helpers.js';
import { maskArgs } from '../src/mcp.js';

let rpcId = 1;
/** Minimal MCP client over Streamable HTTP. */
function client(s, token) {
  let sid;
  const post = async (method, params, { notify = false, raw } = {}) => {
    const body = raw ?? { jsonrpc: '2.0', ...(notify ? {} : { id: rpcId++ }), method, params };
    const res = await fetch(`${s.base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(sid ? { 'Mcp-Session-Id': sid } : {}) },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
  };
  const init = async () => {
    const r = await post('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    sid = r.headers.get('mcp-session-id');
    await post('notifications/initialized', undefined, { notify: true });
    return r;
  };
  const tool = async (name, args) => (await post('tools/call', { name, arguments: args })).body.result;
  const data = (r) => r.structuredContent;
  return { post, init, tool, data };
}

async function mkToken(s, user, scopes = ['read', 'write'], extra = {}) {
  await s.login(user, 'demo');
  const r = await s.call('POST', '/api/tokens', { name: `${user} token`, scopes, ...extra }, { Origin: 'https://itsm.getservices.ai' });
  s.clearCookie();
  return r;
}

test('tokens: shown once, stored hashed, scoped, expiring, revocable', async () => {
  const s = await start();
  try {
    const r = await mkToken(s, 'alice', ['read'], { expiresInDays: 7 });
    assert.equal(r.status, 201);
    assert.match(r.body.token, /^itsm_pat_/);
    assert.deepEqual(r.body.scopes, ['read']);
    const file = readFileSync(join(s.config.dataDir, 'mcp-state.json'), 'utf8');
    assert.ok(!file.includes(r.body.token), 'secret must not be stored');
    await s.login('alice', 'demo');
    const list = await s.call('GET', '/api/tokens');
    assert.ok(!JSON.stringify(list.body).includes(r.body.token));
    assert.ok(!JSON.stringify(list.body).includes('hash'));
    // validation
    assert.equal((await s.call('POST', '/api/tokens', { name: 'x', scopes: ['admin'] })).status, 400);
    assert.equal((await s.call('POST', '/api/tokens', { name: 'x', scopes: ['read'], expiresInDays: 9999 })).status, 400);
    // works, then revoke
    const c = client(s, r.body.token);
    assert.equal((await c.init()).status, 200);
    assert.equal((await s.call('POST', `/api/tokens/${r.body.id}/revoke`, {})).status, 200);
    assert.equal((await c.post('tools/list')).status, 401);
    // expired
    const t = s.app.mcpStore.state.tokens.find((x) => x.name === 'alice token');
    const e = await s.call('POST', '/api/tokens', { name: 'short', scopes: ['read'], expiresInDays: 1 });
    s.app.mcpStore.state.tokens.find((x) => x.id === e.body.id).expiresAt = new Date(Date.now() - 1000).toISOString();
    assert.equal((await client(s, e.body.token).post('ping')).status, 401);
    assert.ok(t.revokedAt);
  } finally { await s.close(); }
});

test('tokens: others cannot revoke mine; portal users and impersonation cannot create', async () => {
  const s = await start();
  try {
    const a = await mkToken(s, 'alice');
    await s.login('bob', 'demo');
    assert.equal((await s.call('POST', `/api/tokens/${a.body.id}/revoke`, {})).status, 404);
    assert.equal((await s.call('GET', '/api/tokens')).body.items.length, 0);
    assert.equal((await mkToken(s, 'dave')).status, 403);
    // impersonation session
    const sess = s.app.sessions.create({ login: 'alice', name: 'A', roles: ['Support Agent'], impersonatedBy: 'carol' });
    const res = await fetch(`${s.base}/api/tokens`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: `itsm_session=${sess}` }, body: JSON.stringify({ name: 'x', scopes: ['read'] }) });
    assert.equal(res.status, 403);
  } finally { await s.close(); }
});

test('spec: auth, initialize, lists, errors', async () => {
  const s = await start();
  try {
    assert.equal((await client(s).post('ping')).status, 401);
    assert.equal((await client(s, 'itsm_pat_nope').post('ping')).status, 401);
    const { body: { token } } = await mkToken(s, 'alice');
    const c = client(s, token);
    const i = await c.init();
    assert.equal(i.body.jsonrpc, '2.0');
    assert.equal(i.body.result.protocolVersion, '2025-06-18');
    assert.equal(i.body.result.serverInfo.name, 'ITSM');
    assert.ok(i.body.result.capabilities.tools && i.body.result.capabilities.resources && i.body.result.capabilities.prompts);
    assert.ok(i.headers.get('mcp-session-id'));
    assert.equal((await c.post('notifications/initialized', undefined, { notify: true })).status, 202);
    assert.deepEqual((await c.post('ping')).body.result, {});

    const tl = (await c.post('tools/list')).body.result.tools;
    assert.ok(tl.length >= 10);
    for (const t of tl) {
      assert.equal(t.inputSchema.type, 'object');
      assert.ok(t.description);
      assert.ok(!/itop|bhaddru/i.test(JSON.stringify(t)), 'no engine/agent names in tool metadata');
    }
    const rl = (await c.post('resources/list')).body.result.resources;
    assert.ok(rl.some((r) => r.uri.startsWith('itsm://incident/')));
    assert.ok((await c.post('resources/templates/list')).body.result.resourceTemplates.length);
    const rr = (await c.post('resources/read', { uri: 'itsm://incident/1' })).body.result.contents[0];
    assert.equal(JSON.parse(rr.text).id, 1);
    assert.equal((await c.post('resources/read', { uri: 'itsm://incident/99999' })).body.error.code, -32002);
    assert.equal((await c.post('resources/read', { uri: 'file:///etc/passwd' })).body.error.code, -32002);
    assert.ok((await c.post('prompts/list')).body.result.prompts.length >= 3);
    const pg = (await c.post('prompts/get', { name: 'triage_incident', arguments: { id: '1' } })).body.result;
    assert.equal(pg.messages[0].role, 'user');
    assert.equal((await c.post('prompts/get', { name: 'triage_incident', arguments: {} })).body.error.code, -32602);

    assert.equal((await c.post('nope/method')).body.error.code, -32601);
    assert.equal((await c.post(null, null, { raw: [{ jsonrpc: '2.0', id: 1, method: 'ping' }] })).status, 400);
    assert.equal((await c.post(null, null, { raw: { id: 1, method: 'ping' } })).body.error.code, -32600);
    assert.equal((await c.post('tools/call', { name: 'does_not_exist', arguments: {} })).body.error.code, -32602);
    const bad = await c.tool('get_record', { type: 'incident' });
    assert.equal(bad.isError, true);
    const unk = await c.tool('list_incidents', { bogus: 1 });
    assert.equal(unk.isError, true);
    const res = await fetch(`${s.base}/mcp`, { method: 'GET', headers: { Authorization: `Bearer ${token}` } });
    assert.equal(res.status, 405);
    // bad session id
    const stale = client(s, token);
    await stale.init();
    const c2 = client(s, token);
    const r404 = await fetch(`${s.base}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'Mcp-Session-Id': 'bogus' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) });
    assert.equal(r404.status, 404);
    assert.ok(c2);
  } finally { await s.close(); }
});

test('read tools work on mock data', async () => {
  const s = await start();
  try {
    const { body: { token } } = await mkToken(s, 'alice', ['read']);
    const c = client(s, token);
    await c.init();
    const inc = c.data(await c.tool('list_incidents', { q: 'vpn' }));
    assert.equal(inc.total, 2);
    const one = c.data(await c.tool('get_record', { type: 'incident', id: 1 }));
    assert.equal(one.uri, 'itsm://incident/1');
    const byRef = c.data(await c.tool('get_record', { type: 'incident', id: one.ref }));
    assert.equal(byRef.id, 1);
    assert.ok(c.data(await c.tool('search', { query: 'vpn' })).results.length > 0);
    assert.ok(c.data(await c.tool('lookup_ci', {})).items.length > 0);
    assert.equal(c.data(await c.tool('stats', {})).incidents.total, 12);
    const mine = c.data(await c.tool('my_work', {}));
    assert.ok(mine.incidents.items.every((i) => i.agent?.id === 1));
  } finally { await s.close(); }
});

test('permissions: read token has no write tools; portal role is refused', async () => {
  const s = await start();
  try {
    const { body: { token } } = await mkToken(s, 'alice', ['read']);
    const c = client(s, token);
    await c.init();
    const names = (await c.post('tools/list')).body.result.tools.map((t) => t.name);
    assert.ok(names.includes('list_incidents') && !names.includes('create_incident') && !names.includes('close_incidents'));
    const r = await c.post('tools/call', { name: 'create_incident', arguments: { title: 'x', description: 'y' } });
    assert.equal(r.body.error.code, -32602);
    assert.equal(s.app.mcpStore.state.tokens.filter((t) => t.login === 'alice' && t.name === 'alice token').length, 1);
    // a portal user's stored token (should never exist) is still refused at call time
    const rec = s.app.mcpStore.createToken({ login: 'dave', name: 'Dave', roles: ['Portal user'] }, { name: 'p', scopes: ['read', 'write'], expiresInDays: 1 });
    const pc = client(s, rec.secret);
    await pc.init();
    assert.equal((await pc.tool('stats', {})).isError, true);
  } finally { await s.close(); }
});

test('write tools: preview, create, update, assign, comment, audit', async () => {
  const s = await start();
  try {
    const { body: { token } } = await mkToken(s, 'bob');
    const c = client(s, token);
    await c.init();
    const before = c.data(await c.tool('list_incidents', {})).total;
    const pv = c.data(await c.tool('create_incident', { title: 'MCP made', description: 'd', preview: true }));
    assert.equal(pv.preview, true);
    assert.equal(c.data(await c.tool('list_incidents', {})).total, before, 'preview changes nothing');
    const made = c.data(await c.tool('create_incident', { title: 'MCP made', description: 'd', impact: 1, urgency: 1 }));
    assert.equal(made.caller.name, 'Bob Nguyen', 'runs as the token owner');
    const pa = c.data(await c.tool('assign', { id: made.id, agent: 1, preview: true }));
    assert.equal(pa.changes.agent.to, 1);
    assert.equal(c.data(await c.tool('get_record', { type: 'incident', id: made.id })).agent, null);
    assert.equal(c.data(await c.tool('assign', { id: made.id, agent: 1 })).agent.id, 1);
    assert.equal(c.data(await c.tool('update_incident', { id: made.id, status: 'assigned' })).status, 'assigned');
    assert.equal((await c.tool('update_incident', { id: made.id, status: 'closed' })).isError, true);
    assert.ok(c.data(await c.tool('add_comment', { id: made.id, message: 'hello' })).message);
    assert.equal((await c.tool('add_comment', { id: made.id, message: '  ' })).isError, true);
    assert.equal((await c.tool('assign', { id: 99999, agent: 1 })).isError, true);
    // audit
    await s.app.audit.flush();
    const log = readFileSync(join(s.config.logDir, 'auth.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.event === 'mcp_call');
    assert.ok(log.some((e) => e.tool === 'create_incident' && e.user === 'bob' && e.client === 'bob token' && e.result === 'ok'));
    assert.ok(log.some((e) => e.tool === 'assign' && e.result === 'error'));
  } finally { await s.close(); }
});

test('approval-required tools never apply without approval', async () => {
  const s = await start();
  try {
    const { body: { token } } = await mkToken(s, 'alice');
    const c = client(s, token);
    await c.init();
    const out = c.data(await c.tool('close_incidents', { ids: [1, 2], reason: 'cleanup' }));
    assert.equal(out.status, 'pending_approval');
    const status = async (id) => c.data(await c.tool('get_record', { type: 'incident', id })).status;
    const s1 = await status(1);
    assert.notEqual(s1, 'closed');
    assert.equal((await c.tool('close_incidents', { ids: [] })).isError, true);
    // non-admin cannot decide; MCP has no approve tool
    await s.login('bob', 'demo');
    assert.equal((await s.call('POST', `/api/mcp/approvals/${out.approvalId}/decision`, { decision: 'approve' })).status, 403);
    assert.equal(await status(1), s1);
    // admin rejects -> still unchanged; second pending approved -> applied
    await s.login('carol', 'demo');
    const rej = await s.call('POST', `/api/mcp/approvals/${out.approvalId}/decision`, { decision: 'reject' });
    assert.equal(rej.body.status, 'rejected');
    assert.equal(await status(1), s1);
    assert.equal((await s.call('POST', `/api/mcp/approvals/${out.approvalId}/decision`, { decision: 'approve' })).status, 409);
    const out2 = c.data(await c.tool('close_incidents', { ids: [1] }));
    const ok = await s.call('POST', `/api/mcp/approvals/${out2.approvalId}/decision`, { decision: 'approve' });
    assert.equal(ok.body.status, 'approved');
    assert.equal(await status(1), 'closed');
    const admin = await s.call('GET', '/api/mcp/admin');
    assert.equal(admin.body.approvals.length, 2);
  } finally { await s.close(); }
});

test('rate limit per client, kill switch, global off switch, tool disable', async () => {
  const { testConfig } = await import('./helpers.js');
  const s = await start({ config: testConfig({ ITSM_MCP_RATE_PER_MINUTE: '5' }) });
  try {
    const { body: { token, id } } = await mkToken(s, 'alice');
    const c = client(s, token);
    await c.init(); // 1
    for (let i = 0; i < 4; i += 1) assert.equal((await c.post('ping')).status, 200);
    const limited = await c.post('ping');
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get('retry-after')) > 0);
    // another client is unaffected
    const { body: { token: t2 } } = await mkToken(s, 'bob');
    const c2 = client(s, t2);
    assert.equal((await c2.init()).status, 200);

    await s.login('carol', 'demo');
    assert.equal((await s.call('GET', '/api/mcp/admin')).body.clients.length, 3); // incl. the mock seed client
    assert.equal((await s.call('POST', `/api/mcp/clients/${id}/disable`, { disabled: true })).status, 200);
    assert.equal((await client(s, token).post('ping')).status, 401, 'kill switch');
    assert.equal((await s.call('POST', `/api/mcp/clients/${id}/disable`, { disabled: false })).status, 200);

    assert.equal((await s.call('PATCH', '/api/mcp/settings', { disabledTools: ['stats'] })).status, 200);
    assert.ok(!(await c2.post('tools/list')).body.result.tools.some((t) => t.name === 'stats'));
    assert.equal((await s.call('PATCH', '/api/mcp/settings', { disabledTools: ['nope'] })).status, 400);
    assert.equal((await s.call('PATCH', '/api/mcp/settings', { enabled: false })).status, 200);
    assert.equal((await c2.post('ping')).status, 403);
    await s.login('bob', 'demo');
    assert.equal((await s.call('PATCH', '/api/mcp/settings', { enabled: true })).status, 403);
    assert.equal((await s.call('GET', '/api/mcp/logs')).status, 403);
  } finally { await s.close(); }
});

test('session cap', async () => {
  const { testConfig } = await import('./helpers.js');
  const s = await start({ config: testConfig({ ITSM_MCP_MAX_SESSIONS: '2' }) });
  try {
    const { body: { token } } = await mkToken(s, 'alice');
    assert.equal((await client(s, token).init()).status, 200);
    assert.equal((await client(s, token).init()).status, 200);
    assert.equal((await client(s, token).init()).status, 503);
  } finally { await s.close(); }
});

test('leak tests: tokens are bound to their owner; secrets masked in audit', async () => {
  const s = await start();
  try {
    const a = await mkToken(s, 'alice');
    const b = await mkToken(s, 'bob');
    const ca = client(s, a.body.token);
    await ca.init();
    // Bob's session id is useless with Alice's token
    const cb = client(s, b.body.token);
    const ib = await cb.init();
    const res = await fetch(`${s.base}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${a.body.token}`, 'Mcp-Session-Id': ib.headers.get('mcp-session-id') }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) });
    assert.equal(res.status, 404);
    // writes are attributed to each token's own user
    const mine = (await ca.tool('create_incident', { title: 'A', description: 'a' })).structuredContent;
    assert.equal(mine.caller.name, 'Alice Morgan');
    // my_work is per owner
    const bw = (await cb.tool('my_work', {})).structuredContent;
    assert.ok(bw.incidents.items.every((i) => i.agent?.id === 2));
    // no token material anywhere in tool output, logs or admin view
    await s.login('carol', 'demo');
    const dump = JSON.stringify([(await s.call('GET', '/api/mcp/admin')).body, (await s.call('GET', '/api/mcp/logs')).body]);
    assert.ok(!dump.includes(a.body.token) && !dump.includes(b.body.token));
    assert.ok(!/itop/i.test(JSON.stringify((await s.call('GET', '/api/mcp/admin')).body)));
    assert.deepEqual(maskArgs({ password: 'x', nested: { apiKey: 'y', ok: 'z' }, authorization: 'Bearer q' }), { password: '***', nested: { apiKey: '***', ok: 'z' }, authorization: '***' });
  } finally { await s.close(); }
});

test('mock seed: test client + token for the test agent user', async () => {
  const s = await start();
  try {
    await new Promise((r) => setTimeout(r, 50));
    const c = client(s, 'itsm_pat_mock_test_agent_token_not_for_production');
    assert.equal((await c.init()).status, 200);
    assert.equal((await c.tool('stats', {})).isError, undefined);
  } finally { await s.close(); }
});

test('cross-origin browser POST to /mcp is refused', async () => {
  const s = await start();
  try {
    const res = await fetch(`${s.base}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' }, body: '{}' });
    assert.equal(res.status, 403);
  } finally { await s.close(); }
});
