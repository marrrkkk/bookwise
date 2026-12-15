// Domain auth-flow checks (review fix round 1, I4): the magic-link
// flow preserves a validated `next` onto the callback redirectTo
// (encoded, like the Google path) and omits it when absent. The
// handler-level re-validation of client-supplied next is covered by
// safeNextPath unit tests (auth-screens.test.ts) — the handler itself
// pulls DB/env wiring that is not cheaply invocable in node, so the
// domain boundary is the honest test seam here.
import { describe, expect, it } from 'vitest';
import type { SupabaseAuthPort } from '../../lib/auth/supabase/auth-port';
import {
  requestMagicLink,
  type PasswordResetLimiter,
} from '../../lib/domain/tenancy/auth';

function capturingPort(captured: { redirectTo: string | null }) {
  return {
    async signInWithOtpMagicLink(
      _email: string,
      redirectTo: string,
    ): Promise<{ data: null; error: string | null }> {
      captured.redirectTo = redirectTo;
      return { data: null, error: null };
    },
  } as unknown as SupabaseAuthPort;
}

const allowAll: PasswordResetLimiter = {
  allow: () => true,
};

describe('requestMagicLink next preservation', () => {
  it('appends encoded ?next= to the callback redirectTo', async () => {
    const captured: { redirectTo: string | null } = { redirectTo: null };
    const result = await requestMagicLink(
      capturingPort(captured),
      allowAll,
      'ada@example.test',
      0,
      'http://localhost:3000/auth/callback',
      '/app/calendar?view=day',
    );
    expect(result.ok).toBe(true);
    expect(captured.redirectTo).toBe(
      'http://localhost:3000/auth/callback?next=%2Fapp%2Fcalendar%3Fview%3Dday',
    );
  });

  it('omits ?next= when no validated next was supplied', async () => {
    const captured: { redirectTo: string | null } = { redirectTo: null };
    await requestMagicLink(
      capturingPort(captured),
      allowAll,
      'ada@example.test',
      0,
      'http://localhost:3000/auth/callback',
    );
    expect(captured.redirectTo).toBe(
      'http://localhost:3000/auth/callback',
    );
  });

  it('rate-limited callers never reach the port', async () => {
    const captured: { redirectTo: string | null } = { redirectTo: null };
    const denyAll: PasswordResetLimiter = { allow: () => false };
    const result = await requestMagicLink(
      capturingPort(captured),
      denyAll,
      'ada@example.test',
      0,
      'http://localhost:3000/auth/callback',
      '/app',
    );
    expect(result).toEqual({ ok: true, data: null });
    expect(captured.redirectTo).toBeNull();
  });
});
