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
  const actorType: ActorType =
    actorValue && (ACTOR_TYPES as readonly string[]).includes(actorValue)
      ? (actorValue as ActorType)
      : 'anon';
  return {
    userId,
    tenantId: headers.get('x-tenant-id'),
    memberId: headers.get('x-member-id'),
    role,
    actorType,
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

export function requireCapability(
  ctx: SessionContext,
  ...capabilities: string[]
): void {
  if (!ctx.role) {
    throw new ForbiddenError(
      forbiddenMessage(capabilities),
      capabilities[0],
    );
  }
  for (const capability of capabilities) {
    if (!can(ctx.role, capability)) {
      throw new ForbiddenError(forbiddenMessage(capabilities), capability);
    }
  }
}
