'use server';

import { revalidatePath } from 'next/cache';
import { createRateLimiter } from '@/lib/auth/rate-limit';
import { createSupabaseAuthPort } from '@/lib/auth/supabase/auth-port';
import { getServerEnv } from '@/lib/config/env';
import {
  acceptInvitationHandler,
  changePasswordHandler,
  requestPasswordResetHandler,
  resetPasswordHandler,
  signInHandler,
  signOutHandler,
  signOutOtherDevicesHandler,
  signUpHandler,
  updateProfileHandler,
} from './handlers';
import type { ActionResult } from './result';

// Thin 'use server' wrappers: build real deps, delegate to the cores
// in lib/actions/handlers.ts, and revalidatePath only AFTER a core
// returns ok — outside runAction's conversion boundary, so a
// revalidation failure cannot misreport a committed write.
// Pre-session actions (sign-in/up/reset/invite-accept) have no tenant
// context by definition: parse-then-port, no withTenant (plan Global
// Constraints deviation, documented in handlers.ts).
const passwordResetLimiter = createRateLimiter();

function port() {
  return createSupabaseAuthPort();
}

export async function signInAction(
  raw: unknown,
): Promise<ActionResult<{ userId: string }>> {
  return signInHandler({ port: port() }, raw);
}

export async function signUpAction(
  raw: unknown,
): Promise<ActionResult<{ userId: string | null }>> {
  return signUpHandler({ port: port() }, raw);
}

export async function signOutAction(): Promise<ActionResult<null>> {
  return signOutHandler({ port: port() });
}

export async function signOutOtherDevicesAction(): Promise<
  ActionResult<null>
> {
  return signOutOtherDevicesHandler({ port: port() });
}

export async function requestPasswordResetAction(
  raw: unknown,
): Promise<ActionResult<null>> {
  const redirectTo = `${getServerEnv().APP_URL.replace(/\/$/, '')}/reset-password`;
  return requestPasswordResetHandler(
    { port: port(), limiter: passwordResetLimiter, redirectTo },
    raw,
  );
}

export async function resetPasswordAction(
  raw: unknown,
): Promise<ActionResult<null>> {
  return resetPasswordHandler({ port: port() }, raw);
}

export async function changePasswordAction(
  raw: unknown,
): Promise<ActionResult<null>> {
  return changePasswordHandler({ port: port() }, raw);
}

export async function updateProfileAction(
  raw: unknown,
): Promise<ActionResult<{ updated: boolean }>> {
  return updateProfileHandler({}, raw);
}

export async function acceptInvitationAction(
  raw: unknown,
): Promise<ActionResult<{ tenantId: string; memberId: string; role: string }>> {
  const result = await acceptInvitationHandler({ port: port() }, raw);
  if (result.ok) {
    revalidatePath('/app');
  }
  return result;
}
