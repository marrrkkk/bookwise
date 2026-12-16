import { sql, type SQL } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import type { TenantContext } from '../tenancy/context';
import { BookingError } from '../booking/errors';
import { ANONYMISE_SETS, writeAudit } from './admin';

// Merge (workflow §2.3, plan Ruling 6): irreversible. Both client
// rows are locked FOR UPDATE ordered by id (deadlock-safe), field
// choices are applied to the keeper, registry children are
// re-pointed inside the caller's transaction, the loser is
// anonymised with the same field-nulling as anonymiseClient, and a
// client_merge_log row plus a client.merge audit row record the
// per-table moved counts. There is no undo by design.
//
// fieldChoices: keys are the mergeable client columns. A value of
// 'keeper' or 'loser' selects that record's value (the S10 merge
// radio); any other string is taken as the literal field value
// (trimmed, phone stripped per the shipped pipeline, empty clears).

export const MERGE_FIELDS = [
  'first_name',
  'last_name',
  'email',
  'phone',
  'country_code',
  'birth_date',
  'address_line1',
  'address_line2',
  'city',
  'region',
  'postal_code',
] as const;

export type MergeField = (typeof MERGE_FIELDS)[number];

export interface MergeMovedCounts {
  appointments: number;
  class_attendees: number;
  client_notes: number;
  form_submissions: number;
  // 1 when the loser's account row was re-pointed to the keeper;
  // 0 when there was none, or it was deleted because the keeper
  // already had an account (deleted rows are not "moved").
  client_accounts: number;
}

export interface MergeClientsResult {
  keeperId: string;
  moved: MergeMovedCounts;
}

function iso(expr: string, alias: string): SQL {
  return sql.raw(
    `to_char(${expr} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as ${alias}`,
  );
}

interface MergeClientRow {
  id: string;
  first_name: string;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  country_code: string | null;
  birth_date: string | null;
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  region: string | null;
  postal_code: string | null;
  is_anonymised: boolean;
  created_at: string;
}

type FieldValues = Record<MergeField, string | null>;

function fieldValuesOf(row: MergeClientRow): FieldValues {
  return {
    first_name: row.first_name,
    last_name: row.last_name,
    email: row.email,
    phone: row.phone,
    country_code: row.country_code?.trim() || null,
    birth_date: row.birth_date,
    address_line1: row.address_line1,
    address_line2: row.address_line2,
    city: row.city,
    region: row.region,
    postal_code: row.postal_code,
  };
}

function normalizeLiteral(field: MergeField, value: string): string | null {
  const trimmed =
    field === 'phone' ? value.replace(/[\s().-]/g, '') : value.trim();
  if (!trimmed) {
    return null;
  }
  if (field === 'country_code') {
    const upper = trimmed.toUpperCase();
    if (!/^[A-Z]{2}$/.test(upper)) {
      throw new BookingError('VALIDATION', 'Use a 2-letter country code');
    }
    return upper;
  }
  if (field === 'birth_date') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      throw new BookingError('VALIDATION', 'Enter a date as YYYY-MM-DD');
    }
    try {
      Temporal.PlainDate.from(trimmed);
    } catch {
      throw new BookingError('VALIDATION', 'Enter a valid date');
    }
  }
  if (field === 'phone' && !/^\+?\d{6,20}$/.test(trimmed)) {
    throw new BookingError('VALIDATION', 'Enter a valid phone number');
  }
  if (field === 'first_name' && trimmed.length > 80) {
    throw new BookingError('VALIDATION', 'First name is too long');
  }
  return trimmed;
}

function resolveFieldValues(
  keeper: MergeClientRow,
  loser: MergeClientRow,
  fieldChoices: Partial<Record<MergeField, string>> | undefined,
): FieldValues {
  const keeperValues = fieldValuesOf(keeper);
  const loserValues = fieldValuesOf(loser);
  // Default per field: the OLDER record's value (created_at asc,
  // id asc on a tie) — the merge screen's radio default (§2.3).
  const keeperIsOlder =
    keeper.created_at < loser.created_at ||
    (keeper.created_at === loser.created_at && keeper.id < loser.id);
  const olderValues = keeperIsOlder ? keeperValues : loserValues;

  const resolved = {} as FieldValues;
  for (const field of MERGE_FIELDS) {
    const choice = fieldChoices?.[field];
    if (choice === undefined) {
      resolved[field] = olderValues[field];
    } else if (choice === 'keeper') {
      resolved[field] = keeperValues[field];
    } else if (choice === 'loser') {
      resolved[field] = loserValues[field];
    } else {
      resolved[field] = normalizeLiteral(field, choice);
    }
  }
  if (!resolved.first_name) {
    throw new BookingError('VALIDATION', 'Enter the first name');
  }
  if (!resolved.email && !resolved.phone) {
    throw new BookingError(
      'VALIDATION',
      'Add a phone or email so we can reach them.',
    );
  }
  return resolved;
}

async function repointChildren(
  ctx: TenantContext,
  keeperId: string,
  loserId: string,
): Promise<{
  appointments: number;
  class_attendees: number;
  client_notes: number;
  form_submissions: number;
}> {
  const appointments = (await ctx.db.execute(sql`
    update public.appointments
       set client_id = ${keeperId}
     where client_id = ${loserId} and tenant_id = ${ctx.tenantId}
     returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  const attendees = (await ctx.db.execute(sql`
    update public.class_attendees
       set client_id = ${keeperId}
     where client_id = ${loserId} and tenant_id = ${ctx.tenantId}
     returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  const notes = (await ctx.db.execute(sql`
    update public.client_notes
       set client_id = ${keeperId}
     where client_id = ${loserId} and tenant_id = ${ctx.tenantId}
     returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  const submissions = (await ctx.db.execute(sql`
    update public.form_submissions
       set client_id = ${keeperId}
     where client_id = ${loserId} and tenant_id = ${ctx.tenantId}
     returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  return {
    appointments: appointments.length,
    class_attendees: attendees.length,
    client_notes: notes.length,
    form_submissions: submissions.length,
  };
}

export async function mergeClients(
  ctx: TenantContext,
  input: {
    keeperId: string;
    loserId: string;
    fieldChoices?: Partial<Record<MergeField, string>>;
  },
): Promise<MergeClientsResult> {
  const { keeperId, loserId } = input;
  if (keeperId === loserId) {
    throw new BookingError(
      'VALIDATION',
      'Choose two different clients to merge.',
    );
  }
  if (input.fieldChoices) {
    for (const key of Object.keys(input.fieldChoices)) {
      if (!(MERGE_FIELDS as readonly string[]).includes(key)) {
        throw new BookingError('VALIDATION', 'Choose a valid merge field.');
      }
    }
  }

  // Lock both rows ordered by id so two racing merges (in either
  // direction) serialise instead of deadlocking.
  const rows = (await ctx.db.execute(sql`
    select id::text as id, first_name, last_name, email::text as email,
           phone, country_code::text as country_code,
           birth_date::text as birth_date,
           address_line1, address_line2, city, region, postal_code,
           (anonymised_at is not null) as is_anonymised,
           ${iso('created_at', 'created_at')}
      from public.clients
     where tenant_id = ${ctx.tenantId}
       and id in (${keeperId}, ${loserId})
     order by id asc
     for update
  `)) as unknown as MergeClientRow[];
  const keeper = rows.find((row) => row.id === keeperId);
  const loser = rows.find((row) => row.id === loserId);
  if (!keeper || !loser) {
    throw new BookingError('NOT_FOUND', 'Client not found in this workspace.');
  }
  if (keeper.is_anonymised || loser.is_anonymised) {
    throw new BookingError(
      'CONFLICT',
      'A client that has already been merged or removed cannot be merged again.',
    );
  }

  const resolved = resolveFieldValues(keeper, loser, input.fieldChoices);

  // Anonymise the loser FIRST: its email/phone leave the partial
  // dedupe uniques, so applying the loser's values to the keeper
  // cannot collide with the still-live loser row.
  await ctx.db.execute(sql`
    update public.clients
       set ${ANONYMISE_SETS}
     where id = ${loserId} and tenant_id = ${ctx.tenantId}
  `);

  await ctx.db.execute(sql`
    update public.clients
       set first_name = ${resolved.first_name},
           last_name = ${resolved.last_name},
           email = ${resolved.email},
           phone = ${resolved.phone},
           country_code = ${resolved.country_code},
           birth_date = ${resolved.birth_date},
           address_line1 = ${resolved.address_line1},
           address_line2 = ${resolved.address_line2},
           city = ${resolved.city},
           region = ${resolved.region},
           postal_code = ${resolved.postal_code}
     where id = ${keeperId} and tenant_id = ${ctx.tenantId}
  `);

  const movedChildren = await repointChildren(ctx, keeperId, loserId);

  let clientAccountsMoved = 0;
  const keeperAccounts = (await ctx.db.execute(sql`
    select id::text as id
      from public.client_accounts
     where tenant_id = ${ctx.tenantId} and client_id = ${keeperId}
     limit 1
  `)) as unknown as Array<{ id: string }>;
  const loserAccounts = (await ctx.db.execute(sql`
    select id::text as id
      from public.client_accounts
     where tenant_id = ${ctx.tenantId} and client_id = ${loserId}
     limit 1
  `)) as unknown as Array<{ id: string }>;
  if (loserAccounts[0]) {
    if (!keeperAccounts[0]) {
      const movedRows = (await ctx.db.execute(sql`
        update public.client_accounts
           set client_id = ${keeperId}
         where tenant_id = ${ctx.tenantId} and client_id = ${loserId}
         returning id::text as id
      `)) as unknown as Array<{ id: string }>;
      clientAccountsMoved = movedRows.length;
    } else {
      // Both linked: the keeper binding wins and the loser's
      // account row is deleted (Ruling 6).
      await ctx.db.execute(sql`
        delete from public.client_accounts
         where tenant_id = ${ctx.tenantId} and client_id = ${loserId}
      `);
    }
  }

  const moved: MergeMovedCounts = {
    ...movedChildren,
    client_accounts: clientAccountsMoved,
  };

  await ctx.db.execute(sql`
    insert into public.client_merge_log (
      tenant_id, kept_client_id, merged_client_id, moved, merged_by
    )
    values (
      ${ctx.tenantId}, ${keeperId}, ${loserId},
      ${JSON.stringify(moved)}::jsonb, ${ctx.memberId ?? null}
    )
  `);
  await writeAudit(ctx, {
    action: 'client.merge',
    entityType: 'client',
    entityId: keeperId,
    metadata: { keeperId, loserId, moved },
  });

  return { keeperId, moved };
}
