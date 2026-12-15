import { sql } from 'drizzle-orm';
import type { TenantContext } from './context';
import { InvalidReferenceError, NotFoundError } from './errors';
import { loadMember } from './members';
import type { SetStaffServicesInput } from './schema';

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
