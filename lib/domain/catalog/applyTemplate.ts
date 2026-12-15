import type { TenantContext } from '../tenancy/context';
import { ConflictError } from '../tenancy/errors';
import {
  CLASS_CAPACITY,
  templateForSegment,
} from '../onboarding/templates';
import type { ServiceSegment } from '../tenancy/schema';
import {
  findOrCreateCategory,
  getTenantCurrencyExponent,
  insertService,
  validateServiceInput,
} from './createService';
import { InvalidPriceError, toMinorUnits } from './pricing';

// Template application (onboarding step 3): creates REAL service
// rows in the caller's transaction — accept-all ⇒ the business is
// bookable immediately (07-workflows/05 §1.4). Prices convert with
// the tenant currency exponent (a JPY tenant's "45.00" is 45 minor).

export async function applyTemplate(
  ctx: TenantContext,
  segment: ServiceSegment,
): Promise<{ segment: ServiceSegment; created: number; serviceIds: string[] }> {
  const template = templateForSegment(segment);
  if (!template) {
    throw new ConflictError('Choose a template from the list');
  }
  const exponent = await getTenantCurrencyExponent(ctx);
  const isClass = segment === 'class';
  const serviceIds: string[] = [];

  for (const service of template.services) {
    validateServiceInput({
      durationMinutes: service.durationMinutes,
      bufferAfterMinutes: service.bufferAfterMinutes,
    });
    let priceMinorUnits: number;
    try {
      priceMinorUnits = toMinorUnits(service.priceMajor, exponent);
    } catch (error) {
      if (error instanceof InvalidPriceError) {
        throw new ConflictError(
          `Template price "${service.priceMajor}" does not fit this currency: ${error.message}`,
        );
      }
      throw error;
    }
    const categoryId = await findOrCreateCategory(ctx, service.categoryName);
    const serviceId = await insertService(ctx, {
      name: service.name,
      durationMinutes: service.durationMinutes,
      priceMinorUnits,
      bufferAfterMinutes: service.bufferAfterMinutes,
      categoryId,
      kind: isClass ? 'class' : 'appointment',
      capacity: isClass ? CLASS_CAPACITY : 1,
      visibility: 'public',
    });
    serviceIds.push(serviceId);
  }

  return { segment, created: serviceIds.length, serviceIds };
}
