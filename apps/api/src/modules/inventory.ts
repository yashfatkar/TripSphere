import type { Db } from '../db.js';
import { rows } from '../db.js';
import { conflict } from '../http.js';

export type Stay = { room_type_id: string; check_in: string; check_out: string; rooms: number };
export const DAYS_AHEAD = 365;

/**
 * Takes rooms for a hold. All nights are locked in date order first, so two travelers
 * who want the same room wait for each other and never block each other forever.
 */
export async function holdRooms(db: Db, s: Stay, nights: number) {
  const locked = await rows(
    'SELECT rooms_total - held - booked AS free, closed FROM room_nights WHERE room_type_id = $1 AND night >= $2 AND night < $3 ORDER BY night FOR UPDATE',
    [s.room_type_id, s.check_in, s.check_out], db);
  if (locked.length !== nights || locked.some((n) => n.closed || n.free < s.rooms)) {
    throw conflict('Sorry, this room was just taken for one of your nights. Please choose another.');
  }
  await db.query('UPDATE room_nights SET held = held + $4 WHERE room_type_id = $1 AND night >= $2 AND night < $3', [s.room_type_id, s.check_in, s.check_out, s.rooms]);
}

/** The caller holds a lock on the reservation. Nights are locked in date order here too. */
async function change(db: Db, s: Stay, set: string) {
  await db.query('SELECT 1 FROM room_nights WHERE room_type_id = $1 AND night >= $2 AND night < $3 ORDER BY night FOR UPDATE', [s.room_type_id, s.check_in, s.check_out]);
  await db.query(`UPDATE room_nights SET ${set} WHERE room_type_id = $1 AND night >= $2 AND night < $3`, [s.room_type_id, s.check_in, s.check_out, s.rooms]);
}
export const releaseHeld = (db: Db, s: Stay) => change(db, s, 'held = held - $4');
export const releaseBooked = (db: Db, s: Stay) => change(db, s, 'booked = booked - $4');
export const heldToBooked = (db: Db, s: Stay) => change(db, s, 'held = held - $4, booked = booked + $4');

/** Makes sure every room type has nights for the next year. Existing nights are not changed. */
export const extendCalendar = (db?: Db, roomTypeId?: string) =>
  rows(
    `INSERT INTO room_nights (room_type_id, night, rooms_total)
     SELECT r.id, d::date, r.rooms_total FROM room_types r CROSS JOIN generate_series(current_date - 1, current_date + ${DAYS_AHEAD}, interval '1 day') d
     WHERE $1::uuid IS NULL OR r.id = $1 ON CONFLICT DO NOTHING`, [roomTypeId ?? null], db);

/** Compares the room counters with the real reservations. An empty list means all is correct. */
export const findMismatches = () =>
  rows(
    `SELECT n.room_type_id, p.name AS property, r.name AS room, n.night, n.held, n.booked, coalesce(v.held, 0)::int AS real_held, coalesce(v.booked, 0)::int AS real_booked
     FROM room_nights n JOIN room_types r ON r.id = n.room_type_id JOIN properties p ON p.id = r.property_id
     LEFT JOIN LATERAL (
       SELECT sum(rooms) FILTER (WHERE status = 'held') AS held, sum(rooms) FILTER (WHERE status IN ('confirmed','completed')) AS booked
       FROM reservations s WHERE s.room_type_id = n.room_type_id AND s.check_in <= n.night AND s.check_out > n.night) v ON TRUE
     WHERE n.held <> coalesce(v.held, 0) OR n.booked <> coalesce(v.booked, 0) ORDER BY n.night LIMIT 100`);

export const nightsOf = (s: { check_in: string; check_out: string }) => Math.round((Date.parse(s.check_out) - Date.parse(s.check_in)) / 86_400_000);
