import pg from 'pg';

// Starts the browser test with an empty schema.
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
await db.query('DROP SCHEMA IF EXISTS tripsphere_e2e CASCADE');
await db.end();
