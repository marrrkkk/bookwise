'use server';

import { revalidatePath } from 'next/cache';
import { inviteMemberHandler } from './handlers';
import type { ActionResult } from './result';

// Thin wrapper over inviteMemberHandler (lib/actions/handlers.ts —
// gate order and the owner-invite rule live there). revalidatePath
// runs after the core returns ok, outside runAction's boundary.
// '/app/team' is the future Phase 3 team-settings route: purging a
// path that does not exist yet is a harmless no-op in Next, and the
// call is correct the moment that route lands.
export async function inviteMemberAction(
  raw: unknown,
): Promise<ActionResult<{ token: string; invitationId: string }>> {
  const result = await inviteMemberHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/team');
  }
  return result;
}
