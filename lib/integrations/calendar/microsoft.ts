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

// Microsoft Graph calendar over global fetch: deltaLink incremental
// sync (the delta URL is stored in sync_token), subscriptions with
// clientState = connection id (the webhook secret), 410 /
// syncStateNotFound -> CalendarGoneError. Graph date-times are
// wall-clock strings plus a separate timeZone field.

const GRAPH_ROOT = 'https://graph.microsoft.com/v1.0';
const TOKEN_URL =
  'https://login.microsoftonline.com/common/oauth2/v2.0/token';
const MAX_PAGES = 10;
// Graph calendar subscriptions cap at 4230 minutes; stay under it.
const SUBSCRIPTION_MINUTES = 4200;
const TOKEN_SCOPE = 'Calendars.ReadWrite offline_access';

export interface MicrosoftCalendarConfig {
  clientId: string;
  clientSecret: string;
  webhookUrl: string;
}

interface GraphDateTimeTimeZone {
  dateTime?: string;
  timeZone?: string;
}

interface GraphEventItem {
  id?: string;
  subject?: string;
  isAllDay?: boolean;
  isCancelled?: boolean;
  showAs?: string;
  start?: GraphDateTimeTimeZone;
  end?: GraphDateTimeTimeZone;
  '@removed'?: unknown;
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

// Graph wall-clock -> instant. IANA zones (and UTC) go through
// Temporal; anything else (Windows zone names) falls back to a UTC
// read — a documented v1 shortcut, appointments push absolute ISO
// strings so only imported all-day bounds can drift.
function graphInstantISO(
  value: GraphDateTimeTimeZone | undefined,
  fallbackZone: string | null,
): string | null {
  const dateTime = value?.dateTime ?? '';
  if (dateTime === '') {
    return null;
  }
  try {
    return Temporal.Instant.from(dateTime).toString();
  } catch {
    // No offset: read as wall time in the stated zone.
  }
  const zone =
    value?.timeZone && value.timeZone !== ''
      ? value.timeZone
      : (fallbackZone ?? 'UTC');
  try {
    return Temporal.ZonedDateTime.from(`${dateTime}[${zone}]`)
      .toInstant()
      .toString();
  } catch {
    try {
      return Temporal.ZonedDateTime.from(`${dateTime}[UTC]`)
        .toInstant()
        .toString();
    } catch {
      return null;
    }
  }
}

function normalizeEvent(
  item: GraphEventItem,
  opts: ListEventsOpts,
): NormalizedEvent | null {
  const providerEventId = item.id ?? '';
  if (providerEventId === '') {
    return null;
  }
  if (item['@removed'] !== undefined) {
    // Delta deletion tombstone: the service only deletes by id.
    return {
      providerEventId,
      summary: item.subject ?? '',
      startAtISO: opts.timeMinISO,
      endAtISO: opts.timeMinISO,
      isAllDay: false,
      transparent: false,
      cancelled: true,
      zoneId: null,
    };
  }
  const zoneId = item.start?.timeZone ?? opts.timeZone ?? null;
  const startAtISO = graphInstantISO(item.start, zoneId);
  const endAtISO = graphInstantISO(item.end, zoneId);
  if (!startAtISO || !endAtISO) {
    return null;
  }
  return {
    providerEventId,
    summary: item.subject ?? '',
    startAtISO,
    endAtISO,
    isAllDay: item.isAllDay === true,
    transparent: item.showAs === 'free',
    cancelled: item.isCancelled === true,
    zoneId,
  };
}

function eventBody(input: PushEventInput): Record<string, unknown> {
  return {
    subject: input.summary,
    body: { contentType: 'text', content: input.description },
    location: { displayName: input.location },
    start: { dateTime: input.startAtISO, timeZone: input.timeZone },
    end: { dateTime: input.endAtISO, timeZone: input.timeZone },
  };
}

function isGoneBody(body: Record<string, unknown>): boolean {
  const error = asRecord(body.error);
  return textField(error, 'code') === 'syncStateNotFound';
}

export class MicrosoftCalendarPort implements CalendarPort {
  private readonly config: MicrosoftCalendarConfig;

  constructor(config: MicrosoftCalendarConfig) {
    this.config = config;
  }

  private async tokenRequest(params: URLSearchParams): Promise<TokenResult> {
    const { status, body } = await fetchJson(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    });
    if (status >= 400) {
      throw new Error(`microsoft token request failed (${status})`);
    }
    const expiresIn = Number(body.expires_in ?? 0);
    return {
      accessToken: textField(body, 'access_token'),
      refreshToken: textField(body, 'refresh_token') || null,
      expiresInSeconds: Number.isFinite(expiresIn) ? expiresIn : 0,
    };
  }

  async exchangeCode(code: string, redirectUri: string): Promise<TokenResult> {
    return this.tokenRequest(
      new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        client_id: this.config.clientId,
        client_secret: this.config.clientSecret,
        redirect_uri: redirectUri,
        scope: TOKEN_SCOPE,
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
        scope: TOKEN_SCOPE,
      }),
    );
  }

  async listCalendars(
    accessToken: string,
  ): Promise<Array<{ id: string; summary: string; primary: boolean }>> {
    const { status, body } = await fetchJson(`${GRAPH_ROOT}/me/calendars`, {
      method: 'GET',
      headers: authHeaders(accessToken),
    });
    if (status >= 400) {
      throw new Error(`microsoft calendars failed (${status})`);
    }
    const items = Array.isArray(body.value) ? body.value : [];
    return items.map((raw) => {
      const item = asRecord(raw);
      return {
        id: textField(item, 'id'),
        summary: textField(item, 'name'),
        primary: item.isDefaultCalendar === true,
      };
    });
  }

  async listEvents(
    conn: CalendarConnectionRef,
    opts: ListEventsOpts,
  ): Promise<{ events: NormalizedEvent[]; nextSyncToken: string | null }> {
    const events: NormalizedEvent[] = [];
    let url: string | null = conn.syncToken
      ? conn.syncToken
      : `${GRAPH_ROOT}/me/calendars/${encodeURIComponent(conn.externalCalendarId)}/events/delta?$top=100`;
    let nextSyncToken: string | null = null;
    for (let page = 0; page < MAX_PAGES && url; page += 1) {
      const { status, body } = await fetchJson(url, {
        method: 'GET',
        headers: authHeaders(conn.accessToken),
      });
      if (status === 410 || isGoneBody(body)) {
        throw new CalendarGoneError('microsoft delta link gone (410)');
      }
      if (status >= 400) {
        throw new Error(`microsoft events delta failed (${status})`);
      }
      const items = Array.isArray(body.value) ? body.value : [];
      for (const raw of items) {
        const normalized = normalizeEvent(raw as GraphEventItem, opts);
        if (normalized) {
          events.push(normalized);
        }
      }
      const deltaLink = textField(body, '@odata.deltaLink');
      if (deltaLink !== '') {
        nextSyncToken = deltaLink;
      }
      const nextLink = textField(body, '@odata.nextLink');
      url = nextLink !== '' ? nextLink : null;
    }
    return { events, nextSyncToken };
  }

  async createEvent(
    conn: CalendarConnectionRef,
    input: PushEventInput,
  ): Promise<{ providerEventId: string }> {
    const { status, body } = await fetchJson(
      `${GRAPH_ROOT}/me/calendars/${encodeURIComponent(conn.externalCalendarId)}/events`,
      {
        method: 'POST',
        headers: authHeaders(conn.accessToken),
        body: JSON.stringify(eventBody(input)),
      },
    );
    if (status >= 400) {
      throw new Error(`microsoft events.create failed (${status})`);
    }
    return { providerEventId: textField(body, 'id') };
  }

  async updateEvent(
    conn: CalendarConnectionRef,
    providerEventId: string,
    input: PushEventInput,
  ): Promise<void> {
    const { status } = await fetchJson(
      `${GRAPH_ROOT}/me/calendars/${encodeURIComponent(conn.externalCalendarId)}/events/${encodeURIComponent(providerEventId)}`,
      {
        method: 'PATCH',
        headers: authHeaders(conn.accessToken),
        body: JSON.stringify(eventBody(input)),
      },
    );
    if (status >= 400) {
      throw new Error(`microsoft events.update failed (${status})`);
    }
  }

  async deleteEvent(
    conn: CalendarConnectionRef,
    providerEventId: string,
  ): Promise<void> {
    const { status } = await fetchJson(
      `${GRAPH_ROOT}/me/calendars/${encodeURIComponent(conn.externalCalendarId)}/events/${encodeURIComponent(providerEventId)}`,
      { method: 'DELETE', headers: authHeaders(conn.accessToken) },
    );
    if (status >= 400 && status !== 404) {
      throw new Error(`microsoft events.delete failed (${status})`);
    }
  }

  async createWatch(
    conn: CalendarConnectionRef,
  ): Promise<{ channelId: string; expiryISO: string }> {
    const expiry = Temporal.Now.instant().add({
      minutes: SUBSCRIPTION_MINUTES,
    });
    const { status, body } = await fetchJson(
      `${GRAPH_ROOT}/subscriptions`,
      {
        method: 'POST',
        headers: authHeaders(conn.accessToken),
        body: JSON.stringify({
          changeType: 'created,updated,deleted',
          notificationUrl: this.config.webhookUrl,
          resource: `me/calendars/${encodeURIComponent(conn.externalCalendarId)}/events`,
          expirationDateTime: expiry.toString(),
          // clientState is the webhook secret (connection id).
          clientState: conn.id,
        }),
      },
    );
    if (status >= 400) {
      throw new Error(`microsoft subscriptions.create failed (${status})`);
    }
    return {
      channelId: textField(body, 'id'),
      expiryISO: textField(body, 'expirationDateTime') || expiry.toString(),
    };
  }

  async stopWatch(conn: CalendarConnectionRef): Promise<void> {
    if (!conn.channelId) {
      return;
    }
    const { status } = await fetchJson(
      `${GRAPH_ROOT}/subscriptions/${encodeURIComponent(conn.channelId)}`,
      { method: 'DELETE', headers: authHeaders(conn.accessToken) },
    );
    if (status >= 400 && status !== 404) {
      throw new Error(`microsoft subscriptions.delete failed (${status})`);
    }
  }
}
