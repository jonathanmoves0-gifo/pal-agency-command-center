/**
 * Per-user rate limit for /api routes: a fixed window of `limit` requests
 * per `windowMs`. In-memory, which is right for a single Cloud Run instance;
 * the budget guard is the hard stop on spending.
 */
import type { NextFunction, Request, Response } from 'express';

export interface RateLimiter {
  /** Returns seconds to wait, or 0 if the request may go ahead. */
  hit(key: string, now?: number): number;
}

export function createRateLimiter(limit: number, windowMs: number): RateLimiter {
  const windows = new Map<string, { start: number; count: number }>();
  return {
    hit(key, now = Date.now()) {
      let w = windows.get(key);
      if (!w || now - w.start >= windowMs) {
        w = { start: now, count: 0 };
        windows.set(key, w);
      }
      if (w.count >= limit) {
        return Math.ceil((w.start + windowMs - now) / 1000);
      }
      w.count++;
      return 0;
    },
  };
}

export function rateLimitMiddleware(limiter: RateLimiter) {
  return (req: Request, res: Response, next: NextFunction) => {
    const key = req.palUser?.uid ?? req.ip ?? 'unknown';
    const wait = limiter.hit(key);
    if (wait > 0) {
      res.setHeader('Retry-After', String(wait));
      res.status(429).json({ error: `Too many requests. Try again in ${wait} seconds.` });
      return;
    }
    next();
  };
}
