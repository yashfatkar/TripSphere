import request from 'supertest';
import { createApp } from '../src/app.js';
import { one, pool, rows } from '../src/db.js';
import { migrate } from '../src/migrate.js';
import { DEMO_PASSWORD, seed } from '../src/seed.js';

export const app = createApp();

/** Fresh demo data for each test. */
export async function reset() {
  await migrate();
  const tables = await rows(`SELECT tablename FROM pg_tables WHERE schemaname = current_schema() AND tablename <> 'migrations'`);
  await pool.query(`TRUNCATE ${tables.map((t) => t.tablename).join(',')} RESTART IDENTITY CASCADE`);
  await seed();
  await rows('DELETE FROM seasons'); // so expected prices do not depend on today's date
}

export async function as(name: string) {
  const res = await request(app).post('/api/v1/auth/login').send({ email: `${name}@demo.test`, password: DEMO_PASSWORD }).expect(200);
  const call = (method: 'get' | 'post' | 'put' | 'patch' | 'delete') => (path: string, body?: object, headers: Record<string, string> = {}) => {
    const r = request(app)[method](`/api/v1${path}`).set('authorization', `Bearer ${res.body.accessToken}`).set(headers);
    return body ? r.send(body) : r;
  };
  return { user: res.body.user, get: call('get'), post: call('post'), put: call('put'), patch: call('patch'), del: call('delete') };
}
export type Client = Awaited<ReturnType<typeof as>>;

/** A date some days from today, at a hotel in India. */
export const day = (n: number) => new Date(Date.now() + 5.5 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10);
export const roomOf = async (hotel: string, room = 'Standard Room') =>
  (await one('SELECT r.*, p.manager_id FROM room_types r JOIN properties p ON p.id = r.property_id WHERE p.name = $1 AND r.name = $2', [hotel, room]))!;
export const nights = (roomId: string, from: number, to: number) =>
  rows('SELECT held, booked FROM room_nights WHERE room_type_id = $1 AND night >= $2 AND night < $3 ORDER BY night', [roomId, day(from), day(to)]);

let n = 0;
export const key = () => ({ 'idempotency-key': `test-key-${++n}-${Date.now()}` });

type Want = { hotel?: string; room?: string; plan?: string; from?: number; to?: number; rooms?: number; guests?: number; coupon?: string };
/** The body a browser would send after the traveler picked a room. */
export async function wish({ hotel = 'Palm Shore Resort', room = 'Standard Room', plan = 'Flexible', from = 10, to = 12, rooms = 1, guests = 2, coupon }: Want = {}) {
  const r = await roomOf(hotel, room);
  const q = `checkIn=${day(from)}&checkOut=${day(to)}&guests=${guests}&rooms=${rooms}${coupon ? `&coupon=${coupon}` : ''}`;
  const { body } = await request(app).get(`/api/v1/properties/${r.property_id}/options?${q}`).expect(200);
  const o = body.data.find((x: any) => x.room_name === room && x.plan_name === plan);
  return { ratePlanId: o.rate_plan_id, checkIn: day(from), checkOut: day(to), rooms, guests, names: ['Riya Sharma'], phone: '+91 90000 00001', expectedTotal: o.quote.total, ...(coupon && { coupon }) };
}
export async function held(who: Client, want: Want = {}) {
  return (await who.post('/reservations', await wish(want), key()).expect(201)).body;
}
export async function startPay(who: Client, reservationId: string) {
  return (await who.post(`/reservations/${reservationId}/payments`).expect(201)).body.id as string;
}
export async function paid(who: Client, want: Want = {}) {
  const r = await held(who, want);
  await who.post(`/sandbox/payments/${await startPay(who, r.id)}`, { outcome: 'success' }).expect(200);
  return (await who.get(`/reservations/${r.id}`)).body;
}
