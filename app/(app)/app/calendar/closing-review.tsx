'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { X } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import {
  completeAppointmentAction,
  markNoShowAppointmentAction,
} from '@/lib/actions/appointments';
import { addPlainDays, plainDateOf, timeLabel } from '@/components/calendar/format';
import type { CalendarAttention } from '@/components/calendar/types';
import type { CalendarAppointment } from '@/components/calendar/types';

// Closing review (04 §6): counts line, past-due rows with one-tap
// actions, tomorrow line. Phase 6 scope notes:
// - first-time clients line omitted: the calendar loader carries
//   no per-client history, so the count cannot be computed from
//   the visible range honestly (deferred, see task-c3-report.md).
// - No-show on a still-in-progress row is refused by the state
//   machine (in_progress -> no_show is forbidden); the button is
//   kept per spec and the server message surfaces when it refuses.
//   Complete is the resolving tap for those rows.

export interface ClosingReviewProps {
  appointments: readonly CalendarAppointment[];
  attention: readonly CalendarAttention[];
  timeZone: string;
  todayPlainDate: string;
  onClose: () => void;
  onOpenAppointment: (id: string) => void;
  onViewTomorrow: () => void;
}

export function ClosingReview({
  appointments,
  attention,
  timeZone,
  todayPlainDate,
  onClose,
  onOpenAppointment,
  onViewTomorrow,
}: ClosingReviewProps) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const completedToday = appointments.filter(
    (a) =>
      a.status === 'completed' &&
      plainDateOf(a.startAt, timeZone) === todayPlainDate,
  ).length;
  const tomorrowPlain = addPlainDays(todayPlainDate, 1);
  const tomorrowCount = appointments.filter(
    (a) => plainDateOf(a.startAt, timeZone) === tomorrowPlain,
  ).length;

  async function resolve(
    appointmentId: string,
    action: 'complete' | 'noShow',
  ) {
    setError(null);
    setBusyId(appointmentId);
    const result =
      action === 'complete'
        ? await completeAppointmentAction({ appointmentId })
        : await markNoShowAppointmentAction({ appointmentId });
    setBusyId(null);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    router.refresh();
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Today, wrapped up"
      className="fixed inset-y-0 right-0 z-50 flex w-full flex-col border-l border-border-subtle bg-bg-surface-raised shadow-lg"
      style={{ width: 'min(480px, 100vw)' }}
    >
      <div className="flex h-14 shrink-0 items-center gap-2 border-b border-border-subtle px-4">
        <h2 className="flex-1 text-base font-semibold text-text-primary">
          Today, wrapped up
        </h2>
        <IconButton
          type="button"
          variant="ghost"
          size="sm"
          aria-label="Close closing review"
          onClick={onClose}
        >
          <X aria-hidden="true" size={16} strokeWidth={1.75} />
        </IconButton>
      </div>

      <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-4 py-4">
        <p className="text-sm text-text-primary">
          {completedToday} completed
          {/* first-time clients omitted — see header comment */}
        </p>

        {error ? <Alert variant="danger">{error}</Alert> : null}

        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold text-text-primary">
            Needs attention
          </h3>
          {attention.length === 0 ? (
            <p className="text-sm text-text-secondary">
              Nothing needs attention.
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {attention.map((row) => (
                <li
                  key={row.appointmentId}
                  className="flex flex-col gap-1 rounded-md border border-border-subtle px-3 py-2"
                >
                  <p className="text-sm text-text-primary">
                    {row.clientFirstName} · {row.serviceName} ·{' '}
                    {timeLabel(row.startAt, timeZone)}
                  </p>
                  <p className="text-xs text-text-secondary">
                    Still in progress past its end time.
                  </p>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    <Button
                      type="button"
                      size="sm"
                      disabled={busyId === row.appointmentId}
                      data-action="complete"
                      onClick={() =>
                        void resolve(row.appointmentId, 'complete')
                      }
                    >
                      Complete
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={busyId === row.appointmentId}
                      data-action="no-show"
                      onClick={() =>
                        void resolve(row.appointmentId, 'noShow')
                      }
                    >
                      No-show
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => onOpenAppointment(row.appointmentId)}
                    >
                      Open
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-border-subtle pt-4">
          <p className="text-sm text-text-primary">
            Tomorrow: {tomorrowCount} appointment
            {tomorrowCount === 1 ? '' : 's'}
          </p>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={onViewTomorrow}
          >
            View tomorrow
          </Button>
        </div>
      </div>
    </div>
  );
}
