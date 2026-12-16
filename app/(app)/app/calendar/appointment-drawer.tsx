'use client';

import { Temporal } from 'temporal-polyfill';
import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { X } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
} from '@/components/ui/dialog';
import { CopyField } from '@/components/ui/copy-field';
import { Field } from '@/components/ui/field';
import { IconButton } from '@/components/ui/icon-button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import {
  addServiceToAppointmentAction,
  cancelAppointmentAction,
  chargeNoShowFeeAction,
  checkInAppointmentAction,
  completeAppointmentAction,
  confirmAppointmentAction,
  getAppointmentTransitionsAction,
  getMemberAvailabilityAction,
  issueManageTokenAction,
  markNoShowAppointmentAction,
  moveAppointmentAction,
  sendFeePaymentLinkAction,
  setAppointmentNotesAction,
  shortenAppointmentAction,
  waiveNoShowFeeAction,
} from '@/lib/actions/appointments';
import { previewNoShowFeeAction } from '@/lib/actions/policies';
import { openVisitForAppointmentAction } from '@/lib/actions/sales';
import type { CancellationOutcome } from '@/lib/domain/policies/evaluate';
import { formatDuration } from '@/lib/format/duration';
import { formatMoney } from '@/lib/format/money';
import {
  addMinutes,
  addPlainDays,
  dateShortLabel,
  instantFromWall,
  plainDateOf,
  timeLabel,
  timeRangeLabel,
  wallClockValue,
} from '@/components/calendar/format';
import {
  AppointmentComposer,
  type ComposerBookedInfo,
} from './appointment-composer';
import type {
  ComposerCategoryOption,
  ComposerLocationOption,
  ComposerServiceOption,
  ComposerStaffOption,
} from './appointment-composer';

// Appointment drawer (S08): header + status pill, action bar from
// getAppointmentTransitionsAction ONLY, definition list, inline
// internal note, duration stepper, add-service, reschedule slot
// picker, cancel consequence dialog, class roster, history line.
// There is no Drawer/StatusPill primitive in components/ui yet
// (checked in C3) — the panel shell is composed here with tokens
// and the pill is Badge tone + label, per the C3 concretions.
// Deviation (Ruling 5 scope): the loader carries no deposit or
// cancellation-policy snapshot fields, so the money row shows the
// appointment total and the cancel dialog never claims a fee;
// duration INcreases go through the composer as a replacement
// booking (create, then cancel the old row) because no domain
// action extends duration in place. Check-in form-blocking is
// the Phase 7 stub (Ruling 7): it never blocks in Phase 6.

export interface AppointmentDrawerDataView {
  appointment: {
    id: string;
    staffProfileId: string;
    staffName: string | null;
    clientId: string;
    serviceId: string;
    locationId: string;
    locationName: string | null;
    classSessionId: string | null;
    serviceName: string;
    startAt: string;
    endAt: string;
    timezone: string;
    status: string;
    source: string;
    isOverride: boolean;
    overrideReason: string | null;
    priceMinor: number;
    addonsTotalMinor: number;
    durationMinutes: number;
    clientNote: string | null;
    internalNote: string | null;
    seriesId: string | null;
    createdAt: string;
  };
  client: {
    id: string;
    firstName: string;
    lastName: string | null;
    email: string | null;
    phone: string | null;
    isBlocked: boolean;
  };
  attendees: Array<{
    appointmentId: string;
    clientId: string;
    status: string;
    firstName: string;
    lastName: string | null;
  }>;
  chain: Array<{
    appointmentId: string;
    status: string;
    startAt: string;
  }>;
  /** Additive (Phase 7 F4): tenant public slug for the form resend link. */
  slug?: string;
  /** Additive (Phase 9 M6): derived no-show fee prompt, when chargeable. */
  feePrompt?: { amountMinor: number | null; outcomeKind: string } | null;
  /** Additive (Phase 9 M6): latest fee payment state for the banners. */
  feePaymentState?: {
    paymentId: string;
    kind: string;
    status: string;
    amountMinor: number;
    requiresPaymentLink: boolean;
  } | null;
}

interface AvailableTransition {
  to: string;
  availableFrom: string | null;
  needsReason: boolean;
  blockedReason: string | null;
}

const STATUS_META: Record<string, { label: string; tone: BadgeTone }> = {
  pending: { label: 'Pending', tone: 'warning' },
  confirmed: { label: 'Confirmed', tone: 'success' },
  in_progress: { label: 'In progress', tone: 'brand' },
  completed: { label: 'Completed', tone: 'neutral' },
  no_show: { label: 'No-show', tone: 'danger' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
  rescheduled: { label: 'Moved', tone: 'neutral' },
};

const TRANSITION_LABEL: Record<string, string> = {
  confirmed: 'Confirm',
  in_progress: 'Check in',
  completed: 'Complete',
  no_show: 'No-show',
  cancelled: 'Cancel',
};

const TRANSITION_ACTION: Record<string, string> = {
  confirmed: 'confirm',
  in_progress: 'check-in',
  completed: 'complete',
  no_show: 'no-show',
  cancelled: 'cancel',
};

const TRANSITION_FN: Record<
  string,
  (
    raw: unknown,
  ) => Promise<
    | { ok: true; data: unknown }
    | { ok: false; code: string; message: string; details?: unknown }
  >
> = {
  confirmed: confirmAppointmentAction,
  in_progress: checkInAppointmentAction,
  completed: completeAppointmentAction,
  no_show: markNoShowAppointmentAction,
  cancelled: cancelAppointmentAction,
};

function sourceLabel(source: string): string {
  if (source === 'admin') return 'staff';
  if (source === 'walk_in') return 'walk-in';
  if (source === 'booking_page' || source === 'public') {
    return 'the booking page';
  }
  return source;
}

export interface AppointmentDrawerProps {
  data: AppointmentDrawerDataView;
  services: readonly ComposerServiceOption[];
  categories: readonly ComposerCategoryOption[];
  staff: readonly ComposerStaffOption[];
  locations: readonly ComposerLocationOption[];
  currency: string;
  variant: 'panel' | 'page';
  appointmentHref: (id: string) => string;
}

export function AppointmentDrawer({
  data,
  services,
  categories,
  staff,
  locations,
  currency,
  variant,
  appointmentHref,
}: AppointmentDrawerProps) {
  const router = useRouter();
  const { appointment, client, attendees, chain } = data;
  const tz = appointment.timezone;
  const clientName = `${client.firstName}${client.lastName ? ` ${client.lastName}` : ''}`;

  const [transitions, setTransitions] = useState<AvailableTransition[] | null>(
    null,
  );
  const [optimisticStatus, setOptimisticStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [internalNote, setInternalNote] = useState(
    appointment.internalNote ?? '',
  );
  const [reasonFor, setReasonFor] = useState<AvailableTransition | null>(null);
  const [reasonText, setReasonText] = useState('');
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  // No-show fee prompt (Phase 8): outcome previewed before marking;
  // charging itself is Phase 9 — the dialog only states the outcome.
  const [noShowOpen, setNoShowOpen] = useState(false);
  const [noShowOutcome, setNoShowOutcome] =
    useState<CancellationOutcome | null>(null);
  const [noShowTransition, setNoShowTransition] =
    useState<AvailableTransition | null>(null);
  // Form resend (Phase 7 F4): fresh manage token → copyable form link.
  const [formResendOpen, setFormResendOpen] = useState(false);
  const [formLink, setFormLink] = useState<string | null>(null);
  const [formLinkError, setFormLinkError] = useState<string | null>(null);
  const [issuingFormLink, setIssuingFormLink] = useState(false);
  // No-show fee prompt (Phase 9 M6): waive asks inline first; the
  // send-payment-link surrogate shows the manage link to copy.
  const [waiveConfirm, setWaiveConfirm] = useState(false);
  const [paymentLink, setPaymentLink] = useState<string | null>(null);

  const [addServiceId, setAddServiceId] = useState('');
  const [rescheduleDate, setRescheduleDate] = useState(
    plainDateOf(appointment.startAt, tz),
  );
  const [slotOptions, setSlotOptions] = useState<string[]>([]);
  const [selectedSlot, setSelectedSlot] = useState('');
  const [alternatives, setAlternatives] = useState<string[]>([]);
  const [composerMode, setComposerMode] = useState<'extend' | 'rebook' | null>(
    null,
  );

  const loadTransitions = useCallback(async () => {
    const result = await getAppointmentTransitionsAction({
      appointmentId: appointment.id,
    });
    if (result.ok) {
      setTransitions(
        result.data.transitions as unknown as AvailableTransition[],
      );
    } else {
      setTransitions([]);
      setError(result.message);
    }
  }, [appointment.id]);

  useEffect(() => {
    void loadTransitions();
  }, [loadTransitions]);

  const displayStatus = optimisticStatus ?? appointment.status;
  const statusMeta =
    STATUS_META[displayStatus] ??
    ({ label: displayStatus, tone: 'neutral' } as const);
  const totalMinor = appointment.priceMinor + appointment.addonsTotalMinor;
  const canReplace =
    appointment.status === 'pending' || appointment.status === 'confirmed';

  function closeDrawer() {
    if (variant === 'panel') {
      router.back();
      // Best-effort focus return to the block (O11/cal-27): the
      // calendar re-renders after back(); a short defer lets the
      // block exist again before focusing it.
      setTimeout(() => {
        document
          .querySelector<HTMLElement>(
            `[data-appointment-id="${appointment.id}"]`,
          )
          ?.focus();
      }, 100);
    } else {
      router.push('/app/calendar');
    }
  }

  async function runTransition(
    transition: AvailableTransition,
    reason?: string,
  ) {
    const fn = TRANSITION_FN[transition.to];
    if (!fn) return;
    setError(null);
    setNotice(null);
    // Optimistic only for check-in/complete/no-show (plan Ruling 14);
    // any failure rolls back to the exact prior status.
    const optimistic =
      transition.to === 'in_progress' ||
      transition.to === 'completed' ||
      transition.to === 'no_show';
    if (optimistic) setOptimisticStatus(transition.to);
    setBusy(true);
    const result = await fn({
      appointmentId: appointment.id,
      ...(reason?.trim() ? { reason: reason.trim() } : {}),
    });
    setBusy(false);
    if (!result.ok) {
      setOptimisticStatus(null);
      setError(result.message);
      return;
    }
    setNotice(
      transition.to === 'cancelled'
        ? 'Appointment cancelled.'
        : `${TRANSITION_LABEL[transition.to]} done.`,
    );
    await loadTransitions();
    router.refresh();
    if (transition.to === 'cancelled') {
      setCancelOpen(false);
      setReasonFor(null);
      // The row leaves the calendar; return to it.
      if (variant === 'panel') router.back();
      else router.push('/app/calendar');
    }
  }

  async function openNoShowPrompt(transition: AvailableTransition) {
    setError(null);
    setBusy(true);
    const result = await previewNoShowFeeAction({
      appointmentId: appointment.id,
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setNoShowOutcome(result.data.outcome);
    setNoShowTransition(transition);
    setNoShowOpen(true);
  }

  function noShowCopy(): string {
    if (!noShowOutcome) return '';
    switch (noShowOutcome.kind) {
      case 'free':
        return 'No no-show fee applies under the booked policy.';
      case 'fee':
        return `A fee of ${formatMoney(noShowOutcome.amountMinor, currency)} applies under the booked policy. Marking no-show records it; the fee is then charged from the prompt that follows (or immediately when auto-charge is on).`;
      case 'forfeit_deposit':
        return `The ${formatMoney(noShowOutcome.amountMinor, currency)} deposit is forfeited under the booked policy.`;
      case 'manual':
        return 'The policy asks for a fee, but there is no card or deposit on file. The client may be contacted about it.';
    }
  }

  function isBlocked(transition: AvailableTransition): boolean {
    if (transition.blockedReason) return true;
    if (!transition.availableFrom) return false;
    return (
      Temporal.Instant.from(transition.availableFrom).epochNanoseconds >
      Temporal.Now.instant().epochNanoseconds
    );
  }

  function blockedTitle(transition: AvailableTransition): string {
    if (transition.blockedReason === 'Form outstanding') {
      return 'A required form is outstanding. Check-in is blocked until it is submitted.';
    }
    if (transition.blockedReason) return transition.blockedReason;
    if (transition.availableFrom) {
      return `Available from ${timeLabel(transition.availableFrom, tz)}`;
    }
    return 'Not available yet';
  }

  // Phase 9 M5 (S08/S09): Complete & pay opens (or reopens) the
  // appointment's visit and lands on checkout, where finalising
  // completes the appointment inside its transaction.
  async function openCompleteAndPay() {
    setError(null);
    setBusy(true);
    const result = await openVisitForAppointmentAction({
      appointmentId: appointment.id,
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    router.push(`/app/sales/${result.data.visitId}`);
  }

  // Phase 9 M6 fee prompt: Charge opens the fee payment + job
  // server-side; Waive records the audit. Both refresh the loader
  // derivations (prompt clears, fee state banner appears).
  async function chargeNoShowFee() {
    setError(null);
    setBusy(true);
    const result = await chargeNoShowFeeAction({
      appointmentId: appointment.id,
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setNotice('Fee charge queued.');
    router.refresh();
  }

  async function waiveNoShowFee() {
    setError(null);
    setBusy(true);
    const result = await waiveNoShowFeeAction({
      appointmentId: appointment.id,
    });
    setBusy(false);
    setWaiveConfirm(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setNotice('No-show fee waived.');
    router.refresh();
  }

  // Send-payment-link surrogate (M7 deviation): a fresh manage
  // token link the staff member can copy/send; the handler audits.
  async function sendFeePaymentLink() {
    setError(null);
    if (!data.slug) {
      setError('This workspace link is unavailable.');
      return;
    }
    setBusy(true);
    const result = await sendFeePaymentLinkAction({
      appointmentId: appointment.id,
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setPaymentLink(
      `${window.location.origin}/b/${data.slug}/manage/${result.data.token}`,
    );
  }

  async function openFormResend() {
    setFormResendOpen(true);
    setFormLink(null);
    setFormLinkError(null);
    if (!data.slug) {
      setFormLinkError('This workspace link is unavailable.');
      return;
    }
    setIssuingFormLink(true);
    const result = await issueManageTokenAction({
      appointmentId: appointment.id,
    });
    setIssuingFormLink(false);
    if (!result.ok) {
      setFormLinkError(result.message);
      return;
    }
    setFormLink(
      `${window.location.origin}/b/${data.slug}/manage/${result.data.token}/form`,
    );
  }

  async function saveInternalNote() {
    setError(null);
    setBusy(true);
    const result = await setAppointmentNotesAction({
      appointmentId: appointment.id,
      internalNote,
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setNotice('Note saved.');
    router.refresh();
  }

  async function shortenBy(deltaMinutes: number) {
    setError(null);
    const target = appointment.durationMinutes + deltaMinutes;
    if (target < 5) return;
    setBusy(true);
    const result = await shortenAppointmentAction({
      appointmentId: appointment.id,
      newEndAt: addMinutes(appointment.startAt, target),
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    const data = result.data as { newAppointmentId: string };
    setNotice('Appointment shortened.');
    router.replace(appointmentHref(data.newAppointmentId));
    router.refresh();
  }

  async function addService() {
    if (!addServiceId) return;
    setError(null);
    setBusy(true);
    const result = await addServiceToAppointmentAction({
      appointmentId: appointment.id,
      serviceId: addServiceId,
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    const data = result.data as { newAppointmentId: string };
    setNotice('Service added.');
    router.replace(appointmentHref(data.newAppointmentId));
    router.refresh();
  }

  async function loadSlots() {
    setError(null);
    setAlternatives([]);
    const result = await getMemberAvailabilityAction({
      serviceId: appointment.serviceId,
      locationId: appointment.locationId,
      staffId: appointment.staffProfileId,
      dateFrom: rescheduleDate,
      dateTo: rescheduleDate,
    });
    if (!result.ok) {
      setError(result.message);
      return;
    }
    const starts = (result.data.days[0]?.candidates ?? []).map(
      (c) => c.startAt,
    );
    setSlotOptions(starts);
    setSelectedSlot(starts[0] ?? '');
  }

  async function moveTo(newStartAt: string) {
    setError(null);
    setBusy(true);
    const result = await moveAppointmentAction({
      appointmentId: appointment.id,
      newStartAt,
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      if (result.alternatives) {
        setAlternatives(result.alternatives.map((a) => a.startAt));
      }
      return;
    }
    const data = result.data as { newAppointmentId: string };
    setNotice('Appointment moved.');
    router.replace(appointmentHref(data.newAppointmentId));
    router.refresh();
  }

  async function handleComposerBooked(info: ComposerBookedInfo) {
    const mode = composerMode;
    setComposerMode(null);
    if (mode === 'extend') {
      // shortcut: replacement booking — create first (composer),
      // then cancel the old row; if the cancel fails the user sees
      // both and can fix it from the calendar.
      const cancel = await cancelAppointmentAction({
        appointmentId: appointment.id,
        reason: 'Replaced by an extended booking',
      });
      if (!cancel.ok) {
        setError(
          `The new booking was made, but the old one could not be cancelled: ${cancel.message}`,
        );
      } else {
        setNotice('Appointment extended.');
      }
    } else {
      setNotice('Rebooked.');
    }
    if (info.appointmentId) {
      router.replace(appointmentHref(info.appointmentId));
    }
    router.refresh();
  }

  const rebookStartAt = instantFromWall(
    addPlainDays(plainDateOf(appointment.startAt, tz), 28),
    wallClockValue(appointment.startAt, tz),
    tz,
  );

  const feePromptAmount = data.feePrompt?.amountMinor ?? null;
  const feeState = data.feePaymentState ?? null;

  const cancelTransition =
    transitions?.find((t) => t.to === 'cancelled') ?? null;
  const barTransitions = (transitions ?? []).filter(
    (t) => t.to !== 'cancelled',
  );

  const content = (
    <>
      <div className="flex h-14 shrink-0 items-center gap-2 border-b border-border-subtle px-4">
        <h2 className="min-w-0 flex-1 truncate text-base font-semibold text-text-primary">
          {clientName}
        </h2>
        <Badge tone={statusMeta.tone}>{statusMeta.label}</Badge>
        <IconButton
          type="button"
          variant="ghost"
          size="sm"
          aria-label="Close appointment"
          onClick={closeDrawer}
        >
          <X aria-hidden="true" size={16} strokeWidth={1.75} />
        </IconButton>
      </div>

      <p className="px-4 pt-3 text-sm text-text-secondary">
        {dateShortLabel(plainDateOf(appointment.startAt, tz))} ·{' '}
        {timeRangeLabel(appointment.startAt, appointment.endAt, tz)} ·{' '}
        {formatDuration(appointment.durationMinutes)}
        {appointment.isOverride ? ' · Outside working hours' : ''}
      </p>
      {appointment.overrideReason ? (
        <p className="px-4 text-xs text-text-tertiary">
          {appointment.overrideReason}
        </p>
      ) : null}

      <div className="flex flex-wrap gap-1.5 px-4 pt-3">
        {transitions === null ? (
          <p className="text-sm text-text-secondary">Loading actions…</p>
        ) : barTransitions.length === 0 ? (
          <p className="text-sm text-text-secondary">
            No actions are available for this appointment.
          </p>
        ) : (
          barTransitions.map((transition) => {
            const blocked = isBlocked(transition);
            return (
              <Button
                key={transition.to}
                type="button"
                size="sm"
                variant={
                  transition.to === 'in_progress' ? 'primary' : 'secondary'
                }
                disabled={blocked || busy}
                title={blocked ? blockedTitle(transition) : undefined}
                data-action={TRANSITION_ACTION[transition.to]}
                onClick={() => {
                  if (transition.to === 'no_show') {
                    void openNoShowPrompt(transition);
                  } else if (transition.needsReason) {
                    setReasonText('');
                    setReasonFor(transition);
                  } else {
                    void runTransition(transition);
                  }
                }}
              >
                {TRANSITION_LABEL[transition.to]}
              </Button>
            );
          })
        )}
      </div>
      {(() => {
        const completed = transitions?.find((t) => t.to === 'completed');
        return completed && !isBlocked(completed) ? (
          <div className="px-4 pt-2">
            <Button
              type="button"
              variant="primary"
              size="sm"
              loading={busy}
              data-testid="drawer-complete-and-pay"
              onClick={() => void openCompleteAndPay()}
            >
              Complete &amp; pay
            </Button>
          </div>
        ) : null;
      })()}
      {transitions
        ?.filter((t) => t.blockedReason)
        .map((t) => (
          <p key={t.to} className="px-4 pt-1 text-xs text-text-secondary">
            {TRANSITION_LABEL[t.to]}: {blockedTitle(t)}
          </p>
        ))}
      {transitions?.some(
        (t) => t.to === 'in_progress' && t.blockedReason === 'Form outstanding',
      ) ? (
        <div className="px-4 pt-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            data-testid="drawer-send-form-again"
            onClick={() => void openFormResend()}
          >
            Send the form again
          </Button>
        </div>
      ) : null}

      {feePromptAmount !== null ? (
        <div className="px-4 pt-3" data-testid="drawer-fee-prompt">
          <Alert variant="warning">
            <p>
              Charge {client.firstName} the{' '}
              {formatMoney(feePromptAmount, currency)} no-show fee?
            </p>
            {waiveConfirm ? (
              <div className="flex flex-wrap items-center gap-1.5 pt-2">
                <span>Waive this fee?</span>
                <Button
                  type="button"
                  variant="danger"
                  disabled={busy}
                  data-testid="drawer-fee-waive-confirm"
                  onClick={() => void waiveNoShowFee()}
                >
                  Yes, waive
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => setWaiveConfirm(false)}
                >
                  Keep prompt
                </Button>
              </div>
            ) : (
              <div className="flex flex-wrap gap-1.5 pt-2">
                <Button
                  type="button"
                  variant="primary"
                  disabled={busy}
                  data-testid="drawer-fee-charge"
                  onClick={() => void chargeNoShowFee()}
                >
                  Charge fee
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={busy}
                  data-testid="drawer-fee-waive"
                  onClick={() => setWaiveConfirm(true)}
                >
                  Waive
                </Button>
              </div>
            )}
          </Alert>
        </div>
      ) : null}
      {feeState?.status === 'failed' ? (
        <div className="px-4 pt-3" data-testid="drawer-fee-failed">
          <Alert variant="danger">
            <p>
              Fee payment failed — this appointment stays{' '}
              {appointment.status === 'no_show' ? 'a no-show' : 'cancelled'}.
              The client was not charged the{' '}
              {formatMoney(feeState.amountMinor, currency)} fee.
            </p>
            <div className="pt-2">
              <Button
                type="button"
                variant="secondary"
                disabled={busy}
                data-testid="drawer-fee-send-link"
                onClick={() => void sendFeePaymentLink()}
              >
                Send payment link
              </Button>
            </div>
          </Alert>
        </div>
      ) : null}
      {feeState?.requiresPaymentLink && feeState.status !== 'failed' ? (
        <div className="px-4 pt-3" data-testid="drawer-fee-payment-link">
          <Alert variant="warning">
            <p>
              The card needs authentication before this fee can be charged.
            </p>
            <div className="pt-2">
              <Button
                type="button"
                variant="secondary"
                disabled={busy}
                data-testid="drawer-fee-send-link"
                onClick={() => void sendFeePaymentLink()}
              >
                Send payment link
              </Button>
            </div>
          </Alert>
        </div>
      ) : null}
      {paymentLink ? (
        <div className="px-4 pt-3">
          <CopyField
            id="drawer-fee-payment-link"
            label="Payment link"
            value={paymentLink}
          />
        </div>
      ) : null}

      <div className="px-4 pt-3">
        {error ? <Alert variant="danger">{error}</Alert> : null}
        {notice ? (
          <div className="pt-2">
            <Alert variant="success">{notice}</Alert>
          </div>
        ) : null}
      </div>

      <dl className="flex flex-col px-4 pt-3">
        <div className="flex items-baseline justify-between gap-4 border-b border-border-subtle py-2">
          <dt className="text-sm text-text-secondary">Service</dt>
          <dd className="text-right text-base text-text-primary">
            {appointment.serviceName}
            {currency ? (
              <span className="text-text-secondary">
                {' '}
                {formatMoney(totalMinor, currency)}
              </span>
            ) : null}
          </dd>
        </div>
        <div className="flex items-baseline justify-between gap-4 border-b border-border-subtle py-2">
          <dt className="text-sm text-text-secondary">With</dt>
          <dd className="text-base text-text-primary">
            {appointment.staffName ?? '—'}
          </dd>
        </div>
        {appointment.locationName ? (
          <div className="flex items-baseline justify-between gap-4 border-b border-border-subtle py-2">
            <dt className="text-sm text-text-secondary">Where</dt>
            <dd className="text-base text-text-primary">
              {appointment.locationName}
            </dd>
          </div>
        ) : null}
        <div className="flex items-baseline justify-between gap-4 border-b border-border-subtle py-2">
          <dt className="text-sm text-text-secondary">Client</dt>
          <dd className="flex flex-wrap gap-2 text-sm">
            {client.email ? (
              <a
                href={`mailto:${client.email}`}
                className="text-text-brand underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus"
              >
                {client.email}
              </a>
            ) : null}
            {client.phone ? (
              <a
                href={`tel:${client.phone}`}
                className="text-text-brand underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus"
              >
                {client.phone}
              </a>
            ) : null}
            {!client.email && !client.phone ? (
              <span className="text-text-tertiary">No contact details</span>
            ) : null}
          </dd>
        </div>
        {client.isBlocked ? (
          <div className="flex items-baseline justify-between gap-4 border-b border-border-subtle py-2">
            <dt className="text-sm text-text-secondary">Client status</dt>
            <dd>
              <Badge tone="danger">Blocked</Badge>
            </dd>
          </div>
        ) : null}
      </dl>

      {appointment.clientNote ? (
        <div className="px-4 pt-3">
          <h3 className="text-sm font-medium text-text-primary">
            Note from the client
          </h3>
          <p className="pt-1 text-sm whitespace-pre-wrap text-text-secondary">
            {appointment.clientNote}
          </p>
        </div>
      ) : null}

      <div className="flex flex-col gap-2 px-4 pt-3">
        <Field id="drawer-internal-note" label="Internal note">
          <Textarea
            value={internalNote}
            onChange={(e) => setInternalNote(e.target.value)}
          />
        </Field>
        <div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            loading={busy}
            disabled={internalNote === (appointment.internalNote ?? '')}
            onClick={() => void saveInternalNote()}
          >
            Save note
          </Button>
        </div>
      </div>

      {appointment.classSessionId ? (
        <div className="px-4 pt-4">
          <h3 className="text-sm font-medium text-text-primary">Class</h3>
          <ul className="flex flex-col gap-1 pt-2">
            {attendees.map((attendee) => (
              <li
                key={attendee.appointmentId}
                className="flex items-center justify-between gap-2 text-sm"
              >
                <span className="text-text-primary">
                  {attendee.firstName}
                  {attendee.lastName ? ` ${attendee.lastName}` : ''}
                </span>
                <Badge tone="neutral">{attendee.status}</Badge>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="flex flex-col gap-3 px-4 pt-4">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium text-text-primary">
            Duration
          </span>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={!canReplace || busy}
            title={
              canReplace
                ? undefined
                : 'Only pending or confirmed appointments can be shortened'
            }
            aria-label="Shorten by 15 minutes"
            onClick={() => void shortenBy(-15)}
          >
            −15 min
          </Button>
          <span className="text-sm font-numeric text-text-primary">
            {formatDuration(appointment.durationMinutes)}
          </span>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={!canReplace || busy}
            title={
              canReplace
                ? undefined
                : 'Only pending or confirmed appointments can be extended'
            }
            onClick={() => setComposerMode('extend')}
          >
            Extend…
          </Button>
        </div>
        <p className="text-xs text-text-tertiary">
          Extending opens a replacement booking: the new appointment is created
          first, then this one is cancelled.
        </p>

        <Field id="drawer-add-service" label="Add a service">
          <div className="flex items-center gap-2">
            <Select
              value={addServiceId}
              onChange={(e) => setAddServiceId(e.target.value)}
            >
              <option value="">Choose a service</option>
              {services
                .filter((s) => s.kind !== 'class')
                .map((service) => (
                  <option key={service.id} value={service.id}>
                    {service.name} · {formatDuration(service.durationMinutes)}
                    {currency
                      ? ` · ${formatMoney(service.priceMinor, currency)}`
                      : ''}
                  </option>
                ))}
            </Select>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={!addServiceId || !canReplace || busy}
              onClick={() => void addService()}
            >
              Add service
            </Button>
          </div>
        </Field>

        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-medium text-text-primary">Reschedule</h3>
          <div className="flex items-end gap-2">
            <Field id="drawer-reschedule-date" label="Date" className="flex-1">
              <Input
                type="date"
                value={rescheduleDate}
                onChange={(e) => setRescheduleDate(e.target.value)}
              />
            </Field>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={() => void loadSlots()}
            >
              Load times
            </Button>
          </div>
          {slotOptions.length > 0 ? (
            <div
              role="radiogroup"
              aria-label="Available times"
              className="flex flex-wrap gap-1.5"
            >
              {slotOptions.slice(0, 16).map((slot) => (
                <Button
                  key={slot}
                  type="button"
                  size="sm"
                  variant={selectedSlot === slot ? 'primary' : 'secondary'}
                  role="radio"
                  aria-checked={selectedSlot === slot}
                  onClick={() => setSelectedSlot(slot)}
                >
                  {timeLabel(slot, tz)}
                </Button>
              ))}
            </div>
          ) : null}
          {alternatives.length > 0 ? (
            <p className="text-sm text-text-secondary">
              That time was just taken. Closest free times:{' '}
              {alternatives.map((alt) => timeLabel(alt, tz)).join(', ')}
            </p>
          ) : null}
          <div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={!selectedSlot || !canReplace || busy}
              onClick={() => void moveTo(selectedSlot)}
            >
              Move appointment
            </Button>
          </div>
        </div>
      </div>

      <div className="flex items-center gap-2 border-t border-border-subtle px-4 py-4">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => setComposerMode('rebook')}
        >
          Rebook
        </Button>
        <Button
          type="button"
          variant="danger-ghost"
          size="sm"
          disabled={!cancelTransition || busy}
          title={
            cancelTransition
              ? undefined
              : 'This appointment can no longer be cancelled'
          }
          data-action="cancel"
          onClick={() => {
            setCancelReason('');
            setCancelOpen(true);
          }}
        >
          Cancel appointment
        </Button>
      </div>

      <p className="px-4 pb-6 text-xs text-text-tertiary">
        created {dateShortLabel(plainDateOf(appointment.createdAt, tz))} by{' '}
        {sourceLabel(appointment.source)}
        {chain.length > 0
          ? ` · moved ${chain.length} time${chain.length === 1 ? '' : 's'}`
          : ''}
      </p>
    </>
  );

  return (
    <>
      {variant === 'panel' ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Appointment with ${clientName}`}
          className="fixed inset-y-0 right-0 z-40 flex w-full flex-col overflow-y-auto border-l border-border-subtle bg-bg-surface-raised shadow-lg"
          style={{ width: 'min(480px, 100vw)' }}
        >
          {content}
        </div>
      ) : (
        <div className="mx-auto w-full max-w-180">{content}</div>
      )}

      <Dialog
        open={reasonFor !== null}
        onOpenChange={(open) => {
          if (!open) setReasonFor(null);
        }}
      >
        <DialogContent size="sm" hideClose>
          <DialogHeader
            title={
              reasonFor
                ? `${TRANSITION_LABEL[reasonFor.to]} this appointment?`
                : ''
            }
            description="A reason is required for this change."
          />
          <Field id="drawer-reason" label="Reason">
            <Input
              type="text"
              value={reasonText}
              onChange={(e) => setReasonText(e.target.value)}
            />
          </Field>
          <DialogFooter>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setReasonFor(null)}
            >
              Never mind
            </Button>
            <Button
              type="button"
              disabled={!reasonText.trim() || busy}
              onClick={() => {
                if (reasonFor) void runTransition(reasonFor, reasonText);
              }}
            >
              Confirm
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={cancelOpen}
        onOpenChange={(open) => {
          if (!open) setCancelOpen(false);
        }}
      >
        <DialogContent size="sm" hideClose>
          <DialogHeader
            title="Cancel this appointment?"
            description="Cancelling releases the time and the client will be told. This cannot be undone here."
          />
          <Field id="drawer-cancel-reason" label="Reason" optional>
            <Input
              type="text"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
            />
          </Field>
          <DialogFooter>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setCancelOpen(false)}
            >
              Keep appointment
            </Button>
            <Button
              type="button"
              variant="danger"
              loading={busy}
              data-action="cancel-confirm"
              onClick={() => {
                if (cancelTransition) {
                  void runTransition(cancelTransition, cancelReason);
                }
              }}
            >
              Cancel appointment
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={noShowOpen}
        onOpenChange={(open) => {
          if (!open) setNoShowOpen(false);
        }}
      >
        <DialogContent size="sm" hideClose>
          <DialogHeader title="Mark as no-show?" description={noShowCopy()} />
          <DialogFooter>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setNoShowOpen(false)}
            >
              Never mind
            </Button>
            <Button
              type="button"
              variant="danger"
              loading={busy}
              data-action="no-show-confirm"
              onClick={() => {
                setNoShowOpen(false);
                if (noShowTransition) {
                  void runTransition(noShowTransition);
                }
              }}
            >
              Mark no-show
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={formResendOpen}
        onOpenChange={(open) => {
          setFormResendOpen(open);
          if (!open) {
            setFormLink(null);
            setFormLinkError(null);
          }
        }}
      >
        <DialogContent size="sm" hideClose>
          <DialogHeader
            title="Send the form again"
            description="Share this link with the client by any channel. It opens their intake form for this appointment."
          />
          <div data-testid="form-resend-dialog" className="flex flex-col gap-3">
            {formLinkError ? (
              <Alert variant="danger">{formLinkError}</Alert>
            ) : null}
            {issuingFormLink && !formLink ? (
              <p className="text-sm text-text-secondary">Preparing the link…</p>
            ) : null}
            {formLink ? (
              <CopyField
                id="drawer-form-link"
                label="Form link"
                value={formLink}
              />
            ) : null}
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setFormResendOpen(false)}
            >
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {composerMode ? (
        <AppointmentComposer
          services={services}
          categories={categories}
          staff={staff}
          locations={locations}
          currency={currency}
          timeZone={tz}
          initial={{
            clientId: client.id,
            clientLabel: clientName,
            serviceId: appointment.serviceId,
            staffId: appointment.staffProfileId,
            locationId: appointment.locationId,
            startAt:
              composerMode === 'rebook' ? rebookStartAt : appointment.startAt,
          }}
          onClose={() => setComposerMode(null)}
          onBooked={(info) => void handleComposerBooked(info)}
        />
      ) : null}
    </>
  );
}
