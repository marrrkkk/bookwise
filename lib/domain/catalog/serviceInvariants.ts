import { sql } from 'drizzle-orm';
import type { TenantContext } from '../tenancy/context';
import { InvalidReferenceError } from '../tenancy/errors';

// Merged-row service invariants (DDL checks re-stated so a direct
// domain call, not only the zod layer, fails with fieldErrors).
// Deposit predicate mirrors ck_services__deposit_consistent
// exactly; class capacity >= 2 / appointment = 1 mirrors 0005
// (the domain doc's ">= 1" for classes loses to the schema, per
// ruling). Kept apart from services.ts (create/list/archive) and
// updateService.ts (partial merge) so each file stays one concern.

export function assertServiceValues(values: {
  kind: string;
  capacity: number;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
  deposit: {
    depositMode: string;
    depositValueMinor?: number | null;
    depositPercentBps?: number | null;
  };
}): void {
  const fieldErrors: Record<string, string> = {};
  if (
    !Number.isInteger(values.bufferBeforeMinutes) ||
    values.bufferBeforeMinutes < 0 ||
    values.bufferBeforeMinutes > 240
  ) {
    fieldErrors.bufferBeforeMinutes =
      'Buffer before must be between 0 and 240 minutes';
  }
  if (
    !Number.isInteger(values.bufferAfterMinutes) ||
    values.bufferAfterMinutes < 0 ||
    values.bufferAfterMinutes > 240
  ) {
    fieldErrors.bufferAfterMinutes =
      'Buffer after must be between 0 and 240 minutes';
  }
  if (values.kind === 'class' && values.capacity < 2) {
    fieldErrors.capacity = 'A class needs capacity of at least 2';
  }
  if (values.kind === 'appointment' && values.capacity !== 1) {
    fieldErrors.capacity = 'An appointment has capacity 1';
  }
  const { depositMode, depositValueMinor, depositPercentBps } =
    values.deposit;
  if (depositMode === 'none') {
    if (depositValueMinor != null) {
      fieldErrors.depositValueMinor =
        'Clear the deposit amount when no deposit is required';
    }
    if (depositPercentBps != null) {
      fieldErrors.depositPercentBps =
        'Clear the deposit percent when no deposit is required';
    }
  } else if (depositMode === 'fixed') {
    if (depositValueMinor == null || depositValueMinor <= 0) {
      fieldErrors.depositValueMinor = 'Enter a deposit amount above 0';
    }
  } else if (depositMode === 'percent') {
    if (depositPercentBps == null || depositPercentBps <= 0) {
      fieldErrors.depositPercentBps = 'Enter a deposit percent above 0';
    }
  }
  if (Object.keys(fieldErrors).length > 0) {
    throw new InvalidReferenceError(fieldErrors);
  }
}

// Active-service slug uniqueness inside the tenant (the partial
// unique index uq_services__tenant_slug). citext compares
// case-insensitively; excludeId supports the update self-row.
export async function assertServiceSlugFree(
  ctx: TenantContext,
  slug: string,
  excludeId?: string,
): Promise<void> {
  const rows = (await ctx.db.execute(sql`
    select id::text as id
      from public.services
     where tenant_id = ${ctx.tenantId} and slug = ${slug}
       and archived_at is null
       and (${excludeId ?? null}::uuid is null or id <> ${excludeId ?? null})
     limit 1
  `)) as unknown as Array<{ id: string }>;
  if (rows.length > 0) {
    throw new InvalidReferenceError({
      slug: 'That link is already used by another service',
    });
  }
}
