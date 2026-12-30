import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { cached } from '../cache.js';
import { config } from '../config.js';
import { one, rows } from '../db.js';
import { AppError, id, notFound } from '../http.js';
import { pricing } from '../pricing-client.js';
import { nightsOf } from './inventory.js';

export const AMENITIES = ['wifi', 'pool', 'parking', 'breakfast', 'spa', 'gym', 'beach', 'pets'] as const;
export const MAX_NIGHTS = 30;


const stay = {
  checkIn: z.iso.date(),
  checkOut: z.iso.date(),
  guests: z.coerce.number().int().min(1).max(20).default(2),
  rooms: z.coerce.number().int().min(1).max(5).default(1),
  coupon: z.string().trim().toUpperCase().max(30).optional().transform((v) => v || undefined),
};
/** Used by search and by booking, so both follow the same date rules. */
export const checkDates = (v: { checkIn: string; checkOut: string }, ctx: z.RefinementCtx) => {
  const n = nightsOf({ check_in: v.checkIn, check_out: v.checkOut });
  if (n < 1) ctx.addIssue({ code: 'custom', path: ['checkOut'], message: 'Check-out must be after check-in' });
  if (n > MAX_NIGHTS) ctx.addIssue({ code: 'custom', path: ['checkOut'], message: `Choose up to ${MAX_NIGHTS} nights` });
};
export const Stay = z.object(stay).superRefine(checkDates);
export const Search = z.object({
  ...stay,
  destination: z.string().trim().max(100).default(''),
  maxPrice: z.coerce.number().positive().optional(),
  minStars: z.coerce.number().int().min(1).max(5).optional(),
  amenities: z.string().optional().transform((v) => (v ? v.split(',') : [])).pipe(z.array(z.enum(AMENITIES))),
  sort: z.enum(['recommended', 'price', 'score']).default('recommended'),
}).superRefine(checkDates);

export type Option = {
  property_id: string; room_type_id: string; rate_plan_id: string; room_name: string; plan_name: string; free_days: number | null;
  fee_percent: string; free_until: string | null; quote: { currency: string; total: string; nights: { night: string; price: string }[] } & Record<string, unknown>;
};
type StayInput = { checkIn: string; checkOut: string; guests: number; rooms: number; coupon?: string };

export const stayBody = (s: StayInput) => ({ check_in: s.checkIn, check_out: s.checkOut, guests: s.guests, rooms: s.rooms, coupon: s.coupon });
export const findOptions = (s: StayInput, filter: { propertyId?: string; ratePlanId?: string }, requestId: string) =>
  pricing<Option[]>('/options', { requestId, body: { ...stayBody(s), property_id: filter.propertyId, rate_plan_id: filter.ratePlanId } });

const limit = rateLimit({
  windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false, skip: () => config.NODE_ENV === 'test',
  handler: () => { throw new AppError(429, 'TOO_MANY_REQUESTS', 'Too many searches. Wait one minute.'); },
});

// Sample map provider: a fixed list of places.
export const PLACES = [
  ['Goa', 15.4909, 73.8278], ['Jaipur', 26.9124, 75.7873], ['Munnar', 10.0889, 77.0595], ['Mumbai', 19.076, 72.8777],
  ['Bangalore', 12.9716, 77.5946], ['Udaipur', 24.5854, 73.7125], ['Manali', 32.2432, 77.1892], ['Pune', 18.5204, 73.8567],
] as const;

export const searchRouter = Router()
  .get('/search', limit, async (req, res) => {
    const f = Search.parse(req.query);
    const data = await pricing<unknown[]>('/search', {
      requestId: req.id,
      body: { ...stayBody(f), destination: f.destination, max_price: f.maxPrice, min_stars: f.minStars, amenities: f.amenities, sort: f.sort },
    });
    res.json({ data, total: data.length });
  })
  .get('/destinations', limit, async (_req, res) => {
    res.json({
      data: await cached('destinations', 30, () => rows(
        `SELECT p.city, min(p.scene) AS scene, count(DISTINCT p.id)::int AS hotels, min(r.base_price) AS from_price
         FROM properties p JOIN room_types r ON r.property_id = p.id WHERE p.status = 'published' GROUP BY p.city ORDER BY hotels DESC, p.city`)),
    });
  })
  .get('/places', limit, (req, res) => {
    const q = z.string().max(100).default('').parse(req.query.q).toLowerCase();
    res.json({ data: PLACES.filter(([n]) => n.toLowerCase().includes(q)).map(([name, lat, lng]) => ({ name, lat, lng })) });
  })
  .get('/properties/:id', limit, async (req, res) => {
    const p = await one(
      `SELECT id, name, city, address, description, scene, lat, lng, timezone, stars, guest_score, amenities, currency FROM properties WHERE id = $1 AND status = 'published'`,
      [id.parse(req.params.id)]);
    if (!p) throw notFound('Hotel');
    res.json(p);
  })
  .get('/properties/:id/options', limit, async (req, res) => {
    res.json({ data: await findOptions(Stay.parse(req.query), { propertyId: id.parse(req.params.id) }, req.id) });
  });

