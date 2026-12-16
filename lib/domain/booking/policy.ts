import { createHash } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import type { BookingContext } from './context';
import { BookingError } from './errors';
import {
  renderedPolicyHash,
  type FeeType,
  type PolicyTerms,
} from '../policies/evaluate';

// Cancellation-policy resolution extracted from submitBooking (Phase 6
// C2): public booking, admin booking, walk-ins and series all snapshot
// the policy in force at booking time, so the resolve-or-create logic
// lives here once. Phase 8 (P2) adds the full-row read + versioned
// create used by the evaluator and the settings surface; the legacy
// `resolvePolicy` shape grows additively (terms + renderedHash) so the
// older snapshot sites keep working while converging on the Ruling-14
// rendered hash.

// Raw row as selected: bigint fee minors arrive as text (house casts).
interface RawPolicyRow {
  id: string;
  tenant_id: string;
  version: number;
  terms_text: string;
  terms_hash: string;
  free_cancellation_hours: number;
  late_fee_type: FeeType;
  late_fee_value_bps: number | null;
  late_fee_value_minor_text: string | null;
  no_show_fee_type: FeeType;
  no_show_fee_value_bps: number | null;
  no_show_fee_value_minor_text: string | null;
  free_reschedules: number;
  reschedule_min_hours: number;
  effective_from: string;
  created_by: string | null;
  created_at: string;
  db_now: string;
}

export interface PolicyFullRow {
  id: string;
  tenant_id: string;
  version: number;
  terms_text: string;
  terms_hash: string;
  free_cancellation_hours: number;
  late_fee_type: FeeType;
  late_fee_value_bps: number | null;
  late_fee_value_minor: number | null;
  no_show_fee_type: FeeType;
  no_show_fee_value_bps: number | null;
  no_show_fee_value_minor: number | null;
  // DB column reschedule_limit, aliased to the PolicyTerms vocabulary.
  free_reschedules: number;
  reschedule_min_hours: number;
  effective_from: string;
  created_by: string | null;
  created_at: string;
  db_now: string;
}

export interface PolicyRow extends PolicyFullRow {
  terms: PolicyTerms;
  // Ruling-14 v2 hash of the full terms (see policies/evaluate.ts);
  // distinct from the stored legacy `terms_hash` on pre-Phase-8 rows.
  renderedHash: string;
}

export function policyTermsFromRow(row: PolicyFullRow): PolicyTerms {
  return {
    freeCancellationHours: row.free_cancellation_hours,
    lateFeeType: row.late_fee_type,
    lateFeeValueMinor: row.late_fee_value_minor,
    lateFeeValueBps: row.late_fee_value_bps,
    noShowFeeType: row.no_show_fee_type,
    noShowFeeValueMinor: row.no_show_fee_value_minor,
    noShowFeeValueBps: row.no_show_fee_value_bps,
    freeReschedules: row.free_reschedules,
    rescheduleMinHours: row.reschedule_min_hours,
  };
}

function toPolicyRow(raw: RawPolicyRow): PolicyRow {
  const full: PolicyFullRow = {
    id: raw.id,
    tenant_id: raw.tenant_id,
    version: raw.version,
    terms_text: raw.terms_text,
    terms_hash: raw.terms_hash,
    free_cancellation_hours: raw.free_cancellation_hours,
    late_fee_type: raw.late_fee_type,
    late_fee_value_bps: raw.late_fee_value_bps,
    late_fee_value_minor:
      raw.late_fee_value_minor_text === null
        ? null
        : Number(raw.late_fee_value_minor_text),
    no_show_fee_type: raw.no_show_fee_type,
    no_show_fee_value_bps: raw.no_show_fee_value_bps,
    no_show_fee_value_minor:
      raw.no_show_fee_value_minor_text === null
        ? null
        : Number(raw.no_show_fee_value_minor_text),
    free_reschedules: raw.free_reschedules,
    reschedule_min_hours: raw.reschedule_min_hours,
    effective_from: raw.effective_from,
    created_by: raw.created_by,
    created_at: raw.created_at,
    db_now: raw.db_now,
  };
  const terms = policyTermsFromRow(full);
  return {
    ...full,
    terms,
    renderedHash: renderedPolicyHash({ ...terms, termsText: full.terms_text }),
  };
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

const FULL_COLUMNS = sql`
  id::text as id, tenant_id::text as tenant_id, version, terms_text,
  terms_hash, free_cancellation_hours,
  late_fee_type::text as late_fee_type, late_fee_value_bps,
  late_fee_value_minor::text as late_fee_value_minor_text,
  no_show_fee_type::text as no_show_fee_type, no_show_fee_value_bps,
  no_show_fee_value_minor::text as no_show_fee_value_minor_text,
  reschedule_limit as free_reschedules, reschedule_min_hours,
  ${iso('effective_from', 'effective_from')},
  created_by::text as created_by,
  ${iso('created_at', 'created_at')},
  ${iso('now()', 'db_now')}
`;

async function selectEffectivePolicy(
  ctx: BookingContext,
  tenantId: string,
): Promise<PolicyRow | null> {
  const rows = (await ctx.db.execute(sql`
    select ${FULL_COLUMNS}
      from public.cancellation_policies
     where tenant_id = ${tenantId} and effective_from <= now()
     order by version desc
     limit 1
  `)) as unknown as RawPolicyRow[];
  return rows[0] ? toPolicyRow(rows[0]) : null;
}

// Full effective-row read: every fee/reschedule column + db_now, or
// null when no version is in force yet (callers decide: submitBooking
// auto-creates v1 via resolvePolicy; previews read the STORED version
// by id instead).
export async function resolvePolicyFull(
  ctx: BookingContext,
  tenantId: string = ctx.tenantId,
): Promise<PolicyRow | null> {
  return selectEffectivePolicy(ctx, tenantId);
}

// The stored version snapshotted on an appointment (by id, tenant
// pinned). Null when the appointment carries no policy version.
export async function loadPolicyVersionById(
  ctx: BookingContext,
  policyVersionId: string,
): Promise<PolicyRow | null> {
  const rows = (await ctx.db.execute(sql`
    select ${FULL_COLUMNS}
      from public.cancellation_policies
     where id = ${policyVersionId} and tenant_id = ${ctx.tenantId}
     limit 1
  `)) as unknown as RawPolicyRow[];
  return rows[0] ? toPolicyRow(rows[0]) : null;
}

export async function resolvePolicy(ctx: BookingContext): Promise<PolicyRow> {
  const existing = await selectEffectivePolicy(ctx, ctx.tenantId);
  if (existing) {
    return existing;
  }
  // Legacy stored hash (sha256 of terms_text alone) is kept for the
  // auto-created row; the returned renderedHash is the v2 basis that
  // new snapshots store. Pre-Phase-8 rows likewise keep the old hash.
  const termsHash = createHash('sha256')
    .update(DEFAULT_POLICY_TERMS_TEXT)
    .digest('hex');
  const inserted = (await ctx.db.execute(sql`
    insert into public.cancellation_policies
      (tenant_id, version, terms_text, terms_hash, late_fee_type, no_show_fee_type)
    values (${ctx.tenantId}, 1, ${DEFAULT_POLICY_TERMS_TEXT}, ${termsHash},
            'none', 'none')
    on conflict (tenant_id, version) do nothing
    returning ${FULL_COLUMNS}
  `)) as unknown as RawPolicyRow[];
  if (inserted[0]) {
    return toPolicyRow(inserted[0]);
  }
  // Lost the v1 race: the winner's row is committed and now visible.
  const raced = await selectEffectivePolicy(ctx, ctx.tenantId);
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

// The policy_agreement snapshot written onto every booking (submitBooking
// is the single site; Phase 9 payment paths share this builder). The
// Phase 8 shape is unchanged for standard bookings; payment modes add
// fields additively (plan Ruling 5): paymentMode ('save_card' |
// 'charge_now'), depositAmountMinor (charge_now), and cardConsentHash =
// sha256 of the rendered canonical consent sentence (save_card only —
// the rendered text itself is never stored, only its hash).
export function buildPolicyAgreement(input: {
  policy: PolicyRow;
  ip?: string | null;
  userAgent?: string | null;
  paymentMode?: string;
  depositAmountMinor?: number;
  cardConsentText?: string;
}): string {
  return JSON.stringify({
    policyVersionId: input.policy.id,
    termsHash: input.policy.renderedHash,
    acceptedAt: input.policy.db_now,
    ...(input.ip?.trim() ? { ip: input.ip.trim() } : {}),
    ...(input.userAgent?.trim()
      ? { userAgent: input.userAgent.trim() }
      : {}),
    ...(input.paymentMode ? { paymentMode: input.paymentMode } : {}),
    ...(input.depositAmountMinor !== undefined
      ? { depositAmountMinor: input.depositAmountMinor }
      : {}),
    ...(input.cardConsentText
      ? {
          cardConsentHash: createHash('sha256')
            .update(input.cardConsentText)
            .digest('hex'),
        }
      : {}),
  });
}

export interface CreatePolicyVersionFields {
  freeCancellationHours: number;
  lateFeeType: FeeType;
  lateFeeValueMinor: number | null;
  lateFeeValueBps: number | null;
  noShowFeeType: FeeType;
  noShowFeeValueMinor: number | null;
  noShowFeeValueBps: number | null;
  // DB columns are NOT NULL (0013): the settings surface always sends
  // numbers; PolicyTerms null (unlimited) is an evaluator-only value.
  freeReschedules: number;
  rescheduleMinHours: number;
  termsText: string;
  createdBy?: string | null;
}

function assertFeeFields(
  label: string,
  feeType: FeeType,
  valueMinor: number | null,
  valueBps: number | null,
): void {
  if (feeType === 'percent' && valueBps === null) {
    throw new BookingError(
      'VALIDATION',
      `${label} percent fee needs a percentage.`,
    );
  }
  if (feeType === 'fixed' && valueMinor === null) {
    throw new BookingError('VALIDATION', `${label} fixed fee needs an amount.`);
  }
  if (
    (valueBps !== null && (valueBps < 0 || valueBps > 10000)) ||
    (valueMinor !== null && valueMinor < 0)
  ) {
    throw new BookingError('VALIDATION', `${label} fee value is out of range.`);
  }
}

// Append-only version create (06-payments §7.1): serialise on the
// tenant row lock, version = max + 1, effective_from = SQL now().
// Existing appointments keep their snapshotted policy_version_id; only
// new bookings resolve the new version. The stored terms_hash is the
// Ruling-14 rendered hash for rows created here.
export async function createPolicyVersion(
  ctx: BookingContext,
  fields: CreatePolicyVersionFields,
): Promise<PolicyRow> {
  if (
    fields.freeCancellationHours < 0 ||
    fields.freeCancellationHours > 720 ||
    fields.freeReschedules < 0 ||
    fields.rescheduleMinHours < 0 ||
    !fields.termsText.trim()
  ) {
    throw new BookingError('VALIDATION', 'Check the policy fields.');
  }
  assertFeeFields(
    'Late cancellation',
    fields.lateFeeType,
    fields.lateFeeValueMinor,
    fields.lateFeeValueBps,
  );
  assertFeeFields(
    'No-show',
    fields.noShowFeeType,
    fields.noShowFeeValueMinor,
    fields.noShowFeeValueBps,
  );

  const tenantRows = (await ctx.db.execute(sql`
    select id::text as id
      from public.tenants
     where id = ${ctx.tenantId}
     for update
  `)) as unknown as Array<{ id: string }>;
  if (!tenantRows[0]) {
    throw new BookingError('NOT_FOUND', 'Workspace not found.');
  }
  const versionRows = (await ctx.db.execute(sql`
    select (coalesce(max(version), 0) + 1)::int as next_version
      from public.cancellation_policies
     where tenant_id = ${ctx.tenantId}
  `)) as unknown as Array<{ next_version: number }>;
  const version = versionRows[0]?.next_version ?? 1;

  const terms: PolicyTerms = {
    freeCancellationHours: fields.freeCancellationHours,
    lateFeeType: fields.lateFeeType,
    lateFeeValueMinor: fields.lateFeeValueMinor,
    lateFeeValueBps: fields.lateFeeValueBps,
    noShowFeeType: fields.noShowFeeType,
    noShowFeeValueMinor: fields.noShowFeeValueMinor,
    noShowFeeValueBps: fields.noShowFeeValueBps,
    freeReschedules: fields.freeReschedules,
    rescheduleMinHours: fields.rescheduleMinHours,
  };
  const termsHash = renderedPolicyHash({
    ...terms,
    termsText: fields.termsText,
  });
  const inserted = (await ctx.db.execute(sql`
    insert into public.cancellation_policies (
      tenant_id, version, terms_text, terms_hash,
      free_cancellation_hours, late_fee_type, late_fee_value_minor,
      late_fee_value_bps, no_show_fee_type, no_show_fee_value_minor,
      no_show_fee_value_bps, reschedule_limit, reschedule_min_hours,
      effective_from, created_by
    )
    values (
      ${ctx.tenantId}, ${version}, ${fields.termsText}, ${termsHash},
      ${fields.freeCancellationHours}, ${fields.lateFeeType},
      ${fields.lateFeeValueMinor}, ${fields.lateFeeValueBps},
      ${fields.noShowFeeType}, ${fields.noShowFeeValueMinor},
      ${fields.noShowFeeValueBps}, ${fields.freeReschedules},
      ${fields.rescheduleMinHours}, now(), ${fields.createdBy ?? null}
    )
    returning ${FULL_COLUMNS}
  `)) as unknown as RawPolicyRow[];
  if (!inserted[0]) {
    throw new Error('createPolicyVersion: insert returned no row');
  }
  return toPolicyRow(inserted[0]);
}

export interface PolicySettingsData {
  current: PolicyRow | null;
  versions: Array<PolicyRow & { appointmentCount: number }>;
  dbNow: string;
}

// Settings loader data: every version newest-first with its live
// appointment count, plus the version currently in force (latest
// effective_from <= db now; ISO strings from one formatter compare
// lexicographically). Plain read — cap enforcement is the handler's.
export async function loadPolicySettings(
  ctx: BookingContext,
): Promise<PolicySettingsData> {
  const rows = (await ctx.db.execute(sql`
    select p.id::text as id, p.tenant_id::text as tenant_id, p.version,
           p.terms_text, p.terms_hash, p.free_cancellation_hours,
           p.late_fee_type::text as late_fee_type, p.late_fee_value_bps,
           p.late_fee_value_minor::text as late_fee_value_minor_text,
           p.no_show_fee_type::text as no_show_fee_type,
           p.no_show_fee_value_bps,
           p.no_show_fee_value_minor::text as no_show_fee_value_minor_text,
           p.reschedule_limit as free_reschedules,
           p.reschedule_min_hours,
           ${iso('p.effective_from', 'effective_from')},
           p.created_by::text as created_by,
           ${iso('p.created_at', 'created_at')},
           ${iso('now()', 'db_now')},
           count(a.id)::int as appointment_count
      from public.cancellation_policies p
      left join public.appointments a
        on a.policy_version_id = p.id and a.tenant_id = p.tenant_id
     where p.tenant_id = ${ctx.tenantId}
     group by p.id
     order by p.version desc
  `)) as unknown as Array<RawPolicyRow & { appointment_count: number }>;
  const versions = rows.map((row) => ({
    ...toPolicyRow(row),
    appointmentCount: row.appointment_count,
  }));
  const dbNow = versions[0]?.db_now ?? '';
  const current = versions.find((row) => row.effective_from <= dbNow) ?? null;
  return { current, versions, dbNow };
}
