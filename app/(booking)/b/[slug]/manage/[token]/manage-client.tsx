'use client';

import { useEffect, useState } from 'react';
import { Temporal } from 'temporal-polyfill';
import {
  getPublicAvailabilityAction,
  rescheduleByTokenAction,
  cancelByTokenAction,
} from '@/lib/actions/booking';
import type { PreviewManageData } from '@/lib/actions/booking-handlers';
import type { CancellationOutcome } from '@/lib/domain/policies/evaluate';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
} from '@/components/ui/dialog';
import { formatMoney } from '@/lib/format/money';

// Manage booking (S06): read card server-rendered from the token
// preview; reschedule re-prices slots through the public availability
// action and executes by token; cancel previews the evaluator outcome
// (Phase 8) in a dismissible dialog before any write — the confirm
// label carries any amount, and a worsened outcome at write time
// (policy_violation) re-opens the dialog with the new consequence.
const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;
const WEEKDAY_SHORT = [
  'Mon',
  'Tue',
  'Wed',
  'Thu',
  'Fri',
  'Sat',
  'Sun',
] as const;

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function wall12(hour: number, minute: number): string {
  const suffix = hour < 12 ? 'am' : 'pm';
  return `${hour % 12 === 0 ? 12 : hour % 12}:${pad2(minute)} ${suffix}`;
}

function formatDateTime(instantISO: string, timeZone: string): string {
  const zoned = Temporal.Instant.from(instantISO).toZonedDateTimeISO(timeZone);
  return `${WEEKDAY_SHORT[zoned.dayOfWeek - 1]} ${zoned.day} ${MONTH_SHORT[zoned.month - 1]}, ${wall12(zoned.hour, zoned.minute)}`;
}

function formatPlainDate(plainDate: string): string {
  const date = Temporal.PlainDate.from(plainDate);
  return `${WEEKDAY_SHORT[date.dayOfWeek - 1]} ${date.day} ${MONTH_SHORT[date.month - 1]}`;
}

// Dialog copy per workflow §2.1 outcome table. The manual branch
// states the policy may be enforced by the business directly and
// never a charge the software cannot make (Phase 8: no instrument on
// file, so no amount is shown for manual).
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

function formatWhen(
  startISO: string,
  endISO: string,
  timeZone: string,
): string {
  const start = Temporal.Instant.from(startISO).toZonedDateTimeISO(timeZone);
  const end = Temporal.Instant.from(endISO).toZonedDateTimeISO(timeZone);
  return `${WEEKDAY_SHORT[start.dayOfWeek - 1]} ${start.day} ${MONTH_SHORT[start.month - 1]} · ${wall12(start.hour, start.minute)} – ${wall12(end.hour, end.minute)} (${timeZone})`;
}

export interface ManageClientProps {
  slug: string;
  token: string;
  initial: PreviewManageData | null;
  currency: string;
  staffNameById: Record<string, string>;
  locationById: Record<string, { name: string; address: string | null }>;
  /** Additive (F4): server-flagged required form still outstanding. */
  hasFormOutstanding?: boolean;
}

export function ManageClient({
  slug,
  token,
  initial,
  currency,
  staffNameById,
  locationById,
  hasFormOutstanding = false,
}: ManageClientProps) {
  const [view, setView] = useState<PreviewManageData | null>(initial);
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

  const staffName = view ? staffNameById[view.staffProfileId] : undefined;
  const location = view ? locationById[view.locationId] : undefined;

  useEffect(() => {
    if (!rescheduling || !view) {
      return;
    }
    let cancelledFetch = false;
    void (async () => {
      const today = Temporal.Now.zonedDateTimeISO(view.timezone)
        .toPlainDate()
        .toString();
      const result = await getPublicAvailabilityAction({
        slug,
        serviceId: view.serviceId,
        locationId: view.locationId,
        staffId: view.staffProfileId,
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
    // Opens once per panel entry; view identity is stable here.
  }, [rescheduling]);

  if (!view) {
    return (
      <div className="flex flex-col gap-3">
        <h1 className="text-xl font-semibold text-text-primary">
          Your appointment
        </h1>
        <p className="text-base text-text-secondary">
          This link is no longer valid.
        </p>
        <p>
          <a className="text-text-brand underline" href={`/b/${slug}`}>
            Book again
          </a>
        </p>
      </div>
    );
  }

  const isCancelled = cancelled || view.status === 'cancelled';
  const cancelCopy = cancellationCopy(
    view.outcome,
    currency,
    view.savedCardLast4,
  );
  const confirmLabel = cancelConfirmLabel(view.outcome, currency);

  async function doCancel(): Promise<void> {
    if (cancelling) {
      return;
    }
    setCancelling(true);
    const result = await cancelByTokenAction({
      token,
      acknowledgedFee: view?.outcome.kind !== 'free',
    });
    setCancelling(false);
    if (result.ok) {
      setCancelled(true);
      setCancelOpen(false);
      return;
    }
    if (result.code === 'policy_violation' && result.newOutcome) {
      // The terms worsened since the preview: keep the dialog open
      // on the new consequence and let the client confirm afresh.
      const newOutcome = result.newOutcome;
      setView((current) =>
        current ? { ...current, outcome: newOutcome } : current,
      );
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
    const result = await rescheduleByTokenAction({
      token,
      newStartAt: selectedSlot,
      staffId: view?.staffProfileId,
      acknowledgedFee: acknowledged,
    });
    setMoving(false);
    if (result.ok) {
      // The token still names the old (now rescheduled) row; show the
      // move locally rather than re-reading through it.
      setMovedTo(selectedSlot);
      setRescheduling(false);
      setMoveError(null);
      setMoveViolation(null);
      return;
    }
    if (result.code === 'policy_violation' && result.newOutcome) {
      // Treated as a late cancellation (inside the minimum window or
      // past the free-reschedule limit): surface the consequence and
      // require an explicit second confirmation.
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

      {movedTo ? (
        <p role="status" className="text-base text-text-primary">
          Moved to {formatDateTime(movedTo, view.timezone)}. You'll be
          emailed, and the business will be told.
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
              {formatWhen(view.startAt, view.endAt, view.timezone)}
            </p>
            <p className="text-base text-text-primary">
              {view.serviceName}
              {staffName ? ` with ${staffName}` : ''}
            </p>
            {location ? (
              <p className="text-base text-text-secondary">
                {[location.name, location.address].filter(Boolean).join(', ')}
              </p>
            ) : null}
            <p className="text-sm text-text-secondary">
              {formatMoney(view.priceMinor, currency)} at the visit
            </p>
          </div>

          {hasFormOutstanding && !isCancelled ? (
            <div className="flex flex-col gap-2 rounded-md border border-border-subtle bg-bg-surface p-4">
              <p className="text-sm font-semibold text-text-primary">
                Complete your intake form
              </p>
              <p className="text-sm text-text-secondary">
                This service asks a few questions before your visit. It takes a
                minute and check-in will be ready when you arrive.
              </p>
              <div>
                <Button asChild variant="secondary">
                  <a href="./form" data-testid="manage-form-link">
                    Complete your intake form
                  </a>
                </Button>
              </div>
            </div>
          ) : null}

          {view.freeUntil ? (
            <div className="flex flex-col gap-1">
              <p className="text-sm font-semibold text-text-primary">
                Cancellation policy
              </p>
              <p className="text-sm text-text-secondary">
                Free until {formatDateTime(view.freeUntil, view.timezone)}.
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
                      {formatDateTime(alt, view.timezone)}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              aria-expanded={rescheduling}
              onClick={() => setRescheduling((open) => !open)}
            >
              Reschedule
            </Button>
            {!movedTo ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => setCancelOpen(true)}
              >
                Cancel appointment
              </Button>
            ) : null}
          </div>

          {rescheduling ? (
            <div className="flex flex-col gap-3">
              <p className="text-sm text-text-secondary">
                Choose a new time. If this move is inside the
                cancellation window, the business's policy may apply —
                you'll be told before anything is charged.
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
                      view.savedCardLast4,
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
                          data-testid="reschedule-slot"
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
                          {formatDateTime(startAt, view.timezone)}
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
