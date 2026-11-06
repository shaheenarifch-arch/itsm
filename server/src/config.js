import { readFileSync, existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

/** Parse a KEY=VALUE env file (comments and optional quotes supported). */
export function parseEnvFile(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m || line.trim().startsWith('#')) continue;
    let v = m[2];
    if (/^(['"]).*\1$/.test(v)) v = v.slice(1, -1);
    out[m[1]] = v;
  }
  return out;
}

const bool = (v, def) => (v === undefined || v === '' ? def : /^(1|true|yes|on)$/i.test(v));
const int = (v, def) => (v === undefined || v === '' ? def : Number.parseInt(v, 10));

/**
 * Build config from /etc/itsm/env (or ITSM_ENV_FILE) overlaid by process env vars.
 * @param {Record<string,string|undefined>} [env]
 */
export function loadConfig(env = process.env) {
  const file = env.ITSM_ENV_FILE ?? '/etc/itsm/env';
  const fileVars = file && existsSync(file) ? parseEnvFile(readFileSync(file, 'utf8')) : {};
  const e = { ...fileVars, ...env };

  const mock = bool(e.ITSM_MOCK, false);
  const config = {
    mock,
    host: e.ITSM_HOST || '127.0.0.1',
    port: int(e.ITSM_PORT, 8091),
    itopUrl: e.ITSM_ITOP_URL || 'http://127.0.0.1:8090/webservices/rest.php',
    itopUser: e.ITSM_ITOP_USER || '',
    itopPassword: e.ITSM_ITOP_PASSWORD || '',
    sessionSecret: e.ITSM_SESSION_SECRET || '',
    allowedOrigins: (e.ITSM_ALLOWED_ORIGINS || 'https://itsm.getservices.ai').split(',').map((s) => s.trim()).filter(Boolean),
    cookieSecure: bool(e.ITSM_COOKIE_SECURE, true),
    trustProxy: bool(e.ITSM_TRUST_PROXY, false),
    sessionTtlSeconds: int(e.ITSM_SESSION_TTL_HOURS, 8) * 3600,
    loginMaxAttempts: int(e.ITSM_LOGIN_MAX_ATTEMPTS, 5),
    loginWindowSeconds: int(e.ITSM_LOGIN_WINDOW_SECONDS, 900),
    logDir: e.ITSM_LOG_DIR || '/var/log/itsm-api',
    dataDir: e.ITSM_DATA_DIR || e.ITSM_LOG_DIR || '/var/log/itsm-api',
    publicUrl: (e.ITSM_PUBLIC_URL || 'https://itsm-api.getservices.ai').replace(/\/$/, ''),
    mcpEnabled: bool(e.ITSM_MCP_ENABLED, true),
    mcpRatePerMinute: int(e.ITSM_MCP_RATE_PER_MINUTE, 60),
    mcpWriteRatePerMinute: int(e.ITSM_MCP_WRITE_RATE_PER_MINUTE, 10),
    mcpAllowedOrigins: (e.ITSM_MCP_ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean),
    mockPassword: e.ITSM_MOCK_PASSWORD || 'demo',
    dataDir: e.ITSM_DATA_DIR || e.ITSM_LOG_DIR || '/var/log/itsm-api',
    mcpPublicUrl: e.ITSM_MCP_PUBLIC_URL || 'https://itsm-api.getservices.ai/mcp',
    mcpRatePerMinute: int(e.ITSM_MCP_RATE_PER_MINUTE, 60),
    mcpMaxSessions: int(e.ITSM_MCP_MAX_SESSIONS, 50),
    builderUrl: e.ITSM_BUILDER_URL || 'https://agent.getservices.ai/builder/api',
    builderToken: e.ITSM_BUILDER_TOKEN || '',
    builderTimeoutMs: int(e.ITSM_BUILDER_TIMEOUT_MS, 20000),
  };

  if (mock) {
    if (!config.sessionSecret) config.sessionSecret = randomBytes(32).toString('hex');
  } else {
    const missing = [];
    if (!config.itopUser) missing.push('ITSM_ITOP_USER');
    if (!config.itopPassword) missing.push('ITSM_ITOP_PASSWORD');
    if (config.sessionSecret.length < 32) missing.push('ITSM_SESSION_SECRET (min 32 chars)');
    if (missing.length) throw new Error(`Missing/invalid configuration: ${missing.join(', ')}`);
  }
  return config;
}
