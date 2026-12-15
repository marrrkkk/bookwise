import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { ROLES } from './permissions';
import type { Role } from './permissions';

// Shared leaf module: pure types + closed const lists, imported by both
// lib/domain (as TenantContext) and lib/db/withTenant. It must never
// import lib/db, app, components, or Next/React — that keeps the lint
// carve-out for this exact subpath safe (eslint.config.mjs, lib/db block).
export { ROLES };
export type { Role };

export const ACTOR_TYPES = [
  'member',
  'client',
  'guest',
  'anon',
  'api_key',
  'operator',
  'system',
] as const;

export type ActorType = (typeof ACTOR_TYPES)[number];

// The transaction handle handed to domain code. Derived from the
// postgres-js driver's transaction callback so no schema generic is
// needed while there are no Drizzle tables yet (lib/db/client.ts
// passes no schema to drizzle()).
export type Tx = Parameters<
  Parameters<PostgresJsDatabase['transaction']>[0]
>[0];

/**
 * Caller identity resolved server-side (session + membership lookup)
 * and handed to withTenant. `actorType` is always set: 'anon' when
 * there is no session (every tenant policy then denies). `role` is
 * the member's role in THIS tenant, or null for non-members.
 */
export interface TenantContextInput {
  tenantId: string;
  memberId?: string | null;
  role?: Role | null;
  actorType: ActorType;
  userId?: string | null;
}

export interface TenantContext extends TenantContextInput {
  db: Tx;
}
