// Prerequisite: run `npm run db:reset` first (migrations through
// 0005 applied — catalog tables exist; appointments/visits do NOT,
// which is exactly what the slug/timezone/currency seam tests pin:
// absent relation ⇒ change allowed today).
//
// Phase 3 proof with handler cores driven directly (fabricated
// SessionContext + real DB): role-change guards (exact-owner
// promote, self-role refusal, last-owner domain + trigger),
// deactivation incl. self-session-end, business-settings seams +
// brand contrast, location CRUD + hours validation, template apply
// price conversion per currency exponent (USD + JPY), manual
// service validation, staff-services replacement, and onboarding
// facts derived from seeded rows.
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, describe, expect, it } from 'vitest';
import {
  applyTemplateHandler,
  changeMemberRoleHandler,
  createLocationHandler,
  createServiceHandler,
  deactivateMemberHandler,
  deleteLocationHandler,
  reactivateMemberHandler,
  setStaffServicesHandler,
  updateBusinessSettingsHandler,
  updateLocationHandler,
} from '../../lib/actions/handlers';
import type { SessionContext } from '../../lib/auth/session';
import { getDb, getDirectDb } from '../../lib/db/client';
import { withPrivileged } from '../../lib/db/privileged';
import { withTenant } from '../../lib/db/withTenant';
import { createTenant } from '../../lib/domain/tenancy/createTenant';
import { loadOnboardingData } from '../../lib/domain/onboarding/loadData';
import type { Role } from '../../lib/domain/tenancy/permissions';

const DIRECT_DATABASE_URL =
  process.env.DATABASE_URL_DIRECT ??
  process.env.DATABASE_URL ??
  'postgres://postgres@127.0.0.1:5432/bookwise';

const sqlDirect = postgres(DIRECT_DATABASE_URL);
const tenantIds: string[] = [];
const authUserIds: string[] = [];

interface Workspace {
  tenantId: string;
  slug: string;
  ownerUserId: string;
  ownerMemberId: string;
  locationId: string;
}

function uniq(prefix: string): string {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}

async function deleteTenantWithMembers(id: string): Promise<void> {
  await sqlDirect`alter table public.members disable trigger tg_members__ensure_owner`;
  try {
    await sqlDirect`delete from public.tenants where id = ${id}`;
  } finally {
    await sqlDirect`alter table public.members enable trigger tg_members__ensure_owner`;
  }
}

async function makeWorkspace(
  opts: { currency?: string } = {},
): Promise<Workspace> {
  const suffix = randomUUID().slice(0, 8);
  const ownerUserId = randomUUID();
  const ownerEmail = `owner-${suffix}@example.test`;
  await sqlDirect`
    insert into auth.users (id, email) values (${ownerUserId}, ${ownerEmail})
  `;
  authUserIds.push(ownerUserId);

  const result = await withPrivileged(async ({ db }) =>
    createTenant(db, {
      userId: ownerUserId,
      email: ownerEmail,
      displayName: 'Olivia Owner',
      name: `Workspace ${suffix}`,
      timezone: 'UTC',
      currency: opts.currency ?? 'USD',
      locale: 'en-US',
    }),
  );
  tenantIds.push(result.tenantId);

  const [member] = await sqlDirect<{ id: string }[]>`
    select id::text as id from public.members
     where tenant_id = ${result.tenantId} and role = 'owner'
  `;
  const [location] = await sqlDirect<{ id: string }[]>`
    select id::text as id from public.locations
     where tenant_id = ${result.tenantId}
  `;
  if (!member || !location) {
    throw new Error('makeWorkspace: owner member/location missing');
  }
  return {
    tenantId: result.tenantId,
    slug: result.slug,
    ownerUserId,
    ownerMemberId: member.id,
    locationId: location.id,
  };
}

async function insertMember(
  ws: Workspace,
  role: Role,
): Promise<{ memberId: string; userId: string; email: string }> {
  const userId = randomUUID();
  const email = `${uniq(role)}@example.test`;
  await sqlDirect`
    insert into auth.users (id, email) values (${userId}, ${email})
  `;
  authUserIds.push(userId);
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.members
      (tenant_id, user_id, email, display_name, role, joined_at)
    values (${ws.tenantId}, ${userId}, ${email}, ${`Member ${role}`}, ${role}, now())
    returning id::text as id
  `;
  if (!row) {
    throw new Error('insertMember: no row returned');
  }
  return { memberId: row.id, userId, email };
}

function ownerCtx(ws: Workspace): SessionContext {
  return {
    userId: ws.ownerUserId,
    tenantId: ws.tenantId,
    memberId: ws.ownerMemberId,
    role: 'owner',
    actorType: 'member',
  };
}

function memberCtx(
  ws: Workspace,
  member: { memberId: string; userId: string },
  role: Role,
): SessionContext {
  return {
    userId: member.userId,
    tenantId: ws.tenantId,
    memberId: member.memberId,
    role,
    actorType: 'member',
  };
}

afterAll(async () => {
  try {
    for (const id of [...tenantIds]) {
      await deleteTenantWithMembers(id);
    }
    for (const id of authUserIds) {
      await sqlDirect`delete from auth.users where id = ${id}`;
    }
  } finally {
    await sqlDirect.end();
    await getDb().$client.end();
    await getDirectDb().$client.end();
  }
});

describe('changeMemberRole guards', () => {
  it('manager promoting to owner is forbidden (exact-owner rule)', async () => {
    const ws = await makeWorkspace();
    const manager = await insertMember(ws, 'manager');
    const staff = await insertMember(ws, 'staff');
    const result = await changeMemberRoleHandler(
      { resolveContext: async () => memberCtx(ws, manager, 'manager') },
      { memberId: staff.memberId, role: 'owner' },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('forbidden');
  });

  it('owner promoting staff to manager returns the capability delta', async () => {
    const ws = await makeWorkspace();
    const staff = await insertMember(ws, 'staff');
    const result = await changeMemberRoleHandler(
      { resolveContext: async () => ownerCtx(ws) },
      { memberId: staff.memberId, role: 'manager' },
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.previousRole).toBe('staff');
      expect(result.data.role).toBe('manager');
      expect(result.data.added).toContain('team:write');
      expect(result.data.added).toContain('settings:write');
      expect(result.data.removed).toContain('appointment:read:own');
    }
    const [row] = await sqlDirect<{ role: string }[]>`
      select role::text as role from public.members where id = ${staff.memberId}
    `;
    expect(row?.role).toBe('manager');
  });

  it('self role change refused (auth-09)', async () => {
    const ws = await makeWorkspace();
    const result = await changeMemberRoleHandler(
      { resolveContext: async () => ownerCtx(ws) },
      { memberId: ws.ownerMemberId, role: 'manager' },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('forbidden');
      expect(result.message).toContain("can't change your own role");
    }
  });

  it('demoting the last owner refused by domain (manager actor)', async () => {
    const ws = await makeWorkspace();
    const manager = await insertMember(ws, 'manager');
    const result = await changeMemberRoleHandler(
      { resolveContext: async () => memberCtx(ws, manager, 'manager') },
      { memberId: ws.ownerMemberId, role: 'staff' },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('conflict');
      expect(result.message).toContain('at least one active owner');
    }
  });

  it('demoting an owner succeeds when another owner remains', async () => {
    const ws = await makeWorkspace();
    const secondOwner = await insertMember(ws, 'owner');
    const result = await changeMemberRoleHandler(
      { resolveContext: async () => ownerCtx(ws) },
      { memberId: secondOwner.memberId, role: 'manager' },
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.removed).toContain('settings:danger');
    }
  });

  it('DB trigger backstops a direct last-owner demote', async () => {
    const ws = await makeWorkspace();
    await expect(
      sqlDirect`
        update public.members set role = 'staff' where id = ${ws.ownerMemberId}
      `,
    ).rejects.toThrow(/at least one active owner/);
  });
});

describe('deactivate / reactivate', () => {
  it('owner deactivates staff; reactivate restores', async () => {
    const ws = await makeWorkspace();
    const staff = await insertMember(ws, 'staff');
    const off = await deactivateMemberHandler(
      { resolveContext: async () => ownerCtx(ws) },
      { memberId: staff.memberId },
    );
    expect(off.ok).toBe(true);
    if (off.ok) expect(off.data.sessionEnd).toBe(false);
    const [row] = await sqlDirect<{ off: boolean }[]>`
      select (deactivated_at is not null) as off
        from public.members where id = ${staff.memberId}
    `;
    expect(row?.off).toBe(true);

    const on = await reactivateMemberHandler(
      { resolveContext: async () => ownerCtx(ws) },
      { memberId: staff.memberId },
    );
    expect(on.ok).toBe(true);
    const [row2] = await sqlDirect<{ off: boolean }[]>`
      select (deactivated_at is not null) as off
        from public.members where id = ${staff.memberId}
    `;
    expect(row2?.off).toBe(false);
  });

  it('staff self-deactivate allowed and flags sessionEnd', async () => {
    const ws = await makeWorkspace();
    const staff = await insertMember(ws, 'staff');
    const result = await deactivateMemberHandler(
      { resolveContext: async () => memberCtx(ws, staff, 'staff') },
      { memberId: staff.memberId },
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.sessionEnd).toBe(true);
  });

  it('last-owner self-deactivate refused', async () => {
    const ws = await makeWorkspace();
    const result = await deactivateMemberHandler(
      { resolveContext: async () => ownerCtx(ws) },
      { memberId: ws.ownerMemberId },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('conflict');
      expect(result.message).toContain('at least one active owner');
    }
  });

  it('staff cannot deactivate someone else (team:write gate before parse)', async () => {
    const ws = await makeWorkspace();
    const staff = await insertMember(ws, 'staff');
    const other = await insertMember(ws, 'staff');
    const result = await deactivateMemberHandler(
      { resolveContext: async () => memberCtx(ws, staff, 'staff') },
      { memberId: other.memberId },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('forbidden');
  });
});

describe('business settings seams', () => {
  it('slug change allowed while appointments table absent, persisted', async () => {
    const ws = await makeWorkspace();
    const nextSlug = uniq('renamed');
    const result = await updateBusinessSettingsHandler(
      { resolveContext: async () => ownerCtx(ws) },
      { slug: nextSlug },
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.changedFields).toContain('slug');
    const [row] = await sqlDirect<{ slug: string }[]>`
      select slug::text as slug from public.tenants where id = ${ws.tenantId}
    `;
    expect(row?.slug).toBe(nextSlug);
  });

  it('taken slug conflicts with fieldErrors.slug', async () => {
    const ws = await makeWorkspace();
    const other = await makeWorkspace();
    const result = await updateBusinessSettingsHandler(
      { resolveContext: async () => ownerCtx(ws) },
      { slug: other.slug },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('conflict');
      expect(result.fieldErrors?.slug).toBeTruthy();
    }
  });

  it('timezone change allowed under the seam (no appointments yet)', async () => {
    const ws = await makeWorkspace();
    const result = await updateBusinessSettingsHandler(
      { resolveContext: async () => ownerCtx(ws) },
      { timezone: 'Europe/London' },
    );
    expect(result.ok).toBe(true);
    const [row] = await sqlDirect<{ timezone: string }[]>`
      select timezone from public.tenants where id = ${ws.tenantId}
    `;
    expect(row?.timezone).toBe('Europe/London');
  });

  it('poor-contrast brand colour refused with measured ratio (S6)', async () => {
    const ws = await makeWorkspace();
    const result = await updateBusinessSettingsHandler(
      { resolveContext: async () => ownerCtx(ws) },
      { brandColor: '#f5e663' },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('validation_failed');
      expect(result.fieldErrors?.brandColor).toMatch(
        /White text on this colour is \d+\.\d:1/,
      );
    }
  });

  it('valid multi-field update names changed fields', async () => {
    const ws = await makeWorkspace();
    const result = await updateBusinessSettingsHandler(
      { resolveContext: async () => ownerCtx(ws) },
      { name: 'Renamed Co', phone: '+44 20 7946 0000', brandColor: '#0b3d91' },
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.changedFields).toEqual(
        expect.arrayContaining(['name', 'phone', 'brandColor']),
      );
    }
  });
});

describe('locations CRUD + hours validation', () => {
  const basePayload = {
    name: 'Second site',
    timezone: 'UTC',
    addressLine1: '1 High St',
    city: 'Leeds',
    phone: '+44 113 000 0000',
    hours: { mon: [['09:00', '17:00']], tue: [['09:00', '17:00']] },
  };

  it('create + update hours work', async () => {
    const ws = await makeWorkspace();
    const created = await createLocationHandler(
      { resolveContext: async () => ownerCtx(ws) },
      basePayload,
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const updated = await updateLocationHandler(
      { resolveContext: async () => ownerCtx(ws) },
      {
        ...basePayload,
        locationId: created.data.locationId,
        hours: { mon: [['09:00', '12:00']] },
      },
    );
    expect(updated.ok).toBe(true);
    const [row] = await sqlDirect<{ hours: string }[]>`
      select hours::text as hours from public.locations
       where id = ${created.data.locationId}
    `;
    expect(row?.hours).toContain('09:00');
    expect(row?.hours).not.toContain('17:00');
  });

  it('overlapping hours rejected on fieldErrors.hours', async () => {
    const ws = await makeWorkspace();
    const result = await createLocationHandler(
      { resolveContext: async () => ownerCtx(ws) },
      {
        ...basePayload,
        hours: {
          mon: [
            ['09:00', '13:00'],
            ['12:00', '17:00'],
          ],
        },
      },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('validation_failed');
      expect(result.fieldErrors?.hours).toMatch(/overlap/i);
    }
  });

  it('delete succeeds with seam count 0 and row gone', async () => {
    const ws = await makeWorkspace();
    const created = await createLocationHandler(
      { resolveContext: async () => ownerCtx(ws) },
      basePayload,
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const deleted = await deleteLocationHandler(
      { resolveContext: async () => ownerCtx(ws) },
      { locationId: created.data.locationId },
    );
    expect(deleted.ok).toBe(true);
    if (deleted.ok) expect(deleted.data.futureAppointments).toBe(0);
    const rows = await sqlDirect<{ n: number }[]>`
      select count(*)::int as n from public.locations
       where id = ${created.data.locationId}
    `;
    expect(rows[0]?.n).toBe(0);
  });
});

describe('templates + manual services', () => {
  it('barber template creates services at USD minor prices', async () => {
    const ws = await makeWorkspace();
    const result = await applyTemplateHandler(
      { resolveContext: async () => ownerCtx(ws) },
      { segment: 'barber' },
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.created).toBe(5);
    const [row] = await sqlDirect<{ price_minor: number; n: number }[]>`
      select price_minor::int as price_minor,
             (select count(*)::int from public.services
               where tenant_id = ${ws.tenantId} and archived_at is null) as n
        from public.services
       where tenant_id = ${ws.tenantId} and name = 'Haircut'
    `;
    expect(row?.price_minor).toBe(4500);
    expect(row?.n).toBe(5);
  });

  it('JPY tenant template converts at exponent 0', async () => {
    const ws = await makeWorkspace({ currency: 'JPY' });
    const result = await applyTemplateHandler(
      { resolveContext: async () => ownerCtx(ws) },
      { segment: 'nails' },
    );
    expect(result.ok).toBe(true);
    const [row] = await sqlDirect<{ price_minor: number }[]>`
      select price_minor::int as price_minor from public.services
       where tenant_id = ${ws.tenantId} and name = 'Gel manicure'
    `;
    expect(row?.price_minor).toBe(45);
  });

  it('manual service: duration not multiple of 5 rejected; valid price converts', async () => {
    const ws = await makeWorkspace();
    const bad = await createServiceHandler(
      { resolveContext: async () => ownerCtx(ws) },
      {
        name: 'Odd duration',
        durationMinutes: 7,
        priceMajor: '10.00',
        bufferAfterMinutes: 5,
      },
    );
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.code).toBe('validation_failed');
      expect(bad.fieldErrors?.durationMinutes).toBeTruthy();
    }

    const good = await createServiceHandler(
      { resolveContext: async () => ownerCtx(ws) },
      {
        name: 'Manual cut',
        durationMinutes: 30,
        priceMajor: '19.99',
        bufferAfterMinutes: 5,
        categoryName: 'Haircuts',
      },
    );
    expect(good.ok).toBe(true);
    const [row] = await sqlDirect<{ price_minor: number }[]>`
      select price_minor::int as price_minor from public.services
       where tenant_id = ${ws.tenantId} and name = 'Manual cut'
    `;
    expect(row?.price_minor).toBe(1999);
  });
});

describe('setStaffServices', () => {
  it('replaces staff_services rows for a bookable member', async () => {
    const ws = await makeWorkspace();
    const applied = await applyTemplateHandler(
      { resolveContext: async () => ownerCtx(ws) },
      { segment: 'barber' },
    );
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;
    const [first, second] = applied.data.serviceIds as [string, string];

    const result = await setStaffServicesHandler(
      { resolveContext: async () => ownerCtx(ws) },
      { memberId: ws.ownerMemberId, serviceIds: [first, second] },
    );
    expect(result.ok).toBe(true);
    const rows = await sqlDirect<{ n: number }[]>`
      select count(*)::int as n from public.staff_services ss
        join public.staff_profiles sp on sp.id = ss.staff_profile_id
       where sp.member_id = ${ws.ownerMemberId}
    `;
    expect(rows[0]?.n).toBe(2);
  });

  it('member without staff profile rejected; foreign service id rejected', async () => {
    const ws = await makeWorkspace();
    const desk = await insertMember(ws, 'front_desk');
    const noProfile = await setStaffServicesHandler(
      { resolveContext: async () => ownerCtx(ws) },
      { memberId: desk.memberId, serviceIds: [] },
    );
    expect(noProfile.ok).toBe(false);
    if (!noProfile.ok) {
      expect(noProfile.code).toBe('validation_failed');
      expect(noProfile.fieldErrors?.memberId).toBeTruthy();
    }

    const foreign = await setStaffServicesHandler(
      { resolveContext: async () => ownerCtx(ws) },
      { memberId: ws.ownerMemberId, serviceIds: [randomUUID()] },
    );
    expect(foreign.ok).toBe(false);
    if (!foreign.ok) {
      expect(foreign.fieldErrors?.serviceIds).toBeTruthy();
    }
  });
});

describe('onboarding facts from seeded rows', () => {
  it('fresh tenant: no hours, no services; after location+template both flip', async () => {
    const ws = await makeWorkspace();
    const loadFacts = () =>
      withTenant(
        {
          tenantId: ws.tenantId,
          memberId: ws.ownerMemberId,
          role: 'owner',
          actorType: 'member',
          userId: ws.ownerUserId,
        },
        async (ctx) => loadOnboardingData(ctx),
      );

    const before = await loadFacts();
    expect(before.facts.hasTenant).toBe(true);
    expect(before.facts.hasLocationWithHours).toBe(false);
    expect(before.facts.serviceCount).toBe(0);

    const located = await createLocationHandler(
      { resolveContext: async () => ownerCtx(ws) },
      {
        name: 'Pop-up',
        timezone: 'UTC',
        hours: { mon: [['09:00', '17:00']] },
      },
    );
    expect(located.ok).toBe(true);
    const templated = await applyTemplateHandler(
      { resolveContext: async () => ownerCtx(ws) },
      { segment: 'massage' },
    );
    expect(templated.ok).toBe(true);

    const after = await loadFacts();
    expect(after.facts.hasLocationWithHours).toBe(true);
    expect(after.facts.serviceCount).toBe(4);
  });
});
