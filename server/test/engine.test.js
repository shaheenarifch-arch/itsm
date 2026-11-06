import assert from 'node:assert/strict';
import { test } from 'node:test';
import { start } from './helpers.js';

test('notification, flow, report and role builds are saved; notifications fire on a resolve; reports export CSV', async () => {
  const s = await start();
  try {
    await s.login('carol', 'demo');
    const bad = await s.call('POST', '/api/builds', { kind: 'notification', spec: { trigger: 'whenever', notify: 'team', channel: 'slack' } });
    assert.equal(bad.status, 400);

    const n = await s.call('POST', '/api/builds', { kind: 'notification', spec: { trigger: 'incident_resolved', notify: 'team', channel: 'slack' } });
    assert.equal(n.status, 201);
    assert.match(n.body.name, /assignment team by Slack when an incident is resolved/);
    const inapp = await s.call('POST', '/api/builds', { kind: 'notification', spec: { trigger: 'incident_resolved', notify: 'caller', channel: 'inapp' } });
    assert.equal(inapp.status, 201);
    const f = await s.call('POST', '/api/builds', { kind: 'flow', spec: { trigger: 'p1_created', action: 'notify_oncall', then: 'post_update' } });
    assert.equal(f.status, 201);
    const role = await s.call('POST', '/api/builds', { kind: 'role', spec: { for: 'auditor', access: 'everything', approve: 'no' } });
    assert.equal(role.status, 201);
    assert.equal((await s.call('GET', '/api/rules')).body.items.length, 4);

    // baseline sweep, then resolve incident 1 → both notification rules fire
    assert.equal((await s.call('GET', '/api/notifications')).body.items.length, 0);
    assert.equal((await s.call('PATCH', '/api/incidents/1', { status: 'resolved', solution: 'Fixed' })).status, 200);
    await s.app.engine.sweep();
    const feed = (await s.call('GET', '/api/notifications')).body;
    assert.equal(feed.items.length, 2);
    assert.equal(feed.unread, 2);
    const slack = feed.items.find((x) => x.channel === 'Slack');
    assert.equal(slack.delivery, 'not_connected');
    assert.equal(feed.items.find((x) => x.channel === 'In-app').delivery, 'delivered');
    assert.equal((await s.call('POST', '/api/notifications/read', {})).body.unread, 0);

    // undo removes the rule: no more firing
    await s.call('POST', `/api/builds/${n.body.id}/undo`, {});
    assert.equal((await s.call('GET', '/api/rules')).body.items.length, 3);

    const r = await s.call('POST', '/api/builds', { kind: 'report', spec: { on: 'incidents_by_team', groupBy: 'priority', period: 'year', deliver: 'csv' } });
    assert.equal(r.status, 201);
    const list = (await s.call('GET', '/api/reports')).body.items;
    assert.equal(list.length, 1);
    const data = (await s.call('GET', `/api/reports/${r.body.id}/data`)).body.data;
    assert.equal(data.columns[0].label, 'Priority');
    const csv = (await s.call('GET', `/api/reports/${r.body.id}/data?format=csv`)).body.csv;
    assert.match(csv, /^Priority,Incidents opened,Still open,SLA breached/);
  } finally { await s.close(); }
});
