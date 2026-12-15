import { createHash, randomBytes } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import {
  assertSlotBookable,
  bustAvailabilityCache,
  getAvailability,
  resolveStaffForSlot,
  SlotUnavailableError,
} from '@/lib/domain/scheduling/availability';
import { instantToZonedParts } from '../scheduling/time';
import type { BookingContext } from './context';
import { asTenantContext } from './context';
import { BookingError, type SlotAlternative } from './errors';

// Manage operations (workflow §8, Ruling 4): hash-only tokens with
// end_at + 30d expiry (a NEW token per confirmation email; old tokens
// stay valid — 0028 has no per-appointment uniqueness), cancel through
// the DB transition guard's legal jumps only, and reschedule as ONE
// transaction (insert the new row first; a 23P01/SlotUnavailable throw
// rolls back so the old appointment is untouched). Fee charging is
// Phase 9: previewCancellation reports the stored policy's free
// window and a constant 'none-this-phase' fee state.

const MANAGE_TOKEN_TTL_DAYS = 30;

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

// Same internal-literal-only timestamp formatting as submitBooking.
function iso(expr: string, alias: string): SQL {
  return sql.raw(
    `to_char(${expr} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as ${alias}`,
  );
}

export async function issueManageToken(
  ctx: BookingContext,
  appointmentId: string,
): Promise<{ token: string; expiresAt: string }> {
  const token = randomBytes(32).toString('base64url');
  const rows = (await ctx.db.execute(sql`
    insert into public.appointment_manage_tokens
      (tenant_id, appointment_id, token_hash, expires_at)
    select ${ctx.tenantId}, a.id, ${hashToken(token)},
           a.end_at + (${MANAGE_TOKEN_TTL_DAYS} * interval '1 day')
      from public.appointments a
     where a.id = ${appointmentId} and a.tenant_id = ${ctx.tenantId}
    returning ${iso('expires_at', 'expires_at')}
  `)) as unknown as Array<{ expires_at: string }>;
  if (!rows[0]) {
    throw new BookingError(
      'NOT_FOUND',
      'Appointment not found in this workspace.',
    );
  }
  // Only the hash is stored; the plaintext returns once, to the caller.
  return { token, expiresAt: rows[0].expires_at };
}

export interface ManageView {
  appointmentId: string;
  tenantId: string;
  serviceId: string;
  locationId: string;
  staffProfileId: string;
  clientId: string;
  classSessionId: string | null;
  serviceName: string;
  startAt: string;
  endAt: string;
  timezone: string;
  status: string;
  priceMinor: number;
  addonsTotalMinor: number;
  policyFreeCancelHours: number | null;
}

interface ManageRow {
  appointment_id: string;
  tenant_id: string;
  service_id: string;
  location_id: string;
  staff_profile_id: string;
  client_id: string;
  class_session_id: string | null;
  service_name: string;
  start_at: string;
  end_at: string;
  timezone: string;
  status: string;
  price_minor_text: string;
  addons_total_minor_text: string;
  free_cancellation_hours: number | null;
}

// Privileged-executor read (0028 grants authenticated nothing): the
// tenant comes from the caller's slug, the token only proves possession
// for THIS tenant's appointment. Unknown/expired/revoked → null, one
// indistinguishable answer.
export async function getManageBooking(
  ctx: BookingContext,
  tokenPlain: string,
): Promise<ManageView | null> {
  const rows = (await ctx.db.execute(sql`
    select a.id::text as appointment_id, a.tenant_id::text as tenant_id,
           a.service_id::text as service_id, a.location_id::text as location_id,
           a.staff_profile_id::text as staff_profile_id,
           a.client_id::text as client_id,
           a.class_session_id::text as class_session_id,
           a.service_name,
           ${iso('a.start_at', 'start_at')}, ${iso('a.end_at', 'end_at')},
           a.timezone, a.status::text as status,
           a.service_price_minor::text as price_minor_text,
           a.addons_total_minor::text as addons_total_minor_text,
           p.free_cancellation_hours
      from public.appointment_manage_tokens t
      join public.appointments a on a.id = t.appointment_id
      left join public.cancellation_policies p on p.id = a.policy_version_id
     where t.token_hash = ${hashToken(tokenPlain)}
       and t.tenant_id = ${ctx.tenantId}
       and t.revoked_at is null
       and t.expires_at > now()
     limit 1
  `)) as unknown as ManageRow[];
  const row = rows[0];
  if (!row) {
    return null;
  }
  return {
    appointmentId: row.appointment_id,
    tenantId: row.tenant_id,
    serviceId: row.service_id,
    locationId: row.location_id,
    staffProfileId: row.staff_profile_id,
    clientId: row.client_id,
    classSessionId: row.class_session_id,
    serviceName: row.service_name,
    startAt: row.start_at,
    endAt: row.end_at,
    timezone: row.timezone,
    status: row.status,
    priceMinor: Number(row.price_minor_text),
    addonsTotalMinor: Number(row.addons_total_minor_text),
    policyFreeCancelHours: row.free_cancellation_hours,
  };
}

export type CancelResult = { outcome: 'cancelled' } | { outcome: 'conflict' };

// The 0025 transition guard allows pending/confirmed/in_progress →
// cancelled; every other source status is a domain conflict (returned,
// not thrown — the row lock is simply released). A missing row throws
// NOT_FOUND. Cancelling a class seat also marks its attendee row
// cancelled so the seat frees; the session row itself stays.
export async function cancelAppointment(
  ctx: BookingContext,
  appointmentId: string,
  by: 'client' | 'business',
): Promise<CancelResult> {
  const rows = (await ctx.db.execute(sql`
    select id::text as id, status::text as status
      from public.appointments
     where id = ${appointmentId} and tenant_id = ${ctx.tenantId}
     for update
  `)) as unknown as Array<{ id: string; status: string }>;
  if (!rows[0]) {
    throw new BookingError(
      'NOT_FOUND',
      'Appointment not found in this workspace.',
    );
  }
  if (
    rows[0].status === 'cancelled' ||
    rows[0].status === 'completed' ||
    rows[0].status === 'no_show' ||
    rows[0].status === 'rescheduled'
  ) {
    return { outcome: 'conflict' };
  }
  await ctx.db.execute(sql`
    update public.appointments
       set status = 'cancelled', cancelled_at = now(), cancelled_by = ${by}
     where id = ${appointmentId} and tenant_id = ${ctx.tenantId}
  `);
  await ctx.db.execute(sql`
    update public.class_attendees
       set status = 'cancelled'
     where appointment_id = ${appointmentId}
       and tenant_id = ${ctx.tenantId}
       and status <> 'cancelled'
  `);
  bustAvailabilityCache(ctx.tenantId);
  return { outcome: 'cancelled' };
}

export interface RescheduleInput {
  newStartAt: string;
  staffId?: string | 'any';
  addonIds?: string[];
}

export type RescheduleResult =
  | { outcome: 'rescheduled'; newAppointmentId: string }
  | { outcome: 'conflict' };

interface OldAppointmentRow {
  id: string;
  location_id: string;
  service_id: string;
  staff_profile_id: string;
  client_id: string;
  class_session_id: string | null;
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
}

// Single-transaction move: lock the old row, lock the new staff row
// (same order as submit: existing appointment, then staff), assert the
// new slot, insert the copied snapshot, then mark the old rescheduled.
// Any throw (SlotUnavailableError, raw 23P01) rolls back everything —
// the old appointment stays exactly as it was. Snapshots (name, price,
// buffers, duration, notes, policy) copy per the frozen-snapshot rule;
// idempotency_key deliberately does NOT copy (unique per tenant).
// Class attendee appointments refuse as conflict: their move is a new
// session booking, not a time shift.
export async function rescheduleAppointment(
  ctx: BookingContext,
  appointmentId: string,
  input: RescheduleInput,
): Promise<RescheduleResult> {
  const tenantCtx = asTenantContext(ctx);
  const rows = (await ctx.db.execute(sql`
    select id::text as id, location_id::text as location_id,
           service_id::text as service_id,
           staff_profile_id::text as staff_profile_id,
           client_id::text as client_id,
           class_session_id::text as class_session_id,
           buffer_before_minutes, buffer_after_minutes, duration_minutes,
           service_name,
           service_price_minor::text as service_price_minor_text,
           addons_total_minor::text as addons_total_minor_text,
           status::text as status, source::text as source,
           policy_version_id::text as policy_version_id,
           policy_agreement::text as policy_agreement_text,
           client_note, internal_note, series_id::text as series_id,
           ${iso('confirmed_at', 'confirmed_at')}
      from public.appointments
     where id = ${appointmentId} and tenant_id = ${ctx.tenantId}
     for update
  `)) as unknown as OldAppointmentRow[];
  const old = rows[0];
  if (!old) {
    throw new BookingError(
      'NOT_FOUND',
      'Appointment not found in this workspace.',
    );
  }
  if (
    (old.status !== 'pending' && old.status !== 'confirmed') ||
    old.class_session_id !== null
  ) {
    return { outcome: 'conflict' };
  }

  let staffProfileId = input.staffId ?? old.staff_profile_id;
  if (staffProfileId === 'any') {
    const resolved = await resolveStaffForSlot(tenantCtx, {
      serviceId: old.service_id,
      locationId: old.location_id,
      startAt: input.newStartAt,
      addonIds: input.addonIds,
    });
    if (!resolved) {
      throw new SlotUnavailableError('That time was just taken.');
    }
    staffProfileId = resolved.staffProfileId;
  }
  await ctx.db.execute(sql`
    select id
      from public.staff_profiles
     where id = ${staffProfileId} and tenant_id = ${ctx.tenantId}
     for update
  `);

  const asserted = await assertSlotBookable(tenantCtx, {
    serviceId: old.service_id,
    locationId: old.location_id,
    staffId: staffProfileId,
    startAt: input.newStartAt,
    addonIds: input.addonIds,
  });

  const resourceRows = (await ctx.db.execute(sql`
    select resource_id::text as resource_id
      from public.appointment_resources
     where appointment_id = ${old.id} and tenant_id = ${ctx.tenantId}
  `)) as unknown as Array<{ resource_id: string }>;

  const inserted = (await ctx.db.execute(sql`
    insert into public.appointments (
      tenant_id, location_id, service_id, staff_profile_id, client_id,
      start_at, end_at, timezone, dst_ambiguous,
      buffer_before_minutes, buffer_after_minutes,
      occupied_start_at, occupied_end_at,
      duration_minutes, service_name, service_price_minor, addons_total_minor,
      status, source, policy_version_id, policy_agreement,
      client_note, internal_note, rescheduled_from_id, series_id,
      confirmed_at
    )
    values (
      ${ctx.tenantId}, ${old.location_id}, ${old.service_id},
      ${staffProfileId}, ${old.client_id},
      ${asserted.startAt}, ${asserted.endAt}, ${asserted.timezone},
      ${asserted.dstAmbiguous},
      ${old.buffer_before_minutes}, ${old.buffer_after_minutes},
      ${asserted.occupiedStartAt}, ${asserted.occupiedEndAt},
      ${old.duration_minutes}, ${old.service_name},
      ${Number(old.service_price_minor_text)},
      ${Number(old.addons_total_minor_text)},
      ${old.status}, ${old.source}, ${old.policy_version_id},
      ${old.policy_agreement_text}::jsonb,
      ${old.client_note}, ${old.internal_note}, ${old.id}, ${old.series_id},
      ${old.confirmed_at}
    )
    returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  const newAppointmentId = inserted[0]?.id;
  if (!newAppointmentId) {
    throw new Error('rescheduleAppointment: insert returned no row');
  }

  for (const resource of resourceRows) {
    await ctx.db.execute(sql`
      insert into public.appointment_resources
        (appointment_id, resource_id, tenant_id)
      values (${newAppointmentId}, ${resource.resource_id}, ${ctx.tenantId})
    `);
  }

  await ctx.db.execute(sql`
    update public.appointments
       set status = 'rescheduled', rescheduled_to_id = ${newAppointmentId}
     where id = ${old.id} and tenant_id = ${ctx.tenantId}
  `);

  bustAvailabilityCache(ctx.tenantId);
  return { outcome: 'rescheduled', newAppointmentId };
}

export interface CancellationPreview {
  freeUntil: string | null;
  feeState: 'none-this-phase';
}

// Ruling 4 preview: free-window math from the STORED policy version
// row (the one snapshotted at booking), computed in SQL so start_at
// arithmetic never touches a local clock. No policy row → no deadline
// to state. Fees are Phase 9; feeState says so honestly.
export async function previewCancellation(
  ctx: BookingContext,
  appointmentId: string,
): Promise<CancellationPreview> {
  const rows = (await ctx.db.execute(sql`
    select ${iso(
      "(a.start_at - (p.free_cancellation_hours * interval '1 hour'))",
      'free_until',
    )}
      from public.appointments a
      left join public.cancellation_policies p
        on p.id = a.policy_version_id
     where a.id = ${appointmentId} and a.tenant_id = ${ctx.tenantId}
     limit 1
  `)) as unknown as Array<{ free_until: string | null }>;
  if (!rows[0]) {
    throw new BookingError(
      'NOT_FOUND',
      'Appointment not found in this workspace.',
    );
  }
  return {
    freeUntil: rows[0].free_until,
    feeState: 'none-this-phase',
  };
}

// Collect {startAt, staffProfileId} leaves from an AvailableDay[] tree.
// The M3 day shape is parallel work; candidates nest under a day key,
// so a structural walk (never a named-field guess) keeps this correct
// for any wrapping. Plain strings that parse as instants (a starts[]
// list) count with null staff; dates/zones do not parse and are skipped.
function collectSlots(node: unknown, out: SlotAlternative[]): void {
  if (typeof node === 'string') {
    try {
      out.push({
        startAt: Temporal.Instant.from(node).toString(),
        staffProfileId: null,
      });
    } catch {
      // Not an instant (a plain date, a zone name, a label): skip.
    }
    return;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      collectSlots(item, out);
    }
    return;
  }
  if (node && typeof node === 'object') {
    const record = node as Record<string, unknown>;
    if (typeof record.startAt === 'string') {
      try {
        const staff = record.staffProfileId;
        out.push({
          startAt: Temporal.Instant.from(record.startAt).toString(),
          staffProfileId: typeof staff === 'string' ? staff : null,
        });
      } catch {
        // Unparseable startAt: not a candidate leaf we can rank.
      }
      return;
    }
    for (const value of Object.values(record)) {
      collectSlots(value, out);
    }
  }
}

// slot_taken alternatives (scheduling-engine §4.3): one availability
// query ±3 days around the requested instant (in the LOCATION zone),
// the 3 nearest by absolute elapsed difference, requested excluded.
export async function slotAlternatives(
  ctx: BookingContext,
  input: {
    serviceId: string;
    locationId: string;
    staffId: string | 'any';
    startAt: string;
    addonIds?: string[];
  },
): Promise<SlotAlternative[]> {
  const zoneRows = (await ctx.db.execute(sql`
    select timezone
      from public.locations
     where id = ${input.locationId} and tenant_id = ${ctx.tenantId}
     limit 1
  `)) as unknown as Array<{ timezone: string }>;
  if (!zoneRows[0]) {
    throw new BookingError(
      'NOT_FOUND',
      'Location not found in this workspace.',
    );
  }
  const localDate = instantToZonedParts(
    input.startAt,
    zoneRows[0].timezone,
  ).date;
  const center = Temporal.PlainDate.from(localDate);
  const tenantCtx = asTenantContext(ctx);
  const days = await getAvailability(tenantCtx, {
    tenantId: ctx.tenantId,
    locationId: input.locationId,
    serviceId: input.serviceId,
    staffIds: input.staffId === 'any' ? 'any' : [input.staffId],
    addonIds: input.addonIds,
    dateFrom: center.subtract({ days: 3 }).toString(),
    dateTo: center.add({ days: 3 }).toString(),
  });

  const found: SlotAlternative[] = [];
  collectSlots(days as unknown, found);

  const requested = Temporal.Instant.from(input.startAt).toString();
  const requestedNs = Temporal.Instant.from(input.startAt).epochNanoseconds;
  const seen = new Set<string>();
  const ranked = found
    .filter((slot) => {
      if (slot.startAt === requested) {
        return false;
      }
      const key = `${slot.startAt}|${slot.staffProfileId ?? ''}`;
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    })
    .map((slot) => {
      const diff =
        Temporal.Instant.from(slot.startAt).epochNanoseconds - requestedNs;
      return {
        slot,
        diff: diff < 0n ? -diff : diff,
        startNs: Temporal.Instant.from(slot.startAt).epochNanoseconds,
      };
    })
    .sort((a, b) => {
      if (a.diff !== b.diff) {
        return a.diff < b.diff ? -1 : 1;
      }
      if (a.startNs !== b.startNs) {
        return a.startNs < b.startNs ? -1 : 1;
      }
      return 0;
    });
  return ranked.slice(0, 3).map((entry) => entry.slot);
}
