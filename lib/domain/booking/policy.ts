import { createHash } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import type { BookingContext } from './context';
import { BookingError } from './errors';

// Cancellation-policy resolution extracted from submitBooking (Phase 6
// C2): public booking, admin booking, walk-ins and series all snapshot
// the policy in force at booking time, so the resolve-or-create logic
// lives here once.

export interface PolicyRow {
  id: string;
  terms_hash: string;
  version: number;
  free_cancellation_hours: number;
  db_now: string;
}

// Ruling 6 auto-v1 terms: 0013's DDL defaults fix the hours/limits but
// the fee checks forbid the 'percent' default without a value and
// terms_text has no default at all. Phase 5 charges no fee yet (Ruling
// 4), so both fee types are 'none' and the text states exactly that;
// settings authors real terms in the Phase 8 policy engine.
const DEFAULT_POLICY_TERMS_TEXT =
  'Free cancellation until 24 hours before the appointment. ' +
  'No cancellation fee is charged at this time.';

function iso(expr: string, alias: string): SQL {
  return sql.raw(
    `to_char(${expr} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as ${alias}`,
  );
}

async function selectEffectivePolicy(
  ctx: BookingContext,
): Promise<PolicyRow | null> {
  const rows = (await ctx.db.execute(sql`
    select id::text as id, terms_hash, version, free_cancellation_hours,
           ${iso('now()', 'db_now')}
      from public.cancellation_policies
     where tenant_id = ${ctx.tenantId} and effective_from <= now()
     order by version desc
     limit 1
  `)) as unknown as PolicyRow[];
  return rows[0] ?? null;
}

export async function resolvePolicy(
  ctx: BookingContext,
): Promise<PolicyRow> {
  const existing = await selectEffectivePolicy(ctx);
  if (existing) {
    return existing;
  }
  const termsHash = createHash('sha256')
    .update(DEFAULT_POLICY_TERMS_TEXT)
    .digest('hex');
  const inserted = (await ctx.db.execute(sql`
    insert into public.cancellation_policies
      (tenant_id, version, terms_text, terms_hash, late_fee_type, no_show_fee_type)
    values (${ctx.tenantId}, 1, ${DEFAULT_POLICY_TERMS_TEXT}, ${termsHash},
            'none', 'none')
    on conflict (tenant_id, version) do nothing
    returning id::text as id, terms_hash, version, free_cancellation_hours,
              ${iso('now()', 'db_now')}
  `)) as unknown as PolicyRow[];
  if (inserted[0]) {
    return inserted[0];
  }
  // Lost the v1 race: the winner's row is committed and now visible.
  const raced = await selectEffectivePolicy(ctx);
  if (raced) {
    return raced;
  }
  // shortcut: a tenant whose only policies are future-dated has no
  // effective terms to snapshot; upgrade when scheduled policies land.
  throw new BookingError(
    'CONFLICT',
    'No cancellation policy is in effect for this workspace yet.',
  );
}
