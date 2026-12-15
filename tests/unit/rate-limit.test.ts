// Fixed-window limiter behaviour with an injected clock: the brief
// asserts behaviour only (the entry map is internal — pruning is
// proven by expired keys becoming usable again, not by inspecting
// internals).
import { describe, expect, it } from 'vitest';
import { createRateLimiter } from '../../lib/auth/rate-limit';

const LIMIT = { limit: 3, windowMs: 15 * 60 * 1000 };

describe('createRateLimiter', () => {
  it('allows up to the limit, then blocks within the window', () => {
    const limiter = createRateLimiter();
    const now = 1_000_000;
    expect(limiter.allow('reset:a@example.test', LIMIT, now)).toBe(true);
    expect(limiter.allow('reset:a@example.test', LIMIT, now)).toBe(true);
    expect(limiter.allow('reset:a@example.test', LIMIT, now)).toBe(true);
    expect(limiter.allow('reset:a@example.test', LIMIT, now)).toBe(false);
    // Still inside the window: blocked, and a blocked call does not
    // consume budget past the window either (checked below).
    expect(limiter.allow('reset:a@example.test', LIMIT, now + 1000)).toBe(
      false,
    );
  });

  it('allows again after the window expires (expired entry pruned/reset)', () => {
    const limiter = createRateLimiter();
    const now = 1_000_000;
    for (let i = 0; i < 3; i += 1) {
      expect(limiter.allow('k', LIMIT, now)).toBe(true);
    }
    expect(limiter.allow('k', LIMIT, now + LIMIT.windowMs - 1)).toBe(false);
    // Boundary: exactly one window later a fresh window starts.
    expect(limiter.allow('k', LIMIT, now + LIMIT.windowMs)).toBe(true);
    expect(limiter.allow('k', LIMIT, now + LIMIT.windowMs)).toBe(true);
    expect(limiter.allow('k', LIMIT, now + LIMIT.windowMs)).toBe(true);
    expect(limiter.allow('k', LIMIT, now + LIMIT.windowMs)).toBe(false);
  });

  it('tracks keys independently', () => {
    const limiter = createRateLimiter();
    const now = 5000;
    expect(limiter.allow('a', { limit: 1, windowMs: 1000 }, now)).toBe(true);
    expect(limiter.allow('a', { limit: 1, windowMs: 1000 }, now)).toBe(false);
    expect(limiter.allow('b', { limit: 1, windowMs: 1000 }, now)).toBe(true);
    expect(limiter.allow('b', { limit: 1, windowMs: 1000 }, now)).toBe(false);
  });

  it('honours per-call limit/window options', () => {
    const limiter = createRateLimiter();
    const now = 10_000;
    const strict = { limit: 1, windowMs: 5000 };
    expect(limiter.allow('k', strict, now)).toBe(true);
    expect(limiter.allow('k', strict, now + 4999)).toBe(false);
    expect(limiter.allow('k', strict, now + 5000)).toBe(true);
  });

  it('sweeps ALL expired entries on every call (size drops via the size seam)', () => {
    const limiter = createRateLimiter();
    const window = { limit: 1, windowMs: 1000 };
    for (let i = 0; i < 1500; i += 1) {
      expect(limiter.allow(`flood-${i}`, window, 0)).toBe(true);
    }
    expect(limiter.size()).toBe(1500);
    // One call after every window has expired sweeps the whole map.
    expect(limiter.allow('fresh', window, 5000)).toBe(true);
    expect(limiter.size()).toBe(1);
  });

  it('rejects NEW keys at capacity while tracked keys keep working', () => {
    const limiter = createRateLimiter();
    const opts = { limit: 5, windowMs: 60_000 };
    for (let i = 0; i < 10_000; i += 1) {
      expect(limiter.allow(`cap-${i}`, opts, 0)).toBe(true);
    }
    expect(limiter.size()).toBe(10_000);
    // Beyond capacity: new keys fail closed, tracked keys unaffected.
    expect(limiter.allow('one-too-many', opts, 0)).toBe(false);
    expect(limiter.size()).toBe(10_000);
    expect(limiter.allow('cap-0', opts, 0)).toBe(true);
    // After expiry the sweep frees space and new keys work again.
    expect(limiter.allow('after-expiry', opts, 61_000)).toBe(true);
  });
});
