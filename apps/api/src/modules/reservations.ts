import { createHash, randomInt } from 'node:crypto';
import { type Request, Router } from 'express';
import { z } from 'zod';
import { need, type User } from '../auth.js';
import { config } from '../config.js';
import { type Db, one, rows, type Row, tx } from '../db.js';
import { AppError, audit, conflict, id, notFound, Page, paged, text } from '../http.js';
import { pricing } from '../pricing-client.js';
import { holdRooms, nightsOf, releaseBooked, releaseHeld } from './inventory.js';
import { notify } from './notify.js';
import { checkDates, findOptions } from './search.js';

export const STATUSES = ['held', 'confirmed', 'cancelled', 'expired', 'completed'] as const;
type Status = (typeof STATUSES)[number];

/** The only status moves that are allowed. */
export const NEXT: Record<Status, Status[]> = {
  held: ['confirmed', 'expired', 'cancelled'], confirmed: ['cancelled', 'completed'], cancelled: [], expired: [], completed: [],
};

/** Changes a status and writes history. The caller holds a lock on the reservation. */
export async function move(db: Db, r: Row, to: Status, actorId: string | null, note?: string) {
  if (!NEXT[r.status as Status].includes(to)) throw conflict(`This booking is ${r.status} and cannot become ${to}`);
  await db.query('UPDATE reservations SET status = $2 WHERE id = $1', [r.id, to]);
  await db.query('INSERT INTO reservation_events (reservation_id, status, actor_id, note) VALUES ($1,$2,$3,$4)', [r.id, to, actorId, note ?? null]);
}

/** Which bookings a user may see: travelers their own, managers those of their hotels, support and admin all. */
export function visibleTo(user: User, params: unknown[]): string {
  if (user.role === 'traveler') return `v.traveler_id = $${params.push(user.id)}`;
  if (user.role === 'manager') return `p.manager_id = $${params.push(user.id)}`;
  return 'TRUE';
}

// Managers need names to welcome guests, but not the phone number or email.
const SELECT = (user: User) => `SELECT v.id, v.code, v.status, v.check_in, v.check_out, v.rooms, v.guests, v.total, v.currency, v.held_until, v.created_at,
    p.name AS property_name, p.city, p.scene, p.address, p.timezone, r.name AS room_name, rp.name AS plan_name, rp.breakfast,
    (SELECT full_name FROM guests g WHERE g.reservation_id = v.id AND g.is_lead) AS lead_guest
    ${user.role === 'manager' ? '' : ', v.phone, u.email AS traveler_email, u.name AS traveler_name'}
  FROM reservations v JOIN properties p ON p.id = v.property_id JOIN room_types r ON r.id = v.room_type_id
  JOIN rate_plans rp ON rp.id = v.rate_plan_id JOIN users u ON u.id = v.traveler_id`;

export async function findVisible(user: User, reservationId: string): Promise<Row> {
  const p: unknown[] = [id.parse(reservationId)];
  const r = await one(`${SELECT(user)} WHERE v.id = $1 AND ${visibleTo(user, p)}`, p);
  if (!r) throw notFound('Booking'); // same answer for "missing" and "not yours"
  return r;
}

export const lockReservation = async (db: Db, reservationId: string) => (await one('SELECT * FROM reservations WHERE id = $1 FOR UPDATE', [reservationId], db))!;

// No letters or numbers that look alike (0/O, 1/I). Random, so nobody can guess the next code.
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode = () => `TS-${Array.from({ length: 8 }, () => LETTERS[randomInt(LETTERS.length)]).join('')}`;

export const NewReservation = z.object({
  ratePlanId: id,
  checkIn: z.iso.date(),
  checkOut: z.iso.date(),
  rooms: z.number().int().min(1).max(5),
  guests: z.number().int().min(1).max(20),
  names: z.array(text(100)).min(1, 'Enter the main guest').max(20),
  phone: z.string().trim().regex(/^\+?[0-9 ]{8,15}$/, 'Enter a valid phone number'),
  coupon: z.string().trim().toUpperCase().max(30).optional().transform((v) => v || undefined),
  expectedTotal: z.string().regex(/^\d+(\.\d{1,2})?$/),
}).superRefine(checkDates).refine((v) => v.names.length <= v.guests, { path: ['names'], message: 'There are more names than guests' });

/**
 * Holds rooms for a few minutes while the traveler pays.
 * The price is worked out first (no locks held); then the rooms are checked again under locks.
 */
async function createHold(req: Request, b: z.infer<typeof NewReservation>, key: string) {
  const requestHash = createHash('sha256').update(JSON.stringify(b)).digest('hex');
  const replay = (old?: Row) => {
    if (old && old.request_hash !== requestHash) throw conflict('This idempotency key was used for a different booking');
    return old && { id: old.id as string, replay: true };
  };
  const findKey = () => one('SELECT id, request_hash FROM reservations WHERE traveler_id = $1 AND idempotency_key = $2', [req.user.id, key]);
  const earlier = replay(await findKey());
  if (earlier) return earlier;

  const [option] = await findOptions(b, { ratePlanId: b.ratePlanId }, req.id);
  if (!option) throw conflict('This room is not free for your dates. Please choose another.');
  if (Number(option.quote.total) !== Number(b.expectedTotal)) {
    throw new AppError(409, 'PRICE_CHANGED', `The price is now ${option.quote.currency} ${option.quote.total}. Please check it and book again.`);
  }
  try {
    return await tx(async (db) => {
      const s = { room_type_id: option.room_type_id, check_in: b.checkIn, check_out: b.checkOut, rooms: b.rooms };
      await holdRooms(db, s, nightsOf(s));
      const made = await one(
        `INSERT INTO reservations (code, traveler_id, property_id, room_type_id, rate_plan_id, check_in, check_out, rooms, guests, phone, held_until,
           currency, total, quote, free_days, fee_percent, idempotency_key, request_hash)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, now() + $11 * interval '1 minute', $12,$13,$14,$15,$16,$17,$18) RETURNING id`,
        [newCode(), req.user.id, option.property_id, option.room_type_id, b.ratePlanId, b.checkIn, b.checkOut, b.rooms, b.guests, b.phone, config.HOLD_MINUTES,
          option.quote.currency, option.quote.total, option.quote, option.free_days, option.fee_percent, key, requestHash], db);
      for (const [i, name] of b.names.entries()) await db.query('INSERT INTO guests (reservation_id, full_name, is_lead) VALUES ($1,$2,$3)', [made!.id, name, i === 0]);
      await db.query(`INSERT INTO reservation_events (reservation_id, status, actor_id) VALUES ($1,'held',$2)`, [made!.id, req.user.id]);
      await audit(req, 'reservation.hold', made!.id, {}, db);
      return { id: made!.id as string, replay: false };
    });
  } catch (err: any) {
    // The same request arrived twice at the same moment: give back the first one.
    const twin = replay(await findKey());
    if (twin) return twin;
    throw err;
  }
}

type CancelResult = { started: boolean; free_until: string | null; fee: string; refund: string };

/** Shows what cancelling would cost right now. */
async function cancelQuote(reservationId: string, requestId: string) {
  const r = (await one(
    `SELECT v.*, p.timezone, coalesce((SELECT sum(amount) FROM payments WHERE reservation_id = v.id AND status = 'succeeded'), 0) AS paid
     FROM reservations v JOIN properties p ON p.id = v.property_id WHERE v.id = $1`, [reservationId]))!;
  if (!NEXT[r.status as Status].includes('cancelled')) throw conflict(`This booking is ${r.status} and cannot be cancelled`);
  const result = await pricing<CancelResult>('/cancellation', {
    requestId,
    body: { paid: r.paid, currency: r.currency, check_in: r.check_in, timezone: r.timezone, free_days: r.free_days, fee_percent: r.fee_percent, now: new Date().toISOString() },
  });
  if (result.started && r.status === 'confirmed') throw conflict('The stay has started, so it cannot be cancelled here. Please contact the hotel.');
  return { currency: r.currency as string, paid: r.paid as string, ...result };
}

export const Cancel = z.object({ expectedRefund: z.string().max(20), reason: text(300), waiveFee: z.boolean().default(false) });
export const ListQuery = Page.extend({ status: z.enum(STATUSES).optional(), search: z.string().trim().max(100).optional() });

export const reservationsRouter = Router()
  .get('/', need(), async (req, res) => {
    const f = ListQuery.parse(req.query);
    const p: unknown[] = [];
    const where = [visibleTo(req.user, p)];
    if (f.status) where.push(`v.status = $${p.push(f.status)}`);
    if (f.search) {
      const n = p.push(`%${f.search.replace(/[\\%_]/g, '\\$&')}%`);
      where.push(`(v.code ILIKE $${n} OR p.name ILIKE $${n} OR EXISTS (SELECT 1 FROM guests g WHERE g.reservation_id = v.id AND g.full_name ILIKE $${n}))`);
    }
    res.json(await paged(`${SELECT(req.user)} WHERE ${where.join(' AND ')}`, p, 'created_at DESC, id', f));
  })
  .post('/', need('traveler'), async (req, res) => {
    const key = z.string().min(8).max(100).safeParse(req.headers['idempotency-key']);
    if (!key.success) throw new AppError(400, 'INVALID_INPUT', 'Send an Idempotency-Key header (8 to 100 characters)');
    const made = await createHold(req, NewReservation.parse(req.body), key.data);
    res.status(made.replay ? 200 : 201).json(await findVisible(req.user, made.id));
  })
  .get('/:id', need(), async (req, res) => {
    const r = await findVisible(req.user, String(req.params.id));
    const [extra, names, history, payments, refund] = await Promise.all([
      one('SELECT quote, free_days, fee_percent FROM reservations WHERE id = $1', [r.id]),
      rows('SELECT full_name FROM guests WHERE reservation_id = $1 ORDER BY id', [r.id]),
      rows('SELECT status, note, at FROM reservation_events WHERE reservation_id = $1 ORDER BY id', [r.id]),
      req.user.role === 'manager' ? [] : rows('SELECT id, provider_ref, amount, status, note, created_at FROM payments WHERE reservation_id = $1 ORDER BY created_at', [r.id]),
      one('SELECT f.id, f.amount, f.status, f.reason FROM refunds f JOIN payments y ON y.id = f.payment_id WHERE y.reservation_id = $1', [r.id]),
    ]);
    res.json({ ...r, ...extra, names: names.map((n) => n.full_name), history, payments, refund: refund ?? null });
  })
  .get('/:id/cancellation', need('traveler', 'support'), async (req, res) => {
    res.json(await cancelQuote((await findVisible(req.user, String(req.params.id))).id, req.id));
  })
  .post('/:id/cancel', need('traveler', 'support'), async (req, res) => {
    const b = Cancel.parse(req.body);
    if (b.waiveFee && req.user.role !== 'support') throw new AppError(403, 'FORBIDDEN', 'Only support can remove the fee');
    const seen = await findVisible(req.user, String(req.params.id));
    const q = await cancelQuote(seen.id, req.id);
    const refund = b.waiveFee ? q.paid : q.refund;
    if (Number(b.expectedRefund) !== Number(refund)) throw new AppError(409, 'REFUND_CHANGED', `The refund is now ${q.currency} ${refund}. Please check it again.`);
    await tx(async (db) => {
      const r = await lockReservation(db, seen.id);
      if (r.status !== seen.status) throw conflict('This booking changed a moment ago. Please open it again.');
      await move(db, r, 'cancelled', req.user.id, b.reason);
      await (r.status === 'held' ? releaseHeld : releaseBooked)(db, r as any);
      if (Number(refund) > 0) {
        await db.query(
          `INSERT INTO refunds (payment_id, amount, reason) SELECT id, $2, $3 FROM payments WHERE reservation_id = $1 AND status = 'succeeded'`,
          [r.id, refund, b.waiveFee ? 'Cancelled by support, fee removed' : 'Cancelled']);
      }
      await notify(db, r.traveler_id, `Booking ${r.code} is cancelled.${Number(refund) > 0 ? ` ${r.currency} ${refund} will be refunded.` : ''}`, `cancel:${r.id}`);
      await audit(req, 'reservation.cancel', r.id, { refund, waiveFee: b.waiveFee, reason: b.reason }, db);
    });
    res.json(await findVisible(req.user, seen.id));
  });

/** Gives back the rooms of holds that were not paid in time. */
export async function expireHolds() {
  return tx(async (db) => {
    const late = await rows(`SELECT * FROM reservations WHERE status = 'held' AND held_until < now() ORDER BY held_until LIMIT 50 FOR UPDATE SKIP LOCKED`, [], db);
    for (const r of late) {
      await move(db, r, 'expired', null, 'Not paid in time');
      await releaseHeld(db, r as any);
    }
    return late.length;
  });
}

/** Closes stays after check-out, by the date at the hotel. */
export async function completeStays() {
  return tx(async (db) => {
    const over = await rows(
      `SELECT v.* FROM reservations v JOIN properties p ON p.id = v.property_id
       WHERE v.status = 'confirmed' AND v.check_out < (now() AT TIME ZONE p.timezone)::date LIMIT 50 FOR UPDATE OF v SKIP LOCKED`, [], db);
    for (const r of over) await move(db, r, 'completed', null);
    return over.length;
  });
}
