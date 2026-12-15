// Prerequisite: run `npm run db:reset` first (migrations through
// 0006 applied — catalog tables + staff_services delete policy;
// appointments does NOT exist, which is exactly what the
// previewServiceChange zero-seam pins). Phase 4 C-A proof drives
// the handler cores with fabricated SessionContexts over the real
// DB, mirroring workspace.test.ts patterns.
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, describe, expect, it } from 'vitest';
import {
  archiveServiceHandler,
  createAddonHandler,
  createCategoryHandler,
  createResourceHandler,
  createServiceHandler,
  previewServiceChangeHandler,
  reorderServicesHandler,
  restoreServiceHandler,
  setServiceAddonsHandler,
  setServiceResourcesHandler,
  setServiceStaffHandler,
  updateBookingSettingsHandler,
  updateServiceHandler,
} from '../../lib/actions/handlers';
import type { SessionContext } from '../../lib/auth/session';
import { getDb, getDirectDb } from '../../lib/db/client';
import { withPrivileged } from '../../lib/db/privileged';
import { withTenant } from '../../lib/db/withTenant';
import {
  listServiceAddons,
  occupiedMinutes,
} from '../../lib/domain/catalog/addons';
import { getService, listServices } from '../../lib/domain/catalog/services';
import { createTenant } from '../../lib/domain/tenancy/createTenant';
import { updateBookingSettings } from '../../lib/domain/tenancy/bookingSettings';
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

async function makeWorkspace(): Promise<Workspace> {
  const suffix = randomUUID().slice(0, 8);
  const ownerUserId = randomUUID();
  const ownerEmail = `cat-owner-${suffix}@example.test`;
  await sqlDirect`
    insert into auth.users (id, email) values (${ownerUserId}, ${ownerEmail})
  `;
  authUserIds.push(ownerUserId);

  const result = await withPrivileged(async ({ db }) =>
    createTenant(db, {
      userId: ownerUserId,
      email: ownerEmail,
      displayName: 'Olivia Owner',
      name: `Catalog ${suffix}`,
      timezone: 'UTC',
      currency: 'USD',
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
): Promise<{ memberId: string; userId: string }> {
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
  return { memberId: row.id, userId };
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

function tenantInput(ws: Workspace) {
  return {
    tenantId: ws.tenantId,
    memberId: ws.ownerMemberId,
    role: 'owner' as const,
    actorType: 'member' as const,
    userId: ws.ownerUserId,
  };
}

async function ownerStaffProfileId(ws: Workspace): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    select sp.id::text as id
      from public.staff_profiles sp
      join public.members m on m.id = sp.member_id
     where m.id = ${ws.ownerMemberId}
  `;
  if (!row) {
    throw new Error('ownerStaffProfileId: no profile');
  }
  return row.id;
}

async function makeService(
  ws: Workspace,
  overrides: Record<string, unknown> = {},
): Promise<string> {
  const result = await createServiceHandler(
    { resolveContext: async () => ownerCtx(ws) },
    {
      name: `Service ${uniq('svc')}`,
      durationMinutes: 30,
      priceMajor: '45.00',
      ...overrides,
    },
  );
  expect(result.ok).toBe(true);
  if (!result.ok) {
    throw new Error(`makeService failed: ${result.message}`);
  }
  return result.data.serviceId;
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

describe('service lifecycle', () => {
  it('create (full fields) → update → archive → restore', async () => {
    const ws = await makeWorkspace();
    const category = await createCategoryHandler(
      { resolveContext: async () => ownerCtx(ws) },
      { name: 'Hair', description: 'Cutting services' },
    );
    expect(category.ok).toBe(true);
    if (!category.ok) return;

    const created = await createServiceHandler(
      { resolveContext: async () => ownerCtx(ws) },
      {
        name: 'Signature cut',
        slug: 'signature-cut',
        categoryId: category.data.categoryId,
        kind: 'appointment',
        durationMinutes: 45,
        bufferBeforeMinutes: 5,
        bufferAfterMinutes: 10,
        priceMajor: '60.00',
        taxRateBps: 2000,
        taxInclusive: true,
        visibility: 'link',
        minNoticeMinutes: 60,
        maxAdvanceDays: 90,
        maxPerClientPerDay: 2,
        requiresApproval: false,
        depositMode: 'fixed',
        depositValueMinor: 1500,
        capacity: 1,
        color: 'data-3',
        description: 'The full works',
      },
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const serviceId = created.data.serviceId;

    const [row] = await sqlDirect<
      Array<{
        price_minor: number;
        slug: string;
        visibility: string;
        deposit_value_minor: number;
      }>
    >`
      select price_minor::int as price_minor, slug::text as slug,
             visibility::text as visibility,
             deposit_value_minor::int as deposit_value_minor
        from public.services where id = ${serviceId}
    `;
    expect(row?.price_minor).toBe(6000);
    expect(row?.slug).toBe('signature-cut');
    expect(row?.visibility).toBe('link');
    expect(row?.deposit_value_minor).toBe(1500);

    const updated = await updateServiceHandler(
      { resolveContext: async () => ownerCtx(ws) },
      {
        serviceId,
        slug: 'signature-cut-plus',
        priceMajor: '65.50',
        name: 'Signature cut plus',
      },
    );
    expect(updated.ok).toBe(true);
    if (updated.ok) {
      expect(updated.data.changedFields).toEqual(
        expect.arrayContaining(['slug', 'priceMajor', 'name']),
      );
    }
    const [row2] = await sqlDirect<
      Array<{ price_minor: number; slug: string }>
    >`
      select price_minor::int as price_minor, slug::text as slug
        from public.services where id = ${serviceId}
    `;
    expect(row2?.price_minor).toBe(6550);
    expect(row2?.slug).toBe('signature-cut-plus');

    const archived = await archiveServiceHandler(
      { resolveContext: async () => ownerCtx(ws) },
      { serviceId },
    );
    expect(archived.ok).toBe(true);
    const active = await withTenant(tenantInput(ws), async (ctx) =>
      listServices(ctx),
    );
    expect(active.map((s) => s.id)).not.toContain(serviceId);
    const all = await withTenant(tenantInput(ws), async (ctx) =>
      listServices(ctx, true),
    );
    expect(all.map((s) => s.id)).toContain(serviceId);

    const restored = await restoreServiceHandler(
      { resolveContext: async () => ownerCtx(ws) },
      { serviceId },
    );
    expect(restored.ok).toBe(true);
    const [row3] = await sqlDirect<{ archived_at: string | null }[]>`
      select archived_at::text as archived_at
        from public.services where id = ${serviceId}
    `;
    expect(row3?.archived_at).toBeNull();
  });

  it('explicit slug conflict lands on fieldErrors.slug (create + update)', async () => {
    const ws = await makeWorkspace();
    const first = await makeService(ws, { slug: 'taken-slug' });

    const dupCreate = await createServiceHandler(
      { resolveContext: async () => ownerCtx(ws) },
      {
        name: 'Copycat',
        slug: 'taken-slug',
        durationMinutes: 30,
        priceMajor: '10.00',
      },
    );
    expect(dupCreate.ok).toBe(false);
    if (!dupCreate.ok) {
      expect(dupCreate.code).toBe('validation_failed');
      expect(dupCreate.fieldErrors?.slug).toBeTruthy();
    }

    const second = await makeService(ws);
    const dupUpdate = await updateServiceHandler(
      { resolveContext: async () => ownerCtx(ws) },
      { serviceId: second, slug: 'taken-slug' },
    );
    expect(dupUpdate.ok).toBe(false);
    if (!dupUpdate.ok) {
      expect(dupUpdate.fieldErrors?.slug).toBeTruthy();
    }
    // Self-update with the same slug is not a conflict.
    const self = await updateServiceHandler(
      { resolveContext: async () => ownerCtx(ws) },
      { serviceId: first, slug: 'taken-slug', name: 'Renamed first' },
    );
    expect(self.ok).toBe(true);
  });

  it('reorder rewrites positions', async () => {
    const ws = await makeWorkspace();
    const a = await makeService(ws, { name: 'Alpha' });
    const b = await makeService(ws, { name: 'Beta' });
    const c = await makeService(ws, { name: 'Gamma' });

    const reordered = await reorderServicesHandler(
      { resolveContext: async () => ownerCtx(ws) },
      { orderedIds: [c, a, b] },
    );
    expect(reordered.ok).toBe(true);

    const rows = await sqlDirect<Array<{ name: string }>>`
      select name from public.services
       where tenant_id = ${ws.tenantId} and archived_at is null
       order by position asc
    `;
    expect(rows.map((r) => r.name)).toEqual(['Gamma', 'Alpha', 'Beta']);
  });

  it('deposit + capacity consistency reject at the handler', async () => {
    const ws = await makeWorkspace();
    const badDeposit = await createServiceHandler(
      { resolveContext: async () => ownerCtx(ws) },
      {
        name: 'Bad deposit',
        durationMinutes: 30,
        priceMajor: '10.00',
        depositMode: 'fixed',
      },
    );
    expect(badDeposit.ok).toBe(false);
    if (!badDeposit.ok) {
      expect(badDeposit.fieldErrors?.depositValueMinor).toBeTruthy();
    }

    const badClass = await createServiceHandler(
      { resolveContext: async () => ownerCtx(ws) },
      {
        name: 'Tiny class',
        durationMinutes: 30,
        priceMajor: '10.00',
        kind: 'class',
        capacity: 1,
      },
    );
    expect(badClass.ok).toBe(false);
    if (!badClass.ok) {
      expect(badClass.fieldErrors?.capacity).toBeTruthy();
    }
  });
});

describe('staff assignment replace + overrides', () => {
  it('setServiceStaff replaces the set and persists overrides', async () => {
    const ws = await makeWorkspace();
    const serviceId = await makeService(ws);
    const profileId = await ownerStaffProfileId(ws);

    const set = await setServiceStaffHandler(
      { resolveContext: async () => ownerCtx(ws) },
      {
        serviceId,
        assignments: [
          {
            staffProfileId: profileId,
            durationMinutes: 40,
            priceMinor: 3900,
            isAvailable: false,
          },
        ],
      },
    );
    expect(set.ok).toBe(true);

    const [row] = await sqlDirect<
      Array<{
        duration_minutes: number;
        price_minor: number;
        is_available: boolean;
      }>
    >`
      select duration_minutes, price_minor::int as price_minor, is_available
        from public.staff_services
       where service_id = ${serviceId} and staff_profile_id = ${profileId}
    `;
    expect(row?.duration_minutes).toBe(40);
    expect(row?.price_minor).toBe(3900);
    expect(row?.is_available).toBe(false);

    // Replace with bare assignment: overrides reset to null/true.
    const replaced = await setServiceStaffHandler(
      { resolveContext: async () => ownerCtx(ws) },
      { serviceId, assignments: [{ staffProfileId: profileId }] },
    );
    expect(replaced.ok).toBe(true);
    const [row2] = await sqlDirect<
      Array<{
        duration_minutes: number | null;
        price_minor: number | null;
        is_available: boolean;
      }>
    >`
      select duration_minutes, price_minor::int as price_minor, is_available
        from public.staff_services
       where service_id = ${serviceId} and staff_profile_id = ${profileId}
    `;
    expect(row2?.duration_minutes).toBeNull();
    expect(row2?.price_minor).toBeNull();
    expect(row2?.is_available).toBe(true);

    const foreign = await setServiceStaffHandler(
      { resolveContext: async () => ownerCtx(ws) },
      {
        serviceId,
        assignments: [{ staffProfileId: randomUUID() }],
      },
    );
    expect(foreign.ok).toBe(false);
    if (!foreign.ok) {
      expect(foreign.fieldErrors?.assignments).toBeTruthy();
    }
  });
});

describe('resources replace-set', () => {
  it('links persist requirement values; empty replace clears', async () => {
    const ws = await makeWorkspace();
    const serviceId = await makeService(ws);

    const room = await createResourceHandler(
      { resolveContext: async () => ownerCtx(ws) },
      { locationId: ws.locationId, name: 'Room 1', kind: 'room' },
    );
    expect(room.ok).toBe(true);
    if (!room.ok) return;
    const chair = await createResourceHandler(
      { resolveContext: async () => ownerCtx(ws) },
      { locationId: ws.locationId, name: 'Chair 2', kind: 'chair' },
    );
    expect(chair.ok).toBe(true);
    if (!chair.ok) return;

    const badLocation = await createResourceHandler(
      { resolveContext: async () => ownerCtx(ws) },
      { locationId: randomUUID(), name: 'Nowhere', kind: 'room' },
    );
    expect(badLocation.ok).toBe(false);
    if (!badLocation.ok) {
      expect(badLocation.fieldErrors?.locationId).toBeTruthy();
    }

    const linked = await setServiceResourcesHandler(
      { resolveContext: async () => ownerCtx(ws) },
      {
        serviceId,
        links: [
          { resourceId: room.data.resourceId, requirement: 'required' },
          { resourceId: chair.data.resourceId, requirement: 'optional' },
        ],
      },
    );
    expect(linked.ok).toBe(true);
    const rows = await sqlDirect<Array<{ requirement: string }>>`
      select requirement::text as requirement
        from public.service_resources
       where service_id = ${serviceId}
       order by requirement asc
    `;
    expect(rows.map((r) => r.requirement)).toEqual(['optional', 'required']);

    const cleared = await setServiceResourcesHandler(
      { resolveContext: async () => ownerCtx(ws) },
      { serviceId, links: [] },
    );
    expect(cleared.ok).toBe(true);
    const [count] = await sqlDirect<{ n: number }[]>`
      select count(*)::int as n from public.service_resources
       where service_id = ${serviceId}
    `;
    expect(count?.n).toBe(0);
  });
});

describe('addons link + occupiedMinutes', () => {
  it('links persist positions and occupied math sums buffers+addons', async () => {
    const ws = await makeWorkspace();
    const serviceId = await makeService(ws, {
      bufferBeforeMinutes: 5,
      bufferAfterMinutes: 10,
    });
    const a1 = await createAddonHandler(
      { resolveContext: async () => ownerCtx(ws) },
      { name: 'Extra massage', durationMinutes: 15, priceMajor: '10.00' },
    );
    expect(a1.ok).toBe(true);
    if (!a1.ok) return;
    const a2 = await createAddonHandler(
      { resolveContext: async () => ownerCtx(ws) },
      { name: 'Aromatherapy', durationMinutes: 5, priceMajor: '5.00' },
    );
    expect(a2.ok).toBe(true);
    if (!a2.ok) return;

    const linked = await setServiceAddonsHandler(
      { resolveContext: async () => ownerCtx(ws) },
      {
        serviceId,
        links: [
          { addonId: a2.data.addonId, position: 1 },
          { addonId: a1.data.addonId, position: 0 },
        ],
      },
    );
    expect(linked.ok).toBe(true);

    const occupied = await withTenant(tenantInput(ws), async (ctx) => {
      const service = await getService(ctx, serviceId);
      const links = await listServiceAddons(ctx, serviceId);
      const durations = links.map((link) =>
        link.addonId === a1.data.addonId
          ? { durationMinutes: 15 }
          : { durationMinutes: 5 },
      );
      return {
        positionOrder: links.map((link) => link.position),
        minutes: occupiedMinutes(
          {
            durationMinutes: service.durationMinutes,
            bufferBeforeMinutes: service.bufferBeforeMinutes,
            bufferAfterMinutes: service.bufferAfterMinutes,
          },
          durations,
        ),
      };
    });
    expect(occupied.positionOrder).toEqual([0, 1]);
    // 5 before + 30 service + 15 + 5 addons + 10 after.
    expect(occupied.minutes).toBe(65);
  });
});

describe('booking settings', () => {
  it('update persists and names changed fields; bad values rejected', async () => {
    const ws = await makeWorkspace();
    const updated = await updateBookingSettingsHandler(
      { resolveContext: async () => ownerCtx(ws) },
      {
        slotGranularityMinutes: 10,
        minNoticeMinutes: 240,
        allowGuestBooking: false,
        holdMinutes: 15,
      },
    );
    expect(updated.ok).toBe(true);
    if (updated.ok) {
      expect(updated.data.changedFields).toEqual(
        expect.arrayContaining([
          'slotGranularityMinutes',
          'minNoticeMinutes',
          'allowGuestBooking',
          'holdMinutes',
        ]),
      );
    }
    const [row] = await sqlDirect<
      Array<{
        slot_granularity_minutes: number;
        min_notice_minutes: number;
        allow_guest_booking: boolean;
      }>
    >`
      select slot_granularity_minutes, min_notice_minutes, allow_guest_booking
        from public.tenants where id = ${ws.tenantId}
    `;
    expect(row?.slot_granularity_minutes).toBe(10);
    expect(row?.min_notice_minutes).toBe(240);
    expect(row?.allow_guest_booking).toBe(false);

    const badEnum = await updateBookingSettingsHandler(
      { resolveContext: async () => ownerCtx(ws) },
      { slotGranularityMinutes: 7 },
    );
    expect(badEnum.ok).toBe(false);
    if (!badEnum.ok) {
      expect(badEnum.code).toBe('validation_failed');
      expect(badEnum.fieldErrors?.slotGranularityMinutes).toBeTruthy();
    }

    // Domain re-validation (direct call, schema bypassed):
    await expect(
      withTenant(tenantInput(ws), async (ctx) =>
        updateBookingSettings(ctx, { holdMinutes: 99 }),
      ),
    ).rejects.toThrowError(/Hold must be between 5 and 30/);
  });
});

describe('preview seam + capability gate', () => {
  it('previewServiceChange returns the zero shape while appointments is absent', async () => {
    const ws = await makeWorkspace();
    const serviceId = await makeService(ws);
    const preview = await previewServiceChangeHandler(
      { resolveContext: async () => ownerCtx(ws) },
      { serviceId, patch: { durationMinutes: 60 } },
    );
    expect(preview.ok).toBe(true);
    if (preview.ok) {
      expect(preview.data.affectedCount).toBe(0);
      expect(preview.data.affected).toEqual([]);
    }
  });

  it('readonly ctx is forbidden BEFORE parse (garbage payload proves order)', async () => {
    const ws = await makeWorkspace();
    const readonly = await insertMember(ws, 'readonly');
    const result = await createServiceHandler(
      { resolveContext: async () => memberCtx(ws, readonly, 'readonly') },
      { nonsense: true },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('forbidden');
    }
    // service:read is enough for the preview read surface:
    const serviceId = await makeService(ws);
    const preview = await previewServiceChangeHandler(
      { resolveContext: async () => memberCtx(ws, readonly, 'readonly') },
      { serviceId, patch: {} },
    );
    expect(preview.ok).toBe(true);
  });
});
