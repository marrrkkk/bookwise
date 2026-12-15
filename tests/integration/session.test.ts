// P6 session integration over fake deps (no DB, no hosted supabase —
// hosted-auth legs are deferred per plan Ruling 5): resolveSessionContext
// happy/no-user/no-membership paths, auth-07 (role change visible on the
// next resolve), and the guards pure core behind resolveContext().
import { describe, expect, it } from 'vitest';
import {
  requireCapability,
  resolveContextFromHeaders,
} from '../../lib/auth/guards';
import { resolveSessionContext } from '../../lib/auth/session';
import type { Membership } from '../../lib/auth/tenant-resolution';
import {
  ForbiddenError,
  UnauthenticatedError,
} from '../../lib/domain/tenancy/errors';
import type { Role } from '../../lib/domain/tenancy/permissions';

const USER_ID = '11111111-1111-1111-1111-111111111111';
const TENANT_A = '22222222-2222-2222-2222-222222222222';
const TENANT_B = '33333333-3333-3333-3333-333333333333';

const MEMBERSHIPS: Membership[] = [
  { tenantId: TENANT_A, memberId: 'member-a', role: 'owner' },
  { tenantId: TENANT_B, memberId: 'member-b', role: 'staff' },
];

function fakeDeps(memberships: readonly Membership[]) {
  return {
    getUser: async () => ({ id: USER_ID, email: 'owner@example.test' }),
    listMemberships: async () => memberships,
  };
}

describe('resolveSessionContext (fake deps)', () => {
  it('resolves user + membership via ?tenant= param', async () => {
    const ctx = await resolveSessionContext(fakeDeps(MEMBERSHIPS), {
      tenantParam: TENANT_B,
    });
    expect(ctx).toEqual({
      userId: USER_ID,
      tenantId: TENANT_B,
      memberId: 'member-b',
      role: 'staff',
      actorType: 'member',
      tenantSource: 'param',
    });
  });

  it('resolves via cookie when no param is given', async () => {
    const ctx = await resolveSessionContext(fakeDeps(MEMBERSHIPS), {
      cookieTenantId: TENANT_B,
    });
    expect(ctx.tenantId).toBe(TENANT_B);
    expect(ctx.tenantSource).toBe('cookie');
  });

  it('returns all-null context without calling listMemberships when there is no user', async () => {
    let listed = false;
    const ctx = await resolveSessionContext({
      getUser: async () => null,
      listMemberships: async () => {
        listed = true;
        return MEMBERSHIPS;
      },
    });
    expect(ctx.userId).toBeNull();
    expect(ctx.tenantId).toBeNull();
    expect(ctx.actorType).toBeNull();
    expect(listed).toBe(false);
  });

  it('keeps userId with null tenant when the user has zero memberships', async () => {
    const ctx = await resolveSessionContext(fakeDeps([]), {});
    expect(ctx.userId).toBe(USER_ID);
    expect(ctx.tenantId).toBeNull();
    expect(ctx.memberId).toBeNull();
    expect(ctx.role).toBeNull();
  });

  it('auth-07: listMemberships is called on EVERY resolve (no memoization) and role flips are reflected', async () => {
    let role: Role = 'staff';
    let calls = 0;
    const deps = {
      getUser: async () => ({ id: USER_ID, email: 'owner@example.test' }),
      listMemberships: async (): Promise<Membership[]> => {
        calls += 1;
        return [{ tenantId: TENANT_A, memberId: 'member-a', role }];
      },
    };
    const before = await resolveSessionContext(deps, {});
    expect(before.role).toBe('staff');
    expect(calls).toBe(1);

    role = 'manager';
    const after = await resolveSessionContext(deps, {});
    expect(after.role).toBe('manager');
    expect(calls).toBe(2);
  });
});

describe('resolveContextFromHeaders (guards pure core)', () => {
  it('reads trusted headers into a session context', () => {
    const headers = new Headers({
      'x-user-id': USER_ID,
      'x-tenant-id': TENANT_A,
      'x-member-id': 'member-a',
      'x-role': 'owner',
      'x-actor-type': 'member',
    });
    expect(resolveContextFromHeaders(headers)).toEqual({
      userId: USER_ID,
      tenantId: TENANT_A,
      memberId: 'member-a',
      role: 'owner',
      actorType: 'member',
    });
  });

  it('throws UnauthenticatedError when x-user-id is missing', () => {
    expect(() =>
      resolveContextFromHeaders(new Headers({ 'x-tenant-id': TENANT_A })),
    ).toThrow(UnauthenticatedError);
  });

  it('resolves a user-only context (pending tenant) without tenant headers', () => {
    const ctx = resolveContextFromHeaders(
      new Headers({ 'x-user-id': USER_ID }),
    );
    expect(ctx.userId).toBe(USER_ID);
    expect(ctx.tenantId).toBeNull();
    expect(ctx.role).toBeNull();
  });

  it('drops an unrecognised role header to null', () => {
    const ctx = resolveContextFromHeaders(
      new Headers({ 'x-user-id': USER_ID, 'x-role': 'superuser' }),
    );
    expect(ctx.role).toBeNull();
  });

  it('M3: partial tenant headers are unauthenticated, never half-trusted', () => {
    // tenantId alone (no memberId/role)
    expect(() =>
      resolveContextFromHeaders(
        new Headers({ 'x-user-id': USER_ID, 'x-tenant-id': TENANT_A }),
      ),
    ).toThrow(UnauthenticatedError);
    // tenantId + memberId but no role
    expect(() =>
      resolveContextFromHeaders(
        new Headers({
          'x-user-id': USER_ID,
          'x-tenant-id': TENANT_A,
          'x-member-id': 'member-a',
        }),
      ),
    ).toThrow(UnauthenticatedError);
    // actorType member without the tenant triple
    expect(() =>
      resolveContextFromHeaders(
        new Headers({ 'x-user-id': USER_ID, 'x-actor-type': 'member' }),
      ),
    ).toThrow(UnauthenticatedError);
    // Full tenant triple but actorType is not member
    expect(() =>
      resolveContextFromHeaders(
        new Headers({
          'x-user-id': USER_ID,
          'x-tenant-id': TENANT_A,
          'x-member-id': 'member-a',
          'x-role': 'owner',
          'x-actor-type': 'anon',
        }),
      ),
    ).toThrow(UnauthenticatedError);
  });
});

describe('requireCapability', () => {
  const ctxFor = (role: Role | null) => ({
    userId: USER_ID,
    tenantId: TENANT_A,
    memberId: 'member-a',
    role,
    actorType: 'member' as const,
  });

  it('passes when the role holds ANY listed capability (I1 alternatives)', () => {
    expect(() =>
      requireCapability(ctxFor('owner'), 'settings:danger', 'team:role'),
    ).not.toThrow();
    expect(() =>
      requireCapability(ctxFor('staff'), 'client:write'),
    ).not.toThrow();
    // Blueprint canonical alternatives: own-only staff and all-only
    // front_desk both pass the same list.
    expect(() =>
      requireCapability(
        ctxFor('staff'),
        'appointment:write:all',
        'appointment:write:own',
      ),
    ).not.toThrow();
    expect(() =>
      requireCapability(
        ctxFor('front_desk'),
        'appointment:write:all',
        'appointment:write:own',
      ),
    ).not.toThrow();
    // Owner passes a single-capability list.
    expect(() =>
      requireCapability(ctxFor('owner'), 'settings:danger'),
    ).not.toThrow();
  });

  it('readonly fails the alternatives list (holds neither)', () => {
    expect(() =>
      requireCapability(
        ctxFor('readonly'),
        'appointment:write:all',
        'appointment:write:own',
      ),
    ).toThrow('You do not have permission to do that');
  });

  it('empty capability list is a loud programming error, not Forbidden', () => {
    let caught: unknown;
    try {
      requireCapability(ctxFor('owner'));
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
    expect(caught).not.toBeInstanceOf(ForbiddenError);
    expect((caught as Error).message).toContain('at least one capability');
  });

  it('M3: a context without tenant identity is unauthenticated', () => {
    expect(() =>
      requireCapability(
        {
          userId: USER_ID,
          tenantId: null,
          memberId: null,
          role: 'owner',
          actorType: 'anon',
        },
        'client:write',
      ),
    ).toThrow(UnauthenticatedError);
  });

  it('owner-only message for settings:danger and team:role denials', () => {
    let caught: unknown;
    try {
      requireCapability(ctxFor('staff'), 'settings:danger');
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ForbiddenError);
    expect((caught as ForbiddenError).message).toBe(
      'Only an owner can change this',
    );
    expect((caught as ForbiddenError).capability).toBe('settings:danger');
  });

  it('payments message for settings:payments denial', () => {
    expect(() =>
      requireCapability(ctxFor('manager'), 'settings:payments'),
    ).toThrow('Only an owner can manage payments');
  });

  it('default message for other denials, including a null role', () => {
    expect(() => requireCapability(ctxFor('readonly'), 'client:write')).toThrow(
      'You do not have permission to do that',
    );
    expect(() => requireCapability(ctxFor(null), 'client:write')).toThrow(
      'You do not have permission to do that',
    );
  });
});
