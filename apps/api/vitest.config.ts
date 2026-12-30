import { defineConfig } from 'vitest/config';

// Tests use a real PostgreSQL database and the real Python service.
const DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/tripsphere_test';
export default defineConfig({
  test: {
    globalSetup: './test/setup.ts',
    fileParallelism: false,
    testTimeout: 20_000,
    env: { NODE_ENV: 'test', DATABASE_URL, DB_SCHEMA: 'tripsphere_test', PRICING_URL: 'http://127.0.0.1:8099', RUN_WORKER: 'false' },
  },
});
