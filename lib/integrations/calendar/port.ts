// Calendar provider port (04-calendar-sync §6): Google and Microsoft
// both implement this shape so the sync domain never learns which
// provider a connection belongs to. Tokens arrive DECRYPTED in
// CalendarConnectionRef (the sync service decrypts at the boundary
// and re-encrypts on refresh); implementations must never log them.

export type CalendarProvider = 'google' | 'microsoft';

export interface CalendarConnectionRef {
  id: string;
  provider: CalendarProvider;
  externalCalendarId: string;
  accessToken: string;
  refreshToken: string | null;
  syncToken: string | null;
  channelId: string | null;
  channelExpiryISO: string | null;
}

export interface NormalizedEvent {
  providerEventId: string;
  summary: string;
  startAtISO: string;
  endAtISO: string;
  isAllDay: boolean;
  // Google transparency=transparent / MS showAs=free: not busy.
  transparent: boolean;
  cancelled: boolean;
  // IANA zone the wall-clock bounds were read in (all-day events);
  // null when the provider instant was already absolute.
  zoneId: string | null;
}

export interface TokenResult {
  accessToken: string;
  refreshToken: string | null;
  expiresInSeconds: number;
}

export interface PushEventInput {
  summary: string;
  description: string;
  location: string;
  startAtISO: string;
  endAtISO: string;
  timeZone: string;
}

export interface ListEventsOpts {
  syncToken: string | null;
  timeMinISO: string;
  timeMaxISO: string;
  // Calendar zone for all-day bounds when the event carries none.
  timeZone?: string | null;
}

export interface CalendarPort {
  exchangeCode(
    code: string,
    redirectUri: string,
  ): Promise<TokenResult>;
  refreshAccessToken(refreshToken: string): Promise<TokenResult>;
  listCalendars(
    accessToken: string,
  ): Promise<Array<{ id: string; summary: string; primary: boolean }>>;
  listEvents(
    conn: CalendarConnectionRef,
    opts: ListEventsOpts,
  ): Promise<{ events: NormalizedEvent[]; nextSyncToken: string | null }>;
  createEvent(
    conn: CalendarConnectionRef,
    input: PushEventInput,
  ): Promise<{ providerEventId: string }>;
  updateEvent(
    conn: CalendarConnectionRef,
    providerEventId: string,
    input: PushEventInput,
  ): Promise<void>;
  deleteEvent(
    conn: CalendarConnectionRef,
    providerEventId: string,
  ): Promise<void>;
  createWatch(
    conn: CalendarConnectionRef,
  ): Promise<{ channelId: string; expiryISO: string }>;
  stopWatch(conn: CalendarConnectionRef): Promise<void>;
}

// 410 Gone signal: sync token / delta link expired. The sync service
// clears the stored token and does ONE full resync in the same run.
export class CalendarGoneError extends Error {
  constructor(message = 'sync token gone (410)') {
    super(message);
    this.name = 'CalendarGoneError';
  }
}

// Provider not configured (missing client id/secret env). Routes map
// this to 503; job handlers let it throw so the runner retries.
export class CalendarConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CalendarConfigError';
  }
}
