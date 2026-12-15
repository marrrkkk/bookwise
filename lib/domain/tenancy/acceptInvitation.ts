import { sql } from 'drizzle-orm';
import type { Tx } from './context';
import { EmailTakenError, InvitationInvalidError } from './errors';
import { hashInvitationToken } from './inviteMember';
import type { Role } from './permissions';

// Roles that get a bookable staff_profile on acceptance (owner is
// already staff per 07-workflows/05 §1.5; front_desk/readonly are
// not bookable and get no profile row).
const BOOKABLE_ROLES: readonly Role[] = ['owner', 'manager', 'staff'];

export interface InvitationRecord {
  id: string;
  tenantId: string;
  email: string;
  role: Role;
  invitedBy: string | null;
}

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

interface InvitationRow {
  id: string;
  tenant_id: string;
  email: string;
  role: Role;
  invited_by: string | null;
}

function toInvitationRecord(row: InvitationRow): InvitationRecord {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    email: row.email,
    role: row.role,
    invitedBy: row.invited_by,
  };
}

// Pre-check read used by acceptInvitationAction BEFORE any auth user
// is created, so an invalid/expired token never orphans an account.
// Plain read (no lock): acceptInvitation re-validates under FOR UPDATE
// inside the accepting transaction. Expiry is evaluated against the
// database clock (expires_at > now()).
export async function findInvitationByToken(
  executor: Tx,
  token: string,
): Promise<InvitationRecord | null> {
  const rows = (await executor.execute(sql`
    select
      id::text as id,
      tenant_id::text as tenant_id,
      email::text as email,
      role::text as role,
      invited_by::text as invited_by
    from public.invitations
    where token_hash = ${hashInvitationToken(token)}
      and accepted_at is null
      and expires_at > now()
    limit 1
  `)) as unknown as InvitationRow[];
  const row = rows[0];
  return row ? toInvitationRecord(row) : null;
}

// Accepts a pending invitation inside the caller's privileged
// transaction (Ruling 6 — the invitee has no tenant session yet, so
// withTenant cannot serve this). The invitation row is locked
// FOR UPDATE, which serializes double-accepts: the loser re-reads
// after the winner commits and sees accepted_at set. Unknown,
// expired, and already-accepted tokens all fail with the same
// InvitationInvalidError. A (tenant, email) member collision fails
// with EmailTakenError and rolls back the whole transaction.
export async function acceptInvitation(
  executor: Tx,
  input: { token: string; userId: string; displayName: string },
): Promise<{ tenantId: string; memberId: string; role: Role }> {
  const rows = (await executor.execute(sql`
    select
      id::text as id,
      tenant_id::text as tenant_id,
      email::text as email,
      role::text as role,
      invited_by::text as invited_by
    from public.invitations
    where token_hash = ${hashInvitationToken(input.token)}
      and accepted_at is null
      and expires_at > now()
    for update
  `)) as unknown as InvitationRow[];
  const invitation = rows[0];
  if (!invitation) {
    throw new InvitationInvalidError();
  }

  let memberId: string | undefined;
  try {
    const inserted = (await executor.execute(sql`
      insert into public.members
        (tenant_id, user_id, email, display_name, role, joined_at, invited_by)
      values (${invitation.tenant_id}, ${input.userId}, ${invitation.email}, ${input.displayName}, ${invitation.role}, now(), ${invitation.invited_by})
      returning id::text as id
    `)) as unknown as Array<{ id: string }>;
    memberId = inserted[0]?.id;
  } catch (error) {
    if (pgErrorCode(error) === '23505') {
      throw new EmailTakenError();
    }
    throw error;
  }
  if (!memberId) {
    throw new Error('acceptInvitation: member insert returned no row');
  }

  if (BOOKABLE_ROLES.includes(invitation.role)) {
    const counts = (await executor.execute(sql`
      select count(*)::int as n
        from public.staff_profiles
       where tenant_id = ${invitation.tenant_id}
    `)) as unknown as Array<{ n: number }>;
    const existingCount = counts[0]?.n ?? 0;
    const color = `data-${(existingCount % 8) + 1}`;

    const locations = (await executor.execute(sql`
      select id::text as id
        from public.locations
       where tenant_id = ${invitation.tenant_id}
       order by position asc, created_at asc
       limit 1
    `)) as unknown as Array<{ id: string }>;
    const defaultLocationId = locations[0]?.id ?? null;

    await executor.execute(sql`
      insert into public.staff_profiles
        (tenant_id, member_id, default_location_id, color, is_bookable)
      values (${invitation.tenant_id}, ${memberId}, ${defaultLocationId}, ${color}, true)
    `);
  }

  await executor.execute(sql`
    update public.invitations
       set accepted_at = now()
     where id = ${invitation.id}
  `);

  return {
    tenantId: invitation.tenant_id,
    memberId,
    role: invitation.role,
  };
}
