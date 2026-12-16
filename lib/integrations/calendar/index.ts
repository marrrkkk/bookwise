import { GoogleCalendarPort } from './google';
import { MicrosoftCalendarPort } from './microsoft';
import {
  CalendarConfigError,
  type CalendarPort,
  type CalendarProvider,
} from './port';

// Env-selected real ports (Phase 8 Ruling 5): live calls need the
// user's OAuth client id/secret; missing config is a loud
// CalendarConfigError (routes answer 503, jobs retry), never a
// silent no-op. Tests inject FakeCalendarPort instead.

export {
  CalendarConfigError,
  CalendarGoneError,
} from './port';
export type {
  CalendarConnectionRef,
  CalendarPort,
  CalendarProvider,
  ListEventsOpts,
  NormalizedEvent,
  PushEventInput,
  TokenResult,
} from './port';
export { FakeCalendarPort } from './fake';
export type { FakeCalendarCall, FakeCalendarMethod } from './fake';

type EnvLike = Record<string, string | undefined>;

function nonEmpty(value: string | undefined): string | undefined {
  return value !== undefined && value.trim() !== '' ? value : undefined;
}

function appUrl(env: EnvLike): string {
  return (nonEmpty(env.APP_URL) ?? 'http://localhost:3000').replace(/\/$/, '');
}

export interface CalendarProviderConfig {
  clientId: string;
  clientSecret: string;
  webhookUrl: string;
}

export function calendarConfigFor(
  provider: CalendarProvider,
  env: EnvLike = process.env,
): CalendarProviderConfig {
  if (provider === 'google') {
    const clientId = nonEmpty(env.GOOGLE_OAUTH_CLIENT_ID);
    const clientSecret = nonEmpty(env.GOOGLE_OAUTH_CLIENT_SECRET);
    if (!clientId || !clientSecret) {
      throw new CalendarConfigError(
        'google calendar integration is not configured',
      );
    }
    return {
      clientId,
      clientSecret,
      webhookUrl:
        nonEmpty(env.GOOGLE_WEBHOOK_URL) ??
        `${appUrl(env)}/api/webhooks/google-calendar`,
    };
  }
  const clientId = nonEmpty(env.MICROSOFT_OAUTH_CLIENT_ID);
  const clientSecret = nonEmpty(env.MICROSOFT_OAUTH_CLIENT_SECRET);
  if (!clientId || !clientSecret) {
    throw new CalendarConfigError(
      'microsoft calendar integration is not configured',
    );
  }
  return {
    clientId,
    clientSecret,
    webhookUrl:
      nonEmpty(env.MICROSOFT_WEBHOOK_URL) ??
      `${appUrl(env)}/api/webhooks/microsoft-graph`,
  };
}

export function createCalendarPort(
  provider: CalendarProvider,
  env: EnvLike = process.env,
): CalendarPort {
  const config = calendarConfigFor(provider, env);
  return provider === 'google'
    ? new GoogleCalendarPort(config)
    : new MicrosoftCalendarPort(config);
}

export type CalendarDirection = 'import' | 'export' | 'two_way';

export function buildAuthorizeUrl(
  provider: CalendarProvider,
  opts: {
    redirectUri: string;
    state: string;
    direction?: CalendarDirection;
  },
  env: EnvLike = process.env,
): string {
  const config = calendarConfigFor(provider, env);
  if (provider === 'google') {
    const scope =
      opts.direction === 'import'
        ? 'https://www.googleapis.com/auth/calendar.readonly'
        : 'https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.readonly';
    const params = new URLSearchParams({
      client_id: config.clientId,
      redirect_uri: opts.redirectUri,
      response_type: 'code',
      scope,
      access_type: 'offline',
      prompt: 'consent',
      state: opts.state,
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
  }
  const scope =
    opts.direction === 'import'
      ? 'Calendars.Read offline_access'
      : 'Calendars.ReadWrite offline_access';
  const params = new URLSearchParams({
    client_id: config.clientId,
    response_type: 'code',
    redirect_uri: opts.redirectUri,
    response_mode: 'query',
    scope,
    state: opts.state,
  });
  return `https://login.microsoftonline.com/common/oauth2/v2.0/authorize?${params.toString()}`;
}
