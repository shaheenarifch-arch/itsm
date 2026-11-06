import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { createApp } from '../src/app.js';
import { createMockBackend } from '../src/mock-backend.js';
import { start, testConfig } from './helpers.js';

const poll = async (s, id, until, max = 30) => {
  for (let i = 0; i < max; i++) {
    const r = await s.call('GET', `/api/studio/sessions/${id}`);
    if (until(r.body)) return r.body;
  }
  throw new Error('condition not reached');
};

test('studio requires sign-in, and portal users are refused', async () => {
  const s = await start();
  try {
    assert.equal((await s.call('POST', '/api/studio/sessions', { mode: 'ask', prompt: 'x' })).status, 401);
    await s.login('erin', 'demo');
    assert.equal((await s.call('POST', '/api/studio/sessions', { mode: 'ask', prompt: 'x' })).status, 403);
  } finally { await s.close(); }
});

test('agents can ask but only administrators can build', async () => {
  const s = await start();
  try {
    await s.login('alice', 'demo');
    assert.equal((await s.call('POST', '/api/studio/sessions', { mode: 'build', prompt: 'a dashboard' })).status, 403);
    const a = await s.call('POST', '/api/studio/sessions', { mode: 'ask', prompt: 'How many open P1s?' });
    assert.equal(a.status, 201);
    assert.equal(a.body.status, 'answered');
    assert.ok(!('owner' in a.body));
    assert.equal((await s.call('POST', '/api/studio/sessions', { mode: 'nope', prompt: 'x' })).status, 400);
    assert.equal((await s.call('POST', '/api/studio/sessions', { mode: 'ask', prompt: '  ' })).status, 400);
  } finally { await s.close(); }
});

test('full build flow in demo mode: clarify, plan, gates, checkpoint, test, report', async () => {
  const s = await start();
  try {
    await s.login('carol', 'demo');
    const c = await s.call('POST', '/api/studio/sessions', { mode: 'build', prompt: 'detect failures after a change' });
    assert.equal(c.status, 201);
    const id = c.body.id;
    assert.equal(c.body.status, 'clarifying');
    assert.ok(c.body.clarify.questions.length <= 4);
    const p = await s.call('POST', `/api/studio/sessions/${id}/answers`, { answers: { scope: 'new app', meaning: 'rules' } });
    assert.equal(p.body.status, 'awaiting_approval');
    assert.equal(p.body.plan.done, 0);
    const adj = await s.call('POST', `/api/studio/sessions/${id}/plan`, { decision: 'adjust', note: 'use 48 hours' });
    assert.equal(adj.body.plan.revision, 2);
    assert.equal((await s.call('POST', `/api/studio/sessions/${id}/plan`, { decision: 'adjust' })).status, 400);
    await s.call('POST', `/api/studio/sessions/${id}/plan`, { decision: 'approve' });
    for (let n = 0; n < 2; n++) {
      const g = await poll(s, id, (b) => b.status === 'awaiting_gate');
      const gate = g.gates.find((x) => x.state === 'pending');
      assert.ok(gate.code && gate.purpose && gate.scope);
      assert.equal((await s.call('POST', `/api/studio/sessions/${id}/gates/${gate.id}`, { decision: 'maybe' })).status, 400);
      await s.call('POST', `/api/studio/sessions/${id}/gates/${gate.id}`, { decision: 'approve' });
    }
    const done = await poll(s, id, (b) => b.status === 'done');
    assert.equal(done.plan.done, done.plan.total);
    assert.ok(done.test.cleanedUp);
    assert.ok(done.report.validated.length > 0);
    const cp = await s.call('GET', `/api/studio/sessions/${id}/checkpoints/${done.checkpoints[0].id}`);
    assert.equal(cp.status, 200);
    assert.ok(cp.body.groups.length > 0 && cp.body.description);
    const r = await s.call('POST', `/api/studio/sessions/${id}/checkpoints/${done.checkpoints[0].id}/restore`, {});
    assert.equal(r.status, 200);
  } finally { await s.close(); }
});

test('rejecting a gate stops the build', async () => {
  const s = await start();
  try {
    await s.login('carol', 'demo');
    const { body } = await s.call('POST', '/api/studio/sessions', { mode: 'build', prompt: 'x' });
    await s.call('POST', `/api/studio/sessions/${body.id}/answers`, { answers: {} });
    await s.call('POST', `/api/studio/sessions/${body.id}/plan`, { decision: 'approve' });
    const g = await poll(s, body.id, (b) => b.status === 'awaiting_gate');
    const r = await s.call('POST', `/api/studio/sessions/${body.id}/gates/${g.gates[0].id}`, { decision: 'reject' });
    assert.equal(r.body.status, 'failed');
  } finally { await s.close(); }
});

test("a user cannot read someone else's session; bad ids are 404", async () => {
  const s = await start();
  try {
    await s.login('carol', 'demo');
    const { body } = await s.call('POST', '/api/studio/sessions', { mode: 'ask', prompt: 'x' });
    assert.equal((await s.call('GET', `/api/studio/sessions/${body.id}`)).status, 200);
    assert.equal((await s.call('GET', '/api/studio/sessions/nope')).status, 404);
    assert.equal((await s.call('GET', '/api/studio/sessions/..%2Fx')).status, 404);
    s.clearCookie();
    await s.login('alice', 'demo');
    assert.equal((await s.call('GET', `/api/studio/sessions/${body.id}`)).status, 404);
  } finally { await s.close(); }
});

test('live mode: token and user are sent to the builder, never to the browser', async () => {
  const seen = [];
  const fake = createServer(async (req, res) => {
    let b = ''; for await (const c of req) b += c;
    seen.push({ method: req.method, url: req.url, headers: req.headers, body: b });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ id: 'abc123', mode: 'ask', status: 'answered', owner: 'internal' }));
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${fake.address().port}/builder/api`;
  try {
    // mock mode uses the demo builder
    let s = await start({ config: testConfig({ ITSM_BUILDER_TOKEN: '' }) });
    await s.login('carol', 'demo');
    assert.equal((await s.call('POST', '/api/studio/sessions', { mode: 'ask', prompt: 'x' })).status, 201); // mock mode = demo builder
    await s.close();
    // live: mock backend for auth, but builder is remote
    const config = testConfig();
    config.mock = false; // studio decides on this flag; auth uses the mock backend instance below
    config.builderUrl = url;
    config.builderToken = 'secret-token-123';
    const backend = createMockBackend(testConfig());
    const app = createApp({ config, backend });
    await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${app.server.address().port}`;
    const login = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login: 'carol', password: 'demo' }) });
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const r = await fetch(`${base}/api/studio/sessions`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ mode: 'ask', prompt: 'How many P1s?' }) });
    const text = await r.text();
    assert.equal(r.status, 201);
    assert.ok(!text.includes('secret-token-123'));
    assert.ok(!text.includes('internal'), 'owner field stripped');
    assert.equal(seen[0].url, '/builder/api/sessions');
    assert.equal(seen[0].headers.authorization, 'Bearer secret-token-123');
    assert.equal(seen[0].headers['x-itsm-user'], 'carol');
    await app.close();
  } finally { fake.close(); }
});

test('live mode without a token returns 503, upstream outage returns 502', async () => {
  const mk = async (extra) => {
    const config = testConfig();
    config.mock = false;
    Object.assign(config, extra);
    const app = createApp({ config, backend: createMockBackend(testConfig()) });
    await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${app.server.address().port}`;
    const login = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login: 'carol', password: 'demo' }) });
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const post = () => fetch(`${base}/api/studio/sessions`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ mode: 'ask', prompt: 'x' }) });
    return { app, post };
  };
  let x = await mk({ builderToken: '' });
  assert.equal((await x.post()).status, 503);
  await x.app.close();
  x = await mk({ builderToken: 't', builderUrl: 'http://127.0.0.1:1/none' });
  const r = await x.post();
  assert.equal(r.status, 502);
  assert.ok(!(await r.text()).includes('127.0.0.1'));
  await x.app.close();
});
