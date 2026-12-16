import { randomUUID } from 'node:crypto';
import {
  CalendarGoneError,
  type CalendarConnectionRef,
  type CalendarPort,
  type ListEventsOpts,
  type NormalizedEvent,
  type PushEventInput,
  type TokenResult,
} from './port';

// Scriptable in-memory CalendarPort for tests: per-calendar event
// stores, a call log for push assertions, failNext failure injection
// (next n calls of the named method throw), and goneOnce (the first
// listEvents throws CalendarGoneError, then behaves).

export type FakeCalendarMethod =
  | 'exchangeCode'
  | 'refreshAccessToken'
  | 'listCalendars'
  | 'listEvents'
  | 'createEvent'
  | 'updateEvent'
  | 'deleteEvent'
  | 'createWatch'
  | 'stopWatch';

export interface FakeCalendarCall {
  method: FakeCalendarMethod;
  externalCalendarId: string | null;
  providerEventId: string | null;
  input: PushEventInput | null;
}

export interface FakeStoredEvent extends NormalizedEvent {
  description: string;
  location: string;
}

const MAX_FAILURES = 100;

export class FakeCalendarPort implements CalendarPort {
  readonly provider: 'google' | 'microsoft';
  // externalCalendarId -> calendars seeded by tests.
  readonly calendars = new Map<
    string,
    Array<{ id: string; summary: string; primary: boolean }>
  >();
  // externalCalendarId -> providerEventId -> event.
  readonly events = new Map<string, Map<string, FakeStoredEvent>>();
  readonly calls: FakeCalendarCall[] = [];
  goneOnce = false;
  failRefresh = false;

  private readonly failures = new Map<FakeCalendarMethod, Error[]>();
  private syncCounter = 0;

  constructor(provider: 'google' | 'microsoft' = 'google') {
    this.provider = provider;
  }

  failNext(method: FakeCalendarMethod, error: Error, n = 1): void {
    const queue = this.failures.get(method) ?? [];
    for (let i = 0; i < Math.min(n, MAX_FAILURES); i += 1) {
      queue.push(error);
    }
    this.failures.set(method, queue);
  }

  private maybeFail(method: FakeCalendarMethod): void {
    const queue = this.failures.get(method);
    const error = queue?.shift();
    if (error) {
      throw error;
    }
  }

  private storeFor(externalCalendarId: string): Map<string, FakeStoredEvent> {
    let store = this.events.get(externalCalendarId);
    if (!store) {
      store = new Map();
      this.events.set(externalCalendarId, store);
    }
    return store;
  }

  // Test seeding helpers (not port methods).
  seedCalendar(
    id: string,
    summary: string,
    primary = false,
  ): void {
    const list = this.calendars.get('__all__') ?? [];
    list.push({ id, summary, primary });
    this.calendars.set('__all__', list);
  }

  seedEvent(
    externalCalendarId: string,
    event: Omit<NormalizedEvent, 'transparent' | 'cancelled' | 'zoneId'> &
      Partial<Pick<NormalizedEvent, 'transparent' | 'cancelled' | 'zoneId'>>,
  ): void {
    this.storeFor(externalCalendarId).set(event.providerEventId, {
      summary: event.summary,
      startAtISO: event.startAtISO,
      endAtISO: event.endAtISO,
      isAllDay: event.isAllDay,
      transparent: event.transparent ?? false,
      cancelled: event.cancelled ?? false,
      zoneId: event.zoneId ?? null,
      description: '',
      location: '',
      providerEventId: event.providerEventId,
    });
  }

  eventCount(externalCalendarId: string): number {
    return this.storeFor(externalCalendarId).size;
  }

  callsFor(method: FakeCalendarMethod): FakeCalendarCall[] {
    return this.calls.filter((call) => call.method === method);
  }

  async exchangeCode(): Promise<TokenResult> {
    this.calls.push({
      method: 'exchangeCode',
      externalCalendarId: null,
      providerEventId: null,
      input: null,
    });
    this.maybeFail('exchangeCode');
    return {
      accessToken: 'fake-access-token',
      refreshToken: 'fake-refresh-token',
      expiresInSeconds: 3600,
    };
  }

  async refreshAccessToken(refreshToken: string): Promise<TokenResult> {
    this.calls.push({
      method: 'refreshAccessToken',
      externalCalendarId: null,
      providerEventId: null,
      input: null,
    });
    this.maybeFail('refreshAccessToken');
    if (this.failRefresh) {
      throw new Error('fake refresh rejected');
    }
    if (!refreshToken) {
      throw new Error('fake refresh: missing refresh token');
    }
    return {
      accessToken: 'fake-access-token-refreshed',
      refreshToken: null,
      expiresInSeconds: 3600,
    };
  }

  async listCalendars(): Promise<
    Array<{ id: string; summary: string; primary: boolean }>
  > {
    this.calls.push({
      method: 'listCalendars',
      externalCalendarId: null,
      providerEventId: null,
      input: null,
    });
    this.maybeFail('listCalendars');
    const seeded = this.calendars.get('__all__');
    if (seeded && seeded.length > 0) {
      return seeded;
    }
    return [{ id: 'primary', summary: 'Primary', primary: true }];
  }

  async listEvents(
    conn: CalendarConnectionRef,
    opts: ListEventsOpts,
  ): Promise<{ events: NormalizedEvent[]; nextSyncToken: string | null }> {
    this.calls.push({
      method: 'listEvents',
      externalCalendarId: conn.externalCalendarId,
      providerEventId: null,
      input: null,
    });
    this.maybeFail('listEvents');
    if (this.goneOnce) {
      this.goneOnce = false;
      throw new CalendarGoneError();
    }
    const store = this.storeFor(conn.externalCalendarId);
    const events: NormalizedEvent[] = [];
    for (const stored of store.values()) {
      // Full-sync calls carry the window; incremental calls (sync
      // token present) return everything stored, like the real
      // delta feeds do for changed rows.
      if (
        !opts.syncToken &&
        (stored.startAtISO < opts.timeMinISO ||
          stored.startAtISO > opts.timeMaxISO)
      ) {
        continue;
      }
      events.push({
        providerEventId: stored.providerEventId,
        summary: stored.summary,
        startAtISO: stored.startAtISO,
        endAtISO: stored.endAtISO,
        isAllDay: stored.isAllDay,
        transparent: stored.transparent,
        cancelled: stored.cancelled,
        zoneId: stored.zoneId,
      });
    }
    this.syncCounter += 1;
    return { events, nextSyncToken: `fake-sync-${this.syncCounter}` };
  }

  async createEvent(
    conn: CalendarConnectionRef,
    input: PushEventInput,
  ): Promise<{ providerEventId: string }> {
    this.calls.push({
      method: 'createEvent',
      externalCalendarId: conn.externalCalendarId,
      providerEventId: null,
      input,
    });
    this.maybeFail('createEvent');
    const providerEventId = `fake-event-${randomUUID()}`;
    this.storeFor(conn.externalCalendarId).set(providerEventId, {
      providerEventId,
      summary: input.summary,
      startAtISO: input.startAtISO,
      endAtISO: input.endAtISO,
      isAllDay: false,
      transparent: false,
      cancelled: false,
      zoneId: input.timeZone,
      description: input.description,
      location: input.location,
    });
    return { providerEventId };
  }

  async updateEvent(
    conn: CalendarConnectionRef,
    providerEventId: string,
    input: PushEventInput,
  ): Promise<void> {
    this.calls.push({
      method: 'updateEvent',
      externalCalendarId: conn.externalCalendarId,
      providerEventId,
      input,
    });
    this.maybeFail('updateEvent');
    const store = this.storeFor(conn.externalCalendarId);
    const existing = store.get(providerEventId);
    store.set(providerEventId, {
      providerEventId,
      summary: input.summary,
      startAtISO: input.startAtISO,
      endAtISO: input.endAtISO,
      isAllDay: existing?.isAllDay ?? false,
      transparent: false,
      cancelled: false,
      zoneId: input.timeZone,
      description: input.description,
      location: input.location,
    });
  }

  async deleteEvent(
    conn: CalendarConnectionRef,
    providerEventId: string,
  ): Promise<void> {
    this.calls.push({
      method: 'deleteEvent',
      externalCalendarId: conn.externalCalendarId,
      providerEventId,
      input: null,
    });
    this.maybeFail('deleteEvent');
    this.storeFor(conn.externalCalendarId).delete(providerEventId);
  }

  async createWatch(
    conn: CalendarConnectionRef,
  ): Promise<{ channelId: string; expiryISO: string }> {
    this.calls.push({
      method: 'createWatch',
      externalCalendarId: conn.externalCalendarId,
      providerEventId: null,
      input: null,
    });
    this.maybeFail('createWatch');
    return {
      channelId: `fake-channel-${conn.id}`,
      expiryISO: new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString(),
    };
  }

  async stopWatch(conn: CalendarConnectionRef): Promise<void> {
    this.calls.push({
      method: 'stopWatch',
      externalCalendarId: conn.externalCalendarId,
      providerEventId: conn.channelId,
      input: null,
    });
    this.maybeFail('stopWatch');
  }
}
