// Default notification templates (07 §5.2 matrix), seeded per tenant
// at version 1 by ensureDefaultTemplates. Variables are the closed set
// from §5.1; unknown names render empty at send time.
//
// Timing offsets are minutes relative to the event anchor the consumer
// schedules from: immediate events anchor at the lifecycle change
// (offset 0), reminders at the appointment start (negative), review
// requests at completion (+120 — producer lands Phase 12, template is
// harmless until then), waitlist offers at the offer (0).
//
// Every template seeds enabled=true per the §5.2 matrix. SMS stays off
// until the tenant switches sms_enabled on (Ruling 11); that gate lives
// in the sender, not in these rows. `announcement` is deliberately NOT
// seeded (Ruling 12).

export type NotificationChannel = 'email' | 'sms';

export interface DefaultTemplate {
  event: string;
  channel: NotificationChannel;
  subject?: string;
  bodyHtml?: string;
  bodyText?: string;
  sendOffsetMinutes: number;
  respectQuietHours: boolean;
  minLeadMinutes: number;
}

const EMAIL_MIN_LEAD = 0;
const REMINDER_MIN_LEAD = 30;

function email(
  event: string,
  subject: string,
  bodyText: string,
  opts: { sendOffsetMinutes?: number; minLeadMinutes?: number } = {},
): DefaultTemplate {
  return {
    event,
    channel: 'email',
    subject,
    bodyHtml: bodyText
      .split('\n\n')
      .map((paragraph) => `<p>${paragraph}</p>`)
      .join('\n'),
    bodyText,
    sendOffsetMinutes: opts.sendOffsetMinutes ?? 0,
    // Quiet hours apply to SMS only (07 §5.1); email is exempt.
    respectQuietHours: false,
    minLeadMinutes: opts.minLeadMinutes ?? EMAIL_MIN_LEAD,
  };
}

function sms(
  event: string,
  bodyText: string,
  opts: { sendOffsetMinutes?: number; minLeadMinutes?: number } = {},
): DefaultTemplate {
  return {
    event,
    channel: 'sms',
    bodyText,
    sendOffsetMinutes: opts.sendOffsetMinutes ?? 0,
    respectQuietHours: true,
    minLeadMinutes: opts.minLeadMinutes ?? EMAIL_MIN_LEAD,
  };
}

export const DEFAULT_TEMPLATES: readonly DefaultTemplate[] = [
  email(
    'booking_confirmed',
    "You're booked in at {{business.name}}",
    "Hi {{client.first_name}},\n\nYou're booked in for {{service.name}} with {{staff.name}} on {{appointment.date}} at {{appointment.time}} ({{appointment.timezone}}).\n\nManage or cancel your booking: {{manage_url}}",
  ),
  sms(
    'booking_confirmed',
    "Hi {{client.first_name}}, you're booked in for {{service.name}} at {{business.name}} on {{appointment.date}} at {{appointment.time}}.",
  ),
  email(
    'reminder',
    'Reminder: {{service.name}} tomorrow at {{business.name}}',
    'Hi {{client.first_name}},\n\nA reminder that your {{service.name}} with {{staff.name}} is tomorrow, {{appointment.date}} at {{appointment.time}} ({{appointment.timezone}}).\n\nNeed to change it? {{manage_url}}',
    { sendOffsetMinutes: -1440, minLeadMinutes: REMINDER_MIN_LEAD },
  ),
  sms(
    'reminder',
    'Reminder: {{service.name}} at {{business.name}} in 2 hours, at {{appointment.time}} today with {{staff.name}}.',
    { sendOffsetMinutes: -120, minLeadMinutes: REMINDER_MIN_LEAD },
  ),
  email(
    'booking_rescheduled',
    'Your booking moved at {{business.name}}',
    'Hi {{client.first_name}},\n\nYour {{service.name}} booking has moved to {{appointment.date}} at {{appointment.time}} ({{appointment.timezone}}) with {{staff.name}}.\n\nManage your booking: {{manage_url}}',
  ),
  sms(
    'booking_rescheduled',
    'Hi {{client.first_name}}, your {{service.name}} at {{business.name}} moved to {{appointment.date}} at {{appointment.time}}.',
  ),
  email(
    'booking_cancelled',
    'Your booking is cancelled',
    'Hi {{client.first_name}},\n\nYour {{service.name}} booking on {{appointment.date}} at {{appointment.time}} has been cancelled.\n\nBook again any time at {{business.name}}.',
  ),
  sms(
    'booking_cancelled',
    'Hi {{client.first_name}}, your {{service.name}} booking at {{business.name}} on {{appointment.date}} has been cancelled.',
  ),
  email(
    'form_reminder',
    'One quick form before your visit',
    'Hi {{client.first_name}},\n\nBefore your {{service.name}} on {{appointment.date}}, please complete the short form we need for your visit: {{manage_url}}',
    { sendOffsetMinutes: -2880, minLeadMinutes: REMINDER_MIN_LEAD },
  ),
  // Receipt consumer lands Phase 9; the template seeds now so its
  // wording/version exists before the first receipt is sent.
  email(
    'receipt',
    'Your receipt from {{business.name}}',
    'Hi {{client.first_name}},\n\nThanks for visiting {{business.name}}. Amount due: {{amount_due}} for {{service.name}} on {{appointment.date}}.\n\nManage your bookings: {{manage_url}}',
  ),
  // Review-request producer (appointment.completed + 2h) lands Phase 12.
  email(
    'review_request',
    'How was your visit?',
    "Hi {{client.first_name}},\n\nThanks for coming in for {{service.name}}. We'd love to hear how it went — it takes a minute and helps other clients find us.",
    { sendOffsetMinutes: 120 },
  ),
  sms(
    'review_request',
    'Hi {{client.first_name}}, thanks for your {{service.name}} at {{business.name}}. Mind leaving a quick review?',
    { sendOffsetMinutes: 120 },
  ),
  // Waitlist producer lands Phase 12; template seeds enabled per §5.2.
  email(
    'waitlist_offer',
    'A spot just opened at {{business.name}}',
    'Hi {{client.first_name}},\n\nA {{service.name}} slot with {{staff.name}} just opened on {{appointment.date}} at {{appointment.time}}. Book it soon — the slot is held for 30 minutes: {{manage_url}}',
  ),
  sms(
    'waitlist_offer',
    'Hi {{client.first_name}}, a {{service.name}} spot opened at {{business.name}} on {{appointment.date}} at {{appointment.time}}. Reply within 30 minutes to grab it.',
  ),
  // Fee emails carry no {{amount_due}} yet: the charged fee amount is
  // Phase 9 data (Ruling 3); rendering the service price here would lie.
  email(
    'no_show_fee',
    'A no-show fee was charged by {{business.name}}',
    "Hi {{client.first_name}},\n\nWe recorded a no-show for your {{service.name}} booking on {{appointment.date}} and charged the no-show fee in your booking policy. If you think that's wrong, reply to this email or contact {{business.name}}.",
  ),
  email(
    'late_cancellation_fee',
    'A late-cancellation fee was charged by {{business.name}}',
    "Hi {{client.first_name}},\n\nYour {{service.name}} booking on {{appointment.date}} was cancelled inside the free-cancellation window, so the fee in your booking policy was charged. If you think that's wrong, reply to this email or contact {{business.name}}.",
  ),
];
