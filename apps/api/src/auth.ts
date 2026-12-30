import { createHash, randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { type Request, type RequestHandler, type Response, Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { config } from './config.js';
import { one, rows } from './db.js';
import { AppError, conflict, text } from './http.js';

export type Role = 'traveler' | 'manager' | 'support' | 'admin';
export type User = { id: string; name: string; email: string; role: Role };

declare global {
  namespace Express {
    interface Request { id: string; user: User }
  }
}

const REFRESH_DAYS = 7;
const COOKIE = 'rs_refresh';
const hash = (v: string) => createHash('sha256').update(v).digest('hex');
const unauthorized = (message = 'Please sign in') => new AppError(401, 'UNAUTHORIZED', message);

const loadUser = (userId: string) =>
  one<User>('SELECT id, name, email, role FROM users WHERE id = $1 AND active', [userId]);

/** Allows the request only for the listed roles. No roles listed = any signed-in user. */
export const need = (...roles: Role[]): RequestHandler => async (req, _res, next) => {
  const token = req.headers.authorization?.replace(/^Bearer /, '');
  let sub: string;
  try {
    sub = String(jwt.verify(token ?? '', config.JWT_SECRET, { algorithms: ['HS256'] }).sub);
  } catch {
    throw unauthorized();
  }
  // Read from the database each time, so a blocked user or changed role takes effect at once.
  const user = await loadUser(sub);
  if (!user) throw unauthorized();
  if (roles.length && !roles.includes(user.role)) {
    throw new AppError(403, 'FORBIDDEN', 'Your role cannot do this');
  }
  req.user = user;
  next();
};

async function startSession(res: Response, user: User) {
  const refresh = randomBytes(32).toString('base64url');
  await rows(`INSERT INTO refresh_tokens (token_hash, user_id, expires_at) VALUES ($1, $2, now() + $3 * interval '1 day')`, [
    hash(refresh), user.id, REFRESH_DAYS,
  ]);
  res.cookie(COOKIE, refresh, {
    httpOnly: true, sameSite: 'strict', secure: config.COOKIE_SECURE,
    path: '/api/v1/auth', maxAge: REFRESH_DAYS * 86_400_000,
  });
  res.json({ accessToken: jwt.sign({}, config.JWT_SECRET, { subject: user.id, expiresIn: '15m' }), user });
}

const loginLimit = rateLimit({
  windowMs: 60_000, limit: 20, standardHeaders: true, legacyHeaders: false,
  skip: () => config.NODE_ENV === 'test',
  handler: () => { throw new AppError(429, 'TOO_MANY_REQUESTS', 'Too many tries. Wait one minute.'); },
});
export const Register = z.object({ name: text(100), email: z.email().toLowerCase(), password: z.string().min(8, 'Use at least 8 characters').max(72) });
const Login = z.object({ email: z.string().trim().toLowerCase().max(200), password: z.string().max(200) });
const FAKE_HASH = bcrypt.hashSync('nobody', 10); // same work for unknown emails, so timing reveals nothing

export const authRouter = Router()
  .post('/login', loginLimit, async (req, res) => {
    const { email, password } = Login.parse(req.body);
    const found = await one('SELECT id, password_hash FROM users WHERE email = $1 AND active', [email]);
    const ok = await bcrypt.compare(password, found?.password_hash ?? FAKE_HASH);
    if (!found || !ok) throw unauthorized('Email or password is wrong');
    await startSession(res, (await loadUser(found.id))!);
  })
  // Anyone can open a traveler account. Staff accounts are made by an administrator.
  .post('/register', loginLimit, async (req, res) => {
    const b = Register.parse(req.body);
    const made = await one(`INSERT INTO users (email, name, password_hash, role) VALUES ($1,$2,$3,'traveler') ON CONFLICT (email) DO NOTHING RETURNING id`, [b.email, b.name, await bcrypt.hash(b.password, 10)]);
    if (!made) throw conflict('An account with this email already exists');
    await startSession(res.status(201), (await loadUser(made.id))!);
  })
  .post('/refresh', async (req: Request, res) => {
    const token = hash(String(req.cookies[COOKIE] ?? ''));
    const used = await one(
      `UPDATE refresh_tokens SET revoked_at = now()
       WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > now() RETURNING user_id`,
      [token],
    );
    if (!used) {
      // An old token being used again (after a short grace for two open tabs) may be stolen: end all sessions.
      await rows(
        `UPDATE refresh_tokens SET revoked_at = now() WHERE revoked_at IS NULL AND user_id =
           (SELECT user_id FROM refresh_tokens WHERE token_hash = $1 AND revoked_at < now() - interval '30 seconds')`,
        [token],
      );
      throw unauthorized();
    }
    const user = await loadUser(used.user_id);
    if (!user) throw unauthorized();
    await startSession(res, user);
  })
  .post('/logout', async (req, res) => {
    await rows('UPDATE refresh_tokens SET revoked_at = now() WHERE token_hash = $1', [hash(String(req.cookies[COOKIE] ?? ''))]);
    res.clearCookie(COOKIE, { path: '/api/v1/auth' }).status(204).end();
  });
