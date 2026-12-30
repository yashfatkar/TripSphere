import pg from 'pg';
import { config } from './config.js';

pg.types.setTypeParser(pg.types.builtins.DATE, (v) => v); // keep plain dates as text
pg.types.setTypeParser(pg.types.builtins.INT8, Number);
// Money (numeric) stays text, because JavaScript numbers cannot hold every decimal exactly.

export const pool = new pg.Pool({
  connectionString: config.DATABASE_URL,
  max: 10,
  connectionTimeoutMillis: 5000,
  options: `-c search_path=${config.DB_SCHEMA}`,
});
pool.on('error', (err) => log({ level: 'error', msg: 'idle database connection lost', error: err.message }));

export type Row = Record<string, any>;
export type Db = Pick<pg.PoolClient, 'query'>;

export const rows = async <T extends Row = Row>(sql: string, params: unknown[] = [], db: Db = pool): Promise<T[]> =>
  (await db.query(sql, params)).rows as T[];

export const one = async <T extends Row = Row>(sql: string, params: unknown[] = [], db: Db = pool) =>
  (await rows<T>(sql, params, db))[0];

/** Everything inside succeeds together or is undone together. */
export async function tx<T>(work: (db: Db) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export function log(entry: Record<string, unknown>) {
  if (config.NODE_ENV !== 'test') console.log(JSON.stringify({ at: new Date().toISOString(), service: 'api', ...entry }));
}
