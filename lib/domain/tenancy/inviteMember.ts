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
// door. Resend semantics: a pending invitation for the same email is
// updated in place (new token hash, role, inviter, expiry) and its id
// is returned; the superseded token stops working immediately. The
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

  const pending = (await ctx.db.execute(sql`
    select id::text as id
      from public.invitations
     where tenant_id = ${ctx.tenantId}
       and email = ${input.email}
       and accepted_at is null
     order by created_at desc
     limit 1
  `)) as unknown as Array<{ id: string }>;

  const existingId = pending[0]?.id;
  if (existingId) {
    await ctx.db.execute(sql`
      update public.invitations
         set token_hash = ${tokenHash},
             expires_at = ${expiresAtSql},
             role = ${input.role},
             invited_by = ${ctx.memberId}
       where id = ${existingId}
    `);
    return { token, invitationId: existingId };
  }

  const inserted = (await ctx.db.execute(sql`
    insert into public.invitations
      (tenant_id, email, role, token_hash, invited_by, expires_at)
    values (${ctx.tenantId}, ${input.email}, ${input.role}, ${tokenHash}, ${ctx.memberId}, ${expiresAtSql})
    returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  const invitationId = inserted[0]?.id;
  if (!invitationId) {
    throw new Error('inviteMember: invitation insert returned no row');
  }
  return { token, invitationId };
}
