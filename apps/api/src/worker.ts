import { log } from './db.js';
import { extendCalendar } from './modules/inventory.js';
import { sendDueMessages } from './modules/notify.js';
import { reconcilePayments, sendRefunds } from './modules/payments.js';
import { completeStays, expireHolds } from './modules/reservations.js';

let nextRun = 0;
/** Slow work that is needed only once an hour. */
async function hourly() {
  if (Date.now() < nextRun) return;
  await extendCalendar();
  await completeStays();
  nextRun = Date.now() + 3_600_000;
}

export function startWorker() {
  const jobs = { expireHolds, reconcilePayments: () => reconcilePayments(), sendRefunds, sendDueMessages: () => sendDueMessages(), hourly };
  let stopped = false;
  let timer: NodeJS.Timeout;
  let running: Promise<void> = Promise.resolve();
  const round = async () => {
    for (const [name, job] of Object.entries(jobs)) {
      await job().catch((err) => log({ level: 'error', msg: 'job failed', job: name, error: err.message }));
    }
    if (!stopped) timer = setTimeout(() => { running = round(); }, 3000);
  };
  running = round();
  return async () => { stopped = true; clearTimeout(timer); await running; };
}
