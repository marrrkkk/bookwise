import { sql } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import { BookingError, pgSqlState } from '../booking/errors';
import { decryptAnswer, encryptAnswer } from '../forms/crypto';
import { ConflictError, NotFoundError } from '../tenancy/errors';
import type { Tx } from '../tenancy/context';
import { enqueueJob } from '@/lib/jobs/enqueue';
import type { JobHandler } from '@/lib/jobs/types';
import {
  createCalendarPort,
  CalendarGoneError,
  type CalendarConnectionRef,
  type CalendarPort,
  type CalendarProvider,
} from '@/lib/integrations/calendar';
import type { CalendarDirection } from '@/lib/integrations/calendar';

// Calendar sync domain (04-calendar-sync + Phase 8 Rulings 5/8/13):
// OAuth tokens encrypted at rest (forms crypto), pull imports busy
// blocks only (transparent/cancelled/own-pushed never block),
// appointments always win conflicts, push stores its external id on
// appointment_external_events. Every statement is tenant-pinned;
// pull/push additionally assert the caller's tenant against the
// connection row. Callers run this on a withTenant tx for member
// paths or the privileged runner tx for jobs/webhooks.

export interface SyncContext {
  tenantId: string;
  db: Tx;
}

interface ConnectionRow {
  id: string;
  tenant_id: string;
  staff_profile_id: string;
  provider: CalendarProvider;
  direction: CalendarDirection;
  external_calendar_id: string;
  external_account_email: string | null;
  access_token_encrypted: string | null;
  refresh_token_encrypted: string | null;
  token_expires_at_iso: string | null;
  sync_token: string | null;
  channel_id: string | null;
  channel_expiry_iso: string | null;
  is_degraded: boolean;
  revoked_at_iso: string | null;
}

const CONNECTION_COLUMNS = sql`
  id::text as id, tenant_id::text as tenant_id,
  staff_profile_id::text as staff_profile_id,
  provider::text as provider, direction::text as direction,
  external_calendar_id, external_account_email::text as external_account_email,
  access_token_encrypted, refresh_token_encrypted,
  to_char(token_expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as token_expires_at_iso,
  sync_token, channel_id,
  to_char(channel_expiry at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as channel_expiry_iso,
  is_degraded,
  to_char(revoked_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as revoked_at_iso
`;

async function loadConnectionRow(
  db: Tx,
  connectionId: string,
): Promise<ConnectionRow | null> {
  const rows = (await db.execute(sql`
    select ${CONNECTION_COLUMNS}
      from public.calendar_connections
     where id = ${connectionId}
     limit 1
  `)) as unknown as ConnectionRow[];
  return rows[0] ?? null;
}

class TokenRefreshFailedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TokenRefreshFailedError';
  }
}

function decryptOrNull(value: string | null): string | null {
  if (!value) {
    return null;
  }
  return decryptAnswer(value);
}

// Decrypt the connection tokens; when the access token expires
// within 60s, refresh via the port and re-encrypt the results onto
// the row. Refresh/decrypt failures raise TokenRefreshFailedError
// (pull maps that to degraded; push lets the job handler count it).
async function withFreshToken(
  db: Tx,
  row: ConnectionRow,
  port: CalendarPort,
): Promise<CalendarConnectionRef> {
  let accessToken: string;
  let refreshToken: string | null;
  try {
    accessToken = decryptOrNull(row.access_token_encrypted) ?? '';
    refreshToken = decryptOrNull(row.refresh_token_encrypted);
  } catch {
    throw new TokenRefreshFailedError('stored calendar token unreadable');
  }
  const nowNs = Temporal.Now.instant().epochNanoseconds;
  const expiresSoon =
    row.token_expires_at_iso === null ||
    Temporal.Instant.from(row.token_expires_at_iso).epochNanoseconds <=
      nowNs + 60_000_000_000n;
  if (accessToken === '' || expiresSoon) {
    if (!refreshToken) {
      throw new TokenRefreshFailedError('no calendar refresh token');
    }
    let refreshed;
    try {
      refreshed = await port.refreshAccessToken(refreshToken);
    } catch {
      throw new TokenRefreshFailedError('calendar token refresh failed');
    }
    accessToken = refreshed.accessToken;
    if (refreshed.refreshToken) {
      refreshToken = refreshed.refreshToken;
    }
    const expiresAt = Temporal.Now.instant()
      .add({ seconds: refreshed.expiresInSeconds })
      .toString();
    await db.execute(sql`
      update public.calendar_connections
         set access_token_encrypted = ${encryptAnswer(accessToken)},
             refresh_token_encrypted = ${refreshToken ? encryptAnswer(refreshToken) : null},
             token_expires_at = ${expiresAt}::timestamptz
       where id = ${row.id} and tenant_id = ${row.tenant_id}
    `);
  }
  return {
    id: row.id,
    provider: row.provider,
    externalCalendarId: row.external_calendar_id,
    accessToken,
    refreshToken,
    syncToken: row.sync_token,
    channelId: row.channel_id,
    channelExpiryISO: row.channel_expiry_iso,
  };
}

function refFromRowBestEffort(row: ConnectionRow): CalendarConnectionRef {
  const safe = (value: string | null): string => {
    try {
      return decryptOrNull(value) ?? '';
    } catch {
      return '';
    }
  };
  return {
    id: row.id,
    provider: row.provider,
    externalCalendarId: row.external_calendar_id,
    accessToken: safe(row.access_token_encrypted),
    refreshToken: safe(row.refresh_token_encrypted) || null,
    syncToken: row.sync_token,
    channelId: row.channel_id,
    channelExpiryISO: row.channel_expiry_iso,
  };
}

// jobs.dedupe_key is unique FOREVER (0036), so a plain
// `sync.pull:{id}` key would make pull one-shot. The minute bucket
// keeps the blueprint's burst-collapse intent while later pulls
// enqueue normally.
export function pullDedupeKey(
  connectionId: string,
  nowMs = Temporal.Now.instant().epochMilliseconds,
): string {
  return `sync.pull:${connectionId}:${Math.floor(nowMs / 60_000)}`;
}

const FULL_SYNC_BACK_DAYS = 7;
const FULL_SYNC_FORWARD_DAYS = 400;
const PUSH_FAILURE_DEGRADE_THRESHOLD = 3;
const LIVE_APPOINTMENT_STATUSES = ['pending', 'confirmed', 'in_progress'];

// ---------------------------------------------------------------------
// Connect / disconnect

export interface ConnectCalendarInput {
  staffProfileId: string;
  provider: CalendarProvider;
  externalCalendarId: string;
  accountEmail: string | null;
  direction: CalendarDirection;
  accessToken: string;
  refreshToken: string | null;
  tokenExpiresAtISO: string | null;
}

export async function connectCalendar(
  ctx: SyncContext,
  input: ConnectCalendarInput,
  port?: CalendarPort,
): Promise<{ connectionId: string }> {
  let connectionId: string;
  try {
    const rows = (await ctx.db.execute(sql`
      insert into public.calendar_connections (
        tenant_id, staff_profile_id, provider, direction,
        external_calendar_id, external_account_email,
        access_token_encrypted, refresh_token_encrypted, token_expires_at
      )
      values (
        ${ctx.tenantId}, ${input.staffProfileId}, ${input.provider},
        ${input.direction}, ${input.externalCalendarId}, ${input.accountEmail},
        ${encryptAnswer(input.accessToken)},
        ${input.refreshToken ? encryptAnswer(input.refreshToken) : null},
        ${input.tokenExpiresAtISO}::timestamptz
      )
      returning id::text as id
    `)) as unknown as Array<{ id: string }>;
    connectionId = rows[0]!.id;
  } catch (error) {
    if (pgSqlState(error) === '23505') {
      throw new BookingError(
        'CONFLICT',
        'That calendar is already connected for this staff member.',
      );
    }
    throw error;
  }

  const imports = input.direction === 'import' || input.direction === 'two_way';
  if (imports && port) {
    const ref: CalendarConnectionRef = {
      id: connectionId,
      provider: input.provider,
      externalCalendarId: input.externalCalendarId,
      accessToken: input.accessToken,
      refreshToken: input.refreshToken,
      syncToken: null,
      channelId: null,
      channelExpiryISO: null,
    };
    try {
      const watch = await port.createWatch(ref);
      await ctx.db.execute(sql`
        update public.calendar_connections
           set channel_id = ${watch.channelId},
               channel_expiry = ${watch.expiryISO}::timestamptz
         where id = ${connectionId} and tenant_id = ${ctx.tenantId}
      `);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'watch create failed';
      await ctx.db.execute(sql`
        update public.calendar_connections
           set last_error = ${message.slice(0, 500)}
         where id = ${connectionId} and tenant_id = ${ctx.tenantId}
      `);
    }
  }
  if (imports) {
    await enqueueJob(ctx.db, {
      tenantId: ctx.tenantId,
      kind: 'sync.pull',
      payload: { connectionId },
      dedupeKey: pullDedupeKey(connectionId),
    });
  }
  return { connectionId };
}

export async function disconnectCalendar(
  ctx: SyncContext,
  connectionId: string,
  port?: CalendarPort,
): Promise<{ connectionId: string }> {
  const row = await loadConnectionRow(ctx.db, connectionId);
  if (!row || row.tenant_id !== ctx.tenantId) {
    throw new NotFoundError('Calendar connection not found in this workspace.');
  }
  if (port && row.channel_id && !row.revoked_at_iso) {
    try {
      await port.stopWatch(refFromRowBestEffort(row));
    } catch {
      // Best-effort: a failed stop is not fatal (channel expires).
    }
  }
  await ctx.db.execute(sql`
    delete from public.external_busy_blocks
     where connection_id = ${connectionId} and tenant_id = ${ctx.tenantId}
  `);
  await ctx.db.execute(sql`
    delete from public.appointment_external_events
     where connection_id = ${connectionId} and tenant_id = ${ctx.tenantId}
  `);
  await ctx.db.execute(sql`
    update public.calendar_connections
       set revoked_at = now(), channel_id = null, channel_expiry = null,
           sync_token = null
     where id = ${connectionId} and tenant_id = ${ctx.tenantId}
       and revoked_at is null
  `);
  return { connectionId };
}

// ---------------------------------------------------------------------
// Pull (external -> Bookwise)

export interface PullCalendarResult {
  imported: number;
  deleted: number;
  conflicts: number;
  degraded?: boolean;
  skipped?: string;
}

export async function pullCalendar(
  ctx: { tenantId?: string | null; db: Tx },
  connectionId: string,
  port: CalendarPort,
): Promise<PullCalendarResult> {
  const row = await loadConnectionRow(ctx.db, connectionId);
  if (!row) {
    throw new NotFoundError('Calendar connection not found.');
  }
  if (ctx.tenantId && row.tenant_id !== ctx.tenantId) {
    throw new BookingError(
      'CONFLICT',
      'Calendar connection belongs to another workspace.',
    );
  }
  if (row.revoked_at_iso) {
    return { imported: 0, deleted: 0, conflicts: 0, skipped: 'revoked' };
  }
  if (row.direction === 'export') {
    return { imported: 0, deleted: 0, conflicts: 0, skipped: 'export_only' };
  }
  const tenantId = row.tenant_id;

  let ref: CalendarConnectionRef;
  try {
    ref = await withFreshToken(ctx.db, row, port);
  } catch (error) {
    if (error instanceof TokenRefreshFailedError) {
      // Blueprint: token refresh failure degrades the connection
      // loudly instead of retrying silently. Committed (no throw)
      // so the flag survives the job transaction.
      await ctx.db.execute(sql`
        update public.calendar_connections
           set is_degraded = true, last_error = 'calendar token refresh failed'
         where id = ${connectionId} and tenant_id = ${tenantId}
      `);
      return { imported: 0, deleted: 0, conflicts: 0, degraded: true };
    }
    throw error;
  }

  const now = Temporal.Now.instant();
  // Instant.add/subtract reject date units: days as hours.
  const timeMinISO = now
    .subtract({ hours: FULL_SYNC_BACK_DAYS * 24 })
    .toString();
  const timeMaxISO = now.add({ hours: FULL_SYNC_FORWARD_DAYS * 24 }).toString();
  // Tenant zone is the all-day fallback when a provider event (or
  // calendar) carries no zone of its own.
  const tzRows = (await ctx.db.execute(sql`
    select timezone
      from public.tenants
     where id = ${tenantId}
     limit 1
  `)) as unknown as Array<{ timezone: string }>;
  const fallbackTimeZone = tzRows[0]?.timezone ?? null;
  const list = (syncToken: string | null) =>
    port.listEvents(
      { ...ref, syncToken },
      { syncToken, timeMinISO, timeMaxISO, timeZone: fallbackTimeZone },
    );

  let listed;
  try {
    listed = await list(row.sync_token);
  } catch (error) {
    if (!(error instanceof CalendarGoneError)) {
      throw error;
    }
    // 410: clear the token and resync fully, once, in this run.
    await ctx.db.execute(sql`
      update public.calendar_connections
         set sync_token = null
       where id = ${connectionId} and tenant_id = ${tenantId}
    `);
    listed = await list(null);
  }

  const ownRows = (await ctx.db.execute(sql`
    select provider_event_id
      from public.appointment_external_events
     where connection_id = ${connectionId} and tenant_id = ${tenantId}
  `)) as unknown as Array<{ provider_event_id: string }>;
  const ownEventIds = new Set(ownRows.map((r) => r.provider_event_id));

  let imported = 0;
  let deleted = 0;
  let conflicts = 0;
  for (const event of listed.events) {
    if (
      event.cancelled ||
      event.transparent ||
      ownEventIds.has(event.providerEventId)
    ) {
      const removed = (await ctx.db.execute(sql`
        delete from public.external_busy_blocks
         where connection_id = ${connectionId} and tenant_id = ${tenantId}
           and provider_event_id = ${event.providerEventId}
        returning id
      `)) as unknown as Array<{ id: string }>;
      if (removed[0]) {
        deleted += 1;
      }
      continue;
    }
    if (event.endAtISO <= event.startAtISO) {
      continue;
    }
    await ctx.db.execute(sql`
      insert into public.external_busy_blocks (
        tenant_id, connection_id, staff_profile_id, provider_event_id,
        interval, is_all_day, summary, stale_since
      )
      values (
        ${tenantId}, ${connectionId}, ${row.staff_profile_id},
        ${event.providerEventId},
        tstzrange(${event.startAtISO}::timestamptz, ${event.endAtISO}::timestamptz, '[)'),
        ${event.isAllDay}, ${event.summary || null}, null
      )
      on conflict (connection_id, provider_event_id) do update
         set interval = excluded.interval,
             is_all_day = excluded.is_all_day,
             summary = excluded.summary,
             stale_since = null,
             updated_at = now()
    `);
    imported += 1;
    conflicts += await recordConflictsForBlock(ctx.db, {
      tenantId,
      connectionId,
      staffProfileId: row.staff_profile_id,
      providerEventId: event.providerEventId,
      startAtISO: event.startAtISO,
      endAtISO: event.endAtISO,
    });
  }

  await ctx.db.execute(sql`
    update public.calendar_connections
       set sync_token = ${listed.nextSyncToken ?? row.sync_token},
           last_synced_at = now(), last_error = null, is_degraded = false
     where id = ${connectionId} and tenant_id = ${tenantId}
  `);
  return { imported, deleted, conflicts };
}

// One sync_conflicts row per overlapping live appointment, skipped
// when an unresolved row already exists for the triple and when the
// block is suppressed. Appointments are never touched.
async function recordConflictsForBlock(
  db: Tx,
  block: {
    tenantId: string;
    connectionId: string;
    staffProfileId: string;
    providerEventId: string;
    startAtISO: string;
    endAtISO: string;
  },
): Promise<number> {
  const suppressedRows = (await db.execute(sql`
    select suppression
      from public.external_busy_blocks
     where connection_id = ${block.connectionId}
       and tenant_id = ${block.tenantId}
       and provider_event_id = ${block.providerEventId}
     limit 1
  `)) as unknown as Array<{ suppression: boolean }>;
  if (suppressedRows[0]?.suppression) {
    return 0;
  }
  const appointmentRows = (await db.execute(sql`
    select a.id::text as id
      from public.appointments a
     where a.tenant_id = ${block.tenantId}
       and a.staff_profile_id = ${block.staffProfileId}
       and a.status in (${sql.join(
         LIVE_APPOINTMENT_STATUSES.map((s) => sql`${s}`),
         sql.raw(', '),
       )})
       and tstzrange(a.occupied_start_at, a.occupied_end_at, '[)')
           && tstzrange(${block.startAtISO}::timestamptz,
                        ${block.endAtISO}::timestamptz, '[)')
  `)) as unknown as Array<{ id: string }>;

  let created = 0;
  for (const appointment of appointmentRows) {
    const inserted = (await db.execute(sql`
      insert into public.sync_conflicts (
        tenant_id, appointment_id, connection_id, external_event_id
      )
      select ${block.tenantId}, ${appointment.id}, ${block.connectionId},
             ${block.providerEventId}
       where not exists (
         select 1 from public.sync_conflicts existing
          where existing.tenant_id = ${block.tenantId}
            and existing.appointment_id = ${appointment.id}
            and existing.connection_id = ${block.connectionId}
            and existing.external_event_id = ${block.providerEventId}
            and existing.resolved_at is null
       )
      returning id
    `)) as unknown as Array<{ id: string }>;
    if (inserted[0]) {
      created += 1;
    }
  }
  return created;
}

// ---------------------------------------------------------------------
// Push (Bookwise -> external)

export interface PushAppointmentEventInput {
  appointmentId: string;
  connectionId: string;
  op: 'upsert' | 'delete';
}

export interface PushAppointmentEventResult {
  providerEventId: string | null;
  deleted: boolean;
  skipped?: string;
}

interface AppointmentPushRow {
  id: string;
  service_name: string;
  status: string;
  timezone: string;
  start_at_iso: string;
  end_at_iso: string;
  client_first_name: string;
  location_name: string;
  location_address: string | null;
}

export async function pushAppointmentEvent(
  ctx: SyncContext,
  input: PushAppointmentEventInput,
  port: CalendarPort,
): Promise<PushAppointmentEventResult> {
  const row = await loadConnectionRow(ctx.db, input.connectionId);
  if (!row || row.tenant_id !== ctx.tenantId) {
    throw new NotFoundError('Calendar connection not found in this workspace.');
  }
  if (row.revoked_at_iso) {
    return { providerEventId: null, deleted: false, skipped: 'revoked' };
  }
  if (row.direction === 'import') {
    return { providerEventId: null, deleted: false, skipped: 'import_only' };
  }

  const appointmentRows = (await ctx.db.execute(sql`
    select a.id::text as id, a.service_name, a.status::text as status,
           a.timezone,
           to_char(a.start_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as start_at_iso,
           to_char(a.end_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as end_at_iso,
           c.first_name as client_first_name,
           loc.name as location_name,
           nullif(concat_ws(', ', loc.address_line1, loc.address_line2,
                            loc.city, loc.region, loc.postal_code), '') as location_address
      from public.appointments a
      join public.clients c on c.id = a.client_id and c.tenant_id = a.tenant_id
      join public.locations loc on loc.id = a.location_id and loc.tenant_id = a.tenant_id
     where a.id = ${input.appointmentId} and a.tenant_id = ${ctx.tenantId}
     limit 1
  `)) as unknown as AppointmentPushRow[];
  const appointment = appointmentRows[0];
  if (!appointment) {
    throw new NotFoundError('Appointment not found in this workspace.');
  }

  const ref = await withFreshToken(ctx.db, row, port);

  const linkRows = (await ctx.db.execute(sql`
    select provider_event_id
      from public.appointment_external_events
     where appointment_id = ${input.appointmentId}
       and connection_id = ${input.connectionId}
       and tenant_id = ${ctx.tenantId}
     limit 1
  `)) as unknown as Array<{ provider_event_id: string }>;
  const linkedEventId = linkRows[0]?.provider_event_id ?? null;

  const effectiveDelete =
    input.op === 'delete' || appointment.status === 'cancelled';
  if (effectiveDelete) {
    if (linkedEventId) {
      await port.deleteEvent(ref, linkedEventId);
    }
    await ctx.db.execute(sql`
      delete from public.appointment_external_events
       where appointment_id = ${input.appointmentId}
         and connection_id = ${input.connectionId}
         and tenant_id = ${ctx.tenantId}
    `);
    await clearPushFailureState(ctx.db, row);
    return { providerEventId: null, deleted: true };
  }

  const summary = `${appointment.service_name} — ${appointment.client_first_name}`;
  const descriptionParts = [
    appointment.service_name,
    appointment.location_name,
    appointment.location_address,
  ].filter((part): part is string => Boolean(part));
  const pushInput = {
    summary,
    description: descriptionParts.join('\n'),
    location: appointment.location_address ?? appointment.location_name,
    startAtISO: appointment.start_at_iso,
    endAtISO: appointment.end_at_iso,
    timeZone: appointment.timezone,
  };

  let providerEventId: string;
  if (linkedEventId) {
    await port.updateEvent(ref, linkedEventId, pushInput);
    providerEventId = linkedEventId;
  } else {
    const created = await port.createEvent(ref, pushInput);
    providerEventId = created.providerEventId;
    await ctx.db.execute(sql`
      insert into public.appointment_external_events (
        tenant_id, appointment_id, connection_id, provider_event_id
      )
      values (${ctx.tenantId}, ${input.appointmentId}, ${input.connectionId},
              ${providerEventId})
      on conflict (connection_id, provider_event_id) do nothing
    `);
  }
  await clearPushFailureState(ctx.db, row);
  return { providerEventId, deleted: false };
}

async function clearPushFailureState(
  db: Tx,
  row: ConnectionRow,
): Promise<void> {
  await db.execute(sql`
    update public.calendar_connections
       set is_degraded = false, last_error = null
     where id = ${row.id} and tenant_id = ${row.tenant_id}
  `);
}

// Degraded after 3 consecutive push failures (08 §2): count dead
// sync.push jobs for this connection in the last hour plus the
// current job's attempts. No counter column exists in 0034, so the
// jobs table is the ledger; the job handler swallows (commits) only
// on the degrading failure, earlier failures rethrow for runner
// backoff (their in-tx record would roll back anyway).
export async function recordPushFailure(
  ctx: SyncContext,
  connectionId: string,
  message: string,
  attempt = 0,
): Promise<boolean> {
  const rows = (await ctx.db.execute(sql`
    select count(*)::int as n
      from public.jobs
     where tenant_id = ${ctx.tenantId}
       and kind = 'sync.push'
       and payload ->> 'connectionId' = ${connectionId}
       and state = 'dead'
       and created_at > now() - interval '1 hour'
  `)) as unknown as Array<{ n: number }>;
  const total = (rows[0]?.n ?? 0) + attempt + 1;
  const degraded = total >= PUSH_FAILURE_DEGRADE_THRESHOLD;
  await ctx.db.execute(sql`
    update public.calendar_connections
       set last_error = ${message.slice(0, 500)},
           is_degraded = is_degraded or ${degraded}
     where id = ${connectionId} and tenant_id = ${ctx.tenantId}
  `);
  return degraded;
}

// ---------------------------------------------------------------------
// Conflict / suppression resolution (member surface)

export async function resolveSyncConflict(
  ctx: SyncContext,
  input: {
    conflictId: string;
    resolution: 'keep_both' | 'ignored';
  },
): Promise<{ conflictId: string; resolution: 'keep_both' | 'ignored' }> {
  const rows = (await ctx.db.execute(sql`
    select connection_id::text as connection_id, external_event_id,
           resolved_at is not null as is_resolved
      from public.sync_conflicts
     where id = ${input.conflictId} and tenant_id = ${ctx.tenantId}
     limit 1
  `)) as unknown as Array<{
    connection_id: string;
    external_event_id: string;
    is_resolved: boolean;
  }>;
  const conflict = rows[0];
  if (!conflict) {
    throw new NotFoundError('Sync conflict not found in this workspace.');
  }
  if (conflict.is_resolved) {
    throw new ConflictError('This conflict is already resolved.');
  }
  await ctx.db.execute(sql`
    update public.sync_conflicts
       set resolved_at = now(), resolution = ${input.resolution}
     where id = ${input.conflictId} and tenant_id = ${ctx.tenantId}
       and resolved_at is null
  `);
  if (input.resolution === 'ignored') {
    await ctx.db.execute(sql`
      update public.external_busy_blocks
         set suppression = true
       where tenant_id = ${ctx.tenantId}
         and connection_id = ${conflict.connection_id}
         and provider_event_id = ${conflict.external_event_id}
    `);
  }
  return { conflictId: input.conflictId, resolution: input.resolution };
}

export async function setBlockSuppressed(
  ctx: SyncContext,
  input: { blockId: string; suppressed: boolean },
): Promise<{ blockId: string; suppressed: boolean }> {
  const updated = (await ctx.db.execute(sql`
    update public.external_busy_blocks
       set suppression = ${input.suppressed}
     where id = ${input.blockId} and tenant_id = ${ctx.tenantId}
    returning id
  `)) as unknown as Array<{ id: string }>;
  if (!updated[0]) {
    throw new NotFoundError('External busy block not found in this workspace.');
  }
  return { blockId: input.blockId, suppressed: input.suppressed };
}

// ---------------------------------------------------------------------
// Job handlers (lib/jobs/handlers.ts registry)

export interface SyncHandlerDeps {
  portForProvider?: (provider: CalendarProvider) => CalendarPort;
}

function defaultPortForProvider(provider: CalendarProvider): CalendarPort {
  return createCalendarPort(provider);
}

function payloadText(
  payload: Record<string, unknown>,
  key: string,
): string | null {
  const value = payload[key];
  return typeof value === 'string' && value !== '' ? value : null;
}

export function createSyncPullHandler(deps: SyncHandlerDeps = {}): JobHandler {
  const portFor = deps.portForProvider ?? defaultPortForProvider;
  return async (jobCtx) => {
    const connectionId = payloadText(jobCtx.payload, 'connectionId');
    if (!connectionId) {
      throw new Error('sync.pull payload missing connectionId');
    }
    const row = await loadConnectionRow(jobCtx.db, connectionId);
    if (!row) {
      return;
    }
    await pullCalendar(
      { tenantId: jobCtx.tenantId, db: jobCtx.db },
      connectionId,
      portFor(row.provider),
    );
  };
}

export const handleSyncPull: JobHandler = createSyncPullHandler();

export function createSyncPushHandler(deps: SyncHandlerDeps = {}): JobHandler {
  const portFor = deps.portForProvider ?? defaultPortForProvider;
  return async (jobCtx) => {
    const appointmentId = payloadText(jobCtx.payload, 'appointmentId');
    const connectionId = payloadText(jobCtx.payload, 'connectionId');
    if (!appointmentId || !connectionId || !jobCtx.tenantId) {
      throw new Error('sync.push payload missing appointmentId/connectionId');
    }
    const ctx: SyncContext = { tenantId: jobCtx.tenantId, db: jobCtx.db };
    const row = await loadConnectionRow(jobCtx.db, connectionId);
    if (!row || row.tenant_id !== jobCtx.tenantId) {
      throw new BookingError(
        'CONFLICT',
        'Calendar connection belongs to another workspace.',
      );
    }
    const op =
      payloadText(jobCtx.payload, 'op') === 'delete' ? 'delete' : 'upsert';
    try {
      await pushAppointmentEvent(
        ctx,
        { appointmentId, connectionId, op },
        portFor(row.provider),
      );
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'calendar push failed';
      const degraded = await recordPushFailure(
        ctx,
        connectionId,
        message,
        jobCtx.attempt,
      );
      if (degraded) {
        // Commit the degraded flag; stop retrying this push.
        return;
      }
      throw error;
    }
  };
}

export const handleSyncPush: JobHandler = createSyncPushHandler();

// Watch renewal at >=80% of lifetime: channel_expiry was stamped at
// create time with provider lifetimes (Google 7d, Graph 4230min max),
// so the due window is expiry minus 20% of that lifetime. Renew =
// stop the old channel, create a new one (new channel id).
async function renewWatchForRow(
  db: Tx,
  row: ConnectionRow,
  port: CalendarPort,
): Promise<void> {
  const ref = await withFreshToken(db, row, port);
  try {
    await port.stopWatch(ref);
  } catch {
    // Best-effort stop; the old channel expires on its own.
  }
  const watch = await port.createWatch({ ...ref, channelId: null });
  await db.execute(sql`
    update public.calendar_connections
       set channel_id = ${watch.channelId},
           channel_expiry = ${watch.expiryISO}::timestamptz
     where id = ${row.id} and tenant_id = ${row.tenant_id}
  `);
}

export function createSyncWatchRenewHandler(
  deps: SyncHandlerDeps = {},
): JobHandler {
  const portFor = deps.portForProvider ?? defaultPortForProvider;
  return async (jobCtx) => {
    const connectionId = payloadText(jobCtx.payload, 'connectionId');
    if (connectionId) {
      const row = await loadConnectionRow(jobCtx.db, connectionId);
      if (!row || row.revoked_at_iso) {
        return;
      }
      if (jobCtx.tenantId && row.tenant_id !== jobCtx.tenantId) {
        throw new BookingError(
          'CONFLICT',
          'Calendar connection belongs to another workspace.',
        );
      }
      await renewWatchForRow(jobCtx.db, row, portFor(row.provider));
      return;
    }
    const rows = (await jobCtx.db.execute(sql`
      select ${CONNECTION_COLUMNS}
        from public.calendar_connections
       where revoked_at is null
         and direction in ('import', 'two_way')
         and channel_expiry is not null
         and channel_expiry <= now() + case provider
               when 'google' then interval '1.4 days'
               else interval '14 hours'
             end
       order by channel_expiry asc
       limit 50
    `)) as unknown as ConnectionRow[];
    for (const row of rows) {
      try {
        await renewWatchForRow(jobCtx.db, row, portFor(row.provider));
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'watch renewal failed';
        await jobCtx.db.execute(sql`
          update public.calendar_connections
             set last_error = ${message.slice(0, 500)}
           where id = ${row.id} and tenant_id = ${row.tenant_id}
        `);
      }
    }
  };
}

export const handleSyncWatchRenew: JobHandler = createSyncWatchRenewHandler();
