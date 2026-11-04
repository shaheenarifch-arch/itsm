import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ENTITIES, outputFields, parseBody, parseFilters, parsePaging, toApi, toItopFields } from '../src/mapping.js';
import { oqlStr } from '../src/itop-backend.js';

test('toApi maps an iTop Incident to clean JSON', () => {
  const obj = {
    key: '12',
    fields: {
      ref: 'I-000012', title: 'T', description: 'D', status: 'assigned', impact: '2', urgency: '3', priority: '3', origin: 'phone',
      caller_id: '5', caller_id_friendlyname: 'Dave Okafor', team_id: '0', team_id_friendlyname: '',
      agent_id: '1', agent_id_friendlyname: 'Alice Morgan', service_id: '', start_date: '2026-10-20 08:00:00',
      last_update: '2026-10-20 09:00:00', resolution_date: '', close_date: '', solution: '',
      public_log: { entries: [{ date: '2026-10-20 08:30:00', user_login: 'alice', message: 'hi' }] },
    },
  };
  const a = toApi(ENTITIES.incidents, obj);
  assert.equal(a.id, 12);
  assert.equal(a.ref, 'I-000012');
  assert.equal(a.impact, 2);
  assert.equal(a.priority, 3);
  assert.deepEqual(a.caller, { id: 5, name: 'Dave Okafor' });
  assert.equal(a.team, null);
  assert.equal(a.service, null);
  assert.deepEqual(a.agent, { id: 1, name: 'Alice Morgan' });
  assert.equal(a.createdAt, '2026-10-20T08:00:00Z');
  assert.equal(a.resolvedAt, null);
  assert.equal(a.solution, null);
  assert.deepEqual(a.comments, [{ date: '2026-10-20T08:30:00Z', author: 'alice', message: 'hi' }]);
});

test('toApi maps UserRequest, Change, CI, Person, Team', () => {
  assert.equal(toApi(ENTITIES.requests, { key: '1', fields: { request_type: 'incident' } }).requestType, 'incident');
  assert.equal(toApi(ENTITIES.changes, { key: '2', fields: { requestor_id: '3', requestor_id_friendlyname: 'X', creation_date: '2026-01-01 00:00:00' } }).requestor.name, 'X');
  const ci = toApi(ENTITIES.cis, { key: '3', fields: { name: 'srv', finalclass: 'Server', business_criticity: 'high', org_id: '1', org_id_friendlyname: 'Org' } });
  assert.equal(ci.type, 'Server');
  assert.equal(ci.criticality, 'high');
  const p = toApi(ENTITIES.users, { key: '4', fields: { friendlyname: 'A B', first_name: 'A', name: 'B', email: 'a@b.c' } });
  assert.equal(p.firstName, 'A');
  assert.equal(p.lastName, 'B');
  assert.equal(toApi(ENTITIES.teams, { key: '5', fields: { name: 'T' } }).name, 'T');
});

test('toItopFields / outputFields use iTop attribute names', () => {
  const f = toItopFields(ENTITIES.incidents, { title: 'x', team: 3, agent: null, urgency: 2 });
  assert.deepEqual(f, { title: 'x', team_id: 3, agent_id: '', urgency: 2 });
  assert.match(outputFields(ENTITIES.incidents, false), /caller_id,caller_id_friendlyname/);
  assert.ok(!outputFields(ENTITIES.incidents, false).includes('public_log'));
  assert.ok(outputFields(ENTITIES.incidents, true).includes('public_log'));
});

test('parseBody validates and rejects read-only/unknown fields', () => {
  const ent = ENTITIES.incidents;
  assert.deepEqual(parseBody(ent, { title: 'a', description: 'b', impact: 2 }, 'create'), { title: 'a', description: 'b', impact: 2 });
  for (const bad of [
    [{ title: 'a' }, 'create'],
    [{ title: 'a', description: 'b', priority: 1 }, 'create'],
    [{ title: 'a', description: 'b', status: 'closed' }, 'create'],
    [{ title: 'a', description: 'b', impact: 9 }, 'create'],
    [{ title: 'a', description: 'b', team: 'x' }, 'create'],
    [{ status: 'new' }, 'update'],
    [{}, 'update'],
    [[], 'update'],
  ]) assert.throws(() => parseBody(ent, bad[0], bad[1]), { code: /validation_failed|invalid_body/ });
  assert.deepEqual(parseBody(ent, { status: 'resolved', solution: 's' }, 'update'), { status: 'resolved', solution: 's' });
  assert.throws(() => parseBody(ENTITIES.cis, { name: 'x' }, 'update'));
});

test('paging and filter parsing', () => {
  assert.deepEqual(parsePaging({}), { limit: 50, offset: 0 });
  assert.deepEqual(parsePaging({ limit: '10', offset: '20' }), { limit: 10, offset: 20 });
  assert.throws(() => parsePaging({ limit: '0' }));
  assert.throws(() => parsePaging({ limit: '1000' }));
  assert.throws(() => parsePaging({ offset: '-1' }));
  assert.deepEqual(parseFilters(ENTITIES.incidents, { status: 'new,assigned', team: '2', q: ' vpn ' }),
    { q: 'vpn', filters: { status: ['new', 'assigned'], team: ['2'] } });
  assert.throws(() => parseFilters(ENTITIES.incidents, { bogus: '1' }));
  assert.throws(() => parseFilters(ENTITIES.incidents, { team: 'abc' }));
});

test('OQL string escaping blocks injection', () => {
  assert.equal(oqlStr("a' OR 1=1 --"), "'a\\' OR 1=1 --'");
  assert.equal(oqlStr('a\\'), "'a\\\\'");
});
