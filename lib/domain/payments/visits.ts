import { sql } from 'drizzle-orm';
import {
  transitionAppointment,
  TransitionRefusedError,
} from '../appointments/transitions';
import { BookingError } from '../booking/errors';
import { emitOutbox } from '@/lib/jobs/enqueue';
import {
  computeVisitTotals,
  type DiscountInput,
  type TipInput,
  type VisitTotals,
} from '../money';
import type { TenantContext } from '../tenancy/context';
import type { StripePort } from './port';

// Visits + checkout (Phase 9 M5, arch 06 §5, workflow 03 §4, S09).
// Persistence reconciles two subtotal shapes: money's subtotalMinor
// includes the negative deposit_applied line, while visits.subtotal_minor
// (0040 trigger) sums lines excluding discount/deposit_applied kinds.
// Domain stamps BOTH: trigger-shape into visits.subtotal_minor, money
// shape in every computed/returned VisitTotals. Discount/tip snapshots
// have no jsonb column in 0040, so visits.note hosts snapshot JSON:
// shortcut: note hosts visit snapshot JSON, upgrade when a migration adds
// a discount/tip snapshot column to visits.
//
// tip_on_total: no tenants column shipped (0034 added require_card /
// auto_charge / sms / quiet only) and M5 carries no migration, so the
// tip base is always the discounted pre-tax subtotal (workflow §4.3
// default off). Ruling 7 tax mode rides the tenant DEFAULT tax rate.

export const TIP_ON_TOTAL = false;

const MAX_MINOR = 1_000_000_000_000;
const MANUAL_LINE_KINDS = new Set([
  'service',
  'addon',
  'product',
  'fee',
  'other',
]);

export interface VisitLineInput {
  kind: string;
  label: string;
  amountMinor: number;
  taxRateBps?: number | null;
}

export interface VisitLineView {
  id: string;
  kind: string;
  label: string;
  amountMinor: number;
  taxRateBps: number | null;
  serviceId: string | null;
  staffProfileId: string | null;
  quantity: number;
  position: number;
}

export interface VisitPaymentView {
  id: string;
  kind: string;
  method: string;
  provider: string;
  status: string;
  amountMinor: number;
  refundedAmountMinor: number;
  providerPaymentIntentId: string | null;
  reference: string | null;
}

export interface FinalisePaymentInput {
  method: 'card' | 'cash' | 'other';
  amountMinor: number;
  providerPaymentIntentId?: string | null;
  reference?: string | null;
}

// ClientTotal mismatch (money-10/P11): handler maps to 409-shaped
// conflict with serverTotals in details and writes nothing (the throw
// aborts the caller's transaction, deposit-line seed included).
export class VisitTotalMismatchError extends Error {
  readonly serverTotals: VisitTotals;
  constructor(serverTotals: VisitTotals) {
    super('The total has changed. Review the updated total and try again.');
    this.name = 'VisitTotalMismatchError';
    this.serverTotals = serverTotals;
  }
}

type DiscountSnapshot =
  | {
      kind: 'code';
      codeId: string;
      code: string;
      appliesTo: string;
      discount: DiscountInput;
    }
  | { kind: 'manual'; discount: DiscountInput };

interface VisitSnapshot {
  v: 1;
  discount: DiscountSnapshot | null;
  tip: TipInput | null;
}

const EMPTY_SNAPSHOT: VisitSnapshot = { v: 1, discount: null, tip: null };

function parseSnapshot(note: string | null): VisitSnapshot {
  if (!note) return { ...EMPTY_SNAPSHOT };
  try {
    const parsed = JSON.parse(note) as Partial<VisitSnapshot>;
    if (parsed && parsed.v === 1) {
      return {
        v: 1,
        discount: (parsed.discount as DiscountSnapshot | null) ?? null,
        tip: (parsed.tip as TipInput | null) ?? null,
      };
    }
  } catch {
    // Plain-text note (no M5 writer creates one): no snapshot terms.
  }
  return { ...EMPTY_SNAPSHOT };
}

function iso(expr: string, alias: string) {
  return sql.raw(
    `to_char(${expr} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as ${alias}`,
  );
}

interface VisitRow {
  id: string;
  appointment_id: string | null;
  client_id: string;
  staff_profile_id: string | null;
  location_id: string | null;
  status: string;
  currency: string;
  discount_code_id: string | null;
  note: string | null;
}

const VISIT_COLUMNS = sql`
  id::text as id, appointment_id::text as appointment_id,
  client_id::text as client_id, staff_profile_id::text as staff_profile_id,
  location_id::text as location_id, status::text as status,
  currency::text as currency, discount_code_id::text as discount_code_id, note
`;

async function loadVisit(
  ctx: TenantContext,
  visitId: string,
  forUpdate: boolean,
): Promise<VisitRow> {
  const rows = (await ctx.db.execute(sql`
    select ${VISIT_COLUMNS}
      from public.visits
     where id = ${visitId} and tenant_id = ${ctx.tenantId}
     ${forUpdate ? sql`limit 1 for update` : sql`limit 1`}
  `)) as unknown as VisitRow[];
  const row = rows[0];
  if (!row)
    throw new BookingError('NOT_FOUND', 'Visit not found in this workspace.');
  return row;
}

interface LineRow {
  id: string;
  kind: string;
  description: string;
  service_id: string | null;
  staff_profile_id: string | null;
  quantity: number;
  amount_text: string;
  tax_rate_bps: number | null;
  position: number;
}

async function loadLineRows(
  ctx: TenantContext,
  visitId: string,
): Promise<LineRow[]> {
  return (await ctx.db.execute(sql`
    select id::text as id, kind, description,
           service_id::text as service_id,
           staff_profile_id::text as staff_profile_id,
           quantity, amount_minor::text as amount_text, tax_rate_bps, position
      from public.visit_lines
     where visit_id = ${visitId} and tenant_id = ${ctx.tenantId}
     order by position asc, id asc
  `)) as unknown as LineRow[];
}

function toLineView(row: LineRow): VisitLineView {
  return {
    id: row.id,
    kind: row.kind,
    label: row.description,
    amountMinor: Number(row.amount_text),
    taxRateBps: row.tax_rate_bps,
    serviceId: row.service_id,
    staffProfileId: row.staff_profile_id,
    quantity: row.quantity,
    position: row.position,
  };
}

interface TaxContextInfo {
  defaultRateBps: number;
  defaultInclusive: boolean;
  inclusiveByBps: Map<number, boolean>;
}

// Ruling 7 fallback (no tax-settings load exists yet to seed it): insert
// the 0% exclusive default only when the tenant has no tax rates at all.
export async function ensureDefaultTaxRate(ctx: TenantContext): Promise<void> {
  await ctx.db.execute(sql`
    insert into public.tax_rates (tenant_id, name, rate_bps, is_inclusive, is_default)
    select ${ctx.tenantId}, 'Default tax', 0, false, true
     where not exists (
       select 1 from public.tax_rates where tenant_id = ${ctx.tenantId}
     )
  `);
}

async function loadTaxContext(ctx: TenantContext): Promise<TaxContextInfo> {
  const rows = (await ctx.db.execute(sql`
    select rate_bps, is_inclusive, is_default
      from public.tax_rates
     where tenant_id = ${ctx.tenantId} and archived_at is null
     order by is_default desc, created_at asc
  `)) as unknown as Array<{
    rate_bps: number;
    is_inclusive: boolean;
    is_default: boolean;
  }>;
  const fallback = rows.find((row) => row.is_default) ?? null;
  const inclusiveByBps = new Map<number, boolean>();
  // Default row wins its bps slot (rates are phase-11 CRUD; duplicate bps
  // with different modes is not yet representable in the UI).
  for (const row of [...rows].reverse()) {
    inclusiveByBps.set(row.rate_bps, row.is_inclusive);
  }
  return {
    defaultRateBps: fallback?.rate_bps ?? 0,
    defaultInclusive: fallback?.is_inclusive ?? false,
    inclusiveByBps,
  };
}

async function loadDefaultRateBps(ctx: TenantContext): Promise<number | null> {
  const rows = (await ctx.db.execute(sql`
    select rate_bps from public.tax_rates
     where tenant_id = ${ctx.tenantId} and archived_at is null and is_default
     order by created_at asc limit 1
  `)) as unknown as Array<{ rate_bps: number }>;
  return rows[0]?.rate_bps ?? null;
}

interface ComputedVisit {
  totals: VisitTotals;
  triggerSubtotalMinor: number;
  depositAppliedMinor: number;
}

function computeForLines(
  lines: LineRow[],
  snapshot: VisitSnapshot,
  tax: TaxContextInfo,
): ComputedVisit {
  const discount = snapshot.discount?.discount ?? null;
  const eligibleKinds =
    snapshot.discount?.kind === 'code' &&
    snapshot.discount.appliesTo === 'services'
      ? ['service']
      : undefined;
  const totals = computeVisitTotals({
    lines: lines.map((line) => {
      const amountMinor = Number(line.amount_text);
      const taxRateBps = line.tax_rate_bps ?? undefined;
      const taxInclusive =
        line.tax_rate_bps === null
          ? tax.defaultInclusive
          : tax.inclusiveByBps.get(line.tax_rate_bps);
      return { kind: line.kind, amountMinor, taxRateBps, taxInclusive };
    }),
    discount,
    discountEligibleKinds: eligibleKinds,
    tip: snapshot.tip,
    tipOnTotal: TIP_ON_TOTAL,
    defaultTaxRateBps: tax.defaultRateBps,
    taxInclusive: tax.defaultInclusive,
  });
  let triggerSubtotalMinor = 0;
  let depositAppliedMinor = 0;
  for (const line of lines) {
    const amountMinor = Number(line.amount_text);
    if (line.kind === 'deposit_applied') {
      depositAppliedMinor += -amountMinor;
    } else if (line.kind !== 'discount') {
      triggerSubtotalMinor += amountMinor;
    }
  }
  return { totals, triggerSubtotalMinor, depositAppliedMinor };
}

async function persistVisitTotals(
  ctx: TenantContext,
  visitId: string,
  computed: ComputedVisit,
  snapshot: VisitSnapshot,
  discountCodeId: string | null,
): Promise<void> {
  await ctx.db.execute(sql`
    update public.visits
       set subtotal_minor = ${computed.triggerSubtotalMinor},
           discount_minor = ${computed.totals.discountMinor},
           tax_minor = ${computed.totals.taxMinor},
           tip_minor = ${computed.totals.tipMinor},
           total_minor = ${computed.totals.totalMinor},
           discount_code_id = ${discountCodeId},
           note = ${JSON.stringify(snapshot)}
     where id = ${visitId} and tenant_id = ${ctx.tenantId}
  `);
}

async function recomputeAndPersist(
  ctx: TenantContext,
  visit: VisitRow,
  snapshotOverride?: VisitSnapshot,
): Promise<ComputedVisit> {
  const lines = await loadLineRows(ctx, visit.id);
  const snapshot = snapshotOverride ?? parseSnapshot(visit.note);
  const computed = computeForLines(lines, snapshot, await loadTaxContext(ctx));
  if (computed.totals.totalMinor < 0) {
    throw new BookingError(
      'VALIDATION',
      'The deposit applied exceeds the visit total.',
    );
  }
  await persistVisitTotals(
    ctx,
    visit.id,
    computed,
    snapshot,
    snapshot.discount?.kind === 'code' ? snapshot.discount.codeId : null,
  );
  return computed;
}

function validateLineInput(line: VisitLineInput): void {
  if (!MANUAL_LINE_KINDS.has(line.kind)) {
    throw new BookingError(
      'VALIDATION',
      `Line kind ${line.kind} cannot be added manually.`,
    );
  }
  if (!line.label?.trim()) {
    throw new BookingError('VALIDATION', 'A line description is required.');
  }
  if (
    !Number.isInteger(line.amountMinor) ||
    line.amountMinor < 0 ||
    line.amountMinor > MAX_MINOR
  ) {
    throw new BookingError('VALIDATION', 'Enter a valid amount for the line.');
  }
  if (
    line.taxRateBps !== undefined &&
    line.taxRateBps !== null &&
    (!Number.isInteger(line.taxRateBps) ||
      line.taxRateBps < 0 ||
      line.taxRateBps > 10000)
  ) {
    throw new BookingError('VALIDATION', 'Enter a valid tax rate.');
  }
}

function validateDiscountInput(discount: DiscountInput): void {
  if (discount.kind === 'percent') {
    if (
      !Number.isInteger(discount.bps) ||
      discount.bps < 0 ||
      discount.bps > 10000
    ) {
      throw new BookingError(
        'VALIDATION',
        'Enter a discount percent between 0 and 100.',
      );
    }
  } else if (
    !Number.isInteger(discount.amountMinor) ||
    discount.amountMinor < 0 ||
    discount.amountMinor > MAX_MINOR
  ) {
    throw new BookingError('VALIDATION', 'Enter a valid discount amount.');
  }
}

function validateTipInput(tip: TipInput): void {
  validateDiscountInput(tip);
}

interface DepositPaymentRow {
  id: string;
  net_text: string;
}

// Earliest still-credited deposit/prepayment for the appointment. The
// amount is the payment row's own net (amount - refunded), never a
// recomputed price share (money-08).
async function findDepositPayment(
  ctx: TenantContext,
  appointmentId: string,
): Promise<{ paymentId: string; netMinor: number } | null> {
  const rows = (await ctx.db.execute(sql`
    select id::text as id,
           (amount_minor - refunded_amount_minor)::text as net_text
      from public.payments
     where tenant_id = ${ctx.tenantId} and appointment_id = ${appointmentId}
       and kind in ('deposit', 'prepayment') and status = 'succeeded'
     order by succeeded_at asc nulls last, created_at asc, id asc
     limit 1
  `)) as unknown as DepositPaymentRow[];
  const row = rows[0];
  if (!row) return null;
  const netMinor = Number(row.net_text);
  return netMinor > 0 ? { paymentId: row.id, netMinor } : null;
}

// Insert the system deposit_applied line once (existing line = applied).
async function ensureDepositLine(
  ctx: TenantContext,
  visit: VisitRow,
  lines: LineRow[],
): Promise<boolean> {
  if (!visit.appointment_id || visit.status !== 'open') return false;
  if (lines.some((line) => line.kind === 'deposit_applied')) return false;
  const deposit = await findDepositPayment(ctx, visit.appointment_id);
  if (!deposit) return false;
  const position =
    lines.reduce((max, line) => Math.max(max, line.position), -1) + 1;
  await ctx.db.execute(sql`
    insert into public.visit_lines (
      tenant_id, visit_id, kind, description, quantity, unit_price_minor,
      amount_minor, tax_rate_bps, position
    ) values (
      ${ctx.tenantId}, ${visit.id}, 'deposit_applied', 'Deposit applied', 1, 0,
      ${-deposit.netMinor}, null, ${position}
    )
  `);
  return true;
}

async function insertLine(
  ctx: TenantContext,
  visitId: string,
  position: number,
  kind: string,
  label: string,
  amountMinor: number,
  taxRateBps: number | null,
  extra: { serviceId?: string | null; staffProfileId?: string | null } = {},
): Promise<string> {
  const rows = (await ctx.db.execute(sql`
    insert into public.visit_lines (
      tenant_id, visit_id, kind, description, service_id, staff_profile_id,
      quantity, unit_price_minor, amount_minor, tax_rate_bps, position
    ) values (
      ${ctx.tenantId}, ${visitId}, ${kind}, ${label},
      ${extra.serviceId ?? null}, ${extra.staffProfileId ?? null},
      1, ${amountMinor >= 0 ? amountMinor : 0}, ${amountMinor}, ${taxRateBps}, ${position}
    )
    returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  const id = rows[0]?.id;
  if (!id) throw new Error('insertLine: no row returned');
  return id;
}

function assertOpen(visit: VisitRow): void {
  if (visit.status !== 'open') {
    throw new BookingError('CONFLICT', 'This visit is already finalised.');
  }
}

async function tenantRow(
  ctx: TenantContext,
): Promise<{ slug: string; currency: string; timezone: string }> {
  const rows = (await ctx.db.execute(sql`
    select slug::text as slug, currency::text as currency, timezone
      from public.tenants where id = ${ctx.tenantId} limit 1
  `)) as unknown as Array<{ slug: string; currency: string; timezone: string }>;
  const row = rows[0];
  if (!row) throw new BookingError('NOT_FOUND', 'Workspace not found.');
  return row;
}

export async function openVisitForAppointment(
  ctx: TenantContext,
  appointmentId: string,
): Promise<{ visitId: string; created: boolean }> {
  // Appointment row lock first serializes concurrent opens (the unique
  // appointment_id is the backstop, the lock keeps seed lines single).
  const apptRows = (await ctx.db.execute(sql`
    select client_id::text as client_id, location_id::text as location_id,
           staff_profile_id::text as staff_profile_id,
           service_id::text as service_id, service_name,
           service_price_minor::text as price_text,
           addons_total_minor::text as addons_text, status::text as status
      from public.appointments
     where id = ${appointmentId} and tenant_id = ${ctx.tenantId}
     limit 1 for update
  `)) as unknown as Array<{
    client_id: string;
    location_id: string;
    staff_profile_id: string | null;
    service_id: string;
    service_name: string;
    price_text: string;
    addons_text: string;
    status: string;
  }>;
  const appt = apptRows[0];
  if (!appt)
    throw new BookingError(
      'NOT_FOUND',
      'Appointment not found in this workspace.',
    );
  if (!['confirmed', 'in_progress', 'completed'].includes(appt.status)) {
    throw new BookingError(
      'CONFLICT',
      'Checkout opens once the appointment is confirmed.',
    );
  }

  const existing = (await ctx.db.execute(sql`
    select ${VISIT_COLUMNS} from public.visits
     where appointment_id = ${appointmentId} and tenant_id = ${ctx.tenantId}
     limit 1
  `)) as unknown as VisitRow[];
  if (existing[0]) {
    const visit = existing[0];
    if (visit.status === 'open') {
      const fresh = await loadVisit(ctx, visit.id, true);
      const lines = await loadLineRows(ctx, visit.id);
      if (await ensureDepositLine(ctx, fresh, lines)) {
        await recomputeAndPersist(ctx, fresh);
      }
    }
    return { visitId: visit.id, created: false };
  }

  await ensureDefaultTaxRate(ctx);
  const defaultBps = await loadDefaultRateBps(ctx);
  const tenant = await tenantRow(ctx);
  const inserted = (await ctx.db.execute(sql`
    insert into public.visits (
      tenant_id, appointment_id, client_id, staff_profile_id, location_id,
      status, currency, note, created_by
    ) values (
      ${ctx.tenantId}, ${appointmentId}, ${appt.client_id}, ${appt.staff_profile_id},
      ${appt.location_id}, 'open', ${tenant.currency.trim()},
      ${JSON.stringify(EMPTY_SNAPSHOT)}, ${ctx.memberId ?? null}
    )
    returning ${VISIT_COLUMNS}
  `)) as unknown as VisitRow[];
  const visit = inserted[0];
  if (!visit)
    throw new Error('openVisitForAppointment: insert returned no row');

  const priceMinor = Number(appt.price_text);
  await insertLine(
    ctx,
    visit.id,
    0,
    'service',
    appt.service_name,
    priceMinor,
    defaultBps,
    {
      serviceId: appt.service_id,
      staffProfileId: appt.staff_profile_id,
    },
  );
  const addonsMinor = Number(appt.addons_text);
  let nextPosition = 1;
  if (addonsMinor > 0) {
    await insertLine(
      ctx,
      visit.id,
      nextPosition,
      'addon',
      'Add-ons',
      addonsMinor,
      defaultBps,
    );
    nextPosition += 1;
  }
  const lines = await loadLineRows(ctx, visit.id);
  await ensureDepositLine(ctx, visit, lines);
  await recomputeAndPersist(ctx, visit);
  return { visitId: visit.id, created: true };
}

export async function openWalkInVisit(
  ctx: TenantContext,
  input: {
    clientId: string;
    locationId?: string | null;
    lines: VisitLineInput[];
  },
): Promise<{ visitId: string }> {
  for (const line of input.lines) validateLineInput(line);
  const clientRows = (await ctx.db.execute(sql`
    select id::text as id from public.clients
     where id = ${input.clientId} and tenant_id = ${ctx.tenantId} limit 1
  `)) as unknown as Array<{ id: string }>;
  if (!clientRows[0])
    throw new BookingError('NOT_FOUND', 'Client not found in this workspace.');
  if (input.locationId) {
    const locRows = (await ctx.db.execute(sql`
      select id::text as id from public.locations
       where id = ${input.locationId} and tenant_id = ${ctx.tenantId} limit 1
    `)) as unknown as Array<{ id: string }>;
    if (!locRows[0])
      throw new BookingError(
        'NOT_FOUND',
        'Location not found in this workspace.',
      );
  }

  await ensureDefaultTaxRate(ctx);
  const defaultBps = await loadDefaultRateBps(ctx);
  const tenant = await tenantRow(ctx);
  const inserted = (await ctx.db.execute(sql`
    insert into public.visits (
      tenant_id, appointment_id, client_id, staff_profile_id, location_id,
      status, currency, note, created_by
    ) values (
      ${ctx.tenantId}, null, ${input.clientId}, null, ${input.locationId ?? null},
      'open', ${tenant.currency.trim()}, ${JSON.stringify(EMPTY_SNAPSHOT)},
      ${ctx.memberId ?? null}
    )
    returning ${VISIT_COLUMNS}
  `)) as unknown as VisitRow[];
  const visit = inserted[0];
  if (!visit) throw new Error('openWalkInVisit: insert returned no row');

  let position = 0;
  for (const line of input.lines) {
    await insertLine(
      ctx,
      visit.id,
      position,
      line.kind,
      line.label.trim(),
      line.amountMinor,
      line.taxRateBps ?? defaultBps,
    );
    position += 1;
  }
  await recomputeAndPersist(ctx, visit);
  return { visitId: visit.id };
}

export async function listVisitLines(
  ctx: TenantContext,
  visitId: string,
): Promise<VisitLineView[]> {
  await loadVisit(ctx, visitId, false);
  return (await loadLineRows(ctx, visitId)).map(toLineView);
}

export async function addVisitLine(
  ctx: TenantContext,
  visitId: string,
  line: VisitLineInput,
): Promise<{ lineId: string }> {
  validateLineInput(line);
  const visit = await loadVisit(ctx, visitId, true);
  assertOpen(visit);
  const lines = await loadLineRows(ctx, visitId);
  const position =
    lines.reduce((max, row) => Math.max(max, row.position), -1) + 1;
  const taxRateBps = line.taxRateBps ?? (await loadDefaultRateBps(ctx));
  const lineId = await insertLine(
    ctx,
    visitId,
    position,
    line.kind,
    line.label.trim(),
    line.amountMinor,
    taxRateBps,
  );
  await recomputeAndPersist(ctx, visit);
  return { lineId };
}

export async function removeVisitLine(
  ctx: TenantContext,
  visitId: string,
  lineId: string,
): Promise<void> {
  const visit = await loadVisit(ctx, visitId, true);
  assertOpen(visit);
  const lines = await loadLineRows(ctx, visitId);
  const line = lines.find((row) => row.id === lineId);
  if (!line)
    throw new BookingError('NOT_FOUND', 'Line not found on this visit.');
  if (line.kind === 'deposit_applied') {
    throw new BookingError(
      'CONFLICT',
      'The deposit_applied line cannot be removed.',
    );
  }
  await ctx.db.execute(sql`
    delete from public.visit_lines
     where id = ${lineId} and visit_id = ${visitId} and tenant_id = ${ctx.tenantId}
  `);
  await recomputeAndPersist(ctx, visit);
}

interface DiscountCodeRow {
  id: string;
  code: string;
  kind: string;
  value_bps: number | null;
  value_minor_text: string | null;
  applies_to: string;
  min_subtotal_minor_text: string | null;
  max_redemptions: number | null;
  times_redeemed: number;
  valid_from: string | null;
  valid_until: string | null;
  is_active: boolean;
  db_now: string;
}

const CODE_COLUMNS = sql`
  id::text as id, code::text as code, kind::text as kind, value_bps,
  value_minor::text as value_minor_text, applies_to, min_subtotal_minor::text as min_subtotal_minor_text,
  max_redemptions, times_redeemed,
  ${iso('valid_from', 'valid_from')}, ${iso('valid_until', 'valid_until')},
  is_active, ${iso('now()', 'db_now')}
`;

function assertCodeUsable(row: DiscountCodeRow): void {
  if (!row.is_active)
    throw new BookingError('VALIDATION', 'This discount code is not active.');
  if (row.valid_from !== null && row.valid_from > row.db_now) {
    throw new BookingError(
      'VALIDATION',
      'This discount code is not valid yet.',
    );
  }
  if (row.valid_until !== null && row.valid_until <= row.db_now) {
    throw new BookingError('VALIDATION', 'This discount code has expired.');
  }
  if (
    row.max_redemptions !== null &&
    row.times_redeemed >= row.max_redemptions
  ) {
    throw new BookingError(
      'VALIDATION',
      'This discount code has reached its redemption limit.',
    );
  }
}

function eligibleBaseMinor(lines: LineRow[], appliesTo: string): number {
  let baseMinor = 0;
  for (const line of lines) {
    const amountMinor = Number(line.amount_text);
    if (amountMinor <= 0 || line.kind === 'deposit_applied') continue;
    if (appliesTo === 'services' && line.kind !== 'service') continue;
    baseMinor += amountMinor;
  }
  return baseMinor;
}

async function countPriorFinalisedVisits(
  ctx: TenantContext,
  clientId: string,
  excludeVisitId: string,
): Promise<number> {
  const rows = (await ctx.db.execute(sql`
    select count(*)::int as n from public.visits
     where tenant_id = ${ctx.tenantId} and client_id = ${clientId}
       and id <> ${excludeVisitId}
       and status in ('finalised', 'refunded', 'partially_refunded')
  `)) as unknown as Array<{ n: number }>;
  return rows[0]?.n ?? 0;
}

export async function setVisitDiscount(
  ctx: TenantContext,
  visitId: string,
  discount:
    | { kind: 'code'; code: string }
    | { kind: 'manual'; discount: DiscountInput }
    | null,
): Promise<{ discountMinor: number }> {
  const visit = await loadVisit(ctx, visitId, true);
  assertOpen(visit);
  const snapshot = parseSnapshot(visit.note);

  if (discount === null) {
    snapshot.discount = null;
    const lines = await loadLineRows(ctx, visitId);
    const computed = computeForLines(
      lines,
      snapshot,
      await loadTaxContext(ctx),
    );
    await persistVisitTotals(ctx, visitId, computed, snapshot, null);
    return { discountMinor: computed.totals.discountMinor };
  }

  if (discount.kind === 'manual') {
    validateDiscountInput(discount.discount);
    snapshot.discount = { kind: 'manual', discount: discount.discount };
  } else {
    const code = discount.code.trim();
    if (!code) throw new BookingError('VALIDATION', 'Enter a discount code.');
    const rows = (await ctx.db.execute(sql`
      select ${CODE_COLUMNS} from public.discount_codes
       where tenant_id = ${ctx.tenantId} and code = ${code} limit 1
    `)) as unknown as DiscountCodeRow[];
    const row = rows[0];
    if (!row)
      throw new BookingError('VALIDATION', 'This discount code was not found.');
    assertCodeUsable(row);
    const lines = await loadLineRows(ctx, visitId);
    if (
      row.min_subtotal_minor_text !== null &&
      eligibleBaseMinor(lines, row.applies_to) <
        Number(row.min_subtotal_minor_text)
    ) {
      throw new BookingError(
        'VALIDATION',
        'This code needs a higher subtotal.',
      );
    }
    if (
      row.applies_to === 'first_visit' &&
      (await countPriorFinalisedVisits(ctx, visit.client_id, visitId)) > 0
    ) {
      throw new BookingError(
        'VALIDATION',
        'This code is for a first visit only.',
      );
    }
    const snapDiscount: DiscountInput =
      row.kind === 'percent'
        ? { kind: 'percent', bps: row.value_bps ?? 0 }
        : {
            kind: 'fixed',
            amountMinor:
              row.value_minor_text !== null ? Number(row.value_minor_text) : 0,
          };
    snapshot.discount = {
      kind: 'code',
      codeId: row.id,
      code: row.code,
      appliesTo: row.applies_to,
      discount: snapDiscount,
    };
  }

  const computed = await recomputeAndPersist(ctx, visit, snapshot);
  return { discountMinor: computed.totals.discountMinor };
}

export async function setVisitTip(
  ctx: TenantContext,
  visitId: string,
  tip: TipInput | null,
): Promise<void> {
  if (tip !== null) validateTipInput(tip);
  const visit = await loadVisit(ctx, visitId, true);
  assertOpen(visit);
  const snapshot = parseSnapshot(visit.note);
  snapshot.tip = tip;
  const lines = await loadLineRows(ctx, visitId);
  const computed = computeForLines(lines, snapshot, await loadTaxContext(ctx));
  if (computed.totals.totalMinor < 0) {
    throw new BookingError(
      'VALIDATION',
      'The deposit applied exceeds the visit total.',
    );
  }
  await persistVisitTotals(
    ctx,
    visitId,
    computed,
    snapshot,
    snapshot.discount?.kind === 'code' ? snapshot.discount.codeId : null,
  );
}

function referenceFromMetadata(value: unknown): string | null {
  let parsed: unknown = value;
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed) as unknown;
    } catch {
      return null;
    }
  }
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const ref = (parsed as { reference?: unknown }).reference;
    return typeof ref === 'string' && ref !== '' ? ref : null;
  }
  return null;
}

async function loadVisitPayments(
  ctx: TenantContext,
  visitId: string,
): Promise<VisitPaymentView[]> {
  const rows = (await ctx.db.execute(sql`
    select id::text as id, kind::text as kind, method::text as method,
           provider::text as provider, status::text as status,
           amount_minor::text as amount_text,
           refunded_amount_minor::text as refunded_text,
           provider_payment_intent_id, metadata
      from public.payments
     where visit_id = ${visitId} and tenant_id = ${ctx.tenantId}
     order by created_at asc, id asc
  `)) as unknown as Array<{
    id: string;
    kind: string;
    method: string;
    provider: string;
    status: string;
    amount_text: string;
    refunded_text: string;
    provider_payment_intent_id: string | null;
    metadata: unknown;
  }>;
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    method: row.method,
    provider: row.provider,
    status: row.status,
    amountMinor: Number(row.amount_text),
    refundedAmountMinor: Number(row.refunded_text),
    providerPaymentIntentId: row.provider_payment_intent_id,
    reference: referenceFromMetadata(row.metadata),
  }));
}

export async function getVisitTotals(
  ctx: TenantContext,
  visitId: string,
): Promise<
  VisitTotals & {
    lines: VisitLineView[];
    payments: VisitPaymentView[];
    depositAppliedMinor: number;
  }
> {
  const visit = await loadVisit(ctx, visitId, true);
  let lines = await loadLineRows(ctx, visitId);
  if (visit.status === 'open' && (await ensureDepositLine(ctx, visit, lines))) {
    await recomputeAndPersist(ctx, visit);
    lines = await loadLineRows(ctx, visitId);
  }
  const snapshot = parseSnapshot(visit.note);
  const computed = computeForLines(lines, snapshot, await loadTaxContext(ctx));
  return {
    ...computed.totals,
    depositAppliedMinor: computed.depositAppliedMinor,
    lines: lines.map(toLineView),
    payments: await loadVisitPayments(ctx, visitId),
  };
}

export async function prepareVisitCardPayment(
  ctx: TenantContext,
  input: {
    visitId: string;
    amountMinor: number;
    stripe: StripePort;
    paymentMethodId?: string | null;
    customerId?: string | null;
  },
): Promise<{
  paymentIntentId: string;
  clientSecret: string | null;
  amountMinor: number;
  currency: string;
}> {
  if (
    !Number.isInteger(input.amountMinor) ||
    input.amountMinor <= 0 ||
    input.amountMinor > MAX_MINOR
  ) {
    throw new BookingError('VALIDATION', 'Enter a valid card amount.');
  }
  const visit = await loadVisit(ctx, input.visitId, false);
  assertOpen(visit);
  const currency = visit.currency.trim().toUpperCase();

  let customerId = input.customerId ?? undefined;
  let paymentMethodId = input.paymentMethodId ?? undefined;
  let offSession = false;
  if (paymentMethodId) {
    const rows = (await ctx.db.execute(sql`
      select provider_customer_id from public.saved_payment_methods
       where tenant_id = ${ctx.tenantId} and client_id = ${visit.client_id}
         and provider_payment_method_id = ${paymentMethodId} and deleted_at is null
       limit 1
    `)) as unknown as Array<{ provider_customer_id: string }>;
    const saved = rows[0];
    if (!saved)
      throw new BookingError(
        'VALIDATION',
        'This saved card was not found for the client.',
      );
    customerId = saved.provider_customer_id;
    offSession = true;
  }

  const intent = await input.stripe.createPaymentIntent({
    amountMinor: input.amountMinor,
    currency,
    customerId,
    paymentMethodId,
    offSession: offSession || undefined,
    metadata: { tenant_id: ctx.tenantId, visit_id: input.visitId },
  });
  if (intent.amountMinor !== input.amountMinor) {
    throw new BookingError(
      'CONFLICT',
      'The payment provider returned a different amount.',
    );
  }
  return {
    paymentIntentId: intent.id,
    clientSecret: intent.clientSecret,
    amountMinor: intent.amountMinor,
    currency: intent.currency.toUpperCase(),
  };
}

export function invoicePrefixForSlug(slug: string): string {
  const cleaned = slug
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 4);
  return cleaned === '' ? 'BOOK' : cleaned;
}

export async function finaliseVisit(
  ctx: TenantContext,
  input: {
    visitId: string;
    clientTotalMinor: number;
    payments: FinalisePaymentInput[];
    stripe: StripePort;
  },
): Promise<{
  visitId: string;
  invoiceId: string;
  invoiceNumber: string;
  totalMinor: number;
}> {
  const visit = await loadVisit(ctx, input.visitId, true);
  assertOpen(visit);
  const tenant = await tenantRow(ctx);
  const currency = tenant.currency.trim().toUpperCase();

  // Deposit line from the succeeded payment row, once (seed may lag a
  // deposit paid after the visit opened; a mismatch throw below rolls
  // this insert back with the rest of the transaction).
  let lines = await loadLineRows(ctx, visit.id);
  await ensureDepositLine(ctx, visit, lines);
  lines = await loadLineRows(ctx, visit.id);

  const snapshot = parseSnapshot(visit.note);
  const computed = computeForLines(lines, snapshot, await loadTaxContext(ctx));
  const { totals } = computed;
  if (totals.totalMinor < 0) {
    throw new BookingError(
      'VALIDATION',
      'The deposit applied exceeds the visit total.',
    );
  }
  if (input.clientTotalMinor !== totals.totalMinor) {
    throw new VisitTotalMismatchError(totals);
  }

  // Now-payments must sum to the money total: the deposit line is
  // already inside totals (negative line in subtotalMinor), so adding
  // depositApplied again would double-count it (S09 Amount due).
  let paymentsSumMinor = 0;
  const seenIntents = new Set<string>();
  const intentPaymentMethods = new Map<string, string | null>();
  for (const payment of input.payments) {
    if (
      !Number.isInteger(payment.amountMinor) ||
      payment.amountMinor <= 0 ||
      payment.amountMinor > MAX_MINOR
    ) {
      throw new BookingError('VALIDATION', 'Enter a valid payment amount.');
    }
    paymentsSumMinor += payment.amountMinor;
    if (payment.method === 'card') {
      const intentId = payment.providerPaymentIntentId?.trim();
      if (!intentId) {
        throw new BookingError(
          'VALIDATION',
          'A card payment needs its payment reference.',
        );
      }
      if (seenIntents.has(intentId)) {
        throw new BookingError(
          'VALIDATION',
          'The same card payment was entered twice.',
        );
      }
      seenIntents.add(intentId);
      const intent = await input.stripe.retrievePaymentIntent(intentId);
      if (intent.status !== 'succeeded') {
        throw new BookingError(
          'CONFLICT',
          'The card payment has not completed.',
        );
      }
      if (
        intent.amountMinor !== payment.amountMinor ||
        intent.currency.toUpperCase() !== currency
      ) {
        throw new BookingError(
          'CONFLICT',
          'The card payment amount does not match this visit.',
        );
      }
      intentPaymentMethods.set(intentId, intent.paymentMethodId);
    }
  }
  if (paymentsSumMinor > totals.totalMinor) {
    throw new BookingError('VALIDATION', 'A payment exceeds the amount due.');
  }
  if (paymentsSumMinor !== totals.totalMinor) {
    throw new BookingError(
      'VALIDATION',
      'Payments must cover the amount due exactly.',
    );
  }

  // Invoice sequence under row lock (per tenant-year, gap-free inside
  // this transaction: an abort before commit allocates nothing persisted).
  const yearRows = (await ctx.db.execute(sql`
    select extract(year from (now() at time zone ${tenant.timezone}))::int as yr
  `)) as unknown as Array<{ yr: number }>;
  const year = yearRows[0]?.yr ?? 0;
  await ctx.db.execute(sql`
    insert into public.invoice_sequences (tenant_id, year, next_value)
    values (${ctx.tenantId}, ${year}, 1)
    on conflict (tenant_id, year) do nothing
  `);
  const seqRows = (await ctx.db.execute(sql`
    select next_value::text as next_text from public.invoice_sequences
     where tenant_id = ${ctx.tenantId} and year = ${year}
     limit 1 for update
  `)) as unknown as Array<{ next_text: string }>;
  const sequenceNumber = Number(seqRows[0]?.next_text ?? '1');
  await ctx.db.execute(sql`
    update public.invoice_sequences set next_value = next_value + 1
     where tenant_id = ${ctx.tenantId} and year = ${year}
  `);
  const invoiceNumber = `${invoicePrefixForSlug(tenant.slug)}-${year}-${String(sequenceNumber).padStart(5, '0')}`;

  // Discount redemption counted HERE under lock (visit -> sequence ->
  // code row), re-validating terms the snapshot cannot drift from.
  if (snapshot.discount?.kind === 'code') {
    const codeRows = (await ctx.db.execute(sql`
      select ${CODE_COLUMNS} from public.discount_codes
       where id = ${snapshot.discount.codeId} and tenant_id = ${ctx.tenantId}
       limit 1 for update
    `)) as unknown as DiscountCodeRow[];
    const codeRow = codeRows[0];
    if (!codeRow)
      throw new BookingError(
        'CONFLICT',
        'This discount code is no longer available.',
      );
    assertCodeUsable(codeRow);
    if (
      snapshot.discount.appliesTo === 'first_visit' &&
      (await countPriorFinalisedVisits(ctx, visit.client_id, visit.id)) > 0
    ) {
      throw new BookingError(
        'CONFLICT',
        'This code is for a first visit only.',
      );
    }
    await ctx.db.execute(sql`
      update public.discount_codes set times_redeemed = times_redeemed + 1
       where id = ${codeRow.id} and tenant_id = ${ctx.tenantId}
    `);
  }

  const invoiceRows = (await ctx.db.execute(sql`
    insert into public.invoices (tenant_id, visit_id, sequence_number, invoice_number, snapshot)
    values (
      ${ctx.tenantId}, ${visit.id}, ${sequenceNumber}, ${invoiceNumber},
      ${JSON.stringify({
        visitId: visit.id,
        clientId: visit.client_id,
        appointmentId: visit.appointment_id,
        currency,
        totals: {
          ...totals,
          depositAppliedMinor: computed.depositAppliedMinor,
        },
        discount: snapshot.discount,
        tip: snapshot.tip,
        lines: lines.map(toLineView),
        payments: input.payments,
      })}::jsonb
    )
    returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  const invoiceId = invoiceRows[0]?.id;
  if (!invoiceId)
    throw new Error('finaliseVisit: invoice insert returned no row');

  for (const payment of input.payments) {
    const intentId = payment.providerPaymentIntentId?.trim() ?? null;
    const paymentMethodId =
      payment.method === 'card' && intentId
        ? (intentPaymentMethods.get(intentId) ?? null)
        : null;
    await ctx.db.execute(sql`
      insert into public.payments (
        tenant_id, client_id, appointment_id, visit_id, kind, status, method,
        provider, amount_minor, currency, provider_payment_intent_id,
        provider_payment_method_id, metadata, recorded_by, succeeded_at
      ) values (
        ${ctx.tenantId}, ${visit.client_id}, ${visit.appointment_id}, ${visit.id},
        'balance', 'succeeded', ${payment.method},
        ${payment.method === 'card' ? 'stripe' : 'manual'},
        ${payment.amountMinor}, ${currency}, ${intentId}, ${paymentMethodId},
        ${JSON.stringify(payment.reference?.trim() ? { reference: payment.reference.trim() } : {})}::jsonb,
        ${payment.method === 'card' ? null : (ctx.memberId ?? null)}, now()
      )
    `);
  }

  if (visit.appointment_id) {
    const deposit = await findDepositPayment(ctx, visit.appointment_id);
    if (deposit) {
      await ctx.db.execute(sql`
        update public.payments set visit_id = ${visit.id}
         where id = ${deposit.paymentId} and tenant_id = ${ctx.tenantId}
      `);
    }
  }

  await ctx.db.execute(sql`
    update public.visits
       set status = 'finalised', finalised_at = now(),
           subtotal_minor = ${computed.triggerSubtotalMinor},
           discount_minor = ${totals.discountMinor},
           tax_minor = ${totals.taxMinor},
           tip_minor = ${totals.tipMinor},
           total_minor = ${totals.totalMinor}
     where id = ${visit.id} and tenant_id = ${ctx.tenantId}
  `);

  if (visit.appointment_id) {
    const apptRows = (await ctx.db.execute(sql`
      select status::text as status from public.appointments
       where id = ${visit.appointment_id} and tenant_id = ${ctx.tenantId} limit 1
    `)) as unknown as Array<{ status: string }>;
    const apptStatus = apptRows[0]?.status;
    if (apptStatus === 'confirmed' || apptStatus === 'in_progress') {
      try {
        await transitionAppointment(ctx, {
          appointmentId: visit.appointment_id,
          to: 'completed',
          actor: {
            kind: 'member',
            memberId: ctx.memberId ?? null,
            role: ctx.role ?? null,
          },
        });
      } catch (error) {
        if (error instanceof TransitionRefusedError) {
          throw new BookingError(
            'CONFLICT',
            'This appointment cannot be completed yet.',
          );
        }
        throw error;
      }
    }
  }

  await emitOutbox(ctx.db, {
    tenantId: ctx.tenantId,
    type: 'visit.finalised',
    aggregateId: visit.id,
    payload: {
      visitId: visit.id,
      invoiceId,
      invoiceNumber,
      totalMinor: totals.totalMinor,
      appointmentId: visit.appointment_id,
      clientId: visit.client_id,
    },
  });

  return {
    visitId: visit.id,
    invoiceId,
    invoiceNumber,
    totalMinor: totals.totalMinor,
  };
}
