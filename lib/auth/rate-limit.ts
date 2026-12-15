// In-memory fixed-window rate limiter (plan Ruling 10): per-key counters
// with lazy expiry — no timers, no background sweep thread. Every
// allow() call first sweeps ALL expired entries, so abandoned keys
// cannot accumulate unboundedly in a long-lived process.
//
// Capacity bound: at most MAX_ENTRIES live keys are tracked. Once the
// map is full, NEW keys are rejected (allow() returns false) until
// entries expire and the sweep frees space; keys already tracked keep
// working. This fails closed for the protected flow rather than
// growing memory without limit under a key-flooding caller.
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
  // Test seam only (documented): lets suites assert sweep/cap effects
  // on entry count without exposing the map itself.
  size(): number;
}

interface WindowEntry {
  windowStartMs: number;
  windowMs: number;
  count: number;
}

const MAX_ENTRIES = 10_000;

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
      sweep(nowMs);
      let entry = entries.get(key);
      if (!entry) {
        if (entries.size >= MAX_ENTRIES) {
          return false;
        }
        entry = { windowStartMs: nowMs, windowMs, count: 0 };
        entries.set(key, entry);
      } else if (nowMs - entry.windowStartMs >= windowMs) {
        entry.windowStartMs = nowMs;
        entry.count = 0;
      }
      entry.windowMs = windowMs;
      if (entry.count >= limit) {
        return false;
      }
      entry.count += 1;
      return true;
    },
    size() {
      return entries.size;
    },
  };
}
