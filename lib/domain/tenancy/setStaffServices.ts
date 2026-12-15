import { sql } from 'drizzle-orm';
import type { TenantContext } from './context';
import { InvalidReferenceError, NotFoundError } from './errors';
import { loadMember } from './members';
import type { SetStaffServicesInput } from './schema';
import type { SetServiceStaffInput } from '../catalog/schema';

// Replaces a bookable member's staff_services rows outright (team
// page services checklist). Only members WITH a staff_profile can
// offer services — front_desk/readonly have none (acceptance creates
// profiles for owner/manager/staff only), so their absence is the
// error, not a silent no-op. Service ids are validated against this
// tenant's live services (RLS select + explicit tenant filter).

export async function setStaffServices(
  ctx: TenantContext,
  input: SetStaffServicesInput,
): Promise<{ memberId: string; serviceIds: string[] }> {
  const member = await loadMember(ctx, input.memberId);
  if (!member) {
    throw new NotFoundError('Member not found in this workspace.');
  }
  if (!member.staffProfileId) {
    throw new InvalidReferenceError({
      memberId:
        'This member is not bookable, so services do not apply to them.',
    });
  }

  const uniqueIds = [...new Set(input.serviceIds)];
  if (uniqueIds.length > 0) {
    const services = (await ctx.db.execute(sql`
      select id::text as id
        from public.services
       where tenant_id = ${ctx.tenantId} and archived_at is null
    `)) as unknown as Array<{ id: string }>;
    const validIds = new Set(services.map((row) => row.id));
    if (uniqueIds.some((id) => !validIds.has(id))) {
      throw new InvalidReferenceError({
        serviceIds: 'Choose services from the list',
      });
    }
  }

  await ctx.db.execute(sql`
    delete from public.staff_services
     where staff_profile_id = ${member.staffProfileId}
       and tenant_id = ${ctx.tenantId}
  `);
  for (const serviceId of uniqueIds) {
    await ctx.db.execute(sql`
      insert into public.staff_services
        (staff_profile_id, service_id, tenant_id)
      values (${member.staffProfileId}, ${serviceId}, ${ctx.tenantId})
    `);
  }
  return { memberId: input.memberId, serviceIds: uniqueIds };
}

// Service-editor surface (Phase 4): replace a SERVICE's staff
// assignments wholesale, with per-staff overrides (nullable =
// "use the service's value"). The team-page function above keeps
// its team:write gate; this one is gated service:write in the
// handler (capability follows the surface, same domain mechanics).
// Delete coverage: 0006 staff_services_delete (service:write).
export interface ServiceStaffAssignmentRecord {
  staffProfileId: string;
  durationMinutes: number | null;
  priceMinor: number | null;
  isAvailable: boolean;
}

export async function listServiceStaffAssignments(
  ctx: TenantContext,
  serviceId: string,
): Promise<ServiceStaffAssignmentRecord[]> {
  const rows = (await ctx.db.execute(sql`
    select staff_profile_id::text as staff_profile_id,
           duration_minutes,
           price_minor::text as price_minor_text,
           is_available
      from public.staff_services
     where service_id = ${serviceId} and tenant_id = ${ctx.tenantId}
     order by staff_profile_id asc
  `)) as unknown as Array<{
    staff_profile_id: string;
    duration_minutes: number | null;
    price_minor_text: string | null;
    is_available: boolean;
  }>;
  return rows.map((row) => ({
    staffProfileId: row.staff_profile_id,
    durationMinutes: row.duration_minutes,
    priceMinor:
      row.price_minor_text === null ? null : Number(row.price_minor_text),
    isAvailable: row.is_available,
  }));
}

export async function setServiceStaff(
  ctx: TenantContext,
  serviceId: string,
  assignments: SetServiceStaffInput['assignments'],
): Promise<{ serviceId: string; staffProfileIds: string[] }> {
  const services = (await ctx.db.execute(sql`
    select id::text as id
      from public.services
     where id = ${serviceId} and tenant_id = ${ctx.tenantId}
     limit 1
  `)) as unknown as Array<{ id: string }>;
  if (services.length === 0) {
    throw new NotFoundError('Service not found in this workspace.');
  }

  const byProfile = new Map(
    assignments.map((a) => [a.staffProfileId, a] as const),
  );
  const uniqueIds = [...byProfile.keys()];
  if (uniqueIds.length > 0) {
    const profiles = (await ctx.db.execute(sql`
      select id::text as id
        from public.staff_profiles
       where tenant_id = ${ctx.tenantId}
    `)) as unknown as Array<{ id: string }>;
    const valid = new Set(profiles.map((row) => row.id));
    if (uniqueIds.some((id) => !valid.has(id))) {
      throw new InvalidReferenceError({
        assignments: 'Choose staff from the list',
      });
    }
  }

  await ctx.db.execute(sql`
    delete from public.staff_services
     where service_id = ${serviceId} and tenant_id = ${ctx.tenantId}
  `);
  for (const staffProfileId of uniqueIds) {
    const assignment = byProfile.get(staffProfileId);
    await ctx.db.execute(sql`
      insert into public.staff_services
        (staff_profile_id, service_id, tenant_id, duration_minutes,
         price_minor, is_available)
      values (${staffProfileId}, ${serviceId}, ${ctx.tenantId},
              ${assignment?.durationMinutes ?? null},
              ${assignment?.priceMinor ?? null},
              ${assignment?.isAvailable ?? true})
    `);
  }
  return { serviceId, staffProfileIds: uniqueIds };
}
