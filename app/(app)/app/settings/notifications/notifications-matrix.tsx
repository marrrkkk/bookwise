'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import type { ActionResult } from '@/lib/actions/result';
import { segmentCount } from '@/lib/comms/sms';
import type {
  NotificationDeliveryLogRow,
  NotificationTemplate,
  TenantNotificationSettings,
} from '@/lib/domain/notifications/service';

// Notifications settings (07 §5): event × channel matrix over the
// current template versions, per-cell enable toggles, an edit dialog
// (content edits version the template server-side), tenant SMS gate
// with the stated cost, read-only quiet hours, a test send to the
// signed-in user's own email, and the delivery log (every row visible
// to the business, §5.4). Read-only roles (settings:read) see the same
// screen with every control disabled.

export interface NotificationsMatrixProps {
  templates: NotificationTemplate[];
  tenant: TenantNotificationSettings;
  deliveries: NotificationDeliveryLogRow[];
  canWrite: boolean;
  updateTemplateAction: (
    raw: unknown,
  ) => Promise<ActionResult<NotificationTemplate>>;
  setSmsEnabledAction: (
    raw: unknown,
  ) => Promise<ActionResult<{ smsEnabled: boolean }>>;
  sendTestNotificationAction: (raw?: unknown) => Promise<
    ActionResult<{
      deliveryId: string;
      providerId: string | null;
      status: 'sent' | 'bounced';
    }>
  >;
}

const EVENT_LABELS: Record<string, string> = {
  booking_confirmed: 'Booking confirmed',
  reminder: 'Reminder',
  booking_rescheduled: 'Booking rescheduled',
  booking_cancelled: 'Booking cancelled',
  form_reminder: 'Form reminder',
  receipt: 'Receipt',
  review_request: 'Review request',
  waitlist_offer: 'Waitlist offer',
  no_show_fee: 'No-show fee charged',
  late_cancellation_fee: 'Late-cancellation fee charged',
  announcement: 'Announcement',
};

const TIMING_HINTS: Record<string, string> = {
  booking_confirmed: 'Sent immediately',
  reminder: 'Email 24h before · texts 2h before',
  booking_rescheduled: 'Sent immediately',
  booking_cancelled: 'Sent immediately',
  form_reminder: '48h before, if a form is outstanding',
  receipt: 'After checkout',
  review_request: '2h after the visit',
  waitlist_offer: 'Immediate, 30-minute window',
  no_show_fee: 'Sent immediately',
  late_cancellation_fee: 'Sent immediately',
};

const OFFSET_PRESETS = [
  { label: '24 hours before', value: -1440 },
  { label: '2 hours before', value: -120 },
  { label: '48 hours before', value: -2880 },
  { label: '2 hours after', value: 120 },
  { label: 'At booking time (immediately)', value: 0 },
] as const;

const OFFSET_EVENTS = new Set(['reminder', 'form_reminder', 'review_request']);

const STATUS_TONES: Record<string, BadgeTone> = {
  queued: 'info',
  sent: 'success',
  delivered: 'success',
  bounced: 'danger',
  failed: 'danger',
  skipped_late: 'warning',
  skipped_status: 'warning',
  suppressed: 'neutral',
};

function formatClockTime(value: string): string {
  return value.slice(0, 5);
}

function formatWhen(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
}

interface EditState {
  template: NotificationTemplate;
  subject: string;
  bodyHtml: string;
  bodyText: string;
  respectQuietHours: boolean;
  minLeadMinutes: string;
  offsetPreset: string;
  customOffsetMinutes: string;
}

function presetForOffset(offset: number | null): string {
  const value = offset ?? 0;
  return OFFSET_PRESETS.some((preset) => preset.value === value)
    ? String(value)
    : 'custom';
}

export function NotificationsMatrix({
  templates,
  tenant,
  deliveries,
  canWrite,
  updateTemplateAction,
  setSmsEnabledAction,
  sendTestNotificationAction,
}: NotificationsMatrixProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [smsEnabled, setSmsEnabled] = useState(tenant.smsEnabled);
  const [notice, setNotice] = useState<string | null>(null);
  const [editing, setEditing] = useState<EditState | null>(null);
  const [editError, setEditError] = useState<string | null>(null);

  const events = [...new Set(templates.map((template) => template.event))];
  const byCell = (event: string, channel: string) =>
    templates.find(
      (template) => template.event === event && template.channel === channel,
    );
  const smsDeliveries = deliveries.filter(
    (delivery) => delivery.channel === 'sms',
  ).length;

  const runToggle = (template: NotificationTemplate, enabled: boolean) => {
    startTransition(async () => {
      const result = await updateTemplateAction({
        templateId: template.id,
        patch: { isEnabled: enabled },
      });
      if (result.ok) {
        router.refresh();
      } else {
        setNotice(result.message);
      }
    });
  };

  const runSmsToggle = (enabled: boolean) => {
    setSmsEnabled(enabled);
    startTransition(async () => {
      const result = await setSmsEnabledAction({ enabled });
      if (result.ok) {
        router.refresh();
      } else {
        setSmsEnabled(!enabled);
        setNotice(result.message);
      }
    });
  };

  const openEditor = (template: NotificationTemplate) => {
    const offset = template.sendOffsetMinutes ?? 0;
    setEditError(null);
    setEditing({
      template,
      subject: template.subject ?? '',
      bodyHtml: template.bodyHtml ?? '',
      bodyText: template.bodyText ?? '',
      respectQuietHours: template.respectQuietHours,
      minLeadMinutes: String(template.minLeadMinutes),
      offsetPreset: presetForOffset(offset),
      customOffsetMinutes: String(offset),
    });
  };

  const saveEditor = () => {
    if (!editing) {
      return;
    }
    const { template } = editing;
    const patch: Record<string, unknown> = {};
    if (template.channel === 'email') {
      if (editing.subject !== (template.subject ?? '')) {
        patch.subject = editing.subject;
      }
      if (editing.bodyHtml !== (template.bodyHtml ?? '')) {
        patch.bodyHtml = editing.bodyHtml;
      }
    }
    if (editing.bodyText !== (template.bodyText ?? '')) {
      patch.bodyText = editing.bodyText;
    }
    if (
      template.channel === 'sms' &&
      editing.respectQuietHours !== template.respectQuietHours
    ) {
      patch.respectQuietHours = editing.respectQuietHours;
    }
    const minLead = Number.parseInt(editing.minLeadMinutes, 10);
    if (Number.isInteger(minLead) && minLead !== template.minLeadMinutes) {
      patch.minLeadMinutes = minLead;
    }
    if (OFFSET_EVENTS.has(template.event)) {
      const offset =
        editing.offsetPreset === 'custom'
          ? Number.parseInt(editing.customOffsetMinutes, 10)
          : Number.parseInt(editing.offsetPreset, 10);
      if (
        Number.isInteger(offset) &&
        offset !== (template.sendOffsetMinutes ?? 0)
      ) {
        patch.sendOffsetMinutes = offset;
      }
    }
    if (Object.keys(patch).length === 0) {
      setEditing(null);
      return;
    }
    startTransition(async () => {
      const result = await updateTemplateAction({
        templateId: template.id,
        patch,
      });
      if (result.ok) {
        setEditing(null);
        router.refresh();
      } else {
        setEditError(result.message);
      }
    });
  };

  const runTestSend = () => {
    setNotice(null);
    startTransition(async () => {
      const result = await sendTestNotificationAction({});
      if (result.ok) {
        setNotice(
          result.data.status === 'sent'
            ? 'Test email sent to your account address.'
            : 'Test email bounced — check the delivery log.',
        );
        router.refresh();
      } else {
        setNotice(result.message);
      }
    });
  };

  const renderCell = (
    template: NotificationTemplate | undefined,
    label: string,
  ) => {
    if (!template) {
      return <span className="text-text-secondary">—</span>;
    }
    return (
      <div className="flex items-center gap-3">
        <Switch
          checked={template.isEnabled}
          disabled={!canWrite || pending}
          aria-label={`${label} ${template.channel} enabled`}
          onCheckedChange={(checked) => runToggle(template, checked)}
        />
        <Button
          variant="ghost"
          size="sm"
          disabled={!canWrite}
          onClick={() => openEditor(template)}
        >
          Edit
        </Button>
      </div>
    );
  };

  const isSmsEdit = editing?.template.channel === 'sms';
  const showOffset =
    editing !== null && OFFSET_EVENTS.has(editing.template.event);

  return (
    <div className="flex flex-col gap-8">
      {notice ? (
        <p role="status" className="text-sm text-text-secondary">
          {notice}
        </p>
      ) : null}

      <section aria-labelledby="sms-heading" className="flex flex-col gap-3">
        <h2
          id="sms-heading"
          className="text-base font-semibold text-text-primary"
        >
          Text messages
        </h2>
        <div className="flex items-center gap-3">
          <Switch
            checked={smsEnabled}
            disabled={!canWrite || pending}
            aria-label="Text messages enabled"
            onCheckedChange={runSmsToggle}
          />
          <span className="text-sm text-text-primary">
            {smsEnabled ? 'Texts are on' : 'Texts are off'}
          </span>
        </div>
        <p className="max-w-140 text-sm text-text-secondary">
          Texts cost ~$0.04 per message (per segment). In the recent deliveries
          below, {smsDeliveries} of {deliveries.length} were texts — use that as
          a rough guide to your monthly volume. Emails are included free.
        </p>
        <p className="text-sm text-text-secondary">
          Quiet hours: {formatClockTime(tenant.quietHoursStart)}–
          {formatClockTime(tenant.quietHoursEnd)} in your clients&apos; local
          time. A text falling in quiet hours is held once until the window
          ends; email is never held.
        </p>
      </section>

      <section aria-labelledby="matrix-heading" className="flex flex-col gap-3">
        <h2
          id="matrix-heading"
          className="text-base font-semibold text-text-primary"
        >
          Messages
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr>
                <th
                  scope="col"
                  className="border-b border-border-subtle py-2 pr-4 text-left font-medium text-text-secondary"
                >
                  Event
                </th>
                <th
                  scope="col"
                  className="border-b border-border-subtle py-2 pr-4 text-left font-medium text-text-secondary"
                >
                  Email
                </th>
                <th
                  scope="col"
                  className="border-b border-border-subtle py-2 text-left font-medium text-text-secondary"
                >
                  Text
                </th>
              </tr>
            </thead>
            <tbody>
              {events.map((event) => {
                const label = EVENT_LABELS[event] ?? event;
                return (
                  <tr key={event}>
                    <th
                      scope="row"
                      className="border-b border-border-subtle py-3 pr-4 text-left align-top"
                    >
                      <span className="block font-medium text-text-primary">
                        {label}
                      </span>
                      {TIMING_HINTS[event] ? (
                        <span className="block text-xs text-text-secondary">
                          {TIMING_HINTS[event]}
                        </span>
                      ) : null}
                    </th>
                    <td className="border-b border-border-subtle py-3 pr-4 align-top">
                      {renderCell(byCell(event, 'email'), label)}
                    </td>
                    <td className="border-b border-border-subtle py-3 align-top">
                      {renderCell(byCell(event, 'sms'), label)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div>
          <Button
            variant="secondary"
            disabled={!canWrite || pending}
            onClick={runTestSend}
          >
            Send a test email to me
          </Button>
        </div>
      </section>

      <section aria-labelledby="log-heading" className="flex flex-col gap-3">
        <h2
          id="log-heading"
          className="text-base font-semibold text-text-primary"
        >
          Delivery log
        </h2>
        {deliveries.length === 0 ? (
          <p className="text-sm text-text-secondary">
            No messages have been sent yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr>
                  <th
                    scope="col"
                    className="border-b border-border-subtle py-2 pr-4 text-left font-medium text-text-secondary"
                  >
                    Status
                  </th>
                  <th
                    scope="col"
                    className="border-b border-border-subtle py-2 pr-4 text-left font-medium text-text-secondary"
                  >
                    Message
                  </th>
                  <th
                    scope="col"
                    className="border-b border-border-subtle py-2 pr-4 text-left font-medium text-text-secondary"
                  >
                    To
                  </th>
                  <th
                    scope="col"
                    className="border-b border-border-subtle py-2 pr-4 text-left font-medium text-text-secondary"
                  >
                    Time
                  </th>
                  <th
                    scope="col"
                    className="border-b border-border-subtle py-2 text-left font-medium text-text-secondary"
                  >
                    Error
                  </th>
                </tr>
              </thead>
              <tbody>
                {deliveries.map((delivery) => (
                  <tr key={delivery.id}>
                    <td className="border-b border-border-subtle py-2 pr-4">
                      <Badge
                        tone={STATUS_TONES[delivery.status] ?? 'neutral'}
                        variant="dot"
                      >
                        {delivery.status}
                      </Badge>
                    </td>
                    <td className="border-b border-border-subtle py-2 pr-4 text-text-primary">
                      {EVENT_LABELS[delivery.event ?? ''] ??
                        delivery.event ??
                        '—'}{' '}
                      <span className="text-text-secondary">
                        ({delivery.channel === 'sms' ? 'text' : 'email'})
                      </span>
                    </td>
                    <td className="border-b border-border-subtle py-2 pr-4 text-text-primary">
                      {delivery.toAddress}
                    </td>
                    <td className="border-b border-border-subtle py-2 pr-4 text-text-secondary">
                      {formatWhen(delivery.createdAt)}
                    </td>
                    <td className="border-b border-border-subtle py-2 text-text-danger">
                      {delivery.error ?? ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <Dialog
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) {
            setEditing(null);
          }
        }}
      >
        <DialogContent size="lg">
          {editing ? (
            <>
              <DialogHeader
                title={`Edit — ${EVENT_LABELS[editing.template.event] ?? editing.template.event} (${editing.template.channel === 'sms' ? 'text' : 'email'})`}
                description="Saving creates a new version; messages already queued keep the version they were queued with."
              />
              <form
                className="flex flex-col gap-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  saveEditor();
                }}
              >
                {editing.template.channel === 'email' ? (
                  <>
                    <div className="flex flex-col gap-1">
                      <label
                        htmlFor="notif-subject"
                        className="text-sm font-medium text-text-primary"
                      >
                        Subject
                      </label>
                      <Input
                        id="notif-subject"
                        value={editing.subject}
                        maxLength={200}
                        onChange={(event) =>
                          setEditing({
                            ...editing,
                            subject: event.target.value,
                          })
                        }
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label
                        htmlFor="notif-body-html"
                        className="text-sm font-medium text-text-primary"
                      >
                        Email body (HTML)
                      </label>
                      <Textarea
                        id="notif-body-html"
                        rows={5}
                        value={editing.bodyHtml}
                        onChange={(event) =>
                          setEditing({
                            ...editing,
                            bodyHtml: event.target.value,
                          })
                        }
                      />
                    </div>
                  </>
                ) : null}
                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="notif-body-text"
                    className="text-sm font-medium text-text-primary"
                  >
                    {editing.template.channel === 'sms'
                      ? 'Text body'
                      : 'Plain-text body'}
                  </label>
                  <Textarea
                    id="notif-body-text"
                    rows={4}
                    value={editing.bodyText}
                    onChange={(event) =>
                      setEditing({ ...editing, bodyText: event.target.value })
                    }
                  />
                  {isSmsEdit ? (
                    <p className="text-xs text-text-secondary">
                      {segmentCount(editing.bodyText)} segment(s) as written —
                      about $0.04 each. Variables change the final length.
                    </p>
                  ) : null}
                </div>
                {showOffset ? (
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="notif-offset"
                      className="text-sm font-medium text-text-primary"
                    >
                      Send timing
                    </label>
                    <Select
                      id="notif-offset"
                      value={editing.offsetPreset}
                      onChange={(event) =>
                        setEditing({
                          ...editing,
                          offsetPreset: event.target.value,
                        })
                      }
                    >
                      {OFFSET_PRESETS.map((preset) => (
                        <option key={preset.value} value={preset.value}>
                          {preset.label}
                        </option>
                      ))}
                      <option value="custom">Custom minutes…</option>
                    </Select>
                    {editing.offsetPreset === 'custom' ? (
                      <Input
                        aria-label="Custom offset in minutes"
                        type="number"
                        value={editing.customOffsetMinutes}
                        onChange={(event) =>
                          setEditing({
                            ...editing,
                            customOffsetMinutes: event.target.value,
                          })
                        }
                      />
                    ) : null}
                  </div>
                ) : null}
                {isSmsEdit ? (
                  <Checkbox
                    label="Respect quiet hours"
                    description="Hold texts that fall in quiet hours until the window ends (once)."
                    checked={editing.respectQuietHours}
                    onCheckedChange={(checked) =>
                      setEditing({
                        ...editing,
                        respectQuietHours: checked === true,
                      })
                    }
                  />
                ) : null}
                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="notif-min-lead"
                    className="text-sm font-medium text-text-primary"
                  >
                    Minimum lead time (minutes)
                  </label>
                  <Input
                    id="notif-min-lead"
                    type="number"
                    min={0}
                    value={editing.minLeadMinutes}
                    onChange={(event) =>
                      setEditing({
                        ...editing,
                        minLeadMinutes: event.target.value,
                      })
                    }
                  />
                  <p className="text-xs text-text-secondary">
                    Reminders inside this window before the appointment are
                    skipped, never sent late.
                  </p>
                </div>
                <p className="text-xs text-text-secondary">
                  Variables you can use: {'{{client.first_name}}'},{' '}
                  {'{{appointment.date}}'}, {'{{appointment.time}}'},{' '}
                  {'{{appointment.timezone}}'}, {'{{service.name}}'},{' '}
                  {'{{staff.name}}'}, {'{{business.name}}'},{' '}
                  {'{{business.address}}'}, {'{{manage_url}}'},{' '}
                  {'{{policy_text}}'}, {'{{amount_due}}'}. Unknown variables
                  render blank.
                </p>
                {editError ? (
                  <p role="alert" className="text-sm text-text-danger">
                    {editError}
                  </p>
                ) : null}
                <DialogFooter>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setEditing(null)}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" loading={pending}>
                    Save new version
                  </Button>
                </DialogFooter>
              </form>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
