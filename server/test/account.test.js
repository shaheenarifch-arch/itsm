import assert from 'node:assert/strict';
import { test } from 'node:test';
import { start, testConfig } from './helpers.js';

const withGate = () => testConfig({ ITSM_ADMIN_ELEVATION: '1' });

test('admins sign in without admin rights until they elevate; elevation lapses', async () => {
  const s = await start({ config: withGate() });
  try {
    const l = await s.login('carol', 'demo');
    assert.equal(l.body.user.canElevate, true);
    assert.ok(!l.body.user.roles.includes('Administrator'));
    // admin action refused before elevating
    assert.equal((await s.call('POST', '/api/catalog', { name: 'x' })).status, 403);
    const e = await s.call('POST', '/api/auth/elevate', {});
    assert.equal(e.status, 200);
    assert.ok(e.body.roles.includes('Administrator'));
    assert.ok(Date.parse(e.body.elevatedUntil) > Date.now());
    assert.equal((await s.call('GET', '/api/approvals')).status, 200);
    // force expiry
    for (const sess of s.app.sessions.sessions.values()) sess.user.elevatedUntil = Date.now() - 1;
    const me = await s.call('GET', '/api/me');
    assert.ok(!me.body.roles.includes('Administrator'));
    assert.equal(me.body.elevatedUntil, null);
    // drop on purpose
    await s.call('POST', '/api/auth/elevate', {});
    const d = await s.call('POST', '/api/auth/drop-elevation', {});
    assert.ok(!d.body.roles.includes('Administrator'));
    // non-admins cannot elevate
    s.clearCookie();
    await s.login('alice', 'demo');
    assert.equal((await s.call('POST', '/api/auth/elevate', {})).status, 403);
  } finally { await s.close(); }
});

test('impersonation: elevated admin only, shows as the other user, audited, and back', async () => {
  const s = await start({ config: withGate() });
  try {
    await s.login('carol', 'demo');
    assert.equal((await s.call('POST', '/api/auth/impersonate', { login: 'alice' })).status, 403, 'needs elevation');
    await s.call('POST', '/api/auth/elevate', {});
    assert.equal((await s.call('POST', '/api/auth/impersonate', { login: 'nobody' })).status, 404);
    assert.equal((await s.call('POST', '/api/auth/impersonate', { login: 'carol' })).status, 400);
    const im = await s.call('POST', '/api/auth/impersonate', { login: 'alice' });
    assert.equal(im.status, 200);
    assert.equal(im.body.login, 'alice');
    assert.deepEqual(im.body.impersonatedBy, { login: 'carol', name: 'Carol Schmidt' });
    assert.equal((await s.call('GET', '/api/me')).body.login, 'alice');
    assert.equal((await s.call('POST', '/api/catalog', { name: 'x' })).status, 403, 'acts with alice\'s rights');
    assert.equal((await s.call('POST', '/api/auth/elevate', {})).status, 409);
    const back = await s.call('POST', '/api/auth/stop-impersonating', {});
    assert.equal(back.body.login, 'carol');
    assert.equal(back.body.impersonatedBy, null);
    assert.ok(!back.body.roles.includes('Administrator'), 'elevation is dropped on the way back');
    assert.equal((await s.call('POST', '/api/auth/stop-impersonating', {})).status, 409);
    await s.app.audit.flush();
  } finally { await s.close(); }
});

test('profile and preferences', async () => {
  const s = await start();
  try {
    await s.login('alice', 'demo');
    const p = await s.call('GET', '/api/me/profile');
    assert.equal(p.body.person.function, 'Support Agent');
    assert.equal(p.body.user.login, 'alice');
    const d = await s.call('GET', '/api/me/preferences');
    assert.equal(d.body.pageSize, 20);
    assert.equal((await s.call('PATCH', '/api/me/preferences', { pageSize: 7 })).status, 400);
    assert.equal((await s.call('PATCH', '/api/me/preferences', { timeZone: 'Mars/Base' })).status, 400);
    const u = await s.call('PATCH', '/api/me/preferences', {
      theme: 'dark', pageSize: 50, timeZone: 'America/New_York', favorites: ['incidents', 'list:l1'],
      columns: { incidents: ['number', 'title', 'priority'] },
      savedLists: [{ id: 'l1', name: 'My P1s', set: 'incidents', state: { groups: [[{ f: 'priority', op: 'is', v: '1' }]] } }],
    });
    assert.equal(u.status, 200);
    assert.equal(u.body.theme, 'dark');
    assert.equal(u.body.savedLists[0].name, 'My P1s');
    s.clearCookie();
    await s.login('bob', 'demo');
    assert.equal((await s.call('GET', '/api/me/preferences')).body.theme, 'system', 'per user');
  } finally { await s.close(); }
});
