import { randomUUID } from 'node:crypto';
import { Temporal } from 'temporal-polyfill';
import {
  CalendarGoneError,
  type CalendarConnectionRef,
  type CalendarPort,
  type ListEventsOpts,
  type NormalizedEvent,
  type PushEventInput,
  type TokenResult,
} from './port';

// Google Calendar API (v3) over global fetch. The watch channel id
// (a UUID we mint) doubles as the channel secret: it is sent as
// both the watch `id` and the `token`, stored in channel_id, and
// the webhook looks the connection up by channel_id = token
// (08-calendar-sync §3.1, simplified per plan Ruling 5 — no separate
// token column exists in 0034).

const API_ROOT = 'https://www.googleapis.com/calendar/v3';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const MAX_PAGES = 10;
const WATCH_LIFETIME_MS = 7 * 24 * 3600 * 1000;

export interface GoogleCalendarConfig {
  clientId: string;
  clientSecret: string;
  webhookUrl: string;
}

interface GoogleEventItem {
  id?: string;
  summary?: string;
  status?: string;
  transparency?: string;
  start?: { date?: string; dateTime?: string; timeZone?: string };
  end?: { date?: string; dateTime?: string; timeZone?: string };
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function textField(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === 'string' ? value : '';
}

async function fetchJson(
  url: string,
  init: RequestInit,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await fetch(url, init);
  const text = await response.text().catch(() => '');
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text) as unknown;
    } catch {
      body = null;
    }
  }
  return { status: response.status, body: asRecord(body) };
}

function authHeaders(accessToken: string): Record<string, string> {
  return {
    authorization: `Bearer ${accessToken}`,
    'content-type': 'application/json',
  };
}

function instantFromDateTime(
  dateTime: string,
  timeZone: string | undefined,
): string {
  try {
    return Temporal.Instant.from(dateTime).toString();
  } catch {
    const zone = timeZone && timeZone !== '' ? timeZone : 'UTC';
    return Temporal.ZonedDateTime.from(`${dateTime}[${zone}]`)
      .toInstant()
      .toString();
  }
}

function dayBoundISO(plainDate: string, timeZone: string): string {
  return Temporal.PlainDate.from(plainDate)
    .toZonedDateTime(timeZone)
    .toInstant()
    .toString();
}

function normalizeEvent(
  item: GoogleEventItem,
  opts: ListEventsOpts,
): NormalizedEvent | null {
  const providerEventId = item.id ?? '';
  if (providerEventId === '') {
    return null;
  }
  const start = item.start ?? {};
  const end = item.end ?? {};
  const cancelled = item.status === 'cancelled';
  if (typeof start.date === 'string' && typeof end.date === 'string') {
    const zoneId = start.timeZone ?? opts.timeZone ?? null;
    const zone = zoneId && zoneId !== '' ? zoneId : 'UTC';
    return {
      providerEventId,
      summary: item.summary ?? '',
      startAtISO: dayBoundISO(start.date, zone),
      endAtISO: dayBoundISO(end.date, zone),
      isAllDay: true,
      transparent: item.transparency === 'transparent',
      cancelled,
      zoneId,
    };
  }
  if (typeof start.dateTime === 'string' && typeof end.dateTime === 'string') {
    return {
      providerEventId,
      summary: item.summary ?? '',
      startAtISO: instantFromDateTime(start.dateTime, start.timeZone),
      endAtISO: instantFromDateTime(end.dateTime, end.timeZone),
      isAllDay: false,
      transparent: item.transparency === 'transparent',
      cancelled,
      zoneId: start.timeZone ?? null,
    };
  }
  return null;
}

function eventBody(input: PushEventInput): Record<string, unknown> {
  return {
    summary: input.summary,
    description: input.description,
    location: input.location,
    start: { dateTime: input.startAtISO, timeZone: input.timeZone },
    end: { dateTime: input.endAtISO, timeZone: input.timeZone },
  };
}

export class GoogleCalendarPort implements CalendarPort {
  private readonly config: GoogleCalendarConfig;

  constructor(config: GoogleCalendarConfig) {
    this.config = config;
  }

  private async tokenRequest(
    params: URLSearchParams,
  ): Promise<TokenResult> {
    const { status, body } = await fetchJson(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    });
    if (status >= 400) {
      throw new Error(`google token request failed (${status})`);
    }
    const expiresIn = Number(body.expires_in ?? 0);
    return {
      accessToken: textField(body, 'access_token'),
      refreshToken: textField(body, 'refresh_token') || null,
      expiresInSeconds: Number.isFinite(expiresIn) ? expiresIn : 0,
    };
  }

  async exchangeCode(
    code: string,
    redirectUri: string,
  ): Promise<TokenResult> {
    return this.tokenRequest(
      new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        client_id: this.config.clientId,
        client_secret: this.config.clientSecret,
        redirect_uri: redirectUri,
      }),
    );
  }

  async refreshAccessToken(refreshToken: string): Promise<TokenResult> {
    return this.tokenRequest(
      new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        client_id: this.config.clientId,
        client_secret: this.config.clientSecret,
      }),
    );
  }

  async listCalendars(
    accessToken: string,
  ): Promise<Array<{ id: string; summary: string; primary: boolean }>> {
    const { status, body } = await fetchJson(
      `${API_ROOT}/users/me/calendarList?maxResults=250`,
      { method: 'GET', headers: authHeaders(accessToken) },
    );
    if (status >= 400) {
      throw new Error(`google calendarList failed (${status})`);
    }
    const items = Array.isArray(body.items) ? body.items : [];
    return items.map((raw) => {
      const item = asRecord(raw);
      return {
        id: textField(item, 'id'),
        summary: textField(item, 'summary'),
        primary: item.primary === true,
      };
    });
  }

  async listEvents(
    conn: CalendarConnectionRef,
    opts: ListEventsOpts,
  ): Promise<{ events: NormalizedEvent[]; nextSyncToken: string | null }> {
    const events: NormalizedEvent[] = [];
    let pageToken: string | null = null;
    let nextSyncToken: string | null = null;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const params = new URLSearchParams();
      if (opts.syncToken) {
        params.set('syncToken', opts.syncToken);
      } else {
        params.set('timeMin', opts.timeMinISO);
        params.set('timeMax', opts.timeMaxISO);
        // Expand recurring events into occurrences inside the window.
        params.set('singleEvents', 'true');
        params.set('orderBy', 'startTime');
      }
      params.set('maxResults', '250');
      if (pageToken) {
        params.set('pageToken', pageToken);
      }
      const url = `${API_ROOT}/calendars/${encodeURIComponent(conn.externalCalendarId)}/events?${params.toString()}`;
      const { status, body } = await fetchJson(url, {
        method: 'GET',
        headers: authHeaders(conn.accessToken),
      });
      if (status === 410) {
        throw new CalendarGoneError('google sync token gone (410)');
      }
      if (status >= 400) {
        throw new Error(`google events.list failed (${status})`);
      }
      const items = Array.isArray(body.items) ? body.items : [];
      for (const raw of items) {
        const normalized = normalizeEvent(
          raw as GoogleEventItem,
          opts,
        );
        if (normalized) {
          events.push(normalized);
        }
      }
      const tokenText = textField(body, 'nextPageToken');
      pageToken = tokenText !== '' ? tokenText : null;
      const syncText = textField(body, 'nextSyncToken');
      if (syncText !== '') {
        nextSyncToken = syncText;
      }
      if (!pageToken) {
        break;
      }
    }
    return { events, nextSyncToken };
  }

  async createEvent(
    conn: CalendarConnectionRef,
    input: PushEventInput,
  ): Promise<{ providerEventId: string }> {
    const { status, body } = await fetchJson(
      `${API_ROOT}/calendars/${encodeURIComponent(conn.externalCalendarId)}/events`,
      {
        method: 'POST',
        headers: authHeaders(conn.accessToken),
        body: JSON.stringify(eventBody(input)),
      },
    );
    if (status >= 400) {
      throw new Error(`google events.insert failed (${status})`);
    }
    return { providerEventId: textField(body, 'id') };
  }

  async updateEvent(
    conn: CalendarConnectionRef,
    providerEventId: string,
    input: PushEventInput,
  ): Promise<void> {
    const { status } = await fetchJson(
      `${API_ROOT}/calendars/${encodeURIComponent(conn.externalCalendarId)}/events/${encodeURIComponent(providerEventId)}`,
      {
        method: 'PUT',
        headers: authHeaders(conn.accessToken),
        body: JSON.stringify(eventBody(input)),
      },
    );
    if (status >= 400) {
      throw new Error(`google events.update failed (${status})`);
    }
  }

  async deleteEvent(
    conn: CalendarConnectionRef,
    providerEventId: string,
  ): Promise<void> {
    const { status } = await fetchJson(
      `${API_ROOT}/calendars/${encodeURIComponent(conn.externalCalendarId)}/events/${encodeURIComponent(providerEventId)}`,
      { method: 'DELETE', headers: authHeaders(conn.accessToken) },
    );
    // 404/410: already gone is the goal state.
    if (status >= 400 && status !== 404 && status !== 410) {
      throw new Error(`google events.delete failed (${status})`);
    }
  }

  async createWatch(
    conn: CalendarConnectionRef,
  ): Promise<{ channelId: string; expiryISO: string }> {
    // One minted UUID is both the watch id and the secret token
    // (see header comment); Google echoes it back as the channel id.
    const channelId = randomUUID();
    const { status, body } = await fetchJson(
      `${API_ROOT}/calendars/${encodeURIComponent(conn.externalCalendarId)}/events/watch`,
      {
        method: 'POST',
        headers: authHeaders(conn.accessToken),
        body: JSON.stringify({
          id: channelId,
          type: 'web_hook',
          address: this.config.webhookUrl,
          token: channelId,
          expiration: String(Date.now() + WATCH_LIFETIME_MS),
        }),
      },
    );
    if (status >= 400) {
      throw new Error(`google events.watch failed (${status})`);
    }
    const expirationMs = Number(textField(body, 'expiration'));
    return {
      channelId: textField(body, 'id') || channelId,
      expiryISO:
        Number.isFinite(expirationMs) && expirationMs > 0
          ? new Date(expirationMs).toISOString()
          : new Date(Date.now() + WATCH_LIFETIME_MS).toISOString(),
    };
  }

  async stopWatch(conn: CalendarConnectionRef): Promise<void> {
    if (!conn.channelId) {
      return;
    }
    // Best-effort: Google's stop needs the watch resourceId, which
    // 0034 does not store; the external calendar id is the resource
    // for events.watch. A failed stop is not fatal (channel expires).
    const { status } = await fetchJson(`${API_ROOT}/channels/stop`, {
      method: 'POST',
      headers: authHeaders(conn.accessToken),
      body: JSON.stringify({
        id: conn.channelId,
        resourceId: conn.externalCalendarId,
      }),
    });
    if (status >= 400 && status !== 404) {
      throw new Error(`google channels.stop failed (${status})`);
    }
  }
}
