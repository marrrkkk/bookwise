import { sql } from 'drizzle-orm';
import type { TenantContext } from './context';
import { ConflictError, InvalidReferenceError, NotFoundError } from './errors';
import type {
  CreateLocationInput,
  UpdateLocationInput,
  WeekDay,
  WeekHours,
} from './schema';
import { EMPTY_WEEK_HOURS, WEEK_DAYS } from './schema';

// Locations (07-workflows/05 §2.2): settings-surface CRUD over the
// 0002 locations table (RLS: settings:write writes, tenant reads).
// Opening hours are the 0002 jsonb shape {"mon":[["09:00","17:00"]]}.

export interface LocationRecord {
  id: string;
  name: string;
  timezone: string;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  region: string | null;
  postalCode: string | null;
  countryCode: string | null;
  phone: string | null;
  email: string | null;
  hours: WeekHours;
  isActive: boolean;
  position: number;
}

interface LocationRow {
  id: string;
  name: string;
  timezone: string;
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  region: string | null;
  postal_code: string | null;
  country_code: string | null;
  phone: string | null;
  email: string | null;
  hours_text: string;
  is_active: boolean;
  position: number;
}

const LOCATION_COLUMNS = sql`
  id::text as id, name, timezone,
  address_line1, address_line2, city, region, postal_code,
  country_code::text as country_code, phone, email::text as email,
  hours::text as hours_text, is_active, position
`;

function toLocationRecord(row: LocationRow): LocationRecord {
  let hours: WeekHours = { ...EMPTY_WEEK_HOURS };
  try {
    // Legacy rows were double-encoded (stringified inserts stored a JSON
    // string scalar); parse until an object or give up after 2 rounds.
    let parsed: unknown = JSON.parse(row.hours_text);
    for (let round = 0; round < 2 && typeof parsed === 'string'; round += 1) {
      parsed = JSON.parse(parsed);
    }
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      hours = { ...EMPTY_WEEK_HOURS, ...(parsed as Partial<WeekHours>) };
    }
  } catch {
    hours = { ...EMPTY_WEEK_HOURS };
  }
  return {
    id: row.id,
    name: row.name,
    timezone: row.timezone,
    addressLine1: row.address_line1,
    addressLine2: row.address_line2,
    city: row.city,
    region: row.region,
    postalCode: row.postal_code,
    countryCode: row.country_code?.trim() ?? null,
    phone: row.phone,
    email: row.email,
    hours,
    isActive: row.is_active,
    position: row.position,
  };
}

const DAY_LABELS: Record<WeekDay, string> = {
  mon: 'Monday',
  tue: 'Tuesday',
  wed: 'Wednesday',
  thu: 'Thursday',
  fri: 'Friday',
  sat: 'Saturday',
  sun: 'Sunday',
};

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export type WeekHoursValidation =
  { ok: true; hours: WeekHours } | { ok: false; message: string };

// Pure hours validation (§2.2 consequence pattern input): every range
// is HH:MM with end after start, and ranges within a day do not
// overlap. Returns the ranges sorted by start time per day.
export function validateWeekHours(hours: unknown): WeekHoursValidation {
  if (hours === undefined || hours === null) {
    return { ok: true, hours: { ...EMPTY_WEEK_HOURS } };
  }
  if (typeof hours !== 'object' || Array.isArray(hours)) {
    return { ok: false, message: 'Opening hours are not valid' };
  }
  const normalized: WeekHours = { ...EMPTY_WEEK_HOURS };
  for (const [day, ranges] of Object.entries(hours)) {
    if (!(WEEK_DAYS as readonly string[]).includes(day)) {
      return { ok: false, message: 'Opening hours have an unknown day' };
    }
    if (!Array.isArray(ranges)) {
      return {
        ok: false,
        message: `Opening hours for ${DAY_LABELS[day as WeekDay]} are not valid`,
      };
    }
    const parsed: Array<[string, string]> = [];
    for (const range of ranges) {
      if (
        !Array.isArray(range) ||
        range.length !== 2 ||
        typeof range[0] !== 'string' ||
        typeof range[1] !== 'string' ||
        !TIME_RE.test(range[0]) ||
        !TIME_RE.test(range[1])
      ) {
        return {
          ok: false,
          message: `Opening hours for ${DAY_LABELS[day as WeekDay]} must use times like 09:00`,
        };
      }
      if (range[1] <= range[0]) {
        return {
          ok: false,
          message: `Opening hours for ${DAY_LABELS[day as WeekDay]} must end after they start`,
        };
      }
      parsed.push([range[0], range[1]]);
    }
    parsed.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    for (let index = 1; index < parsed.length; index += 1) {
      const previous = parsed[index - 1] as [string, string];
      const current = parsed[index] as [string, string];
      if (current[0] < previous[1]) {
        return {
          ok: false,
          message: `Opening hours overlap on ${DAY_LABELS[day as WeekDay]}`,
        };
      }
    }
    normalized[day as WeekDay] = parsed;
  }
  return { ok: true, hours: normalized };
}

async function assertTimezoneExists(
  ctx: TenantContext,
  timezone: string,
): Promise<void> {
  const zones = (await ctx.db.execute(sql`
    select name from public.time_zones where name = ${timezone} limit 1
  `)) as unknown as Array<{ name: string }>;
  if (zones.length === 0) {
    throw new InvalidReferenceError({
      timezone: 'Choose a time zone from the list',
    });
  }
}

async function loadLocation(
  ctx: TenantContext,
  locationId: string,
): Promise<LocationRecord | null> {
  const rows = (await ctx.db.execute(sql`
    select ${LOCATION_COLUMNS}
      from public.locations
     where id = ${locationId} and tenant_id = ${ctx.tenantId}
     limit 1
  `)) as unknown as LocationRow[];
  return rows[0] ? toLocationRecord(rows[0]) : null;
}

export async function listLocations(
  ctx: TenantContext,
): Promise<LocationRecord[]> {
  const rows = (await ctx.db.execute(sql`
    select ${LOCATION_COLUMNS}
      from public.locations
     where tenant_id = ${ctx.tenantId}
     order by position asc, created_at asc
  `)) as unknown as LocationRow[];
  return rows.map(toLocationRecord);
}

export async function createLocation(
  ctx: TenantContext,
  input: CreateLocationInput,
): Promise<{ locationId: string }> {
  const validated = validateWeekHours(input.hours ?? {});
  if (!validated.ok) {
    throw new InvalidReferenceError({ hours: validated.message });
  }
  await assertTimezoneExists(ctx, input.timezone);
  const inserted = (await ctx.db.execute(sql`
    insert into public.locations
      (tenant_id, name, timezone, address_line1, address_line2, city,
       region, postal_code, country_code, phone, email, hours)
    values
      (${ctx.tenantId}, ${input.name}, ${input.timezone},
       ${input.addressLine1 ?? null}, ${input.addressLine2 ?? null},
       ${input.city ?? null}, ${input.region ?? null},
       ${input.postalCode ?? null}, ${input.countryCode ?? null},
       ${input.phone ?? null}, ${input.email ?? null},
       ${JSON.stringify(validated.hours)}::jsonb)
    returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  const locationId = inserted[0]?.id;
  if (!locationId) {
    throw new Error('createLocation: insert returned no row');
  }
  return { locationId };
}

export async function updateLocation(
  ctx: TenantContext,
  input: UpdateLocationInput,
): Promise<{ locationId: string }> {
  const existing = await loadLocation(ctx, input.locationId);
  if (!existing) {
    throw new NotFoundError('Location not found in this workspace.');
  }
  if (input.hours !== undefined) {
    const validated = validateWeekHours(input.hours);
    if (!validated.ok) {
      throw new InvalidReferenceError({ hours: validated.message });
    }
  }
  await assertTimezoneExists(ctx, input.timezone);

  const hours = validateWeekHours(input.hours ?? existing.hours);
  const normalizedHours = hours.ok ? hours.hours : {};
  const rows = (await ctx.db.execute(sql`
    update public.locations
       set name = ${input.name},
           timezone = ${input.timezone},
           address_line1 = ${input.addressLine1 ?? null},
           address_line2 = ${input.addressLine2 ?? null},
           city = ${input.city ?? null},
           region = ${input.region ?? null},
           postal_code = ${input.postalCode ?? null},
           country_code = ${input.countryCode ?? null},
           phone = ${input.phone ?? null},
           email = ${input.email ?? null},
           hours = ${JSON.stringify(normalizedHours)}::jsonb
     where id = ${input.locationId} and tenant_id = ${ctx.tenantId}
    returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  if (rows.length === 0) {
    throw new NotFoundError('Location not found in this workspace.');
  }
  return { locationId: input.locationId };
}

// Deleting is blocked while future appointments sit at the location
// (workflow S15: refused with the count). Seam: the appointments
// table lands in Phase 5 — while it does not exist the count is 0
// and deletion proceeds; Phase 5 refines the count to future rows.
export async function deleteLocation(
  ctx: TenantContext,
  locationId: string,
): Promise<{ deleted: true; futureAppointments: number }> {
  const existing = await loadLocation(ctx, locationId);
  if (!existing) {
    throw new NotFoundError('Location not found in this workspace.');
  }

  const relations = (await ctx.db.execute(sql`
    select to_regclass('public.appointments')::text as reg
  `)) as unknown as Array<{ reg: string | null }>;
  let futureAppointments = 0;
  if (relations[0]?.reg) {
    const counts = (await ctx.db.execute(sql`
      select count(*)::int as n
        from public.appointments
       where tenant_id = ${ctx.tenantId} and location_id = ${locationId}
    `)) as unknown as Array<{ n: number }>;
    futureAppointments = counts[0]?.n ?? 0;
  }
  if (futureAppointments > 0) {
    throw new ConflictError(
      `This location still has ${futureAppointments} future appointment${futureAppointments === 1 ? '' : 's'}. Move them before deleting.`,
    );
  }

  await ctx.db.execute(sql`
    delete from public.locations
     where id = ${locationId} and tenant_id = ${ctx.tenantId}
  `);
  return { deleted: true, futureAppointments };
}
