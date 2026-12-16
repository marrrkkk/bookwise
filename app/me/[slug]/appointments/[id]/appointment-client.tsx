'use client';

import { useEffect, useState } from 'react';
import { Temporal } from 'temporal-polyfill';
import {
  cancelMyAppointmentAction,
  rescheduleMyAppointmentAction,
} from '@/lib/actions/me';
import { getPublicAvailabilityAction } from '@/lib/actions/booking';
import type { MyAppointmentPreview } from '@/lib/actions/me-handlers';
import type { CancellationOutcome } from '@/lib/domain/policies/evaluate';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
} from '@/components/ui/dialog';
import { formatMoney } from '@/lib/format/money';
import { formatDateTime, formatPlainDate, formatWhen } from '../../../format';

// Appointment detail (S06 shapes, /me session variant): the preview
// arrives server-rendered; reschedule re-prices through the public
// availability action and executes session-bound; cancel previews
// the evaluator outcome in a dialog before any write, with the
// amount-carrying confirm label — a worsened outcome at write time
// (policy_violation) re-opens the conversation on the new terms.
function cancellationCopy(
  outcome: CancellationOutcome,
  currency: string,
  savedCardLast4: string | null,
): string {
  switch (outcome.kind) {
    case 'free':
      return 'Cancelling now is free. The time will be released and the business will be told.';
    case 'fee':
      return outcome.instrument === 'deposit'
        ? `${formatMoney(outcome.amountMinor, currency)} will be kept from your deposit. The time will be released and the business will be told.`
        : `${formatMoney(outcome.amountMinor, currency)} will be charged to the card ending ${savedCardLast4 ?? 'on file'}. The time will be released and the business will be told.`;
    case 'forfeit_deposit':
      return `Your ${formatMoney(outcome.amountMinor, currency)} deposit won't be refunded. The time will be released and the business will be told.`;
    case 'manual':
      return 'The business may contact you about any fee. Cancelling now releases the time and the business will be told.';
  }
}

function cancelConfirmLabel(
  outcome: CancellationOutcome,
  currency: string,
): string {
  switch (outcome.kind) {
    case 'fee':
      return `Cancel and charge ${formatMoney(outcome.amountMinor, currency)}`;
    case 'forfeit_deposit':
      return 'Cancel and forfeit deposit';
    default:
      return 'Cancel appointment';
  }
}

export interface AppointmentClientProps {
  slug: string;
  initial: MyAppointmentPreview;
  currency: string;
  staffNameById: Record<string, string>;
  locationById: Record<string, { name: string; address: string | null }>;
}

export function AppointmentClient({
  slug,
  initial,
  currency,
  staffNameById,
  locationById,
}: AppointmentClientProps) {
  const appointment = initial.appointment;
  const [outcome, setOutcome] = useState<CancellationOutcome>(initial.outcome);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const [rescheduling, setRescheduling] = useState(false);
  const [slotDays, setSlotDays] = useState<
    Array<{ date: string; starts: string[] }>
  >([]);
  const [selectedSlot, setSelectedSlot] = useState<string | null>(null);
  const [moveError, setMoveError] = useState<{
    message: string;
    alternatives: string[];
  } | null>(null);
  const [movedTo, setMovedTo] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const [moveViolation, setMoveViolation] =
    useState<CancellationOutcome | null>(null);

  const staffName = staffNameById[appointment.staffProfileId];
  const location = locationById[appointment.locationId];
  const isBookable =
    appointment.status === 'pending' || appointment.status === 'confirmed';
  const isCancelled = cancelled || appointment.status === 'cancelled';
  const cancelCopy = cancellationCopy(
    outcome,
    currency,
    initial.savedCardLast4,
  );
  const confirmLabel = cancelConfirmLabel(outcome, currency);

  useEffect(() => {
    if (!rescheduling) {
      return;
    }
    let cancelledFetch = false;
    void (async () => {
      const today = Temporal.Now.zonedDateTimeISO(appointment.timezone)
        .toPlainDate()
        .toString();
      const result = await getPublicAvailabilityAction({
        slug,
        serviceId: appointment.serviceId,
        locationId: appointment.locationId,
        staffId: appointment.staffProfileId,
        dateFrom: today,
        dateTo: Temporal.PlainDate.from(today).add({ days: 13 }).toString(),
      });
      if (cancelledFetch || !result.ok) {
        return;
      }
      setSlotDays(
        result.data.days.map((day) => ({
          date: day.date,
          starts: [...new Set(day.candidates.map((c) => c.startAt))].sort(),
        })),
      );
    })();
    return () => {
      cancelledFetch = true;
    };
    // Opens once per panel entry; the appointment identity is stable here.
  }, [rescheduling]);

  async function doCancel(): Promise<void> {
    if (cancelling) {
      return;
    }
    setCancelling(true);
    const result = await cancelMyAppointmentAction({
      slug,
      appointmentId: appointment.id,
      acknowledgedFee: outcome.kind !== 'free',
    });
    setCancelling(false);
    if (result.ok) {
      setCancelled(true);
      setCancelOpen(false);
      return;
    }
    if (result.code === 'policy_violation' && result.newOutcome) {
      setOutcome(result.newOutcome);
      return;
    }
    setCancelOpen(false);
    setMoveError({ message: result.message, alternatives: [] });
  }

  async function doMove(acknowledged = false): Promise<void> {
    if (!selectedSlot || moving) {
      return;
    }
    setMoving(true);
    const result = await rescheduleMyAppointmentAction({
      slug,
      appointmentId: appointment.id,
      newStartAt: selectedSlot,
      staffId: appointment.staffProfileId,
      acknowledgedFee: acknowledged,
    });
    setMoving(false);
    if (result.ok) {
      setMovedTo(selectedSlot);
      setRescheduling(false);
      setMoveError(null);
      setMoveViolation(null);
      return;
    }
    if (result.code === 'policy_violation' && result.newOutcome) {
      setMoveViolation(result.newOutcome);
      return;
    }
    if (result.code === 'slot_taken') {
      setMoveError({
        message: 'That time was just taken.',
        alternatives: (result.alternatives ?? []).map((alt) => alt.startAt),
      });
      return;
    }
    setMoveError({ message: result.message, alternatives: [] });
  }

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold text-text-primary">
        Your appointment
      </h1>
      <p>
        <a className="text-text-brand underline" href={`/me/${slug}`}>
          All your bookings
        </a>
      </p>

      {movedTo ? (
        <p role="status" className="text-base text-text-primary">
          Moved to {formatDateTime(movedTo, appointment.timezone)}. You&apos;ll
          be emailed, and the business will be told.
        </p>
      ) : null}

      {isCancelled ? (
        <div className="flex flex-col gap-2">
          <p className="text-base font-medium text-text-primary">Cancelled</p>
          <p className="text-sm text-text-secondary">
            This appointment is cancelled. The time has been released.
          </p>
        </div>
      ) : movedTo ? null : (
        <>
          <div className="flex flex-col gap-1">
            <p className="text-base text-text-primary">
              {formatWhen(
                appointment.startAt,
                appointment.endAt,
                appointment.timezone,
              )}
            </p>
            <p className="text-base text-text-primary">
              {appointment.serviceName}
              {staffName ? ` with ${staffName}` : ''}
            </p>
            {location ? (
              <p className="text-base text-text-secondary">
                {[location.name, location.address].filter(Boolean).join(', ')}
              </p>
            ) : null}
            <p className="text-sm text-text-secondary">
              {formatMoney(appointment.priceMinor, currency)} at the visit
            </p>
            {!isBookable ? (
              <p className="text-sm text-text-secondary">
                Status: {appointment.status.replace('_', ' ')}
              </p>
            ) : null}
          </div>

          {initial.freeUntil ? (
            <div className="flex flex-col gap-1">
              <p className="text-sm font-semibold text-text-primary">
                Cancellation policy
              </p>
              <p className="text-sm text-text-secondary">
                Free until{' '}
                {formatDateTime(initial.freeUntil, appointment.timezone)}.
              </p>
            </div>
          ) : null}

          {moveError ? (
            <div
              role="alert"
              className="flex flex-col gap-2 rounded-md border border-border-danger bg-danger-subtle p-3"
            >
              <p className="text-sm text-text-primary">{moveError.message}</p>
              {moveError.alternatives.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {moveError.alternatives.map((alt) => (
                    <button
                      key={alt}
                      type="button"
                      onClick={() => {
                        setSelectedSlot(alt);
                        setMoveError(null);
                      }}
                      className="rounded-sm border border-border-default bg-bg-surface px-3 py-2 text-sm text-text-primary"
                    >
                      {formatDateTime(alt, appointment.timezone)}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          {isBookable ? (
            <>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  aria-expanded={rescheduling}
                  onClick={() => setRescheduling((open) => !open)}
                >
                  Reschedule
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setCancelOpen(true)}
                >
                  Cancel appointment
                </Button>
              </div>

              {rescheduling ? (
                <div className="flex flex-col gap-3">
                  <p className="text-sm text-text-secondary">
                    Choose a new time. If this move is inside the cancellation
                    window, the business&apos;s policy may apply — you&apos;ll
                    be told before anything is charged.
                  </p>
                  {moveViolation ? (
                    <div
                      role="alert"
                      className="flex flex-col gap-2 rounded-md border border-border-danger bg-danger-subtle p-3"
                    >
                      <p className="text-sm text-text-primary">
                        {cancellationCopy(
                          moveViolation,
                          currency,
                          initial.savedCardLast4,
                        )}
                      </p>
                      <div>
                        <Button
                          type="button"
                          variant="outline"
                          disabled={moving}
                          onClick={() => void doMove(true)}
                        >
                          {moveViolation.kind === 'fee'
                            ? `Move and charge ${formatMoney(moveViolation.amountMinor, currency)}`
                            : 'Move appointment'}
                        </Button>
                      </div>
                    </div>
                  ) : null}
                  {slotDays.length === 0 ? (
                    <p className="text-sm text-text-secondary">
                      No times in the next two weeks
                    </p>
                  ) : (
                    slotDays.map((day) => (
                      <fieldset key={day.date}>
                        <legend className="pb-2 text-xs text-text-secondary">
                          {formatPlainDate(day.date)}
                        </legend>
                        <div
                          className="flex flex-wrap gap-2"
                          role="radiogroup"
                          aria-label={day.date}
                        >
                          {day.starts.map((startAt) => (
                            <button
                              key={startAt}
                              type="button"
                              role="radio"
                              aria-checked={selectedSlot === startAt}
                              data-testid="me-reschedule-slot"
                              data-start-at={startAt}
                              onClick={() => {
                                setSelectedSlot(startAt);
                                setMoveViolation(null);
                              }}
                              className={`h-12 rounded-md border px-3 font-numeric text-base ${
                                selectedSlot === startAt
                                  ? 'border-border-selected bg-bg-selected font-semibold text-text-primary'
                                  : 'border-border-default bg-bg-surface text-text-primary hover:bg-bg-hover'
                              }`}
                            >
                              {formatDateTime(startAt, appointment.timezone)}
                            </button>
                          ))}
                        </div>
                      </fieldset>
                    ))
                  )}
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      disabled={!selectedSlot}
                      loading={moving}
                      onClick={() => void doMove()}
                    >
                      Confirm move
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setRescheduling(false)}
                    >
                      Keep appointment
                    </Button>
                  </div>
                </div>
              ) : null}
            </>
          ) : null}
        </>
      )}

      <Dialog open={cancelOpen} onOpenChange={setCancelOpen}>
        <DialogContent size="sm" hideClose>
          <DialogHeader
            title="Cancel this appointment?"
            description={cancelCopy}
          />
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setCancelOpen(false)}
            >
              Keep appointment
            </Button>
            <Button
              type="button"
              variant="outline"
              loading={cancelling}
              onClick={doCancel}
            >
              {confirmLabel}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
