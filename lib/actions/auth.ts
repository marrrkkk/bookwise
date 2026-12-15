'use server';

import { revalidatePath } from 'next/cache';
import { createRateLimiter } from '@/lib/auth/rate-limit';
import { createSupabaseAuthPort } from '@/lib/auth/supabase/auth-port';
import {
  acceptInvitationHandler,
  changePasswordHandler,
  disableTwoFactorHandler,
  enableTwoFactorHandler,
  requestMagicLinkHandler,
  requestPasswordResetHandler,
  resendConfirmationHandler,
  resetPasswordHandler,
  signInHandler,
  signOutHandler,
  signOutOtherDevicesHandler,
  signUpHandler,
  updateProfileHandler,
  verifyTwoFactorHandler,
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
// Magic links get their own limiter instance (Ruling 10 budget is
// per-flow); resend shares passwordResetLimiter keyed `resend:<email>`
// so its budget stays independent via the key.
const magicLinkLimiter = createRateLimiter();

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
): Promise<ActionResult<{ userId: string | null; hasSession: boolean }>> {
  return signUpHandler({ port: port() }, raw);
}

export async function signOutAction(): Promise<ActionResult<null>> {
  return signOutHandler({ port: port() });
}

export async function signOutOtherDevicesAction(): Promise<ActionResult<null>> {
  return signOutOtherDevicesHandler({ port: port() });
}

export async function requestPasswordResetAction(
  raw: unknown,
): Promise<ActionResult<null>> {
  return requestPasswordResetHandler(
    { port: port(), limiter: passwordResetLimiter },
    raw,
  );
}

export async function requestMagicLinkAction(
  raw: unknown,
): Promise<ActionResult<null>> {
  return requestMagicLinkHandler(
    { port: port(), limiter: magicLinkLimiter },
    raw,
  );
}

export async function resendConfirmationAction(
  raw: unknown,
): Promise<ActionResult<null>> {
  return resendConfirmationHandler(
    { port: port(), limiter: passwordResetLimiter },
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
  const result = await updateProfileHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app');
  }
  return result;
}

export async function enableTwoFactorAction(): Promise<
  ActionResult<{ factorId: string; secret: string; uri: string }>
> {
  const result = await enableTwoFactorHandler({ port: port() });
  if (result.ok) {
    revalidatePath('/app/settings/account');
  }
  return result;
}

export async function verifyTwoFactorAction(
  raw: unknown,
): Promise<ActionResult<null>> {
  const result = await verifyTwoFactorHandler({ port: port() }, raw);
  if (result.ok) {
    revalidatePath('/app/settings/account');
  }
  return result;
}

export async function disableTwoFactorAction(
  raw: unknown,
): Promise<ActionResult<null>> {
  const result = await disableTwoFactorHandler({ port: port() }, raw);
  if (result.ok) {
    revalidatePath('/app/settings/account');
  }
  return result;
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
