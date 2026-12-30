import { Router } from 'express';
import { z } from 'zod';
import { need, type User } from '../auth.js';
import { type Db, one, rows, tx } from '../db.js';
import { AppError, audit, conflict, id, notFound, text } from '../http.js';
import { DAYS_AHEAD, extendCalendar } from './inventory.js';
import { AMENITIES, PLACES } from './search.js';
import { sign } from './payments.js';

const price = z.number().positive().max(10_000_000).multipleOf(0.01);
const order = (v: { from: string; to: string }) => v.to >= v.from;
export const NewProperty = z.object({
  name: text(120), city: z.enum(PLACES.map((p) => p[0]) as [string, ...string[]]), address: text(300), description: text(1000),
  scene: z.enum(['beach', 'hills', 'palace', 'city']), stars: z.number().int().min(1).max(5), taxPercent: z.number().min(0).max(50), amenities: z.array(z.enum(AMENITIES)).max(8),
});
export const NewRoom = z.object({
  name: text(80), beds: text(80), includedGuests: z.number().int().min(1).max(10), maxGuests: z.number().int().min(1).max(10),
  basePrice: price, extraGuestPrice: z.number().min(0).max(1_000_000), roomsTotal: z.number().int().min(1).max(500),
}).refine((v) => v.maxGuests >= v.includedGuests, { path: ['maxGuests'], message: 'Must not be less than the included guests' });
export const NewPlan = z.object({ name: text(80), pricePercent: z.number().min(10).max(300), breakfast: z.boolean(), policyId: id });
export const NewSeason = z.object({ name: text(80), from: z.iso.date(), to: z.iso.date(), percent: z.number().min(10).max(500) }).refine(order, { path: ['to'], message: 'End date is before the start date' });
export const Nights = z.object({
  from: z.iso.date(), to: z.iso.date(), roomsTotal: z.number().int().min(0).max(500).optional(), price: price.nullable().optional(), closed: z.boolean().optional(),
}).refine(order, { path: ['to'], message: 'End date is before the start date' })
  .refine((v) => v.roomsTotal !== undefined || v.price !== undefined || v.closed !== undefined, { message: 'Nothing to change' });
export const PartnerUpdate = z.object({ eventId: z.string().min(8).max(100), roomTypeId: id, from: z.iso.date(), to: z.iso.date(), roomsTotal: z.number().int().min(0).max(500) });

/** A manager can only touch their own hotels. An admin can look at all of them. */
async function ownProperty(user: User, propertyId: unknown) {
  const p = await one(`SELECT * FROM properties WHERE id = $1 AND ($2 = 'admin' OR manager_id = $3)`, [id.parse(propertyId), user.role, user.id]);
  if (!p) throw notFound('Hotel');
  return p;
}
async function ownRoom(user: User, roomId: unknown) {
  const r = await one(`SELECT r.* FROM room_types r JOIN properties p ON p.id = r.property_id WHERE r.id = $1 AND ($2 = 'admin' OR p.manager_id = $3)`, [id.parse(roomId), user.role, user.id]);
  if (!r) throw notFound('Room');
  return r;
}

async function changeNights(db: Db, roomTypeId: string, b: z.infer<typeof Nights>) {
  try {
    // Lock in date order, the same as bookings do, so the two can never block each other forever.
    await db.query('SELECT 1 FROM room_nights WHERE room_type_id = $1 AND night BETWEEN $2 AND $3 ORDER BY night FOR UPDATE', [roomTypeId, b.from, b.to]);
    const done = await db.query(
      `UPDATE room_nights SET rooms_total = coalesce($4, rooms_total), price = CASE WHEN $5 THEN $6 ELSE price END, closed = coalesce($7, closed)
       WHERE room_type_id = $1 AND night BETWEEN $2 AND $3 AND night >= current_date - 1`,
      [roomTypeId, b.from, b.to, b.roomsTotal ?? null, b.price !== undefined, b.price ?? null, b.closed ?? null]);
    if (!done.rowCount) throw new AppError(400, 'INVALID_INPUT', `Choose dates between today and ${DAYS_AHEAD} days ahead`);
    return done.rowCount;
  } catch (err: any) {
    if (err.constraint === 'no_overbooking') throw conflict('More rooms are already sold or held on one of these nights');
    throw err;
  }
}

export const manageRouter = Router()
  .get('/manage/properties', need('manager', 'admin'), async (req, res) => {
    res.json({
      data: await rows(`SELECT p.*, u.name AS manager_name, (SELECT count(*)::int FROM room_types r WHERE r.property_id = p.id) AS room_types
        FROM properties p JOIN users u ON u.id = p.manager_id WHERE $1 = 'admin' OR p.manager_id = $2 ORDER BY p.status, p.name`, [req.user.role, req.user.id]),
    });
  })
  .post('/manage/properties', need('manager'), async (req, res) => {
    const b = NewProperty.parse(req.body);
    const [, lat, lng] = PLACES.find((p) => p[0] === b.city)!;
    const p = await one(
      `INSERT INTO properties (manager_id, name, city, address, description, scene, lat, lng, timezone, stars, tax_percent, amenities)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'Asia/Kolkata',$9,$10,$11) RETURNING *`,
      [req.user.id, b.name, b.city, b.address, b.description, b.scene, lat, lng, b.stars, b.taxPercent, b.amenities]);
    await audit(req, 'property.create', p!.id);
    res.status(201).json(p);
  })
  .get('/manage/properties/:id', need('manager', 'admin'), async (req, res) => {
    const p = await ownProperty(req.user, req.params.id);
    const [rooms, plans, seasons, policies] = await Promise.all([
      rows('SELECT * FROM room_types WHERE property_id = $1 ORDER BY base_price', [p.id]),
      rows('SELECT rp.*, c.name AS policy FROM rate_plans rp JOIN room_types r ON r.id = rp.room_type_id JOIN cancellation_policies c ON c.id = rp.policy_id WHERE r.property_id = $1 ORDER BY rp.name', [p.id]),
      rows('SELECT * FROM seasons WHERE property_id = $1 ORDER BY start_on', [p.id]),
      rows('SELECT * FROM cancellation_policies ORDER BY free_days NULLS LAST'),
    ]);
    res.json({ ...p, rooms: rooms.map((r) => ({ ...r, plans: plans.filter((x) => x.room_type_id === r.id) })), seasons, policies });
  })
  .post('/manage/properties/:id/rooms', need('manager'), async (req, res) => {
    const b = NewRoom.parse(req.body);
    const p = await ownProperty(req.user, req.params.id);
    const room = await tx(async (db) => {
      const r = await one(
        `INSERT INTO room_types (property_id, name, beds, included_guests, max_guests, base_price, extra_guest_price, rooms_total) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (property_id, name) DO NOTHING RETURNING *`,
        [p.id, b.name, b.beds, b.includedGuests, b.maxGuests, b.basePrice, b.extraGuestPrice, b.roomsTotal], db);
      if (!r) throw conflict('A room with this name already exists');
      // Each new room starts with one plan, so it can be sold.
      await db.query(`INSERT INTO rate_plans (room_type_id, name, policy_id) SELECT $1, 'Room only', id FROM cancellation_policies ORDER BY free_days NULLS LAST LIMIT 1`, [r.id]);
      await extendCalendar(db, r.id);
      await audit(req, 'room.create', r.id, {}, db);
      return r;
    });
    res.status(201).json(room);
  })
  .post('/manage/rooms/:id/plans', need('manager'), async (req, res) => {
    const b = NewPlan.parse(req.body);
    const r = await ownRoom(req.user, req.params.id);
    if (!(await one('SELECT 1 FROM cancellation_policies WHERE id = $1', [b.policyId]))) throw notFound('Cancellation rule');
    const plan = await one('INSERT INTO rate_plans (room_type_id, name, price_percent, breakfast, policy_id) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (room_type_id, name) DO NOTHING RETURNING *', [r.id, b.name, b.pricePercent, b.breakfast, b.policyId]);
    if (!plan) throw conflict('A plan with this name already exists');
    await audit(req, 'plan.create', plan.id);
    res.status(201).json(plan);
  })
  .post('/manage/properties/:id/seasons', need('manager'), async (req, res) => {
    const b = NewSeason.parse(req.body);
    const p = await ownProperty(req.user, req.params.id);
    const s = await one('INSERT INTO seasons (property_id, name, start_on, end_on, percent) VALUES ($1,$2,$3,$4,$5) RETURNING *', [p.id, b.name, b.from, b.to, b.percent]);
    await audit(req, 'season.create', s!.id);
    res.status(201).json(s);
  })
  .delete('/manage/seasons/:id', need('manager'), async (req, res) => {
    const s = await one('DELETE FROM seasons s USING properties p WHERE s.id = $1 AND p.id = s.property_id AND p.manager_id = $2 RETURNING s.id', [id.parse(req.params.id), req.user.id]);
    if (!s) throw notFound('Season');
    await audit(req, 'season.delete', s.id);
    res.status(204).end();
  })
  .get('/manage/rooms/:id/nights', need('manager', 'admin'), async (req, res) => {
    const from = z.iso.date().parse(req.query.from);
    const r = await ownRoom(req.user, req.params.id);
    res.json({ data: await rows('SELECT night, rooms_total, held, booked, price, closed FROM room_nights WHERE room_type_id = $1 AND night >= $2 ORDER BY night LIMIT 28', [r.id, from]) });
  })
  .put('/manage/rooms/:id/nights', need('manager'), async (req, res) => {
    const b = Nights.parse(req.body);
    const r = await ownRoom(req.user, req.params.id);
    const changed = await tx(async (db) => {
      const n = await changeNights(db, r.id, b);
      await audit(req, 'nights.change', r.id, b, db);
      return n;
    });
    res.json({ changed });
  })
  // Another hotel system can send its room numbers. Same signature and "once only" rules as payments.
  .post('/webhooks/inventory', async (req, res) => {
    const raw = req.rawBody ?? Buffer.from('');
    if (String(req.headers['x-signature'] ?? '') !== sign(raw)) throw new AppError(401, 'BAD_SIGNATURE', 'The signature is wrong');
    const b = PartnerUpdate.parse(req.body);
    const duplicate = await tx(async (db) => {
      const first = await db.query('INSERT INTO webhook_events (event_id) VALUES ($1) ON CONFLICT DO NOTHING', [b.eventId]);
      if (!first.rowCount) return true;
      await changeNights(db, b.roomTypeId, b);
      return false;
    });
    res.json({ ok: true, duplicate });
  });
