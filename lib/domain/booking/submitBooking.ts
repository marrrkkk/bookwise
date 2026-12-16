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
import { emitOutbox } from '@/lib/jobs/enqueue';
import {
  buildPolicyAgreement,
  loadPolicyVersionById,
  resolvePolicy,
} from './policy';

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
  // Additive evidence fields (Ruling 14): supplied by the actions layer
  // from request headers when available, omitted from the snapshot
  // when absent.
  ip?: string | null;
  userAgent?: string | null;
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
  // Phase 9 save_card: the appointment exists as 'pending' until the
  // SetupIntent webhook confirms it (see payments/bookingPayment).
  | {
      outcome: 'pending';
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

// Phase 9 payment orchestration opts (server-decided in the handler,
// never client-supplied). 'standard' is the Phase 5 path byte-for-byte:
// deposit gate applies, snapshot carries no payment fields, insert is
// 'confirmed'. 'charge_now_confirmed' bypasses the deposit gate (the
// webhook already proved the PaymentIntent succeeded) and snapshots
// paymentMode + depositAmountMinor. 'save_card_pending' bypasses the
// gate, inserts 'pending', and snapshots paymentMode + the consent hash.
export interface SubmitBookingOptions {
  paymentMode?: 'standard' | 'charge_now_confirmed' | 'save_card_pending';
  depositAmountMinor?: number;
  paymentModeLabel?: string;
  cardConsentText?: string;
  // charge_now consume path: the policy version frozen into the payment
  // session at creation (plan Ruling 5), so a policy edit inside the
  // hold window cannot change the terms this booking snapshot records.
  policyVersionId?: string;
}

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

export async function submitBooking(
  ctx: BookingContext,
  payload: SubmitBookingPayload,
  opts: SubmitBookingOptions = {},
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
           status::text as status,
           ${iso('start_at', 'start_at')}, ${iso('end_at', 'end_at')},
           timezone, dst_ambiguous
      from public.appointments
     where tenant_id = ${ctx.tenantId}
       and idempotency_key = ${payload.idempotencyKey}
     limit 1
  `)) as unknown as Array<{
    id: string;
    staff_profile_id: string;
    status: string;
    start_at: string;
    end_at: string;
    timezone: string;
    dst_ambiguous: boolean;
  }>;
  if (replayed[0]) {
    const row = replayed[0];
    // A pending replay only reports 'pending' to the save_card path
    // that created it (it needs a fresh SetupIntent secret); every
    // other caller keeps the legacy confirmed shape.
    if (row.status === 'pending' && opts.paymentMode === 'save_card_pending') {
      return {
        outcome: 'pending',
        appointmentId: row.id,
        staffProfileId: row.staff_profile_id,
        startAt: row.start_at,
        endAt: row.end_at,
        timezone: row.timezone,
        dstAmbiguous: row.dst_ambiguous,
      };
    }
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
  // Phase 9: the payment-mode paths have already handled money outside
  // this transaction (charge_now verified by the consume path,
  // save_card by the pending + SetupIntent flow), so the Phase 5 gate
  // only refuses on the standard path.
  if (
    source === 'public' &&
    service.deposit_mode !== 'none' &&
    opts.paymentMode !== 'charge_now_confirmed' &&
    opts.paymentMode !== 'save_card_pending'
  ) {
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
  // termsHash is the Ruling-14 rendered hash of the full terms, not the
  // stored legacy terms_hash (pre-Phase-8 rows keep the old value). The
  // charge_now consume path passes the version frozen at session
  // creation; a since-deleted version falls back to the live resolve.
  const frozenPolicy = opts.policyVersionId
    ? await loadPolicyVersionById(ctx, opts.policyVersionId)
    : null;
  const policy = frozenPolicy ?? (await resolvePolicy(ctx));
  const agreement = buildPolicyAgreement({
    policy,
    ip: payload.ip,
    userAgent: payload.userAgent,
    paymentMode: opts.paymentModeLabel,
    depositAmountMinor: opts.depositAmountMinor,
    cardConsentText: opts.cardConsentText,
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
      ${opts.paymentMode === 'save_card_pending' ? 'pending' : 'confirmed'},
      ${source}, ${policy.id}, ${agreement}::jsonb,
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

  // (12) Same transaction: appointment.created outbox event, so the
  // confirmation notification / sync push can never be lost (or sent
  // for a rolled-back booking). Idempotent replays returned above
  // never reach here, so the event fires exactly once per booking.
  await emitOutbox(ctx.db, {
    tenantId: ctx.tenantId,
    type: 'appointment.created',
    aggregateId: appointmentId,
    payload: {
      appointmentId,
      tenantId: ctx.tenantId,
      clientId: client.id,
      staffProfileId,
      startAt: asserted.startAt,
      source,
    },
  });

  // (13) Availability changed for this tenant+service.
  bustAvailabilityCache(ctx.tenantId);
  return opts.paymentMode === 'save_card_pending'
    ? {
        outcome: 'pending' as const,
        appointmentId,
        staffProfileId,
        startAt: asserted.startAt,
        endAt: asserted.endAt,
        timezone: asserted.timezone,
        dstAmbiguous: asserted.dstAmbiguous,
      }
    : {
        outcome: 'confirmed' as const,
        appointmentId,
        staffProfileId,
        startAt: asserted.startAt,
        endAt: asserted.endAt,
        timezone: asserted.timezone,
        dstAmbiguous: asserted.dstAmbiguous,
      };
}
