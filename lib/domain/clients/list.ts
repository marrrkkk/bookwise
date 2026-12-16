import { Buffer } from 'node:buffer';
import { sql, type SQL } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import type { TenantContext } from '../tenancy/context';
import { BookingError } from '../booking/errors';

// Clients list (S10, plan Ruling 9/11): tenant-pinned ONE query —
// clients LEFT JOIN appointments aggregated in an inner subquery,
// keyset pagination on the outer query. Phone matching mirrors the
// shipped booking pipeline exactly (handlers strip [\s().-] and
// booking/clients.ts matches the stripped value exactly): search
// strips the same characters, then matches that form, the bare
// digits, and the '+'-prefixed digits against the stored value, so
// formatting variants of one number find the stored row either way.

export type ClientListSort =
  'name' | '-last_visit' | '-lifetime' | 'created' | '-created';

export interface ListClientsInput {
  query?: string | null;
  sort?: ClientListSort | null;
  cursor?: string | null;
  limit?: number | null;
}

export interface ClientListRow {
  id: string;
  firstName: string;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  isBlocked: boolean;
  requiresDeposit: boolean;
  createdAt: string;
  lastVisitAt: string | null;
  nextAt: string | null;
  visitsCount: number;
  spendMinor: number;
}

export interface ListClientsResult {
  clients: ClientListRow[];
  nextCursor: string | null;
}

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type CanonicalSort = 'name' | '-last_visit' | '-lifetime' | 'created';

function canonicalSort(sort: string | null | undefined): CanonicalSort {
  if (sort === undefined || sort === null) {
    return 'created';
  }
  if (sort === 'created' || sort === '-created') {
    return 'created';
  }
  if (sort === 'name' || sort === '-last_visit' || sort === '-lifetime') {
    return sort;
  }
  throw new BookingError('VALIDATION', 'Choose a valid sort order.');
}

function normalizeLimit(limit: number | null | undefined): number {
  if (limit === undefined || limit === null) {
    return DEFAULT_LIMIT;
  }
  if (!Number.isInteger(limit) || limit < 1) {
    throw new BookingError('VALIDATION', 'Choose a valid page size.');
  }
  return Math.min(limit, MAX_LIMIT);
}

interface Cursor {
  v: string | number | null;
  id: string;
}

function encodeCursor(v: string | number | null, id: string): string {
  return Buffer.from(JSON.stringify({ v, id }), 'utf8').toString('base64url');
}

function decodeCursor(raw: string, sort: CanonicalSort): Cursor {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
  } catch {
    throw new BookingError('VALIDATION', 'Invalid cursor.');
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new BookingError('VALIDATION', 'Invalid cursor.');
  }
  const { v, id } = parsed as { v?: unknown; id?: unknown };
  if (typeof id !== 'string' || !UUID_RE.test(id)) {
    throw new BookingError('VALIDATION', 'Invalid cursor.');
  }
  if (sort === '-lifetime') {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) {
      throw new BookingError('VALIDATION', 'Invalid cursor.');
    }
    return { v, id };
  }
  if (sort === '-last_visit') {
    if (v !== null && typeof v !== 'string') {
      throw new BookingError('VALIDATION', 'Invalid cursor.');
    }
  } else if (typeof v !== 'string') {
    throw new BookingError('VALIDATION', 'Invalid cursor.');
  }
  const value = v as string | null;
  if (
    typeof value === 'string' &&
    (sort === 'created' || sort === '-last_visit')
  ) {
    try {
      Temporal.Instant.from(value);
    } catch {
      throw new BookingError('VALIDATION', 'Invalid cursor.');
    }
  }
  return { v: value, id };
}

function escapeLike(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

function searchClause(q: string): SQL {
  if (q.length === 0) {
    return sql``;
  }
  // Shipped strip (booking-handlers phoneInput, Ruling 8): formatting
  // characters never reach the stored value or the match.
  const phoneNorm = q.replace(/[\s().-]/g, '');
  const phoneDigits = phoneNorm.replace(/^\+/, '');
  const likeQ = `%${escapeLike(q)}%`;
  return sql`
    and (c.email = ${q}
         or c.phone = ${phoneNorm}
         or c.phone = ${phoneDigits}
         or c.phone = ${`+${phoneDigits}`}
         or c.first_name ilike ${likeQ}
         or c.last_name ilike ${likeQ}
         or (coalesce(c.first_name, '') || ' ' || coalesce(c.last_name, '')) ilike ${likeQ}
         or similarity(coalesce(c.first_name, '') || ' ' || coalesce(c.last_name, ''), ${q}) > 0.2)
  `;
}

function keysetClause(sort: CanonicalSort, cursor: Cursor | null): SQL {
  if (!cursor) {
    return sql``;
  }
  if (sort === 'created') {
    return sql`
      and (agg.created_at_raw, agg.id) < (${cursor.v}::timestamptz, ${cursor.id})
    `;
  }
  if (sort === 'name') {
    return sql`and (agg.name_key, agg.id) > (${cursor.v}, ${cursor.id})`;
  }
  if (sort === '-lifetime') {
    return sql`
      and (agg.spend_minor_raw, agg.id) < (${cursor.v}::bigint, ${cursor.id})
    `;
  }
  // '-last_visit' DESC NULLS LAST: rows after the cursor are older
  // visits, same-visit lower ids, then every never-visited client.
  if (cursor.v === null) {
    return sql`
      and agg.last_visit_at_raw is null and agg.id < ${cursor.id}
    `;
  }
  return sql`
    and (agg.last_visit_at_raw < ${cursor.v}::timestamptz
         or (agg.last_visit_at_raw = ${cursor.v}::timestamptz and agg.id < ${cursor.id})
         or agg.last_visit_at_raw is null)
  `;
}

function orderClause(sort: CanonicalSort): SQL {
  if (sort === 'name') {
    return sql`agg.name_key asc, agg.id asc`;
  }
  if (sort === '-lifetime') {
    return sql`agg.spend_minor_raw desc, agg.id desc`;
  }
  if (sort === '-last_visit') {
    return sql`agg.last_visit_at_raw desc nulls last, agg.id desc`;
  }
  return sql`agg.created_at_raw desc, agg.id desc`;
}

function isoExpr(expr: string, alias: string): SQL {
  return sql.raw(
    `to_char(${expr} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as ${alias}`,
  );
}

interface ListClientDbRow {
  id: string;
  first_name: string;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  is_blocked: boolean;
  requires_deposit: boolean;
  created_at: string;
  name_key: string;
  last_visit_at: string | null;
  next_at: string | null;
  visits_count: number;
  spend_minor_text: string;
}

function sortKeyOf(
  row: ListClientDbRow,
  sort: CanonicalSort,
): string | number | null {
  if (sort === 'name') {
    return row.name_key;
  }
  if (sort === '-lifetime') {
    return Number(row.spend_minor_text);
  }
  if (sort === '-last_visit') {
    return row.last_visit_at;
  }
  return row.created_at;
}

export async function listClients(
  ctx: TenantContext,
  input: ListClientsInput = {},
): Promise<ListClientsResult> {
  const sort = canonicalSort(input.sort);
  const limit = normalizeLimit(input.limit);
  const cursor =
    input.cursor != null && input.cursor !== ''
      ? decodeCursor(input.cursor, sort)
      : null;
  const q = input.query?.trim() ?? '';

  const rows = (await ctx.db.execute(sql`
    select agg.id as id,
           agg.first_name as first_name,
           agg.last_name as last_name,
           agg.email as email,
           agg.phone as phone,
           agg.is_blocked as is_blocked,
           agg.requires_deposit as requires_deposit,
           ${isoExpr('agg.created_at_raw', 'created_at')},
           agg.name_key as name_key,
           case when agg.last_visit_at_raw is null then null
                else to_char(agg.last_visit_at_raw at time zone 'UTC',
                             'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') end as last_visit_at,
           case when agg.next_at_raw is null then null
                else to_char(agg.next_at_raw at time zone 'UTC',
                             'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') end as next_at,
           agg.visits_count as visits_count,
           agg.spend_minor_raw::text as spend_minor_text
      from (
        select c.id::text as id,
               c.first_name as first_name,
               c.last_name as last_name,
               c.email::text as email,
               c.phone as phone,
               c.is_blocked as is_blocked,
               c.requires_deposit as requires_deposit,
               c.created_at as created_at_raw,
               btrim(coalesce(c.first_name, '') || ' ' || coalesce(c.last_name, '')) as name_key,
               max(a.end_at) filter (where a.status = 'completed') as last_visit_at_raw,
               min(a.start_at) filter (
                 where a.status in ('pending', 'confirmed') and a.start_at > now()
               ) as next_at_raw,
               count(*) filter (where a.status = 'completed')::int as visits_count,
               coalesce(sum(a.service_price_minor + a.addons_total_minor)
                         filter (where a.status <> 'cancelled'), 0)::bigint as spend_minor_raw
          from public.clients c
          left join public.appointments a
            on a.client_id = c.id and a.tenant_id = c.tenant_id
         where c.tenant_id = ${ctx.tenantId}
           and c.anonymised_at is null
           ${searchClause(q)}
         group by c.id
      ) agg
     where true
       ${keysetClause(sort, cursor)}
     order by ${orderClause(sort)}
     limit ${limit + 1}
  `)) as unknown as ListClientDbRow[];

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1];
  return {
    clients: page.map((row) => ({
      id: row.id,
      firstName: row.first_name,
      lastName: row.last_name,
      email: row.email,
      phone: row.phone,
      isBlocked: row.is_blocked,
      requiresDeposit: row.requires_deposit,
      createdAt: row.created_at,
      lastVisitAt: row.last_visit_at,
      nextAt: row.next_at,
      visitsCount: row.visits_count,
      spendMinor: Number(row.spend_minor_text),
    })),
    nextCursor:
      hasMore && last ? encodeCursor(sortKeyOf(last, sort), last.id) : null,
  };
}
