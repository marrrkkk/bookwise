import type { ActorType } from '@/lib/domain/tenancy/context';
import { ACTOR_TYPES } from '@/lib/domain/tenancy/context';
import {
  ForbiddenError,
  UnauthenticatedError,
} from '@/lib/domain/tenancy/errors';
import { ROLES, can } from '@/lib/domain/tenancy/permissions';
import type { Role } from '@/lib/domain/tenancy/permissions';
import type { SessionContext } from './session';

// The trusted-header contract (03 §4.1): proxy.ts strips every inbound
// x-* trusted header, then sets x-user-id / x-tenant-id / x-member-id /
// x-role / x-actor-type from the resolved session. Anything reading
// these headers server-side may therefore trust them; anything else
// (client-supplied) never reaches here. Enforcement points 1+2 of §2.3
// — RLS (point 3) backstops a missing guard.
//
// TRUST BOUNDARY (I5): these headers are valid ONLY on routes the proxy
// matched (proxy.ts matcher). There — and only there — the proxy has
// stripped inbound copies and set its own from the verified session.
// On unmatched paths (static assets the matcher excludes) no proxy ran,
// nothing stripped or set these headers, and resolveContext must NEVER
// be called: a client-supplied x-user-id there would be
// attacker-controlled. Code reachable only via matched routes (pages,
// server actions, route handlers) may rely on this contract.
type HeaderGetter = Pick<Headers, 'get'>;

// Pure core (unit-testable without next/headers): missing x-user-id
// means no verified session reached this request. A user with no active
// tenant (x-tenant-id absent) still resolves — tenant-creating actions
// authenticate this way; tenant-scoped actions additionally require the
// tenant fields via requireCapability/withTenant.
export function resolveContextFromHeaders(
  headers: HeaderGetter,
): SessionContext {
  const userId = headers.get('x-user-id');
  if (!userId) {
    throw new UnauthenticatedError();
  }
  const roleValue = headers.get('x-role');
  const role: Role | null =
    roleValue && (ROLES as readonly string[]).includes(roleValue)
      ? (roleValue as Role)
      : null;
  const actorValue = headers.get('x-actor-type');
  const actorType: ActorType | null =
    actorValue && (ACTOR_TYPES as readonly string[]).includes(actorValue)
      ? (actorValue as ActorType)
      : null;
  const tenantId = headers.get('x-tenant-id');
  const memberId = headers.get('x-member-id');

  // Consistency (M3): the proxy sets the tenant triple
  // (x-tenant-id + x-member-id + x-role) together with
  // x-actor-type=member, or none of them (user-only context awaiting a
  // first tenant). Any partial or mismatched combination can only come
  // from hand-crafted headers — treat it as unauthenticated rather
  // than guessing which half to trust.
  const tenantFields = [tenantId, memberId, role];
  const presentCount = tenantFields.filter((value) => value !== null).length;
  if (presentCount !== 0 && presentCount !== tenantFields.length) {
    throw new UnauthenticatedError();
  }
  if (presentCount === tenantFields.length && actorType !== 'member') {
    throw new UnauthenticatedError();
  }
  if (presentCount === 0 && actorType === 'member') {
    throw new UnauthenticatedError();
  }

  return {
    userId,
    tenantId,
    memberId,
    role,
    actorType: actorType ?? 'anon',
  };
}

export async function resolveContext(): Promise<SessionContext> {
  // Dynamic import: keeps next/headers out of this module's static graph
  // so the pure core above stays importable in plain unit tests.
  const { headers } = await import('next/headers');
  return resolveContextFromHeaders(await headers());
}

export async function requireSession(): Promise<SessionContext> {
  return resolveContext();
}

// Human messages (S15 vocabulary: name who may act, never "Oops"). The
// capability itself stays server-side — ForbiddenError carries it, the
// action wrapper drops it before the client (lib/actions/result.ts).
function forbiddenMessage(capabilities: readonly string[]): string {
  if (
    capabilities.includes('settings:danger') ||
    capabilities.includes('team:role')
  ) {
    return 'Only an owner can change this';
  }
  if (capabilities.includes('settings:payments')) {
    return 'Only an owner can manage payments';
  }
  return 'You do not have permission to do that';
}

// ANY semantics (I1): the guard passes when the role holds AT LEAST ONE
// listed capability — the canonical blueprint call passes alternatives,
// e.g. ('appointment:write:all', 'appointment:write:own') for staff
// (own) and front_desk (all) alike. It throws only when none match; the
// human message is then picked from the listed capabilities. An empty
// list is a programming error and fails loud. A context without tenant
// identity (partial/hand-crafted headers that slipped past validation)
// is unauthenticated for tenant-scoped capabilities (M3).
export function requireCapability(
  ctx: SessionContext,
  ...capabilities: string[]
): void {
  if (capabilities.length === 0) {
    throw new Error('requireCapability: at least one capability is required');
  }
  if (!ctx.tenantId || !ctx.memberId) {
    throw new UnauthenticatedError();
  }
  const role = ctx.role;
  if (role && capabilities.some((capability) => can(role, capability))) {
    return;
  }
  throw new ForbiddenError(forbiddenMessage(capabilities), capabilities[0]);
}
