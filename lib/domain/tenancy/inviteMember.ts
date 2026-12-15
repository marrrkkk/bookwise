import { createHash, randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { TenantContext } from './context';
import type { InviteMemberInput } from './schema';

// Invitations live 7 days (07-workflows/05 §1.5); resending refreshes
// the same window. Expiry is computed in SQL (now()), never from a
// client clock.
const INVITATION_TTL_DAYS = 7;

export function hashInvitationToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

// Creates (or refreshes) the pending invitation for (tenant, email).
// Runs inside the action's withTenant transaction, so RLS
// (team:write) is the backstop and the capability guard is the front
// door. Resend semantics are DB-enforced by the partial unique index
// uq_invitations__pending_email (migration 0004): the upsert updates
// the pending row in place (new token hash, role, inviter, expiry)
// and returns its id; the superseded token stops working immediately.
// Concurrent invites for the same email serialize on the index. The
// raw token is returned ONCE to the caller (the action result carries
// it for the dev/CI link; email delivery is Phase 8) and is never
// logged or stored — only its SHA-256 hash reaches the database.
export async function inviteMember(
  ctx: TenantContext,
  input: InviteMemberInput,
): Promise<{ token: string; invitationId: string }> {
  const token = randomUUID();
  const tokenHash = hashInvitationToken(token);
  const expiresAtSql = sql`now() + (${INVITATION_TTL_DAYS} * interval '1 day')`;

  const inserted = (await ctx.db.execute(sql`
    insert into public.invitations
      (tenant_id, email, role, token_hash, invited_by, expires_at)
    values (${ctx.tenantId}, ${input.email}, ${input.role}, ${tokenHash}, ${ctx.memberId}, ${expiresAtSql})
    on conflict (tenant_id, email) where accepted_at is null
    do update set
      token_hash = excluded.token_hash,
      expires_at = excluded.expires_at,
      role = excluded.role,
      invited_by = excluded.invited_by
    returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  const invitationId = inserted[0]?.id;
  if (!invitationId) {
    throw new Error('inviteMember: invitation upsert returned no row');
  }
  return { token, invitationId };
}
