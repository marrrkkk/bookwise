'use client';

import { Temporal } from 'temporal-polyfill';
import { cn } from '@/components/ui/cn';
import { focusRing } from '@/components/ui/focus';
import {
  addPlainDays,
  monthLabel,
  plainDateOf,
  timeLabel,
  weekStartOf,
  WEEKDAY_SHORT,
} from './format';
import type { CalendarAppointment } from './types';

// MonthGrid (S07/04 §2.1): Monday-start month cells, at most 3
// chips then `+N more`; tapping a cell (or the overflow) opens that
// day (O15). Pure props in, onDayOpen/onBlockOpen out.

export interface MonthGridProps {
  /** Any plain date inside the month to show (location zone). */
  anchorDate: string;
  appointments: readonly CalendarAppointment[];
  timeZone: string;
  todayPlainDate?: string;
  maxChips?: number;
  onDayOpen: (plainDate: string) => void;
  onBlockOpen: (appointmentId: string) => void;
}

export function MonthGrid({
  anchorDate,
  appointments,
  timeZone,
  todayPlainDate,
  maxChips = 3,
  onDayOpen,
  onBlockOpen,
}: MonthGridProps) {
  const anchor = Temporal.PlainDate.from(anchorDate);
  const firstOfMonth = anchor.with({ day: 1 }).toString();
  const gridStart = weekStartOf(firstOfMonth);
  const byDate = new Map<string, CalendarAppointment[]>();
  for (const appointment of appointments) {
    const date = plainDateOf(appointment.startAt, timeZone);
    const list = byDate.get(date) ?? [];
    list.push(appointment);
    byDate.set(date, list);
  }
  for (const list of byDate.values()) {
    list.sort((a, b) => (a.startAt < b.startAt ? -1 : 1));
  }

  const cells = Array.from({ length: 42 }, (_, i) =>
    addPlainDays(gridStart, i),
  );
  const inMonth = (plainDate: string) =>
    Temporal.PlainDate.from(plainDate).month === anchor.month;

  return (
    <div className="flex flex-col gap-2 overflow-y-auto px-4 py-4">
      <h2 className="text-lg font-semibold text-text-primary">
        {monthLabel(anchorDate)}
      </h2>
      <div
        role="grid"
        aria-label={`Calendar for ${monthLabel(anchorDate)}`}
        className="overflow-hidden rounded-md border border-border-subtle bg-bg-surface"
      >
        <div
          role="row"
          className="grid grid-cols-7 border-b border-border-subtle"
        >
          {WEEKDAY_SHORT.map((day) => (
            <div
              key={day}
              role="columnheader"
              className="px-2 py-1.5 text-center text-xs font-medium text-text-secondary"
            >
              {day}
            </div>
          ))}
        </div>
        <div>
          {Array.from({ length: 6 }, (_, week) => (
            <div key={week} role="row" className="grid grid-cols-7">
              {cells.slice(week * 7, week * 7 + 7).map((plainDate) => {
                const items = byDate.get(plainDate) ?? [];
                const shown = items.slice(0, maxChips);
                const extra = items.length - shown.length;
                const dayNumber = Temporal.PlainDate.from(plainDate).day;
                return (
                  <div
                    key={plainDate}
                    data-testid="month-day"
                    data-date={plainDate}
                    role="gridcell"
                    className={cn(
                      'flex min-h-24 flex-col gap-0.5 border-r border-b border-border-subtle p-1.5',
                      !inMonth(plainDate) && 'bg-bg-subtle text-text-tertiary',
                      plainDate === todayPlainDate && 'bg-bg-selected',
                    )}
                  >
                    <span className="sr-only">
                      {plainDate}, {items.length} appointments
                    </span>
                    <button
                      type="button"
                      onClick={() => onDayOpen(plainDate)}
                      className={cn(
                        'min-h-6 self-start rounded-xs px-1 text-sm font-numeric text-text-primary',
                        focusRing,
                      )}
                    >
                      <span className="sr-only">Open {plainDate} </span>
                      {dayNumber}
                    </button>
                    {shown.map((appointment) => (
                      <button
                        key={appointment.id}
                        type="button"
                        data-testid="appointment-block"
                        data-appointment-id={appointment.id}
                        onClick={() => onBlockOpen(appointment.id)}
                        className={cn(
                          'min-h-6 truncate rounded-xs bg-cal-appointment-fill px-1 py-0.5 text-left text-xs text-text-primary hover:bg-bg-hover',
                          focusRing,
                        )}
                      >
                        {timeLabel(appointment.startAt, timeZone)}{' '}
                        {appointment.clientFirstName}
                      </button>
                    ))}
                    {extra > 0 ? (
                      <button
                        type="button"
                        onClick={() => onDayOpen(plainDate)}
                        className={cn(
                          'min-h-6 self-start rounded-xs px-1 text-xs font-medium text-text-brand',
                          focusRing,
                        )}
                      >
                        +{extra} more
                      </button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
