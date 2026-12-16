'use client';

import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { cn } from '@/components/ui/cn';
import { focusRing } from '@/components/ui/focus';
import { formatDuration } from '@/lib/format/duration';
import { formatMoney } from '@/lib/format/money';
import {
  countdownLabel,
  elapsedMinutes,
  hourLabel,
  initialsOf,
  instantAtMinutes,
  minutesOfDay,
  plainDateOf,
  timeLabel,
  timeRangeLabel,
} from './format';
import type {
  CalendarAppointment,
  CalendarBlock,
  CalendarClassSession,
  CalendarColumn,
  CalendarHold,
  ConflictPreview,
  DragPreview,
  EmptySlotSelection,
  ResizePreview,
} from './types';
import { DEFAULT_GRANULARITY_MINUTES } from './types';

// CalendarGrid (05 §8.1–8.2): presentational day/week time grid.
// Columns are the caller's choice (staff in day view, dates in week
// view — appointments arrive pre-mapped to `columnId`). Blocks are
// positioned by minute, density by rendered height px
// (<24 / 24–40 / 40–64 / 64–96 / >96), minimum 20 px. The now-line
// is aria-hidden; its state rides the grid aria-label from the
// caller. Holds render dashed with a countdown from `nowISO`.
// Overrides render a hatched margin (token var in a repeating
// gradient — the lint bans arbitrary classes, not token gradients).
// No data fetching, no money/time formatting beyond lib/format +
// ./format helpers; every pointer gesture reports previews/drops
// to the caller and the keyboard paths live in calendar-client.

const STATUS_DOT: Record<string, string> = {
  pending: 'bg-warning-solid',
  confirmed: 'bg-success-solid',
  in_progress: 'bg-accent-solid',
  completed: 'bg-text-tertiary',
  no_show: 'bg-danger-solid',
  cancelled: 'bg-text-tertiary',
  rescheduled: 'bg-text-tertiary',
};

export interface CalendarGridProps {
  columns: readonly CalendarColumn[];
  /** Anchor plain date for columns without their own date (location zone). */
  date: string;
  timeZone: string;
  appointments: readonly CalendarAppointment[];
  holds: readonly CalendarHold[];
  blocks: readonly CalendarBlock[];
  classSessions?: readonly CalendarClassSession[];
  hourHeight: number;
  startHour?: number;
  endHour?: number;
  granularityMinutes?: number;
  nowISO?: string | null;
  currency?: string;
  ariaLabel: string;
  highlightedIds?: ReadonlySet<string>;
  selectedId?: string | null;
  conflictPreview?: ConflictPreview | null;
  dragPreview?: DragPreview | null;
  resizePreview?: ResizePreview | null;
  onBlockOpen: (appointmentId: string) => void;
  onEmptySlot: (selection: EmptySlotSelection) => void;
  onDragPreview: (preview: DragPreview | null) => void;
  onDragDrop: (preview: DragPreview) => void;
  onResizePreview: (preview: ResizePreview | null) => void;
  onResizeDrop: (preview: ResizePreview) => void;
}

interface DragState {
  appointment: CalendarAppointment;
  columnId: string;
  columnDate: string;
  pointerId: number;
  startClientY: number;
  startMinutes: number;
  durationMinutes: number;
  moved: boolean;
}

interface ResizeState {
  appointment: CalendarAppointment;
  columnId: string;
  columnDate: string;
  pointerId: number;
  startClientY: number;
  startMinutes: number;
  endMinutes: number;
  moved: boolean;
}

interface EmptyDragState {
  columnId: string;
  columnDate: string;
  pointerId: number;
  anchorMinutes: number;
  currentMinutes: number;
}

const HATCH_STYLE = {
  backgroundImage:
    'repeating-linear-gradient(45deg, var(--border-subtle) 0 4px, transparent 4px 10px)',
} as const;

export function CalendarGrid(props: CalendarGridProps) {
  const {
    columns,
    date,
    timeZone,
    appointments,
    holds,
    blocks,
    classSessions,
    hourHeight,
    startHour = 0,
    endHour = 24,
    granularityMinutes = DEFAULT_GRANULARITY_MINUTES,
    nowISO = null,
    currency,
    ariaLabel,
    highlightedIds,
    selectedId,
    conflictPreview,
    dragPreview,
    resizePreview,
    onBlockOpen,
    onEmptySlot,
    onDragPreview,
    onDragDrop,
    onResizePreview,
    onResizeDrop,
  } = props;

  const scrollRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const resizeRef = useRef<ResizeState | null>(null);
  const emptyRef = useRef<EmptyDragState | null>(null);
  const [emptyRange, setEmptyRange] = useState<EmptyDragState | null>(null);

  const minutePx = hourHeight / 60;
  const totalMinutes = (endHour - startHour) * 60;
  const totalHeight = totalMinutes * minutePx;
  const hours = Array.from(
    { length: endHour - startHour },
    (_, i) => startHour + i,
  );

  const columnDateOf = (column: CalendarColumn) => column.date ?? date;
  const topFor = (instantISO: string) =>
    (minutesOfDay(instantISO, timeZone) - startHour * 60) * minutePx;
  const heightFor = (startISO: string, endISO: string) =>
    Math.max(20, elapsedMinutes(startISO, endISO) * minutePx);
  const snap = (minutes: number) =>
    Math.round(minutes / granularityMinutes) * granularityMinutes;
  const clampMinutes = (minutes: number) =>
    Math.max(startHour * 60, Math.min(endHour * 60, minutes));

  const nowTop = nowISO ? topFor(nowISO) : null;
  const nowColumnDate = nowISO ? plainDateOf(nowISO, timeZone) : null;
  const showNowIn = (columnDate: string) =>
    nowISO !== null &&
    nowTop !== null &&
    columnDate === nowColumnDate &&
    nowTop >= 0 &&
    nowTop <= totalHeight;

  // Scroll the visible day to the now-line (or day start) on mount
  // and when the anchor changes; later polls keep scroll (cal-27).
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !nowISO) return;
    const target = showNowIn(date) && nowTop !== null ? nowTop - hourHeight : 0;
    el.scrollTop = Math.max(0, target);
    // Mount/anchor only. hourHeight/nowISO changes must not yank scroll.
  }, [date, columns.map((c) => c.id).join(',')]);

  function minutesFromPointer(columnEl: HTMLElement, clientY: number): number {
    const rect = columnEl.getBoundingClientRect();
    return clampMinutes(
      startHour * 60 + Math.floor((clientY - rect.top) / minutePx),
    );
  }

  function handleEmptyPointerDown(
    event: PointerEvent<HTMLDivElement>,
    column: CalendarColumn,
  ) {
    const minutes = snap(
      minutesFromPointer(event.currentTarget, event.clientY),
    );
    const state: EmptyDragState = {
      columnId: column.id,
      columnDate: columnDateOf(column),
      pointerId: event.pointerId,
      anchorMinutes: minutes,
      currentMinutes: minutes,
    };
    emptyRef.current = state;
    setEmptyRange(state);
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function handleEmptyPointerMove(event: PointerEvent<HTMLDivElement>) {
    const state = emptyRef.current;
    if (!state || state.pointerId !== event.pointerId) return;
    const minutes = snap(
      minutesFromPointer(event.currentTarget, event.clientY),
    );
    if (minutes !== state.currentMinutes) {
      const next = { ...state, currentMinutes: minutes };
      emptyRef.current = next;
      setEmptyRange(next);
    }
  }

  function handleEmptyPointerUp(event: PointerEvent<HTMLDivElement>) {
    const state = emptyRef.current;
    if (!state || state.pointerId !== event.pointerId) return;
    emptyRef.current = null;
    setEmptyRange(null);
    const from = Math.min(state.anchorMinutes, state.currentMinutes);
    const to = Math.max(state.anchorMinutes, state.currentMinutes);
    const end = to > from ? to : from + granularityMinutes;
    onEmptySlot({
      columnId: state.columnId,
      startAt: instantAtMinutes(state.columnDate, from, timeZone),
      endAt: instantAtMinutes(state.columnDate, end, timeZone),
    });
  }

  function handleBlockPointerDown(
    event: PointerEvent<HTMLDivElement>,
    appointment: CalendarAppointment,
    column: CalendarColumn,
  ) {
    event.stopPropagation();
    const columnDate = columnDateOf(column);
    dragRef.current = {
      appointment,
      columnId: column.id,
      columnDate,
      pointerId: event.pointerId,
      startClientY: event.clientY,
      startMinutes: minutesOfDay(appointment.startAt, timeZone),
      durationMinutes: elapsedMinutes(appointment.startAt, appointment.endAt),
      moved: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function previewFromDrag(state: DragState, clientY: number): DragPreview {
    const deltaMinutes = snap(
      Math.round((clientY - state.startClientY) / minutePx),
    );
    const startMinutes = clampMinutes(state.startMinutes + deltaMinutes);
    const startAt = instantAtMinutes(state.columnDate, startMinutes, timeZone);
    const endAt = instantAtMinutes(
      state.columnDate,
      startMinutes + state.durationMinutes,
      timeZone,
    );
    return {
      appointmentId: state.appointment.id,
      columnId: state.columnId,
      startAt,
      endAt,
      label: timeLabel(startAt, timeZone),
    };
  }

  function handleBlockPointerMove(event: PointerEvent<HTMLDivElement>) {
    const state = dragRef.current;
    if (!state || state.pointerId !== event.pointerId) return;
    if (Math.abs(event.clientY - state.startClientY) > 3) state.moved = true;
    if (state.moved) onDragPreview(previewFromDrag(state, event.clientY));
  }

  function handleBlockPointerUp(event: PointerEvent<HTMLDivElement>) {
    const state = dragRef.current;
    if (!state || state.pointerId !== event.pointerId) return;
    dragRef.current = null;
    if (state.moved) {
      onDragDrop(previewFromDrag(state, event.clientY));
    } else {
      onDragPreview(null);
      onBlockOpen(state.appointment.id);
    }
  }

  function handleResizePointerDown(
    event: PointerEvent<HTMLDivElement>,
    appointment: CalendarAppointment,
    column: CalendarColumn,
  ) {
    event.stopPropagation();
    resizeRef.current = {
      appointment,
      columnId: column.id,
      columnDate: columnDateOf(column),
      pointerId: event.pointerId,
      startClientY: event.clientY,
      startMinutes: minutesOfDay(appointment.startAt, timeZone),
      endMinutes: minutesOfDay(appointment.endAt, timeZone),
      moved: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function previewFromResize(
    state: ResizeState,
    clientY: number,
  ): ResizePreview {
    const deltaMinutes = snap(
      Math.round((clientY - state.startClientY) / minutePx),
    );
    const endMinutes = clampMinutes(
      Math.max(
        state.startMinutes + granularityMinutes,
        state.endMinutes + deltaMinutes,
      ),
    );
    const newEndAt = instantAtMinutes(state.columnDate, endMinutes, timeZone);
    return {
      appointmentId: state.appointment.id,
      columnId: state.columnId,
      startAt: state.appointment.startAt,
      newEndAt,
      label: timeLabel(newEndAt, timeZone),
    };
  }

  function handleResizePointerMove(event: PointerEvent<HTMLDivElement>) {
    const state = resizeRef.current;
    if (!state || state.pointerId !== event.pointerId) return;
    if (Math.abs(event.clientY - state.startClientY) > 3) state.moved = true;
    if (state.moved) onResizePreview(previewFromResize(state, event.clientY));
  }

  function handleResizePointerUp(event: PointerEvent<HTMLDivElement>) {
    const state = resizeRef.current;
    if (!state || state.pointerId !== event.pointerId) return;
    resizeRef.current = null;
    if (state.moved) {
      onResizeDrop(previewFromResize(state, event.clientY));
    } else {
      onResizePreview(null);
    }
  }

  function sessionFor(appointment: CalendarAppointment) {
    if (!appointment.classSessionId || !classSessions) return undefined;
    return classSessions.find((s) => s.id === appointment.classSessionId);
  }

  function blockContent(appointment: CalendarAppointment, heightPx: number) {
    const session = sessionFor(appointment);
    const timeText = timeRangeLabel(
      appointment.startAt,
      appointment.endAt,
      timeZone,
    );
    const priceText =
      currency && heightPx >= 64
        ? formatMoney(appointment.priceMinor, currency)
        : null;
    const dot = (
      <span
        aria-hidden="true"
        className={cn(
          'h-1.5 w-1.5 shrink-0 rounded-full',
          STATUS_DOT[appointment.status] ?? 'bg-text-tertiary',
        )}
      />
    );
    if (heightPx < 24) {
      return (
        <span className="flex items-center gap-1 px-1.5">
          {dot}
          <span className="truncate">
            {initialsOf(appointment.clientFirstName)}
          </span>
        </span>
      );
    }
    if (heightPx < 40) {
      return (
        <span className="flex items-center gap-1 px-1.5">
          {dot}
          <span className="truncate">{appointment.clientFirstName}</span>
        </span>
      );
    }
    return (
      <span className="flex flex-col px-1.5 py-0.5">
        <span className="flex items-center gap-1">
          {dot}
          <span className="truncate font-medium">
            {appointment.clientFirstName}
          </span>
          {appointment.hasInternalNote ? (
            <span aria-hidden="true" className="shrink-0 text-text-tertiary">
              ●
            </span>
          ) : null}
        </span>
        <span className="truncate text-xs text-text-secondary">{timeText}</span>
        {heightPx >= 64 ? (
          <span className="truncate text-xs text-text-secondary">
            {session
              ? `Class ${session.bookedCount}/${session.capacity}`
              : appointment.serviceName}
            {priceText ? ` · ${priceText}` : ''}
          </span>
        ) : null}
        {heightPx > 96 ? (
          <span className="truncate text-xs text-text-secondary">
            {formatDuration(
              elapsedMinutes(appointment.startAt, appointment.endAt),
            )}
            {appointment.hasInternalNote ? ' · Note' : ''}
          </span>
        ) : null}
      </span>
    );
  }

  const conflictId = conflictPreview?.appointmentId ?? null;

  return (
    <div
      ref={scrollRef}
      data-testid="calendar-grid"
      role="grid"
      tabIndex={0}
      aria-label={ariaLabel}
      className="relative flex-1 overflow-auto"
    >
      <div role="row" className="flex min-w-full border-b border-border-subtle">
        <div
          role="presentation"
          className="sticky left-0 z-20 w-14 shrink-0 border-r border-border-subtle bg-bg-surface"
        />
        {columns.map((column) => (
          <div
            key={column.id}
            role="columnheader"
            className="sticky top-0 z-10 min-w-36 flex-1 border-r border-border-subtle bg-bg-surface px-2 py-1.5 text-center text-sm font-medium text-text-primary"
          >
            <span className="block truncate">{column.label}</span>
            {column.syncPaused ? (
              <span className="mt-0.5 inline-block rounded-xs border border-warning-border bg-warning-subtle px-1 text-xs font-normal text-warning-text">
                Sync paused
              </span>
            ) : null}
          </div>
        ))}
      </div>
      <div
        role="row"
        className="relative flex min-w-full"
        style={{ height: totalHeight }}
      >
        <div
          role="rowheader"
          className="sticky left-0 z-20 w-14 shrink-0 border-r border-border-subtle bg-bg-surface"
        >
          {hours.map((hour) => (
            <div
              key={hour}
              style={{ height: hourHeight }}
              className="relative border-t border-cal-grid-line text-right"
            >
              <span className="absolute top-0 right-2 text-xs text-text-secondary">
                {hourLabel(hour)}
              </span>
              {showNowIn(date) && nowTop !== null
                ? Math.floor(nowTop / hourHeight) === hour - startHour && (
                    <span
                      aria-hidden="true"
                      className="absolute top-0 right-0 h-1.5 w-1.5 translate-y-0 rounded-full bg-cal-now"
                      style={{
                        top: nowTop - (hour - startHour) * hourHeight - 3,
                      }}
                    />
                  )
                : null}
            </div>
          ))}
        </div>
        {columns.map((column) => {
          const columnDate = columnDateOf(column);
          const columnAppointments = appointments.filter(
            (a) => a.columnId === column.id,
          );
          const columnHolds = holds.filter((h) => h.columnId === column.id);
          const columnBlocks = blocks.filter((b) => b.columnId === column.id);
          const isNowColumn = showNowIn(columnDate);
          return (
            <div
              key={column.id}
              role="gridcell"
              data-column-id={column.id}
              className="relative min-w-36 flex-1 touch-none border-r border-border-subtle"
              onPointerDown={(event) => handleEmptyPointerDown(event, column)}
              onPointerMove={handleEmptyPointerMove}
              onPointerUp={handleEmptyPointerUp}
            >
              {hours.map((hour) => (
                <div
                  key={hour}
                  aria-hidden="true"
                  style={{ height: hourHeight }}
                  className="border-t border-cal-grid-line"
                />
              ))}
              {isNowColumn && nowTop !== null ? (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 bg-cal-past"
                  style={{ height: Math.max(0, nowTop) }}
                />
              ) : null}

              {columnBlocks.map((block) => (
                <div
                  key={block.id}
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-1 rounded-sm border border-border-subtle bg-cal-block px-1.5 py-0.5 text-xs text-text-secondary"
                  style={{
                    top: topFor(block.startAt),
                    height: heightFor(block.startAt, block.endAt),
                  }}
                >
                  <span className="block truncate">{block.title}</span>
                </div>
              ))}

              {columnHolds.map((hold) => (
                <div
                  key={hold.id}
                  aria-hidden="true"
                  className="absolute inset-x-1 rounded-sm border border-dashed border-warning-border bg-cal-hold px-1.5 py-0.5 text-xs text-warning-text"
                  style={{
                    top: topFor(hold.startAt),
                    height: heightFor(hold.startAt, hold.endAt),
                  }}
                >
                  <span className="block truncate">
                    Someone is booking
                    {nowISO
                      ? ` · ${countdownLabel(hold.expiresAt, nowISO)}`
                      : ''}
                  </span>
                </div>
              ))}

              {columnAppointments.map((appointment) => {
                const heightPx = heightFor(
                  appointment.startAt,
                  appointment.endAt,
                );
                const isConflict = conflictId === appointment.id;
                const isHighlighted = highlightedIds?.has(appointment.id);
                const isSelected = selectedId === appointment.id;
                const ariaText = `${appointment.clientFirstName}, ${appointment.serviceName}, ${timeRangeLabel(appointment.startAt, appointment.endAt, timeZone)}, ${appointment.status}${isHighlighted ? ', new booking' : ''}`;
                return (
                  <div
                    key={appointment.id}
                    data-testid="appointment-block"
                    data-appointment-id={appointment.id}
                    role="button"
                    tabIndex={0}
                    title={ariaText}
                    className={cn(
                      'absolute inset-x-1 cursor-grab touch-none overflow-hidden rounded-sm border border-border-default bg-cal-appointment-fill text-left text-sm text-text-primary',
                      appointment.status === 'no_show' &&
                        'border-danger-border bg-danger-subtle',
                      appointment.status === 'cancelled' &&
                        'opacity-45 line-through',
                      isConflict &&
                        'border-danger-border bg-cal-conflict shadow-none',
                      isSelected && 'border-border-selected bg-bg-selected',
                      focusRing,
                    )}
                    style={{
                      top: topFor(appointment.startAt),
                      height: heightPx,
                      ...(isConflict
                        ? {
                            boxShadow: 'inset 0 0 0 2px var(--danger-solid)',
                          }
                        : {}),
                      ...(isHighlighted
                        ? {
                            boxShadow: 'inset 0 0 0 2px var(--border-selected)',
                          }
                        : {}),
                      ...(appointment.isOverride ? HATCH_STYLE : {}),
                    }}
                    onPointerDown={(event) =>
                      handleBlockPointerDown(event, appointment, column)
                    }
                    onPointerMove={handleBlockPointerMove}
                    onPointerUp={handleBlockPointerUp}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        onBlockOpen(appointment.id);
                      }
                    }}
                  >
                    <span className="sr-only">{ariaText}</span>
                    {blockContent(appointment, heightPx)}
                    {isConflict && conflictPreview ? (
                      <span className="block truncate px-1.5 text-xs font-medium text-danger-text">
                        {conflictPreview.label}
                      </span>
                    ) : null}
                    <div
                      aria-hidden="true"
                      className="absolute inset-x-0 bottom-0 h-2 cursor-n-resize"
                      onPointerDown={(event) =>
                        handleResizePointerDown(event, appointment, column)
                      }
                      onPointerMove={handleResizePointerMove}
                      onPointerUp={handleResizePointerUp}
                    />
                  </div>
                );
              })}

              {dragPreview && dragPreview.columnId === column.id ? (
                <div
                  aria-hidden="true"
                  data-testid="drag-preview"
                  className={cn(
                    'pointer-events-none absolute inset-x-1 rounded-sm border border-dashed border-border-selected bg-bg-selected',
                    conflictPreview && 'border-danger-border bg-cal-conflict',
                  )}
                  style={{
                    top: topFor(dragPreview.startAt),
                    height: heightFor(dragPreview.startAt, dragPreview.endAt),
                  }}
                >
                  <span className="absolute -top-6 left-0 rounded-xs bg-bg-inverse px-1.5 py-0.5 text-xs text-text-inverse">
                    {conflictPreview
                      ? conflictPreview.label
                      : dragPreview.label}
                  </span>
                </div>
              ) : null}

              {resizePreview && resizePreview.columnId === column.id ? (
                <div
                  aria-hidden="true"
                  data-testid="resize-preview"
                  className="pointer-events-none absolute inset-x-1 rounded-sm border border-dashed border-border-selected bg-bg-selected"
                  style={{
                    top: topFor(resizePreview.startAt),
                    height: heightFor(
                      resizePreview.startAt,
                      resizePreview.newEndAt,
                    ),
                  }}
                >
                  <span className="absolute -top-6 left-0 rounded-xs bg-bg-inverse px-1.5 py-0.5 text-xs text-text-inverse">
                    {resizePreview.label}
                  </span>
                </div>
              ) : null}

              {emptyRange && emptyRange.columnId === column.id ? (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-1 rounded-sm border border-border-selected bg-bg-selected opacity-70"
                  style={{
                    top:
                      (Math.min(
                        emptyRange.anchorMinutes,
                        emptyRange.currentMinutes,
                      ) -
                        startHour * 60) *
                      minutePx,
                    height: Math.max(
                      granularityMinutes * minutePx,
                      Math.abs(
                        emptyRange.currentMinutes - emptyRange.anchorMinutes,
                      ) * minutePx,
                    ),
                  }}
                />
              ) : null}

              {isNowColumn && nowTop !== null ? (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 z-10 h-px bg-cal-now"
                  style={{ top: nowTop }}
                />
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
