import { sql } from 'drizzle-orm';
import {
  assertSlotBookable,
  bustAvailabilityCache,
} from '@/lib/domain/scheduling/availability';
import type { BookingContext } from './context';
import { asTenantContext } from './context';
import { BookingError } from './errors';

// Hold creation (workflow §6.4 pre-step, scheduling-engine §4.4): assert
// the slot for this session, opportunistically delete the staff member's
// expired holds (Ruling 5 — no cleanup job this phase; live holds still
// filter by expires_at > now() at query time in M3), then insert the hold
// over the ASSERTED occupied interval (M3's materialisation is the single
// authority, so buildOccupiedInterval is not recomputed here). Expiry is
// DB-computed from tenants.hold_minutes. SlotUnavailableError from the
// assert propagates untouched.

export interface CreateHoldInput {
  serviceId: string;
  locationId: string;
  staffId: string | 'any';
  startAt: string;
  addonIds?: string[];
  sessionKey: string;
}

export interface CreateHoldResult {
  holdId: string;
  staffProfileId: string;
  expiresAt: string;
  occupiedStartAt: string;
  occupiedEndAt: string;
}

export async function createHold(
  ctx: BookingContext,
  input: CreateHoldInput,
): Promise<CreateHoldResult> {
  if (!input.sessionKey?.trim()) {
    throw new BookingError(
      'VALIDATION',
      'A session is required to hold a time.',
    );
  }
  const tenantCtx = asTenantContext(ctx);
  const asserted = await assertSlotBookable(tenantCtx, {
    serviceId: input.serviceId,
    locationId: input.locationId,
    staffId: input.staffId,
    startAt: input.startAt,
    addonIds: input.addonIds,
    sessionKey: input.sessionKey,
  });

  await ctx.db.execute(sql`
    delete from public.slot_holds
     where tenant_id = ${ctx.tenantId}
       and staff_profile_id = ${asserted.staffProfileId}
       and expires_at <= now()
  `);

  const rows = (await ctx.db.execute(sql`
    insert into public.slot_holds
      (tenant_id, staff_profile_id, service_id, session_key, occupancy, expires_at)
    values (
      ${ctx.tenantId},
      ${asserted.staffProfileId},
      ${input.serviceId},
      ${input.sessionKey},
      tstzrange(${asserted.occupiedStartAt}::timestamptz,
                ${asserted.occupiedEndAt}::timestamptz, '[)'),
      (select now() + (hold_minutes || ' minutes')::interval
         from public.tenants
        where id = ${ctx.tenantId})
    )
    returning id::text as id,
              to_char(expires_at at time zone 'UTC',
                      'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as expires_at
  `)) as unknown as Array<{ id: string; expires_at: string }>;
  const row = rows[0];
  if (!row) {
    throw new Error('createHold: insert returned no row');
  }

  bustAvailabilityCache(ctx.tenantId);
  return {
    holdId: row.id,
    staffProfileId: asserted.staffProfileId,
    expiresAt: row.expires_at,
    occupiedStartAt: asserted.occupiedStartAt,
    occupiedEndAt: asserted.occupiedEndAt,
  };
}
