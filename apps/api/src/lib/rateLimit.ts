import type { NextFunction, Request, Response } from "express";
import type { AuthedRequest } from "../middleware/auth";

interface Bucket {
  count: number;
  resetAt: number;
}

interface RateLimitOptions {
  name: string;
  windowMs: number;
  max: number;
  // Defaults to the client IP. Return null to skip limiting for a request.
  key?: (req: Request) => string | null;
}

// In-memory fixed-window limiter. Fine for a single API instance; move the
// counters to Redis if the API is ever scaled out horizontally.
export function rateLimit({ name, windowMs, max, key }: RateLimitOptions) {
  const buckets = new Map<string, Bucket>();

  setInterval(() => {
    const now = Date.now();
    for (const [k, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(k);
    }
  }, windowMs).unref();

  return (req: Request, res: Response, next: NextFunction) => {
    const id = key ? key(req) : req.ip ?? "unknown";
    if (id === null) return next();

    const now = Date.now();
    let bucket = buckets.get(id);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(id, bucket);
    }
    bucket.count++;

    res.setHeader("RateLimit-Limit", String(max));
    res.setHeader("RateLimit-Remaining", String(Math.max(0, max - bucket.count)));
    if (bucket.count > max) {
      const retryAfter = Math.ceil((bucket.resetAt - now) / 1000);
      res.setHeader("Retry-After", String(retryAfter));
      console.warn(`[rate-limit] ${name} exceeded for ${id}`);
      return res.status(429).json({ error: "Too many requests, please slow down" });
    }
    next();
  };
}

// Key by the authenticated user. Use after requireAuth.
export const byUser = (req: Request) => (req as AuthedRequest).userId ?? null;
