import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { need } from '../auth.js';
import { config } from '../config.js';
import { one, rows, type Row, tx } from '../db.js';
import { AppError, audit, conflict, id, notFound, text } from '../http.js';
import { heldToBooked } from './inventory.js';
import { MAX_ATTEMPTS, notify } from './notify.js';
import { findVisible, lockReservation, move } from './reservations.js';

// ---- Sandbox payment company. It keeps its own records and moves no real money. ----
const sandbox = {
  async createCharge(ref: string, amount: string, currency: string) {
    if (config.PAYMENT_FAIL) throw new AppError(503, 'PAYMENT_DOWN', 'The payment service is not answering. Your room is still held, please try again.');
    await rows('INSERT INTO sandbox_charges (ref, amount, currency) VALUES ($1,$2,$3)', [ref, amount, currency]);
  },
  getCharge: (ref: string) => one('SELECT * FROM sandbox_charges WHERE ref = $1', [ref]),
  /** The same refund id twice is one refund, so a retry is safe. */
  async refund(refundId: string, ref: string, amount: string) {
    if (config.PAYMENT_FAIL) throw new Error('Payment provider is not answering');
    await rows('INSERT INTO sandbox_refunds (refund_id, ref, amount) VALUES ($1,$2,$3) ON CONFLICT (refund_id) DO NOTHING', [refundId, ref, amount]);
  },
};

export const sign = (raw: string | Buffer) => createHmac('sha256', config.WEBHOOK_SECRET).update(raw).digest('hex');
export const PaymentEvent = z.object({
  eventId: z.string().min(8).max(100), ref: z.string().max(100), status: z.enum(['succeeded', 'failed']),
  amount: z.string().regex(/^\d+(\.\d{1,2})?$/), currency: z.string().length(3),
});

/** Applies one result from the provider. It can arrive twice, late, or after the hold ended. */
export async function applyPayment(e: z.infer<typeof PaymentEvent>): Promise<'done' | 'duplicate' | 'review' | 'refunded'> {
  return tx(async (db) => {
    const first = await db.query('INSERT INTO webhook_events (event_id) VALUES ($1) ON CONFLICT DO NOTHING', [e.eventId]);
    if (!first.rowCount) return 'duplicate';
    const found = await one('SELECT reservation_id FROM payments WHERE provider_ref = $1', [e.ref], db);
    if (!found) throw notFound('Payment');
    const r = await lockReservation(db, found.reservation_id); // always the reservation first, then the payment
    const pay = (await one('SELECT * FROM payments WHERE provider_ref = $1 FOR UPDATE', [e.ref], db))!;
    if (pay.status !== 'pending') return 'duplicate';

    const save = (status: string, note?: string) => db.query('UPDATE payments SET status = $2, note = $3 WHERE id = $1', [pay.id, status, note ?? null]);
    if (e.status === 'failed') {
      await save('failed', 'Declined');
      return 'done';
    }
    if (Number(e.amount) !== Number(pay.amount) || e.currency !== r.currency) {
      await save('review', `Provider reported ${e.currency} ${e.amount}`);
      return 'review';
    }
    await save('succeeded');
    if (r.status === 'held') {
      // A little late is fine: while the status is "held", the rooms are still kept for this traveler.
      await move(db, r, 'confirmed', null, 'Payment received');
      await heldToBooked(db, r as any);
      await notify(db, r.traveler_id, `Booking ${r.code} is confirmed. Check-in: ${r.check_in}.`, `confirm:${r.id}`);
      return 'done';
    }
    // The rooms were already given back, so the money goes back too.
    await db.query(`INSERT INTO refunds (payment_id, amount, reason) VALUES ($1,$2,$3)`, [pay.id, pay.amount, `Paid after the booking was ${r.status}`]);
    await notify(db, r.traveler_id, `Your payment for ${r.code} came too late, so it will be refunded in full.`, `late:${pay.id}`);
    return 'refunded';
  });
}

/** Asks the provider about payments that stay "pending". This repairs a lost callback. */
export async function reconcilePayments(olderThanSec = 60) {
  const open = await rows(`SELECT provider_ref FROM payments WHERE status = 'pending' AND created_at < now() - $1 * interval '1 second' LIMIT 50`, [olderThanSec]);
  let fixed = 0;
  for (const { provider_ref: ref } of open) {
    const c = await sandbox.getCharge(ref);
    if (!c) continue;
    if (c.status === 'created') {
      // Not paid. Close it only when the booking no longer waits for money.
      await rows(`UPDATE payments y SET status = 'failed', note = 'Not finished in time' FROM reservations v WHERE y.provider_ref = $1 AND y.status = 'pending' AND v.id = y.reservation_id AND v.status <> 'held'`, [ref]);
    } else if ((await applyPayment({ eventId: `check-${ref}`, ref, status: c.status, amount: c.amount, currency: c.currency })) !== 'duplicate') fixed++;
  }
  return fixed;
}

/** Sends waiting refunds, with more time between tries. After the limit, support can try again. */
export async function sendRefunds() {
  return tx(async (db) => {
    const due = await rows(
      `SELECT f.*, y.provider_ref, v.traveler_id, v.code, v.currency FROM refunds f JOIN payments y ON y.id = f.payment_id JOIN reservations v ON v.id = y.reservation_id
       WHERE f.status = 'pending' AND f.next_attempt_at <= now() LIMIT 20 FOR UPDATE OF f SKIP LOCKED`, [], db);
    for (const f of due) {
      try {
        await sandbox.refund(f.id, f.provider_ref, f.amount);
        await db.query(`UPDATE refunds SET status = 'succeeded', attempts = attempts + 1, last_error = NULL WHERE id = $1`, [f.id]);
        await notify(db, f.traveler_id, `${f.currency} ${f.amount} was refunded for ${f.code}.`, `refund:${f.id}`);
      } catch (err) {
        await db.query(
          `UPDATE refunds SET attempts = attempts + 1, last_error = $2, status = CASE WHEN attempts + 1 >= $3 THEN 'failed' ELSE 'pending' END,
             next_attempt_at = now() + interval '5 seconds' * power(2, attempts) WHERE id = $1`, [f.id, (err as Error).message, MAX_ATTEMPTS]);
      }
    }
    return due.length;
  });
}

export const SandboxPay = z.object({ outcome: z.enum(['success', 'declined', 'lost_callback']) });
export const Review = z.object({ note: text(300) });

const ownPayment = async (userId: string, paymentId: string): Promise<Row> => {
  const y = await one(`SELECT y.* FROM payments y JOIN reservations v ON v.id = y.reservation_id WHERE y.id = $1 AND v.traveler_id = $2`, [id.parse(paymentId), userId]);
  if (!y) throw notFound('Payment');
  return y;
};

export const paymentsRouter = Router()
  .post('/reservations/:id/payments', need('traveler'), async (req, res) => {
    const seen = await findVisible(req.user, String(req.params.id));
    const made = await tx(async (db) => {
      const r = await lockReservation(db, seen.id);
      if (r.status !== 'held' || new Date(r.held_until) < new Date()) throw conflict('The time to pay is over. Please search again.');
      // The amount always comes from our own record, never from the browser.
      const open = await one(`SELECT id, amount FROM payments WHERE reservation_id = $1 AND status = 'pending'`, [r.id], db);
      if (open) return open;
      const ref = `sbx_${randomUUID()}`;
      await sandbox.createCharge(ref, r.total, r.currency);
      return one('INSERT INTO payments (reservation_id, provider_ref, amount) VALUES ($1,$2,$3) RETURNING id, amount', [r.id, ref, r.total], db);
    });
    res.status(201).json(made);
  })
  // Plays the part of the payment company's own page. No card details are ever asked for.
  .post('/sandbox/payments/:id', need('traveler'), async (req, res) => {
    const { outcome } = SandboxPay.parse(req.body);
    const pay = await ownPayment(req.user.id, String(req.params.id));
    const charge = await one(`UPDATE sandbox_charges SET status = $2 WHERE ref = $1 AND status = 'created' RETURNING *`, [pay.provider_ref, outcome === 'declined' ? 'failed' : 'succeeded']);
    if (!charge) throw conflict('This payment is already finished');
    if (outcome !== 'lost_callback') {
      const raw = JSON.stringify({ eventId: randomUUID(), ref: charge.ref, status: charge.status, amount: charge.amount, currency: charge.currency });
      await receive(raw, sign(raw));
    }
    res.json({ status: (await ownPayment(req.user.id, pay.id)).status });
  })
  .post('/webhooks/payments', async (req, res) => { res.json({ result: await receive(req.rawBody ?? '', String(req.headers['x-signature'] ?? '')) }); })

  .get('/payments/problems', need('support', 'admin'), async (_req, res) => {
    const [review, refunds] = await Promise.all([
      rows(`SELECT y.id, y.amount, y.note, y.created_at, v.code, v.id AS reservation_id FROM payments y JOIN reservations v ON v.id = y.reservation_id WHERE y.status = 'review' ORDER BY y.created_at`),
      rows(`SELECT f.id, f.amount, f.last_error, f.attempts, f.created_at, v.code, v.id AS reservation_id FROM refunds f JOIN payments y ON y.id = f.payment_id JOIN reservations v ON v.id = y.reservation_id WHERE f.status = 'failed' ORDER BY f.created_at`),
    ]);
    res.json({ review, refunds });
  })
  .post('/refunds/:id/retry', need('support'), async (req, res) => {
    const f = await one(`UPDATE refunds SET status = 'pending', attempts = 0, next_attempt_at = now() WHERE id = $1 AND status = 'failed' RETURNING id, status`, [id.parse(req.params.id)]);
    if (!f) throw notFound('Failed refund');
    await audit(req, 'refund.retry', f.id);
    res.json(f);
  })
  .post('/payments/:id/close-review', need('support'), async (req, res) => {
    const { note } = Review.parse(req.body);
    const y = await one(`UPDATE payments SET status = 'failed', note = note || '. ' || $2 WHERE id = $1 AND status = 'review' RETURNING id, status`, [id.parse(req.params.id), note]);
    if (!y) throw notFound('Payment to check');
    await audit(req, 'payment.close_review', y.id, { note });
    res.json(y);
  });

/** Every provider message goes through here. The signature proves who sent it. */
async function receive(raw: string | Buffer, signature: string) {
  const given = Buffer.from(signature);
  const wanted = Buffer.from(sign(raw));
  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) throw new AppError(401, 'BAD_SIGNATURE', 'The signature is wrong');
  return applyPayment(PaymentEvent.parse(JSON.parse(raw.toString())));
}
