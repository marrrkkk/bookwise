// Prerequisite: run `npm run db:reset` first (migrations through 0043
// applied — booking_funnel_events + MVs land there). Phase 10 R2
// reporting proofs over the real DB: R1 KPI revenue == CSV revenue to
// the minor unit, R2 refund lands in its own period (original gross
// unchanged), R3 renamed service keeps historical snapshot name, R4
// holiday override shrinks available minutes, R5 utilisation minus
// occupancy == buffer minutes, R6 no-show denominator excludes
// cancellations, R7 tenant-timezone bucketing (Asia/Kathmandu edge),
// R8 deactivated staff keeps historical figures, R9 young cohort is
// null not 0, R10 payout mismatch flagged with difference, R12
// readonly client-contact export refused (revenue allowed), R14 CSV
// escaping (comma/quote/newline), C17 past-due median-interval math,
// and funnel counts from emitted events. World pattern mirrors
// checkout.test.ts; rows are seeded directly (snapshot columns are
// what the loaders read).
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, describe, expect, it } from 'vitest';
import {
  exportReportHandler,
  loadInsightsData,
} from '../../lib/actions/handlers';
import type { SessionContext } from '../../lib/auth/session';
import { withPrivileged } from '../../lib/db/privileged';
import { withTenant } from '../../lib/db/withTenant';
import {
  getClientReport,
  getPastDue,
} from '../../lib/domain/reporting/clients';
import { buildReportExport } from '../../lib/domain/reporting/exports';
import { emitFunnelEvent, getFunnel } from '../../lib/domain/reporting/funnel';
import { getKpiSummary } from '../../lib/domain/reporting/insights';
import { getRevenueReport } from '../../lib/domain/reporting/revenue';
import { getStaffReport } from '../../lib/domain/reporting/staff';
import type { ReportRange } from '../../lib/domain/reporting/shared';
import type { TenantContext } from '../../lib/domain/tenancy/context';
import { createTenant } from '../../lib/domain/tenancy/createTenant';

const DIRECT_DATABASE_URL =
  process.env.DATABASE_URL_DIRECT ??
  process.env.DATABASE_URL ??
  'postgres://postgres@127.0.0.1:5432/bookwise';

const sqlDirect = postgres(DIRECT_DATABASE_URL);
const tenantIds: string[] = [];
const authUserIds: string[] = [];
const TIMEOUT = 30_000;

interface Workspace {
  tenantId: string;
  slug: string;
  ownerUserId: string;
  ownerMemberId: string;
  locationId: string;
  staffProfileId: string;
  serviceId: string;
}

function uniq(prefix: string): string {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}

async function trySql(text: string): Promise<void> {
  try {
    await sqlDirect.unsafe(text);
  } catch {
    // Trigger name drift between migrations: cleanup is best-effort.
  }
}

async function deleteTenantWithMembers(id: string): Promise<void> {
  await trySql(
    'alter table public.refunds disable trigger tg_refunds__append_only',
  );
  await trySql(
    'alter table public.invoices disable trigger tg_invoices__append_only',
  );
  await trySql(
    'alter table public.payments disable trigger tg_payments__append_only_when_settled',
  );
  try {
    await sqlDirect`delete from public.refunds where tenant_id = ${id}`;
    await sqlDirect`delete from public.audit_log where tenant_id = ${id}`;
    await sqlDirect`delete from public.booking_funnel_events where tenant_id = ${id}`;
    await sqlDirect`delete from public.payments where tenant_id = ${id}`;
    await sqlDirect`delete from public.invoices where tenant_id = ${id}`;
    await sqlDirect`delete from public.visits where tenant_id = ${id}`;
    await sqlDirect`delete from public.availability_overrides where tenant_id = ${id}`;
    await sqlDirect`delete from public.availability_rules where tenant_id = ${id}`;
    await sqlDirect`delete from public.appointments where tenant_id = ${id}`;
    await sqlDirect`delete from public.clients where tenant_id = ${id}`;
    await sqlDirect`alter table public.members disable trigger tg_members__ensure_owner`;
    try {
      await sqlDirect`delete from public.tenants where id = ${id}`;
    } finally {
      await sqlDirect`alter table public.members enable trigger tg_members__ensure_owner`;
    }
  } finally {
    await trySql(
      'alter table public.refunds enable trigger tg_refunds__append_only',
    );
    await trySql(
      'alter table public.invoices enable trigger tg_invoices__append_only',
    );
    await trySql(
      'alter table public.payments enable trigger tg_payments__append_only_when_settled',
    );
  }
}

async function makeWorkspace(timezone = 'UTC'): Promise<Workspace> {
  const suffix = randomUUID().slice(0, 8);
  const ownerUserId = randomUUID();
  const ownerEmail = `reporting-owner-${suffix}@example.test`;
  await sqlDirect`
    insert into auth.users (id, email) values (${ownerUserId}, ${ownerEmail})
  `;
  authUserIds.push(ownerUserId);

  const result = await withPrivileged(async ({ db }) =>
    createTenant(db, {
      userId: ownerUserId,
      email: ownerEmail,
      displayName: 'Olivia Owner',
      name: `Reporting ${suffix}`,
      timezone,
      currency: 'USD',
      locale: 'en-US',
    }),
  );
  tenantIds.push(result.tenantId);

  const [member] = await sqlDirect<{ id: string }[]>`
    select id::text as id from public.members
     where tenant_id = ${result.tenantId} and role = 'owner'
  `;
  const [location] = await sqlDirect<{ id: string }[]>`
    select id::text as id from public.locations where tenant_id = ${result.tenantId}
  `;
  const [staff] = await sqlDirect<{ id: string }[]>`
    select id::text as id from public.staff_profiles
     where member_id = ${member?.id}
  `;
  if (!member || !location || !staff) {
    throw new Error('makeWorkspace: owner member/location/staff missing');
  }
  const [service] = await sqlDirect<{ id: string }[]>`
    insert into public.services (tenant_id, name, slug, duration_minutes, price_minor, kind)
    values (${result.tenantId}, 'Haircut', ${uniq('svc')}, 60, 4500, 'appointment')
    returning id::text as id
  `;
  if (!service) {
    throw new Error('makeWorkspace: service insert failed');
  }
  return {
    tenantId: result.tenantId,
    slug: result.slug,
    ownerUserId,
    ownerMemberId: member.id,
    locationId: location.id,
    staffProfileId: staff.id,
    serviceId: service.id,
  };
}

interface MemberSeed {
  userId: string;
  memberId: string;
  staffProfileId: string | null;
}

async function makeMember(
  ws: Workspace,
  role: 'staff' | 'readonly',
  displayName: string,
  withStaffProfile = false,
): Promise<MemberSeed> {
  const userId = randomUUID();
  const suffix = randomUUID().slice(0, 8);
  await sqlDirect`
    insert into auth.users (id, email)
    values (${userId}, ${`reporting-${suffix}@example.test`})
  `;
  authUserIds.push(userId);
  const [member] = await sqlDirect<{ id: string }[]>`
    insert into public.members (tenant_id, user_id, email, display_name, role)
    values (${ws.tenantId}, ${userId}, ${`reporting-${suffix}@example.test`}, ${displayName}, ${role})
    returning id::text as id
  `;
  if (!member) throw new Error('makeMember: no row');
  let staffProfileId: string | null = null;
  if (withStaffProfile) {
    const [staff] = await sqlDirect<{ id: string }[]>`
      insert into public.staff_profiles (tenant_id, member_id, default_location_id)
      values (${ws.tenantId}, ${member.id}, ${ws.locationId})
      returning id::text as id
    `;
    staffProfileId = staff?.id ?? null;
  }
  return { userId, memberId: member.id, staffProfileId };
}

function sessionFor(
  ws: Workspace,
  member: { userId: string; memberId: string },
  role: SessionContext['role'],
): SessionContext {
  return {
    userId: member.userId,
    tenantId: ws.tenantId,
    memberId: member.memberId,
    role,
    actorType: 'member',
  };
}

async function tx<T>(
  ws: Workspace,
  fn: (ctx: TenantContext) => Promise<T>,
): Promise<T> {
  return withTenant(
    {
      tenantId: ws.tenantId,
      memberId: ws.ownerMemberId,
      role: 'owner',
      actorType: 'member',
      userId: ws.ownerUserId,
    },
    fn,
  );
}

async function makeClient(
  ws: Workspace,
  firstName = 'Casey',
  lastName: string | null = 'Client',
): Promise<string> {
  const suffix = randomUUID()
    .replace(/[^0-9]/g, '')
    .slice(0, 10);
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.clients (tenant_id, first_name, last_name, email, phone)
    values (
      ${ws.tenantId}, ${firstName}, ${lastName},
      ${`${uniq('client')}@example.test`}, ${`+1${suffix}`}
    )
    returning id::text as id
  `;
  if (!row) throw new Error('makeClient: no row');
  return row.id;
}

interface AppointmentSeedInput {
  clientId: string;
  staffProfileId?: string;
  status: string;
  startISO: string;
  durationMinutes?: number;
  bufferBeforeMinutes?: number;
  bufferAfterMinutes?: number;
  serviceName?: string;
}

async function seedAppointment(
  ws: Workspace,
  input: AppointmentSeedInput,
): Promise<string> {
  const duration = input.durationMinutes ?? 60;
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.appointments (
      tenant_id, location_id, service_id, staff_profile_id, client_id,
      start_at, end_at, occupied_start_at, occupied_end_at, timezone,
      buffer_before_minutes, buffer_after_minutes,
      duration_minutes, service_name, service_price_minor,
      status, source
    ) values (
      ${ws.tenantId}, ${ws.locationId}, ${ws.serviceId},
      ${input.staffProfileId ?? ws.staffProfileId}, ${input.clientId},
      ${input.startISO}::timestamptz,
      (${input.startISO}::timestamptz + (${duration} || ' minutes')::interval),
      ${input.startISO}::timestamptz,
      (${input.startISO}::timestamptz + (${duration} || ' minutes')::interval),
      'UTC', ${input.bufferBeforeMinutes ?? 0}, ${input.bufferAfterMinutes ?? 0},
      ${duration}, ${input.serviceName ?? 'Haircut'}, 4500,
      ${input.status}::public.appointment_status, 'admin'
    )
    returning id::text as id
  `;
  if (!row) throw new Error('seedAppointment: no row');
  return row.id;
}

interface VisitSeedInput {
  clientId: string;
  staffProfileId?: string | null;
  finalisedAtISO: string;
  totalMinor: number;
  subtotalMinor?: number;
  taxMinor?: number;
  tipMinor?: number;
  discountMinor?: number;
  status?: string;
}

async function seedVisit(
  ws: Workspace,
  input: VisitSeedInput,
): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.visits (
      tenant_id, client_id, staff_profile_id, location_id, status,
      subtotal_minor, discount_minor, tax_minor, tip_minor, total_minor,
      currency, finalised_at
    ) values (
      ${ws.tenantId}, ${input.clientId},
      ${input.staffProfileId === null ? null : (input.staffProfileId ?? ws.staffProfileId)},
      ${ws.locationId}, ${input.status ?? 'finalised'},
      ${input.subtotalMinor ?? input.totalMinor}, ${input.discountMinor ?? 0},
      ${input.taxMinor ?? 0}, ${input.tipMinor ?? 0}, ${input.totalMinor},
      'USD', ${input.finalisedAtISO}::timestamptz
    )
    returning id::text as id
  `;
  if (!row) throw new Error('seedVisit: no row');
  return row.id;
}

async function seedVisitLine(
  ws: Workspace,
  input: { visitId: string; description: string; amountMinor: number },
): Promise<void> {
  await sqlDirect`
    insert into public.visit_lines (
      tenant_id, visit_id, kind, description, service_id, staff_profile_id,
      quantity, unit_price_minor, amount_minor
    ) values (
      ${ws.tenantId}, ${input.visitId}, 'service', ${input.description},
      ${ws.serviceId}, ${ws.staffProfileId}, 1,
      ${input.amountMinor}, ${input.amountMinor}
    )
  `;
}

async function seedPayment(
  ws: Workspace,
  input: {
    clientId: string;
    visitId?: string;
    amountMinor: number;
    payoutId?: string | null;
    succeededAtISO: string;
  },
): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.payments (
      tenant_id, client_id, visit_id, kind, status, method, provider,
      amount_minor, currency, provider_payment_intent_id, provider_payout_id,
      succeeded_at, created_at
    ) values (
      ${ws.tenantId}, ${input.clientId}, ${input.visitId ?? null}, 'balance',
      'succeeded', 'card', 'stripe', ${input.amountMinor}, 'USD',
      ${`pi_rpt_${randomUUID().slice(0, 12)}`}, ${input.payoutId ?? null},
      ${input.succeededAtISO}::timestamptz, ${input.succeededAtISO}::timestamptz
    )
    returning id::text as id
  `;
  if (!row) throw new Error('seedPayment: no row');
  return row.id;
}

async function seedRefund(
  ws: Workspace,
  input: { paymentId: string; amountMinor: number; succeededAtISO: string },
): Promise<void> {
  await sqlDirect`
    insert into public.refunds (tenant_id, payment_id, amount_minor, status, succeeded_at, created_at)
    values (${ws.tenantId}, ${input.paymentId}, ${input.amountMinor}, 'succeeded', ${input.succeededAtISO}::timestamptz, ${input.succeededAtISO}::timestamptz)
  `;
}

function plainDaysAgo(daysAgo: number): string {
  const now = new Date();
  const date = new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate() - daysAgo,
    ),
  );
  return date.toISOString().slice(0, 10);
}

function noonISO(plainDate: string): string {
  return `${plainDate}T12:00:00Z`;
}

function rangeEndingToday(daysBack: number): ReportRange {
  return { fromISO: plainDaysAgo(daysBack), toISO: plainDaysAgo(0) };
}

afterAll(async () => {
  try {
    for (const id of [...tenantIds]) {
      await deleteTenantWithMembers(id);
    }
    for (const id of authUserIds) {
      await sqlDirect`delete from auth.users where id = ${id}`;
    }
  } finally {
    await sqlDirect.end();
  }
});

describe('R1 dashboard revenue == CSV revenue (minor-unit exact)', () => {
  it(
    'KPI M7, the revenue report and both CSV exports agree',
    async () => {
      const ws = await makeWorkspace();
      const clientId = await makeClient(ws);
      await seedVisit(ws, {
        clientId,
        finalisedAtISO: '2025-01-15T12:00:00Z',
        totalMinor: 4500,
      });
      await seedVisit(ws, {
        clientId,
        finalisedAtISO: '2025-01-20T12:00:00Z',
        totalMinor: 2500,
      });
      const range: ReportRange = { fromISO: '2025-01-01', toISO: '2025-01-31' };

      const kpi = await tx(ws, (ctx) => getKpiSummary(ctx, range));
      expect(kpi.kpi.revenueMinor).toBe(7000);

      const report = await tx(ws, (ctx) => getRevenueReport(ctx, range));
      expect(report.grossMinor).toBe(7000);

      const summaryCsv = await tx(ws, (ctx) =>
        buildReportExport(ctx, {
          report: 'summary',
          range,
          includeContact: true,
        }),
      );
      expect(summaryCsv.csv).toContain('M7 booked revenue,minor,7000,USD');

      const revenueCsv = await tx(ws, (ctx) =>
        buildReportExport(ctx, {
          report: 'revenue',
          range,
          includeContact: true,
        }),
      );
      expect(revenueCsv.csv).toContain(',7000,');
      expect(revenueCsv.filename).toBe(
        'bookwise-revenue-2025-01-01-to-2025-01-31.csv',
      );
    },
    TIMEOUT,
  );
});

describe('R2 refund lands in its own period', () => {
  it(
    'original-period gross unchanged; refund-period net drops',
    async () => {
      const ws = await makeWorkspace();
      const clientId = await makeClient(ws);
      // Realistic post-refund state (refunds.ts recomputes visit
      // status). Gross MUST stay 5000 in January: this is the leg that
      // surfaces R1's M7 status='finalised'-only fragment at proof —
      // see the delegation note in insights.ts / task-r2-report.md.
      const visitId = await seedVisit(ws, {
        clientId,
        finalisedAtISO: '2025-01-15T12:00:00Z',
        totalMinor: 5000,
        status: 'partially_refunded',
      });
      const paymentId = await seedPayment(ws, {
        clientId,
        visitId,
        amountMinor: 5000,
        succeededAtISO: '2025-01-15T12:00:00Z',
      });
      await seedRefund(ws, {
        paymentId,
        amountMinor: 2000,
        succeededAtISO: '2025-02-10T12:00:00Z',
      });

      const january: ReportRange = {
        fromISO: '2025-01-01',
        toISO: '2025-01-31',
      };
      const february: ReportRange = {
        fromISO: '2025-02-01',
        toISO: '2025-02-28',
      };

      const jan = await tx(ws, (ctx) => getKpiSummary(ctx, january));
      expect(jan.kpi.revenueMinor).toBe(5000);
      expect(jan.kpi.netRevenueMinor).toBe(5000);

      const feb = await tx(ws, (ctx) => getKpiSummary(ctx, february));
      expect(feb.kpi.revenueMinor).toBe(0);
      expect(feb.kpi.refundsMinor).toBe(2000);
      expect(feb.kpi.netRevenueMinor).toBe(-2000);
    },
    TIMEOUT,
  );
});

describe('R3 renamed service keeps the historical snapshot name', () => {
  it(
    'revenue-by-service shows the visit-line description, not the current service name',
    async () => {
      const ws = await makeWorkspace();
      const clientId = await makeClient(ws);
      const visitId = await seedVisit(ws, {
        clientId,
        finalisedAtISO: '2025-01-15T12:00:00Z',
        totalMinor: 4500,
      });
      await seedVisitLine(ws, {
        visitId,
        description: 'Old Name Cut',
        amountMinor: 4500,
      });
      await sqlDirect`
        update public.services set name = 'New Name Cut'
         where id = ${ws.serviceId} and tenant_id = ${ws.tenantId}
      `;

      const range: ReportRange = { fromISO: '2025-01-01', toISO: '2025-01-31' };
      const report = await tx(ws, (ctx) => getRevenueReport(ctx, range));
      expect(report.byService).toEqual([
        { label: 'Old Name Cut', totalMinor: 4500, visits: 1 },
      ]);
    },
    TIMEOUT,
  );
});

describe('R4/R5 occupancy available minutes and buffers', () => {
  async function seedMondayRules(ws: Workspace): Promise<void> {
    await sqlDirect`
      update public.locations
         set hours = '{"mon":[["09:00","17:00"]]}'::jsonb
       where id = ${ws.locationId} and tenant_id = ${ws.tenantId}
    `;
    await sqlDirect`
      insert into public.availability_rules (tenant_id, staff_profile_id, location_id, weekday, start_time, end_time)
      values (${ws.tenantId}, ${ws.staffProfileId}, ${ws.locationId}, 1, '09:00', '17:00')
    `;
  }

  const mondayWeek: ReportRange = {
    fromISO: '2025-01-06',
    toISO: '2025-01-12',
  };

  it(
    'R4: a closed override on the Monday shrinks available minutes to 0',
    async () => {
      const ws = await makeWorkspace();
      await seedMondayRules(ws);

      const before = await tx(ws, (ctx) => getStaffReport(ctx, mondayWeek));
      const beforeRow = before.staff.find(
        (row) => row.staffProfileId === ws.staffProfileId,
      );
      expect(beforeRow?.availableMinutes).toBe(480);

      await sqlDirect`
        insert into public.availability_overrides (tenant_id, staff_profile_id, location_id, on_date, kind, blocks)
        values (${ws.tenantId}, ${ws.staffProfileId}, ${ws.locationId}, '2025-01-06', 'closed', '[]'::jsonb)
      `;
      const after = await tx(ws, (ctx) => getStaffReport(ctx, mondayWeek));
      const afterRow = after.staff.find(
        (row) => row.staffProfileId === ws.staffProfileId,
      );
      expect(afterRow?.availableMinutes).toBe(0);
    },
    TIMEOUT,
  );

  it(
    'R5: occupied minus booked service minutes equals the buffer minutes',
    async () => {
      const ws = await makeWorkspace();
      await seedMondayRules(ws);
      const clientId = await makeClient(ws);
      await seedAppointment(ws, {
        clientId,
        status: 'completed',
        startISO: '2025-01-06T10:00:00Z',
        durationMinutes: 60,
        bufferBeforeMinutes: 10,
        bufferAfterMinutes: 10,
      });
      await seedAppointment(ws, {
        clientId,
        status: 'completed',
        startISO: '2025-01-06T14:00:00Z',
        durationMinutes: 60,
        bufferBeforeMinutes: 10,
        bufferAfterMinutes: 10,
      });

      const report = await tx(ws, (ctx) => getStaffReport(ctx, mondayWeek));
      const row = report.staff.find(
        (entry) => entry.staffProfileId === ws.staffProfileId,
      );
      expect(row?.bookedMinutes).toBe(120);
      expect(row?.occupiedMinutes).toBe(160);
      expect((row?.occupiedMinutes ?? 0) - (row?.bookedMinutes ?? 0)).toBe(40);
      expect(row?.occupancyBps).toBe(2500);
      expect(row?.utilisationBps).toBe(3333);
    },
    TIMEOUT,
  );
});

describe('R6 no-show rate denominator excludes cancellations', () => {
  it(
    '10 completed, 2 no-show, 3 cancelled => 2/12 = 1667 bps',
    async () => {
      const ws = await makeWorkspace();
      const clientId = await makeClient(ws);
      const seed = async (status: string, hour: number) =>
        seedAppointment(ws, {
          clientId,
          status,
          startISO: `2025-01-15T${String(hour).padStart(2, '0')}:00:00Z`,
        });
      for (let index = 0; index < 10; index += 1) {
        await seed('completed', 8 + index);
      }
      await seed('no_show', 18);
      await seed('no_show', 19);
      await seed('cancelled', 20);
      await seed('cancelled', 21);
      await seed('cancelled', 22);

      const range: ReportRange = { fromISO: '2025-01-01', toISO: '2025-01-31' };
      const kpi = await tx(ws, (ctx) => getKpiSummary(ctx, range));
      expect(kpi.kpi.completed).toBe(10);
      expect(kpi.kpi.noShows).toBe(2);
      expect(kpi.kpi.cancelled).toBe(3);
      expect(kpi.kpi.noShowRateBps).toBe(1667);
    },
    TIMEOUT,
  );
});

describe('R7 tenant-timezone bucketing (Asia/Kathmandu)', () => {
  it(
    '18:30Z is 00:15 next day at +05:45 and buckets on the local date',
    async () => {
      const ws = await makeWorkspace('Asia/Kathmandu');
      const clientId = await makeClient(ws);
      // 2025-01-10T18:30:00Z = 2025-01-11 00:15 in Asia/Kathmandu.
      await seedVisit(ws, {
        clientId,
        finalisedAtISO: '2025-01-10T18:30:00Z',
        totalMinor: 3300,
      });

      const jan11: ReportRange = { fromISO: '2025-01-11', toISO: '2025-01-11' };
      const jan10: ReportRange = { fromISO: '2025-01-10', toISO: '2025-01-10' };
      const on11 = await tx(ws, (ctx) => getKpiSummary(ctx, jan11));
      expect(on11.kpi.revenueMinor).toBe(3300);
      const on10 = await tx(ws, (ctx) => getKpiSummary(ctx, jan10));
      expect(on10.kpi.revenueMinor).toBe(0);
    },
    TIMEOUT,
  );
});

describe('R8 deactivated staff keeps historical figures', () => {
  it(
    'staff row survives member deactivation with revenue intact',
    async () => {
      const ws = await makeWorkspace();
      const second = await makeMember(ws, 'staff', 'Legacy Larry', true);
      const staffId = second.staffProfileId;
      if (!staffId) throw new Error('second staff missing');
      const clientId = await makeClient(ws);
      await seedVisit(ws, {
        clientId,
        staffProfileId: staffId,
        finalisedAtISO: '2025-01-15T12:00:00Z',
        totalMinor: 6100,
      });
      await sqlDirect`
        update public.members set deactivated_at = now()
         where id = ${second.memberId} and tenant_id = ${ws.tenantId}
      `;

      const range: ReportRange = { fromISO: '2025-01-01', toISO: '2025-01-31' };
      const report = await tx(ws, (ctx) => getStaffReport(ctx, range));
      const row = report.staff.find(
        (entry) => entry.staffProfileId === staffId,
      );
      expect(row?.label).toBe('Legacy Larry');
      expect(row?.isDeactivated).toBe(true);
      expect(row?.revenueMinor).toBe(6100);
    },
    TIMEOUT,
  );
});

describe('R9 young retention cohort is incomplete, not zero', () => {
  it(
    'cohort <30d from its month start reports null retained30; older cohort reports counts',
    async () => {
      const ws = await makeWorkspace();
      const youngClient = await makeClient(ws);
      const youngFirst = plainDaysAgo(10);
      await seedAppointment(ws, {
        clientId: youngClient,
        status: 'completed',
        startISO: noonISO(youngFirst),
      });

      const oldClient = await makeClient(ws);
      await seedAppointment(ws, {
        clientId: oldClient,
        status: 'completed',
        startISO: noonISO(plainDaysAgo(120)),
      });
      await seedAppointment(ws, {
        clientId: oldClient,
        status: 'completed',
        startISO: noonISO(plainDaysAgo(100)),
      });

      const range = rangeEndingToday(400);
      const report = await tx(ws, (ctx) => getClientReport(ctx, range));

      // Expected maturity mirrors the loader rule (cohort age from its
      // month start), so the assertion holds on any calendar day.
      const today = plainDaysAgo(0);
      const cohortMonth = youngFirst.slice(0, 7);
      const monthStart = `${cohortMonth}-01`;
      const ageDays =
        (new Date(`${today}T00:00:00Z`).getTime() -
          new Date(`${monthStart}T00:00:00Z`).getTime()) /
        86_400_000;
      const expectedIncomplete = ageDays < 30;
      const young = report.cohorts.find(
        (row) => row.cohortMonth === cohortMonth,
      );
      expect(young).toBeDefined();
      expect(young?.incomplete30).toBe(expectedIncomplete);
      if (expectedIncomplete) {
        expect(young?.retained30.count).toBeNull();
        expect(young?.retained30.bps).toBeNull();
      } else {
        expect(young?.retained30.count).toBe(0);
      }

      const oldCohortMonth = plainDaysAgo(120).slice(0, 7);
      const old = report.cohorts.find(
        (row) => row.cohortMonth === oldCohortMonth,
      );
      expect(old?.incomplete30).toBe(false);
      expect(old?.retained30.count).toBe(1);
      expect(old?.retained30.bps).toBe(10000);
    },
    TIMEOUT,
  );
});

describe('R10 payout mismatch flagged with difference', () => {
  it(
    'grouped gross vs latest payouts.sync audit expected => mismatch of 500',
    async () => {
      const ws = await makeWorkspace();
      const clientId = await makeClient(ws);
      const visitId = await seedVisit(ws, {
        clientId,
        finalisedAtISO: '2025-01-15T12:00:00Z',
        totalMinor: 10000,
      });
      await seedPayment(ws, {
        clientId,
        visitId,
        amountMinor: 6000,
        payoutId: 'po_r10_test',
        succeededAtISO: '2025-01-15T12:00:00Z',
      });
      await seedPayment(ws, {
        clientId,
        visitId,
        amountMinor: 4000,
        payoutId: 'po_r10_test',
        succeededAtISO: '2025-01-15T13:00:00Z',
      });
      await sqlDirect`
        insert into public.audit_log (tenant_id, action, metadata)
        values (
          ${ws.tenantId}, 'payout.mismatch',
          ${sqlDirect.json({
            payoutId: 'po_r10_test',
            expected: 10500,
            found: 10000,
          })}
        )
      `;

      const range: ReportRange = { fromISO: '2025-01-01', toISO: '2025-01-31' };
      const viaLoader = await loadInsightsData(
        {
          resolveContext: async () =>
            sessionFor(
              ws,
              { userId: ws.ownerUserId, memberId: ws.ownerMemberId },
              'owner',
            ),
        },
        { report: 'payouts', range },
      );
      const groups = (
        viaLoader.data as {
          groups: Array<{
            payoutId: string | null;
            grossMinor: number;
            status: string;
            differenceMinor: number | null;
          }>;
        }
      ).groups;
      const group = groups.find((row) => row.payoutId === 'po_r10_test');
      expect(group?.grossMinor).toBe(10000);
      expect(group?.status).toBe('mismatch');
      expect(group?.differenceMinor).toBe(500);
    },
    TIMEOUT,
  );
});

describe('R12 readonly export rules', () => {
  it(
    'clients export refused for readonly; revenue export allowed',
    async () => {
      const ws = await makeWorkspace();
      const readonly = await makeMember(ws, 'readonly', 'Readonly Rita');
      const clientId = await makeClient(ws);
      await seedVisit(ws, {
        clientId,
        finalisedAtISO: '2025-01-15T12:00:00Z',
        totalMinor: 4500,
      });
      const range: ReportRange = { fromISO: '2025-01-01', toISO: '2025-01-31' };
      const deps = {
        resolveContext: async () => sessionFor(ws, readonly, 'readonly'),
      };

      const refused = await exportReportHandler(deps, {
        report: 'clients',
        range,
      });
      expect(refused.ok).toBe(false);
      if (!refused.ok) {
        expect(refused.code).toBe('forbidden');
      }

      const allowed = await exportReportHandler(deps, {
        report: 'revenue',
        range,
      });
      expect(allowed.ok).toBe(true);
      if (allowed.ok) {
        expect(allowed.data.csv).toContain(',4500,');
        expect(allowed.data.filename).toBe(
          'bookwise-revenue-2025-01-01-to-2025-01-31.csv',
        );
      }
    },
    TIMEOUT,
  );
});

describe('R14 CSV escaping', () => {
  it(
    'comma, quote and newline in a client name are RFC4180-escaped',
    async () => {
      const ws = await makeWorkspace();
      await makeClient(ws, 'Doe, "J"\nSmith', 'Client');
      const range: ReportRange = { fromISO: '2025-01-01', toISO: '2025-01-31' };

      const result = await exportReportHandler(
        {
          resolveContext: async () =>
            sessionFor(
              ws,
              { userId: ws.ownerUserId, memberId: ws.ownerMemberId },
              'owner',
            ),
        },
        { report: 'clients', range },
      );
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.data.csv.startsWith('\uFEFF')).toBe(true);
        expect(result.data.csv).toContain('"Doe, ""J""\nSmith Client"');
        expect(result.data.csv).toContain('\r\n');
      }
    },
    TIMEOUT,
  );
});

describe('C17 past-due list (median interval)', () => {
  it(
    '30-day cadence then 45+ day gap is listed; a recent client is not',
    async () => {
      const ws = await makeWorkspace();
      // Visits at -120, -90, -60: median interval 30, due -30 => 30d over.
      const overdue = await makeClient(ws, 'Overdue');
      for (const daysAgo of [120, 90, 60]) {
        await seedAppointment(ws, {
          clientId: overdue,
          status: 'completed',
          startISO: noonISO(plainDaysAgo(daysAgo)),
        });
      }
      // Due exactly today (last -5 + median 5): not past due.
      const recent = await makeClient(ws, 'Recent');
      for (const daysAgo of [10, 5]) {
        await seedAppointment(ws, {
          clientId: recent,
          status: 'completed',
          startISO: noonISO(plainDaysAgo(daysAgo)),
        });
      }

      const result = await tx(ws, (ctx) => getPastDue(ctx));
      const mine = result.pastDue.find((row) => row.clientId === overdue);
      expect(mine?.usualIntervalDays).toBe(30);
      expect(mine?.lastVisitISO).toBe(plainDaysAgo(60));
      expect(mine?.daysOverdue).toBe(30);
      expect(result.pastDue.some((row) => row.clientId === recent)).toBe(false);
    },
    TIMEOUT,
  );
});

describe('funnel counts from emitted events', () => {
  it(
    'emitFunnelEvent rows roll up to step counts, conversion and interpretation',
    async () => {
      const ws = await makeWorkspace();
      // 0043: booking_funnel_events is privileged-only (revoked from
      // the app role) — emit on the privileged executor like the
      // booking handlers do, and read through the handler dispatch
      // (which routes the funnel loader privileged).
      await withPrivileged(async ({ db }) => {
        const ctx = { tenantId: ws.tenantId, db };
        for (let index = 0; index < 3; index += 1) {
          await emitFunnelEvent(ctx, {
            kind: 'page_viewed',
            sessionKey: `funnel-test-${index}`,
          });
        }
        await emitFunnelEvent(ctx, {
          kind: 'service_selected',
          serviceId: ws.serviceId,
          sessionKey: 'funnel-test-0',
        });
        await emitFunnelEvent(ctx, {
          kind: 'service_selected',
          serviceId: ws.serviceId,
          sessionKey: 'funnel-test-1',
        });
        await emitFunnelEvent(ctx, {
          kind: 'booking_confirmed',
          sessionKey: 'funnel-test-0',
        });
      });

      const loaded = await loadInsightsData(
        {
          resolveContext: async () =>
            sessionFor(
              ws,
              { userId: ws.ownerUserId, memberId: ws.ownerMemberId },
              'owner',
            ),
        },
        { report: 'funnel', range: rangeEndingToday(30) },
      );
      const funnel = loaded.data as Awaited<ReturnType<typeof getFunnel>>;
      const byKind = new Map(
        funnel.steps.map((step) => [step.kind, step.count]),
      );
      expect(byKind.get('page_viewed')).toBe(3);
      expect(byKind.get('service_selected')).toBe(2);
      expect(byKind.get('booking_confirmed')).toBe(1);
      expect(funnel.conversionBps).toBe(3333);
      expect(funnel.interpretation).toContain('Staff selected');
    },
    TIMEOUT,
  );
});
