// In-memory fixed-window rate limiter (plan Ruling 10): per-key counters
// with lazy expiry — no timers, no background sweep. Entries are pruned
// when their key is next touched, plus an opportunistic sweep once the
// map grows past SWEEP_THRESHOLD so abandoned keys cannot accumulate
// unboundedly in a long-lived process.
//
// LIMITATION (single-instance Phase 1): counters live in this process
// only. Every server instance keeps its own set and every restart
// resets them, so the effective limit is per-instance, not global.
// That is acceptable while there is one dev/CI instance; revisit with
// jobs/infra (the rate_limits table in 06-api/01-conventions §7) before
// running multiple instances behind a load balancer.

export interface RateLimitOptions {
  limit: number;
  windowMs: number;
}

export interface RateLimiter {
  allow(key: string, options: RateLimitOptions, nowMs: number): boolean;
}

interface WindowEntry {
  windowStartMs: number;
  windowMs: number;
  count: number;
}

const SWEEP_THRESHOLD = 1024;

export function createRateLimiter(): RateLimiter {
  const entries = new Map<string, WindowEntry>();

  function sweep(nowMs: number): void {
    for (const [key, entry] of entries) {
      if (nowMs - entry.windowStartMs >= entry.windowMs) {
        entries.delete(key);
      }
    }
  }

  return {
    allow(key, options, nowMs) {
      const { limit, windowMs } = options;
      let entry = entries.get(key);
      if (!entry || nowMs - entry.windowStartMs >= windowMs) {
        entry = { windowStartMs: nowMs, windowMs, count: 0 };
        entries.set(key, entry);
        if (entries.size >= SWEEP_THRESHOLD) {
          sweep(nowMs);
        }
      } else {
        entry.windowMs = windowMs;
      }
      if (entry.count >= limit) {
        return false;
      }
      entry.count += 1;
      return true;
    },
  };
}
