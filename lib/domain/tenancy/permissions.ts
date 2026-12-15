/**
 * auth-01: the single source of truth for role capabilities. The SQL in
 * `supabase/capabilities.generated.sql` is generated from this matrix by
 * `scripts/gen-capabilities.ts`; drift between TS and SQL is a CI failure
 * (`node scripts/gen-capabilities.ts --check`).
 *
 * Canonical colon strings verbatim from `blueprints/05-data/04-rls-policies.sql`
 * section 1 (`private.capabilities_for_role`); authored order preserved.
 * Erasable-types only (const tuples/arrays + type aliases) so the generator
 * can import this file under Node type stripping.
 */
export const ROLES = [
  'owner',
  'manager',
  'staff',
  'front_desk',
  'readonly',
] as const;

export type Role = (typeof ROLES)[number];

export const CAPABILITIES_BY_ROLE: Record<Role, readonly string[]> = {
  owner: [
    'appointment:read:all',
    'appointment:write:all',
    'appointment:move:all',
    'appointment:cancel:all',
    'appointment:status:all',
    'client:read:all',
    'client:write',
    'client:delete',
    'sale:read:all',
    'sale:write:all',
    'sale:refund',
    'service:read',
    'service:write',
    'availability:read:all',
    'availability:write:all',
    'availability:write:own',
    'team:read',
    'team:write',
    'team:role',
    'settings:read',
    'settings:write',
    'settings:payments',
    'settings:danger',
    'platform:read',
    'platform:write',
    'insights:read',
  ],
  manager: [
    'appointment:read:all',
    'appointment:write:all',
    'appointment:move:all',
    'appointment:cancel:all',
    'appointment:status:all',
    'client:read:all',
    'client:write',
    'sale:read:all',
    'sale:write:all',
    'sale:refund',
    'service:read',
    'service:write',
    'availability:read:all',
    'availability:write:all',
    'availability:write:own',
    'team:read',
    'team:write',
    'team:role',
    'settings:read',
    'settings:write',
    'platform:read',
    'platform:write',
    'insights:read',
  ],
  staff: [
    'appointment:read:own',
    'appointment:write:own',
    'appointment:move:own',
    'appointment:cancel:own',
    'appointment:status:own',
    'client:read:own',
    'client:write',
    'sale:read:own',
    'sale:write:own',
    'service:read',
    'availability:read:all',
    'availability:write:own',
    'insights:read:none',
  ],
  front_desk: [
    'appointment:read:all',
    'appointment:write:all',
    'appointment:move:all',
    'appointment:cancel:all',
    'appointment:status:all',
    'client:read:all',
    'client:write',
    'sale:read:all',
    'sale:write:all',
    'service:read',
    'availability:read:all',
  ],
  readonly: [
    'appointment:read:all',
    'client:read:all',
    'sale:read:all',
    'service:read',
    'availability:read:all',
    'team:read',
    'settings:read',
    'platform:read',
    'insights:read',
  ],
};

export const ALL_CAPABILITIES: readonly string[] = [
  ...new Set(ROLES.flatMap((role) => CAPABILITIES_BY_ROLE[role])),
].sort();

export function capabilitiesForRole(role: Role): readonly string[] {
  return CAPABILITIES_BY_ROLE[role];
}

export function can(role: Role, capability: string): boolean {
  return CAPABILITIES_BY_ROLE[role].includes(capability);
}
