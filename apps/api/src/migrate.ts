import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { config } from './config.js';
import { log } from './db.js';

const dir = new URL('../migrations/', import.meta.url);

/** Applies each SQL file once, in name order. A lock stops two servers doing it together. */
export async function migrate() {
  const db = new pg.Client({ connectionString: config.DATABASE_URL });
  await db.connect();
  try {
    await db.query('SELECT pg_advisory_lock(727001)');
    await db.query(`CREATE SCHEMA IF NOT EXISTS ${config.DB_SCHEMA}`);
    await db.query(`SET search_path = ${config.DB_SCHEMA}`);
    await db.query('CREATE TABLE IF NOT EXISTS migrations (name text PRIMARY KEY, at timestamptz DEFAULT now())');
    const done = new Set((await db.query('SELECT name FROM migrations')).rows.map((r) => r.name));
    for (const name of (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort()) {
      if (done.has(name)) continue;
      await db.query('BEGIN');
      try {
        await db.query(await readFile(new URL(name, dir), 'utf8'));
        await db.query('INSERT INTO migrations (name) VALUES ($1)', [name]);
        await db.query('COMMIT');
      } catch (err) {
        await db.query('ROLLBACK');
        throw err;
      }
      log({ msg: 'migration applied', name });
    }
  } finally {
    await db.end();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await migrate();
