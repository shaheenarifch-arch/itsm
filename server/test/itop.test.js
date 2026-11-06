import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { createItopBackend } from '../src/itop-backend.js';
import { start, testConfig } from './helpers.js';

/** Minimal fake iTop REST endpoint that records every call. */
async function fakeItop({ denyUser = false, down = false } = {}) {
  const calls = [];
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const form = new URLSearchParams(raw);
      const j = JSON.parse(form.get('json_data'));
      calls.push({ auth: [form.get('auth_user'), form.get('auth_pwd')], ...j });
      let out = { code: 0, message: '' };
      if (down) { out = { code: 1, message: 'iTop internal failure' }; res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify(out)); }
      if (j.operation === 'core/check_credentials') out.authorized = ['good', 'good@example.com'].includes(j.user) && j.password === 'pw';
      if (j.operation === 'core/get' && j.class === 'User' && denyUser) {
        out = { code: 1, message: 'Error: not enough permissions for reading data of class User' };
      } else if (j.operation === 'core/get' && j.class === 'Person') {
        out.objects = { 'Person::5': { code: 0, key: '5', fields: { friendlyname: 'Good User', email: 'good@example.com' } } };
      } else if (j.operation === 'core/get' && j.class === 'User') {
        out.objects = { 'UserLocal::7': { code: 0, key: '7', fields: {
          login: 'good', contactid: '5', contactid_friendlyname: 'Good User', email: 'good@example.com',
          profile_list: [{ profile: 'Service Desk Agent' }, { profile: 'Portal user' }],
        } } };
      }
      if (j.operation === 'core/get' && j.class === 'Incident') {
        out.objects = { 'Incident::1': { code: 0, key: '1', fields: { ref: 'I-1', title: 'T', status: 'new', impact: '2', caller_id: '5', caller_id_friendlyname: 'Good User' } } };
      }
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(out));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { calls, url: `http://127.0.0.1:${server.address().port}/webservices/rest.php`, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}

test('login checks credentials against iTop REST and reads profiles', async () => {
  const itop = await fakeItop();
  const config = testConfig({ ITSM_MOCK: '', ITSM_ITOP_URL: itop.url, ITSM_ITOP_USER: 'svc', ITSM_ITOP_PASSWORD: 'svc-pass', ITSM_SESSION_SECRET: 'x'.repeat(40) });
  const s = await start({ config, backend: createItopBackend(config) });
  try {
    const bad = await s.login('good', 'nope');
    assert.equal(bad.status, 401);
    const ok = await s.login('good', 'pw');
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.body.user, { login: 'good', name: 'Good User', email: 'good@example.com', roles: ['Service Desk Agent', 'Portal user'], contactId: 5, canElevate: false, elevatedUntil: null, impersonatedBy: null });
    const cc = itop.calls.filter((c) => c.operation === 'core/check_credentials');
    assert.equal(cc.length, 2);
    assert.deepEqual(cc[0].auth, ['svc', 'svc-pass']);
    const inc = await s.call('GET', '/api/incidents/1');
    assert.equal(inc.body.caller.name, 'Good User');
    assert.equal(inc.body.impact, 2);
  } finally { await s.close(); await itop.close(); }
});

test('config refuses to start without credentials or a strong secret (non-mock)', async () => {
  assert.throws(() => testConfig({ ITSM_MOCK: '' }), /ITSM_ITOP_USER/);
  assert.throws(() => testConfig({ ITSM_MOCK: '', ITSM_ITOP_USER: 'a', ITSM_ITOP_PASSWORD: 'b', ITSM_SESSION_SECRET: 'short' }), /SECRET/);
});

const itopConfig = (itop) => testConfig({ ITSM_MOCK: '', ITSM_ITOP_URL: itop.url, ITSM_ITOP_USER: 'svc', ITSM_ITOP_PASSWORD: 'svc-pass', ITSM_SESSION_SECRET: 'x'.repeat(40), ITSM_LOGIN_MAX_ATTEMPTS: '2' });

test('sign-in works when the service account cannot read User (no admin rights)', async () => {
  const itop = await fakeItop({ denyUser: true });
  const config = itopConfig(itop);
  const s = await start({ config, backend: createItopBackend(config) });
  try {
    const byMail = await s.login('good@example.com', 'pw'); // person found by email
    assert.equal(byMail.status, 200);
    assert.equal(byMail.body.user.name, 'Good User');
    assert.equal(byMail.body.user.email, 'good@example.com');
    const good = await s.login('good', 'pw');
    assert.equal(good.status, 200);
    assert.equal(good.body.user.login, 'good');
    assert.deepEqual(good.body.user.roles, []);
    // login name without "@": no person lookup possible, falls back to the login name
    assert.equal(good.body.user.name, 'good');
  } finally { await s.close(); await itop.close(); }
});

test('login errors: 401 wrong password, 429 with minutes, 502 generic; never the back-end name', async () => {
  const itop = await fakeItop();
  const config = itopConfig(itop);
  const s = await start({ config, backend: createItopBackend(config) });
  try {
    const bad = await s.login('good', 'nope');
    assert.equal(bad.status, 401);
    assert.equal(bad.body.error.message, 'Wrong username or password');
    await s.login('good', 'nope');
    const locked = await s.login('good', 'pw');
    assert.equal(locked.status, 429);
    assert.match(locked.body.error.message, /^Too many attempts, try again in \d+ min$/);
    assert.ok(locked.body.error.details.retryAfterSeconds > 0);
  } finally { await s.close(); await itop.close(); }

  const down = await fakeItop({ down: true });
  const cfg2 = itopConfig(down);
  const s2 = await start({ config: cfg2, backend: createItopBackend(cfg2) });
  try {
    const r = await s2.login('good', 'pw');
    assert.equal(r.status, 502);
    assert.equal(r.body.error.message, 'Service temporarily unavailable');
    assert.ok(!/itop/i.test(JSON.stringify(r.body)));
  } finally { await s2.close(); await down.close(); }
});
