// Calendar presentational types (05-components §8.1–8.2, Phase 6 C3).
// Loader mapping (lib/actions/handlers.ts loadCalendarData, read
// verbatim in C3): CalendarAppointmentRow -> CalendarAppointment,
// CalendarHoldRow -> CalendarHold, CalendarBlockRow -> CalendarBlock,
// CalendarClassSessionRow -> CalendarClassSession,
// CalendarAttentionRow -> CalendarAttention, CalendarData ->
// CalendarData. Field names/shapes are identical to the loader rows.
//
// ONE presentational addition: `columnId`. The calendar-client maps
// each loader row to its column BEFORE handing props down — the
// appointment's staffProfileId in day view, its local date
// (YYYY-MM-DD in the location zone) in week view — so CalendarGrid
// stays column-kind agnostic and components never fetch (05 §11.6).

export type CalendarView = 'day' | 'week' | 'month' | 'agenda';

export interface CalendarColumn {
  id: string;
  label: string;
  /** Plain date (YYYY-MM-DD, location zone) this column shows; defaults to the grid's anchor date. */
  date?: string;
  /** Phase 8: this staff member's calendar sync is degraded. */
  syncPaused?: boolean;
}

export interface CalendarStaffOption {
  id: string;
  name: string;
}

export interface CalendarAppointment {
  id: string;
  staffProfileId: string;
  clientId: string;
  serviceId: string;
  locationId: string;
  classSessionId: string | null;
  seriesId: string | null;
  serviceName: string;
  clientFirstName: string;
  startAt: string;
  endAt: string;
  timezone: string;
  status: string;
  isOverride: boolean;
  priceMinor: number;
  hasInternalNote: boolean;
  /** Presentational column key (see header comment). */
  columnId: string;
}

export interface CalendarHold {
  id: string;
  staffProfileId: string;
  serviceId: string;
  startAt: string;
  endAt: string;
  expiresAt: string;
  columnId: string;
}

export interface CalendarBlock {
  id: string;
  staffProfileId: string;
  locationId: string | null;
  title: string;
  startAt: string;
  endAt: string;
  columnId: string;
}

export interface CalendarClassSession {
  id: string;
  serviceId: string;
  staffProfileId: string;
  locationId: string;
  startAt: string;
  endAt: string;
  capacity: number;
  bookedCount: number;
  status: string;
}

export interface CalendarAttention {
  appointmentId: string;
  staffProfileId: string;
  clientFirstName: string;
  serviceName: string;
  startAt: string;
  endAt: string;
  status: string;
}

/** Phase 8 additive: unresolved personal-calendar conflict. */
export interface CalendarSyncConflict {
  id: string;
  appointmentId: string;
  summary: string | null;
  provider: string;
}

/** Loader CalendarData plus the column mapping applied per view. */
export interface CalendarData {
  appointments: CalendarAppointment[];
  holds: CalendarHold[];
  blocks: CalendarBlock[];
  classSessions: CalendarClassSession[];
  attention: CalendarAttention[];
  serverNowISO: string;
  syncConflicts?: CalendarSyncConflict[];
  syncPausedStaffIds?: string[];
}

export interface DragPreview {
  appointmentId: string;
  columnId: string;
  startAt: string;
  endAt: string;
  label: string;
}

export interface ResizePreview {
  appointmentId: string;
  columnId: string;
  startAt: string;
  newEndAt: string;
  label: string;
}

export interface EmptySlotSelection {
  columnId: string;
  startAt: string;
  endAt: string;
}

export interface ConflictPreview {
  appointmentId: string;
  /** Text like `Overlaps 3:15 pm` rendered inside the preview block (04 §2.4). */
  label: string;
}

/** Slot granularity fallback when no tenant setting rides the loader (15 min, 05 §8.1 rule 9). */
export const DEFAULT_GRANULARITY_MINUTES = 15;

/** Hour-height bounds (04 §2.3 density menu / pinch). */
export const HOUR_HEIGHT_MIN = 40;
export const HOUR_HEIGHT_MAX = 80;
export const HOUR_HEIGHT_DEFAULT = 56;
export const HOUR_HEIGHT_STEP = 8;
export const HOUR_HEIGHT_STORAGE_KEY = 'bw-cal-hour-height';
