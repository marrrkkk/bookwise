// Pure precedence matrix for resolveActiveTenant (03 §4.1): valid
// ?tenant= > valid cookie > oldest membership; invalid values fall
// through; zero memberships resolve to null (signup pending tenant).
import { describe, expect, it } from 'vitest';
import {
  resolveActiveTenant,
  shouldPersistTenantCookie,
  type Membership,
} from '../../lib/auth/tenant-resolution';

const TENANT_A = '11111111-1111-1111-1111-111111111111';
const TENANT_B = '22222222-2222-2222-2222-222222222222';
const TENANT_C = '33333333-3333-3333-3333-333333333333';

const MEMBERSHIPS: Membership[] = [
  { tenantId: TENANT_A, memberId: 'member-a', role: 'owner' },
  { tenantId: TENANT_B, memberId: 'member-b', role: 'staff' },
];

describe('resolveActiveTenant', () => {
  it('prefers a valid ?tenant= param over cookie and first', () => {
    const resolved = resolveActiveTenant(MEMBERSHIPS, {
      tenantParam: TENANT_B,
      cookieTenantId: TENANT_A,
    });
    expect(resolved).toEqual({
      tenantId: TENANT_B,
      memberId: 'member-b',
      role: 'staff',
      source: 'param',
    });
  });

  it('falls through an invalid ?tenant= to a valid cookie', () => {
    const resolved = resolveActiveTenant(MEMBERSHIPS, {
      tenantParam: TENANT_C,
      cookieTenantId: TENANT_B,
    });
    expect(resolved?.tenantId).toBe(TENANT_B);
    expect(resolved?.source).toBe('cookie');
  });

  it('falls through invalid param and cookie to the first membership', () => {
    const resolved = resolveActiveTenant(MEMBERSHIPS, {
      tenantParam: TENANT_C,
      cookieTenantId: TENANT_C,
    });
    expect(resolved?.tenantId).toBe(TENANT_A);
    expect(resolved?.source).toBe('first');
  });

  it('uses a valid cookie when no param is given', () => {
    const resolved = resolveActiveTenant(MEMBERSHIPS, {
      cookieTenantId: TENANT_B,
    });
    expect(resolved?.tenantId).toBe(TENANT_B);
    expect(resolved?.source).toBe('cookie');
  });

  it('uses the first (oldest) membership with neither param nor cookie', () => {
    const resolved = resolveActiveTenant(MEMBERSHIPS, {});
    expect(resolved?.tenantId).toBe(TENANT_A);
    expect(resolved?.source).toBe('first');
  });

  it('treats empty-string param/cookie as absent', () => {
    const resolved = resolveActiveTenant(MEMBERSHIPS, {
      tenantParam: '',
      cookieTenantId: '',
    });
    expect(resolved?.source).toBe('first');
  });

  it('shouldPersistTenantCookie: param switch always persists, unchanged cookie does not', () => {
    // Explicit ?tenant= switch persists even when it matches the cookie.
    expect(
      shouldPersistTenantCookie({
        tenantId: TENANT_B,
        source: 'param',
        currentCookie: TENANT_B,
      }),
    ).toBe(true);
    // Cookie/first resolutions matching the sent cookie do not rewrite.
    expect(
      shouldPersistTenantCookie({
        tenantId: TENANT_B,
        source: 'cookie',
        currentCookie: TENANT_B,
      }),
    ).toBe(false);
    expect(
      shouldPersistTenantCookie({
        tenantId: TENANT_A,
        source: 'first',
        currentCookie: TENANT_A,
      }),
    ).toBe(false);
    // A changed resolution (stale cookie, first visit) persists.
    expect(
      shouldPersistTenantCookie({
        tenantId: TENANT_A,
        source: 'first',
        currentCookie: TENANT_C,
      }),
    ).toBe(true);
    expect(
      shouldPersistTenantCookie({
        tenantId: TENANT_A,
        source: 'first',
        currentCookie: null,
      }),
    ).toBe(true);
    // No tenant resolved: never persist (proxy clears instead).
    expect(
      shouldPersistTenantCookie({
        tenantId: null,
        source: null,
        currentCookie: TENANT_A,
      }),
    ).toBe(false);
  });

  it('returns null for zero memberships', () => {
    expect(resolveActiveTenant([], {})).toBeNull();
    expect(
      resolveActiveTenant([], {
        tenantParam: TENANT_A,
        cookieTenantId: TENANT_A,
      }),
    ).toBeNull();
  });
});
