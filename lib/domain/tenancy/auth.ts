import type {
  AuthSignOutScope,
  MfaEnrollResult,
  MfaFactor,
  SupabaseAuthPort,
} from '@/lib/auth/supabase/auth-port';
import type { SignInInput, SignUpInput } from './schema';

// Auth flows over the SupabaseAuthPort (P6 boundary): domain code
// depends on the port, never on supabase-js. Every flow returns a
// discriminated result — actions map it to ActionResult. Provider
// error strings never cross: sign-in/sign-up failures are generic so
// responses cannot be used to enumerate accounts.
export type AuthFlowResult<T> =
  { ok: true; data: T } | { ok: false; message: string };

function fail<T>(message: string): AuthFlowResult<T> {
  return { ok: false, message };
}

// Password-reset budget (06-api/01-conventions §7 names the same
// 3/15min for magic links; resets share it here).
const PASSWORD_RESET_LIMIT = 3;
const PASSWORD_RESET_WINDOW_MS = 15 * 60 * 1000;

// Structural shape of the lib/auth/rate-limit.ts limiter, declared
// here so domain does not import lib/auth at runtime (type-only port
// import above is erased; this interface keeps the same boundary).
export interface PasswordResetLimiter {
  allow(
    key: string,
    options: { limit: number; windowMs: number },
    nowMs: number,
  ): boolean;
}

export async function signIn(
  port: SupabaseAuthPort,
  input: SignInInput,
): Promise<AuthFlowResult<{ userId: string; email: string | null }>> {
  const { data, error } = await port.signInWithPassword(
    input.email,
    input.password,
  );
  if (error || !data) {
    return fail('Invalid email or password');
  }
  return { ok: true, data: { userId: data.id, email: data.email } };
}

export async function signUp(
  port: SupabaseAuthPort,
  input: SignUpInput,
): Promise<
  AuthFlowResult<{
    userId: string | null;
    identitiesCount: number;
    hasSession: boolean;
  }>
> {
  const { data, error } = await port.signUp(input.email, input.password, {
    data: { display_name: input.displayName },
  });
  if (error) {
    // Includes 'already registered': one generic answer either way, so
    // the response reveals nothing about whether the email exists.
    return fail(
      'We could not create your account with those details. If you already have an account, try signing in.',
    );
  }
  // userId is null only when the provider returns no user yet (email
  // confirmation pending) — verification never blocks the workspace
  // flow (07-workflows/05 §1.7), and callers handle the null.
  // hasSession is the signup branch signal (P8 review): true only when
  // the provider established a session with this call. Confirmation
  // pending AND the hosted obfuscation fake user both report false.
  // identitiesCount === 0 on a success-shaped response is the hosted
  // obfuscation case (already-registered email): the returned id is
  // NOT a real new account, so accept flows must fall back to sign-in
  // instead of trusting it. Hosted provisioning must decide the
  // email-confirmation policy deliberately (§1.7 intent: verification
  // never blocks workspace use) — launch prerequisite, see P7 report.
  return {
    ok: true,
    data: {
      userId: data?.id ?? null,
      identitiesCount: data?.identitiesCount ?? 0,
      hasSession: data?.hasSession ?? false,
    },
  };
}

// Magic-link sign-in (P8 login screen): same contract as password
// reset — rate-limited before any port call, always the same ok shape
// so responses cannot enumerate accounts (Ruling 10: 3/15min).
// `next` is the ALREADY-VALIDATED post-login target (the handler runs
// it through safeNextPath — never trust the client here); when present
// it rides the callback as ?next= so the destination survives the
// email round trip, encoded exactly like the Google path.
export async function requestMagicLink(
  port: SupabaseAuthPort,
  limiter: PasswordResetLimiter,
  email: string,
  nowMs: number,
  redirectTo: string,
  next?: string | null,
): Promise<AuthFlowResult<null>> {
  const key = `magic:${email.trim().toLowerCase()}`;
  const allowed = limiter.allow(
    key,
    { limit: PASSWORD_RESET_LIMIT, windowMs: PASSWORD_RESET_WINDOW_MS },
    nowMs,
  );
  if (allowed) {
    const target = next
      ? `${redirectTo}?next=${encodeURIComponent(next)}`
      : redirectTo;
    await port.signInWithOtpMagicLink(email, target);
  }
  return { ok: true, data: null };
}

// Resend signup confirmation (P8 verify-email screen): same contract,
// keyed `resend:` so its budget is independent of reset/magic keys
// sharing the same limiter instance.
export async function resendConfirmation(
  port: SupabaseAuthPort,
  limiter: PasswordResetLimiter,
  email: string,
  nowMs: number,
  redirectTo: string,
): Promise<AuthFlowResult<null>> {
  const key = `resend:${email.trim().toLowerCase()}`;
  const allowed = limiter.allow(
    key,
    { limit: PASSWORD_RESET_LIMIT, windowMs: PASSWORD_RESET_WINDOW_MS },
    nowMs,
  );
  if (allowed) {
    await port.resendConfirmation(email, redirectTo);
  }
  return { ok: true, data: null };
}

// Rate-limited BEFORE any port call, and always the same ok shape —
// neither a limited caller nor an unknown email can be told apart.
export async function requestPasswordReset(
  port: SupabaseAuthPort,
  limiter: PasswordResetLimiter,
  email: string,
  nowMs: number,
  redirectTo: string,
): Promise<AuthFlowResult<null>> {
  const key = `reset:${email.trim().toLowerCase()}`;
  const allowed = limiter.allow(
    key,
    { limit: PASSWORD_RESET_LIMIT, windowMs: PASSWORD_RESET_WINDOW_MS },
    nowMs,
  );
  if (allowed) {
    await port.requestPasswordReset(email, redirectTo);
  }
  return { ok: true, data: null };
}

export async function signOut(
  port: SupabaseAuthPort,
  scope: AuthSignOutScope,
): Promise<AuthFlowResult<null>> {
  const { error } = await port.signOut(scope);
  if (error) {
    return fail('Could not sign you out. Try again.');
  }
  return { ok: true, data: null };
}

export async function signOutOtherDevices(
  port: SupabaseAuthPort,
): Promise<AuthFlowResult<null>> {
  // scope 'others': revoke every other session, keep this browser's.
  return signOut(port, 'others');
}

export async function updatePassword(
  port: SupabaseAuthPort,
  newPassword: string,
): Promise<AuthFlowResult<null>> {
  const { error } = await port.updatePassword(newPassword);
  if (error) {
    return fail(
      'We could not update your password. Use at least 8 characters and try again.',
    );
  }
  return { ok: true, data: null };
}

// --- Two-factor (TOTP) flows (account settings) ---
// Provider error phrases never cross: enroll/verify/disable failures
// map to one honest sentence each. The secret + otpauth URI return
// ONCE from enroll (the UI presents them via CopyField; no QR lib).

export async function enrollTotp(
  port: SupabaseAuthPort,
): Promise<AuthFlowResult<MfaEnrollResult>> {
  const { data, error } = await port.mfaEnroll();
  if (error || !data) {
    return fail(
      'Two-factor setup is not available right now. Try again later.',
    );
  }
  return { ok: true, data };
}

export async function verifyTotp(
  port: SupabaseAuthPort,
  input: { factorId: string; code: string },
): Promise<AuthFlowResult<null>> {
  const code = input.code.trim();
  if (!/^\d{6}$/.test(code)) {
    return fail('Enter the 6-digit code from your app');
  }
  const { error } = await port.mfaVerify(input.factorId, code);
  if (error) {
    return fail('That code did not work. Try again.');
  }
  return { ok: true, data: null };
}

export async function listTotpFactors(
  port: SupabaseAuthPort,
): Promise<AuthFlowResult<MfaFactor[]>> {
  const { data, error } = await port.mfaListFactors();
  if (error) {
    return fail(
      'Two-factor setup is not available right now. Try again later.',
    );
  }
  return { ok: true, data };
}

export async function disableTotp(
  port: SupabaseAuthPort,
  factorId: string,
): Promise<AuthFlowResult<null>> {
  const { error } = await port.mfaDisable(factorId);
  if (error) {
    return fail('Could not turn off two-factor authentication. Try again.');
  }
  return { ok: true, data: null };
}
