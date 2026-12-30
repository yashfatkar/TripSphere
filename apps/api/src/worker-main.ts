import { log, pool } from './db.js';
import { startWorker } from './worker.js';

const stop = startWorker();
log({ msg: 'worker started' });
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, async () => { await stop(); await pool.end(); process.exit(0); });
}
