import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { UI, start, testConfig } from './helpers.js';

const logLines = (s) => readFileSync(s.app.audit.file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));

test('good login sets a hardened cookie and /api/me works', async () => {
  const s = await start();
  try {
    assert.equal((await s.call('GET', '/api/me')).status, 401);
    const r = await s.login('alice', 'demo');
    assert.equal(r.status, 200);
    assert.equal(r.body.user.login, 'alice');
    assert.ok(r.body.user.roles.includes('Service Desk Agent'));
    const sc = r.headers.get('set-cookie');
    assert.match(sc, /HttpOnly/);
    assert.match(sc, /Secure/);
    assert.match(sc, /SameSite=Lax/);
    const me = await s.call('GET', '/api/me');
    assert.equal(me.status, 200);
    assert.deepEqual(Object.keys(me.body).sort(), ['canElevate', 'contactId', 'elevatedUntil', 'email', 'impersonatedBy', 'login', 'name', 'roles']);
    assert.equal(me.body.name, 'Alice Morgan');
  } finally { await s.close(); }
});

test('bad credentials: 401, no cookie, logged without password', async () => {
  const s = await start();
  try {
    const r = await s.call('POST', '/api/auth/login', { login: 'alice', password: 'wrong-pass-xyz' });
    assert.equal(r.status, 401);
    assert.equal(r.headers.get('set-cookie'), null);
    assert.equal((await s.call('POST', '/api/auth/login', { login: 'alice' })).status, 400);
    await s.app.audit.flush();
    const raw = readFileSync(s.app.audit.file, 'utf8');
    assert.ok(!raw.includes('wrong-pass-xyz'));
    assert.equal(logLines(s)[0].event, 'login_failed');
  } finally { await s.close(); }
});

test('login attempts are rate limited and logged', async () => {
  const s = await start({ config: testConfig({ ITSM_LOGIN_MAX_ATTEMPTS: '3' }) });
  try {
    for (let i = 0; i < 3; i++) assert.equal((await s.login('alice', 'bad')).status, 401);
    const blocked = await s.login('alice', 'demo'); // even the right password is refused
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get('retry-after')) > 0);
    await s.app.audit.flush();
    assert.deepEqual(logLines(s).map((l) => l.event), ['login_failed', 'login_failed', 'login_failed', 'login_rate_limited']);
  } finally { await s.close(); }
});

test('logout invalidates the server-side session', async () => {
  const s = await start();
  try {
    const r = await s.login('bob', 'demo');
    const cookie = r.headers.get('set-cookie').split(';')[0];
    const out = await s.call('POST', '/api/auth/logout');
    assert.equal(out.status, 204);
    assert.match(out.headers.get('set-cookie'), /Max-Age=0/);
    // replay the old cookie
    const replay = await fetch(`${s.base}/api/me`, { headers: { Cookie: cookie } });
    assert.equal(replay.status, 401);
    await s.app.audit.flush();
    assert.deepEqual(logLines(s).map((l) => l.event), ['login', 'logout']);
  } finally { await s.close(); }
});

test('tampered cookie is rejected', async () => {
  const s = await start();
  try {
    const r = await s.login();
    const [id] = r.headers.get('set-cookie').split(';')[0].split('=')[1].split('.');
    const res = await fetch(`${s.base}/api/me`, { headers: { Cookie: `itsm_session=${id}.forged` } });
    assert.equal(res.status, 401);
  } finally { await s.close(); }
});

test('CORS: only the UI origin, credentials allowed; others blocked on writes', async () => {
  const s = await start();
  try {
    const pre = await fetch(`${s.base}/api/auth/login`, { method: 'OPTIONS', headers: { Origin: UI } });
    assert.equal(pre.status, 204);
    assert.equal(pre.headers.get('access-control-allow-origin'), UI);
    assert.equal(pre.headers.get('access-control-allow-credentials'), 'true');
    const bad = await fetch(`${s.base}/api/auth/login`, {
      method: 'POST', headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' },
      body: JSON.stringify({ login: 'alice', password: 'demo' }),
    });
    assert.equal(bad.status, 403);
    assert.equal(bad.headers.get('access-control-allow-origin'), null);
  } finally { await s.close(); }
});

test('all data endpoints require login', async () => {
  const s = await start();
  try {
    for (const p of ['/api/incidents', '/api/requests', '/api/changes', '/api/cis', '/api/users', '/api/teams', '/api/stats/summary', '/api/incidents/1']) {
      assert.equal((await s.call('GET', p)).status, 401, p);
    }
    assert.equal((await s.call('POST', '/api/incidents', { title: 'x', description: 'y' })).status, 401);
  } finally { await s.close(); }
});
