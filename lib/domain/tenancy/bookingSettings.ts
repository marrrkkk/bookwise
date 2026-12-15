import { sql, type SQL } from 'drizzle-orm';
import type { TenantContext } from './context';
import { InvalidReferenceError } from './errors';
import {
  SLOT_GRANULARITY_MINUTES,
  type UpdateBookingSettingsInput,
} from '../catalog/schema';

// Tenant booking settings (0002 tenants columns, Phase 4
// /app/settings/booking): the seven booking-behaviour columns
// only. Ranges mirror the 0002 checks and are re-validated here
// so direct domain calls fail with fieldErrors, not raw PG
// check violations. The schema layer lives in catalog/schema.ts
// because tenancy/schema.ts is outside this task's file scope.

export interface BookingSettingsRecord {
  slotGranularityMinutes: number;
  minNoticeMinutes: number;
  maxAdvanceDays: number;
  allowAnyStaff: boolean;
  showUnavailableSlots: boolean;
  allowGuestBooking: boolean;
  holdMinutes: number;
}

interface BookingSettingsRow {
  slot_granularity_minutes: number;
  min_notice_minutes: number;
  max_advance_days: number;
  allow_any_staff: boolean;
  show_unavailable_slots: boolean;
  allow_guest_booking: boolean;
  hold_minutes: number;
}

export async function loadBookingSettings(
  ctx: TenantContext,
): Promise<BookingSettingsRecord> {
  const rows = (await ctx.db.execute(sql`
    select slot_granularity_minutes, min_notice_minutes, max_advance_days,
           allow_any_staff, show_unavailable_slots, allow_guest_booking,
           hold_minutes
      from public.tenants
     where id = ${ctx.tenantId}
     limit 1
  `)) as unknown as BookingSettingsRow[];
  const row = rows[0];
  if (!row) {
    throw new Error('loadBookingSettings: tenant row missing');
  }
  return {
    slotGranularityMinutes: row.slot_granularity_minutes,
    minNoticeMinutes: row.min_notice_minutes,
    maxAdvanceDays: row.max_advance_days,
    allowAnyStaff: row.allow_any_staff,
    showUnavailableSlots: row.show_unavailable_slots,
    allowGuestBooking: row.allow_guest_booking,
    holdMinutes: row.hold_minutes,
  };
}

function validateBookingSettings(
  input: UpdateBookingSettingsInput,
): Record<string, string> {
  const fieldErrors: Record<string, string> = {};
  if (
    input.slotGranularityMinutes !== undefined &&
    !(SLOT_GRANULARITY_MINUTES as readonly number[]).includes(
      input.slotGranularityMinutes,
    )
  ) {
    fieldErrors.slotGranularityMinutes =
      'Choose a slot step from the list';
  }
  if (
    input.minNoticeMinutes !== undefined &&
    (!Number.isInteger(input.minNoticeMinutes) ||
      input.minNoticeMinutes < 0)
  ) {
    fieldErrors.minNoticeMinutes =
      'Notice must be 0 or more minutes';
  }
  if (
    input.maxAdvanceDays !== undefined &&
    (!Number.isInteger(input.maxAdvanceDays) ||
      input.maxAdvanceDays < 1 ||
      input.maxAdvanceDays > 730)
  ) {
    fieldErrors.maxAdvanceDays =
      'Booking window must be between 1 and 730 days';
  }
  if (
    input.holdMinutes !== undefined &&
    (!Number.isInteger(input.holdMinutes) ||
      input.holdMinutes < 5 ||
      input.holdMinutes > 30)
  ) {
    fieldErrors.holdMinutes = 'Hold must be between 5 and 30 minutes';
  }
  return fieldErrors;
}

export async function updateBookingSettings(
  ctx: TenantContext,
  input: UpdateBookingSettingsInput,
): Promise<{ changedFields: string[] }> {
  const fieldErrors = validateBookingSettings(input);
  if (Object.keys(fieldErrors).length > 0) {
    throw new InvalidReferenceError(fieldErrors);
  }

  const fragments: SQL[] = [];
  const changedFields: string[] = [];
  const set = (field: string, fragment: SQL) => {
    fragments.push(fragment);
    changedFields.push(field);
  };
  if (input.slotGranularityMinutes !== undefined) {
    set(
      'slotGranularityMinutes',
      sql`slot_granularity_minutes = ${input.slotGranularityMinutes}`,
    );
  }
  if (input.minNoticeMinutes !== undefined) {
    set(
      'minNoticeMinutes',
      sql`min_notice_minutes = ${input.minNoticeMinutes}`,
    );
  }
  if (input.maxAdvanceDays !== undefined) {
    set('maxAdvanceDays', sql`max_advance_days = ${input.maxAdvanceDays}`);
  }
  if (input.allowAnyStaff !== undefined) {
    set('allowAnyStaff', sql`allow_any_staff = ${input.allowAnyStaff}`);
  }
  if (input.showUnavailableSlots !== undefined) {
    set(
      'showUnavailableSlots',
      sql`show_unavailable_slots = ${input.showUnavailableSlots}`,
    );
  }
  if (input.allowGuestBooking !== undefined) {
    set(
      'allowGuestBooking',
      sql`allow_guest_booking = ${input.allowGuestBooking}`,
    );
  }
  if (input.holdMinutes !== undefined) {
    set('holdMinutes', sql`hold_minutes = ${input.holdMinutes}`);
  }
  if (fragments.length === 0) {
    return { changedFields };
  }

  await ctx.db.execute(sql`
    update public.tenants
       set ${sql.join(fragments, sql.raw(', '))}
     where id = ${ctx.tenantId}
  `);
  return { changedFields };
}
