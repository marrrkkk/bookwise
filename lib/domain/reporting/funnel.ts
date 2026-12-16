import { sql } from 'drizzle-orm';
import type { Tx } from '../tenancy/context';
import {
  bpsOf,
  loadTenantMeta,
  num,
  rangeInclusiveDays,
  toExclusiveISO,
  type ReportDbContext,
  type ReportRange,
} from './shared';

// Booking funnel (Phase 10 Ruling 1; §3.4, M17/M18): events land in
// booking_funnel_events (0043, R1) from the booking page render,
// step transitions (client beacon), hold creation, and submit
// success. NO PII/free text — kind + ids + session key only. Emitters
// swallow failures at the call site (analytics must never break a
// booking); this module itself throws on an unknown kind so a typo'd
// call site fails loudly in tests instead of silently dropping.

export const FUNNEL_KINDS = [
  'page_viewed',
  'service_selected',
  'staff_selected',
  'date_selected',
  'slot_selected',
  'slot_lost',
  'details_started',
  'booking_submitted',
  'booking_confirmed',
  'booking_failed',
] as const;

export type FunnelKind = (typeof FUNNEL_KINDS)[number];

const FUNNEL_KIND_SET: ReadonlySet<string> = new Set(FUNNEL_KINDS);

// Kinds the public client beacon may emit (server-owned kinds stay
// server-only: slot/booking outcomes are known only server-side).
export const CLIENT_FUNNEL_KINDS = [
  'page_viewed',
  'service_selected',
  'staff_selected',
  'date_selected',
  'details_started',
] as const;

export type ClientFunnelKind = (typeof CLIENT_FUNNEL_KINDS)[number];

// Privileged/public executor shape (booking context): tenant pinned by
// the caller, never taken from the event payload.
export interface FunnelContext {
  tenantId: string;
  db: Tx;
}

export interface FunnelEventInput {
  kind: FunnelKind;
  appointmentId?: string | null;
  serviceId?: string | null;
  sessionKey: string;
}

export async function emitFunnelEvent(
  ctx: FunnelContext,
  event: FunnelEventInput,
): Promise<void> {
  if (!FUNNEL_KIND_SET.has(event.kind)) {
    throw new RangeError(`unknown funnel kind: ${event.kind}`);
  }
  await ctx.db.execute(sql`
    insert into public.booking_funnel_events (
      tenant_id, kind, appointment_id, service_id, session_key
    ) values (
      ${ctx.tenantId}, ${event.kind}, ${event.appointmentId ?? null},
      ${event.serviceId ?? null}, ${event.sessionKey}
    )
  `);
}

// The ordered steps the funnel screen shows (§3.4). slot_lost /
// booking_failed are side outcomes reported beside the steps;
// booking_submitted sits between details and confirmed for counts
// but the headline conversion is confirmed / viewed (M18).
const FUNNEL_STEPS: Array<{ kind: FunnelKind; label: string }> = [
  { kind: 'page_viewed', label: 'Booking page viewed' },
  { kind: 'service_selected', label: 'Service selected' },
  { kind: 'staff_selected', label: 'Staff selected' },
  { kind: 'date_selected', label: 'Date selected' },
  { kind: 'slot_selected', label: 'Slot selected' },
  { kind: 'details_started', label: 'Details started' },
  { kind: 'booking_submitted', label: 'Booking submitted' },
  { kind: 'booking_confirmed', label: 'Booking confirmed' },
];

export interface FunnelStep {
  kind: FunnelKind;
  label: string;
  count: number;
  // Share of page views, bps.
  shareBps: number;
  // Conversion from the previous step, bps (null on the first step).
  stepConversionBps: number | null;
}

export interface FunnelResult {
  asOfISO: string;
  range: ReportRange;
  timezone: string;
  currency: string;
  steps: FunnelStep[];
  slotLost: number;
  bookingFailed: number;
  // M18: booking_confirmed / page_viewed, bps.
  conversionBps: number;
  interpretation: string;
}

function interpretationFor(steps: FunnelStep[]): string {
  const viewed = steps[0]?.count ?? 0;
  if (viewed <= 0) {
    return 'No booking-page views in this period yet.';
  }
  let largest: { from: FunnelStep; to: FunnelStep; drop: number } | null = null;
  for (let index = 1; index < steps.length; index += 1) {
    const from = steps[index - 1] as FunnelStep;
    const to = steps[index] as FunnelStep;
    const drop = from.count - to.count;
    if (drop > 0 && (!largest || drop > largest.drop)) {
      largest = { from, to, drop };
    }
  }
  if (!largest) {
    return 'Everyone who viewed the booking page went on to confirm.';
  }
  return `Most drop-off is between "${largest.from.label}" and "${largest.to.label}": ${largest.drop} of ${largest.from.count} people did not continue.`;
}

// Counts by kind in the tenant timezone. The events table (Ruling 1)
// has no location column, so a per-location range still counts every
// event for the tenant — documented on the screen, not hidden.
// 0043 revokes booking_funnel_events from the app role (privileged
// only): callers pass a privileged {tenantId, db} context (handlers
// dispatch does this); reads under withTenant would be denied.
export async function getFunnel(
  ctx: ReportDbContext,
  range: ReportRange,
): Promise<FunnelResult> {
  rangeInclusiveDays(range);
  const meta = await loadTenantMeta(ctx);
  const toExcl = toExclusiveISO(range);
  const rows = (await ctx.db.execute(sql`
    select kind::text as kind, count(*)::int as n
      from public.booking_funnel_events
     where tenant_id = ${ctx.tenantId}
       and (created_at at time zone ${meta.timezone})::date >= ${range.fromISO}::date
       and (created_at at time zone ${meta.timezone})::date < ${toExcl}::date
     group by kind
  `)) as unknown as Array<{ kind: string; n: number }>;
  const counts = new Map<string, number>(
    rows.map((row) => [row.kind, num(row.n)]),
  );
  const viewed = counts.get('page_viewed') ?? 0;
  const steps: FunnelStep[] = FUNNEL_STEPS.map((step, index) => {
    const count = counts.get(step.kind) ?? 0;
    const previous =
      index > 0 ? (counts.get(FUNNEL_STEPS[index - 1]?.kind ?? '') ?? 0) : 0;
    return {
      kind: step.kind,
      label: step.label,
      count,
      shareBps: bpsOf(count, viewed),
      stepConversionBps: index === 0 ? null : bpsOf(count, previous),
    };
  });
  return {
    asOfISO: meta.asOfISO,
    range,
    timezone: meta.timezone,
    currency: meta.currency,
    steps,
    slotLost: counts.get('slot_lost') ?? 0,
    bookingFailed: counts.get('booking_failed') ?? 0,
    conversionBps: bpsOf(counts.get('booking_confirmed') ?? 0, viewed),
    interpretation: interpretationFor(steps),
  };
}
