import { sql } from 'drizzle-orm';
import type { TenantContext } from './context';
import { ConflictError, ForbiddenError, NotFoundError } from './errors';
import { countActiveOwners, loadMember } from './members';
import {
  capabilitiesForRole,
  type Role,
} from './permissions';
import type { ChangeMemberRoleInput } from './schema';

// Role changes (07-workflows/05 §3): the action asserts team:role
// before parse; this domain function is the backstop that also runs
// when called directly — self-change refused (auth-09), promote-to-
// owner requires the EXACT owner role (P7 ruling: manager holds
// team:role too), and demoting the last active owner is refused here
// with the tg_members__ensure_owner trigger as the DB backstop.
// Returns the capability delta so the UI can state what changed.

export interface ChangeMemberRoleResult {
  memberId: string;
  previousRole: Role;
  role: Role;
  /** Capabilities the new role adds (capability strings, sorted by matrix order). */
  added: string[];
  /** Capabilities the new role removes. */
  removed: string[];
}

const LAST_OWNER_MESSAGE =
  'This business must keep at least one active owner. Promote another owner first.';

export async function changeMemberRole(
  ctx: TenantContext,
  input: ChangeMemberRoleInput,
): Promise<ChangeMemberRoleResult> {
  if (input.memberId === ctx.memberId) {
    throw new ForbiddenError(
      "You can't change your own role. Ask another owner to change it.",
    );
  }
  if (input.role === 'owner' && ctx.role !== 'owner') {
    throw new ForbiddenError('Only an owner can make someone an owner');
  }

  const target = await loadMember(ctx, input.memberId);
  if (!target) {
    throw new NotFoundError('Member not found in this workspace.');
  }
  if (target.deactivatedAt !== null) {
    throw new ConflictError(
      'This member is deactivated. Reactivate them before changing their role.',
    );
  }
  if (target.role === input.role) {
    return {
      memberId: input.memberId,
      previousRole: target.role,
      role: input.role,
      added: [],
      removed: [],
    };
  }
  if (target.role === 'owner' && input.role !== 'owner') {
    const owners = await countActiveOwners(ctx);
    if (owners <= 1) {
      throw new ConflictError(LAST_OWNER_MESSAGE);
    }
  }

  const rows = (await ctx.db.execute(sql`
    update public.members
       set role = ${input.role}
     where id = ${input.memberId} and tenant_id = ${ctx.tenantId}
    returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  if (rows.length === 0) {
    throw new NotFoundError('Member not found in this workspace.');
  }

  const before = new Set(capabilitiesForRole(target.role));
  const after = new Set(capabilitiesForRole(input.role));
  return {
    memberId: input.memberId,
    previousRole: target.role,
    role: input.role,
    added: [...after].filter((capability) => !before.has(capability)),
    removed: [...before].filter((capability) => !after.has(capability)),
  };
}
