'use client';

import { Temporal } from 'temporal-polyfill';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
} from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { ChevronLeft, ChevronRight, Minus, Plus } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { IconButton } from '@/components/ui/icon-button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { TagChip } from '@/components/ui/tag-chip';
import { useLiveRegion } from '@/components/ui/live-region';
import {
  cancelAppointmentAction,
  getMemberAvailabilityAction,
  moveAppointmentAction,
  shortenAppointmentAction,
} from '@/lib/actions/appointments';
import { resolveSyncConflictAction } from '@/lib/actions/sync';
import {
  addMinutes,
  addPlainDays,
  dateLongLabel,
  dateShortLabel,
  elapsedMinutes,
  instantAtMinutes,
  plainDateOf,
  timeLabel,
  weekStartOf,
} from '@/components/calendar/format';
import { AgendaList } from '@/components/calendar/AgendaList';
import { CalendarGrid } from '@/components/calendar/CalendarGrid';
import { MonthGrid } from '@/components/calendar/MonthGrid';
import type {
  CalendarColumn,
  CalendarData,
  CalendarStaffOption,
  CalendarView,
  ConflictPreview,
  DragPreview,
  ResizePreview,
} from '@/components/calendar/types';
import {
  DEFAULT_GRANULARITY_MINUTES,
  HOUR_HEIGHT_DEFAULT,
  HOUR_HEIGHT_MAX,
  HOUR_HEIGHT_MIN,
  HOUR_HEIGHT_STEP,
  HOUR_HEIGHT_STORAGE_KEY,
} from '@/components/calendar/types';
import {
  AppointmentComposer,
  type ComposerBookedInfo,
  type ComposerCategoryOption,
  type ComposerLocationOption,
  type ComposerServiceOption,
  type ComposerStaffOption,
} from './appointment-composer';
import { ClosingReview } from './closing-review';

// Calendar client island (S07): view/date/staff/location live in
// the URL (server re-renders the loader window per param); the
// island owns drag/resize previews with a confirm bar (nothing
// writes until Confirm — Ruling 14), keyboard equivalents for
// every pointer gesture (04 §2.3), the 20 s poll via
// router.refresh() (the loader is server-only, so a refresh is
// the poll; last-success timestamps drive the stale chip),
// NEW-highlight-once via the sessionStorage seen-set, and the
// drawer/composer/review surfaces.

const VIEWS: Array<{ id: CalendarView; label: string }> = [
  { id: 'day', label: 'Day' },
  { id: 'week', label: 'Week' },
  { id: 'month', label: 'Month' },
  { id: 'agenda', label: 'Agenda' },
];
const VIEW_IDS = VIEWS.map((v) => v.id);
const POLL_MS = 20_000;
const STALE_SECONDS = 40;
const SEEN_KEY = 'bw-cal-seen';

interface PendingChange {
  kind: 'move' | 'resize';
  appointmentId: string;
  startAt: string;
  endAt: string;
  label: string;
}

export interface CalendarClientProps {
  data: CalendarData;
  staff: readonly CalendarStaffOption[];
  locations: readonly ComposerLocationOption[];
  services: readonly ComposerServiceOption[];
  categories: readonly ComposerCategoryOption[];
  currency: string;
  timeZone: string;
  viewParam: string | null;
  dateParam: string;
  staffParam: readonly string[];
  locationParam: string;
  canWrite: boolean;
  canMoveAll: boolean;
}

function isView(value: string | null): value is CalendarView {
  return value !== null && (VIEW_IDS as string[]).includes(value);
}

function overlaps(
  aStart: string,
  aEnd: string,
  bStart: string,
  bEnd: string,
): boolean {
  return (
    Temporal.Instant.from(aStart).epochNanoseconds <
      Temporal.Instant.from(bEnd).epochNanoseconds &&
    Temporal.Instant.from(bStart).epochNanoseconds <
      Temporal.Instant.from(aEnd).epochNanoseconds
  );
}

export function CalendarClient(props: CalendarClientProps) {
  const {
    data,
    staff,
    locations,
    services,
    categories,
    currency,
    timeZone,
    dateParam,
    locationParam,
    canWrite,
    canMoveAll,
  } = props;
  const router = useRouter();
  const pathname = usePathname() ?? '/app/calendar';
  const searchParams = useSearchParams();
  const announce = useLiveRegion();

  const viewParam = searchParams.get('view');
  const view: CalendarView = isView(viewParam) ? viewParam : 'week';
  const dateStr = searchParams.get('date') ?? dateParam;
  const staffParamRaw = searchParams.get('staff');
  const selectedStaffIds = useMemo(
    () =>
      staffParamRaw
        ? staffParamRaw.split(',').filter(Boolean)
        : props.staffParam,
    [staffParamRaw, props.staffParam],
  );
  const locationId = searchParams.get('location') ?? locationParam;

  const [hourHeight, setHourHeight] = useState(HOUR_HEIGHT_DEFAULT);
  const [nowISO, setNowISO] = useState(() => Temporal.Now.instant().toString());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dragPreview, setDragPreview] = useState<DragPreview | null>(null);
  const [resizePreview, setResizePreview] = useState<ResizePreview | null>(
    null,
  );
  const [pending, setPending] = useState<PendingChange | null>(null);
  const [pendingError, setPendingError] = useState<string | null>(null);
  const [pendingAlternatives, setPendingAlternatives] = useState<string[]>([]);
  const [moveReason, setMoveReason] = useState('');
  const [composerInitial, setComposerInitial] = useState<{
    startAt?: string;
    staffId?: string;
    clientId?: string;
    clientLabel?: string;
    serviceId?: string;
    locationId?: string;
    walkIn?: boolean;
  } | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [highlightedIds, setHighlightedIds] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const lastServerNowRef = useRef(data.serverNowISO);
  const lastSuccessRef = useRef(Temporal.Now.instant().toString());
  const defaultViewResolvedRef = useRef(false);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const setParams = useCallback(
    (patch: Record<string, string | null>) => {
      const qs = new URLSearchParams(searchParams.toString());
      for (const [key, value] of Object.entries(patch)) {
        if (value === null || value === '') qs.delete(key);
        else qs.set(key, value);
      }
      router.replace(`${pathname}?${qs.toString()}`, { scroll: false });
    },
    [pathname, router, searchParams],
  );

  // Default view when the param is absent: mobile -> day, desktop
  // -> week, resolved once on first mount and written to the URL
  // (guarded so the replace cannot loop; the server window then
  // re-renders for the chosen view).
  useEffect(() => {
    if (isView(viewParam) || defaultViewResolvedRef.current) return;
    defaultViewResolvedRef.current = true;
    const mobile = window.matchMedia('(max-width: 1023px)').matches;
    const qs = new URLSearchParams(window.location.search);
    qs.set('view', mobile ? 'day' : 'week');
    router.replace(`${pathname}?${qs.toString()}`, { scroll: false });
    // Mount-only resolution.
  }, []);

  // Hour height density pref (localStorage per Ruling 9).
  useEffect(() => {
    try {
      const stored = Number(
        window.localStorage.getItem(HOUR_HEIGHT_STORAGE_KEY),
      );
      if (stored >= HOUR_HEIGHT_MIN && stored <= HOUR_HEIGHT_MAX) {
        setHourHeight(stored);
      }
    } catch {
      // Storage unavailable: keep the default density.
    }
  }, []);

  function changeHourHeight(next: number) {
    const clamped = Math.max(HOUR_HEIGHT_MIN, Math.min(HOUR_HEIGHT_MAX, next));
    setHourHeight(clamped);
    try {
      window.localStorage.setItem(HOUR_HEIGHT_STORAGE_KEY, String(clamped));
    } catch {
      // Non-fatal: density just does not persist.
    }
  }

  // 1 s tick drives the now-line redraw, hold countdowns and the
  // stale computation.
  useEffect(() => {
    const timer = setInterval(() => {
      setNowISO(Temporal.Now.instant().toString());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Poll: router.refresh() re-runs the server loader. Paused while
  // the tab is hidden; refreshing on return keeps data honest.
  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden) router.refresh();
    }, POLL_MS);
    function onVisible() {
      if (!document.hidden) router.refresh();
    }
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [router]);

  // Track last successful server data by its serverNowISO stamp.
  useEffect(() => {
    if (data.serverNowISO !== lastServerNowRef.current) {
      lastServerNowRef.current = data.serverNowISO;
      lastSuccessRef.current = Temporal.Now.instant().toString();
    }
  }, [data.serverNowISO]);

  const staleSeconds = Number(
    (Temporal.Instant.from(nowISO).epochNanoseconds -
      Temporal.Instant.from(lastSuccessRef.current).epochNanoseconds) /
      1_000_000_000n,
  );
  const isStale = staleSeconds > STALE_SECONDS;

  // NEW highlights: first sighting this browser session renders
  // highlighted for 2 s, then the ids join the seen-set.
  const appointmentIdsKey = data.appointments.map((a) => a.id).join(',');
  useEffect(() => {
    const ids = appointmentIdsKey ? appointmentIdsKey.split(',') : [];
    if (ids.length === 0) return;
    let seen: string[] = [];
    try {
      const raw = window.sessionStorage.getItem(SEEN_KEY);
      seen = raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      seen = [];
    }
    const unseen = ids.filter((id) => !seen.includes(id));
    if (unseen.length === 0) return;
    setHighlightedIds(new Set(unseen));
    const timer = setTimeout(() => {
      try {
        const raw = window.sessionStorage.getItem(SEEN_KEY);
        const current: string[] = raw ? (JSON.parse(raw) as string[]) : [];
        const merged = [...new Set([...current, ...ids])];
        window.sessionStorage.setItem(SEEN_KEY, JSON.stringify(merged));
      } catch {
        // Seen-set best-effort (private mode): highlights may repeat.
      }
      setHighlightedIds(new Set());
    }, 2000);
    return () => clearTimeout(timer);
    // Runs when the visible id set changes (polls included).
  }, [appointmentIdsKey]);

  useEffect(
    () => () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    },
    [],
  );

  function showToast(text: string) {
    setToast(text);
    announce(text);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 5000);
  }

  // ---- view mapping -------------------------------------------------

  const uiAppointments = useMemo(
    () =>
      data.appointments.map((a) => ({
        ...a,
        columnId:
          view === 'week' ? plainDateOf(a.startAt, timeZone) : a.staffProfileId,
      })),
    [data.appointments, view, timeZone],
  );
  const uiHolds = useMemo(
    () =>
      data.holds.map((h) => ({
        ...h,
        columnId:
          view === 'week' ? plainDateOf(h.startAt, timeZone) : h.staffProfileId,
      })),
    [data.holds, view, timeZone],
  );
  const uiBlocks = useMemo(
    () =>
      data.blocks.map((b) => ({
        ...b,
        columnId:
          view === 'week' ? plainDateOf(b.startAt, timeZone) : b.staffProfileId,
      })),
    [data.blocks, view, timeZone],
  );

  const visibleStaff = useMemo(() => {
    const base =
      selectedStaffIds.length === 0
        ? staff
        : staff.filter((s) => selectedStaffIds.includes(s.id));
    const known = new Set(base.map((s) => s.id));
    const extra: CalendarStaffOption[] = [];
    for (const a of data.appointments) {
      if (!known.has(a.staffProfileId)) {
        known.add(a.staffProfileId);
        extra.push({
          id: a.staffProfileId,
          name: staff.find((s) => s.id === a.staffProfileId)?.name ?? 'Staff',
        });
      }
    }
    return [...base, ...extra];
  }, [staff, selectedStaffIds, data.appointments]);

  const columns: CalendarColumn[] = useMemo(() => {
    if (view === 'week') {
      const start = weekStartOf(dateStr);
      return Array.from({ length: 7 }, (_, i) => {
        const d = addPlainDays(start, i);
        return { id: d, label: dateShortLabel(d), date: d };
      });
    }
    const paused = new Set(data.syncPausedStaffIds ?? []);
    return visibleStaff.map((s) => ({
      id: s.id,
      label: s.name,
      syncPaused: paused.has(s.id) || undefined,
    }));
  }, [view, dateStr, visibleStaff, data.syncPausedStaffIds]);

  const todayPlain = plainDateOf(nowISO, timeZone);
  const nowLineInView =
    view === 'day'
      ? dateStr === todayPlain
      : view === 'week'
        ? columns.some((c) => c.date === todayPlain)
        : false;
  const gridAriaLabel = `${VIEWS.find((v) => v.id === view)?.label} view${
    view === 'month'
      ? ` for ${dateStr}`
      : view === 'week'
        ? `, week of ${dateShortLabel(weekStartOf(dateStr))}`
        : ` for ${dateLongLabel(dateStr)}`
  }, ${uiAppointments.length} appointments, ${
    nowLineInView
      ? `now ${timeLabel(nowISO, timeZone)}`
      : 'now line not visible'
  }`;

  const staffLabels = useMemo(() => {
    const labels: Record<string, string> = {};
    for (const member of staff) labels[member.id] = member.name;
    return labels;
  }, [staff]);

  // Local conflict detection for previews/confirms (appointment
  // overlaps only; hours conflicts surface from the server).
  const conflictOther = useCallback(
    (appointmentId: string, startAt: string, endAt: string) =>
      data.appointments.find(
        (a) =>
          a.id !== appointmentId &&
          a.staffProfileId ===
            data.appointments.find((x) => x.id === appointmentId)
              ?.staffProfileId &&
          overlaps(startAt, endAt, a.startAt, a.endAt),
      ) ?? null,
    [data.appointments],
  );

  const dragConflict: ConflictPreview | null = useMemo(() => {
    if (!dragPreview) return null;
    const other = conflictOther(
      dragPreview.appointmentId,
      dragPreview.startAt,
      dragPreview.endAt,
    );
    return other
      ? {
          appointmentId: dragPreview.appointmentId,
          label: `Overlaps ${timeLabel(other.startAt, timeZone)}`,
        }
      : null;
  }, [dragPreview, conflictOther, timeZone]);

  const pendingAppointment = pending
    ? (data.appointments.find((a) => a.id === pending.appointmentId) ?? null)
    : null;
  const pendingConflictOther =
    pending && pendingAppointment
      ? conflictOther(pending.appointmentId, pending.startAt, pending.endAt)
      : null;
  const pendingIsLongerResize =
    pending?.kind === 'resize' &&
    pendingAppointment !== null &&
    Temporal.Instant.from(pending.endAt).epochNanoseconds >
      Temporal.Instant.from(pendingAppointment.endAt).epochNanoseconds;

  // ---- navigation ---------------------------------------------------

  function navigatePeriod(direction: 1 | -1) {
    let next = dateStr;
    if (view === 'day') next = addPlainDays(dateStr, direction);
    else if (view === 'week' || view === 'agenda')
      next = addPlainDays(dateStr, 7 * direction);
    else
      next = Temporal.PlainDate.from(dateStr)
        .add({ months: direction })
        .toString();
    setParams({ date: next });
  }

  function openAppointment(id: string) {
    setSelectedId(id);
    router.push(`/app/calendar/appointments/${id}`);
  }

  function handleComposerBooked(info: ComposerBookedInfo) {
    setComposerInitial(null);
    setPending(null);
    setPendingError(null);
    setPendingAlternatives([]);
    router.refresh();
    const dateText = info.startAt
      ? dateShortLabel(plainDateOf(info.startAt, timeZone))
      : '';
    const text = `Booked · ${info.clientLabel}${dateText ? ` ${dateText}` : ''}`;
    showToast(text);
  }

  // ---- confirm bar ----------------------------------------------------

  async function confirmPending() {
    if (!pending || !pendingAppointment) return;
    setPendingError(null);
    setPendingAlternatives([]);
    setBusy(true);
    try {
      if (pending.kind === 'resize') {
        const result = await shortenAppointmentAction({
          appointmentId: pending.appointmentId,
          newEndAt: pending.endAt,
        });
        setBusy(false);
        if (!result.ok) {
          setPendingError(result.message);
          if (result.alternatives) {
            setPendingAlternatives(result.alternatives.map((a) => a.startAt));
          }
          return;
        }
        setPending(null);
        showToast('Appointment shortened.');
        router.refresh();
        return;
      }
      const result = await moveAppointmentAction({
        appointmentId: pending.appointmentId,
        newStartAt: pending.startAt,
        ...(moveReason.trim() ? { overrideReason: moveReason.trim() } : {}),
      });
      setBusy(false);
      if (!result.ok) {
        setPendingError(result.message);
        if (result.alternatives) {
          setPendingAlternatives(result.alternatives.map((a) => a.startAt));
        }
        return;
      }
      const moved = pending;
      setPending(null);
      setMoveReason('');
      showToast(`Moved to ${timeLabel(moved.startAt, timeZone)}.`);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  // Phase 8 sync conflicts: keep both (resolve, block stays) or
  // ignore this event (resolve + suppress the external block).
  async function handleSyncConflict(
    conflictId: string,
    resolution: 'keep_both' | 'ignored',
  ) {
    setBusy(true);
    try {
      const result = await resolveSyncConflictAction({
        conflictId,
        resolution,
      });
      if (!result.ok) {
        showToast(result.message);
        return;
      }
      showToast(
        resolution === 'ignored'
          ? 'Personal event ignored for this appointment.'
          : 'Kept both. The appointment stays as booked.',
      );
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  function findAnotherTime() {
    if (!pending || !pendingAppointment) return;
    setComposerInitial({
      clientId: pendingAppointment.clientId,
      serviceId: pendingAppointment.serviceId,
      staffId: pendingAppointment.staffProfileId,
      locationId: pendingAppointment.locationId,
      startAt: pending.startAt,
    });
    setPending(null);
    setPendingError(null);
  }

  // ---- keyboard --------------------------------------------------------

  function focusAppointment(id: string) {
    document
      .querySelector<HTMLElement>(`[data-appointment-id="${id}"]`)
      ?.focus();
  }

  function moveSelection(direction: 1 | -1) {
    const sorted = [...uiAppointments].sort((a, b) =>
      a.startAt < b.startAt ? -1 : 1,
    );
    if (sorted.length === 0) return;
    const index = selectedId
      ? sorted.findIndex((a) => a.id === selectedId)
      : -1;
    const next =
      index === -1
        ? direction === 1
          ? sorted[0]
          : sorted[sorted.length - 1]
        : sorted[Math.max(0, Math.min(sorted.length - 1, index + direction))];
    if (next) {
      setSelectedId(next.id);
      focusAppointment(next.id);
    }
  }

  function shiftSelectedBySlot(direction: 1 | -1) {
    const appointment = data.appointments.find((a) => a.id === selectedId);
    if (!appointment) return;
    const delta = DEFAULT_GRANULARITY_MINUTES * direction;
    const newStart = addMinutes(appointment.startAt, delta);
    setPending({
      kind: 'move',
      appointmentId: appointment.id,
      startAt: newStart,
      endAt: addMinutes(appointment.endAt, delta),
      label: timeLabel(newStart, timeZone),
    });
    setPendingError(null);
    setPendingAlternatives([]);
  }

  async function openComposerAtNextFree() {
    const firstService = services[0];
    if (!firstService || !canWrite) {
      setComposerInitial({
        startAt: instantAtMinutes(dateStr, 9 * 60, timeZone),
      });
      return;
    }
    const result = await getMemberAvailabilityAction({
      serviceId: firstService.id,
      locationId,
      staffId: selectedStaffIds[0] ?? 'any',
      dateFrom: todayPlain,
      dateTo: addPlainDays(todayPlain, 6),
    });
    const first = result.ok ? result.data.days[0]?.candidates[0] : undefined;
    setComposerInitial({
      serviceId: firstService.id,
      startAt: first?.startAt ?? instantAtMinutes(todayPlain, 9 * 60, timeZone),
      staffId: first?.staffProfileId ?? selectedStaffIds[0],
      locationId,
    });
  }

  useEffect(() => {
    function onKeyDown(event: globalThis.KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (
        target?.closest('input, textarea, select, [contenteditable="true"]')
      ) {
        return;
      }
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        if (event.shiftKey) {
          shiftSelectedBySlot(event.key === 'ArrowRight' ? 1 : -1);
        } else {
          navigatePeriod(event.key === 'ArrowRight' ? 1 : -1);
        }
        return;
      }
      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        event.preventDefault();
        moveSelection(event.key === 'ArrowDown' ? 1 : -1);
        return;
      }
      if (event.key === 't' || event.key === 'T') {
        setParams({ date: todayPlain });
        return;
      }
      if (['1', '2', '3', '4'].includes(event.key)) {
        const targetView = VIEW_IDS[Number(event.key) - 1];
        if (targetView) setParams({ view: targetView });
        return;
      }
      if (event.key === 'n' || event.key === 'N') {
        if (canWrite) void openComposerAtNextFree();
        return;
      }
      if (event.key === 'Enter') {
        // Blocks handle their own Enter; only the container path
        // (focus on the wrapper) opens the selected appointment.
        const active = document.activeElement as HTMLElement | null;
        if (active?.dataset?.appointmentId) return;
        if (selectedId) openAppointment(selectedId);
        return;
      }
      if (event.key === 'Delete' && selectedId) {
        event.preventDefault();
        setDeleteOpen(true);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // Selected/view state is read through refs/callbacks defined in
    // the component body; re-subscribing per render is harmless.
  });

  function handleFocus(event: FocusEvent<HTMLDivElement>) {
    const block = (event.target as HTMLElement).closest<HTMLElement>(
      '[data-appointment-id]',
    );
    if (block?.dataset.appointmentId) {
      setSelectedId(block.dataset.appointmentId);
    }
  }

  async function confirmDelete() {
    if (!selectedId) return;
    setBusy(true);
    const result = await cancelAppointmentAction({
      appointmentId: selectedId,
    });
    setBusy(false);
    setDeleteOpen(false);
    if (!result.ok) {
      showToast(result.message);
      return;
    }
    showToast('Appointment cancelled.');
    setSelectedId(null);
    router.refresh();
  }

  // ---- render -----------------------------------------------------------

  const anchorAppointments = uiAppointments.filter(
    (a) => plainDateOf(a.startAt, timeZone) === dateStr,
  );
  const showFilteredEmpty =
    view === 'day' &&
    anchorAppointments.length === 0 &&
    selectedStaffIds.length > 0;
  const showEmptyDay =
    view === 'day' &&
    anchorAppointments.length === 0 &&
    selectedStaffIds.length === 0;

  return (
    <div
      className="flex min-h-0 min-w-0 flex-1 flex-col gap-3"
      onFocus={handleFocus}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => setParams({ date: todayPlain })}
        >
          Today
        </Button>
        <IconButton
          type="button"
          variant="ghost"
          size="sm"
          aria-label="Previous period"
          onClick={() => navigatePeriod(-1)}
        >
          <ChevronLeft aria-hidden="true" size={16} strokeWidth={1.75} />
        </IconButton>
        <IconButton
          type="button"
          variant="ghost"
          size="sm"
          aria-label="Next period"
          onClick={() => navigatePeriod(1)}
        >
          <ChevronRight aria-hidden="true" size={16} strokeWidth={1.75} />
        </IconButton>
        <span className="text-base font-medium text-text-primary">
          {view === 'week'
            ? `${dateShortLabel(weekStartOf(dateStr))} – ${dateShortLabel(addPlainDays(weekStartOf(dateStr), 6))}`
            : view === 'month'
              ? dateLongLabel(dateStr)
              : dateLongLabel(dateStr)}
        </span>

        <div
          data-testid="view-switch"
          role="group"
          aria-label="Calendar view"
          className="flex items-center gap-0.5 rounded-md border border-border-default bg-bg-surface p-0.5"
        >
          {VIEWS.map((v) => (
            <button
              key={v.id}
              type="button"
              data-testid={`view-${v.id}`}
              aria-pressed={view === v.id}
              onClick={() => setParams({ view: v.id })}
              className={
                view === v.id
                  ? 'inline-flex h-7 items-center rounded-sm bg-bg-selected px-2.5 text-sm font-medium text-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus'
                  : 'inline-flex h-7 items-center rounded-sm px-2.5 text-sm font-medium text-text-secondary hover:bg-bg-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus'
              }
            >
              {v.label}
            </button>
          ))}
        </div>

        {locations.length > 1 ? (
          <label className="flex items-center gap-2 text-sm text-text-secondary">
            <span className="sr-only">Location</span>
            <Select
              value={locationId}
              onChange={(e) => setParams({ location: e.target.value })}
              aria-label="Location"
            >
              {locations.map((location) => (
                <option key={location.id} value={location.id}>
                  {location.name}
                </option>
              ))}
            </Select>
          </label>
        ) : null}

        {data.attention.length > 0 ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="attention-badge"
            onClick={() => setReviewOpen(true)}
          >
            {data.attention.length} need attention
          </Button>
        ) : null}

        <span className="flex-1" />

        <IconButton
          type="button"
          variant="ghost"
          size="sm"
          aria-label="Decrease hour height"
          data-testid="density-decrease"
          disabled={hourHeight <= HOUR_HEIGHT_MIN}
          onClick={() => changeHourHeight(hourHeight - HOUR_HEIGHT_STEP)}
        >
          <Minus aria-hidden="true" size={16} strokeWidth={1.75} />
        </IconButton>
        <IconButton
          type="button"
          variant="ghost"
          size="sm"
          aria-label="Increase hour height"
          data-testid="density-increase"
          disabled={hourHeight >= HOUR_HEIGHT_MAX}
          onClick={() => changeHourHeight(hourHeight + HOUR_HEIGHT_STEP)}
        >
          <Plus aria-hidden="true" size={16} strokeWidth={1.75} />
        </IconButton>

        {canWrite ? (
          <>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              data-testid="walkin-btn"
              onClick={() =>
                setComposerInitial({
                  startAt: instantAtMinutes(dateStr, 9 * 60, timeZone),
                  walkIn: true,
                })
              }
            >
              Walk-in
            </Button>
            <Button
              type="button"
              size="sm"
              data-testid="new-appointment-btn"
              onClick={() =>
                setComposerInitial({
                  startAt: instantAtMinutes(dateStr, 9 * 60, timeZone),
                })
              }
            >
              New appointment
            </Button>
          </>
        ) : null}
      </div>

      {staff.length > 0 ? (
        <div
          role="group"
          aria-label="Visible staff"
          className="flex flex-wrap items-center gap-1.5"
        >
          {staff.map((member) => {
            const selected =
              selectedStaffIds.length === 0 ||
              selectedStaffIds.includes(member.id);
            return (
              <TagChip
                key={member.id}
                selected={selected}
                onSelect={() => {
                  const next = selectedStaffIds.includes(member.id)
                    ? selectedStaffIds.filter((id) => id !== member.id)
                    : [...selectedStaffIds, member.id];
                  setParams({
                    staff: next.length > 0 ? next.join(',') : null,
                  });
                }}
              >
                {member.name}
              </TagChip>
            );
          })}
        </div>
      ) : null}

      {pending ? (
        <div
          role="status"
          data-testid="confirm-bar"
          className={
            pendingConflictOther
              ? 'flex flex-wrap items-center gap-2 rounded-md border border-danger-border bg-danger-subtle px-3 py-2'
              : 'flex flex-wrap items-center gap-2 rounded-md border border-border-subtle bg-bg-surface px-3 py-2'
          }
        >
          {pendingConflictOther ? (
            <>
              <span className="text-sm font-medium text-danger-text">
                Overlaps {timeLabel(pendingConflictOther.startAt, timeZone)}
              </span>
              <Button
                type="button"
                variant="danger"
                size="sm"
                disabled={busy}
                onClick={() => void confirmPending()}
              >
                Move anyway
              </Button>
              {!canMoveAll ? (
                <span
                  className="text-xs text-text-secondary"
                  title="Only a manager can book overlapping appointments"
                >
                  Only a manager can book overlapping appointments
                </span>
              ) : (
                <label className="flex items-center gap-1 text-xs text-text-secondary">
                  Reason
                  <Input
                    type="text"
                    value={moveReason}
                    onChange={(e) => setMoveReason(e.target.value)}
                    aria-label="Reason for moving outside working hours"
                  />
                </label>
              )}
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={findAnotherTime}
              >
                Find another time
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setPending(null);
                  setMoveReason('');
                }}
              >
                Undo
              </Button>
            </>
          ) : pendingIsLongerResize ? (
            <>
              <span className="text-sm text-text-primary">
                New end {timeLabel(pending.endAt, timeZone)}
              </span>
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  const id = pending.appointmentId;
                  setPending(null);
                  openAppointment(id);
                }}
              >
                Extend…
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setPending(null)}
              >
                Undo
              </Button>
            </>
          ) : (
            <>
              <span className="text-sm text-text-primary">
                {pending.kind === 'move'
                  ? `Move to ${timeLabel(pending.startAt, timeZone)}`
                  : `New end ${timeLabel(pending.endAt, timeZone)}`}
              </span>
              <Button
                type="button"
                size="sm"
                loading={busy}
                data-testid="confirm-move-btn"
                onClick={() => void confirmPending()}
              >
                {pending.kind === 'move'
                  ? `Confirm move ${timeLabel(pending.startAt, timeZone)}`
                  : `Confirm new end ${timeLabel(pending.endAt, timeZone)}`}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setPending(null)}
              >
                Undo
              </Button>
            </>
          )}
          {pendingError ? (
            <span className="basis-full text-sm text-danger-text" role="alert">
              {pendingError}
            </span>
          ) : null}
          {pendingAlternatives.length > 0 ? (
            <span className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={findAnotherTime}
              >
                Find another time
              </Button>
              {pendingAlternatives.map((alt) => (
                <Button
                  key={alt}
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setPending((p) =>
                      p
                        ? {
                            ...p,
                            startAt: alt,
                            endAt: addMinutes(
                              alt,
                              elapsedMinutes(
                                pendingAppointment?.startAt ?? alt,
                                pendingAppointment?.endAt ?? alt,
                              ),
                            ),
                            label: timeLabel(alt, timeZone),
                          }
                        : p,
                    )
                  }
                >
                  {timeLabel(alt, timeZone)}
                </Button>
              ))}
            </span>
          ) : null}
        </div>
      ) : null}

      {(data.syncConflicts ?? []).length > 0 ? (
        <Alert
          variant="warning"
          title={`${(data.syncConflicts ?? []).length} personal event${(data.syncConflicts ?? []).length === 1 ? '' : 's'} overlap${(data.syncConflicts ?? []).length === 1 ? 's' : ''} your appointments`}
        >
          <ul className="flex flex-col gap-1.5">
            {(data.syncConflicts ?? []).map((conflict) => {
              const appointment = data.appointments.find(
                (a) => a.id === conflict.appointmentId,
              );
              const label = appointment
                ? `${appointment.serviceName} · ${dateShortLabel(plainDateOf(appointment.startAt, timeZone))} ${timeLabel(appointment.startAt, timeZone)}`
                : 'Appointment';
              return (
                <li
                  key={conflict.id}
                  className="flex flex-wrap items-center gap-2"
                >
                  <span>
                    {label}
                    {conflict.summary ? ` — ${conflict.summary}` : ''}
                  </span>
                  {canWrite ? (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() =>
                          void handleSyncConflict(conflict.id, 'keep_both')
                        }
                      >
                        Keep both
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={busy}
                        onClick={() => openAppointment(conflict.appointmentId)}
                      >
                        Move
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={busy}
                        onClick={() =>
                          void handleSyncConflict(conflict.id, 'ignored')
                        }
                      >
                        Ignore this event
                      </Button>
                    </>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </Alert>
      ) : null}

      {isStale ? (
        <Alert variant="warning">
          Last updated {Math.max(1, Math.floor(staleSeconds / 60))} minute
          {Math.floor(staleSeconds / 60) === 1 ? '' : 's'} ago ·{' '}
          <button
            type="button"
            className="underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus"
            onClick={() => router.refresh()}
          >
            Refresh
          </button>
        </Alert>
      ) : null}

      {toast ? (
        <div
          role="status"
          data-testid="calendar-toast"
          className="text-sm text-text-secondary"
        >
          {toast}
        </div>
      ) : null}

      {showFilteredEmpty ? (
        <div className="flex items-center gap-2 px-1 py-1">
          <p className="text-sm text-text-secondary">
            No appointments match these filters
          </p>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setParams({ staff: null })}
          >
            Clear filters
          </Button>
        </div>
      ) : showEmptyDay ? (
        <div className="flex items-center gap-2 px-1 py-1">
          <p className="text-sm text-text-secondary">No appointments today</p>
          {canWrite ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() =>
                setComposerInitial({
                  startAt: instantAtMinutes(dateStr, 9 * 60, timeZone),
                })
              }
            >
              Add appointment
            </Button>
          ) : null}
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1 flex-col">
        {view === 'agenda' ? (
          <AgendaList
            appointments={uiAppointments}
            timeZone={timeZone}
            currency={currency}
            staffLabels={staffLabels}
            highlightedIds={highlightedIds}
            selectedId={selectedId}
            onBlockOpen={openAppointment}
          />
        ) : view === 'month' ? (
          <MonthGrid
            anchorDate={dateStr}
            appointments={data.appointments.map((a) => ({
              ...a,
              columnId: a.staffProfileId,
            }))}
            timeZone={timeZone}
            todayPlainDate={todayPlain}
            onDayOpen={(plainDate) =>
              setParams({ date: plainDate, view: 'day' })
            }
            onBlockOpen={openAppointment}
          />
        ) : (
          <CalendarGrid
            columns={columns}
            date={dateStr}
            timeZone={timeZone}
            appointments={uiAppointments}
            holds={uiHolds}
            blocks={uiBlocks}
            classSessions={data.classSessions}
            hourHeight={hourHeight}
            granularityMinutes={DEFAULT_GRANULARITY_MINUTES}
            nowISO={nowISO}
            currency={currency}
            ariaLabel={gridAriaLabel}
            highlightedIds={highlightedIds}
            selectedId={selectedId}
            conflictPreview={dragConflict}
            dragPreview={dragPreview}
            resizePreview={resizePreview}
            onBlockOpen={openAppointment}
            onEmptySlot={(sel) => {
              setComposerInitial({
                startAt: sel.startAt,
                staffId:
                  view === 'day' && staffLabels[sel.columnId]
                    ? sel.columnId
                    : undefined,
                locationId,
              });
            }}
            onDragPreview={(preview) => setDragPreview(preview)}
            onDragDrop={(preview) => {
              setDragPreview(null);
              setPending({
                kind: 'move',
                appointmentId: preview.appointmentId,
                startAt: preview.startAt,
                endAt: preview.endAt,
                label: preview.label,
              });
              setPendingError(null);
              setPendingAlternatives([]);
            }}
            onResizePreview={(preview) => setResizePreview(preview)}
            onResizeDrop={(preview) => {
              setResizePreview(null);
              setPending({
                kind: 'resize',
                appointmentId: preview.appointmentId,
                startAt: preview.startAt,
                endAt: preview.newEndAt,
                label: preview.label,
              });
              setPendingError(null);
              setPendingAlternatives([]);
            }}
          />
        )}
      </div>

      {composerInitial ? (
        <AppointmentComposer
          services={services}
          categories={categories}
          staff={staff}
          locations={locations}
          currency={currency}
          timeZone={timeZone}
          initial={{
            startAt: composerInitial.startAt,
            staffId: composerInitial.staffId,
            clientId: composerInitial.clientId,
            clientLabel: composerInitial.clientLabel,
            serviceId: composerInitial.serviceId,
            locationId: composerInitial.locationId ?? locationId,
          }}
          initialWalkIn={composerInitial.walkIn ?? false}
          canOverride={canMoveAll}
          onClose={() => setComposerInitial(null)}
          onBooked={handleComposerBooked}
        />
      ) : null}

      {reviewOpen ? (
        <ClosingReview
          appointments={uiAppointments}
          attention={data.attention}
          timeZone={timeZone}
          todayPlainDate={todayPlain}
          onClose={() => setReviewOpen(false)}
          onOpenAppointment={(id) => {
            setReviewOpen(false);
            openAppointment(id);
          }}
          onViewTomorrow={() => {
            setReviewOpen(false);
            setParams({ date: addPlainDays(todayPlain, 1), view: 'day' });
          }}
        />
      ) : null}

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={(open) => {
          if (!open) setDeleteOpen(false);
        }}
        title="Cancel this appointment?"
        description="Cancelling releases the time and the client will be told."
        confirmLabel="Cancel appointment"
        cancelLabel="Keep appointment"
        variant="danger"
        confirmLoading={busy}
        onConfirm={() => void confirmDelete()}
      />
    </div>
  );
}
