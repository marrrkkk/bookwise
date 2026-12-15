import { sql } from 'drizzle-orm';
import type { TenantContext } from './context';
import { ConflictError, NotFoundError } from './errors';
import { countActiveOwners, loadMember } from './members';
import type { MemberIdInput } from './schema';

// Deactivation (07-workflows/05 §3): self-deactivation is allowed and
// ends the session (the action signs out on sessionEnd) unless the
// member is the last active owner; deactivating SOMEONE ELSE needs
// team:write, asserted by the action (this function is the domain
// backstop for the last-owner + future-appointment guards). The
// tg_members__ensure_owner trigger is the final backstop.

const LAST_OWNER_MESSAGE =
  'This business must keep at least one active owner. Promote another owner first.';

// Drizzle wraps PG errors in .cause; walk the chain for the SQLSTATE.
function pgErrorCode(error: unknown): string | undefined {
  let current: unknown = error;
  for (let hop = 0; hop < 5 && current; hop += 1) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string') {
      return code;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

// Seam (workflow S9): appointments land in Phase 5. While the table
// does not exist the future-appointment count is 0; when it exists,
// rows naming this member's staff profile block deactivation until
// reassigned (Phase 5 verifies the column against its schema).
async function futureAppointmentCount(
  ctx: TenantContext,
  staffProfileId: string | null,
): Promise<number> {
  if (!staffProfileId) {
    return 0;
  }
  const relations = (await ctx.db.execute(sql`
    select to_regclass('public.appointments')::text as reg
  `)) as unknown as Array<{ reg: string | null }>;
  if (!relations[0]?.reg) {
    return 0;
  }
  const counts = (await ctx.db.execute(sql`
    select count(*)::int as n
      from public.appointments
     where tenant_id = ${ctx.tenantId}
       and staff_profile_id = ${staffProfileId}
  `)) as unknown as Array<{ n: number }>;
  return counts[0]?.n ?? 0;
}

export interface DeactivateMemberResult {
  memberId: string;
  alreadyDeactivated: boolean;
  /** True when the actor deactivated themselves — the caller must end the session. */
  sessionEnd: boolean;
}

export async function deactivateMember(
  ctx: TenantContext,
  input: MemberIdInput,
): Promise<DeactivateMemberResult> {
  const target = await loadMember(ctx, input.memberId);
  if (!target) {
    throw new NotFoundError('Member not found in this workspace.');
  }
  const sessionEnd = input.memberId === ctx.memberId;
  if (target.deactivatedAt !== null) {
    return { memberId: input.memberId, alreadyDeactivated: true, sessionEnd };
  }
  if (target.role === 'owner') {
    const owners = await countActiveOwners(ctx);
    if (owners <= 1) {
      throw new ConflictError(LAST_OWNER_MESSAGE);
    }
  }
  const future = await futureAppointmentCount(ctx, target.staffProfileId);
  if (future > 0) {
    throw new ConflictError(
      `This member still has ${future} future appointment${future === 1 ? '' : 's'}. Reassign them before deactivating.`,
    );
  }

  try {
    const rows = (await ctx.db.execute(sql`
      update public.members
         set deactivated_at = now()
       where id = ${input.memberId} and tenant_id = ${ctx.tenantId}
         and deactivated_at is null
      returning id::text as id
    `)) as unknown as Array<{ id: string }>;
    if (rows.length === 0) {
      throw new NotFoundError('Member not found in this workspace.');
    }
  } catch (error) {
    if (pgErrorCode(error) === '23514') {
      throw new ConflictError(LAST_OWNER_MESSAGE);
    }
    throw error;
  }
  return { memberId: input.memberId, alreadyDeactivated: false, sessionEnd };
}

export async function reactivateMember(
  ctx: TenantContext,
  input: MemberIdInput,
): Promise<{ memberId: string; alreadyActive: boolean }> {
  const target = await loadMember(ctx, input.memberId);
  if (!target) {
    throw new NotFoundError('Member not found in this workspace.');
  }
  if (target.deactivatedAt === null) {
    return { memberId: input.memberId, alreadyActive: true };
  }
  await ctx.db.execute(sql`
    update public.members
       set deactivated_at = null
     where id = ${input.memberId} and tenant_id = ${ctx.tenantId}
  `);
  return { memberId: input.memberId, alreadyActive: false };
}
