'use server';

import { requireCapability, resolveContext } from '@/lib/auth/guards';
import { withTenant } from '@/lib/db/withTenant';
import { UnauthenticatedError } from '@/lib/domain/tenancy/errors';
import { inviteMember } from '@/lib/domain/tenancy/inviteMember';
import { inviteMemberInput } from '@/lib/domain/tenancy/schema';
import {
  runAction,
  validationFailure,
  type ActionResult,
} from './result';

// Invite a team member (03-server-actions §3.6): session -> team:write
// BEFORE parse -> domain inside withTenant (RLS backstops). Inviting
// AS owner additionally requires team:role — checked after parse
// because the required capability depends on the requested role; this
// is the documented exception to authorise-before-parse (a forbidden
// caller still learns nothing about the schema: the capability error
// precedes any field-level feedback). Returns the raw token once —
// the acceptance link path is built client-side (P8); email delivery
// is Phase 8 (Ruling 9).
export async function inviteMemberAction(
  raw: unknown,
): Promise<ActionResult<{ token: string; invitationId: string }>> {
  return runAction(async () => {
    const ctx = await resolveContext();
    requireCapability(ctx, 'team:write');

    const parsed = inviteMemberInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }
    if (parsed.data.role === 'owner') {
      requireCapability(ctx, 'team:role');
    }

    const tenantId = ctx.tenantId;
    const memberId = ctx.memberId;
    if (!tenantId || !memberId) {
      throw new UnauthenticatedError();
    }

    const result = await withTenant(
      {
        tenantId,
        memberId,
        role: ctx.role,
        actorType: 'member',
        userId: ctx.userId,
      },
      async (tenantCtx) => inviteMember(tenantCtx, parsed.data),
    );
    return {
      ok: true,
      data: { token: result.token, invitationId: result.invitationId },
    };
  });
}
