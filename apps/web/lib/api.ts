export type Role = 'traveler' | 'manager' | 'support' | 'admin';
export type User = { id: string; name: string; email: string; role: Role };
export type Row = Record<string, any>;
export type List = { data: Row[]; page: number; pageSize: number; total: number };

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public fields: Record<string, string> = {}) { super(message); }
}

const BASE = '/api/v1';
// The token stays in memory only, so other scripts cannot read it from browser storage.
let token: string | null = null;
let renewing: Promise<User | null> | null = null;

async function toError(res: Response) {
  const body = await res.json().catch(() => null);
  return new ApiError(res.status, body?.error?.code ?? 'NETWORK', body?.error?.message ?? 'The server did not answer. Please try again.', body?.error?.fields);
}

/** Uses the refresh cookie to stay signed in. Several calls at once share one renewal. */
export function renew(): Promise<User | null> {
  renewing ??= fetch(`${BASE}/auth/refresh`, { method: 'POST' })
    .then(async (res) => {
      if (!res.ok) { token = null; return null; }
      const body = await res.json();
      token = body.accessToken;
      return body.user as User;
    })
    .catch(() => null)
    .finally(() => { renewing = null; });
  return renewing;
}

export async function send(path: string, init: RequestInit = {}): Promise<Response> {
  const go = () => fetch(BASE + path, { ...init, headers: { ...(init.body ? { 'content-type': 'application/json' } : {}), ...init.headers, ...(token ? { authorization: `Bearer ${token}` } : {}) } });
  let res = await go();
  if (res.status === 401 && !path.startsWith('/auth/') && (await renew())) res = await go();
  if (!res.ok) throw await toError(res);
  return res;
}

export async function api<T = Row>(path: string, method = 'GET', body?: unknown, headers?: Record<string, string>): Promise<T> {
  const res = await send(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return (res.status === 204 ? null : await res.json()) as T;
}

export async function login(email: string, password: string): Promise<User> {
  const body = await api<{ accessToken: string; user: User }>('/auth/login', 'POST', { email, password });
  token = body.accessToken;
  return body.user;
}
export async function register(name: string, email: string, password: string): Promise<User> {
  const body = await api<{ accessToken: string; user: User }>('/auth/register', 'POST', { name, email, password });
  token = body.accessToken;
  return body.user;
}
export async function logout() {
  await api('/auth/logout', 'POST').catch(() => {});
  token = null;
}

export const home: Record<Role, string> = { traveler: '/bookings', manager: '/manage', support: '/bookings', admin: '/admin' };

/** Money arrives as text and is only formatted here, never calculated. */
export const money = (amount: string | number, currency = 'INR') => new Intl.NumberFormat('en-IN', { style: 'currency', currency, minimumFractionDigits: Number(amount) % 1 ? 2 : 0 }).format(Number(amount));
/** A plain date like 2027-03-01 has no time zone, so it is shown exactly as written. */
export const date = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
export const time = (d?: string | null) => (d ? new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '–');
export const addDays = (d: string, n: number) => new Date(Date.parse(d) + n * 86_400_000).toISOString().slice(0, 10);
export const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10); };
export const nights = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
