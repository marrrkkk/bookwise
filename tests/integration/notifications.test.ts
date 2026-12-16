// Prerequisite: run `npm run db:reset` first (migrations through 0038
// applied). Phase 8 P4 proof for the notification system: template
// seeding/versioning, scheduling on booking lifecycle, and the send
// window rules — job-01 (skipped_late), job-06 (sent + provider id),
// job-07 (hard bounce flags the client), job-08 (opt-out suppression
// vs transactional bypass), job-09 (quiet-hours single defer).
// Providers are the comms stubs (handler injection simulates bounces).
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { Temporal } from 'temporal-polyfill';
import { afterAll, describe, expect, it } from 'vitest';
import {
  BounceError,
  StubEmailProvider,
  renderTemplate,
} from '../../lib/comms/email';
import { StubSmsProvider, segmentCount } from '../../lib/comms/sms';
import { getDb } from '../../lib/db/client';
import { withPrivileged } from '../../lib/db/privileged';
import {
  ensureDefaultTemplates,
  listTemplates,
  scheduleAppointmentNotifications,
  sendDelivery,
  updateTemplate,
  type NotificationContext,
} from '../../lib/domain/notifications/service';

const DIRECT_DATABASE_URL =
  process.env.DATABASE_URL_DIRECT ??
  process.env.DATABASE_URL ??
  'postgres://postgres@127.0.0.1:5432/bookwise';

const sqlDirect = postgres(DIRECT_DATABASE_URL);
const tenantIds: string[] = [];
const authUserIds: string[] = [];
const TIMEOUT = 30_000;

function uniq(prefix: string): string {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}

interface World {
  tenantId: string;
  ownerUserId: string;
  locationId: string;
  serviceId: string;
  clientId: string;
  clientEmail: string;
  staffProfileId: string;
}

interface WorldOpts {
  smsEnabled?: boolean;
  quietStart?: string;
  quietEnd?: string;
  marketingEmail?: boolean;
  marketingSms?: boolean;
}

async function makeWorld(opts: WorldOpts = {}): Promise<World> {
  const suffix = randomUUID().slice(0, 8);
  const ownerUserId = randomUUID();
  await sqlDirect`
    insert into auth.users (id, email)
    values (${ownerUserId}, ${`notify-owner-${suffix}@example.test`})
  `;
  authUserIds.push(ownerUserId);
  const [tenant] = await sqlDirect<{ id: string }[]>`
    insert into public.tenants (
      slug, name, timezone, currency, sms_enabled,
      quiet_hours_start, quiet_hours_end
    )
    values (
      ${uniq('notify-p8')}, 'Notifications Test', 'UTC', 'USD',
      ${opts.smsEnabled ?? false},
      ${opts.quietStart ?? '21:00'}, ${opts.quietEnd ?? '08:00'}
    )
    returning id
  `;
  if (!tenant) {
    throw new Error('tenant insert returned no row');
  }
  tenantIds.push(tenant.id);
  const [location] = await sqlDirect<{ id: string }[]>`
    insert into public.locations (tenant_id, name, timezone)
    values (${tenant.id}, 'Main', 'UTC')
    returning id
  `;
  const [service] = await sqlDirect<{ id: string }[]>`
    insert into public.services (tenant_id, kind, name, slug, duration_minutes, capacity)
    values (${tenant.id}, 'appointment', 'Test Service', ${uniq('svc')}, 60, 1)
    returning id
  `;
  const optedIn = (opts.marketingEmail ?? false) || (opts.marketingSms ?? false);
  const clientEmail = `${uniq('c')}@example.test`;
  const consentAt = optedIn ? new Date().toISOString() : null;
  const [client] = await sqlDirect<{ id: string }[]>`
    insert into public.clients (
      tenant_id, first_name, email, phone,
      marketing_email_opt_in, marketing_sms_opt_in, consent_at
    )
    values (
      ${tenant.id}, 'Casey', ${clientEmail}, ${`+1555${suffix}`},
      ${opts.marketingEmail ?? false}, ${opts.marketingSms ?? false},
      ${consentAt}
    )
    returning id
  `;
  const [ownerMember] = await sqlDirect<{ id: string }[]>`
    insert into public.members (tenant_id, user_id, email, display_name, role)
    values (${tenant.id}, ${ownerUserId}, ${`owner-${suffix}@example.test`}, 'Owner', 'owner')
    returning id
  `;
  const [staffMember] = await sqlDirect<{ id: string }[]>`
    insert into public.members (tenant_id, user_id, email, display_name, role)
    values (${tenant.id}, ${randomUUID()}, ${`m-${suffix}@example.test`}, 'Staff Member', 'staff')
    returning id
  `;
  const [staff] = staffMember
    ? await sqlDirect<{ id: string }[]>`
        insert into public.staff_profiles (tenant_id, member_id)
        values (${tenant.id}, ${staffMember.id})
        returning id
      `
    : [];
  if (!location || !service || !client || !ownerMember || !staff) {
    throw new Error('world fixture insert returned no row');
  }
  return {
    tenantId: tenant.id,
    ownerUserId,
    locationId: location.id,
    serviceId: service.id,
    clientId: client.id,
    clientEmail,
    staffProfileId: staff.id,
  };
}

async function inTx<T>(
  world: World,
  fn: (ctx: NotificationContext) => Promise<T>,
): Promise<T> {
  return withPrivileged(async ({ db }) =>
    fn({ tenantId: world.tenantId, db }),
  );
}

async function dbNow(): Promise<string> {
  const [row] = await sqlDirect<{ now_iso: string }[]>`
    select to_char(now() at time zone 'UTC',
                    'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as now_iso
  `;
  if (!row) {
    throw new Error('dbNow: no row');
  }
  return row.now_iso;
}

function offsetHours(iso: string, hours: number): string {
  // Instant.add rejects fractional units: go through minutes.
  return Temporal.Instant.from(iso)
    .add({ minutes: Math.round(hours * 60) })
    .toString();
}

async function insertAppointment(
  world: World,
  startAt: string,
  endAt: string,
): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.appointments (
      tenant_id, location_id, service_id, staff_profile_id, client_id,
      start_at, end_at, timezone, duration_minutes, service_name,
      service_price_minor, status, source
    )
    values (
      ${world.tenantId}, ${world.locationId}, ${world.serviceId},
      ${world.staffProfileId}, ${world.clientId},
      ${startAt}, ${endAt}, 'UTC',
      60, 'Test Service', 4500,
      'confirmed', 'admin'
    )
    returning id
  `;
  if (!row) {
    throw new Error('appointment insert returned no row');
  }
  return row.id;
}

interface DeliveryQueryRow {
  id: string;
  event: string;
  channel: string;
  status: string;
  dedupe_key: string;
  template_version: number;
  to_address: string;
}

async function deliveriesFor(
  world: World,
  appointmentId: string,
): Promise<DeliveryQueryRow[]> {
  return sqlDirect<DeliveryQueryRow[]>`
    select d.id::text as id, t.event::text as event,
           d.channel::text as channel, d.status::text as status,
           d.dedupe_key, d.template_version, d.to_address
      from public.notification_deliveries d
      join public.notification_templates t on t.id = d.template_id
     where d.tenant_id = ${world.tenantId}
       and d.appointment_id = ${appointmentId}
     order by d.created_at asc, d.id asc
  `;
}

async function sendJobsFor(world: World, appointmentId: string) {
  return sqlDirect<
    Array<{
      dedupe_key: string;
      run_at: string;
      payload: Record<string, unknown>;
    }>
  >`
    select j.dedupe_key,
           to_char(j.run_at at time zone 'UTC',
                   'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as run_at,
           j.payload
      from public.jobs j
     where j.tenant_id = ${world.tenantId}
       and j.kind = 'notify.send'
       and j.dedupe_key like ${`notify.send:%`}
       and exists (
         select 1 from public.notification_deliveries d
          where d.id::text = j.payload->>'deliveryId'
            and d.appointment_id = ${appointmentId}
       )
     order by j.created_at asc
  `;
}

async function deleteTenantWithMembers(id: string): Promise<void> {
  await sqlDirect`delete from public.jobs where tenant_id = ${id}`;
  await sqlDirect`delete from public.notification_deliveries where tenant_id = ${id}`;
  await sqlDirect`delete from public.notification_templates where tenant_id = ${id}`;
  await sqlDirect`delete from public.appointments where tenant_id = ${id}`;
  await sqlDirect`alter table public.members disable trigger tg_members__ensure_owner`;
  await sqlDirect`alter table public.outbox_events disable trigger tg_outbox_events__append_only`;
  try {
    await sqlDirect`delete from public.outbox_events where tenant_id = ${id}`;
    await sqlDirect`delete from public.tenants where id = ${id}`;
  } finally {
    await sqlDirect`alter table public.members enable trigger tg_members__ensure_owner`;
    await sqlDirect`alter table public.outbox_events enable trigger tg_outbox_events__append_only`;
  }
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
    await getDb().$client.end();
  }
}, TIMEOUT);

describe('notifications (job-01, job-06..09)', () => {
  it(
    'defaults: seeded once at version 1 (16 rows), listTemplates idempotent, announcement not seeded',
    async () => {
      const world = await makeWorld();
      const first = await inTx(world, (ctx) => ensureDefaultTemplates(ctx));
      expect(first).toBe(16);
      const second = await inTx(world, (ctx) => ensureDefaultTemplates(ctx));
      expect(second).toBe(0);

      const list1 = await inTx(world, (ctx) => listTemplates(ctx));
      const list2 = await inTx(world, (ctx) => listTemplates(ctx));
      expect(list1).toHaveLength(16);
      expect(list2).toHaveLength(16);
      expect(list1.every((t) => t.version === 1)).toBe(true);
      const events = list1.map((t) => t.event);
      expect(events).not.toContain('announcement');
      expect(new Set(events)).toContain('receipt');
      // Fee + receipt events are email-only in the §5.2 matrix.
      const smsEvents = list1
        .filter((t) => t.channel === 'sms')
        .map((t) => t.event);
      expect(smsEvents).not.toContain('receipt');
      expect(smsEvents).not.toContain('no_show_fee');
      expect(smsEvents).not.toContain('late_cancellation_fee');
      expect(smsEvents).toContain('review_request');
    },
    TIMEOUT,
  );

  it(
    'schedule on created: confirmed email due now, reminder at start-24h, no SMS while tenant SMS off; replay idempotent',
    async () => {
      const world = await makeWorld();
      const now = await dbNow();
      const startAt = offsetHours(now, 72);
      const appointmentId = await insertAppointment(
        world,
        startAt,
        offsetHours(now, 73),
      );

      const before = await dbNow();
      const result = await inTx(world, (ctx) =>
        scheduleAppointmentNotifications(ctx, appointmentId, 'created'),
      );
      const after = await dbNow();
      expect(result.queued).toBe(2);

      const deliveries = await deliveriesFor(world, appointmentId);
      expect(deliveries).toHaveLength(2);
      const confirmed = deliveries.find(
        (d) => d.event === 'booking_confirmed' && d.channel === 'email',
      );
      const reminder = deliveries.find(
        (d) => d.event === 'reminder' && d.channel === 'email',
      );
      expect(confirmed?.status).toBe('queued');
      expect(confirmed?.dedupe_key).toBe(
        `booking_confirmed:${appointmentId}:${confirmed?.dedupe_key.split(':')[2]}:email`,
      );
      expect(reminder?.status).toBe('queued');
      expect(deliveries.filter((d) => d.channel === 'sms')).toHaveLength(0);

      const jobs = await sendJobsFor(world, appointmentId);
      expect(jobs).toHaveLength(2);
      const confirmedJob = jobs.find(
        (j) =>
          j.dedupe_key === `notify.send:${confirmed?.id}` &&
          // run_at within [before-5s, after]
          Temporal.Instant.from(j.run_at).epochNanoseconds >=
            Temporal.Instant.from(before)
              .subtract({ seconds: 5 })
              .epochNanoseconds &&
          Temporal.Instant.from(j.run_at).epochNanoseconds <=
            Temporal.Instant.from(after).epochNanoseconds,
      );
      expect(confirmedJob).toBeTruthy();
      const reminderJob = jobs.find(
        (j) => j.dedupe_key === `notify.send:${reminder?.id}`,
      );
      const expectedReminder = Temporal.Instant.from(startAt)
        .subtract({ hours: 24 })
        .epochNanoseconds;
      expect(
        Temporal.Instant.from(reminderJob?.run_at ?? '').epochNanoseconds,
      ).toBe(expectedReminder);

      // Idempotent replay: same dedupe keys → no new rows.
      await inTx(world, (ctx) =>
        scheduleAppointmentNotifications(ctx, appointmentId, 'created'),
      );
      expect(await deliveriesFor(world, appointmentId)).toHaveLength(2);
      expect(await sendJobsFor(world, appointmentId)).toHaveLength(2);
    },
    TIMEOUT,
  );

  it(
    'job-06: sendDelivery hands off to the provider and records sent + provider_message_id',
    async () => {
      const world = await makeWorld();
      const now = await dbNow();
      const startAt = offsetHours(now, 72);
      const appointmentId = await insertAppointment(
        world,
        startAt,
        offsetHours(now, 73),
      );
      await inTx(world, (ctx) =>
        scheduleAppointmentNotifications(ctx, appointmentId, 'created'),
      );
      const [confirmed] = (await deliveriesFor(world, appointmentId)).filter(
        (d) => d.event === 'booking_confirmed' && d.channel === 'email',
      );
      if (!confirmed) {
        throw new Error('confirmed delivery missing');
      }

      const stub = new StubEmailProvider();
      const result = await inTx(world, (ctx) =>
        sendDelivery(ctx, confirmed.id, {
          email: stub,
          sms: new StubSmsProvider(),
        }),
      );
      expect(result.status).toBe('sent');
      expect(result.providerId).toBe('stub-email-1');
      expect(stub.sent).toHaveLength(1);
      expect(stub.sent[0]?.to).toBe(world.clientEmail);
      expect(stub.sent[0]?.fromAddress).toContain('.bookwise.app');
      expect(stub.sent[0]?.subject).toContain('Notifications Test');
      expect(stub.sent[0]?.html).toContain('Casey');
      expect(stub.sent[0]?.html).toContain(startAt.slice(0, 10));
      expect(stub.sent[0]?.html).toContain('/manage/');

      const [row] = await sqlDirect<
        Array<{
          status: string;
          provider: string;
          provider_message_id: string;
          attempts: number;
          sent_at: string | null;
        }>
      >`
        select status::text as status, provider, provider_message_id,
               attempts, sent_at::text as sent_at
          from public.notification_deliveries where id = ${confirmed.id}
      `;
      expect(row?.status).toBe('sent');
      expect(row?.provider).toBe('stub');
      expect(row?.provider_message_id).toBe('stub-email-1');
      expect(row?.attempts).toBe(1);
      expect(row?.sent_at).not.toBeNull();
    },
    TIMEOUT,
  );

  it(
    'job-01: reminder inside min_lead is skipped_late and the provider is never called',
    async () => {
      const world = await makeWorld();
      const now = await dbNow();
      const appointmentId = await insertAppointment(
        world,
        offsetHours(now, 0.17), // ~10 minutes out, inside the 30-min lead
        offsetHours(now, 1.17),
      );
      await inTx(world, (ctx) =>
        scheduleAppointmentNotifications(ctx, appointmentId, 'created'),
      );
      const [reminder] = (await deliveriesFor(world, appointmentId)).filter(
        (d) => d.event === 'reminder' && d.channel === 'email',
      );
      if (!reminder) {
        throw new Error('reminder delivery missing');
      }

      const stub = new StubEmailProvider();
      const result = await inTx(world, (ctx) =>
        sendDelivery(ctx, reminder.id, {
          email: stub,
          sms: new StubSmsProvider(),
        }),
      );
      expect(result.status).toBe('skipped_late');
      expect(stub.sent).toHaveLength(0);
      const [row] = await sqlDirect<{ status: string }[]>`
        select status::text as status
          from public.notification_deliveries where id = ${reminder.id}
      `;
      expect(row?.status).toBe('skipped_late');
    },
    TIMEOUT,
  );

  it(
    'job-07: hard bounce flags clients.email_bounced_at; next email is suppressed without a provider call',
    async () => {
      const world = await makeWorld();
      const now = await dbNow();
      const appt1 = await insertAppointment(
        world,
        offsetHours(now, 72),
        offsetHours(now, 73),
      );
      await inTx(world, (ctx) =>
        scheduleAppointmentNotifications(ctx, appt1, 'created'),
      );
      const [confirmed1] = (await deliveriesFor(world, appt1)).filter(
        (d) => d.event === 'booking_confirmed',
      );
      if (!confirmed1) {
        throw new Error('first confirmed delivery missing');
      }
      const bouncing = new StubEmailProvider(async () => {
        throw new BounceError();
      });
      const bounced = await inTx(world, (ctx) =>
        sendDelivery(ctx, confirmed1.id, {
          email: bouncing,
          sms: new StubSmsProvider(),
        }),
      );
      expect(bounced.status).toBe('bounced');
      const [client] = await sqlDirect<
        Array<{ email_bounced_at: string | null }>
      >`
        select email_bounced_at::text as email_bounced_at
          from public.clients where id = ${world.clientId}
      `;
      expect(client?.email_bounced_at).not.toBeNull();

      const appt2 = await insertAppointment(
        world,
        offsetHours(now, 96),
        offsetHours(now, 97),
      );
      await inTx(world, (ctx) =>
        scheduleAppointmentNotifications(ctx, appt2, 'created'),
      );
      const [confirmed2] = (await deliveriesFor(world, appt2)).filter(
        (d) => d.event === 'booking_confirmed',
      );
      if (!confirmed2) {
        throw new Error('second confirmed delivery missing');
      }
      const clean = new StubEmailProvider();
      const suppressed = await inTx(world, (ctx) =>
        sendDelivery(ctx, confirmed2.id, {
          email: clean,
          sms: new StubSmsProvider(),
        }),
      );
      expect(suppressed.status).toBe('suppressed');
      expect(clean.sent).toHaveLength(0);
    },
    TIMEOUT,
  );

  it(
    'job-08: transactional reminder sends despite opt-out; announcement delivery is suppressed',
    async () => {
      const world = await makeWorld(); // marketing opt-ins default false
      const now = await dbNow();
      const appointmentId = await insertAppointment(
        world,
        offsetHours(now, 72),
        offsetHours(now, 73),
      );
      await inTx(world, (ctx) =>
        scheduleAppointmentNotifications(ctx, appointmentId, 'created'),
      );
      const [reminder] = (await deliveriesFor(world, appointmentId)).filter(
        (d) => d.event === 'reminder',
      );
      if (!reminder) {
        throw new Error('reminder delivery missing');
      }
      const stub = new StubEmailProvider();
      const sent = await inTx(world, (ctx) =>
        sendDelivery(ctx, reminder.id, {
          email: stub,
          sms: new StubSmsProvider(),
        }),
      );
      expect(sent.status).toBe('sent');
      expect(stub.sent).toHaveLength(1);

      // Announcement is never seeded (Ruling 12); insert one manually to
      // prove the non-transactional opt-out gate at send time.
      const [template] = await sqlDirect<{ id: string }[]>`
        insert into public.notification_templates (
          tenant_id, event, channel, subject, body_html, version
        )
        values (${world.tenantId}, 'announcement', 'email', 'News',
                '<p>Hi</p>', 1)
        returning id
      `;
      if (!template) {
        throw new Error('announcement template insert returned no row');
      }
      const [delivery] = await sqlDirect<{ id: string }[]>`
        insert into public.notification_deliveries (
          tenant_id, client_id, template_id, template_version, channel,
          to_address, status, dedupe_key
        )
        values (
          ${world.tenantId}, ${world.clientId}, ${template.id}, 1, 'email',
          ${world.clientEmail}, 'queued', ${uniq('announcement-test')}
        )
        returning id
      `;
      if (!delivery) {
        throw new Error('announcement delivery insert returned no row');
      }
      const stub2 = new StubEmailProvider();
      const suppressed = await inTx(world, (ctx) =>
        sendDelivery(ctx, delivery.id, {
          email: stub2,
          sms: new StubSmsProvider(),
        }),
      );
      expect(suppressed.status).toBe('suppressed');
      expect(stub2.sent).toHaveLength(0);
    },
    TIMEOUT,
  );

  it(
    'job-09: SMS inside quiet hours defers once to the window end; second run sends',
    async () => {
      // Quiet window covering (almost) the whole UTC day: deterministic
      // at any test execution time.
      const world = await makeWorld({
        smsEnabled: true,
        quietStart: '00:00',
        quietEnd: '23:59',
      });
      const now = await dbNow();
      const appointmentId = await insertAppointment(
        world,
        offsetHours(now, 72),
        offsetHours(now, 73),
      );
      await inTx(world, (ctx) =>
        scheduleAppointmentNotifications(ctx, appointmentId, 'created'),
      );
      const [smsDelivery] = (await deliveriesFor(world, appointmentId)).filter(
        (d) => d.event === 'booking_confirmed' && d.channel === 'sms',
      );
      if (!smsDelivery) {
        throw new Error('sms confirmed delivery missing');
      }

      const stub = new StubSmsProvider();
      const before = await dbNow();
      const first = await inTx(world, (ctx) =>
        sendDelivery(ctx, smsDelivery.id, {
          email: new StubEmailProvider(),
          sms: stub,
        }),
      );
      expect(first.status).toBe('deferred');
      expect(first.runAt).toBeTruthy();
      expect(
        Temporal.Instant.from(first.runAt ?? '').epochNanoseconds >
          Temporal.Instant.from(before).epochNanoseconds,
      ).toBe(true);
      expect(stub.sent).toHaveLength(0);

      const jobs = await sendJobsFor(world, appointmentId);
      const job = jobs.find(
        (j) => j.dedupe_key === `notify.send:${smsDelivery.id}`,
      );
      expect(job?.payload.deferred).toBe(true);
      expect(
        Temporal.Instant.from(job?.run_at ?? '').epochNanoseconds,
      ).toBe(Temporal.Instant.from(first.runAt ?? '').epochNanoseconds);
      const [row] = await sqlDirect<{ status: string }[]>`
        select status::text as status
          from public.notification_deliveries where id = ${smsDelivery.id}
      `;
      expect(row?.status).toBe('queued');

      const second = await inTx(world, (ctx) =>
        sendDelivery(ctx, smsDelivery.id, {
          email: new StubEmailProvider(),
          sms: stub,
        }),
      );
      expect(second.status).toBe('sent');
      expect(stub.sent).toHaveLength(1);
      expect(stub.sent[0]?.body).toContain('Casey');
    },
    TIMEOUT,
  );

  it(
    'template edit inserts version 2, retains version 1, and new schedules reference v2',
    async () => {
      const world = await makeWorld();
      const templates = await inTx(world, (ctx) => listTemplates(ctx));
      const v1 = templates.find(
        (t) => t.event === 'booking_confirmed' && t.channel === 'email',
      );
      if (!v1) {
        throw new Error('v1 template missing');
      }
      const updated = await inTx(world, (ctx) =>
        updateTemplate(ctx, {
          templateId: v1.id,
          patch: { subject: 'A brand new subject' },
        }),
      );
      expect(updated.version).toBe(2);
      expect(updated.subject).toBe('A brand new subject');
      expect(updated.id).not.toBe(v1.id);

      const versions = await sqlDirect<
        Array<{ id: string; version: number; subject: string }>
      >`
        select id::text as id, version, subject
          from public.notification_templates
         where tenant_id = ${world.tenantId}
           and event = 'booking_confirmed' and channel = 'email'
         order by version asc
      `;
      expect(versions).toHaveLength(2);
      expect(versions[0]?.id).toBe(v1.id);
      expect(versions[0]?.subject).toBe(v1.subject);

      const relisted = await inTx(world, (ctx) => listTemplates(ctx));
      const current = relisted.find(
        (t) => t.event === 'booking_confirmed' && t.channel === 'email',
      );
      expect(current?.id).toBe(updated.id);

      const now = await dbNow();
      const appointmentId = await insertAppointment(
        world,
        offsetHours(now, 72),
        offsetHours(now, 73),
      );
      await inTx(world, (ctx) =>
        scheduleAppointmentNotifications(ctx, appointmentId, 'created'),
      );
      const [delivery] = (await deliveriesFor(world, appointmentId)).filter(
        (d) => d.event === 'booking_confirmed',
      );
      expect(delivery?.template_version).toBe(2);
    },
    TIMEOUT,
  );

  it(
    'cancelled lifecycle: queued reminders become skipped_status and the cancellation email queues',
    async () => {
      const world = await makeWorld();
      const now = await dbNow();
      const appointmentId = await insertAppointment(
        world,
        offsetHours(now, 72),
        offsetHours(now, 73),
      );
      await inTx(world, (ctx) =>
        scheduleAppointmentNotifications(ctx, appointmentId, 'created'),
      );
      await sqlDirect`
        update public.appointments set status = 'cancelled'
         where id = ${appointmentId}
      `;
      const result = await inTx(world, (ctx) =>
        scheduleAppointmentNotifications(ctx, appointmentId, 'cancelled'),
      );
      expect(result.skippedPending).toBeGreaterThanOrEqual(1);

      const deliveries = await deliveriesFor(world, appointmentId);
      const reminder = deliveries.find((d) => d.event === 'reminder');
      expect(reminder?.status).toBe('skipped_status');
      const cancelled = deliveries.find(
        (d) => d.event === 'booking_cancelled' && d.channel === 'email',
      );
      expect(cancelled?.status).toBe('queued');
    },
    TIMEOUT,
  );

  it('rendering: unknown variables render empty; segmentCount boundaries', () => {
    const rendered = renderTemplate(
      {
        subject: 'Hi {{nope}} {{client.first_name}}',
        bodyHtml: '<p>{{bogus}}</p>',
        bodyText: 'plain',
      },
      { 'client.first_name': 'Sam' },
    );
    expect(rendered.subject).toBe('Hi  Sam');
    expect(rendered.bodyHtml).toBe('<p></p>');

    expect(segmentCount('x'.repeat(160))).toBe(1);
    expect(segmentCount('x'.repeat(161))).toBe(2);
    expect(segmentCount('x'.repeat(306))).toBe(2);
    expect(segmentCount('x'.repeat(307))).toBe(3);
    expect(segmentCount('')).toBe(1);
  });
});
