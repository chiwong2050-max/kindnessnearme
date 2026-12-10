'use strict';

/**
 * Very small in-memory rate limiter for form submissions and API writes.
 * Good enough for a single small server; keyed by IP + bucket.
 */
function createRateLimiter({ windowMs = 60 * 60 * 1000, max = 10 } = {}) {
  const hits = new Map();

  function check(key) {
    const now = Date.now();
    const entry = hits.get(key);
    if (!entry || now > entry.resetAt) {
      hits.set(key, { count: 1, resetAt: now + windowMs });
      return { allowed: true, remaining: max - 1, retryAfterMs: 0 };
    }
    if (entry.count >= max) {
      return { allowed: false, remaining: 0, retryAfterMs: entry.resetAt - now };
    }
    entry.count += 1;
    return { allowed: true, remaining: max - entry.count, retryAfterMs: 0 };
  }

  function reset() {
    hits.clear();
  }

  // Housekeeping so the map does not grow forever.
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits) {
      if (now > entry.resetAt) hits.delete(key);
    }
  }, Math.max(windowMs, 60 * 1000));
  if (timer.unref) timer.unref();

  return { check, reset };
}

module.exports = { createRateLimiter };
