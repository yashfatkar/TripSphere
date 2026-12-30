import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import cookieParser from 'cookie-parser';
import express, { type ErrorRequestHandler } from 'express';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import { z } from 'zod';
import { authRouter } from './auth.js';
import { config } from './config.js';
import { log, one } from './db.js';
import { AppError } from './http.js';
import { accountRouter } from './modules/account.js';
import { manageRouter } from './modules/manage.js';
import { notifyRouter } from './modules/notify.js';
import { paymentsRouter } from './modules/payments.js';
import { reservationsRouter } from './modules/reservations.js';
import { searchRouter } from './modules/search.js';
import { openapi } from './openapi.js';
import { pricing } from './pricing-client.js';

declare module 'http' {
  interface IncomingMessage { rawBody?: Buffer }
}

const stats = { requests: 0, errors: 0, totalMs: 0 };

const onError: ErrorRequestHandler = (err, req, res, next) => {
  if (res.headersSent) return next(err);
  let known: AppError;
  let fields: unknown;
  if (err instanceof AppError) known = err;
  else if (err instanceof z.ZodError) {
    known = new AppError(400, 'INVALID_INPUT', 'Please check the highlighted fields');
    fields = Object.fromEntries(err.issues.map((i) => [i.path.join('.') || 'body', i.message]));
  } else if (err.type === 'entity.too.large') known = new AppError(413, 'TOO_LARGE', 'The data is too large');
  else if (err.type === 'entity.parse.failed') known = new AppError(400, 'INVALID_JSON', 'The request is not valid JSON');
  else {
    log({ level: 'error', msg: 'unexpected error', requestId: req.id, error: err.stack });
    known = new AppError(500, 'INTERNAL', 'Something went wrong. Please try again.');
  }
  res.status(known.status).json({ error: { code: known.code, message: known.message, ...(fields ? { fields } : {}), requestId: req.id } });
};

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use((req, res, next) => {
    const given = req.headers['x-request-id'];
    req.id = typeof given === 'string' && /^[\w-]{8,64}$/.test(given) ? given : randomUUID();
    res.setHeader('x-request-id', req.id);
    const started = Date.now();
    res.on('finish', () => {
      const ms = Date.now() - started;
      stats.requests++; stats.totalMs += ms;
      if (res.statusCode >= 500) stats.errors++;
      // Only the path is logged, never the body or the query text.
      if (req.originalUrl.startsWith('/api')) log({ requestId: req.id, method: req.method, path: req.originalUrl.split('?')[0], status: res.statusCode, ms, userId: req.user?.id });
    });
    next();
  });
  app.use(helmet({
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' }, // the map server needs to know which site asks
    strictTransportSecurity: config.COOKIE_SECURE,
    contentSecurityPolicy: {
      directives: {
        // Next.js static pages carry small inline scripts, so inline is allowed here.
        scriptSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'https://tile.openstreetmap.org'],
        upgradeInsecureRequests: null,
      },
    },
  }));
  app.use(express.json({ limit: '300kb', verify: (req, _res, buf) => { req.rawBody = buf; } }));
  app.use(cookieParser());

  app.get('/health', (_req, res) => { res.json({ status: 'ok' }); });
  app.get('/ready', async (_req, res) => {
    const [db, price] = await Promise.allSettled([one('SELECT 1'), pricing('/ready', { timeoutMs: 2000 })]);
    const state = (r: PromiseSettledResult<unknown>) => (r.status === 'fulfilled' ? 'ok' : 'down');
    res.status(db.status === 'fulfilled' ? 200 : 503).json({ database: state(db), pricing: state(price) });
  });
  app.get('/metrics', async (_req, res) => {
    const q = await one(`SELECT (SELECT count(*)::int FROM notifications WHERE status = 'pending') AS pending, (SELECT count(*)::int FROM notifications WHERE status = 'failed') AS failed,
      (SELECT count(*)::int FROM refunds WHERE status = 'failed') AS refunds_failed, (SELECT count(*)::int FROM payments WHERE status = 'review') AS payments_review,
      (SELECT count(*)::int FROM reservations WHERE status = 'held') AS held`);
    res.type('text/plain').send([
      `tripsphere_requests_total ${stats.requests}`, `tripsphere_errors_total ${stats.errors}`, `tripsphere_request_ms_sum ${stats.totalMs}`,
      `tripsphere_messages_pending ${q!.pending}`, `tripsphere_messages_failed ${q!.failed}`,
      `tripsphere_refunds_failed ${q!.refunds_failed}`, `tripsphere_payments_to_check ${q!.payments_review}`, `tripsphere_bookings_held ${q!.held}`,
    ].join('\n') + '\n');
  });

  const v1 = express.Router();
  v1.use('/auth', authRouter);
  v1.use(searchRouter);
  v1.use('/reservations', reservationsRouter);
  v1.use(paymentsRouter);
  v1.use(accountRouter);
  v1.use(manageRouter);
  v1.use(notifyRouter);
  v1.use(() => { throw new AppError(404, 'NOT_FOUND', 'There is no such address'); });
  app.use('/api/v1', v1);

  const spec = openapi();
  app.get('/openapi.json', (_req, res) => { res.json(spec); });
  app.use('/docs', swaggerUi.serve, swaggerUi.setup(spec, { customSiteTitle: 'TripSphere API' }));

  const web = resolve(config.WEB_DIR);
  if (existsSync(web)) {
    // The build makes both "trips.html" and a "trips" folder, so page addresses are matched first.
    app.get(/^\/([a-z-]+)\/?$/, (req, res, next) => {
      const page = resolve(web, `${req.params[0]}.html`);
      if (existsSync(page)) res.sendFile(page);
      else next();
    });
    app.use(express.static(web, { redirect: false }));
    app.use((_req, res) => { res.status(404).sendFile(resolve(web, '404.html')); });
  }
  app.use(onError);
  return app;
}
