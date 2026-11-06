import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const yaml = readFileSync(new URL('../openapi.yaml', import.meta.url), 'utf8');

test('openapi.yaml documents every endpoint', () => {
  assert.match(yaml, /^openapi: 3\.1\.0/m);
  const expected = [
    '/api/auth/login', '/api/auth/logout', '/api/me', '/api/incidents', '/api/incidents/{id}', '/api/incidents/{id}/comments',
    '/api/requests', '/api/requests/{id}', '/api/changes', '/api/changes/{id}', '/api/cis', '/api/cis/{id}',
    '/api/users', '/api/users/{id}', '/api/teams', '/api/teams/{id}', '/api/stats/summary', '/healthz', '/mcp', '/api/tokens', '/api/tokens/{id}', '/api/admin/mcp', '/api/admin/mcp/tokens/{id}', '/api/admin/mcp/logs',
    '/api/studio/sessions', '/api/studio/sessions/{id}', '/api/studio/sessions/{id}/answers', '/api/studio/sessions/{id}/plan',
    '/api/studio/sessions/{id}/gates/{gate}', '/api/studio/sessions/{id}/checkpoints/{cp}', '/api/studio/sessions/{id}/checkpoints/{cp}/restore',
    '/api/auth/elevate', '/api/auth/drop-elevation', '/api/auth/impersonate', '/api/auth/stop-impersonating', '/api/me/profile', '/api/me/preferences',
    '/api/builds', '/api/builds/{id}', '/api/builds/{id}/undo', '/api/dashboards', '/api/dashboards/{id}/data', '/api/dashboards/preview',
  ];
  for (const p of expected) assert.ok(yaml.includes(`\n  ${p}:\n`), `missing path ${p}`);
});
