import assert from 'node:assert/strict';
import { test } from 'node:test';
import { seed } from '../scripts/seed.js';

/** Minimal fake of the back end's REST API: core/get by OQL name match, core/create, stimuli, update. */
function fakeRest() {
  const db = {};
  let id = 100;
  const calls = [];
  const rest = async (operation, p) => {
    calls.push({ operation, ...p });
    if (operation === 'core/get') {
      const rows = db[p.class] ?? [];
      let hits = rows;
      if (typeof p.key === 'number') hits = rows.filter((r) => r.key === p.key);
      else {
        const m = /WHERE (\w+) = '((?:[^'\\]|\\.)*)'/.exec(p.key);
        if (m) hits = rows.filter((r) => String(r.fields[m[1]]) === m[2].replace(/\\(.)/g, '$1'));
      }
      return { code: 0, objects: Object.fromEntries(hits.map((r) => [`${p.class}::${r.key}`, { key: r.key, fields: r.fields, code: 0 }])) };
    }
    if (operation === 'core/create') {
      id += 1;
      (db[p.class] ??= []).push({ key: id, fields: { ...p.fields } });
      return { code: 0, objects: { [`${p.class}::${id}`]: { key: id, code: 0, fields: {} } } };
    }
    if (operation === 'core/update' || operation === 'core/apply_stimulus') {
      const r = (db[p.class] ?? []).find((x) => x.key === p.key);
      if (!r) return { code: 0, objects: {} };
      Object.assign(r.fields, p.fields ?? {});
      if (p.stimulus === 'ev_assign') r.fields.status = 'assigned';
      if (p.stimulus === 'ev_resolve') r.fields.status = 'resolved';
      return { code: 0, objects: { x: { key: r.key, code: 0 } } };
    }
    throw new Error(`unexpected ${operation}`);
  };
  return { rest, db, calls };
}

test('seed creates the test data once and is safe to re-run', async () => {
  const f = fakeRest();
  f.db.User = [{ key: 1, fields: { login: 'admin', contactid: 2 } }];
  f.db.Person = [{ key: 2, fields: { first_name: 'My first name', name: 'My last name', email: 'my.email@foo.org' } }];
  const quiet = () => {};
  const a = await seed(f.rest, { admin: { first: 'Shaheen', last: 'Arif', login: 'admin' }, log: quiet });
  assert.equal(f.db.Team.length, 3);
  assert.equal(f.db.Incident.length, 8);
  assert.equal(f.db.UserRequest.length, 4);
  assert.equal(f.db.Person.find((p) => p.key === 2).fields.first_name, 'Shaheen');
  assert.ok(f.db.Team[0].fields.persons_list.length === 2);
  assert.equal(f.db.Incident.filter((i) => i.fields.status === 'resolved').length, 2);
  assert.equal(a.skipped.length, 0);

  const before = f.calls.filter((c) => c.operation === 'core/create').length;
  const b = await seed(f.rest, { log: quiet });
  assert.equal(f.calls.filter((c) => c.operation === 'core/create').length, before, 'second run creates nothing');
  assert.equal(b.created.length, 0);
});

test('dry run writes nothing', async () => {
  const f = fakeRest();
  const r = await seed(f.rest, { dryRun: true, log: () => {} });
  assert.ok(r.created.length > 20);
  assert.equal(f.calls.filter((c) => c.operation !== 'core/get').length, 0);
});
