import type { TenantContext, Tx } from '../tenancy/context';

// The executor shape every booking function takes. It is the structural
// subset shared by the two sanctioned paths: a TenantContext from
// withTenant (admin/member writes) and a PrivilegedContext plus tenantId
// (public guest writes, M5). Both already run inside one transaction, so
// tenantId + db is all the SQL below ever needs.
export interface BookingContext {
  tenantId: string;
  db: Tx;
}

// Scheduling (M3) takes a full TenantContext. Adapt here, in the booking
// layer, so booking callers never construct actor fields: preserve them
// when the caller already is a TenantContext (admin path), and fill the
// system/null defaults for a bare privileged guest context. The fields
// are identity metadata only — the DB session's GUCs/role were set by
// whichever executor opened the transaction, not by this object.
export function asTenantContext(ctx: BookingContext): TenantContext {
  const maybe = ctx as Partial<TenantContext>;
  return {
    tenantId: ctx.tenantId,
    db: ctx.db,
    actorType: maybe.actorType ?? 'system',
    role: maybe.role ?? null,
    memberId: maybe.memberId ?? null,
    userId: maybe.userId ?? null,
  };
}
