import { createClient } from 'redis';
import { config } from './config.js';
import { log } from './db.js';

const client = config.REDIS_URL
  ? createClient({ url: config.REDIS_URL, disableOfflineQueue: true, socket: { reconnectStrategy: (n) => Math.min(n * 200, 5000) } })
  : null;
client?.on('error', (err) => log({ level: 'warn', msg: 'redis problem', error: err.message }));
client?.connect().catch(() => {});

/** Remembers a slow result for a few seconds. Without Redis it simply does the work each time. */
export async function cached<T>(key: string, seconds: number, work: () => Promise<T>): Promise<T> {
  const hit = await client?.get(`rs:${key}`).catch(() => null);
  if (hit) return JSON.parse(hit) as T;
  const value = await work();
  await client?.set(`rs:${key}`, JSON.stringify(value), { EX: seconds }).catch(() => {});
  return value;
}
export const closeCache = () => client?.destroy();
