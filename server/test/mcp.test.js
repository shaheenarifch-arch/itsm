import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { start, testConfig } from './helpers.js';

const rpc = (s, token, method, params, id = 1, headers = {}) => fetch(`${s.base}/mcp`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
  body: JSON.stringify({ jsonrpc: '2.0', ...(id === null ? {} : { id }), method, params }),
}).then(async (r) => { const t = await r.text(); return { status: r.status, headers: r.headers, body: t ? JSON.parse(t) : null }; });

async function tokenFor(s, user, scope = 'read', name = 'test') {
  s.clearCookie();
  assert.equal((await s.login(user)).status, 200);
  const r = await s.call('POST', '/api/tokens', { name, scope, expiresInDays: 7 });
  s.clearCookie();
  return r;
}
const init = (s, t) => rpc(s, t, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'inspector', version: '1' } });
const call = (s, t, name, args = {}) => rpc(s, t, 'tools/call', { name, arguments: args });

test('token lifecycle: shown once, hashed at rest, listed without secret, revocable', async () => {
  const s = await start();
  try {
    const r = await tokenFor(s, 'alice', 'write');
    assert.equal(r.status, 201);
    assert.match(r.body.token, /^itsm_pat_/);
    assert.ok(r.body.expiresAt);
    await s.login('alice');
    const list = await s.call('GET', '/api/tokens');
    assert.equal(list.body.items.length, 1);
    assert.ok(!JSON.stringify(list.body).includes(r.body.token));
    const state = readFileSync(s.app.tokens.file, 'utf8');
    assert.ok(!state.includes(r.body.token), 'plain token must not be stored');
    assert.equal((await s.call('DELETE', `/api/tokens/${r.body.id}`)).status, 204);
    s.clearCookie();
    assert.equal((await init(s, r.body.token)).status, 401);
  } finally { await s.close(); }
});

test('token creation rules: roles, scope, expiry', async () => {
  const s = await start();
  try {
    assert.equal((await tokenFor(s, 'dave')).status, 403); // portal user
    assert.equal((await s.call('POST', '/api/tokens', { name: 'x', scope: 'read' })).status, 401);
    await s.login('alice');
    assert.equal((await s.call('POST', '/api/tokens', { name: 'x', scope: 'admin' })).status, 400);
    assert.equal((await s.call('POST', '/api/tokens', { name: 'x', scope: 'read', expiresInDays: 400 })).status, 400);
    assert.equal((await s.call('POST', '/api/tokens', { name: '', scope: 'read' })).status, 400);
  } finally { await s.close(); }
});

test('expired token is rejected', async () => {
  const s = await start();
  try {
    const { body } = await tokenFor(s, 'alice');
    for (const t of s.app.tokens.state.tokens) t.expiresAt = new Date(Date.now() - 1000).toISOString();
    assert.equal((await init(s, body.token)).status, 401);
  } finally { await s.close(); }
});

test('spec conformance: initialize, notifications, ping, errors, lists', async () => {
  const s = await start();
  try {
    const { body: t } = await tokenFor(s, 'alice', 'write');
    const i = await init(s, t.token);
    assert.equal(i.status, 200);
    assert.equal(i.body.jsonrpc, '2.0');
    assert.equal(i.body.id, 1);
    assert.equal(i.body.result.protocolVersion, '2025-06-18');
    assert.ok(i.body.result.capabilities.tools && i.body.result.capabilities.resources && i.body.result.capabilities.prompts);
    assert.ok(i.body.result.serverInfo.name);
    const old = await rpc(s, t.token, 'initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'x', version: '1' } });
    assert.equal(old.body.result.protocolVersion, '2024-11-05');
    const unknownVer = await rpc(s, t.token, 'initialize', { protocolVersion: '1999-01-01' });
    assert.equal(unknownVer.body.result.protocolVersion, '2025-06-18');
    const note = await rpc(s, t.token, 'notifications/initialized', undefined, null);
    assert.equal(note.status, 202);
    assert.deepEqual((await rpc(s, t.token, 'ping')).body.result, {});
    const unk = await rpc(s, t.token, 'nope/nothing');
    assert.equal(unk.body.error.code, -32601);
    assert.equal(unk.body.id, 1);
    const bad = await fetch(`${s.base}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t.token}` }, body: '{oops' });
    assert.equal((await bad.json()).error.code, -32700);
    const inv = await fetch(`${s.base}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t.token}` }, body: '{"id":1}' });
    assert.equal((await inv.json()).error.code, -32600);
    const tl = (await rpc(s, t.token, 'tools/list')).body.result.tools;
    assert.ok(tl.length >= 9);
    for (const x of tl) {
      assert.ok(x.name && x.description);
      assert.equal(x.inputSchema.type, 'object');
    }
    const rl = (await rpc(s, t.token, 'resources/list')).body.result.resources;
    assert.ok(rl.every((r) => r.uri && r.name));
    assert.ok((await rpc(s, t.token, 'resources/templates/list')).body.result.resourceTemplates.length >= 4);
    const rr = await rpc(s, t.token, 'resources/read', { uri: 'itsm://incident/1' });
    assert.match(rr.body.result.contents[0].text, /"id":1/);
    assert.equal((await rpc(s, t.token, 'resources/read', { uri: 'itsm://incident/99999' })).body.error.code, -32002);
    assert.equal((await rpc(s, t.token, 'resources/read', { uri: 'file:///etc/passwd' })).body.error.code, -32002);
    const pl = (await rpc(s, t.token, 'prompts/list')).body.result.prompts;
    assert.ok(pl.length >= 3);
    const pg = (await rpc(s, t.token, 'prompts/get', { name: 'triage_incident', arguments: { id: '1' } })).body.result;
    assert.equal(pg.messages[0].role, 'user');
    assert.equal((await rpc(s, t.token, 'prompts/get', { name: 'triage_incident', arguments: { id: 'x; rm' } })).body.error.code, -32602);
    const batch = await fetch(`${s.base}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t.token}` }, body: JSON.stringify([{ jsonrpc: '2.0', id: 1, method: 'ping' }, { jsonrpc: '2.0', id: 2, method: 'ping' }]) });
    assert.equal((await batch.json()).length, 2);
    assert.equal((await rpc(s, t.token, 'ping', undefined, 1, { 'Mcp-Protocol-Version': '1999-01-01' })).status, 400);
    const get = await fetch(`${s.base}/mcp`, { headers: { Authorization: `Bearer ${t.token}` } });
    assert.equal(get.status, 405);
  } finally { await s.close(); }
});

test('auth: no token / bad token / cookie only are 401 with challenge', async () => {
  const s = await start();
  try {
    const r = await rpc(s, null, 'ping');
    assert.equal(r.status, 401);
    assert.match(r.headers.get('www-authenticate'), /Bearer/);
    assert.equal((await rpc(s, 'itsm_pat_wrong', 'ping')).status, 401);
    await s.login('alice');
    const cookieOnly = await s.call('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'ping' });
    assert.equal(cookieOnly.status, 401);
    // PAT must not work on the REST API
    const { body: t } = await tokenFor(s, 'alice');
    const rest = await fetch(`${s.base}/api/incidents`, { headers: { Authorization: `Bearer ${t.token}` } });
    assert.equal(rest.status, 401);
  } finally { await s.close(); }
});

test('origin check protects /mcp', async () => {
  const s = await start();
  try {
    const { body: t } = await tokenFor(s, 'alice');
    assert.equal((await rpc(s, t.token, 'ping', undefined, 1, { Origin: 'https://evil.example' })).status, 403);
    assert.equal((await rpc(s, t.token, 'ping', undefined, 1, { Origin: 'https://itsm.getservices.ai' })).status, 200);
  } finally { await s.close(); }
});

test('read tools work and read-scope tokens cannot write', async () => {
  const s = await start();
  try {
    const { body: t } = await tokenFor(s, 'alice', 'read');
    const names = (await rpc(s, t.token, 'tools/list')).body.result.tools.map((x) => x.name);
    assert.ok(names.includes('search') && !names.includes('create_incident'));
    const sr = await call(s, t.token, 'search', { query: 'vpn' });
    assert.equal(sr.body.result.isError, false);
    assert.ok(sr.body.result.structuredContent.incident.total >= 1);
    assert.equal((await call(s, t.token, 'get_record', { type: 'incident', id: 1 })).body.result.structuredContent.id, 1);
    assert.equal((await call(s, t.token, 'list_incidents', { status: 'new', limit: 3 })).body.result.isError, false);
    assert.equal((await call(s, t.token, 'my_work')).body.result.isError, false);
    assert.equal((await call(s, t.token, 'lookup_ci', { query: 'srv' })).body.result.isError, false);
    assert.ok((await call(s, t.token, 'get_stats')).body.result.structuredContent.incidents);
    const w = await call(s, t.token, 'create_incident', { title: 'x', description: 'y' });
    assert.equal(w.body.result.isError, true);
    assert.match(w.body.result.content[0].text, /read scope/);
    assert.equal((await call(s, t.token, 'add_comment', { id: 1, message: 'hi' })).body.result.isError, true);
  } finally { await s.close(); }
});

test('input validation returns tool errors, unknown tool is a protocol error', async () => {
  const s = await start();
  try {
    const { body: t } = await tokenFor(s, 'alice', 'write');
    for (const [n, a] of [['get_record', { type: 'nope', id: 1 }], ['get_record', { type: 'incident', id: '1' }], ['search', {}], ['search', { query: 'a', extra: 1 }], ['list_incidents', { limit: 9999 }]]) {
      const r = await call(s, t.token, n, a);
      assert.equal(r.body.result.isError, true, `${n} ${JSON.stringify(a)}`);
    }
    assert.equal((await call(s, t.token, 'drop_database')).body.error.code, -32602);
  } finally { await s.close(); }
});

test('write tools: create, comment (marked), assign, safety rules', async () => {
  const s = await start();
  try {
    const { body: t } = await tokenFor(s, 'alice', 'write');
    await init(s, t.token);
    const c = await call(s, t.token, 'create_incident', { title: 'MCP made', description: 'from test' });
    assert.equal(c.body.result.isError, false);
    const id = c.body.result.structuredContent.id;
    assert.equal(c.body.result.structuredContent.caller.name, 'Alice Morgan');
    const cm = await call(s, t.token, 'add_comment', { id, message: 'hello' });
    assert.match(cm.body.result.structuredContent.message, /^\[via MCP: inspector\] hello/);
    const a = await call(s, t.token, 'assign_incident', { id, agent: 2, team: 1 });
    assert.equal(a.body.result.isError, false);
    assert.equal(a.body.result.structuredContent.agent.id, 2);
    assert.equal((await call(s, t.token, 'assign_incident', { id, agent: 99999 })).body.result.isError, true);
    assert.equal((await call(s, t.token, 'assign_incident', { id })).body.result.isError, true);
    assert.equal((await call(s, t.token, 'add_comment', { id: 99999, message: 'x' })).body.result.isError, true);
    // closed incidents are off limits
    await s.login('alice');
    await s.call('PATCH', `/api/incidents/${id}`, { status: 'closed' });
    s.clearCookie();
    const closed = await call(s, t.token, 'add_comment', { id, message: 'late' });
    assert.equal(closed.body.result.isError, true);
    assert.match(closed.body.result.content[0].text, /closed/);
  } finally { await s.close(); }
});

test('rate limits: overall and writes, with Retry-After', async () => {
  const s = await start({ config: testConfig({ ITSM_MCP_RATE_PER_MINUTE: '5', ITSM_MCP_WRITE_RATE_PER_MINUTE: '2' }) });
  try {
    const { body: t } = await tokenFor(s, 'alice', 'write');
    const results = [];
    for (let k = 0; k < 2; k++) results.push((await call(s, t.token, 'create_incident', { title: 't', description: 'd' })).body.result.isError);
    assert.deepEqual(results, [false, false]);
    const third = await call(s, t.token, 'create_incident', { title: 't', description: 'd' });
    assert.equal(third.body.error.code, -32029);
    const fourth = await rpc(s, t.token, 'ping');
    assert.equal(fourth.status, 200);
    assert.equal((await rpc(s, t.token, 'ping')).status, 200);
    const fifth = await rpc(s, t.token, 'ping');
    assert.equal(fifth.status, 429);
    assert.ok(Number(fifth.headers.get('retry-after')) > 0);
  } finally { await s.close(); }
});

test('repeated bad tokens lock the IP out', async () => {
  const s = await start();
  try {
    let last;
    for (let k = 0; k < 21; k++) last = await rpc(s, `itsm_pat_bad${k}`, 'ping');
    assert.equal(last.status, 429);
  } finally { await s.close(); }
});

test('admin: switch off, clients, tokens, logs, revoke; non-admins blocked', async () => {
  const s = await start();
  try {
    const { body: t } = await tokenFor(s, 'alice', 'read');
    await init(s, t.token);
    await call(s, t.token, 'get_stats');
    await s.login('alice');
    assert.equal((await s.call('GET', '/api/admin/mcp')).status, 403);
    assert.equal((await s.call('PATCH', '/api/admin/mcp', { enabled: false })).status, 403);
    s.clearCookie();
    await s.login('carol');
    const a = await s.call('GET', '/api/admin/mcp');
    assert.equal(a.status, 200);
    assert.equal(a.body.enabled, true);
    assert.equal(a.body.tokens[0].owner, 'alice');
    assert.equal(a.body.clients[0].client, 'inspector');
    assert.ok(!JSON.stringify(a.body).includes(t.token));
    const logs = await s.call('GET', '/api/admin/mcp/logs');
    assert.ok(logs.body.items.some((l) => l.tool === 'get_stats' && l.login === 'alice'));
    assert.equal((await s.call('PATCH', '/api/admin/mcp', { enabled: false })).body.enabled, false);
    assert.equal((await init(s, t.token)).status, 503);
    await s.call('PATCH', '/api/admin/mcp', { enabled: true });
    assert.equal((await init(s, t.token)).status, 200);
    assert.equal((await s.call('DELETE', `/api/admin/mcp/tokens/${t.id}`)).status, 204);
    assert.equal((await init(s, t.token)).status, 401);
  } finally { await s.close(); }
});

test('users cannot see or revoke each other\'s tokens', async () => {
  const s = await start();
  try {
    const { body: a } = await tokenFor(s, 'alice');
    await s.login('bob');
    assert.equal((await s.call('GET', '/api/tokens')).body.items.length, 0);
    assert.equal((await s.call('DELETE', `/api/tokens/${a.id}`)).status, 404);
  } finally { await s.close(); }
});

test('leaks: no token, hash, secret or back-end name in logs, errors or outputs', async () => {
  const s = await start();
  try {
    const { body: t } = await tokenFor(s, 'alice', 'write');
    const outputs = [];
    for (const [n, a] of [['search', { query: 'vpn' }], ['get_record', { type: 'incident', id: 1 }], ['get_record', { type: 'incident', id: 9999 }], ['get_stats', {}], ['my_work', {}]]) {
      outputs.push(JSON.stringify((await call(s, t.token, n, a)).body));
    }
    outputs.push(JSON.stringify((await rpc(s, t.token, 'initialize', { protocolVersion: '2025-06-18' })).body));
    outputs.push(JSON.stringify((await rpc(s, 'itsm_pat_nope', 'ping')).body));
    const all = outputs.join('\n');
    assert.ok(!/itop/i.test(all), 'back-end name leaked');
    assert.ok(!all.includes(s.config.sessionSecret));
    assert.ok(!/hash|password/i.test(all));
  } catch (e) { throw e; } finally {
    await s.app.audit.flush(); await s.app.mcpAudit.flush();
    for (const f of readdirSync(s.config.logDir)) {
      const text = readFileSync(`${s.config.logDir}/${f}`, 'utf8');
      assert.ok(!text.includes('itsm_pat_'), `${f} contains a token`);
      assert.ok(!text.includes(s.config.sessionSecret), `${f} contains the session secret`);
      if (f === 'mcp-state.json') {
        const st = JSON.parse(text);
        for (const rec of st.tokens) assert.match(rec.hash, /^[0-9a-f]{64}$/);
      }
    }
    await s.close();
  }
});
