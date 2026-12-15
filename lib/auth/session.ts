import type { ActorType } from '@/lib/domain/tenancy/context';
import type { Role } from '@/lib/domain/tenancy/permissions';
import { listMembershipsForUser } from './memberships';
import type { SessionUser } from './supabase/middleware';
import {
  resolveActiveTenant,
  type Membership,
  type TenantResolutionInput,
  type TenantSource,
} from './tenant-resolution';

// Server-side caller identity, re-derived from the database on every
// request (auth-07: a role change is visible on the next request).
// Nullable fields are meaningful, not absent data:
// - no user: every field null (proxy sets no trusted headers beyond nonce)
// - user with zero memberships: userId set, tenant fields null — the
//   signup flow before its tenant exists; guards still authenticate the
//   user for tenant-creating actions, which need no tenant context
// - member: fully resolved, actorType 'member'
export interface SessionContext {
  userId: string | null;
  tenantId: string | null;
  memberId: string | null;
  role: Role | null;
  actorType: ActorType | null;
}

export interface ResolvedSessionContext extends SessionContext {
  tenantSource: TenantSource | null;
}

export interface SessionDeps {
  getUser?: () => Promise<SessionUser | null>;
  listMemberships?: (userId: string) => Promise<readonly Membership[]>;
}

// Default getUser for server-side callers (actions/components): the ssr
// server client. The proxy injects its own getUser from updateSession's
// result instead of resolving the session twice. Dynamic import keeps
// next/headers (pulled in by the server client) out of the proxy path.
async function defaultGetUser(): Promise<SessionUser | null> {
  const { createSupabaseServerClient } = await import(
    './supabase/server'
  );
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getUser();
  return data.user
    ? { id: data.user.id, email: data.user.email ?? null }
    : null;
}

const ANONYMOUS: ResolvedSessionContext = {
  userId: null,
  tenantId: null,
  memberId: null,
  role: null,
  actorType: null,
  tenantSource: null,
};

export async function resolveSessionContext(
  deps: SessionDeps = {},
  req: TenantResolutionInput = {},
): Promise<ResolvedSessionContext> {
  const getUser = deps.getUser ?? defaultGetUser;
  const listMemberships = deps.listMemberships ?? listMembershipsForUser;

  const user = await getUser();
  if (!user) {
    return ANONYMOUS;
  }

  const memberships = await listMemberships(user.id);
  const active = resolveActiveTenant(memberships, req);
  if (!active) {
    return { ...ANONYMOUS, userId: user.id };
  }

  return {
    userId: user.id,
    tenantId: active.tenantId,
    memberId: active.memberId,
    role: active.role,
    actorType: 'member',
    tenantSource: active.source,
  };
}
