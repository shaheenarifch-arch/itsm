import assert from 'node:assert/strict';
import { test } from 'node:test';
import { atRisk, dashboardData, periodStart } from '../src/dashboards.js';
import { createMockBackend } from '../src/mock-backend.js';
import { start, testConfig } from './helpers.js';

const SPEC = { shows: 'open_incidents_sla', groupBy: 'team', period: '7d', placement: 'team' };

test('builds need sign-in; only administrators can approve', async () => {
  const s = await start();
  try {
    assert.equal((await s.call('POST', '/api/builds', { kind: 'dashboard', spec: SPEC })).status, 401);
    await s.login('alice', 'demo');
    assert.equal((await s.call('POST', '/api/builds', { kind: 'dashboard', spec: SPEC })).status, 403);
  } finally { await s.close(); }
});

test('approve a dashboard: saved as v1, shown on the right page, audited', async () => {
  const s = await start();
  try {
    await s.login('carol', 'demo');
    assert.equal((await s.call('POST', '/api/builds', { kind: 'nonsense', spec: SPEC })).status, 400);
    assert.equal((await s.call('POST', '/api/builds', { kind: 'dashboard', spec: { ...SPEC, period: 'forever' } })).status, 400);
    const c = await s.call('POST', '/api/builds', { kind: 'dashboard', spec: SPEC });
    assert.equal(c.status, 201);
    assert.equal(c.body.version, 1);
    assert.equal(c.body.status, 'active');
    assert.equal(c.body.name, 'Open incidents & SLA risk by assignment team, last 7 days');
    assert.equal(c.body.versions[0].by, 'carol');

    const team = await s.call('GET', '/api/dashboards?placement=team');
    assert.deepEqual(team.body.items.map((b) => b.id), [c.body.id]);
    assert.equal((await s.call('GET', '/api/dashboards?placement=home')).body.items.length, 0);

    const d = await s.call('GET', `/api/dashboards/${c.body.id}/data`);
    assert.equal(d.status, 200);
    assert.ok(d.body.data.rows.length > 0);
    assert.equal(d.body.data.kpis[0].label, 'Open incidents');

    // a team dashboard is visible to other agents, not to portal users
    s.clearCookie();
    await s.login('alice', 'demo');
    assert.equal((await s.call('GET', '/api/dashboards?placement=team')).body.items.length, 1);
    s.clearCookie();
    await s.login('erin', 'demo');
    assert.equal((await s.call('GET', '/api/dashboards?placement=team')).body.items.length, 0);
    assert.equal((await s.call('GET', `/api/dashboards/${c.body.id}/data`)).status, 404);

    await s.app.audit.flush();
  } finally { await s.close(); }
});

test('home dashboards are private to their owner', async () => {
  const s = await start();
  try {
    await s.login('carol', 'demo');
    const c = await s.call('POST', '/api/builds', { kind: 'dashboard', spec: { ...SPEC, placement: 'home' } });
    assert.equal((await s.call('GET', '/api/dashboards?placement=home')).body.items.length, 1);
    s.clearCookie();
    await s.login('alice', 'demo');
    assert.equal((await s.call('GET', '/api/dashboards?placement=home')).body.items.length, 0);
    assert.equal((await s.call('GET', `/api/builds/${c.body.id}`)).status, 404);
  } finally { await s.close(); }
});

test('change makes v2; undo restores v1; undo again removes it', async () => {
  const s = await start();
  try {
    await s.login('carol', 'demo');
    const { body: b } = await s.call('POST', '/api/builds', { kind: 'dashboard', spec: SPEC });
    const v2 = await s.call('PATCH', `/api/builds/${b.id}`, { spec: { ...SPEC, groupBy: 'priority' } });
    assert.equal(v2.body.version, 2);
    assert.equal(v2.body.spec.groupBy, 'priority');
    const u1 = await s.call('POST', `/api/builds/${b.id}/undo`, {});
    assert.equal(u1.body.status, 'active');
    assert.equal(u1.body.spec.groupBy, 'team');
    assert.equal(u1.body.versions.at(-1).action, 'restored');
    // fresh build: undo removes it and it leaves the Dashboards page
    const { body: n } = await s.call('POST', '/api/builds', { kind: 'dashboard', spec: { ...SPEC, shows: 'team_workload' } });
    const u2 = await s.call('POST', `/api/builds/${n.id}/undo`, {});
    assert.equal(u2.body.status, 'removed');
    assert.equal((await s.call('POST', `/api/builds/${n.id}/undo`, {})).status, 409);
    const ids = (await s.call('GET', '/api/dashboards?placement=team')).body.items.map((x) => x.id);
    assert.ok(ids.includes(b.id) && !ids.includes(n.id));
    assert.equal((await s.call('GET', `/api/dashboards/${n.id}/data`)).status, 404);
  } finally { await s.close(); }
});

test('the builder service can save a build for the approving admin', async () => {
  const config = testConfig({ ITSM_BUILDER_TOKEN: 'svc-token-123456' });
  const s = await start({ config });
  try {
    const h = (token, roles = 'Administrator') => ({ Authorization: `Bearer ${token}`, 'X-ITSM-User': 'carol', 'X-ITSM-User-Name': 'Carol', 'X-ITSM-Roles': roles });
    assert.equal((await s.call('POST', '/api/builds', { kind: 'dashboard', spec: SPEC }, h('wrong-token-00000'))).status, 401);
    assert.equal((await s.call('POST', '/api/builds', { kind: 'dashboard', spec: SPEC }, h('svc-token-123456', 'Service Desk Agent'))).status, 403);
    const ok = await s.call('POST', '/api/builds', { kind: 'dashboard', spec: SPEC }, h('svc-token-123456'));
    assert.equal(ok.status, 201);
    assert.equal(ok.body.owner, 'carol');
    assert.equal(ok.body.source, 'chat');
  } finally { await s.close(); }
});

test('preview computes data without saving', async () => {
  const s = await start();
  try {
    await s.login('alice', 'demo');
    for (const shows of ['open_incidents_sla', 'team_workload', 'asset_inventory', 'change_calendar']) {
      const r = await s.call('POST', '/api/dashboards/preview', { spec: { shows, groupBy: 'status', period: 'quarter' } });
      assert.equal(r.status, 200, shows);
      assert.ok(Array.isArray(r.body.data.rows));
      assert.ok(r.body.data.kpis.length >= 1);
    }
    assert.equal((await s.call('GET', '/api/builds')).body.items.length, 0);
  } finally { await s.close(); }
});

test('dashboard maths: SLA risk and periods', async () => {
  const now = Date.parse('2026-11-06T12:00:00Z');
  assert.equal(atRisk({ status: 'escalated_ttr', priority: 4, createdAt: '2026-11-06T11:59:00Z' }, now), true);
  assert.equal(atRisk({ status: 'assigned', priority: 1, createdAt: '2026-11-06T08:30:00Z' }, now), true); // 3.5h of 4h
  assert.equal(atRisk({ status: 'assigned', priority: 1, createdAt: '2026-11-06T10:00:00Z' }, now), false);
  assert.equal(atRisk({ status: 'resolved', priority: 1, createdAt: '2026-01-01T00:00:00Z' }, now), false);
  assert.equal(periodStart('quarter', new Date(now)).toISOString(), '2026-10-01T00:00:00.000Z');
  assert.equal(periodStart('today', new Date(now)).toISOString(), '2026-11-06T00:00:00.000Z');

  const backend = createMockBackend(testConfig());
  const d = await dashboardData(backend, { shows: 'open_incidents_sla', groupBy: 'team', period: '30d' }, new Date('2026-11-06T12:00:00Z'));
  const open = d.rows.reduce((t, r) => t + r.open, 0);
  assert.equal(open, d.kpis[0].value);
  assert.ok(d.notes.length);
});
