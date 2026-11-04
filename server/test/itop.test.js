import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { createItopBackend } from '../src/itop-backend.js';
import { start, testConfig } from './helpers.js';

/** Minimal fake iTop REST endpoint that records every call. */
async function fakeItop() {
  const calls = [];
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const form = new URLSearchParams(raw);
      const j = JSON.parse(form.get('json_data'));
      calls.push({ auth: [form.get('auth_user'), form.get('auth_pwd')], ...j });
      let out = { code: 0, message: '' };
      if (j.operation === 'core/check_credentials') out.authorized = j.user === 'good' && j.password === 'pw';
      if (j.operation === 'core/get' && j.class === 'User') {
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
    assert.deepEqual(ok.body.user, { login: 'good', name: 'Good User', email: 'good@example.com', roles: ['Service Desk Agent', 'Portal user'] });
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
