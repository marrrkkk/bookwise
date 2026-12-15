import { sql, type SQL } from 'drizzle-orm';
import type { TenantContext } from '../tenancy/context';
import { InvalidReferenceError } from '../tenancy/errors';
import { assertCategoryBelongs } from './categories';
import { getTenantCurrencyExponent } from './createService';
import { InvalidPriceError, toMinorUnits } from './pricing';
import type { ServicePatchInput } from './schema';
import { getService } from './services';
import {
  assertServiceSlugFree,
  assertServiceValues,
} from './serviceInvariants';

// Partial service update (Phase 4 editor). Absent keys leave the
// stored value untouched; explicit null clears a nullable column.
// Deposit + capacity rules are re-checked on the MERGED row (the
// patch-level zod refine can only see present keys), and an
// explicit slug must be free among active services (self excluded).

export async function updateService(
  ctx: TenantContext,
  serviceId: string,
  patch: ServicePatchInput,
): Promise<{ serviceId: string; changedFields: string[] }> {
  const current = await getService(ctx, serviceId);

  const mergedKind = patch.kind ?? current.kind;
  const mergedCapacity = patch.capacity ?? current.capacity;
  const mergedDepositMode = patch.depositMode ?? current.depositMode;
  assertServiceValues({
    kind: mergedKind,
    capacity: mergedCapacity,
    bufferBeforeMinutes:
      patch.bufferBeforeMinutes ?? current.bufferBeforeMinutes,
    bufferAfterMinutes: patch.bufferAfterMinutes ?? current.bufferAfterMinutes,
    deposit: {
      depositMode: mergedDepositMode,
      // Switching to 'none' clears stored amounts the patch did
      // not mention (the UPDATE below nulls them); an amount the
      // patch DOES mention still fails the none predicate.
      depositValueMinor:
        patch.depositValueMinor !== undefined
          ? patch.depositValueMinor
          : mergedDepositMode === 'none'
            ? null
            : current.depositValueMinor,
      depositPercentBps:
        patch.depositPercentBps !== undefined
          ? patch.depositPercentBps
          : mergedDepositMode === 'none'
            ? null
            : current.depositPercentBps,
    },
  });

  if (patch.categoryId != null) {
    await assertCategoryBelongs(ctx, patch.categoryId);
  }
  if (
    patch.slug !== undefined &&
    patch.slug.toLowerCase() !== current.slug.toLowerCase()
  ) {
    await assertServiceSlugFree(ctx, patch.slug, serviceId);
  }

  let priceMinorUnits: number | undefined;
  if (patch.priceMajor !== undefined) {
    const exponent = await getTenantCurrencyExponent(ctx);
    try {
      priceMinorUnits = toMinorUnits(patch.priceMajor, exponent);
    } catch (error) {
      if (error instanceof InvalidPriceError) {
        throw new InvalidReferenceError({ priceMajor: error.message });
      }
      throw error;
    }
  }

  const fragments: SQL[] = [];
  const changedFields: string[] = [];
  const set = (field: string, fragment: SQL) => {
    fragments.push(fragment);
    changedFields.push(field);
  };
  if (patch.categoryId !== undefined) {
    set('categoryId', sql`category_id = ${patch.categoryId}`);
  }
  if (patch.name !== undefined) {
    set('name', sql`name = ${patch.name}`);
  }
  if (patch.slug !== undefined) {
    set('slug', sql`slug = ${patch.slug}`);
  }
  if (patch.description !== undefined) {
    set('description', sql`description = ${patch.description}`);
  }
  if (patch.imageUrl !== undefined) {
    set('imageUrl', sql`image_url = ${patch.imageUrl}`);
  }
  if (patch.color !== undefined) {
    set('color', sql`color = ${patch.color}`);
  }
  if (patch.kind !== undefined) {
    set('kind', sql`kind = ${patch.kind}`);
  }
  if (patch.durationMinutes !== undefined) {
    set('durationMinutes', sql`duration_minutes = ${patch.durationMinutes}`);
  }
  if (patch.bufferBeforeMinutes !== undefined) {
    set(
      'bufferBeforeMinutes',
      sql`buffer_before_minutes = ${patch.bufferBeforeMinutes}`,
    );
  }
  if (patch.bufferAfterMinutes !== undefined) {
    set(
      'bufferAfterMinutes',
      sql`buffer_after_minutes = ${patch.bufferAfterMinutes}`,
    );
  }
  if (priceMinorUnits !== undefined) {
    set('priceMajor', sql`price_minor = ${priceMinorUnits}`);
  }
  if (patch.taxRateBps !== undefined) {
    set('taxRateBps', sql`tax_rate_bps = ${patch.taxRateBps}`);
  }
  if (patch.taxInclusive !== undefined) {
    set('taxInclusive', sql`tax_inclusive = ${patch.taxInclusive}`);
  }
  if (patch.visibility !== undefined) {
    set('visibility', sql`visibility = ${patch.visibility}`);
  }
  if (patch.minNoticeMinutes !== undefined) {
    set(
      'minNoticeMinutes',
      sql`min_notice_minutes = ${patch.minNoticeMinutes}`,
    );
  }
  if (patch.maxAdvanceDays !== undefined) {
    set('maxAdvanceDays', sql`max_advance_days = ${patch.maxAdvanceDays}`);
  }
  if (patch.maxPerClientPerDay !== undefined) {
    set(
      'maxPerClientPerDay',
      sql`max_per_client_per_day = ${patch.maxPerClientPerDay}`,
    );
  }
  if (patch.requiresApproval !== undefined) {
    set('requiresApproval', sql`requires_approval = ${patch.requiresApproval}`);
  }
  if (patch.depositMode !== undefined) {
    set('depositMode', sql`deposit_mode = ${patch.depositMode}`);
  }
  if (patch.depositValueMinor !== undefined) {
    set(
      'depositValueMinor',
      sql`deposit_value_minor = ${patch.depositValueMinor}`,
    );
  }
  if (patch.depositPercentBps !== undefined) {
    set(
      'depositPercentBps',
      sql`deposit_percent_bps = ${patch.depositPercentBps}`,
    );
  }
  if (patch.capacity !== undefined) {
    set('capacity', sql`capacity = ${patch.capacity}`);
  }

  if (fragments.length === 0) {
    return { serviceId, changedFields };
  }
  // Switching depositMode to 'none' must clear stored amounts the
  // patch did not mention — the merged assert above only proves
  // the patch words are consistent, not the final row.
  if (
    mergedDepositMode === 'none' &&
    patch.depositMode === 'none' &&
    patch.depositValueMinor === undefined
  ) {
    fragments.push(sql`deposit_value_minor = null`);
    if (!changedFields.includes('depositValueMinor')) {
      changedFields.push('depositValueMinor');
    }
  }
  if (
    mergedDepositMode === 'none' &&
    patch.depositMode === 'none' &&
    patch.depositPercentBps === undefined
  ) {
    fragments.push(sql`deposit_percent_bps = null`);
    if (!changedFields.includes('depositPercentBps')) {
      changedFields.push('depositPercentBps');
    }
  }

  await ctx.db.execute(sql`
    update public.services
       set ${sql.join(fragments, sql.raw(', '))}
     where id = ${serviceId} and tenant_id = ${ctx.tenantId}
  `);
  return { serviceId, changedFields };
}
