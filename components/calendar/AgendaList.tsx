'use client';

import { formatMoney } from '@/lib/format/money';
import { cn } from '@/components/ui/cn';
import { focusRing } from '@/components/ui/focus';
import { dateLongLabel, plainDateOf, timeRangeLabel } from './format';
import type { CalendarAppointment } from './types';

// AgendaList (S07/04 §2.1): chronological list grouped by local
// date — the accessible alternative to the grid (O21). Same
// appointments, same titles as the grid blocks (cal-28): each row
// button carries data-testid="appointment-block" so e2e can compare
// title sets across views. Pure props in, onBlockOpen out.

export interface AgendaListProps {
  appointments: readonly CalendarAppointment[];
  timeZone: string;
  currency?: string;
  staffLabels?: Readonly<Record<string, string>>;
  highlightedIds?: ReadonlySet<string>;
  selectedId?: string | null;
  onBlockOpen: (appointmentId: string) => void;
}

export function AgendaList({
  appointments,
  timeZone,
  currency,
  staffLabels,
  highlightedIds,
  selectedId,
  onBlockOpen,
}: AgendaListProps) {
  const sorted = [...appointments].sort((a, b) =>
    a.startAt < b.startAt ? -1 : a.startAt > b.startAt ? 1 : 0,
  );
  const groups = new Map<string, CalendarAppointment[]>();
  for (const appointment of sorted) {
    const date = plainDateOf(appointment.startAt, timeZone);
    const list = groups.get(date) ?? [];
    list.push(appointment);
    groups.set(date, list);
  }

  if (sorted.length === 0) {
    return (
      <p className="px-4 py-8 text-center text-sm text-text-secondary">
        No appointments match these filters
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-4 overflow-y-auto px-4 py-4">
      {[...groups.entries()].map(([date, items]) => (
        <section key={date} aria-label={dateLongLabel(date)}>
          <h3 className="pb-1 text-sm font-semibold text-text-primary">
            {dateLongLabel(date)}
          </h3>
          <ul className="divide-y divide-border-subtle overflow-hidden rounded-md border border-border-subtle bg-bg-surface">
            {items.map((appointment) => {
              const staffName = staffLabels?.[appointment.staffProfileId];
              const isHighlighted = highlightedIds?.has(appointment.id);
              const ariaText = `${appointment.clientFirstName}, ${appointment.serviceName}, ${timeRangeLabel(appointment.startAt, appointment.endAt, timeZone)}${staffName ? `, with ${staffName}` : ''}${isHighlighted ? ', new booking' : ''}`;
              return (
                <li key={appointment.id}>
                  <button
                    type="button"
                    data-testid="appointment-block"
                    data-appointment-id={appointment.id}
                    onClick={() => onBlockOpen(appointment.id)}
                    className={cn(
                      'flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-bg-hover',
                      selectedId === appointment.id && 'bg-bg-selected',
                      isHighlighted && 'bg-bg-selected',
                      focusRing,
                    )}
                  >
                    <span className="sr-only">{ariaText}</span>
                    <span className="shrink-0 text-sm font-numeric text-text-secondary">
                      {timeRangeLabel(
                        appointment.startAt,
                        appointment.endAt,
                        timeZone,
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-base font-medium text-text-primary">
                        {appointment.clientFirstName}
                      </span>
                      <span className="block truncate text-sm text-text-secondary">
                        {appointment.serviceName}
                        {staffName ? ` · ${staffName}` : ''}
                      </span>
                    </span>
                    {currency ? (
                      <span className="shrink-0 text-sm font-numeric text-text-secondary">
                        {formatMoney(appointment.priceMinor, currency)}
                      </span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
