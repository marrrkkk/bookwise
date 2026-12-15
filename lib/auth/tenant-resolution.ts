import type { Role } from '@/lib/domain/tenancy/permissions';

// Pure active-tenant resolution (03-multi-tenancy-and-authz §4.1): no
// imports beyond types, so proxy/session/tests share one precedence rule.
// Memberships arrive ordered oldest-first (lib/auth/memberships.ts), so
// members[0] is the user's first tenant.
export interface Membership {
  tenantId: string;
  memberId: string;
  role: Role;
}

export type TenantSource = 'param' | 'cookie' | 'first';

export interface ResolvedTenant extends Membership {
  source: TenantSource;
}

// The client-visible active-tenant cookie (display concern only, §4.2):
// the server re-derives membership + role from the database on every
// request, so a tampered cookie can at most pick among the user's own
// tenants — resolveActiveTenant only honours it when it is a real
// membership.
export const TENANT_COOKIE_NAME = 'bw-tenant';
export const TENANT_COOKIE_MAX_AGE_SECONDS = 31_536_000; // 1 year

export interface TenantResolutionInput {
  tenantParam?: string | null;
  cookieTenantId?: string | null;
}

// Precedence: a ?tenant= naming an actual membership, else a valid
// cookie, else the oldest membership. Invalid param/cookie values fall
// through silently (typos and stale cookies must not break navigation).
// Zero memberships resolves to null (signup flow: tenant not created yet).
export function resolveActiveTenant(
  memberships: readonly Membership[],
  input: TenantResolutionInput = {},
): ResolvedTenant | null {
  if (input.tenantParam) {
    const byParam = memberships.find(
      (membership) => membership.tenantId === input.tenantParam,
    );
    if (byParam) {
      return { ...byParam, source: 'param' };
    }
  }
  if (input.cookieTenantId) {
    const byCookie = memberships.find(
      (membership) => membership.tenantId === input.cookieTenantId,
    );
    if (byCookie) {
      return { ...byCookie, source: 'cookie' };
    }
  }
  const first = memberships[0];
  return first ? { ...first, source: 'first' } : null;
}

// Whether the proxy should (re)persist the active tenant into the
// bw-tenant cookie: only on an explicit ?tenant= switch or when the
// resolved tenant differs from the cookie the browser sent. An
// unchanged cookie choice is left alone (no Set-Cookie churn).
export function shouldPersistTenantCookie(input: {
  tenantId: string | null;
  source: TenantSource | null;
  currentCookie: string | null;
}): boolean {
  if (!input.tenantId) {
    return false;
  }
  return input.source === 'param' || input.tenantId !== input.currentCookie;
}
