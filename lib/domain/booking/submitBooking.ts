import { createHash } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import {
  assertSlotBookable,
  bustAvailabilityCache,
  resolveStaffForSlot,
  SlotUnavailableError,
} from '@/lib/domain/scheduling/availability';
import { ensureClient, peekClient } from './clients';
import type { BookingContext } from './context';
import { asTenantContext } from './context';
import { BookingError, pgErrorMessage, pgSqlState } from './errors';

// The booking transaction (workflow §6.4, Ruling 3/6/9/11): idempotent
// replay → guest/deposit gates (no writes) → staff row lock → assert →
// class capacity pre-check under the session lock (no writes) → client
// dedupe → policy resolve-or-create → appointment (trigger-maintained
// occupied cols) → class attendee → required resources → delete the
// matching hold. Early OUTCOME returns happen before any write, so the
// caller's transaction commits nothing for them. THROWN errors roll the
// whole transaction back: SlotUnavailableError (assert or 'any'
// resolution) and raw PG 23P01/23505 from the inserts propagate as-is
// for M5 to map — a BookingError CLASS_FULL from the capacity trigger
// is also a throw and is only safe as the transaction's final act.

export interface SubmitBookingPayload {
  serviceId: string;
  locationId: string;
  staffId: string | 'any';
  startAt: string;
  addonIds?: string[];
  firstName: string;
  email: string;
  phone: string;
  note?: string | null;
  idempotencyKey: string;
  sessionKey?: string;
  classSessionId?: string | null;
  // Refusals (guest-booking off, deposit required) apply only to the
  // public path; the admin path books through regardless (front desk
  // collects any deposit at the visit). Default 'public'.
  source?: 'public' | 'admin';
}

export type SubmitResult =
  | {
      outcome: 'confirmed';
      appointmentId: string;
      staffProfileId: string;
      startAt: string;
      endAt: string;
      timezone: string;
      dstAmbiguous: boolean;
    }
  | { outcome: 'payment_required' }
  | { outcome: 'class_full' }
  | { outcome: 'guest_booking_disabled' };

// timestamptz → ISO instant text. `expr` is only ever an internal column
// literal ('start_at', 'now()', …) from this file, never caller input.
function iso(expr: string, alias: string): SQL {
  return sql.raw(
    `to_char(${expr} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as ${alias}`,
  );
}

interface ServiceRow {
  id: string;
  kind: string;
  name: string;
  price_minor_text: string;
  buffer_before_minutes: number;
  buffer_after_minutes: number;
  deposit_mode: string;
}

interface PolicyRow {
  id: string;
  terms_hash: string;
  version: number;
  free_cancellation_hours: number;
  db_now: string;
}

// Ruling 6 auto-v1 terms: 0013's DDL defaults fix the hours/limits but
// the fee checks forbid the 'percent' default without a value and
// terms_text has no default at all. Phase 5 charges no fee yet (Ruling
// 4), so both fee types are 'none' and the text states exactly that;
// settings authors real terms in the Phase 8 policy engine.
const DEFAULT_POLICY_TERMS_TEXT =
  'Free cancellation until 24 hours before the appointment. ' +
  'No cancellation fee is charged at this time.';

async function loadService(
  ctx: BookingContext,
  serviceId: string,
): Promise<ServiceRow> {
  const rows = (await ctx.db.execute(sql`
    select id::text as id, kind::text as kind, name,
           price_minor::text as price_minor_text,
           buffer_before_minutes, buffer_after_minutes,
           deposit_mode::text as deposit_mode
      from public.services
     where id = ${serviceId} and tenant_id = ${ctx.tenantId}
     limit 1
  `)) as unknown as ServiceRow[];
  const row = rows[0];
  if (!row) {
    throw new BookingError('NOT_FOUND', 'Service not found in this workspace.');
  }
  return row;
}

async function addonTotalMinor(
  ctx: BookingContext,
  addonIds: readonly string[],
): Promise<number> {
  const distinct = [...new Set(addonIds)];
  if (distinct.length === 0) {
    return 0;
  }
  const rows = (await ctx.db.execute(sql`
    select count(*)::int as n,
           coalesce(sum(price_minor), 0)::text as total_text
      from public.addons
     where tenant_id = ${ctx.tenantId}
       and archived_at is null
       and id in (${sql.join(
         distinct.map((id) => sql`${id}`),
         sql.raw(', '),
       )})
  `)) as unknown as Array<{ n: number; total_text: string }>;
  if (rows[0]?.n !== distinct.length) {
    throw new BookingError('VALIDATION', 'Choose addons from the list');
  }
  return Number(rows[0].total_text);
}

async function requiredResourceIds(
  ctx: BookingContext,
  serviceId: string,
): Promise<string[]> {
  const rows = (await ctx.db.execute(sql`
    select resource_id::text as resource_id
      from public.service_resources
     where service_id = ${serviceId} and requirement = 'required'
  `)) as unknown as Array<{ resource_id: string }>;
  return rows.map((row) => row.resource_id);
}

async function selectEffectivePolicy(
  ctx: BookingContext,
): Promise<PolicyRow | null> {
  const rows = (await ctx.db.execute(sql`
    select id::text as id, terms_hash, version, free_cancellation_hours,
           ${iso('now()', 'db_now')}
      from public.cancellation_policies
     where tenant_id = ${ctx.tenantId} and effective_from <= now()
     order by version desc
     limit 1
  `)) as unknown as PolicyRow[];
  return rows[0] ?? null;
}

async function resolvePolicy(ctx: BookingContext): Promise<PolicyRow> {
  const existing = await selectEffectivePolicy(ctx);
  if (existing) {
    return existing;
  }
  const termsHash = createHash('sha256')
    .update(DEFAULT_POLICY_TERMS_TEXT)
    .digest('hex');
  const inserted = (await ctx.db.execute(sql`
    insert into public.cancellation_policies
      (tenant_id, version, terms_text, terms_hash, late_fee_type, no_show_fee_type)
    values (${ctx.tenantId}, 1, ${DEFAULT_POLICY_TERMS_TEXT}, ${termsHash},
            'none', 'none')
    on conflict (tenant_id, version) do nothing
    returning id::text as id, terms_hash, version, free_cancellation_hours,
              ${iso('now()', 'db_now')}
  `)) as unknown as PolicyRow[];
  if (inserted[0]) {
    return inserted[0];
  }
  // Lost the v1 race: the winner's row is committed and now visible.
  const raced = await selectEffectivePolicy(ctx);
  if (raced) {
    return raced;
  }
  // shortcut: a tenant whose only policies are future-dated has no
  // effective terms to snapshot; upgrade when scheduled policies land.
  throw new BookingError(
    'CONFLICT',
    'No cancellation policy is in effect for this workspace yet.',
  );
}

export async function submitBooking(
  ctx: BookingContext,
  payload: SubmitBookingPayload,
): Promise<SubmitResult> {
  if (!payload.idempotencyKey?.trim()) {
    throw new BookingError('VALIDATION', 'An idempotency key is required.');
  }
  const source = payload.source ?? 'public';
  const tenantCtx = asTenantContext(ctx);

  // (0) Idempotent replay: the same key returns the SAME appointment,
  // before any gate below can refuse a retry.
  const replayed = (await ctx.db.execute(sql`
    select id::text as id, staff_profile_id::text as staff_profile_id,
           ${iso('start_at', 'start_at')}, ${iso('end_at', 'end_at')},
           timezone, dst_ambiguous
      from public.appointments
     where tenant_id = ${ctx.tenantId}
       and idempotency_key = ${payload.idempotencyKey}
     limit 1
  `)) as unknown as Array<{
    id: string;
    staff_profile_id: string;
    start_at: string;
    end_at: string;
    timezone: string;
    dst_ambiguous: boolean;
  }>;
  if (replayed[0]) {
    const row = replayed[0];
    return {
      outcome: 'confirmed',
      appointmentId: row.id,
      staffProfileId: row.staff_profile_id,
      startAt: row.start_at,
      endAt: row.end_at,
      timezone: row.timezone,
      dstAmbiguous: row.dst_ambiguous,
    };
  }

  // (1) Guest-booking gate (public path only; no writes yet).
  const tenantRows = (await ctx.db.execute(sql`
    select allow_guest_booking
      from public.tenants
     where id = ${ctx.tenantId}
     limit 1
  `)) as unknown as Array<{ allow_guest_booking: boolean }>;
  if (!tenantRows[0]) {
    throw new BookingError('NOT_FOUND', 'Workspace not found.');
  }
  if (source === 'public' && !tenantRows[0].allow_guest_booking) {
    return { outcome: 'guest_booking_disabled' };
  }

  // (2) Service snapshot + deposit gate (public path only, before any
  // client row exists — Ruling 3: no appointment, no charge attempt).
  const service = await loadService(ctx, payload.serviceId);
  if (service.kind === 'class' && !payload.classSessionId) {
    throw new BookingError(
      'VALIDATION',
      'A class session is required to book a class.',
    );
  }
  if (source === 'public' && service.deposit_mode !== 'none') {
    return { outcome: 'payment_required' };
  }
  const addonsTotal = await addonTotalMinor(ctx, payload.addonIds ?? []);
  const requiredResources = await requiredResourceIds(ctx, payload.serviceId);

  // (3) Resolve 'any' server-side, then lock the concrete staff row so
  // competing submits for this person serialise before the assert.
  let staffProfileId = payload.staffId;
  if (staffProfileId === 'any') {
    const resolved = await resolveStaffForSlot(tenantCtx, {
      serviceId: payload.serviceId,
      locationId: payload.locationId,
      startAt: payload.startAt,
      addonIds: payload.addonIds,
      sessionKey: payload.sessionKey,
    });
    if (!resolved) {
      throw new SlotUnavailableError('That time was just taken.');
    }
    staffProfileId = resolved.staffProfileId;
  }
  const staffRows = (await ctx.db.execute(sql`
    select id::text as id
      from public.staff_profiles
     where id = ${staffProfileId} and tenant_id = ${ctx.tenantId}
     for update
  `)) as unknown as Array<{ id: string }>;
  if (!staffRows[0]) {
    throw new BookingError(
      'NOT_FOUND',
      'Staff member not found in this workspace.',
    );
  }

  // (4)+(5) Peek (per-client limit input + blocked refusal), then assert
  // the concrete slot — the only bookability gate before insert.
  const peeked = await peekClient(ctx, {
    email: payload.email,
    phone: payload.phone,
  });
  if (peeked?.isBlocked) {
    throw new BookingError(
      'CONFLICT',
      'This client can no longer book online.',
    );
  }
  // Class capacity pre-check BEFORE the assert: a full session is
  // filtered out of availability candidates, so asserting first would
  // throw SLOT_TAKEN instead of the honest class_full outcome. Lock the
  // SESSION row before counting so two racing submits cannot both pass.
  // The capacity trigger (0026) remains the backstop at the insert.
  if (payload.classSessionId) {
    const sessionRows = (await ctx.db.execute(sql`
      select capacity
        from public.class_sessions
       where id = ${payload.classSessionId} and tenant_id = ${ctx.tenantId}
       for update
    `)) as unknown as Array<{ capacity: number }>;
    if (!sessionRows[0]) {
      throw new BookingError(
        'NOT_FOUND',
        'Class session not found in this workspace.',
      );
    }
    const takenRows = (await ctx.db.execute(sql`
      select count(*)::int as n
        from public.class_attendees
       where class_session_id = ${payload.classSessionId}
         and tenant_id = ${ctx.tenantId}
         and status <> 'cancelled'
    `)) as unknown as Array<{ n: number }>;
    if ((takenRows[0]?.n ?? 0) >= sessionRows[0].capacity) {
      return { outcome: 'class_full' };
    }
  }

  const asserted = await assertSlotBookable(tenantCtx, {
    serviceId: payload.serviceId,
    locationId: payload.locationId,
    staffId: staffProfileId,
    startAt: payload.startAt,
    addonIds: payload.addonIds,
    sessionKey: payload.sessionKey,
    clientId: peeked?.id,
  });

  // (6) Dedupe client under its row lock (blocked matches refuse here too).
  const client = await ensureClient(ctx, {
    firstName: payload.firstName,
    email: payload.email,
    phone: payload.phone,
  });

  // (7) Policy version in force now, snapshotted onto the appointment.
  const policy = await resolvePolicy(ctx);
  const agreement = JSON.stringify({
    policyVersionId: policy.id,
    termsHash: policy.terms_hash,
    acceptedAt: policy.db_now,
  });

  // (8) Insert. Occupied cols are recomputed by the 0025 BEFORE trigger
  // from start/end/buffers; the asserted values are passed so the row is
  // correct even before that trigger runs. A 23P01 here (exclusion race)
  // or a 23505 (same-key concurrent submit) propagates raw — the caller's
  // transaction rolls back and M5 maps/retries.
  const inserted = (await ctx.db.execute(sql`
    insert into public.appointments (
      tenant_id, location_id, service_id, staff_profile_id, client_id,
      class_session_id, start_at, end_at, timezone,
      buffer_before_minutes, buffer_after_minutes,
      occupied_start_at, occupied_end_at,
      duration_minutes, service_name, service_price_minor, addons_total_minor,
      status, source, policy_version_id, policy_agreement,
      idempotency_key, client_note
    )
    values (
      ${ctx.tenantId}, ${payload.locationId}, ${payload.serviceId},
      ${staffProfileId}, ${client.id}, ${payload.classSessionId ?? null},
      ${asserted.startAt}, ${asserted.endAt}, ${asserted.timezone},
      ${service.buffer_before_minutes}, ${service.buffer_after_minutes},
      ${asserted.occupiedStartAt}, ${asserted.occupiedEndAt},
      ${asserted.durationMinutes}, ${service.name},
      ${Number(service.price_minor_text)}, ${addonsTotal},
      'confirmed', ${source}, ${policy.id}, ${agreement}::jsonb,
      ${payload.idempotencyKey}, ${payload.note ?? null}
    )
    returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  const appointmentId = inserted[0]?.id;
  if (!appointmentId) {
    throw new Error('submitBooking: appointment insert returned no row');
  }

  // (9) Class seat. Errors here abort the transaction in PG, so mapping
  // them to BookingError is only safe because the throw ends the tx:
  // the appointment insert above rolls back with it.
  if (payload.classSessionId) {
    try {
      await ctx.db.execute(sql`
        insert into public.class_attendees
          (tenant_id, class_session_id, appointment_id, client_id, status)
        values (${ctx.tenantId}, ${payload.classSessionId},
                ${appointmentId}, ${client.id}, 'booked')
      `);
    } catch (error) {
      const state = pgSqlState(error);
      if (
        state === '23514' &&
        pgErrorMessage(error).includes('class session is full')
      ) {
        throw new BookingError('CLASS_FULL', 'That class is now full.');
      }
      if (state === '23505') {
        throw new BookingError(
          'CONFLICT',
          'This client is already booked into this class.',
        );
      }
      throw error;
    }
  }

  // (10) Required resources only — optional resources never occupy.
  for (const resourceId of requiredResources) {
    await ctx.db.execute(sql`
      insert into public.appointment_resources
        (appointment_id, resource_id, tenant_id)
      values (${appointmentId}, ${resourceId}, ${ctx.tenantId})
    `);
  }

  // (11) Consume the matching hold (same staff + session + occupied
  // range) that made this slot the customer's during checkout.
  if (payload.sessionKey) {
    await ctx.db.execute(sql`
      delete from public.slot_holds
       where tenant_id = ${ctx.tenantId}
         and staff_profile_id = ${staffProfileId}
         and session_key = ${payload.sessionKey}
         and occupancy = tstzrange(${asserted.occupiedStartAt}::timestamptz,
                                   ${asserted.occupiedEndAt}::timestamptz, '[)')
    `);
  }

  // (12) Availability changed for this tenant+service.
  bustAvailabilityCache(ctx.tenantId);
  return {
    outcome: 'confirmed',
    appointmentId,
    staffProfileId,
    startAt: asserted.startAt,
    endAt: asserted.endAt,
    timezone: asserted.timezone,
    dstAmbiguous: asserted.dstAmbiguous,
  };
}
