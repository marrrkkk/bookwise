import type { User } from '@supabase/supabase-js';
import { createSupabaseServerClient } from './server';

// The auth boundary domain code (P7) depends on — never on supabase-js
// directly. Results are discriminated minimal shapes: failures carry the
// provider's error message string in `error` (null on success) and
// methods do not throw for auth failures. The one throw that propagates
// is supabase-env misconfiguration from the client factory (G3): that is
// a deployment error, not an auth outcome.
export interface AuthPortUser {
  id: string;
  email: string | null;
  // display_name set at sign-up (P7): createTenant reads it from the
  // verified user instead of trusting a client-supplied name.
  displayName: string | null;
  // Hosted-signup obfuscation signal (fix round 1): when email
  // confirmation is enabled, signing up an ALREADY-registered email
  // returns a success-shaped fake user whose identities array is
  // empty. identitiesCount === 0 therefore means "this response does
  // not prove a new account was created" — callers must not trust
  // that id (e.g. invitation acceptance falls back to sign-in).
  identitiesCount: number;
  // Whether THIS call also established a session (data.session != null
  // on sign-in/sign-up). Signup uses it to branch: session present ->
  // workspace; absent (email confirmation pending, or the hosted
  // obfuscation fake user) -> verify-email. getUser has no session in
  // its response, so it always reports false there.
  hasSession: boolean;
}

export type AuthOutcome<T> = { data: T; error: string | null };

export type AuthSignOutScope = 'global' | 'local' | 'others';

// TOTP two-factor (Phase 3 account settings): enroll returns the
// shared secret + otpauth URI once (the UI shows them via CopyField
// — deliberately no QR dependency); verify takes the 6-digit code;
// factors list carries provider status ('verified' = enforcing).
export interface MfaEnrollResult {
  factorId: string;
  secret: string;
  uri: string;
}

export interface MfaFactor {
  id: string;
  status: string;
  friendlyName: string | null;
}

// signUp options (P7): `data` lands in the new user's metadata
// (user_metadata.display_name), `redirectTo` is the email-confirm link.
export interface AuthSignUpOptions {
  redirectTo?: string;
  data?: Record<string, unknown>;
}

export interface SupabaseAuthPort {
  signInWithPassword(
    email: string,
    password: string,
  ): Promise<AuthOutcome<AuthPortUser | null>>;
  signUp(
    email: string,
    password: string,
    options?: AuthSignUpOptions,
  ): Promise<AuthOutcome<AuthPortUser | null>>;
  signInWithOtpMagicLink(
    email: string,
    redirectTo: string,
  ): Promise<AuthOutcome<null>>;
  signOut(scope?: AuthSignOutScope): Promise<AuthOutcome<null>>;
  getUser(): Promise<AuthPortUser | null>;
  requestPasswordReset(
    email: string,
    redirectTo: string,
  ): Promise<AuthOutcome<null>>;
  updatePassword(newPassword: string): Promise<AuthOutcome<null>>;
  signInWithOAuth(
    provider: 'google',
    redirectTo: string,
  ): Promise<{ url: string | null; error: string | null }>;
  exchangeCodeForSession(code: string): Promise<{ error: string | null }>;
  // P8: resend the signup confirmation email (verify-email screen).
  // Same discriminated shape as the other email flows.
  resendConfirmation(
    email: string,
    redirectTo: string,
  ): Promise<AuthOutcome<null>>;
  mfaEnroll(): Promise<AuthOutcome<MfaEnrollResult | null>>;
  mfaVerify(factorId: string, code: string): Promise<AuthOutcome<null>>;
  mfaListFactors(): Promise<AuthOutcome<MfaFactor[]>>;
  mfaDisable(factorId: string): Promise<AuthOutcome<null>>;
}

export type SupabaseServerClient = Awaited<
  ReturnType<typeof createSupabaseServerClient>
>;

function toAuthUser(
  user: User | null | undefined,
  hasSession = false,
): AuthPortUser | null {
  if (!user) {
    return null;
  }
  const metadata = user.user_metadata as Record<string, unknown> | undefined;
  const displayName =
    typeof metadata?.display_name === 'string'
      ? metadata.display_name
      : typeof metadata?.displayName === 'string'
        ? metadata.displayName
        : null;
  return {
    id: user.id,
    email: user.email ?? null,
    displayName,
    identitiesCount: user.identities?.length ?? 0,
    hasSession,
  };
}

// The client factory is injectable (default: the ssr server client) so
// unit tests can drive the adapter over a stubbed client; production
// callers pass nothing.
export function createSupabaseAuthPort(
  getClient: () => Promise<SupabaseServerClient> = createSupabaseServerClient,
): SupabaseAuthPort {
  return {
    async signInWithPassword(email, password) {
      const supabase = await getClient();
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });
      return {
        data: toAuthUser(data.user, data.session != null),
        error: error?.message ?? null,
      };
    },

    async signUp(email, password, options) {
      const supabase = await getClient();
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options:
          options?.redirectTo || options?.data
            ? {
                emailRedirectTo: options.redirectTo,
                data: options.data,
              }
            : undefined,
      });
      return {
        data: toAuthUser(data.user, data.session != null),
        error: error?.message ?? null,
      };
    },

    async signInWithOtpMagicLink(email, redirectTo) {
      const supabase = await getClient();
      const { error } = await supabase.auth.signInWithOtp({
        email,
        options: { emailRedirectTo: redirectTo },
      });
      return { data: null, error: error?.message ?? null };
    },

    async signOut(scope) {
      const supabase = await getClient();
      const { error } = await supabase.auth.signOut(
        scope ? { scope } : undefined,
      );
      return { data: null, error: error?.message ?? null };
    },

    async getUser() {
      const supabase = await getClient();
      const { data } = await supabase.auth.getUser();
      return toAuthUser(data.user);
    },

    async requestPasswordReset(email, redirectTo) {
      const supabase = await getClient();
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo,
      });
      return { data: null, error: error?.message ?? null };
    },

    async updatePassword(newPassword) {
      const supabase = await getClient();
      const { error } = await supabase.auth.updateUser({
        password: newPassword,
      });
      return { data: null, error: error?.message ?? null };
    },

    async signInWithOAuth(provider, redirectTo) {
      const supabase = await getClient();
      const { data, error } = await supabase.auth.signInWithOAuth({
        provider,
        options: { redirectTo },
      });
      return { url: data.url ?? null, error: error?.message ?? null };
    },

    async exchangeCodeForSession(code) {
      const supabase = await getClient();
      const { error } = await supabase.auth.exchangeCodeForSession(code);
      return { error: error?.message ?? null };
    },

    async resendConfirmation(email, redirectTo) {
      const supabase = await getClient();
      const { error } = await supabase.auth.resend({
        type: 'signup',
        email,
        options: { emailRedirectTo: redirectTo },
      });
      return { data: null, error: error?.message ?? null };
    },

    async mfaEnroll() {
      const supabase = await getClient();
      const { data, error } = await supabase.auth.mfa.enroll({
        factorType: 'totp',
      });
      if (error || !data) {
        return { data: null, error: error?.message ?? 'Enroll failed' };
      }
      const totp = data.totp as
        | { secret?: string; uri?: string }
        | undefined;
      if (!totp?.secret || !totp?.uri) {
        return { data: null, error: 'Enroll returned no secret' };
      }
      return {
        data: { factorId: data.id, secret: totp.secret, uri: totp.uri },
        error: null,
      };
    },

    async mfaVerify(factorId, code) {
      const supabase = await getClient();
      // Supabase requires a fresh challenge per verification attempt;
      // creating it here keeps the port's verify(code) shape honest.
      const { data: challenge, error: challengeError } =
        await supabase.auth.mfa.createChallenge({ factorId });
      if (challengeError || !challenge) {
        return {
          data: null,
          error: challengeError?.message ?? 'Challenge failed',
        };
      }
      const { error } = await supabase.auth.mfa.verify({
        factorId,
        challengeId: challenge.id,
        code,
      });
      return { data: null, error: error?.message ?? null };
    },

    async mfaListFactors() {
      const supabase = await getClient();
      const { data, error } = await supabase.auth.mfa.listFactors();
      if (error || !data) {
        return { data: [], error: error?.message ?? 'List factors failed' };
      }
      const totp = (data.totp ?? []) as Array<{
        id: string;
        status: string;
        friendly_name?: string | null;
      }>;
      return {
        data: totp.map((factor) => ({
          id: factor.id,
          status: factor.status,
          friendlyName: factor.friendly_name ?? null,
        })),
        error: null,
      };
    },

    async mfaDisable(factorId) {
      const supabase = await getClient();
      const { error } = await supabase.auth.mfa.unenroll({ factorId });
      return { data: null, error: error?.message ?? null };
    },
  };
}
