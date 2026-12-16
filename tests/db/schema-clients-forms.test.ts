// Prerequisite: run `npm run db:reset` first (migrations applied in
// filename order — 0030 client_accounts/notes/merge_log/audit_log and
// 0031 forms land last; scripts/db-init.sh must have created
// bookwise_app + the auth shim).
//
// Schema/constraint legs run over a superuser connection (which bypasses
// RLS), mirroring tests/db/schema-scheduling.test.ts. The RLS legs
// (authz_client_ids/authz_tenant_ids full unions, §4.6 self policies,
// §4.2 client_notes_select narrowing, clients_self_update) run inside
// withTenant's app-pool transaction: member contexts set app.user_id
// from the fixture user, and the client-actor context
// ({ actorType: 'client', userId }) is the rls-10 DB leg — the local
// auth.uid() shim reads app.user_id, exactly as in schema-scheduling.
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getDb } from '../../lib/db/client';
import { withTenant, type TenantContextInput } from '../../lib/db/withTenant';

const DIRECT_DATABASE_URL =
  process.env.DATABASE_URL_DIRECT ??
  process.env.DATABASE_URL ??
  'postgres://postgres@127.0.0.1:5432/bookwise';

const sqlDirect = postgres(DIRECT_DATABASE_URL);

const NEW_TABLES = [
  'client_accounts',
  'client_notes',
  'client_merge_log',
  'audit_log',
  'forms',
  'form_fields',
  'form_submissions',
] as const;

const START = '2030-01-07T10:00:00Z';
const END = '2030-01-07T11:00:00Z';

let ownerUserId = '';
let staffAUserId = '';
let staffBUserId = '';
let clientUserId = '';
let otherUserId = '';

function uniqueSuffix(): string {
  return randomUUID().slice(0, 8);
}

function testSlug(prefix: string): string {
  return `${prefix}-${uniqueSuffix()}`;
}

async function makeTenant(prefix = 'schema-cf'): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.tenants (slug, name, timezone, currency)
    values (${testSlug(prefix)}, 'Schema Clients Forms Test', 'UTC', 'USD')
    returning id
  `;
  if (!row) {
    throw new Error('tenant insert returned no row');
  }
  return row.id;
}

async function makeMember(
  tenantId: string,
  role: string,
  userId: string = randomUUID(),
): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.members (tenant_id, user_id, email, display_name, role)
    values (${tenantId}, ${userId}, ${`m-${uniqueSuffix()}@example.test`}, 'Test Member', ${role})
    returning id
  `;
  if (!row) {
    throw new Error('member insert returned no row');
  }
  return row.id;
}

async function makeLocation(tenantId: string): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.locations (tenant_id, name, timezone)
    values (${tenantId}, 'Main', 'UTC')
    returning id
  `;
  if (!row) {
    throw new Error('location insert returned no row');
  }
  return row.id;
}

async function makeStaffProfile(
  tenantId: string,
  memberId: string,
): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.staff_profiles (tenant_id, member_id)
    values (${tenantId}, ${memberId})
    returning id
  `;
  if (!row) {
    throw new Error('staff profile insert returned no row');
  }
  return row.id;
}

async function makeStaffWithUser(
  tenantId: string,
  userId: string,
): Promise<{ memberId: string; profileId: string }> {
  const memberId = await makeMember(tenantId, 'staff', userId);
  const profileId = await makeStaffProfile(tenantId, memberId);
  return { memberId, profileId };
}

async function makeService(tenantId: string): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.services (tenant_id, kind, name, slug, duration_minutes, capacity)
    values (${tenantId}, 'appointment', 'Test Service', ${`svc-${uniqueSuffix()}`}, 60, 1)
    returning id
  `;
  if (!row) {
    throw new Error('service insert returned no row');
  }
  return row.id;
}

async function makeClient(tenantId: string): Promise<string> {
  const suffix = uniqueSuffix();
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.clients (tenant_id, first_name, email, phone)
    values (${tenantId}, 'Test', ${`c-${suffix}@example.test`}, ${`+1555${suffix}`})
    returning id
  `;
  if (!row) {
    throw new Error('client insert returned no row');
  }
  return row.id;
}

interface World {
  tenantId: string;
  locationId: string;
  serviceId: string;
  clientId: string;
}

async function makeWorld(): Promise<World> {
  const tenantId = await makeTenant();
  const locationId = await makeLocation(tenantId);
  const serviceId = await makeService(tenantId);
  const clientId = await makeClient(tenantId);
  return { tenantId, locationId, serviceId, clientId };
}

async function makeAppointment(
  world: World,
  staffProfileId: string,
  clientId: string = world.clientId,
): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.appointments (
      tenant_id, location_id, service_id, staff_profile_id, client_id,
      start_at, end_at, timezone,
      duration_minutes, service_name, service_price_minor,
      status, source
    )
    values (
      ${world.tenantId}, ${world.locationId}, ${world.serviceId},
      ${staffProfileId}, ${clientId},
      ${START}, ${END}, 'UTC',
      60, 'Test Service', 1000,
      'confirmed', 'admin'
    )
    returning id
  `;
  if (!row) {
    throw new Error('appointment insert returned no row');
  }
  return row.id;
}

async function makeForm(tenantId: string): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.forms (tenant_id, name)
    values (${tenantId}, ${`Intake ${uniqueSuffix()}`})
    returning id
  `;
  if (!row) {
    throw new Error('form insert returned no row');
  }
  return row.id;
}

async function linkClientAccount(
  tenantId: string,
  clientId: string,
  userId: string,
): Promise<string> {
  const [row] = await sqlDirect<{ id: string }[]>`
    insert into public.client_accounts (tenant_id, client_id, user_id)
    values (${tenantId}, ${clientId}, ${userId})
    returning id
  `;
  if (!row) {
    throw new Error('client account insert returned no row');
  }
  return row.id;
}

// Runs `run`, returning the database error it raised; fails the test if
// the statement unexpectedly succeeds. (Pattern: schema-scheduling.)
async function captureError(
  run: () => PromiseLike<unknown>,
): Promise<{ code?: string; message: string }> {
  try {
    await run();
  } catch (error) {
    const err = error as { code?: string; message?: string };
    return { code: err.code, message: err.message ?? String(error) };
  }
  throw new Error('expected the statement to fail, but it succeeded');
}

// Drizzle wraps PG errors in .cause; unwrap the chain.
function pgError(error: unknown): { code?: string; message: string } {
  let pg: { code?: string; message?: string } = error as never;
  for (let hop = 0; hop < 5 && !pg.code; hop += 1) {
    const next = (pg as { cause?: unknown }).cause as
      { code?: string; message?: string } | undefined;
    if (!next) break;
    pg = next;
  }
  return { code: pg.code, message: pg.message ?? String(error) };
}

// Appointments restrict client/service deletes and form_submissions
// restrict form deletes, so children go before the tenant cascade;
// audit_log rows are deleted explicitly (their FK is SET NULL, so a
// cascade-only cleanup would orphan them). The owner-guard trigger is
// momentarily disabled for the tenant delete (scheduling pattern).
async function deleteWorld(tenantId: string): Promise<void> {
  await sqlDirect`delete from public.form_submissions where tenant_id = ${tenantId}`;
  await sqlDirect`delete from public.client_merge_log where tenant_id = ${tenantId}`;
  await sqlDirect`delete from public.client_notes where tenant_id = ${tenantId}`;
  await sqlDirect`delete from public.client_accounts where tenant_id = ${tenantId}`;
  await sqlDirect`delete from public.audit_log where tenant_id = ${tenantId}`;
  await sqlDirect`delete from public.appointments where tenant_id = ${tenantId}`;
  await sqlDirect`alter table public.members disable trigger tg_members__ensure_owner`;
  try {
    await sqlDirect`delete from public.tenants where id = ${tenantId}`;
  } finally {
    await sqlDirect`alter table public.members enable trigger tg_members__ensure_owner`;
  }
}

function ownerCtx(tenantId: string, memberId: string) {
  return {
    tenantId,
    memberId,
    role: 'owner' as const,
    actorType: 'member' as const,
    userId: ownerUserId,
  };
}

function staffCtx(tenantId: string, memberId: string, userId: string) {
  return {
    tenantId,
    memberId,
    role: 'staff' as const,
    actorType: 'member' as const,
    userId,
  };
}

// Client-actor context (rls-10 DB leg): no member, no role — authz
// resolution comes solely from client_accounts via the user_id GUC.
function clientCtx(tenantId: string, userId: string) {
  return {
    tenantId,
    actorType: 'client' as const,
    userId,
  };
}

beforeAll(async () => {
  ownerUserId = randomUUID();
  staffAUserId = randomUUID();
  staffBUserId = randomUUID();
  clientUserId = randomUUID();
  otherUserId = randomUUID();
  await sqlDirect`
    insert into auth.users (id, email)
    values (${ownerUserId}, ${`cf-owner-${uniqueSuffix()}@example.test`}),
           (${staffAUserId}, ${`cf-staff-a-${uniqueSuffix()}@example.test`}),
           (${staffBUserId}, ${`cf-staff-b-${uniqueSuffix()}@example.test`}),
           (${clientUserId}, ${`cf-client-${uniqueSuffix()}@example.test`}),
           (${otherUserId}, ${`cf-other-${uniqueSuffix()}@example.test`})
  `;
});

afterAll(async () => {
  try {
    if (
      ownerUserId &&
      staffAUserId &&
      staffBUserId &&
      clientUserId &&
      otherUserId
    ) {
      await sqlDirect`
        delete from auth.users
        where id in (${ownerUserId}, ${staffAUserId}, ${staffBUserId}, ${clientUserId}, ${otherUserId})
      `;
    }
  } finally {
    await sqlDirect.end();
    await getDb().$client.end();
  }
});

describe('clients/forms schema (0030/0031)', () => {
  it('RLS is enabled on every 0030/0031 table', async () => {
    const rows = await sqlDirect<
      { relname: string; relrowsecurity: boolean }[]
    >`
      select c.relname, c.relrowsecurity
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'p')
      order by c.relname
    `;
    const names = rows.map((row) => row.relname);
    for (const table of NEW_TABLES) {
      expect(names, `${table} missing`).toContain(table);
    }
    const disabled = rows.filter(
      (row) =>
        (NEW_TABLES as readonly string[]).includes(row.relname) &&
        !row.relrowsecurity,
    );
    expect(disabled).toEqual([]);
  });

  it('generator/hand policies exist per new table (SELECT + INSERT; audit_log has no UPDATE/DELETE policy)', async () => {
    const rows = await sqlDirect<
      { tablename: string; policyname: string; cmd: string }[]
    >`
      select tablename, policyname, cmd from pg_policies
      where schemaname = 'public'
    `;
    for (const table of NEW_TABLES) {
      const cmds = rows
        .filter((row) => row.tablename === table)
        .map((row) => row.cmd);
      expect(cmds, `${table}: no SELECT policy`).toContain('SELECT');
      expect(cmds, `${table}: no INSERT policy`).toContain('INSERT');
    }
    const auditCmds = rows
      .filter((row) => row.tablename === 'audit_log')
      .map((row) => row.cmd);
    expect(auditCmds).not.toContain('UPDATE');
    expect(auditCmds).not.toContain('DELETE');
  });

  it('authz_client_ids/authz_tenant_ids full unions pick up the linked account (and not another user)', async () => {
    const world = await makeWorld();
    try {
      await linkClientAccount(world.tenantId, world.clientId, clientUserId);

      const linked = await withTenant(
        clientCtx(world.tenantId, clientUserId),
        async (ctx) => {
          const rows = (await ctx.db.execute(sql`
            select coalesce(array_to_string(private.authz_client_ids(${world.tenantId}), ','), '') as ids,
                   coalesce(array_to_string(private.authz_tenant_ids(), ','), '') as tenants
          `)) as unknown as Array<{ ids: string; tenants: string }>;
          return rows[0] ?? { ids: '', tenants: '' };
        },
      );
      expect(linked.ids.split(',').filter(Boolean)).toEqual([world.clientId]);
      expect(linked.tenants.split(',').filter(Boolean)).toContain(
        world.tenantId,
      );

      const other = await withTenant(
        clientCtx(world.tenantId, otherUserId),
        async (ctx) => {
          const rows = (await ctx.db.execute(sql`
            select coalesce(array_to_string(private.authz_client_ids(${world.tenantId}), ','), '') as ids,
                   coalesce(array_to_string(private.authz_tenant_ids(), ','), '') as tenants
          `)) as unknown as Array<{ ids: string; tenants: string }>;
          return rows[0] ?? { ids: '', tenants: '' };
        },
      );
      expect(other.ids.split(',').filter(Boolean)).toEqual([]);
      expect(other.tenants.split(',').filter(Boolean)).not.toContain(
        world.tenantId,
      );
    } finally {
      await deleteWorld(world.tenantId);
    }
  });

  it('§4.6 client_accounts_self_insert: a client actor can insert its own account row', async () => {
    const world = await makeWorld();
    try {
      const ownClientId = await makeClient(world.tenantId);
      const insertedId = await withTenant(
        clientCtx(world.tenantId, clientUserId),
        async (ctx) => {
          const rows = (await ctx.db.execute(sql`
            insert into public.client_accounts (tenant_id, client_id, user_id)
            values (${world.tenantId}, ${ownClientId}, ${clientUserId})
            returning id::text as id
          `)) as unknown as Array<{ id: string }>;
          return rows[0]?.id ?? '';
        },
      );
      expect(insertedId).toBeTruthy();

      // Same shape but someone else's user_id: neither the self policy
      // nor the generator's client:write policy passes → 42501.
      const foreignClientId = await makeClient(world.tenantId);
      let caught: { code?: string; message: string } | undefined;
      try {
        await withTenant(
          clientCtx(world.tenantId, clientUserId),
          async (ctx) => {
            await ctx.db.execute(sql`
            insert into public.client_accounts (tenant_id, client_id, user_id)
            values (${world.tenantId}, ${foreignClientId}, ${otherUserId})
          `);
          },
        );
      } catch (error) {
        caught = pgError(error);
      }
      expect(caught?.code).toBe('42501');
      expect(caught?.message).toContain('row-level security');
    } finally {
      await deleteWorld(world.tenantId);
    }
  });

  it('§4.2 client_notes_select narrowing: internal note hidden from non-serving staff, visible to serving staff and read:all owner', async () => {
    const world = await makeWorld();
    const ownerMemberId = await makeMember(
      world.tenantId,
      'owner',
      ownerUserId,
    );
    const staffA = await makeStaffWithUser(world.tenantId, staffAUserId);
    const staffB = await makeStaffWithUser(world.tenantId, staffBUserId);
    try {
      // Staff B served this client; staff A did not.
      await makeAppointment(world, staffB.profileId);
      await linkClientAccount(world.tenantId, world.clientId, clientUserId);

      await sqlDirect`
        insert into public.client_notes (tenant_id, client_id, author_id, body, visibility)
        values (${world.tenantId}, ${world.clientId}, ${staffB.memberId}, 'internal note', 'internal'),
               (${world.tenantId}, ${world.clientId}, ${staffB.memberId}, 'client note', 'client_visible')
      `;

      const visibleVisibilities = async (
        ctxInput: TenantContextInput,
      ): Promise<string[]> => {
        return withTenant(ctxInput, async (ctx) => {
          const rows = (await ctx.db.execute(sql`
            select visibility from public.client_notes
            where client_id = ${world.clientId}
            order by visibility
          `)) as unknown as Array<{ visibility: string }>;
          return rows.map((row) => row.visibility);
        });
      };

      // Non-serving staff (client:read:own, no appointment): nothing.
      expect(
        await visibleVisibilities(
          staffCtx(world.tenantId, staffA.memberId, staffAUserId),
        ),
      ).toEqual([]);
      // Serving staff: the exists() leg admits both visibilities.
      expect(
        await visibleVisibilities(
          staffCtx(world.tenantId, staffB.memberId, staffBUserId),
        ),
      ).toEqual(['client_visible', 'internal']);
      // Owner holds client:read:all: everything.
      expect(
        await visibleVisibilities(ownerCtx(world.tenantId, ownerMemberId)),
      ).toEqual(['client_visible', 'internal']);
      // The linked client account: only its client_visible note.
      expect(
        await visibleVisibilities(clientCtx(world.tenantId, clientUserId)),
      ).toEqual(['client_visible']);
    } finally {
      await deleteWorld(world.tenantId);
    }
  });

  it('§4.6 clients_self_update: linked client updates own contact columns; another client row updates 0 rows', async () => {
    const world = await makeWorld();
    const ownerMemberId = await makeMember(
      world.tenantId,
      'owner',
      ownerUserId,
    );
    try {
      const otherClientId = await makeClient(world.tenantId);
      await linkClientAccount(world.tenantId, world.clientId, clientUserId);

      const ownUpdated = await withTenant(
        clientCtx(world.tenantId, clientUserId),
        async (ctx) => {
          const rows = (await ctx.db.execute(sql`
            update public.clients
            set first_name = 'Renamed', phone = '+15550001111'
            where id = ${world.clientId}
            returning id::text as id
          `)) as unknown as Array<{ id: string }>;
          return rows.map((row) => row.id);
        },
      );
      expect(ownUpdated).toEqual([world.clientId]);

      const foreignUpdated = await withTenant(
        clientCtx(world.tenantId, clientUserId),
        async (ctx) => {
          const rows = (await ctx.db.execute(sql`
            update public.clients
            set first_name = 'Hijacked'
            where id = ${otherClientId}
            returning id::text as id
          `)) as unknown as Array<{ id: string }>;
          return rows.map((row) => row.id);
        },
      );
      expect(foreignUpdated).toEqual([]);

      const [row] = await sqlDirect<{ first_name: string }[]>`
        select first_name from public.clients where id = ${otherClientId}
      `;
      expect(row?.first_name).not.toBe('Hijacked');

      // The generator's member update path (client:write) still works
      // alongside the additive self policy + column grant.
      const memberUpdated = await withTenant(
        ownerCtx(world.tenantId, ownerMemberId),
        async (ctx) => {
          const rows = (await ctx.db.execute(sql`
            update public.clients
            set first_name = 'MemberEdit'
            where id = ${otherClientId}
            returning id::text as id
          `)) as unknown as Array<{ id: string }>;
          return rows.map((row) => row.id);
        },
      );
      expect(memberUpdated).toEqual([otherClientId]);
    } finally {
      await deleteWorld(world.tenantId);
    }
  });
});

describe('forms schema (0031)', () => {
  it('fk_services__intake_form: deleting a referenced form sets services.intake_form_id null', async () => {
    const world = await makeWorld();
    try {
      const formId = await makeForm(world.tenantId);
      await sqlDirect`
        update public.services set intake_form_id = ${formId}
        where id = ${world.serviceId}
      `;
      // Forms are archived, not deleted, in the app — this probes the
      // FK's ON DELETE SET NULL directly (superuser bypasses RLS).
      await sqlDirect`delete from public.forms where id = ${formId}`;
      const [row] = await sqlDirect<{ intake_form_id: string | null }[]>`
        select intake_form_id from public.services where id = ${world.serviceId}
      `;
      expect(row?.intake_form_id).toBeNull();
    } finally {
      await deleteWorld(world.tenantId);
    }
  });

  it('ck_form_fields__options: select/multiselect without options fails 23514; with options succeeds', async () => {
    const world = await makeWorld();
    try {
      const formId = await makeForm(world.tenantId);

      const refused = await captureError(
        () =>
          sqlDirect`
            insert into public.form_fields (tenant_id, form_id, type, label, options)
            values (${world.tenantId}, ${formId}, 'select', 'Pick one', null)
          `,
      );
      expect(refused.code).toBe('23514');

      const refusedEmpty = await captureError(
        () =>
          sqlDirect`
            insert into public.form_fields (tenant_id, form_id, type, label, options)
            values (${world.tenantId}, ${formId}, 'multiselect', 'Pick many', ${sqlDirect.json([])})
          `,
      );
      expect(refusedEmpty.code).toBe('23514');

      const [ok] = await sqlDirect<{ id: string }[]>`
        insert into public.form_fields (tenant_id, form_id, type, label, options)
        values (${world.tenantId}, ${formId}, 'select', 'Pick one',
                ${sqlDirect.json([{ value: 'a', label: 'A' }])})
        returning id
      `;
      expect(ok?.id).toBeTruthy();

      const [textOk] = await sqlDirect<{ id: string }[]>`
        insert into public.form_fields (tenant_id, form_id, type, label)
        values (${world.tenantId}, ${formId}, 'text', 'Free text')
        returning id
      `;
      expect(textOk?.id).toBeTruthy();
    } finally {
      await deleteWorld(world.tenantId);
    }
  });

  it('form_submissions: encrypted defaults false; answers NOT NULL enforced (23502)', async () => {
    const world = await makeWorld();
    try {
      const formId = await makeForm(world.tenantId);

      const [row] = await sqlDirect<{ encrypted: boolean }[]>`
        insert into public.form_submissions (tenant_id, form_id, client_id, answers)
        values (${world.tenantId}, ${formId}, ${world.clientId}, ${sqlDirect.json({})})
        returning encrypted
      `;
      expect(row?.encrypted).toBe(false);

      const refused = await captureError(
        () =>
          sqlDirect`
            insert into public.form_submissions (tenant_id, form_id, client_id, answers)
            values (${world.tenantId}, ${formId}, ${world.clientId}, ${null}::jsonb)
          `,
      );
      expect(refused.code).toBe('23502');
    } finally {
      await deleteWorld(world.tenantId);
    }
  });
});
