import { sql, type SQL } from 'drizzle-orm';
import type { BookingContext } from './context';
import { BookingError } from './errors';

// Client dedupe (0024): at most one live (anonymised_at is null) client per
// (tenant, email) and per (tenant, phone) — two PARTIAL uniques. Matching
// is email first (citext = is case-insensitive and index-backed), then
// phone exact. Anonymised rows are invisible to matching: their email/
// phone may be reused by a fresh row, which the partial indexes allow.

export interface PeekedClient {
  id: string;
  // Additive superset of {id}: submitBooking refuses blocked clients
  // before asserting the slot, so the flag travels with the peek.
  isBlocked: boolean;
  // Phase 9 (book-33): a requires_deposit client pays 50% up front
  // regardless of the service's deposit_mode — the booking handler's
  // mode decision reads it from the same peek.
  requiresDeposit: boolean;
}

interface ClientRow {
  id: string;
  is_blocked: boolean;
  requires_deposit: boolean;
}

function lockClause(locked: boolean): SQL {
  return locked ? sql`for update` : sql.raw('');
}

async function findClientByEmail(
  ctx: BookingContext,
  email: string,
  locked: boolean,
): Promise<PeekedClient | null> {
  const rows = (await ctx.db.execute(sql`
    select id::text as id, is_blocked, requires_deposit
      from public.clients
     where tenant_id = ${ctx.tenantId}
       and anonymised_at is null
       and email = ${email}
     limit 1
     ${lockClause(locked)}
  `)) as unknown as ClientRow[];
  const row = rows[0];
  return row
    ? {
        id: row.id,
        isBlocked: row.is_blocked,
        requiresDeposit: row.requires_deposit,
      }
    : null;
}

async function findClientByPhone(
  ctx: BookingContext,
  phone: string,
  locked: boolean,
): Promise<PeekedClient | null> {
  const rows = (await ctx.db.execute(sql`
    select id::text as id, is_blocked, requires_deposit
      from public.clients
     where tenant_id = ${ctx.tenantId}
       and anonymised_at is null
       and phone = ${phone}
     limit 1
     ${lockClause(locked)}
  `)) as unknown as ClientRow[];
  const row = rows[0];
  return row
    ? {
        id: row.id,
        isBlocked: row.is_blocked,
        requiresDeposit: row.requires_deposit,
      }
    : null;
}

async function findClient(
  ctx: BookingContext,
  email: string | null | undefined,
  phone: string | null | undefined,
  locked: boolean,
): Promise<PeekedClient | null> {
  if (email) {
    const byEmail = await findClientByEmail(ctx, email, locked);
    if (byEmail) {
      return byEmail;
    }
  }
  if (phone) {
    return findClientByPhone(ctx, phone, locked);
  }
  return null;
}

// Read-only match (no lock): submit uses it for the per-client daily
// limit in assertSlotBookable and for the blocked-client refusal.
export async function peekClient(
  ctx: BookingContext,
  input: { email?: string | null; phone?: string | null },
): Promise<PeekedClient | null> {
  return findClient(ctx, input.email, input.phone, false);
}

export interface EnsureClientInput {
  firstName: string;
  lastName?: string | null;
  email?: string | null;
  phone?: string | null;
}

// Reuse-or-create under the matched row's lock. The insert uses a bare
// ON CONFLICT DO NOTHING (no target) so BOTH partial uniques are arbitered
// without one conflict aborting the transaction: the loser of an insert
// race blocks on the index until the winner commits, inserts nothing,
// and re-selects the winner's row below. A blocked match is refused here
// so no caller can book for a blocked client by skipping the peek.
// Phase 6 (admin/walk-in): email/phone are optional individually, but
// ck_clients__contact still requires at least one — a name-only walk-in
// is refused below until a contact is added.
export async function ensureClient(
  ctx: BookingContext,
  input: EnsureClientInput,
): Promise<{ id: string; created: boolean }> {
  if (!input.firstName.trim()) {
    throw new BookingError('VALIDATION', 'Enter your first name');
  }
  if (!input.email?.trim() && !input.phone?.trim()) {
    throw new BookingError(
      'VALIDATION',
      'Add a phone or email so we can reach them.',
    );
  }

  const existing = await findClient(ctx, input.email, input.phone, true);
  if (existing) {
    if (existing.isBlocked) {
      throw new BookingError(
        'CONFLICT',
        'This client can no longer book online.',
      );
    }
    return { id: existing.id, created: false };
  }

  const inserted = (await ctx.db.execute(sql`
    insert into public.clients (tenant_id, first_name, last_name, email, phone)
    values (${ctx.tenantId}, ${input.firstName}, ${input.lastName?.trim() ? input.lastName.trim() : null}, ${input.email?.trim() ? input.email.trim() : null}, ${input.phone?.trim() ? input.phone.trim() : null})
    on conflict do nothing
    returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  const newId = inserted[0]?.id;
  if (newId) {
    return { id: newId, created: true };
  }

  // Lost the insert race: the conflicting live row is now committed and
  // visible to this statement's snapshot.
  const raced = await findClient(ctx, input.email, input.phone, false);
  if (!raced) {
    throw new Error('ensureClient: insert conflicted but no client matched');
  }
  if (raced.isBlocked) {
    throw new BookingError(
      'CONFLICT',
      'This client can no longer book online.',
    );
  }
  return { id: raced.id, created: false };
}

// Phase 6 admin/walk-in name for the optional-contact flavour above.
export async function ensureClientLite(
  ctx: BookingContext,
  input: EnsureClientInput,
): Promise<{ id: string; created: boolean }> {
  return ensureClient(ctx, input);
}
