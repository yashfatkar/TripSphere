import { createApp } from './app.js';
import { closeCache } from './cache.js';
import { config } from './config.js';
import { log, pool } from './db.js';
import { migrate } from './migrate.js';
import { seed } from './seed.js';
import { startWorker } from './worker.js';

await migrate();
if (process.env.SEED_DEMO === 'true') await seed();
const stopWorker = config.RUN_WORKER ? startWorker() : null;
const server = createApp().listen(config.PORT, () => log({ msg: 'api started', port: config.PORT }));

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    log({ msg: 'stopping' });
    setTimeout(() => process.exit(1), 10_000).unref();
    server.close(async () => {
      await stopWorker?.();
      closeCache();
      await pool.end();
      process.exit(0);
    });
    server.closeIdleConnections();
  });
}
