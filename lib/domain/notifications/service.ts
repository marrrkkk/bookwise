import { sql, type SQL } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import {
  BounceError,
  buildManageUrl,
  renderTemplate,
  substituteVariables,
  createEmailPort,
  type EmailPort,
} from '@/lib/comms/email';
import { createSmsPort, type SmsPort } from '@/lib/comms/sms';
import { DEFAULT_TEMPLATES } from '@/lib/comms/defaults';
import { issueManageToken } from '../booking/manageBooking';
import { hasOutstandingRequiredForm } from '../forms/submissions';
import { formatMoney } from '@/lib/format/money';
import { enqueueJob } from '@/lib/jobs/enqueue';
import type { JobHandler } from '@/lib/jobs/types';
import type { Tx } from '../tenancy/context';
import { NotFoundError } from '../tenancy/errors';

// Notification service (07 §5): per-tenant versioned templates seeded
// from lib/comms/defaults, appointment scheduling into
// notification_deliveries + notify.send jobs, and the send-time window
// logic (§3.1): skipped_late inside min_lead, skipped_status when the
// appointment left pending/confirmed, one quiet-hours defer for SMS,
// opt-out suppression for non-transactional events, hard-bounce
// flagging (job-07).
//
// Delivery rows (0035) carry no payload/run_at/metadata columns, so two
// pieces of send-time state live on the privileged jobs row instead:
// the manage-token plaintext (issued at schedule time; the tokens
// table stores only its hash) and the quiet-hours `deferred` flag.
// Jobs are service-role only (0036), so the token never reaches a
// member-visible row or log; the send handler scrubs it from the job
// payload once the delivery reaches a terminal state.
//
// Every function runs on the caller's transaction with tenant-pinned
// SQL: member paths (withTenant) for template reads/edits, the
// privileged runner for scheduling/sending.

export interface NotificationContext {
  tenantId: string;
  db: Tx;
  // Current job id when invoked from the runner (lets sendDelivery find
  // its job payload even after a deferral re-enqueue).
  jobId?: string;
}

function iso(expr: string, alias: string): SQL {
  return sql.raw(
    `to_char(${expr} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as ${alias}`,
  );
}

// ---------------------------------------------------------------------
// Templates

export interface NotificationTemplate {
  id: string;
  event: string;
  channel: string;
  subject: string | null;
  bodyHtml: string | null;
  bodyText: string | null;
  isEnabled: boolean;
  sendOffsetMinutes: number | null;
  respectQuietHours: boolean;
  minLeadMinutes: number;
  version: number;
}

interface TemplateDbRow {
  id: string;
  event: string;
  channel: string;
  subject: string | null;
  body_html: string | null;
  body_text: string | null;
  is_enabled: boolean;
  send_offset_minutes: number | null;
  respect_quiet_hours: boolean;
  min_lead_minutes: number;
  version: number;
}

function toTemplate(row: TemplateDbRow): NotificationTemplate {
  return {
    id: row.id,
    event: row.event,
    channel: row.channel,
    subject: row.subject,
    bodyHtml: row.body_html,
    bodyText: row.body_text,
    isEnabled: row.is_enabled,
    sendOffsetMinutes: row.send_offset_minutes,
    respectQuietHours: row.respect_quiet_hours,
    minLeadMinutes: row.min_lead_minutes,
    version: row.version,
  };
}

const TEMPLATE_COLUMNS = sql`
  id::text as id, event::text as event, channel::text as channel,
  subject, body_html, body_text, is_enabled, send_offset_minutes,
  respect_quiet_hours, min_lead_minutes, version
`;

// Seed version 1 for every default (event, channel) the tenant has no
// row for yet — ANY version counts, so an edited template is never
// re-seeded. Idempotent; returns how many rows were inserted.
export async function ensureDefaultTemplates(
  ctx: NotificationContext,
): Promise<number> {
  let seeded = 0;
  for (const template of DEFAULT_TEMPLATES) {
    const rows = (await ctx.db.execute(sql`
      insert into public.notification_templates (
        tenant_id, event, channel, subject, body_html, body_text,
        is_enabled, send_offset_minutes, respect_quiet_hours,
        min_lead_minutes, version
      )
      select ${ctx.tenantId}, ${template.event}, ${template.channel},
             ${template.subject ?? null}, ${template.bodyHtml ?? null},
             ${template.bodyText ?? null}, true,
             ${template.sendOffsetMinutes}, ${template.respectQuietHours},
             ${template.minLeadMinutes}, 1
       where not exists (
         select 1 from public.notification_templates cur
          where cur.tenant_id = ${ctx.tenantId}
            and cur.event = ${template.event}
            and cur.channel = ${template.channel}
       )
      on conflict (tenant_id, event, channel, version) do nothing
      returning id::text as id
    `)) as unknown as Array<{ id: string }>;
    if (rows[0]) {
      seeded += 1;
    }
  }
  return seeded;
}

async function listCurrentTemplates(
  ctx: NotificationContext,
): Promise<NotificationTemplate[]> {
  const rows = (await ctx.db.execute(sql`
    select distinct on (event, channel) ${TEMPLATE_COLUMNS}
      from public.notification_templates
     where tenant_id = ${ctx.tenantId}
     order by event asc, channel asc, version desc
  `)) as unknown as TemplateDbRow[];
  return rows.map(toTemplate);
}

// Seed defaults on first use, then return the current version of every
// (event, channel), ordered by event.
export async function listTemplates(
  ctx: NotificationContext,
): Promise<NotificationTemplate[]> {
  await ensureDefaultTemplates(ctx);
  return listCurrentTemplates(ctx);
}

export interface NotificationTemplatePatch {
  subject?: string | null;
  bodyHtml?: string | null;
  bodyText?: string | null;
  sendOffsetMinutes?: number | null;
  respectQuietHours?: boolean;
  minLeadMinutes?: number;
  isEnabled?: boolean;
}

async function loadTemplateById(
  ctx: NotificationContext,
  templateId: string,
): Promise<TemplateDbRow | null> {
  const rows = (await ctx.db.execute(sql`
    select ${TEMPLATE_COLUMNS}
      from public.notification_templates
     where id = ${templateId} and tenant_id = ${ctx.tenantId}
     limit 1
  `)) as unknown as TemplateDbRow[];
  return rows[0] ?? null;
}

async function loadCurrentTemplateRow(
  ctx: NotificationContext,
  event: string,
  channel: string,
): Promise<TemplateDbRow | null> {
  const rows = (await ctx.db.execute(sql`
    select ${TEMPLATE_COLUMNS}
      from public.notification_templates
     where tenant_id = ${ctx.tenantId} and event = ${event}
       and channel = ${channel}
     order by version desc
     limit 1
  `)) as unknown as TemplateDbRow[];
  return rows[0] ?? null;
}

// Content edits (subject/body/offset/quiet/min-lead) INSERT a new
// version (max+1) carrying the merged fields and the enabled state;
// old versions stay so deliveries can reference exactly what was sent.
// The is_enabled toggle alone updates the current version row in
// place — flipping a switch is not a wording change (documented
// choice). The templateId identifies the (event, channel); edits
// always apply on top of the current version.
export async function updateTemplate(
  ctx: NotificationContext,
  input: { templateId: string; patch: NotificationTemplatePatch },
): Promise<NotificationTemplate> {
  const loaded = await loadTemplateById(ctx, input.templateId);
  if (!loaded) {
    throw new NotFoundError('Notification template not found');
  }
  const current =
    (await loadCurrentTemplateRow(ctx, loaded.event, loaded.channel)) ?? loaded;
  const { patch } = input;
  const hasContentChange = [
    patch.subject,
    patch.bodyHtml,
    patch.bodyText,
    patch.sendOffsetMinutes,
    patch.respectQuietHours,
    patch.minLeadMinutes,
  ].some((value) => value !== undefined);

  if (!hasContentChange) {
    if (
      patch.isEnabled !== undefined &&
      patch.isEnabled !== current.is_enabled
    ) {
      await ctx.db.execute(sql`
        update public.notification_templates
           set is_enabled = ${patch.isEnabled}
         where id = ${current.id} and tenant_id = ${ctx.tenantId}
      `);
      return { ...toTemplate(current), isEnabled: patch.isEnabled };
    }
    return toTemplate(current);
  }

  const merged = {
    subject: patch.subject !== undefined ? patch.subject : current.subject,
    bodyHtml: patch.bodyHtml !== undefined ? patch.bodyHtml : current.body_html,
    bodyText: patch.bodyText !== undefined ? patch.bodyText : current.body_text,
    sendOffsetMinutes:
      patch.sendOffsetMinutes !== undefined
        ? patch.sendOffsetMinutes
        : current.send_offset_minutes,
    respectQuietHours:
      patch.respectQuietHours !== undefined
        ? patch.respectQuietHours
        : current.respect_quiet_hours,
    minLeadMinutes:
      patch.minLeadMinutes !== undefined
        ? patch.minLeadMinutes
        : current.min_lead_minutes,
  };
  if (current.channel === 'email' && (!merged.subject || !merged.bodyHtml)) {
    throw new Error('Email templates need a subject and body');
  }
  if (current.channel === 'sms' && !merged.bodyText) {
    throw new Error('Text templates need a body');
  }

  const rows = (await ctx.db.execute(sql`
    insert into public.notification_templates (
      tenant_id, event, channel, subject, body_html, body_text,
      is_enabled, send_offset_minutes, respect_quiet_hours,
      min_lead_minutes, version
    )
    values (
      ${ctx.tenantId}, ${current.event}, ${current.channel},
      ${merged.subject}, ${merged.bodyHtml}, ${merged.bodyText},
      ${patch.isEnabled ?? current.is_enabled},
      ${merged.sendOffsetMinutes}, ${merged.respectQuietHours},
      ${merged.minLeadMinutes}, ${current.version + 1}
    )
    returning ${TEMPLATE_COLUMNS}
  `)) as unknown as TemplateDbRow[];
  const created = rows[0];
  if (!created) {
    throw new Error('updateTemplate: insert returned no row');
  }
  return toTemplate(created);
}

// ---------------------------------------------------------------------
// Tenant notification settings + delivery log reads

export interface TenantNotificationSettings {
  slug: string;
  name: string;
  timezone: string;
  currency: string;
  smsEnabled: boolean;
  quietHoursStart: string;
  quietHoursEnd: string;
  dbNow: string;
}

export async function getTenantNotificationSettings(
  ctx: NotificationContext,
): Promise<TenantNotificationSettings> {
  const rows = (await ctx.db.execute(sql`
    select slug::text as slug, name, timezone, currency::text as currency,
           sms_enabled,
           quiet_hours_start::text as quiet_hours_start,
           quiet_hours_end::text as quiet_hours_end,
           ${iso('now()', 'db_now')}
      from public.tenants
     where id = ${ctx.tenantId}
     limit 1
  `)) as unknown as Array<{
    slug: string;
    name: string;
    timezone: string;
    currency: string;
    sms_enabled: boolean;
    quiet_hours_start: string;
    quiet_hours_end: string;
    db_now: string;
  }>;
  const row = rows[0];
  if (!row) {
    throw new NotFoundError('Workspace not found');
  }
  return {
    slug: row.slug,
    name: row.name,
    timezone: row.timezone,
    currency: row.currency.trim(),
    smsEnabled: row.sms_enabled,
    quietHoursStart: row.quiet_hours_start,
    quietHoursEnd: row.quiet_hours_end,
    dbNow: row.db_now,
  };
}

export async function setTenantSmsEnabled(
  ctx: NotificationContext,
  enabled: boolean,
): Promise<{ smsEnabled: boolean }> {
  await ctx.db.execute(sql`
    update public.tenants
       set sms_enabled = ${enabled}
     where id = ${ctx.tenantId}
  `);
  return { smsEnabled: enabled };
}

export interface NotificationDeliveryLogRow {
  id: string;
  event: string | null;
  channel: string;
  toAddress: string;
  status: string;
  provider: string | null;
  providerMessageId: string | null;
  error: string | null;
  attempts: number;
  templateVersion: number | null;
  sentAt: string | null;
  createdAt: string;
}

export async function listDeliveries(
  ctx: NotificationContext,
  limit = 50,
): Promise<NotificationDeliveryLogRow[]> {
  const rows = (await ctx.db.execute(sql`
    select d.id::text as id, t.event::text as event,
           d.channel::text as channel, d.to_address, d.status::text as status,
           d.provider, d.provider_message_id, d.error, d.attempts,
           d.template_version,
           ${iso('d.sent_at', 'sent_at')}, ${iso('d.created_at', 'created_at')}
      from public.notification_deliveries d
      left join public.notification_templates t on t.id = d.template_id
     where d.tenant_id = ${ctx.tenantId}
     order by d.created_at desc, d.id desc
     limit ${limit}
  `)) as unknown as Array<{
    id: string;
    event: string | null;
    channel: string;
    to_address: string;
    status: string;
    provider: string | null;
    provider_message_id: string | null;
    error: string | null;
    attempts: number;
    template_version: number | null;
    sent_at: string | null;
    created_at: string;
  }>;
  return rows.map((row) => ({
    id: row.id,
    event: row.event,
    channel: row.channel,
    toAddress: row.to_address,
    status: row.status,
    provider: row.provider,
    providerMessageId: row.provider_message_id,
    error: row.error,
    attempts: row.attempts,
    templateVersion: row.template_version,
    sentAt: row.sent_at,
    createdAt: row.created_at,
  }));
}

// ---------------------------------------------------------------------
// Scheduling (notify.schedule_appointment)

export type NotificationLifecycle = 'created' | 'rescheduled' | 'cancelled';

export interface ScheduleNotificationsResult {
  queued: number;
  deliveryIds: string[];
  skippedPending: number;
}

interface AppointmentBundle {
  id: string;
  status: string;
  startAt: string;
  endAt: string;
  timezone: string;
  serviceName: string;
  priceMinorText: string;
  addonsTotalMinorText: string;
  clientId: string;
  rescheduledFromId: string | null;
  firstName: string;
  clientEmail: string | null;
  clientPhone: string | null;
  marketingEmailOptIn: boolean;
  marketingSmsOptIn: boolean;
  emailBouncedAt: string | null;
  staffName: string | null;
  businessAddress: string;
  policyText: string | null;
  dbNow: string;
}

async function loadAppointmentBundle(
  ctx: NotificationContext,
  appointmentId: string,
): Promise<AppointmentBundle | null> {
  const rows = (await ctx.db.execute(sql`
    select a.id::text as id, a.status::text as status,
           ${iso('a.start_at', 'start_at')}, ${iso('a.end_at', 'end_at')},
           a.timezone, a.service_name,
           a.service_price_minor::text as price_text,
           a.addons_total_minor::text as addons_text,
           a.client_id::text as client_id,
           a.rescheduled_from_id::text as rescheduled_from_id,
           c.first_name, c.email::text as client_email, c.phone as client_phone,
           c.marketing_email_opt_in, c.marketing_sms_opt_in,
           ${iso('c.email_bounced_at', 'email_bounced_at')},
           m.display_name as staff_name,
           coalesce(l.address_line1, '') as addr1,
           coalesce(l.address_line2, '') as addr2,
           coalesce(l.city, '') as addr_city,
           coalesce(l.region, '') as addr_region,
           coalesce(l.postal_code, '') as addr_postal,
           coalesce(l.country_code::text, '') as addr_country,
           l.name as location_name,
           p.terms_text as policy_text,
           ${iso('now()', 'db_now')}
      from public.appointments a
      join public.clients c
        on c.id = a.client_id and c.tenant_id = a.tenant_id
      join public.locations l
        on l.id = a.location_id and l.tenant_id = a.tenant_id
      left join public.staff_profiles sp on sp.id = a.staff_profile_id
      left join public.members m on m.id = sp.member_id
      left join public.cancellation_policies p on p.id = a.policy_version_id
     where a.id = ${appointmentId} and a.tenant_id = ${ctx.tenantId}
     limit 1
  `)) as unknown as Array<{
    id: string;
    status: string;
    start_at: string;
    end_at: string;
    timezone: string;
    service_name: string;
    price_text: string;
    addons_text: string;
    client_id: string;
    rescheduled_from_id: string | null;
    first_name: string;
    client_email: string | null;
    client_phone: string | null;
    marketing_email_opt_in: boolean;
    marketing_sms_opt_in: boolean;
    email_bounced_at: string | null;
    staff_name: string | null;
    addr1: string;
    addr2: string;
    addr_city: string;
    addr_region: string;
    addr_postal: string;
    addr_country: string;
    location_name: string;
    policy_text: string | null;
    db_now: string;
  }>;
  const row = rows[0];
  if (!row) {
    return null;
  }
  const address = [
    row.addr1,
    row.addr2,
    row.addr_city,
    row.addr_region,
    row.addr_postal,
    row.addr_country,
  ]
    .map((part) => part.trim())
    .filter((part) => part !== '')
    .join(', ');
  return {
    id: row.id,
    status: row.status,
    startAt: row.start_at,
    endAt: row.end_at,
    timezone: row.timezone,
    serviceName: row.service_name,
    priceMinorText: row.price_text,
    addonsTotalMinorText: row.addons_text,
    clientId: row.client_id,
    rescheduledFromId: row.rescheduled_from_id,
    firstName: row.first_name,
    clientEmail: row.client_email,
    clientPhone: row.client_phone,
    marketingEmailOptIn: row.marketing_email_opt_in,
    marketingSmsOptIn: row.marketing_sms_opt_in,
    emailBouncedAt: row.email_bounced_at,
    staffName: row.staff_name,
    businessAddress: address !== '' ? address : row.location_name,
    policyText: row.policy_text,
    dbNow: row.db_now,
  };
}

// Time-anchored deliveries (reminder/form_reminder) still queued for
// an appointment that was cancelled, or superseded by a reschedule,
// become skipped_status in place; their jobs then no-op at send time.
async function skipPendingTimeBasedDeliveries(
  ctx: NotificationContext,
  appointmentId: string,
): Promise<number> {
  const rows = (await ctx.db.execute(sql`
    update public.notification_deliveries d
       set status = 'skipped_status',
           error = 'Appointment is no longer scheduled'
      from public.notification_templates t
     where t.id = d.template_id
       and d.tenant_id = ${ctx.tenantId}
       and d.appointment_id = ${appointmentId}
       and d.status = 'queued'
       and t.event in ('reminder', 'form_reminder')
    returning d.id::text as id
  `)) as unknown as Array<{ id: string }>;
  return rows.length;
}

async function insertDeliveryQueued(
  ctx: NotificationContext,
  input: {
    appointmentId: string;
    clientId: string;
    template: NotificationTemplate;
    toAddress: string;
    dedupeKey: string;
  },
): Promise<string> {
  const rows = (await ctx.db.execute(sql`
    insert into public.notification_deliveries (
      tenant_id, appointment_id, client_id, template_id, template_version,
      channel, to_address, status, dedupe_key
    )
    values (
      ${ctx.tenantId}, ${input.appointmentId}, ${input.clientId},
      ${input.template.id}, ${input.template.version},
      ${input.template.channel}, ${input.toAddress}, 'queued',
      ${input.dedupeKey}
    )
    on conflict (dedupe_key) do nothing
    returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  if (rows[0]) {
    return rows[0].id;
  }
  const existing = (await ctx.db.execute(sql`
    select id::text as id
      from public.notification_deliveries
     where tenant_id = ${ctx.tenantId} and dedupe_key = ${input.dedupeKey}
     limit 1
  `)) as unknown as Array<{ id: string }>;
  const id = existing[0]?.id;
  if (!id) {
    throw new Error('scheduleAppointmentNotifications: delivery insert lost');
  }
  return id;
}

// Queue every enabled template for the lifecycle's events:
//  created     → booking_confirmed (now) + reminder (start+offset)
//                + form_reminder at start−48h only while a required
//                form is outstanding (Phase 7 forms check)
//  rescheduled → old appointment's queued reminders skipped, then
//                booking_rescheduled (now) + reminders for the new row
//  cancelled   → queued reminders skipped, booking_cancelled (now)
// SMS templates queue only when the tenant has SMS enabled and the
// client has a phone; email only with an address. One manage token is
// issued per scheduling call and carried on the (privileged) email job
// payloads — see the file header.
export async function scheduleAppointmentNotifications(
  ctx: NotificationContext,
  appointmentId: string,
  lifecycle: NotificationLifecycle,
): Promise<ScheduleNotificationsResult> {
  await ensureDefaultTemplates(ctx);
  const bundle = await loadAppointmentBundle(ctx, appointmentId);
  if (!bundle) {
    return { queued: 0, deliveryIds: [], skippedPending: 0 };
  }
  const settings = await getTenantNotificationSettings(ctx);

  let skippedPending = 0;
  if (lifecycle === 'cancelled') {
    skippedPending = await skipPendingTimeBasedDeliveries(ctx, appointmentId);
  } else if (lifecycle === 'rescheduled' && bundle.rescheduledFromId) {
    skippedPending = await skipPendingTimeBasedDeliveries(
      ctx,
      bundle.rescheduledFromId,
    );
  }

  const wanted = new Set<string>();
  if (lifecycle === 'created') {
    wanted.add('booking_confirmed');
    wanted.add('reminder');
    if (await hasOutstandingRequiredForm(ctx, appointmentId)) {
      wanted.add('form_reminder');
    }
  } else if (lifecycle === 'rescheduled') {
    wanted.add('booking_rescheduled');
    wanted.add('reminder');
    if (await hasOutstandingRequiredForm(ctx, appointmentId)) {
      wanted.add('form_reminder');
    }
  } else {
    wanted.add('booking_cancelled');
  }

  const templates = (await listCurrentTemplates(ctx)).filter(
    (template) => template.isEnabled && wanted.has(template.event),
  );

  let manageToken: string | null = null;
  if (templates.some((template) => template.channel === 'email')) {
    const issued = await issueManageToken(
      { tenantId: ctx.tenantId, db: ctx.db },
      appointmentId,
    );
    manageToken = issued.token;
  }

  const deliveryIds: string[] = [];
  for (const template of templates) {
    const isEmail = template.channel === 'email';
    if (isEmail && !bundle.clientEmail) {
      continue;
    }
    if (!isEmail && (!settings.smsEnabled || !bundle.clientPhone)) {
      continue;
    }
    const toAddress = isEmail
      ? (bundle.clientEmail as string)
      : (bundle.clientPhone as string);
    const anchor =
      template.event === 'reminder' || template.event === 'form_reminder'
        ? bundle.startAt
        : bundle.dbNow;
    const sendAt = Temporal.Instant.from(anchor)
      .add({ minutes: template.sendOffsetMinutes ?? 0 })
      .toString();
    const dedupeKey = `${template.event}:${appointmentId}:${template.id}:${template.channel}`;
    const deliveryId = await insertDeliveryQueued(ctx, {
      appointmentId,
      clientId: bundle.clientId,
      template,
      toAddress,
      dedupeKey,
    });
    await enqueueJob(ctx.db, {
      tenantId: ctx.tenantId,
      kind: 'notify.send',
      payload: {
        deliveryId,
        ...(isEmail && manageToken ? { manageToken } : {}),
      },
      dedupeKey: `notify.send:${deliveryId}`,
      runAtISO: sendAt,
    });
    deliveryIds.push(deliveryId);
  }
  return { queued: deliveryIds.length, deliveryIds, skippedPending };
}

// ---------------------------------------------------------------------
// Sending (notify.send) — the §3.1 window rules

// Events that always send regardless of marketing opt-out (§5.1:
// transactional messages are always allowed).
export const TRANSACTIONAL_EVENTS = new Set([
  'booking_confirmed',
  'booking_rescheduled',
  'booking_cancelled',
  'receipt',
  'form_reminder',
  'reminder',
  'late_cancellation_fee',
  'no_show_fee',
]);

// Events that only make sense while the appointment is still live.
// booking_cancelled is exempt by construction (the appointment IS
// cancelled when it sends); receipt/review/fees fire after the visit.
const LIVE_EVENTS = new Set([
  'booking_confirmed',
  'booking_rescheduled',
  'reminder',
  'form_reminder',
]);

export interface NotificationPorts {
  email: EmailPort;
  sms: SmsPort;
}

export type SendDeliveryStatus =
  | 'sent'
  | 'bounced'
  | 'suppressed'
  | 'skipped_late'
  | 'skipped_status'
  | 'deferred'
  | 'already_terminal';

export interface SendDeliveryResult {
  deliveryId: string;
  status: SendDeliveryStatus;
  providerId?: string;
  runAt?: string;
}

interface DeliveryRow {
  id: string;
  channel: string;
  toAddress: string;
  status: string;
  appointmentId: string | null;
  clientId: string | null;
  templateId: string | null;
  event: string | null;
  subject: string | null;
  bodyHtml: string | null;
  bodyText: string | null;
  respectQuietHours: boolean;
  minLeadMinutes: number;
}

async function loadDelivery(
  ctx: NotificationContext,
  deliveryId: string,
): Promise<DeliveryRow | null> {
  const rows = (await ctx.db.execute(sql`
    select d.id::text as id, d.channel::text as channel, d.to_address,
           d.status::text as status,
           d.appointment_id::text as appointment_id,
           d.client_id::text as client_id,
           d.template_id::text as template_id,
           t.event::text as event, t.subject, t.body_html, t.body_text,
           t.respect_quiet_hours, t.min_lead_minutes
      from public.notification_deliveries d
      left join public.notification_templates t on t.id = d.template_id
     where d.id = ${deliveryId} and d.tenant_id = ${ctx.tenantId}
     limit 1
  `)) as unknown as Array<{
    id: string;
    channel: string;
    to_address: string;
    status: string;
    appointment_id: string | null;
    client_id: string | null;
    template_id: string | null;
    event: string | null;
    subject: string | null;
    body_html: string | null;
    body_text: string | null;
    respect_quiet_hours: boolean | null;
    min_lead_minutes: number | null;
  }>;
  const row = rows[0];
  if (!row) {
    return null;
  }
  return {
    id: row.id,
    channel: row.channel,
    toAddress: row.to_address,
    status: row.status,
    appointmentId: row.appointment_id,
    clientId: row.client_id,
    templateId: row.template_id,
    event: row.event,
    subject: row.subject,
    bodyHtml: row.body_html,
    bodyText: row.body_text,
    respectQuietHours: row.respect_quiet_hours ?? true,
    minLeadMinutes: row.min_lead_minutes ?? 30,
  };
}

interface ClientMini {
  id: string;
  firstName: string;
  marketingEmailOptIn: boolean;
  marketingSmsOptIn: boolean;
  emailBouncedAt: string | null;
}

async function loadClientMini(
  ctx: NotificationContext,
  clientId: string,
): Promise<ClientMini | null> {
  const rows = (await ctx.db.execute(sql`
    select id::text as id, first_name, marketing_email_opt_in,
           marketing_sms_opt_in, ${iso('email_bounced_at', 'email_bounced_at')}
      from public.clients
     where id = ${clientId} and tenant_id = ${ctx.tenantId}
     limit 1
  `)) as unknown as Array<{
    id: string;
    first_name: string;
    marketing_email_opt_in: boolean;
    marketing_sms_opt_in: boolean;
    email_bounced_at: string | null;
  }>;
  const row = rows[0];
  return row
    ? {
        id: row.id,
        firstName: row.first_name,
        marketingEmailOptIn: row.marketing_email_opt_in,
        marketingSmsOptIn: row.marketing_sms_opt_in,
        emailBouncedAt: row.email_bounced_at,
      }
    : null;
}

async function setDeliveryTerminal(
  ctx: NotificationContext,
  deliveryId: string,
  patch: {
    status: string;
    provider?: string | null;
    providerMessageId?: string | null;
    error?: string | null;
    incrementAttempts?: boolean;
  },
): Promise<void> {
  await ctx.db.execute(sql`
    update public.notification_deliveries
       set status = ${patch.status},
           provider = ${patch.provider ?? null},
           provider_message_id = ${patch.providerMessageId ?? null},
           error = ${patch.error ?? null},
           attempts = attempts + ${patch.incrementAttempts ? 1 : 0},
           sent_at = case when ${patch.status} = 'sent' then now()
                          else sent_at end
     where id = ${deliveryId} and tenant_id = ${ctx.tenantId}
       and status = 'queued'
  `);
}

interface JobPayloadRow {
  id: string;
  payload: Record<string, unknown>;
}

// The notify.send job carrying this delivery: found by dedupe key, or
// by the runner's current job id after a deferral re-enqueue.
async function loadDeliveryJob(
  ctx: NotificationContext,
  deliveryId: string,
): Promise<JobPayloadRow | null> {
  const byDedupe = (await ctx.db.execute(sql`
    select id::text as id, payload
      from public.jobs
     where tenant_id = ${ctx.tenantId}
       and dedupe_key = ${`notify.send:${deliveryId}`}
     limit 1
  `)) as unknown as JobPayloadRow[];
  if (byDedupe[0]) {
    return byDedupe[0];
  }
  if (ctx.jobId) {
    const byId = (await ctx.db.execute(sql`
      select id::text as id, payload
        from public.jobs
       where id = ${ctx.jobId} and tenant_id = ${ctx.tenantId}
       limit 1
    `)) as unknown as JobPayloadRow[];
    return byId[0] ?? null;
  }
  return null;
}

function parseTimeToMinutes(value: string): number {
  const [hours = '0', minutes = '0'] = value.split(':');
  return Number(hours) * 60 + Number(minutes);
}

interface QuietWindow {
  inside: boolean;
  // Next allowed instant (window end), set when inside.
  endsAt: string | null;
}

function quietWindowAt(
  nowISO: string,
  zone: string,
  start: string,
  end: string,
): QuietWindow {
  const startMin = parseTimeToMinutes(start);
  const endMin = parseTimeToMinutes(end);
  if (startMin === endMin) {
    return { inside: false, endsAt: null };
  }
  const zoned = Temporal.Instant.from(nowISO).toZonedDateTimeISO(zone);
  const nowMin = zoned.hour * 60 + zoned.minute;
  const wraps = startMin > endMin;
  const inside = wraps
    ? nowMin >= startMin || nowMin < endMin
    : nowMin >= startMin && nowMin < endMin;
  if (!inside) {
    return { inside: false, endsAt: null };
  }
  const endHour = Math.floor(endMin / 60);
  const endMinute = endMin % 60;
  const atEnd = (day: Temporal.ZonedDateTime) =>
    day.with({ hour: endHour, minute: endMinute, second: 0, millisecond: 0 });
  // Evening side of a wrapping window ends tomorrow; the morning side
  // (and any non-wrapping window) ends today.
  const endDay = wraps && nowMin >= startMin ? zoned.add({ days: 1 }) : zoned;
  return { inside: true, endsAt: atEnd(endDay).toInstant().toString() };
}

function buildVars(
  bundle: AppointmentBundle | null,
  client: ClientMini | null,
  tenant: TenantNotificationSettings,
  manageToken: string | null,
  amountDueMinor: number | null = null,
): Record<string, string> {
  let date = '';
  let time = '';
  if (bundle) {
    const zoned = Temporal.Instant.from(bundle.startAt).toZonedDateTimeISO(
      bundle.timezone,
    );
    date = zoned.toPlainDate().toString();
    time = `${String(zoned.hour).padStart(2, '0')}:${String(zoned.minute).padStart(2, '0')}`;
  }
  const totalMinor = bundle
    ? Number(bundle.priceMinorText) + Number(bundle.addonsTotalMinorText)
    : 0;
  return {
    'client.first_name': bundle?.firstName ?? client?.firstName ?? '',
    'appointment.date': date,
    'appointment.time': time,
    'appointment.timezone': bundle?.timezone ?? '',
    'service.name': bundle?.serviceName ?? '',
    'staff.name': bundle?.staffName ?? '',
    'business.name': tenant.name,
    'business.address': bundle?.businessAddress ?? '',
    manage_url: manageToken ? buildManageUrl(tenant.slug, manageToken) : '',
    policy_text: bundle?.policyText ?? '',
    // Phase 9 M6: fee deliveries carry their fee amount on the job
    // payload; when present it is the amount due, not the visit price.
    amount_due:
      amountDueMinor !== null
        ? formatMoney(amountDueMinor, tenant.currency)
        : bundle
          ? formatMoney(totalMinor, tenant.currency)
          : '',
  };
}

// Render + deliver one queued delivery through the injected ports
// (required param — handlers layer supplies the real adapters, tests
// supply fakes). Window rules (§3.1) resolve BEFORE any provider call:
// terminal skips written here commit with the caller's transaction;
// a provider throw (other than BounceError) propagates so the runner
// retries with backoff — nothing is written first, so a rollback
// cannot resurrect a half-marked delivery.
export async function sendDelivery(
  ctx: NotificationContext,
  deliveryId: string,
  ports: NotificationPorts,
): Promise<SendDeliveryResult> {
  const delivery = await loadDelivery(ctx, deliveryId);
  if (!delivery) {
    throw new NotFoundError('Notification delivery not found');
  }
  if (delivery.status !== 'queued') {
    return { deliveryId, status: 'already_terminal' };
  }
  const terminal = async (
    status: string,
    error: string,
  ): Promise<SendDeliveryResult> => {
    await setDeliveryTerminal(ctx, deliveryId, { status, error });
    return { deliveryId, status: status as SendDeliveryStatus };
  };

  if (!delivery.templateId || !delivery.event) {
    return terminal('suppressed', 'Template no longer exists');
  }
  const event = delivery.event;
  const bundle = delivery.appointmentId
    ? await loadAppointmentBundle(ctx, delivery.appointmentId)
    : null;
  const client =
    bundle !== null
      ? {
          id: bundle.clientId,
          firstName: bundle.firstName,
          marketingEmailOptIn: bundle.marketingEmailOptIn,
          marketingSmsOptIn: bundle.marketingSmsOptIn,
          emailBouncedAt: bundle.emailBouncedAt,
        }
      : delivery.clientId
        ? await loadClientMini(ctx, delivery.clientId)
        : null;
  const tenant = await getTenantNotificationSettings(ctx);
  const nowISO = bundle?.dbNow ?? tenant.dbNow;

  if (
    bundle &&
    LIVE_EVENTS.has(event) &&
    bundle.status !== 'pending' &&
    bundle.status !== 'confirmed'
  ) {
    return terminal('skipped_status', 'Appointment is no longer scheduled');
  }

  if (bundle && event === 'reminder') {
    const remainingNs =
      Temporal.Instant.from(bundle.startAt).epochNanoseconds -
      Temporal.Instant.from(nowISO).epochNanoseconds;
    const minLeadNs = BigInt(delivery.minLeadMinutes) * 60_000_000_000n;
    if (remainingNs < minLeadNs) {
      return terminal('skipped_late', 'Inside the minimum lead time');
    }
  }

  if (
    delivery.channel === 'email' &&
    client &&
    client.emailBouncedAt !== null
  ) {
    return terminal('suppressed', 'Email address previously bounced');
  }

  if (delivery.channel === 'sms' && !tenant.smsEnabled) {
    return terminal('suppressed', 'Text messages are turned off');
  }

  if (client && !TRANSACTIONAL_EVENTS.has(event)) {
    if (delivery.channel === 'email' && !client.marketingEmailOptIn) {
      return terminal('suppressed', 'Client opted out of email');
    }
    if (delivery.channel === 'sms' && !client.marketingSmsOptIn) {
      return terminal('suppressed', 'Client opted out of texts');
    }
  }

  const job = await loadDeliveryJob(ctx, deliveryId);
  const jobPayload = job?.payload ?? {};
  const manageToken =
    typeof jobPayload.manageToken === 'string' ? jobPayload.manageToken : null;

  if (delivery.channel === 'sms' && delivery.respectQuietHours) {
    const zone = bundle?.timezone ?? tenant.timezone;
    const window = quietWindowAt(
      nowISO,
      zone,
      tenant.quietHoursStart,
      tenant.quietHoursEnd,
    );
    // One defer only: after `deferred` is stamped, the next run sends
    // even if still inside the window (a reminder already near its
    // appointment must not defer forever).
    if (window.inside && jobPayload.deferred !== true && window.endsAt) {
      if (job) {
        await ctx.db.execute(sql`
          update public.jobs
             set state = 'queued', run_at = ${window.endsAt}::timestamptz,
                 payload = payload || ${JSON.stringify({ deferred: true })}::jsonb,
                 locked_by = null, locked_until = null
           where id = ${job.id} and tenant_id = ${ctx.tenantId}
        `);
      } else {
        await enqueueJob(ctx.db, {
          tenantId: ctx.tenantId,
          kind: 'notify.send',
          payload: { deliveryId, deferred: true },
          dedupeKey: `notify.send:${deliveryId}:deferred`,
          runAtISO: window.endsAt,
        });
      }
      return { deliveryId, status: 'deferred', runAt: window.endsAt };
    }
  }

  const amountDueMinor =
    typeof jobPayload.amountDueMinor === 'number' &&
    Number.isInteger(jobPayload.amountDueMinor)
      ? jobPayload.amountDueMinor
      : null;
  const vars = buildVars(bundle, client, tenant, manageToken, amountDueMinor);

  if (delivery.channel === 'email') {
    const rendered = renderTemplate(
      {
        subject: delivery.subject,
        bodyHtml: delivery.bodyHtml,
        bodyText: delivery.bodyText,
      },
      vars,
    );
    let providerId: string;
    try {
      const result = await ports.email.send({
        to: delivery.toAddress,
        fromName: tenant.name,
        fromAddress: `bookings@${tenant.slug}.bookwise.app`,
        subject: rendered.subject,
        html: rendered.bodyHtml,
        text: rendered.bodyText,
      });
      providerId = result.providerId;
    } catch (error) {
      if (error instanceof BounceError) {
        await setDeliveryTerminal(ctx, deliveryId, {
          status: 'bounced',
          provider: ports.email.provider,
          error: 'Hard bounce reported by provider',
          incrementAttempts: true,
        });
        if (client) {
          await ctx.db.execute(sql`
            update public.clients
               set email_bounced_at = now()
             where id = ${client.id} and tenant_id = ${ctx.tenantId}
               and email_bounced_at is null
          `);
        }
        return { deliveryId, status: 'bounced' };
      }
      throw error;
    }
    await setDeliveryTerminal(ctx, deliveryId, {
      status: 'sent',
      provider: ports.email.provider,
      providerMessageId: providerId,
      incrementAttempts: true,
    });
    return { deliveryId, status: 'sent', providerId };
  }

  const body = substituteVariables(delivery.bodyText ?? '', vars);
  const result = await ports.sms.send({ to: delivery.toAddress, body });
  await setDeliveryTerminal(ctx, deliveryId, {
    status: 'sent',
    provider: ports.sms.provider,
    providerMessageId: result.providerId,
    incrementAttempts: true,
  });
  return { deliveryId, status: 'sent', providerId: result.providerId };
}

// ---------------------------------------------------------------------
// Job handlers (lib/jobs/handlers.ts registry)

function payloadText(
  payload: Record<string, unknown>,
  key: string,
): string | null {
  const value = payload[key];
  return typeof value === 'string' && value !== '' ? value : null;
}

export const handleNotifySchedule: JobHandler = async (ctx) => {
  if (!ctx.tenantId) {
    return;
  }
  const appointmentId = payloadText(ctx.payload, 'appointmentId');
  if (!appointmentId) {
    throw new Error(
      'notify.schedule_appointment payload missing appointmentId',
    );
  }
  const lifecycleRaw = payloadText(ctx.payload, 'lifecycle');
  const lifecycle: NotificationLifecycle =
    lifecycleRaw === 'cancelled' || lifecycleRaw === 'rescheduled'
      ? lifecycleRaw
      : 'created';
  await scheduleAppointmentNotifications(
    { tenantId: ctx.tenantId, db: ctx.db, jobId: ctx.jobId },
    appointmentId,
    lifecycle,
  );
};

export const handleNotifySend: JobHandler = async (ctx) => {
  if (!ctx.tenantId) {
    return;
  }
  const deliveryId = payloadText(ctx.payload, 'deliveryId');
  if (!deliveryId) {
    throw new Error('notify.send payload missing deliveryId');
  }
  const result = await sendDelivery(
    { tenantId: ctx.tenantId, db: ctx.db, jobId: ctx.jobId },
    deliveryId,
    { email: createEmailPort(), sms: createSmsPort() },
  );
  // The manage token has done its job once the delivery is terminal;
  // scrub it from the (retained) job payload. Deferred deliveries keep
  // it for the rescheduled run.
  if (result.status !== 'deferred') {
    await ctx.db.execute(sql`
      update public.jobs
         set payload = payload - 'manageToken'
       where id = ${ctx.jobId} and tenant_id = ${ctx.tenantId}
    `);
  }
};
