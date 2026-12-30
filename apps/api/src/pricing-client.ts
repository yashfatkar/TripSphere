import { config } from './config.js';
import { AppError } from './http.js';

type Options = { body?: unknown; requestId?: string; timeoutMs?: number };

/**
 * Calls the Python service with a time limit and up to two retries.
 * Retrying is safe, because the service only reads and calculates.
 */
export async function pricing<T>(path: string, { body, requestId, timeoutMs = 5000 }: Options = {}): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(config.PRICING_URL + path, {
        method: body ? 'POST' : 'GET',
        headers: {
          'content-type': 'application/json',
          'x-service-key': config.SERVICE_KEY,
          ...(requestId && { 'x-request-id': requestId }),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.ok) return (await res.json()) as T;
      if (res.status === 422) {
        const { detail } = (await res.json()) as { detail: unknown };
        throw new AppError(422, 'NOT_POSSIBLE', typeof detail === 'string' ? detail : 'The data was not accepted');
      }
      throw new Error(`status ${res.status}`);
    } catch (err) {
      if (err instanceof AppError) throw err;
      if (attempt === 2) throw new AppError(503, 'PRICING_DOWN', 'Prices are not available right now. Try again soon.');
      await new Promise((r) => setTimeout(r, 200 * 2 ** attempt));
    }
  }
}
