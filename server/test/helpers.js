import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createMockBackend } from '../src/mock-backend.js';

export const UI = 'https://itsm.getservices.ai';

export function testConfig(extra = {}) {
  return loadConfig({
    ITSM_ENV_FILE: '',
    ITSM_MOCK: '1',
    ITSM_LOG_DIR: mkdtempSync(join(tmpdir(), 'itsm-')),
    ITSM_LOGIN_MAX_ATTEMPTS: '3',
    ITSM_ADMIN_ELEVATION: '0',
    ...extra,
  });
}

/** Start an app on an ephemeral port. Returns helpers incl. cookie-aware fetch. */
export async function start({ backend, config } = {}) {
  config ??= testConfig();
  backend ??= createMockBackend(config);
  const app = createApp({ config, backend });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  let cookie = '';
  const call = async (method, path, body, headers = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
  };
  const login = async (user = 'alice', password = 'demo') => {
    const r = await call('POST', '/api/auth/login', { login: user, password });
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return r;
  };
  return {
    app, config, base, call, login,
    clearCookie: () => { cookie = ''; },
    close: () => app.close(),
  };
}
