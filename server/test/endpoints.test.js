import assert from 'node:assert/strict';
import { test } from 'node:test';
import { start } from './helpers.js';

async function session() {
  const s = await start();
  await s.login('alice', 'demo');
  return s;
}

test('GET /api/incidents: pagination, filters, search', async () => {
  const s = await session();
  try {
    const all = await s.call('GET', '/api/incidents');
    assert.equal(all.status, 200);
    assert.equal(all.body.total, 12);
    assert.equal(all.body.limit, 50);
    assert.ok(!('comments' in all.body.items[0]), 'lists omit comments');
    const p = await s.call('GET', '/api/incidents?limit=5&offset=10');
    assert.equal(p.body.items.length, 2);
    assert.equal(p.body.total, 12);
    const st = await s.call('GET', '/api/incidents?status=new,assigned');
    assert.ok(st.body.items.length > 0 && st.body.items.every((i) => ['new', 'assigned'].includes(i.status)));
    const team = await s.call('GET', '/api/incidents?team=2');
    assert.ok(team.body.items.every((i) => i.team.id === 2));
    const q = await s.call('GET', '/api/incidents?q=vpn');
    assert.equal(q.body.total, 2);
    assert.equal((await s.call('GET', '/api/incidents?nope=1')).status, 400);
    assert.equal((await s.call('GET', '/api/incidents?limit=abc')).status, 400);
  } finally { await s.close(); }
});

test('incident detail, create, patch, comment', async () => {
  const s = await session();
  try {
    const one = await s.call('GET', '/api/incidents/1');
    assert.equal(one.status, 200);
    assert.equal(one.body.id, 1);
    assert.ok(Array.isArray(one.body.comments));
    assert.equal((await s.call('GET', '/api/incidents/9999')).status, 404);
    assert.equal((await s.call('GET', '/api/incidents/abc')).status, 404);

    const bad = await s.call('POST', '/api/incidents', { title: 'only title' });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error.code, 'validation_failed');

    const created = await s.call('POST', '/api/incidents', { title: 'New one', description: 'Details', impact: 1, urgency: 1, team: 1 });
    assert.equal(created.status, 201);
    assert.equal(created.body.status, 'new');
    assert.equal(created.body.priority, 1);
    assert.equal(created.body.caller.name, 'Alice Morgan'); // defaults to the logged-in user
    assert.equal(created.body.team.name, 'Service Desk');
    const id = created.body.id;

    const patched = await s.call('PATCH', `/api/incidents/${id}`, { agent: 2, status: 'assigned' });
    assert.equal(patched.status, 200);
    assert.equal(patched.body.agent.name, 'Bob Nguyen');
    assert.equal(patched.body.status, 'assigned');
    const resolved = await s.call('PATCH', `/api/incidents/${id}`, { status: 'resolved', solution: 'fixed' });
    assert.ok(resolved.body.resolvedAt);
    assert.equal((await s.call('PATCH', `/api/incidents/${id}`, { priority: 1 })).status, 400);
    assert.equal((await s.call('PATCH', `/api/incidents/${id}`, { team: 999 })).status, 400);
    assert.equal((await s.call('PATCH', '/api/incidents/9999', { title: 'x' })).status, 404);

    const c = await s.call('POST', `/api/incidents/${id}/comments`, { message: 'Hello' });
    assert.equal(c.status, 201);
    assert.equal(c.body.author, 'alice');
    assert.equal((await s.call('POST', `/api/incidents/${id}/comments`, { message: '' })).status, 400);
    const after = await s.call('GET', `/api/incidents/${id}`);
    assert.equal(after.body.comments.at(-1).message, 'Hello');
    assert.equal((await s.call('POST', '/api/incidents/9999/comments', { message: 'x' })).status, 404);
  } finally { await s.close(); }
});

test('requests: list, detail, create, patch', async () => {
  const s = await session();
  try {
    const list = await s.call('GET', '/api/requests?requestType=incident');
    assert.ok(list.body.total > 0 && list.body.items.every((r) => r.requestType === 'incident'));
    assert.equal((await s.call('GET', '/api/requests/1')).body.ref, 'R-000001');
    const c = await s.call('POST', '/api/requests', { title: 'Need X', description: 'please', requestType: 'service_request' });
    assert.equal(c.status, 201);
    assert.equal(c.body.requestType, 'service_request');
    assert.match(c.body.ref, /^R-/);
    const p = await s.call('PATCH', `/api/requests/${c.body.id}`, { status: 'assigned', team: 1 });
    assert.equal(p.body.status, 'assigned');
    assert.equal((await s.call('PATCH', `/api/requests/${c.body.id}`, { status: 'new' })).status, 400);
  } finally { await s.close(); }
});

test('changes, cis, users, teams are read-only and filterable', async () => {
  const s = await session();
  try {
    const ch = await s.call('GET', '/api/changes?status=planned');
    assert.equal(ch.status, 200);
    assert.ok(ch.body.items.every((c) => c.status === 'planned'));
    assert.equal((await s.call('GET', '/api/changes/1')).body.ref, 'C-000001');
    assert.equal((await s.call('POST', '/api/changes', { title: 'x' })).status, 405);

    const cis = await s.call('GET', '/api/cis?type=Server&criticality=high');
    assert.ok(cis.body.total > 0 && cis.body.items.every((c) => c.type === 'Server' && c.criticality === 'high'));
    assert.equal((await s.call('GET', '/api/cis?q=erp')).body.total, 2);
    assert.equal((await s.call('GET', '/api/cis/1')).body.name, 'core-sw-01');
    assert.equal((await s.call('GET', '/api/cis/999')).status, 404);

    const users = await s.call('GET', '/api/users?q=morgan');
    assert.equal(users.body.total, 1);
    assert.ok(!('login' in users.body.items[0]) && !('profiles' in users.body.items[0]), 'no login data leaks');
    assert.equal(users.body.items[0].email, 'alice.morgan@example.com');

    const teams = await s.call('GET', '/api/teams');
    assert.equal(teams.body.total, 3);
    assert.equal((await s.call('GET', '/api/teams/1')).body.name, 'Service Desk');
  } finally { await s.close(); }
});

test('stats summary counts by status and priority', async () => {
  const s = await session();
  try {
    const r = await s.call('GET', '/api/stats/summary');
    assert.equal(r.status, 200);
    const { incidents, requests, changes } = r.body;
    assert.equal(incidents.total, 12);
    assert.equal(Object.values(incidents.byStatus).reduce((a, b) => a + b, 0), 12);
    assert.equal(Object.values(incidents.byPriority).reduce((a, b) => a + b, 0), 12);
    assert.equal(requests.total, 8);
    assert.equal(changes.total, 5);
    assert.ok(changes.byStatus.planned >= 1);
    assert.ok(r.body.generatedAt);
  } finally { await s.close(); }
});

test('misc: 404, 405, bad JSON, wrong content-type, health', async () => {
  const s = await session();
  try {
    assert.equal((await s.call('GET', '/api/nothing')).status, 404);
    assert.equal((await s.call('DELETE', '/api/incidents/1')).status, 405);
    const raw = await fetch(`${s.base}/api/incidents`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: (await s.login()).headers.get('set-cookie').split(';')[0] }, body: '{bad' });
    assert.equal(raw.status, 400);
    const ct = await fetch(`${s.base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: 'x' });
    assert.equal(ct.status, 415);
    s.clearCookie();
    const h = await s.call('GET', '/healthz');
    assert.deepEqual(h.body, { ok: true, mode: 'mock' });
  } finally { await s.close(); }
});

test('work notes: internal log, separate from caller comments', async () => {
  const s = await session();
  try {
    const wn = await s.call('POST', '/api/incidents/1/worknotes', { message: 'Checked the mail queue' });
    assert.equal(wn.status, 201);
    assert.equal(wn.body.message, 'Checked the mail queue');
    const one = await s.call('GET', '/api/incidents/1');
    assert.ok(one.body.workNotes.some((n) => n.message === 'Checked the mail queue'));
    assert.ok(!one.body.comments.some((c) => c.message === 'Checked the mail queue'), 'work notes never appear as caller comments');
    assert.equal((await s.call('POST', '/api/incidents/1/worknotes', { message: '' })).status, 400);
    assert.equal((await s.call('POST', '/api/requests/1/worknotes', { message: 'ok' })).status, 201);
  } finally { await s.close(); }
});

test('work notes: portal-only users are refused', async () => {
  const s = await start();
  try {
    await s.login('erin', 'demo');
    assert.equal((await s.call('POST', '/api/incidents/1/worknotes', { message: 'x' })).status, 403);
  } finally { await s.close(); }
});
