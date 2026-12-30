import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import { log, one, pool, tx } from './db.js';
import { extendCalendar } from './modules/inventory.js';
import { PLACES } from './modules/search.js';

export const DEMO_PASSWORD = 'Demo@1234';
type Hotel = [name: string, city: string, scene: string, stars: number, score: number | null, price: number, amenities: string[], about: string];
const HOTELS: Hotel[] = [
  ['Palm Shore Resort', 'Goa', 'beach', 5, 4.6, 7200, ['wifi', 'pool', 'beach', 'spa', 'breakfast'], 'Quiet rooms between tall palms, two minutes from the sand.'],
  ['Blue Tide Guest House', 'Goa', 'beach', 3, 4.2, 2400, ['wifi', 'beach', 'pets'], 'A friendly family house near the fishing beach.'],
  ['Pink Courtyard Haveli', 'Jaipur', 'palace', 4, 4.7, 5200, ['wifi', 'pool', 'parking', 'breakfast'], 'An old merchant house with painted walls and a shaded courtyard.'],
  ['Amber Gate Hotel', 'Jaipur', 'palace', 3, 3.9, 2100, ['wifi', 'parking'], 'Simple rooms close to the old city gate and the bus stand.'],
  ['Tea Valley Lodge', 'Munnar', 'hills', 4, 4.8, 4600, ['wifi', 'parking', 'breakfast', 'pets'], 'Wooden cottages with a wide view over the tea gardens.'],
  ['Cloud Nine Stay', 'Munnar', 'hills', 2, 4.0, 1700, ['wifi', 'parking'], 'A small budget stay on the hill road.'],
  ['Harbour Light Hotel', 'Mumbai', 'city', 5, 4.4, 8900, ['wifi', 'gym', 'pool', 'spa'], 'Sea-facing rooms near the business centre.'],
  ['Garden City Suites', 'Bangalore', 'city', 4, 4.1, 3800, ['wifi', 'gym', 'parking', 'breakfast'], 'Large rooms with a work desk, next to the metro.'],
  ['Lake Mirror Palace', 'Udaipur', 'palace', 5, 4.9, 9800, ['wifi', 'pool', 'spa', 'breakfast'], 'White arches and balconies on the edge of the lake.'],
];

/** Adds sample people and hotels. Does nothing if data is already there. */
export async function seed() {
  if (await one('SELECT 1 FROM users LIMIT 1')) return;
  const hash = await bcrypt.hash(DEMO_PASSWORD, 10);
  await tx(async (db) => {
    const user = async (email: string, name: string, role: string) =>
      (await one('INSERT INTO users (email, name, password_hash, role) VALUES ($1,$2,$3,$4) RETURNING id', [`${email}@demo.test`, name, hash, role], db))!.id as string;
    await user('traveler', 'Riya Sharma', 'traveler');
    await user('traveler2', 'Kabir Khan', 'traveler');
    await user('support', 'Nisha Patel', 'support');
    await user('admin', 'Anand Iyer', 'admin');
    const managers = [await user('manager', 'Leela Fernandes', 'manager'), await user('manager2', 'Rahul Verma', 'manager')];

    const policy = async (name: string, days: number | null, fee: number) =>
      (await one('INSERT INTO cancellation_policies (name, free_days, fee_percent) VALUES ($1,$2,$3) RETURNING id', [name, days, fee], db))!.id as string;
    const flexible = await policy('Flexible', 1, 50);
    await policy('Moderate', 5, 50);
    const strict = await policy('No refund', null, 100);

    for (const [i, [name, city, scene, stars, score, price, amenities, about]] of HOTELS.entries()) {
      const [, lat, lng] = PLACES.find((p) => p[0] === city)!;
      const p = await one(
        `INSERT INTO properties (manager_id, name, city, address, description, scene, lat, lng, timezone, stars, guest_score, amenities, tax_percent, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'Asia/Kolkata',$9,$10,$11,$12,'published') RETURNING id`,
        [managers[city === 'Goa' ? 0 : 1], name, city, `${10 + i * 3}, Main Road, ${city}`, about, scene, lat + (i % 3) * 0.012, lng - (i % 2) * 0.01, stars, score, amenities, price > 7500 ? 18 : 12], db);
      const rooms: [string, string, number, number, number, number][] = [['Standard Room', '1 double bed', 2, 3, price, 6], ['Family Suite', '2 double beds', 4, 5, Math.round(price * 1.7), 2]];
      for (const [room, beds, included, max, base, total] of rooms) {
        const r = await one(
          'INSERT INTO room_types (property_id, name, beds, included_guests, max_guests, base_price, extra_guest_price, rooms_total) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',
          [p!.id, room, beds, included, max, base, Math.round(price * 0.2), total], db);
        await db.query(
          `INSERT INTO rate_plans (room_type_id, name, price_percent, breakfast, policy_id) VALUES ($1,'Saver',90,false,$2), ($1,'Flexible',100,false,$3), ($1,'Flexible with breakfast',112,true,$3)`,
          [r!.id, strict, flexible]);
      }
      await db.query(`INSERT INTO seasons (property_id, name, start_on, end_on, percent) VALUES ($1,'Summer holidays', make_date(extract(year FROM current_date + 90)::int, 4, 15), make_date(extract(year FROM current_date + 90)::int, 6, 10), 130)`, [p!.id]);
    }
    await db.query(`INSERT INTO coupons (code, percent, valid_until) VALUES ('WELCOME5', 5, current_date + 180), ('OLD10', 10, current_date - 1)`);
    await extendCalendar(db);
  });
  log({ msg: 'demo data added' });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) { await seed(); await pool.end(); }
