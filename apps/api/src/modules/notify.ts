import { Router } from 'express';
import { z } from 'zod';
import { need } from '../auth.js';
import { config } from '../config.js';
import { type Db, one, rows, tx } from '../db.js';
import { id, notFound, Page, paged } from '../http.js';

export const MAX_ATTEMPTS = 5;

/** Queues a message inside the caller's transaction. The key means it can never be queued twice. */
export const notify = (db: Db, userId: string, message: string, key: string) =>
  db.query('INSERT INTO notifications (user_id, message, dedupe_key) VALUES ($1,$2,$3) ON CONFLICT (dedupe_key) DO NOTHING', [userId, message, key]);

/** Sample email sender. It only pretends to send. */
export async function sendEmail(_message: { id: string; message: string }): Promise<void> {
  if (config.NOTIFY_FAIL) throw new Error('Email provider is not answering');
}

/** Sends waiting messages. SKIP LOCKED lets several workers run without sending one twice. */
export async function sendDueMessages(send = sendEmail) {
  return tx(async (db) => {
    const due = await rows(`SELECT * FROM notifications WHERE status = 'pending' AND next_attempt_at <= now() ORDER BY created_at LIMIT 20 FOR UPDATE SKIP LOCKED`, [], db);
    for (const n of due) {
      try {
        await send(n as { id: string; message: string });
        await db.query(`UPDATE notifications SET status = 'sent', attempts = attempts + 1, last_error = NULL WHERE id = $1`, [n.id]);
      } catch (err) {
        await db.query(
          `UPDATE notifications SET attempts = attempts + 1, last_error = $2, status = CASE WHEN attempts + 1 >= $3 THEN 'failed' ELSE 'pending' END,
             next_attempt_at = now() + interval '5 seconds' * power(2, attempts) WHERE id = $1`, [n.id, (err as Error).message, MAX_ATTEMPTS]);
      }
    }
    return due.length;
  });
}

export const notifyRouter = Router()
  .get('/notifications', need(), async (req, res) => {
    const f = Page.extend({ status: z.enum(['pending', 'sent', 'failed']).optional() }).parse(req.query);
    const all = ['support', 'admin'].includes(req.user.role);
    const p: unknown[] = [];
    const where = [all ? 'TRUE' : `n.user_id = $${p.push(req.user.id)}`];
    if (f.status) where.push(`n.status = $${p.push(f.status)}`);
    res.json(await paged(
      `SELECT n.id, n.message, n.status, n.attempts, n.created_at, u.name AS user_name${all ? ', n.last_error' : ''}
       FROM notifications n JOIN users u ON u.id = n.user_id WHERE ${where.join(' AND ')}`, p, 'created_at DESC, id', f));
  })
  .post('/notifications/:id/retry', need('support', 'admin'), async (req, res) => {
    const n = await one(`UPDATE notifications SET status = 'pending', attempts = 0, next_attempt_at = now() WHERE id = $1 AND status = 'failed' RETURNING id, status`, [id.parse(req.params.id)]);
    if (!n) throw notFound('Failed message');
    res.json(n);
  });
