import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const yaml = readFileSync(new URL('../openapi.yaml', import.meta.url), 'utf8');

test('openapi.yaml documents every endpoint', () => {
  assert.match(yaml, /^openapi: 3\.1\.0/m);
  const expected = [
    '/api/auth/login', '/api/auth/logout', '/api/me', '/api/incidents', '/api/incidents/{id}', '/api/incidents/{id}/comments',
    '/api/requests', '/api/requests/{id}', '/api/changes', '/api/changes/{id}', '/api/cis', '/api/cis/{id}',
    '/api/users', '/api/users/{id}', '/api/teams', '/api/teams/{id}', '/api/stats/summary', '/healthz',
  ];
  for (const p of expected) assert.ok(yaml.includes(`\n  ${p}:\n`), `missing path ${p}`);
});
