import { sql } from 'drizzle-orm';
import type { TenantContext } from '../tenancy/context';
import { listLocations, type LocationRecord } from '../tenancy/locations';
import { loadBusinessSettings, type BusinessSettingsRecord } from '../tenancy/updateBusinessSettings';
import type { OnboardingFacts } from './progress';

// Onboarding page data (plain server read, not an action): one
// withTenant transaction's worth of facts the wizard renders from.
// The handler core (lib/actions/handlers.ts) owns the withTenant
// wrapper + the tenantless reference-data branch.

export interface OnboardingServiceRecord {
  id: string;
  name: string;
  durationMinutes: number;
  priceMinorUnits: number;
  categoryName: string | null;
}

export interface OnboardingMemberRecord {
  id: string;
  displayName: string;
  email: string;
  role: string;
}

export interface OnboardingData {
  tenant: BusinessSettingsRecord;
  locations: LocationRecord[];
  services: OnboardingServiceRecord[];
  members: OnboardingMemberRecord[];
  pendingInvitationCount: number;
  facts: OnboardingFacts;
}

export async function loadOnboardingData(
  ctx: TenantContext,
): Promise<OnboardingData> {
  const tenant = await loadBusinessSettings(ctx);
  if (!tenant) {
    throw new Error('loadOnboardingData: tenant row missing');
  }
  const locations = await listLocations(ctx);

  const serviceRows = (await ctx.db.execute(sql`
    select s.id::text as id, s.name, s.duration_minutes,
           s.price_minor, c.name as category_name
      from public.services s
      left join public.service_categories c on c.id = s.category_id
     where s.tenant_id = ${ctx.tenantId} and s.archived_at is null
     order by s.position asc, s.created_at asc
  `)) as unknown as Array<{
    id: string;
    name: string;
    duration_minutes: number;
    price_minor: number;
    category_name: string | null;
  }>;
  const services: OnboardingServiceRecord[] = serviceRows.map((row) => ({
    id: row.id,
    name: row.name,
    durationMinutes: row.duration_minutes,
    priceMinorUnits: row.price_minor,
    categoryName: row.category_name,
  }));

  const memberRows = (await ctx.db.execute(sql`
    select id::text as id, display_name, email::text as email, role::text as role
      from public.members
     where tenant_id = ${ctx.tenantId} and deactivated_at is null
     order by created_at asc
  `)) as unknown as Array<{
    id: string;
    display_name: string;
    email: string;
    role: string;
  }>;
  const members: OnboardingMemberRecord[] = memberRows.map((row) => ({
    id: row.id,
    displayName: row.display_name,
    email: row.email,
    role: row.role,
  }));

  const invitationRows = (await ctx.db.execute(sql`
    select count(*)::int as n
      from public.invitations
     where tenant_id = ${ctx.tenantId}
       and accepted_at is null
       and expires_at > now()
  `)) as unknown as Array<{ n: number }>;
  const pendingInvitationCount = invitationRows[0]?.n ?? 0;

  const hasLocationWithHours = locations.some(
    (location) =>
      Object.values(location.hours).some((ranges) => ranges.length > 0),
  );

  return {
    tenant,
    locations,
    services,
    members,
    pendingInvitationCount,
    facts: {
      hasTenant: true,
      businessName: tenant.name,
      hasLocationWithHours,
      serviceCount: services.length,
      memberCount: members.length,
      pendingInvitationCount,
    },
  };
}
