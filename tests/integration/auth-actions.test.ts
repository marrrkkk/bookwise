// Prerequisite: run `npm run db:reset` first (migrations 0002/0003/
// 0022 applied — zones/currencies seeded; db-init.sh created
// bookwise_app + the auth shim).
//
// P7 proof at the domain seam with a fake SupabaseAuthPort (no hosted
// Supabase): tenant creation transaction + slug rollback, invite ->
// accept lifecycle, expired/wrong/double-accepted tokens, and the
// port flows (generic credential errors, reset rate limiting).
// acceptViaActionMirror reproduces lib/actions/auth.ts's
// acceptInvitationAction step-for-step (pre-check -> signUp/signIn ->
// privileged accept) minus the 'use server' shell: action modules
// must export only async endpoints, so handler cores stay unexported
// and are proven here at the same domain functions they call.
// Setup/teardown run over the superuser direct connection (bypasses
// RLS); withTenant legs run as the app role inside its transaction.
import { createHash, randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, describe, expect, it } from 'vitest';
import { createRateLimiter } from '../../lib/auth/rate-limit';
import type { SupabaseAuthPort } from '../../lib/auth/supabase/auth-port';
import { getDb, getDirectDb } from '../../lib/db/client';
import { withPrivileged } from '../../lib/db/privileged';
import { withTenant } from '../../lib/db/withTenant';
import {
  acceptInvitation,
  findInvitationByToken,
} from '../../lib/domain/tenancy/acceptInvitation';
import {
  requestPasswordReset as requestPasswordResetFlow,
  signIn as signInFlow,
  signUp as signUpFlow,
} from '../../lib/domain/tenancy/auth';
import { createTenant } from '../../lib/domain/tenancy/createTenant';
import {
  EmailTakenError,
  InvitationInvalidError,
  SlugTakenError,
} from '../../lib/domain/tenancy/errors';
import { inviteMember } from '../../lib/domain/tenancy/inviteMember';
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
  ownerEmail: string;
  ownerMemberId: string;
  locationId: string;
}

function uniq(prefix: string): string {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}

// Hard-deleting a tenant cascades to its members, and
// tg_members__ensure_owner (correctly) refuses to delete the last
// active owner — so a tenant WITH members can only be removed with
// that trigger momentarily disabled. Cleanup only: no assertion runs
// under it, and it is always re-enabled in the finally. (Pattern:
// tests/db/withTenant.test.ts.)
async function deleteTenantWithMembers(id: string): Promise<void> {
  await sqlDirect`alter table public.members disable trigger tg_members__ensure_owner`;
  try {
    await sqlDirect`delete from public.tenants where id = ${id}`;
  } finally {
    await sqlDirect`alter table public.members enable trigger tg_members__ensure_owner`;
  }
}

async function makeWorkspace(
  opts: { name?: string; slug?: string } = {},
): Promise<Workspace> {
  const suffix = randomUUID().slice(0, 8);
  const ownerUserId = randomUUID();
  const ownerEmail = `owner-${suffix}@example.test`;
  await sqlDirect`
    insert into auth.users (id, email) values (${ownerUserId}, ${ownerEmail})
  `;
  authUserIds.push(ownerUserId);

  const name = opts.name ?? `Workspace ${suffix} Barbers`;
  const result = await withPrivileged(async ({ db }) =>
    createTenant(db, {
      userId: ownerUserId,
      email: ownerEmail,
      displayName: 'Olivia Owner',
      name,
      ...(opts.slug ? { slug: opts.slug } : {}),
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
    ownerEmail,
    ownerMemberId: member.id,
    locationId: location.id,
  };
}

async function inviteAsOwner(
  ws: Workspace,
  email: string,
  role: Role,
): Promise<{ token: string; invitationId: string }> {
  return withTenant(
    {
      tenantId: ws.tenantId,
      memberId: ws.ownerMemberId,
      role: 'owner',
      actorType: 'member',
      userId: ws.ownerUserId,
    },
    async (ctx) => inviteMember(ctx, { email, role }),
  );
}

// In-memory SupabaseAuthPort fake: users keyed by exact email, call
// counters so tests can prove ordering (no signUp on a bad token) and
// rate limiting (no port call past the budget).
function makeFakePort() {
  const users = new Map<
    string,
    { id: string; password: string; displayName: string | null }
  >();
  const calls = {
    signUp: 0,
    signIn: 0,
    reset: 0,
    signOutScopes: [] as string[],
  };
  const port: SupabaseAuthPort = {
    async signInWithPassword(email, password) {
      calls.signIn += 1;
      const user = users.get(email);
      if (!user || user.password !== password) {
        return { data: null, error: 'Invalid login credentials' };
      }
      return {
        data: { id: user.id, email, displayName: user.displayName },
        error: null,
      };
    },
    async signUp(email, password, options) {
      calls.signUp += 1;
      if (users.has(email)) {
        return { data: null, error: 'User already registered' };
      }
      const displayName =
        typeof options?.data?.display_name === 'string'
          ? options.data.display_name
          : null;
      const id = randomUUID();
      users.set(email, { id, password, displayName });
      return { data: { id, email, displayName }, error: null };
    },
    async signInWithOtpMagicLink() {
      return { data: null, error: null };
    },
    async signOut(scope) {
      calls.signOutScopes.push(scope ?? 'global');
      return { data: null, error: null };
    },
    async getUser() {
      return null;
    },
    async requestPasswordReset() {
      calls.reset += 1;
      return { data: null, error: null };
    },
    async updatePassword() {
      return { data: null, error: null };
    },
    async signInWithOAuth() {
      return { url: null, error: null };
    },
    async exchangeCodeForSession() {
      return { error: null };
    },
  };
  return { port, calls, users };
}

type MirrorResult =
  | {
      ok: true;
      tenantId: string;
      memberId: string;
      role: Role;
      userId: string;
    }
  | { ok: false; stage: 'precheck' | 'auth' };

// Mirrors acceptInvitationAction (lib/actions/auth.ts): privileged
// pre-check FIRST (no orphan auth users on bad tokens), then
// signUp, falling back to signIn for an already-registered email,
// then the privileged accept transaction.
async function acceptViaActionMirror(
  token: string,
  creds: { displayName: string; password: string },
  fake: ReturnType<typeof makeFakePort>,
): Promise<MirrorResult> {
  const invitation = await withPrivileged(async ({ db }) =>
    findInvitationByToken(db, token),
  );
  if (!invitation) {
    return { ok: false, stage: 'precheck' };
  }
  const signUpResult = await signUpFlow(fake.port, {
    email: invitation.email,
    password: creds.password,
    displayName: creds.displayName,
  });
  let userId: string | null = signUpResult.ok
    ? signUpResult.data.userId
    : null;
  if (!userId) {
    const signInResult = await signInFlow(fake.port, {
      email: invitation.email,
      password: creds.password,
    });
    userId = signInResult.ok ? signInResult.data.userId : null;
  }
  if (!userId) {
    return { ok: false, stage: 'auth' };
  }
  const resolvedUserId: string = userId;
  const accepted = await withPrivileged(async ({ db }) =>
    acceptInvitation(db, {
      token,
      userId: resolvedUserId,
      displayName: creds.displayName,
    }),
  );
  return { ok: true, ...accepted, userId: resolvedUserId };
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

describe('createTenant (privileged transaction)', () => {
  it('creates tenant + owner member + default location + owner staff_profile', async () => {
    const name = `Acme ${randomUUID().slice(0, 8)} Barbers`;
    const ws = await makeWorkspace({ name });

    const [tenant] = await sqlDirect<
      { slug: string; timezone: string; currency: string; locale: string }[]
    >`
      select slug::text as slug, timezone, currency::text as currency, locale
        from public.tenants where id = ${ws.tenantId}
    `;
    expect(tenant?.slug).toBe(ws.slug);
    expect(tenant?.slug).toContain('barbers');
    expect(tenant?.timezone).toBe('UTC');
    expect(tenant?.currency).toBe('USD');
    expect(tenant?.locale).toBe('en-US');

    const [member] = await sqlDirect<
      {
        role: string;
        email: string;
        display_name: string;
        joined: boolean;
        user_id: string;
      }[]
    >`
      select role::text as role, email::text as email, display_name,
             (joined_at is not null) as joined, user_id::text as user_id
        from public.members where id = ${ws.ownerMemberId}
    `;
    expect(member?.role).toBe('owner');
    expect(member?.email).toBe(ws.ownerEmail);
    expect(member?.display_name).toBe('Olivia Owner');
    expect(member?.joined).toBe(true);
    expect(member?.user_id).toBe(ws.ownerUserId);

    const [location] = await sqlDirect<
      { name: string; timezone: string; hours: string }[]
    >`
      select name, timezone, hours::text as hours
        from public.locations where id = ${ws.locationId}
    `;
    expect(location?.name).toBe('Main location');
    expect(location?.timezone).toBe('UTC');
    expect(location?.hours).toBe('{}');

    const [profile] = await sqlDirect<
      { color: string; is_bookable: boolean; default_location_id: string }[]
    >`
      select color, is_bookable, default_location_id::text as default_location_id
        from public.staff_profiles where member_id = ${ws.ownerMemberId}
    `;
    expect(profile?.color).toBe('data-1');
    expect(profile?.is_bookable).toBe(true);
    expect(profile?.default_location_id).toBe(ws.locationId);
  });

  it('slug conflict rejects with SlugTakenError and leaves no partial rows', async () => {
    const slug = uniq('slug-clash');
    const ws = await makeWorkspace({ slug });

    const before = await sqlDirect<{ t: number; m: number; l: number }[]>`
      select
        (select count(*)::int from public.tenants where slug = ${slug}) as t,
        (select count(*)::int from public.members where tenant_id = ${ws.tenantId}) as m,
        (select count(*)::int from public.locations where tenant_id = ${ws.tenantId}) as l
    `;

    const intruderEmail = `${uniq('intruder')}@example.test`;
    await expect(
      withPrivileged(async ({ db }) =>
        createTenant(db, {
          userId: randomUUID(),
          email: intruderEmail,
          displayName: 'Intruder',
          name: 'Clash Co',
          slug,
          timezone: 'UTC',
          currency: 'EUR',
          locale: 'en-GB',
        }),
      ),
    ).rejects.toBeInstanceOf(SlugTakenError);

    const after = await sqlDirect<{ t: number; m: number; l: number }[]>`
      select
        (select count(*)::int from public.tenants where slug = ${slug}) as t,
        (select count(*)::int from public.members where tenant_id = ${ws.tenantId}) as m,
        (select count(*)::int from public.locations where tenant_id = ${ws.tenantId}) as l
    `;
    expect(after[0]).toEqual(before[0]);

    const intruderRows = await sqlDirect<{ n: number }[]>`
      select count(*)::int as n from public.members where email = ${intruderEmail}
    `;
    expect(intruderRows[0]?.n).toBe(0);
  });
});

describe('invite -> accept lifecycle', () => {
  it('staff invite: hashed token stored, accept creates member + bookable staff_profile', async () => {
    const ws = await makeWorkspace();
    const fake = makeFakePort();
    const email = `${uniq('staff')}@example.test`;

    const { token, invitationId } = await inviteAsOwner(ws, email, 'staff');
    const [invitation] = await sqlDirect<
      { token_hash: string; expires_future: boolean; accepted: boolean }[]
    >`
      select token_hash, (expires_at > now()) as expires_future,
             (accepted_at is not null) as accepted
        from public.invitations where id = ${invitationId}
    `;
    expect(invitation?.token_hash).toBe(
      createHash('sha256').update(token).digest('hex'),
    );
    expect(invitation?.token_hash).not.toBe(token);
    expect(invitation?.expires_future).toBe(true);
    expect(invitation?.accepted).toBe(false);

    const accepted = await acceptViaActionMirror(
      token,
      { displayName: 'Sam Staff', password: 'password-123' },
      fake,
    );
    expect(accepted.ok).toBe(true);
    if (!accepted.ok) {
      throw new Error('accept failed unexpectedly');
    }
    expect(accepted.tenantId).toBe(ws.tenantId);
    expect(accepted.role).toBe('staff');

    const [member] = await sqlDirect<
      { user_id: string; joined: boolean; invited_by: string; role: string }[]
    >`
      select user_id::text as user_id, (joined_at is not null) as joined,
             invited_by::text as invited_by, role::text as role
        from public.members where id = ${accepted.memberId}
    `;
    expect(member?.user_id).toBe(accepted.userId);
    expect(member?.joined).toBe(true);
    expect(member?.invited_by).toBe(ws.ownerMemberId);
    expect(member?.role).toBe('staff');

    const [profile] = await sqlDirect<
      { color: string; is_bookable: boolean; default_location_id: string }[]
    >`
      select color, is_bookable, default_location_id::text as default_location_id
        from public.staff_profiles where member_id = ${accepted.memberId}
    `;
    // Owner already holds data-1 in this fresh tenant, so the next
    // bookable profile is data-2 (existing count mod 8).
    expect(profile?.color).toBe('data-2');
    expect(profile?.is_bookable).toBe(true);
    expect(profile?.default_location_id).toBe(ws.locationId);

    const [row] = await sqlDirect<{ accepted: boolean }[]>`
      select (accepted_at is not null) as accepted
        from public.invitations where id = ${invitationId}
    `;
    expect(row?.accepted).toBe(true);

    // Double-accept: same token can never create a second member.
    await expect(
      withPrivileged(async ({ db }) =>
        acceptInvitation(db, {
          token,
          userId: randomUUID(),
          displayName: 'Second Time',
        }),
      ),
    ).rejects.toBeInstanceOf(InvitationInvalidError);
    const memberRows = await sqlDirect<{ n: number }[]>`
      select count(*)::int as n from public.members
       where tenant_id = ${ws.tenantId} and email = ${email}
    `;
    expect(memberRows[0]?.n).toBe(1);
  });

  it('front_desk accept creates a member WITHOUT a staff_profile', async () => {
    const ws = await makeWorkspace();
    const fake = makeFakePort();
    const email = `${uniq('frontdesk')}@example.test`;

    const { token } = await inviteAsOwner(ws, email, 'front_desk');
    const accepted = await acceptViaActionMirror(
      token,
      { displayName: 'Fran Front', password: 'password-123' },
      fake,
    );
    expect(accepted.ok).toBe(true);
    if (!accepted.ok) {
      throw new Error('accept failed unexpectedly');
    }
    expect(accepted.role).toBe('front_desk');

    const profiles = await sqlDirect<{ n: number }[]>`
      select count(*)::int as n from public.staff_profiles
       where member_id = ${accepted.memberId}
    `;
    expect(profiles[0]?.n).toBe(0);
  });

  it('resend refreshes the pending invitation (same id, new token, new role)', async () => {
    const ws = await makeWorkspace();
    const email = `${uniq('resend')}@example.test`;

    const first = await inviteAsOwner(ws, email, 'staff');
    const second = await inviteAsOwner(ws, email, 'manager');
    expect(second.invitationId).toBe(first.invitationId);
    expect(second.token).not.toBe(first.token);

    const [row] = await sqlDirect<{ role: string }[]>`
      select role::text as role from public.invitations where id = ${first.invitationId}
    `;
    expect(row?.role).toBe('manager');

    // The superseded token no longer resolves; the new one does.
    const oldFound = await withPrivileged(async ({ db }) =>
      findInvitationByToken(db, first.token),
    );
    expect(oldFound).toBeNull();
    const newFound = await withPrivileged(async ({ db }) =>
      findInvitationByToken(db, second.token),
    );
    expect(newFound?.role).toBe('manager');
  });

  it('expired token: pre-check blocks before signUp, accept rejects, no member', async () => {
    const ws = await makeWorkspace();
    const fake = makeFakePort();
    const email = `${uniq('expired')}@example.test`;

    const { token, invitationId } = await inviteAsOwner(ws, email, 'staff');
    await sqlDirect`
      update public.invitations
         set expires_at = now() - interval '1 day'
       where id = ${invitationId}
    `;

    const signUpsBefore = fake.calls.signUp;
    const mirrored = await acceptViaActionMirror(
      token,
      { displayName: 'Late Larry', password: 'password-123' },
      fake,
    );
    expect(mirrored).toEqual({ ok: false, stage: 'precheck' });
    // No orphan auth user: the port was never asked to sign up.
    expect(fake.calls.signUp).toBe(signUpsBefore);

    await expect(
      withPrivileged(async ({ db }) =>
        acceptInvitation(db, {
          token,
          userId: randomUUID(),
          displayName: 'Late Larry',
        }),
      ),
    ).rejects.toBeInstanceOf(InvitationInvalidError);

    const members = await sqlDirect<{ n: number }[]>`
      select count(*)::int as n from public.members
       where tenant_id = ${ws.tenantId} and email = ${email}
    `;
    expect(members[0]?.n).toBe(0);
  });

  it('wrong token: pre-check null, accept rejects, tenant member count unchanged', async () => {
    const ws = await makeWorkspace();
    const before = await sqlDirect<{ n: number }[]>`
      select count(*)::int as n from public.members where tenant_id = ${ws.tenantId}
    `;

    const bogusToken = randomUUID();
    const found = await withPrivileged(async ({ db }) =>
      findInvitationByToken(db, bogusToken),
    );
    expect(found).toBeNull();

    await expect(
      withPrivileged(async ({ db }) =>
        acceptInvitation(db, {
          token: bogusToken,
          userId: randomUUID(),
          displayName: 'Nobody',
        }),
      ),
    ).rejects.toBeInstanceOf(InvitationInvalidError);

    const after = await sqlDirect<{ n: number }[]>`
      select count(*)::int as n from public.members where tenant_id = ${ws.tenantId}
    `;
    expect(after[0]?.n).toBe(before[0]?.n);
  });

  it('accept colliding with an existing member email rejects EmailTakenError, invitation stays pending', async () => {
    const ws = await makeWorkspace();
    const email = `${uniq('taken')}@example.test`;

    const { token, invitationId } = await inviteAsOwner(ws, email, 'staff');
    await sqlDirect`
      insert into public.members (tenant_id, user_id, email, display_name, role)
      values (${ws.tenantId}, ${randomUUID()}, ${email}, 'Already Here', 'staff')
    `;

    await expect(
      withPrivileged(async ({ db }) =>
        acceptInvitation(db, {
          token,
          userId: randomUUID(),
          displayName: 'Duplicate',
        }),
      ),
    ).rejects.toBeInstanceOf(EmailTakenError);

    const [row] = await sqlDirect<{ accepted: boolean }[]>`
      select (accepted_at is not null) as accepted
        from public.invitations where id = ${invitationId}
    `;
    expect(row?.accepted).toBe(false);
  });
});

describe('auth port flows (fake port, no DB rows needed)', () => {
  it('signIn failure is one generic message for wrong password and unknown email', async () => {
    const fake = makeFakePort();
    const signUpResult = await signUpFlow(fake.port, {
      email: 'ada@example.test',
      password: 'password-123',
      displayName: 'Ada',
    });
    expect(signUpResult.ok).toBe(true);

    const wrongPassword = await signInFlow(fake.port, {
      email: 'ada@example.test',
      password: 'wrong-password',
    });
    const unknownEmail = await signInFlow(fake.port, {
      email: 'nobody@example.test',
      password: 'password-123',
    });
    expect(wrongPassword).toEqual({
      ok: false,
      message: 'Invalid email or password',
    });
    expect(unknownEmail).toEqual(wrongPassword);

    const ok = await signInFlow(fake.port, {
      email: 'ada@example.test',
      password: 'password-123',
    });
    expect(ok.ok).toBe(true);
  });

  it('signUp failure for an already-registered email leaks no existence detail', async () => {
    const fake = makeFakePort();
    await signUpFlow(fake.port, {
      email: 'ada@example.test',
      password: 'password-123',
      displayName: 'Ada',
    });
    const again = await signUpFlow(fake.port, {
      email: 'ada@example.test',
      password: 'password-123',
      displayName: 'Ada Again',
    });
    expect(again.ok).toBe(false);
    if (!again.ok) {
      expect(again.message.toLowerCase()).not.toContain('registered');
      expect(again.message).toContain('signing in');
    }
  });

  it('password reset: 3 port calls per email/15min, always ok shape, case-normalized key', async () => {
    const fake = makeFakePort();
    const limiter = createRateLimiter();
    const now = 1_000_000;
    const redirectTo = 'http://localhost:3000/reset-password';

    for (let i = 0; i < 4; i += 1) {
      const result = await requestPasswordResetFlow(
        fake.port,
        limiter,
        'Person@Example.test',
        now,
        redirectTo,
      );
      expect(result).toEqual({ ok: true, data: null });
    }
    // Case variants share one bucket.
    await requestPasswordResetFlow(
      fake.port,
      limiter,
      'person@example.TEST',
      now,
      redirectTo,
    );
    expect(fake.calls.reset).toBe(3);

    // A different email has its own budget.
    await requestPasswordResetFlow(
      fake.port,
      limiter,
      'other@example.test',
      now,
      redirectTo,
    );
    expect(fake.calls.reset).toBe(4);
  });
});
