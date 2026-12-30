import type { Request } from 'express';
import { z } from 'zod';
import { type Db, pool, rows, type Row } from './db.js';

export class AppError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}
export const notFound = (what: string) => new AppError(404, 'NOT_FOUND', `${what} not found`);
export const conflict = (message: string) => new AppError(409, 'CONFLICT', message);

export const id = z.uuid();
export const lat = z.number().min(-90).max(90);
export const lng = z.number().min(-180).max(180);
export const text = (max: number) => z.string().trim().min(1).max(max);

export const Page = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

/** Runs a list query one page at a time and adds the total count. */
export async function paged(sql: string, params: unknown[], orderBy: string, { page, pageSize }: z.infer<typeof Page>) {
  const [count] = await rows(`SELECT count(*)::int AS n FROM (${sql}) q`, params);
  const data = await rows(`${sql} ORDER BY ${orderBy} LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`, params);
  return { data, page, pageSize, total: count!.n as number };
}

export async function audit(req: Request, action: string, entityId: string | null, data: Row = {}, db: Db = pool) {
  await db.query('INSERT INTO audit_log (actor_id, action, entity_id, data, request_id) VALUES ($1,$2,$3,$4,$5)', [
    req.user?.id ?? null, action, entityId, data, req.id,
  ]);
}
