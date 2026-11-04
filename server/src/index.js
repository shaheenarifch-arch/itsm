import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createItopBackend } from './itop-backend.js';
import { createMockBackend } from './mock-backend.js';

const config = loadConfig();
const backend = config.mock ? createMockBackend(config) : createItopBackend(config);
const app = createApp({ config, backend });

app.server.listen(config.port, config.host, () => {
  console.log(`itsm-api listening on ${config.host}:${config.port} (${backend.mode} mode)`);
  if (config.mock) console.warn('MOCK MODE: sample data only, do not use in production');
});

for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => app.close().then(() => process.exit(0)));
}
