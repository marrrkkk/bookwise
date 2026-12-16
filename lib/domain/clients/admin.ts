import { sql, type SQL } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import type { TenantContext } from '../tenancy/context';
import { peekClient } from '../booking/clients';
import { BookingError, pgSqlState } from '../booking/errors';

// Client CRUD (Phase 7 F2): create dedupes through the shipped
// booking peeks (email citext first, then exact phone —
// booking/clients.ts), so admin-created rows and booking-created
// rows share one identity per tenant. Phone normalisation reuses
// the shipped handler strip verbatim (Ruling 8): strip [\s().-],
// keep an optional leading +, 6-20 digits — the stored form the
// booking pipeline writes, so dedupe keys stay consistent.
// preferred_staff_profile_id is intentionally out of scope here
// (learned from history, blueprint 0024 comment); patch covers
// names + contact + country/address/birth date only.

export interface CreateClientInput {
  firstName: string;
  lastName?: string | null;
  email?: string | null;
  phone?: string | null;
  countryCode?: string | null;
  birthDate?: string | null;
  addressLine1?: string | null;
  addressLine2?: string | null;
  city?: string | null;
  region?: string | null;
  postalCode?: string | null;
}

export type UpdateClientPatch = Partial<CreateClientInput>;

export interface WriteAuditInput {
  action: string;
  entityType?: string | null;
  entityId?: string | null;
  metadata?: Record<string, unknown>;
}

// Minimal audit_log (0030, Ruling 5): append-only, tenant from ctx,
// actor from the member context. Used by anonymise/merge/link here
// and by the forms reveal path later.
export async function writeAudit(
  ctx: TenantContext,
  input: WriteAuditInput,
): Promise<void> {
  await ctx.db.execute(sql`
    insert into public.audit_log (
      tenant_id, actor_member_id, actor_user_id,
      action, entity_type, entity_id, metadata
    )
    values (
      ${ctx.tenantId}, ${ctx.memberId ?? null}, ${ctx.userId ?? null},
      ${input.action}, ${input.entityType ?? null}, ${input.entityId ?? null},
      ${JSON.stringify(input.metadata ?? {})}::jsonb
    )
  `);
}

function normalizePhone(value: string | null | undefined): string | null {
  const stripped = value?.replace(/[\s().-]/g, '') ?? '';
  if (!stripped) {
    return null;
  }
  if (!/^\+?\d{6,20}$/.test(stripped)) {
    throw new BookingError('VALIDATION', 'Enter a valid phone number');
  }
  return stripped;
}

function normalizeEmail(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? '';
  return trimmed ? trimmed : null;
}

function normalizeText(
  value: string | null | undefined,
  max: number,
  label: string,
): string | null {
  const trimmed = value?.trim() ?? '';
  if (!trimmed) {
    return null;
  }
  if (trimmed.length > max) {
    throw new BookingError('VALIDATION', `${label} is too long`);
  }
  return trimmed;
}

function normalizeFirstName(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new BookingError('VALIDATION', 'Enter the first name');
  }
  if (trimmed.length > 80) {
    throw new BookingError('VALIDATION', 'First name is too long');
  }
  return trimmed;
}

function normalizeCountryCode(value: string | null | undefined): string | null {
  const trimmed = value?.trim().toUpperCase() ?? '';
  if (!trimmed) {
    return null;
  }
  if (!/^[A-Z]{2}$/.test(trimmed)) {
    throw new BookingError('VALIDATION', 'Use a 2-letter country code');
  }
  return trimmed;
}

function normalizeBirthDate(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? '';
  if (!trimmed) {
    return null;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    throw new BookingError('VALIDATION', 'Enter a date as YYYY-MM-DD');
  }
  try {
    Temporal.PlainDate.from(trimmed);
  } catch {
    throw new BookingError('VALIDATION', 'Enter a valid date');
  }
  return trimmed;
}

interface NormalizedContact {
  firstName: string;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  countryCode: string | null;
  birthDate: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  region: string | null;
  postalCode: string | null;
}

function normalizeCreateInput(input: CreateClientInput): NormalizedContact {
  const normalized: NormalizedContact = {
    firstName: normalizeFirstName(input.firstName),
    lastName: normalizeText(input.lastName, 80, 'Last name'),
    email: normalizeEmail(input.email),
    phone: normalizePhone(input.phone),
    countryCode: normalizeCountryCode(input.countryCode),
    birthDate: normalizeBirthDate(input.birthDate),
    addressLine1: normalizeText(input.addressLine1, 200, 'Address line 1'),
    addressLine2: normalizeText(input.addressLine2, 200, 'Address line 2'),
    city: normalizeText(input.city, 120, 'City'),
    region: normalizeText(input.region, 120, 'Region'),
    postalCode: normalizeText(input.postalCode, 20, 'Postal code'),
  };
  if (!normalized.email && !normalized.phone) {
    throw new BookingError(
      'VALIDATION',
      'Add a phone or email so we can reach them.',
    );
  }
  return normalized;
}

export async function createClient(
  ctx: TenantContext,
  input: CreateClientInput,
): Promise<{ clientId: string; created: boolean }> {
  const data = normalizeCreateInput(input);

  // Dedupe-first via the shipped peek (email, then phone). A
  // blocked match is returned rather than refused: this is a staff
  // CRUD path, and the booking paths own the blocked refusal.
  const existing = await peekClient(ctx, {
    email: data.email,
    phone: data.phone,
  });
  if (existing) {
    return { clientId: existing.id, created: false };
  }

  const inserted = (await ctx.db.execute(sql`
    insert into public.clients (
      tenant_id, first_name, last_name, email, phone, country_code,
      birth_date, address_line1, address_line2, city, region, postal_code
    )
    values (
      ${ctx.tenantId}, ${data.firstName}, ${data.lastName}, ${data.email},
      ${data.phone}, ${data.countryCode}, ${data.birthDate},
      ${data.addressLine1}, ${data.addressLine2}, ${data.city},
      ${data.region}, ${data.postalCode}
    )
    on conflict do nothing
    returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  const newId = inserted[0]?.id;
  if (newId) {
    return { clientId: newId, created: true };
  }

  const raced = await peekClient(ctx, { email: data.email, phone: data.phone });
  if (!raced) {
    throw new Error('createClient: insert conflicted but no client matched');
  }
  return { clientId: raced.id, created: false };
}

interface ClientContactRow {
  id: string;
  email: string | null;
  phone: string | null;
}

export async function updateClient(
  ctx: TenantContext,
  clientId: string,
  patch: UpdateClientPatch,
): Promise<{ clientId: string }> {
  const rows = (await ctx.db.execute(sql`
    select id::text as id, email::text as email, phone
      from public.clients
     where id = ${clientId} and tenant_id = ${ctx.tenantId}
       and anonymised_at is null
     limit 1
  `)) as unknown as ClientContactRow[];
  const current = rows[0];
  if (!current) {
    throw new BookingError('NOT_FOUND', 'Client not found in this workspace.');
  }

  const nextEmail =
    patch.email === undefined ? current.email : normalizeEmail(patch.email);
  const nextPhone =
    patch.phone === undefined ? current.phone : normalizePhone(patch.phone);
  if (!nextEmail && !nextPhone) {
    throw new BookingError(
      'VALIDATION',
      'Add a phone or email so we can reach them.',
    );
  }

  const sets: SQL[] = [];
  if (patch.firstName !== undefined) {
    sets.push(sql`first_name = ${normalizeFirstName(patch.firstName)}`);
  }
  if (patch.lastName !== undefined) {
    sets.push(
      sql`last_name = ${normalizeText(patch.lastName, 80, 'Last name')}`,
    );
  }
  if (patch.email !== undefined) {
    sets.push(sql`email = ${nextEmail}`);
  }
  if (patch.phone !== undefined) {
    sets.push(sql`phone = ${nextPhone}`);
  }
  if (patch.countryCode !== undefined) {
    sets.push(sql`country_code = ${normalizeCountryCode(patch.countryCode)}`);
  }
  if (patch.birthDate !== undefined) {
    sets.push(sql`birth_date = ${normalizeBirthDate(patch.birthDate)}`);
  }
  if (patch.addressLine1 !== undefined) {
    sets.push(
      sql`address_line1 = ${normalizeText(patch.addressLine1, 200, 'Address line 1')}`,
    );
  }
  if (patch.addressLine2 !== undefined) {
    sets.push(
      sql`address_line2 = ${normalizeText(patch.addressLine2, 200, 'Address line 2')}`,
    );
  }
  if (patch.city !== undefined) {
    sets.push(sql`city = ${normalizeText(patch.city, 120, 'City')}`);
  }
  if (patch.region !== undefined) {
    sets.push(sql`region = ${normalizeText(patch.region, 120, 'Region')}`);
  }
  if (patch.postalCode !== undefined) {
    sets.push(
      sql`postal_code = ${normalizeText(patch.postalCode, 20, 'Postal code')}`,
    );
  }

  if (sets.length === 0) {
    return { clientId };
  }
  try {
    await ctx.db.execute(sql`
      update public.clients
         set ${sql.join(sets, sql.raw(', '))}
       where id = ${clientId} and tenant_id = ${ctx.tenantId}
         and anonymised_at is null
    `);
  } catch (error) {
    if (pgSqlState(error) === '23505') {
      throw new BookingError(
        'CONFLICT',
        'Another client already has that email or phone number.',
      );
    }
    throw error;
  }
  return { clientId };
}

export async function setClientBlocked(
  ctx: TenantContext,
  clientId: string,
  blocked: boolean,
  reason?: string | null,
): Promise<{
  clientId: string;
  isBlocked: boolean;
  blockedReason: string | null;
}> {
  const trimmed = reason?.trim() ?? '';
  if (blocked && !trimmed) {
    throw new BookingError(
      'VALIDATION',
      'Add a reason for blocking this client.',
    );
  }
  if (blocked && trimmed.length > 500) {
    throw new BookingError('VALIDATION', 'Blocking reason is too long.');
  }
  const blockedReason = blocked ? trimmed : null;
  const updated = (await ctx.db.execute(sql`
    update public.clients
       set is_blocked = ${blocked}, blocked_reason = ${blockedReason}
     where id = ${clientId} and tenant_id = ${ctx.tenantId}
       and anonymised_at is null
     returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  if (!updated[0]) {
    throw new BookingError('NOT_FOUND', 'Client not found in this workspace.');
  }
  return { clientId, isBlocked: blocked, blockedReason };
}

// Shared shape with merge's loser anonymisation: contact and address
// nulled, name replaced, tags cleared, anonymised_at stamped;
// appointments and behavioural flags are retained (financial history
// must keep balancing, Ruling 10). Flags (blocked/deposit/no-shows)
// are deliberately left untouched.
export const ANONYMISE_SETS = sql`
  first_name = 'Removed',
  last_name = null,
  email = null,
  phone = null,
  birth_date = null,
  address_line1 = null,
  address_line2 = null,
  city = null,
  region = null,
  postal_code = null,
  country_code = null,
  notes = null,
  tags = '{}'::text[],
  anonymised_at = now()
`;

export async function anonymiseClient(
  ctx: TenantContext,
  clientId: string,
): Promise<{ clientId: string; anonymised: true }> {
  const rows = (await ctx.db.execute(sql`
    select id::text as id, (anonymised_at is not null) as is_anonymised
      from public.clients
     where id = ${clientId} and tenant_id = ${ctx.tenantId}
     limit 1
  `)) as unknown as Array<{ id: string; is_anonymised: boolean }>;
  const row = rows[0];
  if (!row) {
    throw new BookingError('NOT_FOUND', 'Client not found in this workspace.');
  }
  if (row.is_anonymised) {
    throw new BookingError('CONFLICT', 'This client has already been removed.');
  }
  await ctx.db.execute(sql`
    update public.clients
       set ${ANONYMISE_SETS}
     where id = ${clientId} and tenant_id = ${ctx.tenantId}
  `);
  await writeAudit(ctx, {
    action: 'client.anonymise',
    entityType: 'client',
    entityId: clientId,
    metadata: {},
  });
  return { clientId, anonymised: true };
}

export async function linkClientAccount(
  ctx: TenantContext,
  input: { clientId: string; userId: string },
): Promise<{ accountId: string; clientId: string; userId: string }> {
  const rows = (await ctx.db.execute(sql`
    select id::text as id
      from public.clients
     where id = ${input.clientId} and tenant_id = ${ctx.tenantId}
       and anonymised_at is null
     limit 1
  `)) as unknown as Array<{ id: string }>;
  if (!rows[0]) {
    throw new BookingError('NOT_FOUND', 'Client not found in this workspace.');
  }
  let accountId: string;
  try {
    const inserted = (await ctx.db.execute(sql`
      insert into public.client_accounts (tenant_id, client_id, user_id)
      values (${ctx.tenantId}, ${input.clientId}, ${input.userId})
      returning id::text as id
    `)) as unknown as Array<{ id: string }>;
    accountId = inserted[0]!.id;
  } catch (error) {
    if (pgSqlState(error) === '23505') {
      throw new BookingError(
        'CONFLICT',
        'This client is already linked to a user account.',
      );
    }
    throw error;
  }
  await writeAudit(ctx, {
    action: 'client.account.link',
    entityType: 'client',
    entityId: input.clientId,
    metadata: { userId: input.userId },
  });
  return { accountId, clientId: input.clientId, userId: input.userId };
}
