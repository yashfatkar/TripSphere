import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { one, pool, rows } from '../src/db.js';
import { extendCalendar, findMismatches } from '../src/modules/inventory.js';
import { MAX_ATTEMPTS, sendDueMessages } from '../src/modules/notify.js';
import { reconcilePayments, sendRefunds, sign } from '../src/modules/payments.js';
import { completeStays, expireHolds } from '../src/modules/reservations.js';
import { endpoints } from '../src/openapi.js';
import { app, as, day, held, key, nights, paid, reset, roomOf, startPay, wish } from './helpers.js';

beforeEach(reset);
// After every test the room counters must agree with the bookings.
afterEach(async () => { expect(await findMismatches()).toEqual([]); });
afterAll(() => pool.end());

const statusOf = async (id: string) => (await one('SELECT status FROM reservations WHERE id = $1', [id]))!.status;
const search = (q: string) => request(app).get(`/api/v1/search?checkIn=${day(10)}&checkOut=${day(12)}&${q}`);
async function withPricingDown(work: () => Promise<unknown>) {
  const good = config.PRICING_URL;
  config.PRICING_URL = 'http://127.0.0.1:1';
  try { await work(); } finally { config.PRICING_URL = good; }
}

describe('search', () => {
  it('finds by city, filters and sorts', async () => {
    const goa = (await search('destination=goa').expect(200)).body.data;
    expect(goa.map((h: any) => h.name).sort()).toEqual(['Blue Tide Guest House', 'Palm Shore Resort']);
    expect((await search('destination=goa&amenities=pool')).body.total).toBe(1);
    expect((await search('minStars=5')).body.data.every((h: any) => h.stars === 5)).toBe(true);
    const cheap = (await search('sort=price&maxPrice=8000')).body.data.map((h: any) => Number(h.best.quote.total));
    expect(cheap).toEqual([...cheap].sort((a, b) => a - b));
    expect(Math.max(...cheap)).toBeLessThanOrEqual(8000);
    expect((await search('destination=%25')).body.total).toBe(0); // a wildcard is treated as plain text
  });

  it('hides hotels that are full, closed or suspended on any night', async () => {
    const room = await roomOf('Tea Valley Lodge');
    const suite = await roomOf('Tea Valley Lodge', 'Family Suite');
    const count = async () => (await search('destination=munnar')).body.data.filter((h: any) => h.name === 'Tea Valley Lodge').length;
    await rows('UPDATE room_nights SET closed = true WHERE room_type_id = $1 AND night = $2', [room.id, day(11)]);
    expect(await count()).toBe(1);
    await rows('UPDATE room_nights SET rooms_total = 0 WHERE room_type_id = $1 AND night = $2', [suite.id, day(10)]);
    expect(await count()).toBe(0);
    await (await as('admin')).patch(`/admin/properties/${(await roomOf('Cloud Nine Stay')).property_id}`, { status: 'suspended' }).expect(200);
    expect((await search('destination=munnar')).body.total).toBe(0);
  });

  it('refuses bad dates and old coupons', async () => {
    const at = (from: number, to: number, more = '') => request(app).get(`/api/v1/search?checkIn=${day(from)}&checkOut=${day(to)}${more}`);
    await at(5, 5).expect(400);
    await at(5, 40).expect(400);
    expect((await at(-2, 1)).body.total).toBe(0);
    expect((await at(5, 6, '&coupon=OLD10').expect(422)).body.error.message).toBe('This coupon is not valid');
    await request(app).get('/api/v1/search?checkIn=tomorrow&checkOut=2027-02-30').expect(400);
  });
});

describe('booking', () => {
  it('holds, takes payment and confirms', async () => {
    const t = await as('traveler');
    const room = await roomOf('Palm Shore Resort');
    const r = await held(t);
    expect(r.status).toBe('held');
    expect(await nights(room.id, 10, 13)).toEqual([{ held: 1, booked: 0 }, { held: 1, booked: 0 }, { held: 0, booked: 0 }]);
    const pay = await startPay(t, r.id);
    expect(await startPay(t, r.id)).toBe(pay); // pressing Pay twice opens one payment
    await t.post(`/sandbox/payments/${pay}`, { outcome: 'success' }).expect(200);
    await t.post(`/sandbox/payments/${pay}`, { outcome: 'success' }).expect(409);
    expect(await statusOf(r.id)).toBe('confirmed');
    expect(await nights(room.id, 10, 12)).toEqual([{ held: 0, booked: 1 }, { held: 0, booked: 1 }]);
    expect(await rows('SELECT message FROM notifications')).toHaveLength(1);
  });

  it('ten travelers want the last two rooms: exactly two get them', async () => {
    const t = await as('traveler');
    const body = await wish({ room: 'Family Suite', guests: 4 });
    const res = await Promise.all(Array.from({ length: 10 }, () => t.post('/reservations', body, key())));
    expect(res.filter((r) => r.status === 201)).toHaveLength(2);
    expect(res.filter((r) => r.status === 409)).toHaveLength(8);
  });

  it('overlapping dates share nights, but check-out day is free again', async () => {
    const t = await as('traveler');
    const suite = { room: 'Family Suite', rooms: 2, guests: 4 };
    const [first, overlap, after] = [await wish({ ...suite, from: 10, to: 13 }), await wish({ ...suite, from: 12, to: 14 }), await wish({ ...suite, from: 13, to: 15 })];
    await t.post('/reservations', first, key()).expect(201);
    await t.post('/reservations', overlap, key()).expect(409);
    await t.post('/reservations', after, key()).expect(201);
  });

  it('many crossing bookings at once never lock up or oversell', async () => {
    const t = await as('traveler');
    const wishes = await Promise.all(Array.from({ length: 12 }, (_, i) => wish({ from: 10 + (i % 4), to: 13 + (i % 5) })));
    const res = await Promise.all(wishes.map((w) => t.post('/reservations', w, key())));
    expect(res.every((r) => [201, 409].includes(r.status))).toBe(true);
    expect((await one('SELECT max(held) AS m FROM room_nights'))!.m).toBeLessThanOrEqual(6);
  });

  it('the database itself refuses to oversell', async () => {
    const room = await roomOf('Palm Shore Resort');
    await expect(rows('UPDATE room_nights SET booked = rooms_total + 1 WHERE room_type_id = $1 AND night = $2', [room.id, day(10)])).rejects.toThrow('no_overbooking');
  });

  it('the same key gives the same booking, and a changed request is refused', async () => {
    const t = await as('traveler');
    const [body, k] = [await wish(), key()];
    const both = await Promise.all([t.post('/reservations', body, k), t.post('/reservations', body, k)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 201]);
    expect(both[0]!.body.id).toBe(both[1]!.body.id);
    await t.post('/reservations', { ...body, phone: '+91 90000 00009' }, k).expect(409);
    await t.post('/reservations', body).expect(400);
  });

  it('refuses a changed price, too many guests and past dates', async () => {
    const t = await as('traveler');
    const body = await wish();
    expect((await t.post('/reservations', { ...body, expectedTotal: '1.00' }, key()).expect(409)).body.error.code).toBe('PRICE_CHANGED');
    await t.post('/reservations', { ...body, guests: 9 }, key()).expect(409);
    await t.post('/reservations', { ...body, checkIn: day(-2) }, key()).expect(409);
    const bad = await t.post('/reservations', { ...body, names: ['A', 'B', 'C'], phone: 'x' }, key()).expect(400);
    expect(Object.keys(bad.body.error.fields)).toContain('phone');
  });

  it('uses the coupon in the saved price', async () => {
    const r = await held(await as('traveler'), { coupon: 'welcome5' });
    expect((await one('SELECT quote FROM reservations WHERE id = $1', [r.id]))!.quote).toMatchObject({ discount_reason: 'Coupon', discount: '720.00' });
  });
});

describe('payment problems', () => {
  it('a declined card keeps the hold, so the traveler can try again', async () => {
    const t = await as('traveler');
    const r = await held(t);
    expect((await t.post(`/sandbox/payments/${await startPay(t, r.id)}`, { outcome: 'declined' })).body.status).toBe('failed');
    expect(await statusOf(r.id)).toBe('held');
    await t.post(`/sandbox/payments/${await startPay(t, r.id)}`, { outcome: 'success' }).expect(200);
    expect(await statusOf(r.id)).toBe('confirmed');
  });

  it('finds a payment whose callback was lost', async () => {
    const t = await as('traveler');
    const r = await held(t);
    expect((await t.post(`/sandbox/payments/${await startPay(t, r.id)}`, { outcome: 'lost_callback' })).body.status).toBe('pending');
    expect(await reconcilePayments()).toBe(0); // too early
    expect(await reconcilePayments(0)).toBe(1);
    expect(await reconcilePayments(0)).toBe(0);
    expect(await statusOf(r.id)).toBe('confirmed');
  });

  it('expired holds give the rooms back, and a late payment is refunded', async () => {
    const t = await as('traveler');
    const room = await roomOf('Palm Shore Resort');
    const r = await held(t);
    const pay = await startPay(t, r.id);
    expect(await expireHolds()).toBe(0);
    await rows(`UPDATE reservations SET held_until = now() - interval '1 second'`);
    await t.post(`/reservations/${r.id}/payments`).expect(409);
    expect((await Promise.all([expireHolds(), expireHolds()])).reduce((a, b) => a + b)).toBe(1);
    expect(await nights(room.id, 10, 12)).toEqual([{ held: 0, booked: 0 }, { held: 0, booked: 0 }]);
    await t.post(`/sandbox/payments/${pay}`, { outcome: 'success' }).expect(200);
    expect(await statusOf(r.id)).toBe('expired');
    await sendRefunds();
    expect((await t.get(`/reservations/${r.id}`)).body.refund).toMatchObject({ status: 'succeeded', amount: r.total });
  });

  it('a payment and the end of the hold at the same moment stay consistent', async () => {
    const t = await as('traveler');
    const r = await held(t);
    const pay = await startPay(t, r.id);
    await rows(`UPDATE reservations SET held_until = now() - interval '1 second'`);
    await Promise.all([expireHolds(), t.post(`/sandbox/payments/${pay}`, { outcome: 'success' })]);
    const status = await statusOf(r.id);
    expect(await rows('SELECT 1 FROM refunds')).toHaveLength(status === 'confirmed' ? 0 : 1);
  });

  it('accepts only signed callbacks, each once, and checks the amount', async () => {
    const t = await as('traveler');
    const r = await held(t);
    await startPay(t, r.id);
    const ref = (await one('SELECT provider_ref FROM payments'))!.provider_ref;
    const post = (over: object, signature?: string) => {
      const raw = JSON.stringify({ eventId: randomUUID(), ref, status: 'succeeded', amount: r.total, currency: 'INR', ...over });
      return request(app).post('/api/v1/webhooks/payments').set('content-type', 'application/json').set('x-signature', signature ?? sign(raw)).send(raw);
    };
    await post({}, 'bad').expect(401);
    const eventId = 'event-00001';
    const res = await Promise.all([post({ eventId }), post({ eventId }), post({})]);
    expect(res.map((x) => x.body.result).sort()).toEqual(['done', 'duplicate', 'duplicate']);
    expect(await statusOf(r.id)).toBe('confirmed');

    const second = await held(t, { from: 20, to: 21 });
    await startPay(t, second.id);
    const ref2 = (await one('SELECT provider_ref FROM payments WHERE reservation_id = $1', [second.id]))!.provider_ref;
    expect((await post({ ref: ref2, amount: '1.00' })).body.result).toBe('review');
    expect(await statusOf(second.id)).toBe('held');
    const support = await as('support');
    const { review } = (await support.get('/payments/problems')).body;
    await support.post(`/payments/${review[0].id}/close-review`, { note: 'Money returned by provider' }).expect(200);
  });
});

describe('cancelling', () => {
  it('is free early, and gives money and rooms back once', async () => {
    const t = await as('traveler');
    const r = await paid(t);
    const q = (await t.get(`/reservations/${r.id}/cancellation`).expect(200)).body;
    expect(q.refund).toBe(r.total);
    await t.post(`/reservations/${r.id}/cancel`, { expectedRefund: '5.00', reason: 'x' }).expect(409);
    const both = await Promise.all([1, 2].map(() => t.post(`/reservations/${r.id}/cancel`, { expectedRefund: q.refund, reason: 'Plans changed' })));
    expect(both.map((x) => x.status).sort()).toEqual([200, 409]);
    await sendRefunds();
    expect(await rows('SELECT amount FROM sandbox_refunds')).toEqual([{ amount: r.total }]);
  });

  it('keeps the fee when late, and only support can remove it', async () => {
    const t = await as('traveler');
    const r = await paid(t, { from: 1, to: 2 });
    await rows('UPDATE reservations SET free_days = 5');
    const q = (await t.get(`/reservations/${r.id}/cancellation`)).body;
    expect(Number(q.fee) + Number(q.refund)).toBeCloseTo(Number(r.total), 2);
    expect(Number(q.fee)).toBeGreaterThan(0);
    await t.post(`/reservations/${r.id}/cancel`, { expectedRefund: r.total, reason: 'x', waiveFee: true }).expect(403);
    await (await as('support')).post(`/reservations/${r.id}/cancel`, { expectedRefund: r.total, reason: 'Family emergency', waiveFee: true }).expect(200);
    expect((await one('SELECT amount FROM refunds'))!.amount).toBe(r.total);
    expect(await rows(`SELECT 1 FROM audit_log WHERE action = 'reservation.cancel' AND data->>'waiveFee' = 'true'`)).toHaveLength(1);
  });

  it('gives nothing back on a no-refund plan, and never after the stay began', async () => {
    const t = await as('traveler');
    const r = await paid(t, { plan: 'Saver' });
    expect((await t.get(`/reservations/${r.id}/cancellation`)).body.refund).toBe('0.00');
    await t.post(`/reservations/${r.id}/cancel`, { expectedRefund: '0', reason: 'x' }).expect(200);
    const s = await paid(t);
    const old = [day(-3), day(-1)];
    await rows('UPDATE room_nights SET booked = booked - 1 WHERE booked > 0');
    await rows('UPDATE reservations SET check_in = $2, check_out = $3 WHERE id = $1', [s.id, ...old]);
    await t.get(`/reservations/${s.id}/cancellation`).expect(409);
    await completeStays();
    expect(await statusOf(s.id)).toBe('completed');
    await rows('DELETE FROM room_nights WHERE night < $1', [day(0)]);
  });

  it('retries a refund, then shows it to support', async () => {
    const t = await as('traveler');
    const r = await paid(t);
    await t.post(`/reservations/${r.id}/cancel`, { expectedRefund: r.total, reason: 'x' }).expect(200);
    config.PAYMENT_FAIL = true;
    try {
      for (let i = 0; i < MAX_ATTEMPTS; i++) { await sendRefunds(); await rows('UPDATE refunds SET next_attempt_at = now()'); }
    } finally { config.PAYMENT_FAIL = false; }
    const support = await as('support');
    const { refunds } = (await support.get('/payments/problems')).body;
    expect(refunds).toHaveLength(1);
    await support.post(`/refunds/${refunds[0].id}/retry`).expect(200);
    await sendRefunds();
    expect((await one('SELECT status FROM refunds'))!.status).toBe('succeeded');
  });
});

describe('who can see and change what', () => {
  it('hides bookings of other people and other hotels', async () => {
    const [t, other, m1, m2, support] = await Promise.all(['traveler', 'traveler2', 'manager', 'manager2', 'support'].map(as));
    const r = await paid(t!);
    await other!.get(`/reservations/${r.id}`).expect(404);
    await other!.get(`/reservations/${r.id}/cancellation`).expect(404);
    await other!.post(`/reservations/${r.id}/cancel`, { expectedRefund: r.total, reason: 'x' }).expect(404);
    await other!.post(`/sandbox/payments/${r.payments[0].id}`, { outcome: 'success' }).expect(404);
    await m2!.get(`/reservations/${r.id}`).expect(404);
    const seen = (await m1!.get(`/reservations/${r.id}`).expect(200)).body;
    expect(seen.lead_guest).toBe('Riya Sharma');
    expect(seen).not.toHaveProperty('phone');
    expect(seen).not.toHaveProperty('traveler_email');
    expect(seen.payments).toEqual([]);
    expect((await support!.get(`/reservations?search=${r.code}`)).body.total).toBe(1);
    await request(app).get(`/api/v1/reservations/${r.id}`).expect(401);
  });

  it('a manager changes only their own rooms, and never below what is sold', async () => {
    const [t, m1, m2] = [await as('traveler'), await as('manager'), await as('manager2')];
    await paid(t);
    const room = await roomOf('Palm Shore Resort');
    const change = (over: object) => ({ from: day(10), to: day(11), ...over });
    await m2.put(`/manage/rooms/${room.id}/nights`, change({ closed: true })).expect(404);
    await m1.put(`/manage/rooms/${room.id}/nights`, change({ roomsTotal: 0 })).expect(409);
    await m1.put(`/manage/rooms/${room.id}/nights`, change({ price: 9999.5 })).expect(200);
    expect((await wish({ from: 10, to: 11 })).expectedTotal).toBe('11199.44'); // 9999.50 + 12% tax
    await m1.put(`/manage/rooms/${room.id}/nights`, { from: day(900), to: day(901), closed: true }).expect(400);
  });

  it('a new hotel is sold only after an admin publishes it', async () => {
    const [m, admin] = [await as('manager'), await as('admin')];
    const p = (await m.post('/manage/properties', { name: 'Hill Nest', city: 'Pune', address: 'Road 1', description: 'Small', scene: 'hills', stars: 3, taxPercent: 12, amenities: ['wifi'] }).expect(201)).body;
    const room = { name: 'Room', beds: '1 bed', includedGuests: 2, maxGuests: 2, basePrice: 1000, extraGuestPrice: 0, roomsTotal: 1 };
    await m.post(`/manage/properties/${p.id}/rooms`, room).expect(201);
    await m.post(`/manage/properties/${p.id}/rooms`, room).expect(409);
    expect((await search('destination=pune')).body.total).toBe(0);
    await m.patch(`/admin/properties/${p.id}`, { status: 'published' }).expect(403);
    await admin.patch(`/admin/properties/${p.id}`, { status: 'published' }).expect(200);
    expect((await search('destination=pune')).body.total).toBe(1);
    await m.post(`/manage/properties/${p.id}/seasons`, { name: 'Festival', from: day(10), to: day(10), percent: 200 }).expect(201);
    expect((await search('destination=pune')).body.data[0].best.quote.total).toBe('3360.00'); // (2000 + 1000) + 12%
  });

  it('accounts: register, block, staff only by admin', async () => {
    const body = { name: 'New Person', email: 'New@demo.test', password: 'long-enough' };
    await request(app).post('/api/v1/auth/register').send({ ...body, role: 'admin' }).expect(201);
    expect((await one(`SELECT role FROM users WHERE email = 'new@demo.test'`))!.role).toBe('traveler');
    await request(app).post('/api/v1/auth/register').send(body).expect(409);
    const [admin, t] = [await as('admin'), await as('traveler')];
    await admin.patch(`/admin/users/${t.user.id}`, { active: false }).expect(200);
    await t.get('/reservations').expect(401);
    await admin.patch(`/admin/users/${admin.user.id}`, { active: false }).expect(409);
  });

  it('itinerary shows own stays and plans only', async () => {
    const [t, other] = [await as('traveler'), await as('traveler2')];
    await paid(t);
    const item = (await t.post('/itinerary', { day: day(10), atTime: '18:30', title: 'Sunset walk' }).expect(201)).body;
    expect((await t.get('/itinerary')).body).toMatchObject({ stays: [{ property_name: 'Palm Shore Resort' }], items: [{ title: 'Sunset walk', at_time: '18:30' }] });
    expect((await other.get('/itinerary')).body).toEqual({ stays: [], items: [] });
    await other.del(`/itinerary/${item.id}`).expect(404);
    await t.del(`/itinerary/${item.id}`).expect(204);
  });
});

describe('outages and other systems', () => {
  it('without the pricing service: clear errors, nothing half-made, old bookings still open', async () => {
    const t = await as('traveler');
    const [r, body] = [await paid(t), await wish({ from: 20, to: 21 })];
    await withPricingDown(async () => {
      expect((await search('destination=goa').expect(503)).body.error.code).toBe('PRICING_DOWN');
      await t.post('/reservations', body, key()).expect(503);
      await t.get(`/reservations/${r.id}`).expect(200);
      expect((await (await as('admin')).get('/admin/analytics').expect(200)).body.cities).toBeNull();
    });
    expect(await rows('SELECT 1 FROM reservations')).toHaveLength(1);
  });

  it('a payment outage keeps the room held', async () => {
    const t = await as('traveler');
    const r = await held(t);
    config.PAYMENT_FAIL = true;
    try { await t.post(`/reservations/${r.id}/payments`).expect(503); } finally { config.PAYMENT_FAIL = false; }
    expect(await rows('SELECT 1 FROM payments')).toHaveLength(0);
    await startPay(t, r.id);
  });

  it('takes signed room numbers from another system once', async () => {
    const room = await roomOf('Palm Shore Resort');
    const raw = JSON.stringify({ eventId: 'partner-0001', roomTypeId: room.id, from: day(10), to: day(11), roomsTotal: 1 });
    const post = (s: string) => request(app).post('/api/v1/webhooks/inventory').set('content-type', 'application/json').set('x-signature', s).send(raw);
    await post('bad').expect(401);
    expect((await post(sign(raw)).expect(200)).body.duplicate).toBe(false);
    expect((await post(sign(raw)).expect(200)).body.duplicate).toBe(true);
    expect((await one('SELECT rooms_total FROM room_nights WHERE room_type_id = $1 AND night = $2', [room.id, day(10)]))!.rooms_total).toBe(1);
  });

  it('two workers never send a message twice, and the calendar can be extended safely', async () => {
    await paid(await as('traveler'));
    let sent = 0;
    const slow = async () => { sent++; await new Promise((r) => setTimeout(r, 20)); };
    await Promise.all([sendDueMessages(slow), sendDueMessages(slow)]);
    expect(sent).toBe(1);
    const before = (await one('SELECT count(*) AS n FROM room_nights'))!.n;
    await extendCalendar();
    expect((await one('SELECT count(*) AS n FROM room_nights'))!.n).toBe(before);
  });
});

it('every documented address exists, and private ones need a sign-in', async () => {
  for (const [method, path, who] of endpoints) {
    const res = await request(app)[method](`/api/v1${path.replace('{id}', '00000000-0000-4000-8000-000000000000')}`);
    if (who !== 'public') expect([path, res.status]).toEqual([path, 401]);
    else expect([200, 201, 204, 400, 401, 404]).toContain(res.status);
  }
  for (const path of ['/openapi.json', '/ready', '/metrics']) await request(app).get(path).expect(200);
});
