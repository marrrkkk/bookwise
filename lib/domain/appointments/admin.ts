import { randomUUID } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import type { TenantContext } from '../tenancy/context';
import {
  ensureClientLite,
  peekClient,
  type EnsureClientInput,
} from '../booking/clients';
import { BookingError, pgSqlState } from '../booking/errors';
import { resolvePolicy } from '../booking/policy';
import { submitBooking } from '../booking/submitBooking';
import {
  assertSlotBookable,
  bustAvailabilityCache,
  resolveStaffForSlot,
  SlotUnavailableError,
  type AssertedSlot,
} from '../scheduling/availability';
import { buildOccupiedInterval } from '../scheduling/occupied';
import {
  addElapsedMinutes,
  instantToZonedParts,
  resolveWallTime,
} from '../scheduling/time';
import type { OccupiedInterval } from '../scheduling/types';
import { transitionAppointment } from './transitions';

// Phase 6 admin appointment domain (Rulings 2-5, 10): composer booking,
// walk-ins, moves, replace-style resize/add-service/shorten (Ruling 5 —
// the immutable-snapshot trigger forbids UPDATEs to duration/price, so
// these mint a new row and mark the old `rescheduled`, the sanctioned
// M4 copy pattern), series, class sessions and personal calendar
// blocks. Status writes go through transitionAppointment (C1) except
// the replace-style `->rescheduled` updates, which mirror
// rescheduleAppointment exactly. Caller (handler) owns capabilities;
// these functions own tenant-pinned SQL inside the caller's tx.
// Override semantics (Ruling 3): assert first; on SlotUnavailableError
// with is_override + reason, insert anyway and let the occupancy /
// resource exclusions decide — 23P01 becomes a conflict BookingError
// and the tx rolls back. An appointment can therefore never overlap
// another live appointment, override or not.

export { ensureClientLite };
export type ClientLiteInput = EnsureClientInput;

function iso(expr: string, alias: string): SQL {
  return sql.raw(
    `to_char(${expr} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as ${alias}`,
  );
}

function mustInstant(value: string, message: string): Temporal.Instant {
  try {
    return Temporal.Instant.from(value);
  } catch {
    throw new BookingError('VALIDATION', message);
  }
}

function elapsedMinutes(startISO: string, endISO: string): number {
  const diffNs =
    Temporal.Instant.from(endISO).epochNanoseconds -
    Temporal.Instant.from(startISO).epochNanoseconds;
  return Number(diffNs / 60_000_000_000n);
}

function dstAmbiguousAt(startISO: string, timeZone: string): boolean {
  const parts = instantToZonedParts(startISO, timeZone);
  return resolveWallTime(parts.date, parts.time, timeZone).dstAmbiguous;
}

const CLIENT_NOTE_MAX = 2000;
const INTERNAL_NOTE_MAX = 4000;

function validateNotes(
  clientNote: string | null | undefined,
  internalNote: string | null | undefined,
): void {
  if (clientNote != null && clientNote.length > CLIENT_NOTE_MAX) {
    throw new BookingError('VALIDATION', 'Client note is too long');
  }
  if (internalNote != null && internalNote.length > INTERNAL_NOTE_MAX) {
    throw new BookingError('VALIDATION', 'Internal note is too long');
  }
}

function validateOverrideReason(reason: string | null | undefined): string {
  const trimmed = reason?.trim() ?? '';
  if (trimmed.length === 0) {
    throw new BookingError(
      'VALIDATION',
      'Add a reason for booking outside working hours.',
    );
  }
  return trimmed;
}

function validateClientLiteContact(client: ClientLiteInput): void {
  if (!client.email?.trim() && !client.phone?.trim()) {
    throw new BookingError(
      'VALIDATION',
      'Add a phone or email so we can reach them.',
    );
  }
}

async function fetchDbNow(ctx: TenantContext): Promise<string> {
  const rows = (await ctx.db.execute(sql`
    select ${iso('now()', 'db_now')}
  `)) as unknown as Array<{ db_now: string }>;
  return rows[0]!.db_now;
}

async function fetchLocationTimezone(
  ctx: TenantContext,
  locationId: string,
): Promise<string> {
  const rows = (await ctx.db.execute(sql`
    select timezone
      from public.locations
     where id = ${locationId} and tenant_id = ${ctx.tenantId}
     limit 1
  `)) as unknown as Array<{ timezone: string }>;
  if (!rows[0]) {
    throw new BookingError(
      'NOT_FOUND',
      'Location not found in this workspace.',
    );
  }
  return rows[0].timezone;
}

interface ServiceRow {
  id: string;
  kind: string;
  name: string;
  duration_minutes: number;
  buffer_before_minutes: number;
  buffer_after_minutes: number;
  price_minor_text: string;
}

async function loadServiceRow(
  ctx: TenantContext,
  serviceId: string,
): Promise<ServiceRow> {
  const rows = (await ctx.db.execute(sql`
    select id::text as id, kind::text as kind, name, duration_minutes,
           buffer_before_minutes, buffer_after_minutes,
           price_minor::text as price_minor_text
      from public.services
     where id = ${serviceId} and tenant_id = ${ctx.tenantId}
       and archived_at is null
     limit 1
  `)) as unknown as ServiceRow[];
  if (!rows[0]) {
    throw new BookingError(
      'NOT_FOUND',
      'Service not found in this workspace.',
    );
  }
  return rows[0];
}

async function addonSummary(
  ctx: TenantContext,
  addonIds: readonly string[],
): Promise<{ totalMinor: number; durationMinutes: number }> {
  const distinct = [...new Set(addonIds)];
  if (distinct.length === 0) {
    return { totalMinor: 0, durationMinutes: 0 };
  }
  const rows = (await ctx.db.execute(sql`
    select count(*)::int as n,
           coalesce(sum(price_minor), 0)::text as total_text,
           coalesce(sum(duration_minutes), 0)::int as duration_minutes
      from public.addons
     where tenant_id = ${ctx.tenantId}
       and archived_at is null
       and id in (${sql.join(
         distinct.map((id) => sql`${id}`),
         sql.raw(', '),
       )})
  `)) as unknown as Array<{
    n: number;
    total_text: string;
    duration_minutes: number;
  }>;
  if (rows[0]?.n !== distinct.length) {
    throw new BookingError('VALIDATION', 'Choose addons from the list');
  }
  return {
    totalMinor: Number(rows[0].total_text),
    durationMinutes: rows[0].duration_minutes,
  };
}

async function requiredResourceIds(
  ctx: TenantContext,
  serviceId: string,
): Promise<string[]> {
  const rows = (await ctx.db.execute(sql`
    select resource_id::text as resource_id
      from public.service_resources
     where service_id = ${serviceId} and requirement = 'required'
  `)) as unknown as Array<{ resource_id: string }>;
  return rows.map((row) => row.resource_id);
}

async function staffDurationOverride(
  ctx: TenantContext,
  staffProfileId: string,
  serviceId: string,
): Promise<number | null> {
  const rows = (await ctx.db.execute(sql`
    select duration_minutes
      from public.staff_services
     where tenant_id = ${ctx.tenantId}
       and staff_profile_id = ${staffProfileId}
       and service_id = ${serviceId}
     limit 1
  `)) as unknown as Array<{ duration_minutes: number | null }>;
  return rows[0]?.duration_minutes ?? null;
}

async function lockStaffRow(
  ctx: TenantContext,
  staffProfileId: string,
): Promise<void> {
  const rows = (await ctx.db.execute(sql`
    select id::text as id
      from public.staff_profiles
     where id = ${staffProfileId} and tenant_id = ${ctx.tenantId}
     for update
  `)) as unknown as Array<{ id: string }>;
  if (!rows[0]) {
    throw new BookingError(
      'NOT_FOUND',
      'Staff member not found in this workspace.',
    );
  }
}

interface ClientFullRow {
  id: string;
  first_name: string;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  is_blocked: boolean;
}

async function fetchClientRow(
  ctx: TenantContext,
  clientId: string,
): Promise<ClientFullRow> {
  const rows = (await ctx.db.execute(sql`
    select id::text as id, first_name, last_name, email::text as email,
           phone, is_blocked
      from public.clients
     where id = ${clientId} and tenant_id = ${ctx.tenantId}
       and anonymised_at is null
     limit 1
  `)) as unknown as ClientFullRow[];
  if (!rows[0]) {
    throw new BookingError(
      'NOT_FOUND',
      'Client not found in this workspace.',
    );
  }
  return rows[0];
}

function assertClientNotBlocked(row: ClientFullRow): void {
  if (row.is_blocked) {
    throw new BookingError(
      'CONFLICT',
      'This client can no longer book online.',
    );
  }
}

// Peeked id for the assert's per-client limit (no write yet); a lite
// client is matched read-only exactly like submitBooking's peek.
async function peekedClientId(
  ctx: TenantContext,
  clientId: string | null | undefined,
  client: ClientLiteInput | null | undefined,
): Promise<string | null> {
  if (clientId) {
    const row = await fetchClientRow(ctx, clientId);
    assertClientNotBlocked(row);
    return row.id;
  }
  if (client) {
    validateClientLiteContact(client);
    const peeked = await peekClient(ctx, {
      email: client.email ?? null,
      phone: client.phone ?? null,
    });
    if (peeked?.isBlocked) {
      throw new BookingError(
        'CONFLICT',
        'This client can no longer book online.',
      );
    }
    return peeked?.id ?? null;
  }
  throw new BookingError('VALIDATION', 'A client is required.');
}

async function resolveClientId(
  ctx: TenantContext,
  clientId: string | null | undefined,
  client: ClientLiteInput | null | undefined,
): Promise<string> {
  if (clientId) {
    const row = await fetchClientRow(ctx, clientId);
    assertClientNotBlocked(row);
    return row.id;
  }
  if (client) {
    const ensured = await ensureClientLite(ctx, client);
    return ensured.id;
  }
  throw new BookingError('VALIDATION', 'A client is required.');
}

interface InsertAppointmentInput {
  locationId: string;
  serviceId: string;
  staffProfileId: string;
  clientId: string;
  classSessionId?: string | null;
  startAt: string;
  endAt: string;
  timezone: string;
  dstAmbiguous: boolean;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
  occupiedStartAt: string;
  occupiedEndAt: string;
  durationMinutes: number;
  serviceName: string;
  servicePriceMinor: number;
  addonsTotalMinor: number;
  status: string;
  source: string;
  policyVersionId: string | null;
  policyAgreementText: string | null;
  idempotencyKey?: string | null;
  clientNote?: string | null;
  internalNote?: string | null;
  rescheduledFromId?: string | null;
  seriesId?: string | null;
  confirmedAt?: string | null;
  checkedInAt?: string | null;
  isOverride?: boolean;
  overrideReason?: string | null;
  createdBy?: string | null;
  resourceIds: string[];
}

// Occupied cols are recomputed by the 0025 BEFORE trigger; the passed
// values keep the row correct even before that trigger runs.
async function insertAppointmentRow(
  ctx: TenantContext,
  input: InsertAppointmentInput,
): Promise<string> {
  const inserted = (await ctx.db.execute(sql`
    insert into public.appointments (
      tenant_id, location_id, service_id, staff_profile_id, client_id,
      class_session_id, start_at, end_at, timezone, dst_ambiguous,
      buffer_before_minutes, buffer_after_minutes,
      occupied_start_at, occupied_end_at,
      duration_minutes, service_name, service_price_minor, addons_total_minor,
      status, source, policy_version_id, policy_agreement,
      idempotency_key, client_note, internal_note,
      rescheduled_from_id, series_id, confirmed_at, checked_in_at,
      is_override, override_reason, created_by
    )
    values (
      ${ctx.tenantId}, ${input.locationId}, ${input.serviceId},
      ${input.staffProfileId}, ${input.clientId},
      ${input.classSessionId ?? null},
      ${input.startAt}, ${input.endAt}, ${input.timezone},
      ${input.dstAmbiguous},
      ${input.bufferBeforeMinutes}, ${input.bufferAfterMinutes},
      ${input.occupiedStartAt}, ${input.occupiedEndAt},
      ${input.durationMinutes}, ${input.serviceName},
      ${input.servicePriceMinor}, ${input.addonsTotalMinor},
      ${input.status}, ${input.source}, ${input.policyVersionId},
      ${input.policyAgreementText}::jsonb,
      ${input.idempotencyKey ?? null}, ${input.clientNote ?? null},
      ${input.internalNote ?? null}, ${input.rescheduledFromId ?? null},
      ${input.seriesId ?? null}, ${input.confirmedAt ?? null},
      ${input.checkedInAt ?? null}, ${input.isOverride ?? false},
      ${input.overrideReason ?? null}, ${input.createdBy ?? null}
    )
    returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  const appointmentId = inserted[0]?.id;
  if (!appointmentId) {
    throw new Error('insertAppointmentRow: insert returned no row');
  }
  for (const resourceId of input.resourceIds) {
    await ctx.db.execute(sql`
      insert into public.appointment_resources
        (appointment_id, resource_id, tenant_id)
      values (${appointmentId}, ${resourceId}, ${ctx.tenantId})
    `);
  }
  return appointmentId;
}

function policyAgreementText(policy: {
  id: string;
  terms_hash: string;
  db_now: string;
}): string {
  return JSON.stringify({
    policyVersionId: policy.id,
    termsHash: policy.terms_hash,
    acceptedAt: policy.db_now,
  });
}

function occupiedConflict(error: unknown): BookingError {
  void error;
  return new BookingError(
    'CONFLICT',
    'That time is already booked.',
  );
}

// ---------------------------------------------------------------------
// Client search (composer): exact email/phone, trigram name, top 5.
// ---------------------------------------------------------------------

export interface ClientSearchHit {
  id: string;
  firstName: string;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  isBlocked: boolean;
}

function escapeLike(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

export async function searchClients(
  ctx: TenantContext,
  query: string,
): Promise<ClientSearchHit[]> {
  const q = query.trim();
  if (q.length === 0) {
    return [];
  }
  const phoneQ = q.replace(/[\s().-]/g, '');
  const likeQ = `%${escapeLike(q)}%`;
  const rows = (await ctx.db.execute(sql`
    select id::text as id, first_name, last_name, email::text as email,
           phone, is_blocked,
           similarity(coalesce(first_name, '') || ' ' || coalesce(last_name, ''), ${q}) as sim
      from public.clients
     where tenant_id = ${ctx.tenantId}
       and anonymised_at is null
       and (email = ${q}
            or phone = ${phoneQ}
            or first_name ilike ${likeQ}
            or last_name ilike ${likeQ}
            or (coalesce(first_name, '') || ' ' || coalesce(last_name, '')) ilike ${likeQ})
     order by (email = ${q}) desc, (phone = ${phoneQ}) desc, sim desc,
              first_name asc, last_name asc
     limit 5
  `)) as unknown as Array<{
    id: string;
    first_name: string;
    last_name: string | null;
    email: string | null;
    phone: string | null;
    is_blocked: boolean;
  }>;
  return rows.map((row) => ({
    id: row.id,
    firstName: row.first_name,
    lastName: row.last_name,
    email: row.email,
    phone: row.phone,
    isBlocked: row.is_blocked,
  }));
}

// ---------------------------------------------------------------------
// Admin booking (composer) + class-seat delegate
// ---------------------------------------------------------------------

export interface CreateAdminAppointmentPayload {
  clientId?: string | null;
  client?: ClientLiteInput | null;
  serviceId: string;
  locationId: string;
  staffId: string | 'any';
  classSessionId?: string | null;
  startAt: string;
  addonIds?: string[];
  clientNote?: string | null;
  internalNote?: string | null;
  isOverride?: boolean;
  overrideReason?: string | null;
  idempotencyKey?: string | null;
}

export interface CreateAdminAppointmentResult {
  appointmentId: string;
  staffProfileId: string;
  startAt: string;
  endAt: string;
  isOverride: boolean;
}

export async function createAdminAppointment(
  ctx: TenantContext,
  payload: CreateAdminAppointmentPayload,
): Promise<CreateAdminAppointmentResult> {
  validateNotes(payload.clientNote, payload.internalNote);

  // Idempotent replay first (same key, same appointment).
  if (payload.idempotencyKey) {
    const replayed = (await ctx.db.execute(sql`
      select id::text as id, staff_profile_id::text as staff_profile_id,
             ${iso('start_at', 'start_at')}, ${iso('end_at', 'end_at')},
             is_override
        from public.appointments
       where tenant_id = ${ctx.tenantId}
         and idempotency_key = ${payload.idempotencyKey}
       limit 1
    `)) as unknown as Array<{
      id: string;
      staff_profile_id: string;
      start_at: string;
      end_at: string;
      is_override: boolean;
    }>;
    if (replayed[0]) {
      return {
        appointmentId: replayed[0].id,
        staffProfileId: replayed[0].staff_profile_id,
        startAt: replayed[0].start_at,
        endAt: replayed[0].end_at,
        isOverride: replayed[0].is_override,
      };
    }
  }

  const service = await loadServiceRow(ctx, payload.serviceId);

  // Class seat: the session time is fixed, so the booking goes through
  // submitBooking (admin source) which owns capacity + attendee rows.
  if (service.kind === 'class') {
    if (!payload.classSessionId) {
      throw new BookingError(
        'VALIDATION',
        'A class session is required to book a class.',
      );
    }
    let firstName: string;
    let email: string;
    let phone: string;
    if (payload.clientId) {
      const row = await fetchClientRow(ctx, payload.clientId);
      assertClientNotBlocked(row);
      firstName = row.first_name;
      email = row.email ?? '';
      phone = row.phone ?? '';
    } else if (payload.client) {
      validateClientLiteContact(payload.client);
      firstName = payload.client.firstName;
      email = payload.client.email ?? '';
      phone = payload.client.phone ?? '';
    } else {
      throw new BookingError('VALIDATION', 'A client is required.');
    }
    const result = await submitBooking(ctx, {
      serviceId: payload.serviceId,
      locationId: payload.locationId,
      staffId: payload.staffId,
      startAt: payload.startAt,
      addonIds: payload.addonIds,
      firstName,
      email,
      phone,
      note: payload.clientNote ?? null,
      idempotencyKey: payload.idempotencyKey ?? randomUUID(),
      classSessionId: payload.classSessionId,
      source: 'admin',
    });
    if (result.outcome === 'class_full') {
      throw new BookingError('CLASS_FULL', 'That class is now full.');
    }
    if (result.outcome !== 'confirmed') {
      throw new BookingError(
        'CONFLICT',
        'This class could not be booked.',
      );
    }
    if (payload.internalNote != null) {
      await ctx.db.execute(sql`
        update public.appointments
           set internal_note = ${payload.internalNote}
         where id = ${result.appointmentId} and tenant_id = ${ctx.tenantId}
      `);
    }
    return {
      appointmentId: result.appointmentId,
      staffProfileId: result.staffProfileId,
      startAt: result.startAt,
      endAt: result.endAt,
      isOverride: false,
    };
  }

  // Resolve 'any', then lock the concrete staff row (submit order).
  let staffProfileId = payload.staffId;
  if (staffProfileId === 'any') {
    const resolved = await resolveStaffForSlot(ctx, {
      serviceId: payload.serviceId,
      locationId: payload.locationId,
      startAt: payload.startAt,
      addonIds: payload.addonIds,
    });
    if (!resolved) {
      throw new SlotUnavailableError('That time was just taken.');
    }
    staffProfileId = resolved.staffProfileId;
  }
  await lockStaffRow(ctx, staffProfileId);

  const peekedId = await peekedClientId(
    ctx,
    payload.clientId,
    payload.client,
  );
  const addons = await addonSummary(ctx, payload.addonIds ?? []);
  const requiredResources = await requiredResourceIds(
    ctx,
    payload.serviceId,
  );

  let asserted: AssertedSlot;
  try {
    asserted = await assertSlotBookable(ctx, {
      serviceId: payload.serviceId,
      locationId: payload.locationId,
      staffId: staffProfileId,
      startAt: payload.startAt,
      addonIds: payload.addonIds,
      clientId: peekedId,
    });
  } catch (error) {
    if (!(error instanceof SlotUnavailableError) || !payload.isOverride) {
      throw error;
    }
    // Hours-only override path (Ruling 3): insert and let the
    // exclusions decide; a 23P01 is an honest conflict outcome.
    const reason = validateOverrideReason(payload.overrideReason);
    const timezone = await fetchLocationTimezone(ctx, payload.locationId);
    const baseDuration =
      (await staffDurationOverride(ctx, staffProfileId, payload.serviceId)) ??
      service.duration_minutes;
    const occupied = buildOccupiedInterval({
      startAt: payload.startAt,
      durationMinutes: baseDuration,
      addonDurationMinutes: addons.durationMinutes,
      bufferBeforeMinutes: service.buffer_before_minutes,
      bufferAfterMinutes: service.buffer_after_minutes,
    });
    const clientId = await resolveClientId(
      ctx,
      payload.clientId,
      payload.client,
    );
    const policy = await resolvePolicy(ctx);
    const dbNow = await fetchDbNow(ctx);
    let appointmentId: string;
    try {
      appointmentId = await insertAppointmentRow(ctx, {
        locationId: payload.locationId,
        serviceId: payload.serviceId,
        staffProfileId,
        clientId,
        startAt: payload.startAt,
        endAt: occupied.endAt,
        timezone,
        dstAmbiguous: dstAmbiguousAt(payload.startAt, timezone),
        bufferBeforeMinutes: service.buffer_before_minutes,
        bufferAfterMinutes: service.buffer_after_minutes,
        occupiedStartAt: occupied.occupiedStartAt,
        occupiedEndAt: occupied.occupiedEndAt,
        durationMinutes: baseDuration + addons.durationMinutes,
        serviceName: service.name,
        servicePriceMinor: Number(service.price_minor_text),
        addonsTotalMinor: addons.totalMinor,
        status: 'confirmed',
        source: 'admin',
        policyVersionId: policy.id,
        policyAgreementText: policyAgreementText(policy),
        idempotencyKey: payload.idempotencyKey ?? null,
        clientNote: payload.clientNote ?? null,
        internalNote: payload.internalNote ?? null,
        confirmedAt: dbNow,
        isOverride: true,
        overrideReason: reason,
        createdBy: ctx.memberId,
        resourceIds: requiredResources,
      });
    } catch (insertError) {
      if (pgSqlState(insertError) === '23P01') {
        throw occupiedConflict(insertError);
      }
      throw insertError;
    }
    bustAvailabilityCache(ctx.tenantId);
    return {
      appointmentId,
      staffProfileId,
      startAt: payload.startAt,
      endAt: occupied.endAt,
      isOverride: true,
    };
  }

  const clientId = await resolveClientId(
    ctx,
    payload.clientId,
    payload.client,
  );
  const policy = await resolvePolicy(ctx);
  const dbNow = await fetchDbNow(ctx);
  const appointmentId = await insertAppointmentRow(ctx, {
    locationId: payload.locationId,
    serviceId: payload.serviceId,
    staffProfileId: asserted.staffProfileId,
    clientId,
    startAt: asserted.startAt,
    endAt: asserted.endAt,
    timezone: asserted.timezone,
    dstAmbiguous: asserted.dstAmbiguous,
    bufferBeforeMinutes: service.buffer_before_minutes,
    bufferAfterMinutes: service.buffer_after_minutes,
    occupiedStartAt: asserted.occupiedStartAt,
    occupiedEndAt: asserted.occupiedEndAt,
    durationMinutes: asserted.durationMinutes,
    serviceName: service.name,
    servicePriceMinor: Number(service.price_minor_text),
    addonsTotalMinor: addons.totalMinor,
    status: 'confirmed',
    source: 'admin',
    policyVersionId: policy.id,
    policyAgreementText: policyAgreementText(policy),
    idempotencyKey: payload.idempotencyKey ?? null,
    clientNote: payload.clientNote ?? null,
    internalNote: payload.internalNote ?? null,
    confirmedAt: dbNow,
    isOverride: false,
    createdBy: ctx.memberId,
    resourceIds: requiredResources,
  });
  bustAvailabilityCache(ctx.tenantId);
  return {
    appointmentId,
    staffProfileId: asserted.staffProfileId,
    startAt: asserted.startAt,
    endAt: asserted.endAt,
    isOverride: false,
  };
}

// ---------------------------------------------------------------------
// Walk-in (Ruling 10): client at DB now(), straight to in_progress.
// ---------------------------------------------------------------------

export interface CreateWalkInPayload {
  clientId?: string | null;
  client?: ClientLiteInput | null;
  serviceId: string;
  locationId: string;
  staffId: string | 'any';
  addonIds?: string[];
  clientNote?: string | null;
  internalNote?: string | null;
}

export interface CreateWalkInResult {
  appointmentId: string;
  staffProfileId: string;
  startAt: string;
  endAt: string;
}

export async function createWalkIn(
  ctx: TenantContext,
  payload: CreateWalkInPayload,
): Promise<CreateWalkInResult> {
  validateNotes(payload.clientNote, payload.internalNote);
  const service = await loadServiceRow(ctx, payload.serviceId);
  if (service.kind === 'class') {
    throw new BookingError(
      'VALIDATION',
      'Walk-ins apply to appointments, not class sessions.',
    );
  }
  const addons = await addonSummary(ctx, payload.addonIds ?? []);
  const timezone = await fetchLocationTimezone(ctx, payload.locationId);
  const nowISO = await fetchDbNow(ctx);

  let staffProfileId = payload.staffId;
  if (staffProfileId === 'any') {
    const resolved = await resolveStaffForSlot(ctx, {
      serviceId: payload.serviceId,
      locationId: payload.locationId,
      startAt: nowISO,
      addonIds: payload.addonIds,
    });
    if (resolved) {
      staffProfileId = resolved.staffProfileId;
    } else {
      // Deviation (documented): resolveStaffForSlot only matches exact
      // candidate starts, which DB now() almost never is; fall back to
      // the least-positioned bookable staff delivering the service who
      // is free for [now, now+duration) in occupancy.
      const approxEnd = addElapsedMinutes(
        nowISO,
        service.duration_minutes + addons.durationMinutes,
      );
      const rows = (await ctx.db.execute(sql`
        select sp.id::text as id
          from public.staff_services ss
          join public.staff_profiles sp
            on sp.id = ss.staff_profile_id and sp.tenant_id = ss.tenant_id
          join public.members m
            on m.id = sp.member_id and m.tenant_id = ss.tenant_id
         where ss.tenant_id = ${ctx.tenantId}
           and ss.service_id = ${payload.serviceId}
           and ss.is_available and sp.is_bookable
           and m.deactivated_at is null
           and not exists (
             select 1 from public.occupancy o
              where o.tenant_id = ${ctx.tenantId}
                and o.staff_profile_id = sp.id
                and o.occupancy && tstzrange(${nowISO}::timestamptz,
                                               ${approxEnd}::timestamptz, '[)'))
         order by sp.position asc, sp.id asc
         limit 1
      `)) as unknown as Array<{ id: string }>;
      if (!rows[0]) {
        throw new SlotUnavailableError('No staff member is free right now.');
      }
      staffProfileId = rows[0].id;
    }
  } else {
    const assigned = (await ctx.db.execute(sql`
      select 1 as ok
        from public.staff_services
       where tenant_id = ${ctx.tenantId}
         and staff_profile_id = ${staffProfileId}
         and service_id = ${payload.serviceId}
         and is_available
       limit 1
    `)) as unknown as Array<{ ok: number }>;
    if (!assigned[0]) {
      throw new BookingError(
        'VALIDATION',
        'That staff member does not offer this service.',
      );
    }
  }
  await lockStaffRow(ctx, staffProfileId);

  const baseDuration =
    (await staffDurationOverride(ctx, staffProfileId, payload.serviceId)) ??
    service.duration_minutes;
  const occupied = buildOccupiedInterval({
    startAt: nowISO,
    durationMinutes: baseDuration,
    addonDurationMinutes: addons.durationMinutes,
    bufferBeforeMinutes: service.buffer_before_minutes,
    bufferAfterMinutes: service.buffer_after_minutes,
  });

  const clientId = await resolveClientId(
    ctx,
    payload.clientId,
    payload.client,
  );
  const policy = await resolvePolicy(ctx);
  const requiredResources = await requiredResourceIds(
    ctx,
    payload.serviceId,
  );
  let appointmentId: string;
  try {
    appointmentId = await insertAppointmentRow(ctx, {
      locationId: payload.locationId,
      serviceId: payload.serviceId,
      staffProfileId,
      clientId,
      startAt: nowISO,
      endAt: occupied.endAt,
      timezone,
      dstAmbiguous: dstAmbiguousAt(nowISO, timezone),
      bufferBeforeMinutes: service.buffer_before_minutes,
      bufferAfterMinutes: service.buffer_after_minutes,
      occupiedStartAt: occupied.occupiedStartAt,
      occupiedEndAt: occupied.occupiedEndAt,
      durationMinutes: baseDuration + addons.durationMinutes,
      serviceName: service.name,
      servicePriceMinor: Number(service.price_minor_text),
      addonsTotalMinor: addons.totalMinor,
      status: 'in_progress',
      source: 'walk_in',
      policyVersionId: policy.id,
      policyAgreementText: policyAgreementText(policy),
      clientNote: payload.clientNote ?? null,
      internalNote: payload.internalNote ?? null,
      confirmedAt: nowISO,
      checkedInAt: nowISO,
      createdBy: ctx.memberId,
      resourceIds: requiredResources,
    });
  } catch (error) {
    if (pgSqlState(error) === '23P01') {
      throw occupiedConflict(error);
    }
    throw error;
  }
  bustAvailabilityCache(ctx.tenantId);
  return {
    appointmentId,
    staffProfileId,
    startAt: nowISO,
    endAt: occupied.endAt,
  };
}

// ---------------------------------------------------------------------
// Move (copy-variant of rescheduleAppointment with override support).
// Decision: copying rescheduleAppointment's snapshot-copy logic here
// (instead of editing M4's fn) keeps Phase 5 behaviour frozen and adds
// only the hours-override insert path; both share the lock order
// (old appointment, then new staff) and the copy semantics.
// ---------------------------------------------------------------------

export interface MoveAppointmentInput {
  newStartAt: string;
  staffId?: string | 'any';
  overrideReason?: string | null;
}

export type MoveAppointmentResult = {
  outcome: 'rescheduled';
  newAppointmentId: string;
};

interface OldAppointmentRow {
  id: string;
  location_id: string;
  service_id: string;
  staff_profile_id: string;
  client_id: string;
  class_session_id: string | null;
  timezone: string;
  dst_ambiguous: boolean;
  buffer_before_minutes: number;
  buffer_after_minutes: number;
  duration_minutes: number;
  service_name: string;
  service_price_minor_text: string;
  addons_total_minor_text: string;
  status: string;
  source: string;
  policy_version_id: string | null;
  policy_agreement_text: string | null;
  client_note: string | null;
  internal_note: string | null;
  series_id: string | null;
  confirmed_at: string | null;
  is_override: boolean;
  override_reason: string | null;
}

async function lockOldAppointment(
  ctx: TenantContext,
  appointmentId: string,
): Promise<OldAppointmentRow> {
  const rows = (await ctx.db.execute(sql`
    select id::text as id, location_id::text as location_id,
           service_id::text as service_id,
           staff_profile_id::text as staff_profile_id,
           client_id::text as client_id,
           class_session_id::text as class_session_id,
           timezone, dst_ambiguous,
           buffer_before_minutes, buffer_after_minutes, duration_minutes,
           service_name,
           service_price_minor::text as service_price_minor_text,
           addons_total_minor::text as addons_total_minor_text,
           status::text as status, source::text as source,
           policy_version_id::text as policy_version_id,
           policy_agreement::text as policy_agreement_text,
           client_note, internal_note, series_id::text as series_id,
           ${iso('confirmed_at', 'confirmed_at')},
           is_override, override_reason
      from public.appointments
     where id = ${appointmentId} and tenant_id = ${ctx.tenantId}
     for update
  `)) as unknown as OldAppointmentRow[];
  if (!rows[0]) {
    throw new BookingError(
      'NOT_FOUND',
      'Appointment not found in this workspace.',
    );
  }
  return rows[0];
}

async function oldResourceIds(
  ctx: TenantContext,
  appointmentId: string,
): Promise<string[]> {
  const rows = (await ctx.db.execute(sql`
    select resource_id::text as resource_id
      from public.appointment_resources
     where appointment_id = ${appointmentId} and tenant_id = ${ctx.tenantId}
  `)) as unknown as Array<{ resource_id: string }>;
  return rows.map((row) => row.resource_id);
}

export async function moveAppointment(
  ctx: TenantContext,
  appointmentId: string,
  input: MoveAppointmentInput,
): Promise<MoveAppointmentResult> {
  const old = await lockOldAppointment(ctx, appointmentId);
  if (old.class_session_id !== null) {
    throw new BookingError(
      'CONFLICT',
      'Move the class session from the class view.',
    );
  }
  if (old.status !== 'pending' && old.status !== 'confirmed') {
    throw new BookingError(
      'CONFLICT',
      'This appointment can no longer be moved.',
    );
  }

  let staffProfileId = input.staffId ?? old.staff_profile_id;
  if (staffProfileId === 'any') {
    const resolved = await resolveStaffForSlot(ctx, {
      serviceId: old.service_id,
      locationId: old.location_id,
      startAt: input.newStartAt,
    });
    if (!resolved) {
      throw new SlotUnavailableError('That time was just taken.');
    }
    staffProfileId = resolved.staffProfileId;
  }
  await lockStaffRow(ctx, staffProfileId);
  const resourceIds = await oldResourceIds(ctx, old.id);

  let asserted: AssertedSlot | null = null;
  try {
    asserted = await assertSlotBookable(ctx, {
      serviceId: old.service_id,
      locationId: old.location_id,
      staffId: staffProfileId,
      startAt: input.newStartAt,
    });
  } catch (error) {
    if (!(error instanceof SlotUnavailableError) || !input.overrideReason?.trim()) {
      throw error;
    }
    asserted = null;
  }

  const reason = asserted
    ? null
    : validateOverrideReason(input.overrideReason);
  const occupied: OccupiedInterval = asserted
    ? {
        occupiedStartAt: asserted.occupiedStartAt,
        occupiedEndAt: asserted.occupiedEndAt,
        endAt: asserted.endAt,
      }
    : buildOccupiedInterval({
        startAt: input.newStartAt,
        durationMinutes: old.duration_minutes,
        bufferBeforeMinutes: old.buffer_before_minutes,
        bufferAfterMinutes: old.buffer_after_minutes,
      });

  let newAppointmentId: string;
  try {
    newAppointmentId = await insertAppointmentRow(ctx, {
      locationId: old.location_id,
      serviceId: old.service_id,
      staffProfileId,
      clientId: old.client_id,
      startAt: input.newStartAt,
      endAt: occupied.endAt,
      timezone: asserted?.timezone ?? old.timezone,
      dstAmbiguous: asserted
        ? asserted.dstAmbiguous
        : dstAmbiguousAt(input.newStartAt, old.timezone),
      bufferBeforeMinutes: old.buffer_before_minutes,
      bufferAfterMinutes: old.buffer_after_minutes,
      occupiedStartAt: occupied.occupiedStartAt,
      occupiedEndAt: occupied.occupiedEndAt,
      durationMinutes: old.duration_minutes,
      serviceName: old.service_name,
      servicePriceMinor: Number(old.service_price_minor_text),
      addonsTotalMinor: Number(old.addons_total_minor_text),
      status: old.status,
      source: old.source,
      policyVersionId: old.policy_version_id,
      policyAgreementText: old.policy_agreement_text,
      clientNote: old.client_note,
      internalNote: old.internal_note,
      rescheduledFromId: old.id,
      seriesId: old.series_id,
      confirmedAt: old.confirmed_at,
      isOverride: asserted ? old.is_override : true,
      overrideReason: asserted ? old.override_reason : reason,
      resourceIds: [],
    });
  } catch (error) {
    if (pgSqlState(error) === '23P01') {
      throw occupiedConflict(error);
    }
    throw error;
  }
  // Resources were fetched before the assert (M4 order); the helper
  // above inserted with none, so link them now in the same tx.
  for (const resourceId of resourceIds) {
    try {
      await ctx.db.execute(sql`
        insert into public.appointment_resources
          (appointment_id, resource_id, tenant_id)
        values (${newAppointmentId}, ${resourceId}, ${ctx.tenantId})
      `);
    } catch (error) {
      if (pgSqlState(error) === '23P01') {
        throw occupiedConflict(error);
      }
      throw error;
    }
  }
  await ctx.db.execute(sql`
    update public.appointments
       set status = 'rescheduled', rescheduled_to_id = ${newAppointmentId}
     where id = ${old.id} and tenant_id = ${ctx.tenantId}
  `);
  bustAvailabilityCache(ctx.tenantId);
  return { outcome: 'rescheduled', newAppointmentId };
}

// ---------------------------------------------------------------------
// Replace-style add-service / shorten (Ruling 5 + L14)
// ---------------------------------------------------------------------

function addServiceConflict(nextAppointmentId: string | null): BookingError {
  return new BookingError(
    'CONFLICT',
    'That would overlap the next appointment.',
    undefined,
    { nextAppointmentId },
  );
}

export async function addServiceToAppointment(
  ctx: TenantContext,
  appointmentId: string,
  input: { serviceId: string; addonIds?: string[] },
): Promise<{ newAppointmentId: string }> {
  const old = await lockOldAppointment(ctx, appointmentId);
  if (old.class_session_id !== null) {
    throw new BookingError(
      'CONFLICT',
      'Services cannot be added to a class booking.',
    );
  }
  if (old.status !== 'pending' && old.status !== 'confirmed') {
    throw new BookingError(
      'CONFLICT',
      'Only a pending or confirmed appointment can be extended.',
    );
  }
  const added = await loadServiceRow(ctx, input.serviceId);
  if (added.kind === 'class') {
    throw new BookingError(
      'VALIDATION',
      'Choose an appointment service to add.',
    );
  }
  const addons = await addonSummary(ctx, input.addonIds ?? []);
  const addedBase =
    (await staffDurationOverride(ctx, old.staff_profile_id, added.id)) ??
    added.duration_minutes;
  const newDuration =
    old.duration_minutes + addedBase + addons.durationMinutes;
  if (newDuration < 5 || newDuration > 1440) {
    throw new BookingError(
      'VALIDATION',
      'That appointment would be too long.',
    );
  }

  // old.start_at via the occupied anchor: occupied start + bufferBefore
  // is the service start; rebuild it from the frozen buffers instead of
  // trusting a second read. The old start instant is fetched below.
  const startRows = (await ctx.db.execute(sql`
    select ${iso('start_at', 'start_at')}
      from public.appointments
     where id = ${old.id} and tenant_id = ${ctx.tenantId}
     limit 1
  `)) as unknown as Array<{ start_at: string }>;
  const oldStartAt = startRows[0]!.start_at;
  const occupied = buildOccupiedInterval({
    startAt: oldStartAt,
    durationMinutes: newDuration,
    bufferBeforeMinutes: old.buffer_before_minutes,
    bufferAfterMinutes: old.buffer_after_minutes,
  });

  const busy = (await ctx.db.execute(sql`
    select kind, appointment_id, start_at, end_at from (
      select 'appointment' as kind, o.appointment_id::text as appointment_id,
             ${iso('lower(o.occupancy)', 'start_at')},
             ${iso('upper(o.occupancy)', 'end_at')}
        from public.occupancy o
       where o.tenant_id = ${ctx.tenantId}
         and o.staff_profile_id = ${old.staff_profile_id}
         and o.occupancy && tstzrange(${occupied.occupiedStartAt}::timestamptz,
                                        ${occupied.occupiedEndAt}::timestamptz, '[)')
         and o.appointment_id is distinct from ${old.id}
      union all
      select 'block' as kind, null as appointment_id,
             ${iso('b.start_at', 'start_at')}, ${iso('b.end_at', 'end_at')}
        from public.calendar_blocks b
       where b.tenant_id = ${ctx.tenantId}
         and b.staff_profile_id = ${old.staff_profile_id}
         and tstzrange(b.start_at, b.end_at, '[)')
             && tstzrange(${occupied.occupiedStartAt}::timestamptz,
                          ${occupied.occupiedEndAt}::timestamptz, '[)')
      union all
      select 'hold' as kind, null as appointment_id,
             ${iso('lower(h.occupancy)', 'start_at')},
             ${iso('upper(h.occupancy)', 'end_at')}
        from public.slot_holds h
       where h.tenant_id = ${ctx.tenantId}
         and h.staff_profile_id = ${old.staff_profile_id}
         and h.expires_at > now()
         and h.occupancy && tstzrange(${occupied.occupiedStartAt}::timestamptz,
                                        ${occupied.occupiedEndAt}::timestamptz, '[)')
    ) busy
     order by start_at asc
     limit 5
  `)) as unknown as Array<{
    kind: string;
    appointment_id: string | null;
    start_at: string;
    end_at: string;
  }>;
  if (busy.length > 0) {
    throw addServiceConflict(busy[0]!.appointment_id);
  }

  const addedResources = await requiredResourceIds(ctx, added.id);
  if (addedResources.length > 0) {
    const resourceBusy = (await ctx.db.execute(sql`
      select appointment_id::text as appointment_id
        from public.resource_occupancy
       where tenant_id = ${ctx.tenantId}
         and resource_id in (${sql.join(
           addedResources.map((id) => sql`${id}`),
           sql.raw(', '),
         )})
         and occupancy && tstzrange(${occupied.occupiedStartAt}::timestamptz,
                                      ${occupied.occupiedEndAt}::timestamptz, '[)')
         and appointment_id is distinct from ${old.id}
       order by lower(occupancy) asc
       limit 1
    `)) as unknown as Array<{ appointment_id: string }>;
    if (resourceBusy[0]) {
      throw addServiceConflict(resourceBusy[0].appointment_id);
    }
  }

  const resourceIds = [
    ...new Set([
      ...(await oldResourceIds(ctx, old.id)),
      ...addedResources,
    ]),
  ];

  // Mark old rescheduled FIRST so its occupancy frees before the new
  // (encompassing) row inserts; any failure rolls the whole tx back.
  await ctx.db.execute(sql`
    update public.appointments
       set status = 'rescheduled'
     where id = ${old.id} and tenant_id = ${ctx.tenantId}
  `);
  let newAppointmentId: string;
  try {
    newAppointmentId = await insertAppointmentRow(ctx, {
      locationId: old.location_id,
      serviceId: old.service_id,
      staffProfileId: old.staff_profile_id,
      clientId: old.client_id,
      startAt: oldStartAt,
      endAt: occupied.endAt,
      timezone: old.timezone,
      dstAmbiguous: old.dst_ambiguous,
      bufferBeforeMinutes: old.buffer_before_minutes,
      bufferAfterMinutes: old.buffer_after_minutes,
      occupiedStartAt: occupied.occupiedStartAt,
      occupiedEndAt: occupied.occupiedEndAt,
      durationMinutes: newDuration,
      serviceName: old.service_name,
      servicePriceMinor:
        Number(old.service_price_minor_text) +
        Number(added.price_minor_text),
      addonsTotalMinor:
        Number(old.addons_total_minor_text) + addons.totalMinor,
      status: old.status,
      source: old.source,
      policyVersionId: old.policy_version_id,
      policyAgreementText: old.policy_agreement_text,
      clientNote: old.client_note,
      internalNote: old.internal_note,
      rescheduledFromId: old.id,
      seriesId: old.series_id,
      confirmedAt: old.confirmed_at,
      isOverride: old.is_override,
      overrideReason: old.override_reason,
      resourceIds,
    });
  } catch (error) {
    if (pgSqlState(error) === '23P01') {
      throw addServiceConflict(null);
    }
    throw error;
  }
  await ctx.db.execute(sql`
    update public.appointments
       set rescheduled_to_id = ${newAppointmentId}
     where id = ${old.id} and tenant_id = ${ctx.tenantId}
  `);
  bustAvailabilityCache(ctx.tenantId);
  return { newAppointmentId };
}

export async function shortenAppointment(
  ctx: TenantContext,
  appointmentId: string,
  input: { newEndAt: string; reason?: string | null },
): Promise<{ newAppointmentId: string }> {
  void input.reason;
  const old = await lockOldAppointment(ctx, appointmentId);
  if (old.class_session_id !== null) {
    throw new BookingError(
      'CONFLICT',
      'Class appointments are shortened from the class view.',
    );
  }
  if (old.status !== 'pending' && old.status !== 'confirmed') {
    throw new BookingError(
      'CONFLICT',
      'Only a pending or confirmed appointment can be shortened.',
    );
  }
  const startRows = (await ctx.db.execute(sql`
    select ${iso('start_at', 'start_at')}, ${iso('end_at', 'end_at')}
      from public.appointments
     where id = ${old.id} and tenant_id = ${ctx.tenantId}
     limit 1
  `)) as unknown as Array<{ start_at: string; end_at: string }>;
  const oldStartAt = startRows[0]!.start_at;
  const oldEndAt = startRows[0]!.end_at;
  const newEnd = mustInstant(input.newEndAt, 'Enter a valid end time');
  const startNs = Temporal.Instant.from(oldStartAt).epochNanoseconds;
  const oldEndNs = Temporal.Instant.from(oldEndAt).epochNanoseconds;
  if (newEnd.epochNanoseconds >= oldEndNs) {
    throw new BookingError(
      'VALIDATION',
      'Choose an end time before the current end.',
    );
  }
  const newDuration = elapsedMinutes(oldStartAt, newEnd.toString());
  if (
    newEnd.epochNanoseconds <= startNs ||
    newDuration < 5 ||
    newDuration >= old.duration_minutes
  ) {
    throw new BookingError(
      'VALIDATION',
      'The shortened appointment must be at least 5 minutes.',
    );
  }
  const occupied = buildOccupiedInterval({
    startAt: oldStartAt,
    durationMinutes: newDuration,
    bufferBeforeMinutes: old.buffer_before_minutes,
    bufferAfterMinutes: old.buffer_after_minutes,
  });
  const resourceIds = await oldResourceIds(ctx, old.id);

  await ctx.db.execute(sql`
    update public.appointments
       set status = 'rescheduled'
     where id = ${old.id} and tenant_id = ${ctx.tenantId}
  `);
  const newAppointmentId = await insertAppointmentRow(ctx, {
    locationId: old.location_id,
    serviceId: old.service_id,
    staffProfileId: old.staff_profile_id,
    clientId: old.client_id,
    startAt: oldStartAt,
    endAt: newEnd.toString(),
    timezone: old.timezone,
    dstAmbiguous: old.dst_ambiguous,
    bufferBeforeMinutes: old.buffer_before_minutes,
    bufferAfterMinutes: old.buffer_after_minutes,
    occupiedStartAt: occupied.occupiedStartAt,
    occupiedEndAt: occupied.occupiedEndAt,
    durationMinutes: newDuration,
    serviceName: old.service_name,
    servicePriceMinor: Number(old.service_price_minor_text),
    addonsTotalMinor: Number(old.addons_total_minor_text),
    status: old.status,
    source: old.source,
    policyVersionId: old.policy_version_id,
    policyAgreementText: old.policy_agreement_text,
    clientNote: old.client_note,
    internalNote: old.internal_note,
    rescheduledFromId: old.id,
    seriesId: old.series_id,
    confirmedAt: old.confirmed_at,
    isOverride: old.is_override,
    overrideReason: old.override_reason,
    resourceIds,
  });
  await ctx.db.execute(sql`
    update public.appointments
       set rescheduled_to_id = ${newAppointmentId}
     where id = ${old.id} and tenant_id = ${ctx.tenantId}
  `);
  bustAvailabilityCache(ctx.tenantId);
  return { newAppointmentId };
}

export async function setAppointmentNotes(
  ctx: TenantContext,
  appointmentId: string,
  input: {
    clientNote?: string | null;
    internalNote?: string | null;
  },
): Promise<{ appointmentId: string }> {
  validateNotes(input.clientNote, input.internalNote);
  const exists = (await ctx.db.execute(sql`
    select id::text as id
      from public.appointments
     where id = ${appointmentId} and tenant_id = ${ctx.tenantId}
     limit 1
  `)) as unknown as Array<{ id: string }>;
  if (!exists[0]) {
    throw new BookingError(
      'NOT_FOUND',
      'Appointment not found in this workspace.',
    );
  }
  const sets: SQL[] = [];
  if (input.clientNote !== undefined) {
    sets.push(sql`client_note = ${input.clientNote}`);
  }
  if (input.internalNote !== undefined) {
    sets.push(sql`internal_note = ${input.internalNote}`);
  }
  if (sets.length > 0) {
    await ctx.db.execute(sql`
      update public.appointments
         set ${sql.join(sets, sql.raw(', '))}
       where id = ${appointmentId} and tenant_id = ${ctx.tenantId}
    `);
  }
  return { appointmentId };
}

// ---------------------------------------------------------------------
// Series (Ruling 2): shared series_id, validate-all-first.
// ---------------------------------------------------------------------

export interface SeriesConflictEntry {
  date: string;
  startAt: string;
  reason: string;
}

export class SeriesConflictError extends Error {
  readonly code = 'SERIES_CONFLICT' as const;
  readonly conflicts: SeriesConflictEntry[];

  constructor(conflicts: SeriesConflictEntry[]) {
    super('Some dates in this series are taken.');
    this.name = 'SeriesConflictError';
    this.conflicts = conflicts;
  }
}

export interface CreateSeriesPayload {
  clientId?: string | null;
  client?: ClientLiteInput | null;
  serviceId: string;
  locationId: string;
  staffId: string | 'any';
  firstStartAt: string;
  everyWeeks: number;
  count: number;
  addonIds?: string[];
  clientNote?: string | null;
  internalNote?: string | null;
  bookAvailableOnly?: boolean;
  overrideReason?: string | null;
  // Accepted for composer symmetry; series rows carry no idempotency
  // key column of their own, so a retry is a new series attempt.
  idempotencyKey?: string | null;
}

export interface CreateSeriesResult {
  seriesId: string;
  created: Array<{ appointmentId: string; startAt: string }>;
  skipped: SeriesConflictEntry[];
}

interface SeriesPlan {
  startAt: string;
  staffProfileId: string;
  asserted: AssertedSlot | null;
  manualEndAt: string | null;
  manualOccupied: OccupiedInterval | null;
  manualDuration: number;
}

export async function createSeries(
  ctx: TenantContext,
  payload: CreateSeriesPayload,
): Promise<CreateSeriesResult> {
  validateNotes(payload.clientNote, payload.internalNote);
  if (
    !Number.isInteger(payload.everyWeeks) ||
    payload.everyWeeks < 1 ||
    payload.everyWeeks > 52
  ) {
    throw new BookingError(
      'VALIDATION',
      'Choose a repeat of 1 to 52 weeks.',
    );
  }
  if (
    !Number.isInteger(payload.count) ||
    payload.count < 2 ||
    payload.count > 52
  ) {
    throw new BookingError(
      'VALIDATION',
      'Choose between 2 and 52 appointments.',
    );
  }
  const service = await loadServiceRow(ctx, payload.serviceId);
  if (service.kind === 'class') {
    throw new BookingError(
      'VALIDATION',
      'Series apply to appointments, not class sessions.',
    );
  }
  const timezone = await fetchLocationTimezone(ctx, payload.locationId);
  const addons = await addonSummary(ctx, payload.addonIds ?? []);
  const peekedId = await peekedClientId(ctx, payload.clientId, payload.client);

  const first = mustInstant(
    payload.firstStartAt,
    'Enter a valid date and time',
  );
  const firstZoned = first.toZonedDateTimeISO(timezone);

  if (payload.staffId !== 'any') {
    await lockStaffRow(ctx, payload.staffId);
  }

  // Phase 1: assert every occurrence (no writes except row locks).
  const plans: SeriesPlan[] = [];
  const conflicts: SeriesConflictEntry[] = [];
  for (let k = 0; k < payload.count; k += 1) {
    const occZoned = firstZoned.add({
      weeks: payload.everyWeeks * k,
    });
    const occStartAt = occZoned.toInstant().toString();
    const localDate = occZoned.toPlainDate().toString();

    let staffProfileId = payload.staffId;
    if (staffProfileId === 'any') {
      const resolved = await resolveStaffForSlot(ctx, {
        serviceId: payload.serviceId,
        locationId: payload.locationId,
        startAt: occStartAt,
        addonIds: payload.addonIds,
      });
      if (!resolved) {
        conflicts.push({
          date: localDate,
          startAt: occStartAt,
          reason: 'That time was just taken.',
        });
        continue;
      }
      staffProfileId = resolved.staffProfileId;
      await lockStaffRow(ctx, staffProfileId);
    }

    try {
      const asserted = await assertSlotBookable(ctx, {
        serviceId: payload.serviceId,
        locationId: payload.locationId,
        staffId: staffProfileId,
        startAt: occStartAt,
        addonIds: payload.addonIds,
        clientId: peekedId,
      });
      plans.push({
        startAt: occStartAt,
        staffProfileId,
        asserted,
        manualEndAt: null,
        manualOccupied: null,
        manualDuration: asserted.durationMinutes,
      });
    } catch (error) {
      if (!(error instanceof SlotUnavailableError)) {
        throw error;
      }
      if (payload.overrideReason?.trim()) {
        const baseDuration =
          (await staffDurationOverride(
            ctx,
            staffProfileId,
            payload.serviceId,
          )) ?? service.duration_minutes;
        const occupied = buildOccupiedInterval({
          startAt: occStartAt,
          durationMinutes: baseDuration,
          addonDurationMinutes: addons.durationMinutes,
          bufferBeforeMinutes: service.buffer_before_minutes,
          bufferAfterMinutes: service.buffer_after_minutes,
        });
        plans.push({
          startAt: occStartAt,
          staffProfileId,
          asserted: null,
          manualEndAt: occupied.endAt,
          manualOccupied: occupied,
          manualDuration: baseDuration + addons.durationMinutes,
        });
      } else {
        conflicts.push({
          date: localDate,
          startAt: occStartAt,
          reason: 'That time was just taken.',
        });
      }
    }
  }

  if (conflicts.length > 0 && !payload.bookAvailableOnly) {
    throw new SeriesConflictError(conflicts);
  }

  // Phase 2: insert the validated subset under one series_id.
  const clientId = await resolveClientId(
    ctx,
    payload.clientId,
    payload.client,
  );
  const policy = await resolvePolicy(ctx);
  const dbNow = await fetchDbNow(ctx);
  const requiredResources = await requiredResourceIds(
    ctx,
    payload.serviceId,
  );
  const seriesId = randomUUID();
  const created: CreateSeriesResult['created'] = [];
  for (const plan of plans) {
    const isOverride = plan.asserted === null;
    let appointmentId: string;
    try {
      appointmentId = await insertAppointmentRow(ctx, {
        locationId: payload.locationId,
        serviceId: payload.serviceId,
        staffProfileId: plan.staffProfileId,
        clientId,
        startAt: plan.startAt,
        endAt: plan.asserted?.endAt ?? plan.manualEndAt!,
        timezone,
        dstAmbiguous: plan.asserted
          ? plan.asserted.dstAmbiguous
          : dstAmbiguousAt(plan.startAt, timezone),
        bufferBeforeMinutes: service.buffer_before_minutes,
        bufferAfterMinutes: service.buffer_after_minutes,
        occupiedStartAt:
          plan.asserted?.occupiedStartAt ??
          plan.manualOccupied!.occupiedStartAt,
        occupiedEndAt:
          plan.asserted?.occupiedEndAt ??
          plan.manualOccupied!.occupiedEndAt,
        durationMinutes: plan.asserted
          ? plan.asserted.durationMinutes
          : plan.manualDuration,
        serviceName: service.name,
        servicePriceMinor: Number(service.price_minor_text),
        addonsTotalMinor: addons.totalMinor,
        status: 'confirmed',
        source: 'admin',
        policyVersionId: policy.id,
        policyAgreementText: policyAgreementText(policy),
        clientNote: payload.clientNote ?? null,
        internalNote: payload.internalNote ?? null,
        seriesId,
        confirmedAt: dbNow,
        isOverride,
        overrideReason: isOverride
          ? validateOverrideReason(payload.overrideReason)
          : null,
        createdBy: ctx.memberId,
        resourceIds: requiredResources,
      });
    } catch (error) {
      if (pgSqlState(error) === '23P01') {
        throw occupiedConflict(error);
      }
      throw error;
    }
    created.push({ appointmentId, startAt: plan.startAt });
  }
  bustAvailabilityCache(ctx.tenantId);
  return { seriesId, created, skipped: conflicts };
}

export async function cancelSeriesFuture(
  ctx: TenantContext,
  seriesId: string,
): Promise<{ cancelled: number }> {
  const rows = (await ctx.db.execute(sql`
    select id::text as id
      from public.appointments
     where tenant_id = ${ctx.tenantId}
       and series_id = ${seriesId}
       and status in ('pending', 'confirmed')
       and start_at > now()
     order by start_at asc
  `)) as unknown as Array<{ id: string }>;
  let cancelled = 0;
  for (const row of rows) {
    await transitionAppointment(ctx, {
      appointmentId: row.id,
      to: 'cancelled',
      actor: {
        kind: 'member',
        memberId: ctx.memberId ?? null,
        role: ctx.role ?? null,
      },
      reason: 'Series cancelled',
    });
    cancelled += 1;
  }
  return { cancelled };
}

// ---------------------------------------------------------------------
// Class sessions (Ruling 4)
// ---------------------------------------------------------------------

export async function createClassSession(
  ctx: TenantContext,
  input: {
    serviceId: string;
    staffProfileId: string;
    locationId: string;
    startAt: string;
    endAt: string;
    capacity: number;
  },
): Promise<{ classSessionId: string }> {
  if (
    !Number.isInteger(input.capacity) ||
    input.capacity < 1 ||
    input.capacity > 200
  ) {
    throw new BookingError(
      'VALIDATION',
      'Capacity must be between 1 and 200.',
    );
  }
  const start = mustInstant(input.startAt, 'Enter a valid start time');
  const end = mustInstant(input.endAt, 'Enter a valid end time');
  if (end.epochNanoseconds <= start.epochNanoseconds) {
    throw new BookingError(
      'VALIDATION',
      'End must be after the start.',
    );
  }
  const service = await loadServiceRow(ctx, input.serviceId);
  if (service.kind !== 'class') {
    throw new BookingError(
      'VALIDATION',
      'Choose a class service for a class session.',
    );
  }
  const delivers = (await ctx.db.execute(sql`
    select 1 as ok
      from public.staff_services
     where tenant_id = ${ctx.tenantId}
       and staff_profile_id = ${input.staffProfileId}
       and service_id = ${input.serviceId}
       and is_available
     limit 1
  `)) as unknown as Array<{ ok: number }>;
  if (!delivers[0]) {
    throw new BookingError(
      'CONFLICT',
      'That staff member does not deliver this class.',
    );
  }
  const timezone = await fetchLocationTimezone(ctx, input.locationId);
  const rows = (await ctx.db.execute(sql`
    insert into public.class_sessions
      (tenant_id, service_id, staff_profile_id, location_id,
       start_at, end_at, timezone, capacity, status)
    values (${ctx.tenantId}, ${input.serviceId}, ${input.staffProfileId},
            ${input.locationId}, ${input.startAt}, ${input.endAt},
            ${timezone}, ${input.capacity}, 'confirmed')
    returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  if (!rows[0]) {
    throw new Error('createClassSession: insert returned no row');
  }
  return { classSessionId: rows[0].id };
}

export async function cancelClassSession(
  ctx: TenantContext,
  input: { classSessionId: string; reason: string },
): Promise<{ cancelled: number }> {
  const reason = validateOverrideReason(input.reason);
  if (reason.length > 500) {
    throw new BookingError('VALIDATION', 'Reason is too long');
  }
  const sessionRows = (await ctx.db.execute(sql`
    select id::text as id
      from public.class_sessions
     where id = ${input.classSessionId} and tenant_id = ${ctx.tenantId}
     for update
  `)) as unknown as Array<{ id: string }>;
  if (!sessionRows[0]) {
    throw new BookingError(
      'NOT_FOUND',
      'Class session not found in this workspace.',
    );
  }
  const attendeeRows = (await ctx.db.execute(sql`
    select appointment_id::text as appointment_id
      from public.class_attendees
     where class_session_id = ${input.classSessionId}
       and tenant_id = ${ctx.tenantId}
       and status in ('booked', 'attended')
     order by appointment_id asc
  `)) as unknown as Array<{ appointment_id: string }>;

  let cancelled = 0;
  for (const row of attendeeRows) {
    await transitionAppointment(ctx, {
      appointmentId: row.appointment_id,
      to: 'cancelled',
      actor: {
        kind: 'member',
        memberId: ctx.memberId ?? null,
        role: ctx.role ?? null,
      },
      reason,
    });
    cancelled += 1;
  }
  await ctx.db.execute(sql`
    update public.class_attendees
       set status = 'cancelled'
     where class_session_id = ${input.classSessionId}
       and tenant_id = ${ctx.tenantId}
       and status <> 'cancelled'
  `);
  // Direct update: the transition guard (0025) attaches to appointments
  // only; 0026's occupancy sync frees the staff block on status change.
  await ctx.db.execute(sql`
    update public.class_sessions
       set status = 'cancelled'
     where id = ${input.classSessionId} and tenant_id = ${ctx.tenantId}
  `);
  bustAvailabilityCache(ctx.tenantId);
  return { cancelled };
}

// ---------------------------------------------------------------------
// Personal calendar blocks (CAP-SCH-10)
// ---------------------------------------------------------------------

export async function createCalendarBlock(
  ctx: TenantContext,
  input: {
    staffProfileId: string;
    locationId?: string | null;
    startAt: string;
    endAt: string;
    title?: string | null;
    note?: string | null;
  },
): Promise<{ blockId: string }> {
  const start = mustInstant(input.startAt, 'Enter a valid start time');
  const end = mustInstant(input.endAt, 'Enter a valid end time');
  if (end.epochNanoseconds <= start.epochNanoseconds) {
    throw new BookingError('VALIDATION', 'End must be after the start.');
  }
  const title = input.title?.trim() ? input.title.trim() : 'Blocked';
  const rows = (await ctx.db.execute(sql`
    insert into public.calendar_blocks
      (tenant_id, staff_profile_id, location_id, start_at, end_at,
       title, note, created_by)
    values (${ctx.tenantId}, ${input.staffProfileId},
            ${input.locationId ?? null}, ${input.startAt}, ${input.endAt},
            ${title}, ${input.note ?? null}, ${ctx.memberId})
    returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  if (!rows[0]) {
    throw new Error('createCalendarBlock: insert returned no row');
  }
  return { blockId: rows[0].id };
}

export async function deleteCalendarBlock(
  ctx: TenantContext,
  blockId: string,
): Promise<{ blockId: string }> {
  const rows = (await ctx.db.execute(sql`
    delete from public.calendar_blocks
     where id = ${blockId} and tenant_id = ${ctx.tenantId}
    returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  if (!rows[0]) {
    throw new BookingError(
      'NOT_FOUND',
      'That block was not found in this workspace.',
    );
  }
  return { blockId };
}
