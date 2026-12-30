import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { z } from 'zod';
import { need } from '../auth.js';
import { one, rows, tx } from '../db.js';
import { audit, conflict, id, notFound, Page, paged, text } from '../http.js';
import { pricing } from '../pricing-client.js';
import { findMismatches } from './inventory.js';

export const NewItem = z.object({ day: z.iso.date(), atTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 14:30').optional(), title: text(120), note: z.string().trim().max(500).optional() });
export const NewStaff = z.object({ name: text(100), email: z.email().toLowerCase(), password: z.string().min(8, 'Use at least 8 characters').max(72), role: z.enum(['manager', 'support', 'admin']) });
export const Active = z.object({ active: z.boolean() });
export const PropertyStatus = z.object({ status: z.enum(['published', 'suspended']) });
export const NewCoupon = z.object({ code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{3,20}$/, 'Use 3 to 20 letters or numbers'), percent: z.number().min(1).max(50), validUntil: z.iso.date() });

export const accountRouter = Router()
  // Stays and own plans together, in date order.
  .get('/itinerary', need('traveler'), async (req, res) => {
    const [stays, items] = await Promise.all([
      rows(`SELECT v.id, v.code, v.check_in, v.check_out, p.name AS property_name, p.city, p.address, r.name AS room_name FROM reservations v JOIN properties p ON p.id = v.property_id
            JOIN room_types r ON r.id = v.room_type_id WHERE v.traveler_id = $1 AND v.status = 'confirmed' ORDER BY v.check_in`, [req.user.id]),
      rows(`SELECT id, day, to_char(at_time, 'HH24:MI') AS at_time, title, note FROM itinerary_items WHERE user_id = $1 ORDER BY day, at_time NULLS FIRST`, [req.user.id]),
    ]);
    res.json({ stays, items });
  })
  .post('/itinerary', need('traveler'), async (req, res) => {
    const b = NewItem.parse(req.body);
    res.status(201).json(await one('INSERT INTO itinerary_items (user_id, day, at_time, title, note) VALUES ($1,$2,$3,$4,$5) RETURNING *', [req.user.id, b.day, b.atTime ?? null, b.title, b.note ?? null]));
  })
  .delete('/itinerary/:id', need('traveler'), async (req, res) => {
    if (!(await one('DELETE FROM itinerary_items WHERE id = $1 AND user_id = $2 RETURNING id', [id.parse(req.params.id), req.user.id]))) throw notFound('Plan');
    res.status(204).end();
  })

  .patch('/admin/properties/:id', need('admin'), async (req, res) => {
    const { status } = PropertyStatus.parse(req.body);
    const p = await one('UPDATE properties SET status = $2 WHERE id = $1 RETURNING id, status', [id.parse(req.params.id), status]);
    if (!p) throw notFound('Hotel');
    await audit(req, `property.${status}`, p.id);
    res.json(p);
  })
  .get('/admin/users', need('admin'), async (req, res) => { res.json(await paged('SELECT id, name, email, role, active, created_at FROM users', [], 'role, name', Page.parse(req.query))); })
  .post('/admin/users', need('admin'), async (req, res) => {
    const b = NewStaff.parse(req.body);
    const u = await one('INSERT INTO users (name, email, password_hash, role) VALUES ($1,$2,$3,$4) ON CONFLICT (email) DO NOTHING RETURNING id, name, role', [b.name, b.email, await bcrypt.hash(b.password, 10), b.role]);
    if (!u) throw conflict('This email is already used');
    await audit(req, 'user.create', u.id, { role: b.role });
    res.status(201).json(u);
  })
  .patch('/admin/users/:id', need('admin'), async (req, res) => {
    const { active } = Active.parse(req.body);
    const userId = id.parse(req.params.id);
    if (userId === req.user.id) throw conflict('You cannot block your own account');
    const u = await tx(async (db) => {
      const found = await one('UPDATE users SET active = $2 WHERE id = $1 RETURNING id, active', [userId, active], db);
      if (!found) throw notFound('User');
      if (!active) await db.query('UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [userId]);
      await audit(req, active ? 'user.unblock' : 'user.block', userId, {}, db);
      return found;
    });
    res.json(u);
  })
  .get('/admin/coupons', need('admin'), async (_req, res) => { res.json({ data: await rows('SELECT * FROM coupons ORDER BY code') }); })
  .post('/admin/coupons', need('admin'), async (req, res) => {
    const b = NewCoupon.parse(req.body);
    const c = await one('INSERT INTO coupons (code, percent, valid_until) VALUES ($1,$2,$3) ON CONFLICT (code) DO NOTHING RETURNING *', [b.code, b.percent, b.validUntil]);
    if (!c) throw conflict('This code already exists');
    await audit(req, 'coupon.create', c.code);
    res.status(201).json(c);
  })
  .get('/admin/analytics', need('admin'), async (req, res) => {
    const [byStatus, cities, mismatches] = await Promise.all([
      rows('SELECT status, count(*)::int AS count, sum(total) AS total FROM reservations GROUP BY status'),
      pricing('/analytics/destinations', { requestId: req.id }).catch(() => null), // null = the Python service is down
      findMismatches(),
    ]);
    res.json({ byStatus, cities, mismatches });
  });
