// Prerequisite: run `npm run db:reset` first (migrations through 0033
// applied). Phase 7 F3 proof for the forms domain + handlers over the
// real DB, mirroring clients.test.ts world helpers (owner workspace
// via createTenant, all-day location, owner staff, min_notice 0).
// C6: sensitive answer ciphertext at rest, masked read, audited
// reveal, staff reveal refusal. C7: check-in blocked by an
// outstanding required form, public token submit unblocks it.
// ENCRYPTION_KEY: uses the deployment key when the resolver accepts
// it; otherwise installs a deterministic test key for this process.
import { randomBytes, randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, describe, expect, it } from 'vitest';
import {
  getFormByTokenHandler,
  submitFormByTokenHandler,
} from '../../lib/actions/booking-handlers';
import {
  checkInAppointmentHandler,
  createServiceHandler,
  getAppointmentSubmissionHandler,
  getFormWithFieldsHandler,
  issueManageTokenHandler,
  listFormsHandler,
  revealAnswerHandler,
  saveFormFieldsHandler,
} from '../../lib/actions/handlers';
import type { SessionContext } from '../../lib/auth/session';
import { getDb, getDirectDb } from '../../lib/db/client';
import { withPrivileged } from '../../lib/db/privileged';
import { withTenant } from '../../lib/db/withTenant';
import type { SubmitResult } from '../../lib/domain/booking/submitBooking';
import { submitBooking } from '../../lib/domain/booking/submitBooking';
import { resolveEncryptionKey } from '../../lib/domain/forms/crypto';
import {
  attachIntakeForm,
  createForm,
  getFormWithFields,
  saveFormFields,
  type FormFieldInput,
} from '../../lib/domain/forms/forms';
import { hasOutstandingRequiredForm } from '../../lib/domain/forms/submissions';
import type { TenantContext } from '../../lib/domain/tenancy/context';
import { createTenant } from '../../lib/domain/tenancy/createTenant';
import { getAvailableTransitions } from '../../lib/domain/appointments/transitions';

try {
  resolveEncryptionKey();
} catch {
  process.env.ENCRYPTION_KEY = randomBytes(32).toString('hex');
}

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

interface BookableWorld extends Workspace {
  serviceId: string;
  staffId: string;
}

interface FormWorld extends BookableWorld {
  formId: string;
  fieldIds: {
    name: string;
    allergies: string;
    hear: string;
    age: string;
    consent: string;
  };
  appointmentId: string;
  clientId: string;
  token: string;
  secret: string;
}

function uniq(prefix: string): string {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}

async function deleteTenantWithMembers(id: string): Promise<void> {
  await sqlDirect`delete from public.appointments where tenant_id = ${id}`;
  await sqlDirect`delete from public.class_sessions where tenant_id = ${id}`;
  await sqlDirect`alter table public.members disable trigger tg_members__ensure_owner`;
  try {
    await sqlDirect`delete from public.tenants where id = ${id}`;
  } finally {
    await sqlDirect`alter table public.members enable trigger tg_members__ensure_owner`;
  }
}

async function makeWorkspace(): Promise<Workspace> {
  const suffix = randomUUID().slice(0, 8);
  const ownerUserId = randomUUID();
  const ownerEmail = `forms-owner-${suffix}@example.test`;
  await sqlDirect`
    insert into auth.users (id, email) values (${ownerUserId}, ${ownerEmail})
  `;
  authUserIds.push(ownerUserId);

  const result = await withPrivileged(async ({ db }) =>
    createTenant(db, {
      userId: ownerUserId,
      email: ownerEmail,
      displayName: 'Olivia Owner',
      name: `Forms ${suffix}`,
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

function ownerTenantInput(ws: Workspace) {
  return {
    tenantId: ws.tenantId,
    memberId: ws.ownerMemberId,
    role: 'owner' as const,
    actorType: 'member' as const,
    userId: ws.ownerUserId,
  };
}

async function withOwner<T>(
  ws: Workspace,
  fn: (ctx: TenantContext) => Promise<T>,
): Promise<T> {
  return withTenant(ownerTenantInput(ws), fn);
}

async function ownerStaffProfileId(ws: Workspace): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    select sp.id::text as id
      from public.staff_profiles sp
      join public.members m on m.id = sp.member_id
     where m.id = ${ws.ownerMemberId}
  `;
  if (!row) {
    throw new Error('ownerStaffProfileId: no profile');
  }
  return row.id;
}

async function makeService(ws: Workspace): Promise<string> {
  const result = await createServiceHandler(
    { resolveContext: async () => ownerCtx(ws) },
    {
      name: `Service ${uniq('svc')}`,
      durationMinutes: 60,
      priceMajor: '45.00',
    },
  );
  expect(result.ok).toBe(true);
  if (!result.ok) {
    throw new Error(`makeService failed: ${result.message}`);
  }
  return result.data.serviceId;
}

async function setupBookable(): Promise<BookableWorld> {
  const ws = await makeWorkspace();
  const serviceId = await makeService(ws);
  const staffId = await ownerStaffProfileId(ws);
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
    update public.locations
       set hours = ${sqlDirect.json(hours)}
      where id = ${ws.locationId}
  `;
  await sqlDirect`
    insert into public.staff_services (staff_profile_id, service_id, tenant_id)
    values (${staffId}, ${serviceId}, ${ws.tenantId})
  `;
  for (let weekday = 0; weekday < 7; weekday += 1) {
    await sqlDirect`
      insert into public.availability_rules
        (tenant_id, staff_profile_id, location_id, weekday, start_time, end_time)
      values (${ws.tenantId}, ${staffId}, ${ws.locationId}, ${weekday}, '00:00', '23:59')
    `;
  }
  return { ...ws, serviceId, staffId };
}

const FORM_FIELDS: FormFieldInput[] = [
  {
    type: 'text',
    label: 'Full name',
    isRequired: true,
    isSensitive: false,
    position: 0,
  },
  {
    type: 'textarea',
    label: 'Allergies or conditions',
    isRequired: true,
    isSensitive: true,
    position: 1,
  },
  {
    type: 'select',
    label: 'How did you hear about us?',
    isRequired: false,
    isSensitive: false,
    options: [
      { value: 'friend', label: 'Friend' },
      { value: 'search', label: 'Search' },
    ],
    position: 2,
  },
  {
    type: 'number',
    label: 'Age',
    isRequired: false,
    isSensitive: false,
    validation: { min: 0, max: 120 },
    position: 3,
  },
  {
    type: 'consent',
    label: 'I agree to treatment',
    isRequired: true,
    isSensitive: false,
    position: 4,
  },
];

async function bookSoon(
  world: BookableWorld,
): Promise<Extract<SubmitResult, { outcome: 'confirmed' }>> {
  const [row] = await sqlDirect<{ start_at: string }[]>`
    select to_char((date_trunc('hour', now()) + interval '3 hours')
                    at time zone 'UTC',
                    'YYYY-MM-DD"T"HH24:00:00Z') as start_at
  `;
  if (!row) throw new Error('bookSoon: no start time');
  const result = await withPrivileged(({ db }) =>
    submitBooking(
      { tenantId: world.tenantId, db },
      {
        serviceId: world.serviceId,
        locationId: world.locationId,
        staffId: world.staffId,
        startAt: row.start_at,
        firstName: 'Casey',
        email: `${uniq('forms-client')}@example.test`,
        phone: `+1${randomUUID()
          .replace(/[^0-9]/g, '')
          .padEnd(10, '7')
          .slice(0, 10)}`,
        idempotencyKey: randomUUID(),
      },
    ),
  );
  if (result.outcome !== 'confirmed') {
    throw new Error(`bookSoon: expected confirmed, got ${result.outcome}`);
  }
  return result;
}

async function setupFormWorld(): Promise<FormWorld> {
  const ws = await setupBookable();
  const { formId } = await withOwner(ws, async (ctx) =>
    createForm(ctx, { name: 'New client consultation', isRequired: true }),
  );
  const saved = await withOwner(ws, async (ctx) =>
    saveFormFields(ctx, formId, FORM_FIELDS),
  );
  expect(saved).toEqual({ formId, fieldCount: FORM_FIELDS.length });
  await withOwner(ws, async (ctx) =>
    attachIntakeForm(ctx, { serviceId: ws.serviceId, formId }),
  );

  const form = await withOwner(ws, async (ctx) =>
    getFormWithFields(ctx, formId),
  );
  const byLabel = new Map(form.fields.map((f) => [f.label, f.id]));
  const fieldIds = {
    name: byLabel.get('Full name')!,
    allergies: byLabel.get('Allergies or conditions')!,
    hear: byLabel.get('How did you hear about us?')!,
    age: byLabel.get('Age')!,
    consent: byLabel.get('I agree to treatment')!,
  };

  const booked = await bookSoon(ws);
  const [appt] = await sqlDirect<{ client_id: string }[]>`
    select client_id::text as client_id
      from public.appointments where id = ${booked.appointmentId}
  `;
  if (!appt) throw new Error('setupFormWorld: appointment row missing');

  const issued = await issueManageTokenHandler(
    { resolveContext: async () => ownerCtx(ws) },
    { appointmentId: booked.appointmentId },
  );
  expect(issued.ok).toBe(true);
  if (!issued.ok) throw new Error(`issueManageToken failed: ${issued.message}`);

  return {
    ...ws,
    formId,
    fieldIds,
    appointmentId: booked.appointmentId,
    clientId: appt.client_id,
    token: issued.data.token,
    secret: `allergy-secret-${randomUUID()}`,
  };
}

function goodAnswers(world: FormWorld): Record<string, unknown> {
  return {
    [world.fieldIds.name]: 'Casey',
    [world.fieldIds.allergies]: world.secret,
    [world.fieldIds.hear]: 'friend',
    [world.fieldIds.age]: 33,
    [world.fieldIds.consent]: { value: true, termsHash: 'terms-hash-1' },
  };
}

async function makeStaffMember(ws: Workspace): Promise<SessionContext> {
  const suffix = randomUUID().slice(0, 8);
  const userId = randomUUID();
  const email = `forms-staff-${suffix}@example.test`;
  await sqlDirect`
    insert into auth.users (id, email) values (${userId}, ${email})
  `;
  authUserIds.push(userId);
  const [member] = await sqlDirect<{ id: string }[]>`
    insert into public.members (tenant_id, user_id, email, display_name, role)
    values (${ws.tenantId}, ${userId}, ${email}, 'Sam Staff', 'staff')
    returning id::text as id
  `;
  if (!member) throw new Error('makeStaffMember: insert returned no member');
  return {
    userId,
    tenantId: ws.tenantId,
    memberId: member.id,
    role: 'staff',
    actorType: 'member',
  };
}

async function auditRevealCount(tenantId: string): Promise<number> {
  const [row] = await sqlDirect<Array<{ n: number }>>`
    select count(*)::int as n from public.audit_log
     where tenant_id = ${tenantId} and action = 'form.reveal'
  `;
  return row?.n ?? 0;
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
    await getDb().$client.end();
    await getDirectDb().$client.end();
  }
});

describe('C7: check-in blocked by outstanding required form', () => {
  it(
    'blocked before submit (incl. after a validation refusal), allowed after token submit; builder freezes',
    async () => {
      const world = await setupFormWorld();

      // Builder surfaces: list counts + fields via member handlers.
      const listed = await listFormsHandler(
        { resolveContext: async () => ownerCtx(world) },
        {},
      );
      expect(listed.ok).toBe(true);
      if (listed.ok) {
        const summary = listed.data.find((f) => f.id === world.formId);
        expect(summary?.fieldCount).toBe(5);
        expect(summary?.submissionCount).toBe(0);
      }
      const detail = await getFormWithFieldsHandler(
        { resolveContext: async () => ownerCtx(world) },
        { formId: world.formId },
      );
      expect(detail.ok).toBe(true);
      if (detail.ok) {
        expect(detail.data.fields).toHaveLength(5);
        expect(
          detail.data.fields.find((f) => f.id === world.fieldIds.allergies)
            ?.isSensitive,
        ).toBe(true);
      }

      // Public render metadata before submit.
      const before = await getFormByTokenHandler({}, { token: world.token });
      expect(before.ok).toBe(true);
      if (before.ok) {
        expect(before.data.appointment.id).toBe(world.appointmentId);
        expect(before.data.form?.id).toBe(world.formId);
        expect(before.data.form?.existingSubmissionId).toBeNull();
        expect(before.data.form?.fields).toHaveLength(5);
        expect(before.data.hasOutstanding).toBe(true);
      }

      // Check-in refused while the form is outstanding.
      const refused = await checkInAppointmentHandler(
        { resolveContext: async () => ownerCtx(world) },
        { appointmentId: world.appointmentId },
      );
      expect(refused.ok).toBe(false);
      if (!refused.ok) {
        expect(refused.code).toBe('conflict');
        expect(refused.message).toContain('Form outstanding');
      }

      // Bad select option via the public token path: validation failure
      // with fieldErrors, nothing stored, still outstanding.
      const bad = await submitFormByTokenHandler(
        {},
        {
          token: world.token,
          answers: {
            ...goodAnswers(world),
            [world.fieldIds.hear]: 'carrier-pigeon',
          },
        },
      );
      expect(bad.ok).toBe(false);
      if (!bad.ok) {
        expect(bad.code).toBe('validation_failed');
        expect(bad.fieldErrors?.[world.fieldIds.hear]).toBeTruthy();
      }
      const stillOutstanding = await withOwner(world, async (ctx) =>
        hasOutstandingRequiredForm(ctx, world.appointmentId),
      );
      expect(stillOutstanding).toBe(true);
      const locked = await checkInAppointmentHandler(
        { resolveContext: async () => ownerCtx(world) },
        { appointmentId: world.appointmentId },
      );
      expect(locked.ok).toBe(false);

      // Valid submit unblocks check-in.
      const submitted = await submitFormByTokenHandler(
        {},
        { token: world.token, answers: goodAnswers(world) },
      );
      expect(submitted.ok).toBe(true);
      if (!submitted.ok) throw new Error(`submit failed: ${submitted.message}`);
      const submissionId = submitted.data.submissionId;

      const after = await getFormByTokenHandler({}, { token: world.token });
      expect(after.ok).toBe(true);
      if (after.ok) {
        expect(after.data.hasOutstanding).toBe(false);
        expect(after.data.form?.existingSubmissionId).toBe(submissionId);
      }

      // Ruling 7 freeze: structure edits after a submission refuse.
      const frozen = await saveFormFieldsHandler(
        { resolveContext: async () => ownerCtx(world) },
        {
          formId: world.formId,
          fields: [
            {
              type: 'text',
              label: 'Only field',
              isRequired: false,
              isSensitive: false,
            },
          ],
        },
      );
      expect(frozen.ok).toBe(false);
      if (!frozen.ok) {
        expect(frozen.code).toBe('conflict');
        expect(frozen.message).toContain('already has responses');
      }

      const checkedIn = await checkInAppointmentHandler(
        { resolveContext: async () => ownerCtx(world) },
        { appointmentId: world.appointmentId },
      );
      expect(checkedIn.ok).toBe(true);
      if (checkedIn.ok) {
        expect(checkedIn.data.status).toBe('in_progress');
      }
    },
    TIMEOUT,
  );

  it(
    'walk-in exemption: an in_progress appointment is never offered check-in',
    async () => {
      const world = await setupFormWorld();
      // A second, already-checked-in appointment with no submission:
      // the guard only applies to confirmed->in_progress.
      const [walked] = await sqlDirect<Array<{ id: string; start_at: string }>>`
        select to_char((date_trunc('hour', now()) + interval '5 hours')
                        at time zone 'UTC', 'YYYY-MM-DD"T"HH24:00:00Z') as start_at
      `;
      const [inserted] = await sqlDirect<Array<{ id: string }>>`
        insert into public.appointments (
          tenant_id, location_id, service_id, staff_profile_id, client_id,
          start_at, end_at, timezone, occupied_start_at, occupied_end_at,
          duration_minutes, service_name, service_price_minor,
          status, source, checked_in_at
        )
        values (
          ${world.tenantId}, ${world.locationId}, ${world.serviceId},
          ${world.staffId}, ${world.clientId},
          ${walked!.start_at}::timestamptz, (${walked!.start_at}::timestamptz + interval '1 hour'),
          'UTC', ${walked!.start_at}::timestamptz, (${walked!.start_at}::timestamptz + interval '1 hour'),
          60, 'Walk-in service', 4500,
          'in_progress'::public.appointment_status, 'admin', now()
        )
        returning id::text as id
      `;
      if (!inserted) throw new Error('walk-in insert returned no row');

      const outstanding = await withOwner(world, async (ctx) =>
        hasOutstandingRequiredForm(ctx, inserted.id),
      );
      expect(outstanding).toBe(true);

      const transitions = await withOwner(world, async (ctx) =>
        getAvailableTransitions(ctx, inserted.id, {
          kind: 'member',
          memberId: world.ownerMemberId,
          role: 'owner',
        }),
      );
      expect(transitions.map((t) => t.to)).not.toContain('in_progress');
    },
    TIMEOUT,
  );
});

describe('C6: sensitive answer encryption, masking, audited reveal', () => {
  it(
    'ciphertext at rest, masked read, owner reveal audits, staff reveal forbidden',
    async () => {
      const world = await setupFormWorld();
      const submitted = await submitFormByTokenHandler(
        {},
        { token: world.token, answers: goodAnswers(world) },
      );
      expect(submitted.ok).toBe(true);
      if (!submitted.ok) throw new Error(`submit failed: ${submitted.message}`);
      const submissionId = submitted.data.submissionId;

      // Raw storage: sensitive value is ciphertext, never plaintext;
      // the non-sensitive name stays readable.
      const [stored] = await sqlDirect<
        Array<{ answers: string; encrypted: boolean }>
      >`
        select answers::text as answers, encrypted
          from public.form_submissions where id = ${submissionId}
      `;
      expect(stored?.encrypted).toBe(true);
      expect(stored?.answers).toContain('enc:v1:');
      expect(stored?.answers).not.toContain(world.secret);
      expect(stored?.answers).toContain('Casey');

      // Masked member read: sensitive null + masked, others raw.
      const masked = await getAppointmentSubmissionHandler(
        { resolveContext: async () => ownerCtx(world) },
        { appointmentId: world.appointmentId },
      );
      expect(masked.ok).toBe(true);
      if (!masked.ok) throw new Error(`masked read failed: ${masked.message}`);
      expect(masked.data?.submissionId).toBe(submissionId);
      expect(masked.data?.encrypted).toBe(true);
      expect(masked.data?.answers[world.fieldIds.allergies]).toEqual({
        value: null,
        sensitive: true,
        masked: true,
      });
      expect(masked.data?.answers[world.fieldIds.name]).toEqual({
        value: 'Casey',
        sensitive: false,
      });
      expect(JSON.stringify(masked.data)).not.toContain(world.secret);

      // Reveal by the owner returns plaintext and writes one audit row.
      const before = await auditRevealCount(world.tenantId);
      const revealed = await revealAnswerHandler(
        { resolveContext: async () => ownerCtx(world) },
        { submissionId, fieldId: world.fieldIds.allergies },
      );
      expect(revealed.ok).toBe(true);
      if (!revealed.ok) throw new Error(`reveal failed: ${revealed.message}`);
      expect(revealed.data.value).toBe(world.secret);
      const afterCount = await auditRevealCount(world.tenantId);
      expect(afterCount).toBe(before + 1);
      const [audit] = await sqlDirect<
        Array<{ metadata: string; actor_member_id: string }>
      >`
        select metadata::text as metadata, actor_member_id::text as actor_member_id
          from public.audit_log
         where tenant_id = ${world.tenantId} and action = 'form.reveal'
         order by created_at desc
         limit 1
      `;
      expect(audit?.actor_member_id).toBe(world.ownerMemberId);
      expect(audit?.metadata).toContain(world.fieldIds.allergies);
      expect(audit?.metadata).toContain(world.formId);
      expect(audit?.metadata).not.toContain(world.secret);

      // Reveal of a non-sensitive answer conflicts.
      const notSensitive = await revealAnswerHandler(
        { resolveContext: async () => ownerCtx(world) },
        { submissionId, fieldId: world.fieldIds.name },
      );
      expect(notSensitive.ok).toBe(false);
      if (!notSensitive.ok) expect(notSensitive.code).toBe('conflict');

      // Staff (client:read:own, no read:all) cannot reveal.
      const staff = await makeStaffMember(world);
      const forbidden = await revealAnswerHandler(
        { resolveContext: async () => staff },
        { submissionId, fieldId: world.fieldIds.allergies },
      );
      expect(forbidden.ok).toBe(false);
      if (!forbidden.ok) expect(forbidden.code).toBe('forbidden');
      expect(await auditRevealCount(world.tenantId)).toBe(afterCount);
    },
    TIMEOUT,
  );
});
