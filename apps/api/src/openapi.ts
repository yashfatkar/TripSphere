import { z } from 'zod';
import { Register } from './auth.js';
import { Active, NewCoupon, NewItem, NewStaff, PropertyStatus } from './modules/account.js';
import { Nights, NewPlan, NewProperty, NewRoom, NewSeason, PartnerUpdate } from './modules/manage.js';
import { PaymentEvent, Review, SandboxPay } from './modules/payments.js';
import { Cancel, NewReservation } from './modules/reservations.js';

/** One line per endpoint: method, path, who may use it, what it does, and the body it takes. */
type Endpoint = [method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string, who: string, summary: string, body?: z.ZodType];
const STAY = 'checkIn, checkOut, guests, rooms, coupon';
export const endpoints: Endpoint[] = [
  ['post', '/auth/login', 'public', 'Sign in', z.object({ email: z.string(), password: z.string() })],
  ['post', '/auth/register', 'public', 'Open a traveler account', Register],
  ['post', '/auth/refresh', 'public', 'Get a new access token using the refresh cookie'],
  ['post', '/auth/logout', 'public', 'Sign out'],
  ['get', '/search', 'public', `Find hotels with free rooms. Query: ${STAY}, destination, maxPrice, minStars, amenities, sort`],
  ['get', '/destinations', 'public', 'Cities with hotels and starting prices'],
  ['get', '/places', 'public', 'Place search (sample map provider)'],
  ['get', '/properties/{id}', 'public', 'One hotel'],
  ['get', '/properties/{id}/options', 'public', `Free rooms and rate plans with full prices. Query: ${STAY}`],
  ['get', '/reservations', 'any role', 'List the bookings you may see. Filters: status, search, page, pageSize'],
  ['post', '/reservations', 'traveler', 'Hold rooms for a few minutes. Needs an Idempotency-Key header', NewReservation],
  ['get', '/reservations/{id}', 'any role', 'One booking with price lines, history, payments and refund'],
  ['get', '/reservations/{id}/cancellation', 'traveler, support', 'What cancelling would cost now'],
  ['post', '/reservations/{id}/cancel', 'traveler, support', 'Cancel. expectedRefund must match the current refund', Cancel],
  ['post', '/reservations/{id}/payments', 'traveler', 'Start a payment for a held booking'],
  ['post', '/sandbox/payments/{id}', 'traveler', 'Sandbox: finish a payment with a chosen result', SandboxPay],
  ['post', '/webhooks/payments', 'signed', 'Result from the payment provider. Needs an X-Signature header (HMAC SHA-256 of the body)', PaymentEvent],
  ['get', '/payments/problems', 'support, admin', 'Payments to check and failed refunds'],
  ['post', '/payments/{id}/close-review', 'support', 'Close a checked payment', Review],
  ['post', '/refunds/{id}/retry', 'support', 'Send a failed refund again'],
  ['get', '/itinerary', 'traveler', 'Confirmed stays and own plans'],
  ['post', '/itinerary', 'traveler', 'Add a plan', NewItem],
  ['delete', '/itinerary/{id}', 'traveler', 'Delete a plan'],
  ['get', '/notifications', 'any role', 'List messages'],
  ['post', '/notifications/{id}/retry', 'support, admin', 'Send a failed message again'],
  ['get', '/manage/properties', 'manager, admin', 'List hotels. A manager sees only their own'],
  ['post', '/manage/properties', 'manager', 'Add a hotel. An admin must publish it', NewProperty],
  ['get', '/manage/properties/{id}', 'manager, admin', 'One hotel with rooms, plans and seasons'],
  ['post', '/manage/properties/{id}/rooms', 'manager', 'Add a room type', NewRoom],
  ['post', '/manage/rooms/{id}/plans', 'manager', 'Add a rate plan', NewPlan],
  ['post', '/manage/properties/{id}/seasons', 'manager', 'Add a season price', NewSeason],
  ['delete', '/manage/seasons/{id}', 'manager', 'Delete a season price'],
  ['get', '/manage/rooms/{id}/nights', 'manager, admin', 'Calendar: 28 nights from a date. Query: from'],
  ['put', '/manage/rooms/{id}/nights', 'manager', 'Change rooms, price or closed for some nights', Nights],
  ['post', '/webhooks/inventory', 'signed', 'Room numbers from another hotel system', PartnerUpdate],
  ['patch', '/admin/properties/{id}', 'admin', 'Publish or suspend a hotel', PropertyStatus],
  ['get', '/admin/users', 'admin', 'List users'],
  ['post', '/admin/users', 'admin', 'Add a staff account', NewStaff],
  ['patch', '/admin/users/{id}', 'admin', 'Block or unblock a user', Active],
  ['get', '/admin/coupons', 'admin', 'List coupons'],
  ['post', '/admin/coupons', 'admin', 'Add a coupon', NewCoupon],
  ['get', '/admin/analytics', 'admin', 'Totals, cities, and a check of the room counters'],
];

const error = { description: 'Error', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } };

export function openapi() {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const [method, path, who, summary, body] of endpoints) {
    const parameters: unknown[] = path.includes('{id}') ? [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }] : [];
    if (method === 'post' && path === '/reservations') parameters.push({ name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string' } });
    if (who === 'signed') parameters.push({ name: 'X-Signature', in: 'header', required: true, schema: { type: 'string' } });
    (paths[path] ??= {})[method] = {
      tags: [path.split('/')[1]], summary, description: `Allowed for: ${who}`, parameters,
      security: ['public', 'signed'].includes(who) ? [] : [{ bearer: [] }],
      ...(body && { requestBody: { required: true, content: { 'application/json': { schema: z.toJSONSchema(body, { io: 'input', target: 'draft-2020-12' }) } } } }),
      responses: { '2XX': { description: 'Success' }, '400': error, '401': error, '403': error, '404': error, '409': error, '422': error, '429': error, '503': error },
    };
  }
  return {
    openapi: '3.1.0',
    info: { title: 'TripSphere API', version: '1.0.0', description: 'Hotel search, booking, payment, cancellation and hotel management. Money is sent as text, for example "4500.00". Lists return { data, page, pageSize, total }.' },
    servers: [{ url: '/api/v1' }],
    components: {
      securitySchemes: { bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
      schemas: { Error: { type: 'object', properties: { error: { type: 'object', properties: { code: { type: 'string' }, message: { type: 'string' }, fields: { type: 'object' }, requestId: { type: 'string' } } } } } },
    },
    paths,
  };
}
