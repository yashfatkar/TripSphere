import { type ChildProcess, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

let python: ChildProcess;
const url = process.env.TEST_DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/tripsphere_test';

export async function setup() {
  const db = new pg.Client({ connectionString: url });
  await db.connect();
  await db.query('DROP SCHEMA IF EXISTS tripsphere_test CASCADE');
  await db.end();
  python = spawn(process.env.PYTHON ?? 'python3', ['-m', 'uvicorn', 'app.main:app', '--port', '8099', '--log-level', 'warning'], {
    cwd: fileURLToPath(new URL('../../../services/pricing', import.meta.url)),
    env: { ...process.env, DATABASE_URL: url, DB_SCHEMA: 'tripsphere_test' },
    stdio: 'ignore',
  });
  for (let i = 0; i < 50; i++) {
    if (await fetch('http://127.0.0.1:8099/health').then((r) => r.ok, () => false)) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('The Python service did not start. Install services/pricing/requirements.txt or set PYTHON.');
}
export const teardown = () => { python.kill(); };
