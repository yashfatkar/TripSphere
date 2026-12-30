import { z } from 'zod';

const flag = (def: boolean) =>
  z.enum(['true', 'false']).default(def ? 'true' : 'false').transform((v) => v === 'true');

const Env = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(4000),
  DATABASE_URL: z.string().default('postgresql://postgres:postgres@localhost:5432/tripsphere'),
  DB_SCHEMA: z.string().regex(/^[a-z_][a-z0-9_]*$/).default('tripsphere'),
  JWT_SECRET: z.string().min(16).default('dev-only-secret-change-me'),
  SERVICE_KEY: z.string().min(8).default('dev-service-key'),
  WEBHOOK_SECRET: z.string().min(8).default('dev-webhook-secret'),
  PRICING_URL: z.string().default('http://localhost:8001'),
  REDIS_URL: z.string().optional(),
  COOKIE_SECURE: flag(false),
  RUN_WORKER: flag(true),
  HOLD_MINUTES: z.coerce.number().positive().default(10),
  NOTIFY_FAIL: flag(false),
  PAYMENT_FAIL: flag(false),
  WEB_DIR: z.string().default('../web/out'),
});

// Empty values (common in .env files) count as "not set".
const given = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== ''));
export const config = Env.parse(given);

if (config.NODE_ENV === 'production') {
  for (const key of ['JWT_SECRET', 'SERVICE_KEY', 'WEBHOOK_SECRET'] as const) {
    if (config[key].startsWith('dev-')) throw new Error(`Set a real ${key} before running in production`);
  }
}
