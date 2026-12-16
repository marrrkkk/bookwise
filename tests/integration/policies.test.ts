// Prerequisite: run `npm run db:reset` first (migrations through 0036
// applied). Phase 8 P2 proof for the policy engine wiring:
// preview==write agreement, write-time re-evaluation abort, manual
// outcomes without an instrument, version snapshotting, the rendered
// hash, and append-only policy rows. Workspace scaffolding mirrors
// booking.test.ts (kept local: that suite exports no helpers).
import { createHash, randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import postgres from 'postgres';
import { afterAll, describe, expect, it } from 'vitest';
import { createServiceHandler } from '../../lib/actions/handlers';
import type { SessionContext } from '../../lib/auth/session';
import { withPrivileged } from '../../lib/db/privileged';
import { withTenant } from '../../lib/db/withTenant';
import { PolicyViolationBookingError } from '../../lib/domain/booking/errors';
import {
  cancelAppointment,
  previewCancellation,
  previewReschedule,
} from '../../lib/domain/booking/manageBooking';
import {
  createPolicyVersion,
  loadPolicyVersionById,
  type CreatePolicyVersionFields,
} from '../../lib/domain/booking/policy';
import { submitBooking } from '../../lib/domain/booking/submitBooking';
import { renderedPolicyHash } from '../../lib/domain/policies/evaluate';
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
}

const uniq = (prefix: string) => `${prefix}-${randomUUID().slice(0, 8)}`;

async function deleteTenantWithMembers(id: string): Promise<void> {
  await sqlDirect`delete from public.appointments where tenant_id = ${id}`;
  await sqlDirect`delete from public.class_sessions where tenant_id = ${id}`;
  await sqlDirect`alter table public.members disable trigger tg_members__ensure_owner`;
  // 0036: the outbox append-only trigger also fires on cascade deletes.
  await sqlDirect`alter table public.outbox_events disable trigger tg_outbox_events__append_only`;
  try {
    await sqlDirect`delete from public.tenants where id = ${id}`;
  } finally {
    await sqlDirect`alter table public.members enable trigger tg_members__ensure_owner`;
    await sqlDirect`alter table public.outbox_events enable trigger tg_outbox_events__append_only`;
  }
}

async function makeWorkspace(): Promise<Workspace> {
  const suffix = randomUUID().slice(0, 8);
  const ownerUserId = randomUUID();
  await sqlDirect`
    insert into auth.users (id, email)
    values (${ownerUserId}, ${`pol-owner-${suffix}@example.test`})
  `;
  authUserIds.push(ownerUserId);
  const result = await withPrivileged(async ({ db }) =>
    createTenant(db, {
      userId: ownerUserId,
      email: `pol-owner-${suffix}@example.test`,
      displayName: 'Olivia Owner',
      name: `Policies ${suffix}`,
      timezone: 'UTC',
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
    select id::text as id from public.locations
     where tenant_id = ${result.tenantId}
  `;
  if (!member || !location) {
    throw new Error('makeWorkspace: owner member/location missing');
  }
  return {
    tenantId: result.tenantId,
    slug: result.slug,
    ownerUserId,
    ownerMemberId: member.id,
    locationId: location.id,
  };
}

function ownerCtx(ws: Workspace): SessionContext {
  return {
    userId: ws.ownerUserId,
    tenantId: ws.tenantId,
    memberId: ws.ownerMemberId,
    role: 'owner',
    actorType: 'member',
  };
}

function tenantInput(ws: Workspace) {
  return {
    tenantId: ws.tenantId,
    memberId: ws.ownerMemberId,
    role: 'owner' as const,
    actorType: 'member' as const,
    userId: ws.ownerUserId,
  };
}

interface BookableWorld extends Workspace {
  serviceId: string;
  staffId: string;
  date: string;
}

async function setupBookable(ws: Workspace): Promise<BookableWorld> {
  await sqlDirect`
    update public.tenants set min_notice_minutes = 0 where id = ${ws.tenantId}
  `;
  const hours = Object.fromEntries(
    ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((day) => [
      day,
      [['00:00', '23:59']],
    ]),
  );
  await sqlDirect`
    update public.locations set hours = ${sqlDirect.json(hours)}
     where id = ${ws.locationId}
  `;
  const created = await createServiceHandler(
    { resolveContext: async () => ownerCtx(ws) },
    {
      name: `Service ${uniq('svc')}`,
      durationMinutes: 60,
      priceMajor: '45.00',
    },
  );
  expect(created.ok).toBe(true);
  if (!created.ok) {
    throw new Error(`makeService failed: ${created.message}`);
  }
  const [staff] = await sqlDirect<{ id: string }[]>`
    select sp.id::text as id
      from public.staff_profiles sp
      join public.members m on m.id = sp.member_id
     where m.id = ${ws.ownerMemberId}
  `;
  if (!staff) {
    throw new Error('setupBookable: no staff profile');
  }
  await sqlDirect`
    insert into public.staff_services (staff_profile_id, service_id, tenant_id)
    values (${staff.id}, ${created.data.serviceId}, ${ws.tenantId})
  `;
  for (let weekday = 0; weekday < 7; weekday += 1) {
    await sqlDirect`
      insert into public.availability_rules
        (tenant_id, staff_profile_id, location_id, weekday, start_time, end_time)
      values (${ws.tenantId}, ${staff.id}, ${ws.locationId}, ${weekday}, '00:00', '23:59')
    `;
  }
  const [row] = await sqlDirect<{ d: string }[]>`
    select ((current_date + 2)::date)::text as d
  `;
  if (!row) {
    throw new Error('setupBookable: no date returned');
  }
  return {
    ...ws,
    serviceId: created.data.serviceId,
    staffId: staff.id,
    date: row.d.slice(0, 10),
  };
}

const atHour = (date: string, hour: number): string =>
  `${date}T${String(hour).padStart(2, '0')}:00:00Z`;

async function book(world: BookableWorld, startAt: string) {
  const suffix = randomUUID()
    .replace(/[^0-9]/g, '')
    .slice(0, 10);
  const result = await withPrivileged(({ db }) =>
    submitBooking(
      { tenantId: world.tenantId, db },
      {
        serviceId: world.serviceId,
        locationId: world.locationId,
        staffId: world.staffId,
        startAt,
        firstName: 'Casey',
        email: `${uniq('pol-client')}@example.test`,
        phone: `+1${suffix}`,
        idempotencyKey: randomUUID(),
      },
    ),
  );
  if (result.outcome !== 'confirmed') {
    throw new Error(`expected confirmed booking, got ${result.outcome}`);
  }
  return result;
}

const PERCENT_V2: CreatePolicyVersionFields = {
  freeCancellationHours: 24,
  lateFeeType: 'percent',
  lateFeeValueMinor: null,
  lateFeeValueBps: 5000,
  noShowFeeType: 'full',
  noShowFeeValueMinor: null,
  noShowFeeValueBps: null,
  freeReschedules: 2,
  rescheduleMinHours: 24,
  termsText:
    'Free cancellation until 24 hours before the appointment. ' +
    'Late cancellations are charged 50% of the appointment price.',
};

async function createV2(world: BookableWorld) {
  return withPrivileged(({ db }) =>
    createPolicyVersion({ tenantId: world.tenantId, db }, PERCENT_V2),
  );
}

function pgCodeOf(error: unknown): string | undefined {
  let current: unknown = error;
  for (let hop = 0; hop < 5 && current; hop += 1) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string') {
      return code;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

afterAll(async () => {
  try {
    for (const id of [...tenantIds]) {
      await deleteTenantWithMembers(id);
    }
    for (const id of [...authUserIds]) {
      await sqlDirect`delete from auth.users where id = ${id}`;
    }
  } finally {
    await sqlDirect.end();
  }
}, TIMEOUT);

describe('policy engine wiring (policy-02..05, 07, 08)', () => {
  it(
    'policy-02: preview and write agree (free window), audit + outbox recorded',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      const booked = await book(world, atHour(world.date, 10));

      const preview = await withPrivileged(({ db }) =>
        previewCancellation(
          { tenantId: world.tenantId, db },
          booked.appointmentId,
        ),
      );
      expect(preview.feeState).toBe('ready');
      expect(preview.outcome).toEqual({ kind: 'free' });
      expect(preview.freeUntil).toBeTruthy();

      const movePreview = await withPrivileged(({ db }) =>
        previewReschedule(
          { tenantId: world.tenantId, db },
          booked.appointmentId,
        ),
      );
      expect(movePreview.allowed).toBe(true);
      expect(movePreview.outcome).toEqual({ kind: 'free' });

      const cancelled = await withPrivileged(({ db }) =>
        cancelAppointment(
          { tenantId: world.tenantId, db },
          booked.appointmentId,
          'client',
        ),
      );
      expect(cancelled.outcome).toBe('cancelled');
      if (cancelled.outcome !== 'cancelled') {
        throw new Error('expected cancelled');
      }
      expect(cancelled.policyOutcome).toEqual(preview.outcome);

      const [audit] = await sqlDirect<
        Array<{ action: string; metadata: { outcome: { kind: string } } }>
      >`
        select action, metadata from public.audit_log
         where tenant_id = ${world.tenantId} and action = 'appointment.cancel'
           and entity_id = ${booked.appointmentId}
      `;
      expect(audit?.metadata.outcome.kind).toBe('free');

      const [event] = await sqlDirect<
        Array<{ type: string; payload: { outcome: { kind: string } } }>
      >`
        select type, payload from public.outbox_events
         where tenant_id = ${world.tenantId} and aggregate_id = ${booked.appointmentId}
         order by created_at desc
         limit 1
      `;
      expect(event?.type).toBe('appointment.cancelled');
      expect(event?.payload.outcome.kind).toBe('free');
    },
    TIMEOUT,
  );

  it(
    'policy-03: outcome worsening between preview and write aborts with the new outcome, nothing written',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      const booked = await book(world, atHour(world.date, 10));

      const preview = await withPrivileged(({ db }) =>
        previewCancellation(
          { tenantId: world.tenantId, db },
          booked.appointmentId,
        ),
      );
      expect(preview.outcome).toEqual({ kind: 'free' });

      // Simulate the window closing: the start falls into the past.
      await sqlDirect`
        update public.appointments
           set start_at = now() - interval '1 minute'
         where id = ${booked.appointmentId}
      `;

      let caught: unknown;
      try {
        await withPrivileged(({ db }) =>
          cancelAppointment(
            { tenantId: world.tenantId, db },
            booked.appointmentId,
            'client',
          ),
        );
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(PolicyViolationBookingError);
      if (!(caught instanceof PolicyViolationBookingError)) {
        throw new Error('expected PolicyViolationBookingError');
      }
      expect(caught.code).toBe('POLICY_VIOLATION');
      expect(caught.newOutcome.kind).not.toBe('free');
      expect(caught.newOutcome.kind).toBe('manual');

      const [row] = await sqlDirect<{ status: string }[]>`
        select status::text as status from public.appointments
         where id = ${booked.appointmentId}
      `;
      expect(row?.status).toBe('confirmed');
    },
    TIMEOUT,
  );

  it(
    'policy-04: late cancel with no instrument is manual, carries the amount, and needs acknowledgement',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      // Book once first so the auto-v1 exists; the percent terms then
      // land as v2 and the NEXT booking snapshots them.
      await book(world, atHour(world.date, 12));
      const v2 = await createV2(world);
      expect(v2.version).toBe(2);
      const booked = await book(world, atHour(world.date, 10));

      // Inside the 24h free window (50% of the $45 basis = 2250).
      await sqlDirect`
        update public.appointments
           set start_at = now() + interval '1 hour'
         where id = ${booked.appointmentId}
      `;

      const preview = await withPrivileged(({ db }) =>
        previewCancellation(
          { tenantId: world.tenantId, db },
          booked.appointmentId,
        ),
      );
      expect(preview.outcome.kind).toBe('manual');
      if (preview.outcome.kind !== 'manual') {
        throw new Error('expected manual outcome');
      }
      expect(preview.outcome.note).toContain('2250');
      expect(preview.savedCardLast4).toBeNull();
      expect(preview.depositPaidMinor).toBe(0);

      let caught: unknown;
      try {
        await withPrivileged(({ db }) =>
          cancelAppointment(
            { tenantId: world.tenantId, db },
            booked.appointmentId,
            'client',
          ),
        );
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(PolicyViolationBookingError);

      const cancelled = await withPrivileged(({ db }) =>
        cancelAppointment(
          { tenantId: world.tenantId, db },
          booked.appointmentId,
          'client',
          { acknowledgedFee: true },
        ),
      );
      expect(cancelled.outcome).toBe('cancelled');
      if (cancelled.outcome === 'cancelled') {
        expect(cancelled.policyOutcome.kind).toBe('manual');
      }
    },
    TIMEOUT,
  );

  it(
    'policy-05: creating v2 leaves existing appointments on v1; new bookings snapshot v2',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      const first = await book(world, atHour(world.date, 10));
      const [before] = await sqlDirect<Array<{ policy_version_id: string }>>`
        select policy_version_id::text as policy_version_id
          from public.appointments where id = ${first.appointmentId}
      `;
      expect(before?.policy_version_id).toBeTruthy();

      const v2 = await createV2(world);
      expect(v2.version).toBe(2);

      const [after] = await sqlDirect<Array<{ policy_version_id: string }>>`
        select policy_version_id::text as policy_version_id
          from public.appointments where id = ${first.appointmentId}
      `;
      expect(after?.policy_version_id).toBe(before?.policy_version_id);
      expect(after?.policy_version_id).not.toBe(v2.id);

      const second = await book(world, atHour(world.date, 11));
      const [secondRow] = await sqlDirect<Array<{ policy_version_id: string }>>`
        select policy_version_id::text as policy_version_id
          from public.appointments where id = ${second.appointmentId}
      `;
      expect(secondRow?.policy_version_id).toBe(v2.id);

      // The stored v1 row is still loadable by id (old confirmations
      // render their own version).
      const loaded = await withPrivileged(({ db }) =>
        loadPolicyVersionById(
          { tenantId: world.tenantId, db },
          before!.policy_version_id,
        ),
      );
      expect(loaded?.version).toBe(1);
    },
    TIMEOUT,
  );

  it(
    'policy-07: new booking snapshot termsHash matches renderedPolicyHash of the stored version',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      const v2 = await createV2(world);
      const booked = await book(world, atHour(world.date, 10));

      const [appt] = await sqlDirect<
        Array<{ agreement: { termsHash: string } }>
      >`
        select policy_agreement as agreement
          from public.appointments where id = ${booked.appointmentId}
      `;
      expect(appt?.agreement.termsHash).toBeTruthy();

      const loaded = await withPrivileged(({ db }) =>
        loadPolicyVersionById({ tenantId: world.tenantId, db }, v2.id),
      );
      if (!loaded) {
        throw new Error('v2 policy row missing');
      }
      const expected = renderedPolicyHash({
        termsText: loaded.terms_text,
        freeCancellationHours: loaded.free_cancellation_hours,
        lateFeeType: loaded.late_fee_type,
        lateFeeValueMinor: loaded.late_fee_value_minor,
        lateFeeValueBps: loaded.late_fee_value_bps,
        noShowFeeType: loaded.no_show_fee_type,
        noShowFeeValueMinor: loaded.no_show_fee_value_minor,
        noShowFeeValueBps: loaded.no_show_fee_value_bps,
        freeReschedules: loaded.free_reschedules,
        rescheduleMinHours: loaded.reschedule_min_hours,
      });
      expect(appt?.agreement.termsHash).toBe(expected);
      // Not the legacy terms-text-only hash.
      const legacy = createHash('sha256')
        .update(loaded.terms_text)
        .digest('hex');
      expect(appt?.agreement.termsHash).not.toBe(legacy);
    },
    TIMEOUT,
  );

  it(
    'policy-08: policy version rows cannot be updated or deleted as authenticated (42501)',
    async () => {
      const world = await setupBookable(await makeWorkspace());
      await createV2(world);

      let updateError: unknown;
      try {
        await withTenant(tenantInput(world), async (ctx) => {
          await ctx.db.execute(sql`
            update public.cancellation_policies
               set terms_text = 'rewritten'
             where tenant_id = ${world.tenantId}
          `);
        });
      } catch (error) {
        updateError = error;
      }
      expect(updateError).toBeTruthy();
      expect(pgCodeOf(updateError)).toBe('42501');

      let deleteError: unknown;
      try {
        await withTenant(tenantInput(world), async (ctx) => {
          await ctx.db.execute(sql`
            delete from public.cancellation_policies
             where tenant_id = ${world.tenantId}
          `);
        });
      } catch (error) {
        deleteError = error;
      }
      expect(deleteError).toBeTruthy();
      expect(pgCodeOf(deleteError)).toBe('42501');
    },
    TIMEOUT,
  );
});
