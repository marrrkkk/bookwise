'use server';

import { revalidatePath } from 'next/cache';
import { applyTemplateHandler, createServiceHandler } from './handlers';
import type { ActionResult } from './result';

// Onboarding step-3 wrappers (settings:write gated in the cores).
// Skip-state for steps 4–5 is a client cookie (bw-onboarding) — no
// server action by design; see lib/domain/onboarding/progress.ts.

export async function applyTemplateAction(
  raw: unknown,
): Promise<
  ActionResult<{ segment: string; created: number; serviceIds: string[] }>
> {
  const result = await applyTemplateHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/onboarding');
    revalidatePath('/app');
  }
  return result;
}

export async function createServiceAction(
  raw: unknown,
): Promise<ActionResult<{ serviceId: string }>> {
  const result = await createServiceHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/onboarding');
    revalidatePath('/app');
  }
  return result;
}
