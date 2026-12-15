import { sql } from 'drizzle-orm';
import { ACTOR_TYPES, ROLES } from '@/lib/domain/tenancy/context';
import type {
  TenantContext,
  TenantContextInput,
} from '@/lib/domain/tenancy/context';
import { getDb } from './client';

export type {
  TenantContext,
  TenantContextInput,
} from '@/lib/domain/tenancy/context';

// The only connection path for tenant data (03-multi-tenancy-and-authz
// §4.1): opens ONE transaction on the app pool, switches to the
// RLS-subject `authenticated` role, sets the app.* GUCs (§1.2) with
// SET LOCAL (reverted at transaction end, so pooled connections
// cannot leak them), then hands the transaction to the caller as
// ctx.db. Errors from fn propagate unchanged (the transaction rolls
// back); converting them to ActionResult is lib/actions/result.ts's
// job, not this module's.
//
// Hosted equivalent: DATABASE_URL is a pooler connection as an
// `authenticated`-role user, so `set local role authenticated` is a
// no-op there; the service_role connection must NEVER serve this path
// because it bypasses RLS. Locally the app pool connects as
// `bookwise_app` (db-init grants it membership in `authenticated`,
// which is what makes SET ROLE legal).
//
// app.user_id feeds the local auth.uid() shim (scripts/db-init.sh);
// hosted Supabase auth.uid() reads the JWT instead. The GUC is set on
// both paths so helpers reading app.* directly behave the same.
//
// SET LOCAL cannot take bind parameters, so values are inlined as
// literals: every value is validated first (UUID shape / closed lists
// below) and single quotes are doubled. Do not relax the validation —
// it is the injection boundary for these statements.
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertUuid(field: string, value: string): void {
  if (!UUID_RE.test(value)) {
    throw new Error(`withTenant: invalid ${field}`);
  }
}

function validateInput(input: TenantContextInput): void {
  assertUuid('tenantId', input.tenantId);
  if (input.memberId) {
    assertUuid('memberId', input.memberId);
  }
  if (input.userId) {
    assertUuid('userId', input.userId);
  }
  if (input.role && !(ROLES as readonly string[]).includes(input.role)) {
    throw new Error('withTenant: invalid role');
  }
  if (!(ACTOR_TYPES as readonly string[]).includes(input.actorType)) {
    throw new Error('withTenant: invalid actorType');
  }
}

function sqlLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

export async function withTenant<T>(
  input: TenantContextInput,
  fn: (ctx: TenantContext) => Promise<T>,
): Promise<T> {
  // Throws before any connection is touched on malformed identity.
  validateInput(input);
  return getDb().transaction(async (tx) => {
    await tx.execute(sql.raw('set local role authenticated'));
    await tx.execute(
      sql.raw(`set local app.tenant_id = ${sqlLiteral(input.tenantId)}`),
    );
    await tx.execute(
      sql.raw(
        `set local app.member_id = ${sqlLiteral(input.memberId ?? '')}`,
      ),
    );
    await tx.execute(
      sql.raw(`set local app.role = ${sqlLiteral(input.role ?? '')}`),
    );
    await tx.execute(
      sql.raw(`set local app.actor_type = ${sqlLiteral(input.actorType)}`),
    );
    await tx.execute(
      sql.raw(`set local app.user_id = ${sqlLiteral(input.userId ?? '')}`),
    );
    const ctx: TenantContext = {
      tenantId: input.tenantId,
      memberId: input.memberId || null,
      role: input.role || null,
      actorType: input.actorType,
      userId: input.userId || null,
      db: tx,
    };
    return fn(ctx);
  });
}
