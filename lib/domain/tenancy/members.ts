import { sql } from 'drizzle-orm';
import type { TenantContext } from './context';
import { ConflictError, NotFoundError } from './errors';
import type { Role } from './permissions';
import type { StaffColor, UpdateMemberInput } from './schema';

// Team reads + profile-fact updates (07-workflows/05 §2.8). Role
// changes and (de)activation live in their own modules; this file
// owns the list/detail reads the team pages render and the
// display-name/colour edits behind team:write.

export interface MemberRecord {
  id: string;
  email: string;
  displayName: string;
  role: Role;
  phone: string | null;
  deactivatedAt: string | null;
  joinedAt: string | null;
  staffProfileId: string | null;
  color: StaffColor | null;
  isBookable: boolean;
  defaultLocationId: string | null;
  serviceIds: string[];
  serviceCount: number;
}

interface MemberRow {
  id: string;
  email: string;
  display_name: string;
  role: Role;
  phone: string | null;
  deactivated_at: string | null;
  joined_at: string | null;
  staff_profile_id: string | null;
  color: string | null;
  is_bookable: boolean | null;
  default_location_id: string | null;
}

const MEMBER_COLUMNS = sql`
  m.id::text as id,
  m.email::text as email,
  m.display_name,
  m.role::text as role,
  m.phone,
  m.deactivated_at::text as deactivated_at,
  m.joined_at::text as joined_at,
  sp.id::text as staff_profile_id,
  sp.color,
  sp.is_bookable,
  sp.default_location_id::text as default_location_id
`;

function toMemberRecord(row: MemberRow, serviceIds: string[]): MemberRecord {
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    role: row.role,
    phone: row.phone,
    deactivatedAt: row.deactivated_at,
    joinedAt: row.joined_at,
    staffProfileId: row.staff_profile_id,
    color: (row.color as StaffColor | null) ?? null,
    isBookable: row.is_bookable ?? false,
    defaultLocationId: row.default_location_id,
    serviceIds,
    serviceCount: serviceIds.length,
  };
}

async function serviceIdsByProfile(
  ctx: TenantContext,
  profileIds: string[],
): Promise<Map<string, string[]>> {
  const byProfile = new Map<string, string[]>();
  if (profileIds.length === 0) {
    return byProfile;
  }
  // No array parameter: the subquery scopes to this tenant's profiles
  // and the JS filter keeps the caller's set (lists are tenant-sized).
  const wanted = new Set(profileIds);
  const rows = (await ctx.db.execute(sql`
    select staff_profile_id::text as staff_profile_id,
           service_id::text as service_id
      from public.staff_services
     where tenant_id = ${ctx.tenantId}
       and staff_profile_id in (
         select id from public.staff_profiles where tenant_id = ${ctx.tenantId}
       )
  `)) as unknown as Array<{ staff_profile_id: string; service_id: string }>;
  for (const row of rows) {
    if (!wanted.has(row.staff_profile_id)) {
      continue;
    }
    const list = byProfile.get(row.staff_profile_id) ?? [];
    list.push(row.service_id);
    byProfile.set(row.staff_profile_id, list);
  }
  return byProfile;
}

export async function listMembers(
  ctx: TenantContext,
): Promise<MemberRecord[]> {
  const rows = (await ctx.db.execute(sql`
    select ${MEMBER_COLUMNS}
      from public.members m
      left join public.staff_profiles sp
        on sp.member_id = m.id and sp.tenant_id = m.tenant_id
     where m.tenant_id = ${ctx.tenantId}
     order by (m.deactivated_at is not null) asc, m.display_name asc, m.created_at asc
  `)) as unknown as MemberRow[];
  const profileIds = rows
    .map((row) => row.staff_profile_id)
    .filter((id): id is string => id !== null);
  const byProfile = await serviceIdsByProfile(ctx, profileIds);
  return rows.map((row) =>
    toMemberRecord(
      row,
      row.staff_profile_id ? (byProfile.get(row.staff_profile_id) ?? []) : [],
    ),
  );
}

export async function loadMember(
  ctx: TenantContext,
  memberId: string,
): Promise<MemberRecord | null> {
  const rows = (await ctx.db.execute(sql`
    select ${MEMBER_COLUMNS}
      from public.members m
      left join public.staff_profiles sp
        on sp.member_id = m.id and sp.tenant_id = m.tenant_id
     where m.id = ${memberId} and m.tenant_id = ${ctx.tenantId}
     limit 1
  `)) as unknown as MemberRow[];
  const row = rows[0];
  if (!row) {
    return null;
  }
  const byProfile = await serviceIdsByProfile(
    ctx,
    row.staff_profile_id ? [row.staff_profile_id] : [],
  );
  return toMemberRecord(
    row,
    row.staff_profile_id ? (byProfile.get(row.staff_profile_id) ?? []) : [],
  );
}

export async function countActiveOwners(
  ctx: TenantContext,
): Promise<number> {
  const rows = (await ctx.db.execute(sql`
    select count(*)::int as n
      from public.members
     where tenant_id = ${ctx.tenantId}
       and role = 'owner'
       and deactivated_at is null
  `)) as unknown as Array<{ n: number }>;
  return rows[0]?.n ?? 0;
}

// display_name (members) + colour (staff_profiles) edits behind
// team:write (RLS backstop). A member without a staff profile has no
// colour to set — the UI hides the control for them.
export async function updateMemberDetails(
  ctx: TenantContext,
  input: UpdateMemberInput,
): Promise<{ memberId: string }> {
  const existing = await loadMember(ctx, input.memberId);
  if (!existing) {
    throw new NotFoundError('Member not found in this workspace.');
  }
  if (input.displayName !== undefined) {
    await ctx.db.execute(sql`
      update public.members
         set display_name = ${input.displayName}
       where id = ${input.memberId} and tenant_id = ${ctx.tenantId}
    `);
  }
  if (input.color !== undefined) {
    if (!existing.staffProfileId) {
      throw new ConflictError(
        'This member has no staff profile, so there is no colour to set.',
        { color: 'This member has no staff profile' },
      );
    }
    await ctx.db.execute(sql`
      update public.staff_profiles
         set color = ${input.color}
       where member_id = ${input.memberId} and tenant_id = ${ctx.tenantId}
    `);
  }
  return { memberId: input.memberId };
}
