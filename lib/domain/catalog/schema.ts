import { z } from 'zod';
import { STAFF_COLORS } from '../tenancy/schema';

// Catalogue input schemas (Phase 4): strict objects mirroring the
// 0005 DDL checks exactly — duration 5-1440 %5, buffers 0-240,
// class capacity >= 2 / appointment capacity = 1, deposit
// consistency (ck_services__deposit_consistent), tax 0-10000 bps.
// priceMajor stays a decimal STRING here; conversion to minor
// units happens in the domain functions via pricing.ts (tenant
// currency exponent), never in the schema.

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PRICE_MAJOR_RE = /^\d+(\.\d+)?$/;

export const RESOURCE_KINDS = [
  'room',
  'chair',
  'equipment',
  'vehicle',
  'other',
] as const;
export type ResourceKind = (typeof RESOURCE_KINDS)[number];

export const SERVICE_KINDS = ['appointment', 'class'] as const;
export const SERVICE_VISIBILITIES = ['public', 'link', 'hidden'] as const;
export const DEPOSIT_MODES = ['none', 'fixed', 'percent', 'full'] as const;
export const RESOURCE_REQUIREMENTS = ['required', 'optional'] as const;
export const SLOT_GRANULARITY_MINUTES = [5, 10, 15, 20, 30, 60] as const;

const serviceSlug = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(SLUG_RE, 'Use lowercase letters, numbers and hyphens');

const durationMinutes = z
  .number()
  .int()
  .min(5)
  .max(1440)
  .refine((value) => value % 5 === 0, {
    message: 'Duration must be a multiple of 5 minutes',
  });

const bufferMinutes = z.number().int().min(0).max(240);
const priceMajor = z
  .string()
  .trim()
  .regex(PRICE_MAJOR_RE, 'Enter a price like 45.00');

export type DepositValues = {
  depositMode?: 'none' | 'fixed' | 'percent' | 'full';
  depositValueMinor?: number | null;
  depositPercentBps?: number | null;
};

// Mirrors ck_services__deposit_consistent. In a PATCH the mode may
// be absent (the stored mode survives the merge, re-checked in the
// domain), so only present-mode conflicts are raised here; a patch
// that only lowers a fixed value to 0 is still caught because the
// merged triple must satisfy the same predicate.
function refineDeposit(
  values: DepositValues,
  addIssue: (path: string, message: string) => void,
  effectiveMode: DepositValues['depositMode'],
): void {
  const { depositValueMinor, depositPercentBps } = values;
  if (effectiveMode === 'none') {
    if (depositValueMinor != null) {
      addIssue(
        'depositValueMinor',
        'Clear the deposit amount when no deposit is required',
      );
    }
    if (depositPercentBps != null) {
      addIssue(
        'depositPercentBps',
        'Clear the deposit percent when no deposit is required',
      );
    }
  } else if (effectiveMode === 'fixed') {
    if (depositValueMinor == null || depositValueMinor <= 0) {
      addIssue('depositValueMinor', 'Enter a deposit amount above 0');
    }
  } else if (effectiveMode === 'percent') {
    if (depositPercentBps == null || depositPercentBps <= 0) {
      addIssue('depositPercentBps', 'Enter a deposit percent above 0');
    }
  }
  // 'full' accepts any stored values (DDL clause is unconditional).
}

function refineCapacity(
  kind: 'appointment' | 'class' | undefined,
  capacity: number | undefined,
  addIssue: (path: string, message: string) => void,
): void {
  if (capacity === undefined) {
    return;
  }
  if (kind === 'class' && capacity < 2) {
    addIssue('capacity', 'A class needs capacity of at least 2');
  }
  if ((kind === undefined || kind === 'appointment') && capacity !== 1) {
    addIssue('capacity', 'An appointment has capacity 1');
  }
}

const nullableText = (max: number) =>
  z.union([z.string().max(max), z.null()]).optional();

const serviceFields = {
  categoryId: z.string().trim().min(1).nullable().optional(),
  name: z.string().trim().min(1).max(120),
  slug: serviceSlug.optional(),
  description: nullableText(2000),
  imageUrl: z
    .union([z.string().trim().max(2048), z.null()])
    .optional(),
  color: z.union([z.enum(STAFF_COLORS), z.null()]).optional(),
  kind: z.enum(SERVICE_KINDS).optional(),
  durationMinutes,
  bufferBeforeMinutes: bufferMinutes.optional(),
  bufferAfterMinutes: bufferMinutes.optional(),
  priceMajor,
  taxRateBps: z
    .union([z.number().int().min(0).max(10000), z.null()])
    .optional(),
  taxInclusive: z.boolean().optional(),
  visibility: z.enum(SERVICE_VISIBILITIES).optional(),
  minNoticeMinutes: z
    .union([z.number().int().min(0), z.null()])
    .optional(),
  maxAdvanceDays: z
    .union([z.number().int().min(1).max(730), z.null()])
    .optional(),
  maxPerClientPerDay: z
    .union([z.number().int().min(1), z.null()])
    .optional(),
  requiresApproval: z.boolean().optional(),
  depositMode: z.enum(DEPOSIT_MODES).optional(),
  depositValueMinor: z
    .union([z.number().int().min(0), z.null()])
    .optional(),
  depositPercentBps: z
    .union([z.number().int().min(0).max(10000), z.null()])
    .optional(),
  capacity: z.number().int().min(1).optional(),
  // Legacy onboarding-manual fields (Phase 3 payloads keep working
  // through the onboarding wrapper): categoryName resolves via
  // find-or-create, showOnBookingPage=false maps to 'hidden'.
  categoryName: z.string().trim().min(1).max(80).optional(),
  showOnBookingPage: z.boolean().optional(),
};

export const createServiceCatalogInput = z
  .strictObject(serviceFields)
  .superRefine((value, ctx) => {
    const addIssue = (path: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message });
    // Omitted mode defaults to 'none' in the domain, so a stray
    // value/percent without a mode is a none-conflict.
    refineDeposit(value, addIssue, value.depositMode ?? 'none');
    refineCapacity(value.kind, value.capacity, addIssue);
  });
export type CreateServiceCatalogInput = z.infer<
  typeof createServiceCatalogInput
>;

// Patch fields for update / preview: every editor field optional,
// legacy onboarding fields excluded. Present-mode deposit rules
// and present capacity rules are checked here; the merged-row
// predicate is re-checked in the domain (updateService).
const servicePatchFields = {
  categoryId: serviceFields.categoryId,
  name: z.string().trim().min(1).max(120).optional(),
  slug: serviceFields.slug,
  description: serviceFields.description,
  imageUrl: serviceFields.imageUrl,
  color: serviceFields.color,
  kind: serviceFields.kind,
  durationMinutes: durationMinutes.optional(),
  bufferBeforeMinutes: serviceFields.bufferBeforeMinutes,
  bufferAfterMinutes: serviceFields.bufferAfterMinutes,
  priceMajor: priceMajor.optional(),
  taxRateBps: serviceFields.taxRateBps,
  taxInclusive: serviceFields.taxInclusive,
  visibility: serviceFields.visibility,
  minNoticeMinutes: serviceFields.minNoticeMinutes,
  maxAdvanceDays: serviceFields.maxAdvanceDays,
  maxPerClientPerDay: serviceFields.maxPerClientPerDay,
  requiresApproval: serviceFields.requiresApproval,
  depositMode: serviceFields.depositMode,
  depositValueMinor: serviceFields.depositValueMinor,
  depositPercentBps: serviceFields.depositPercentBps,
  capacity: serviceFields.capacity,
};

function refinePatch(
  value: z.infer<typeof servicePatchObject>,
  ctx: z.RefinementCtx,
): void {
  const addIssue = (path: string, message: string) =>
    ctx.addIssue({ code: 'custom', path: [path], message });
  // Patch-level deposit rules (merged-row truth is the domain's):
  // 'none' forbids any present amount; a fixed/percent patch may
  // omit the amount (stored value survives) but may not zero it.
  if (value.depositMode === 'none') {
    if (value.depositValueMinor != null) {
      addIssue(
        'depositValueMinor',
        'Clear the deposit amount when no deposit is required',
      );
    }
    if (value.depositPercentBps != null) {
      addIssue(
        'depositPercentBps',
        'Clear the deposit percent when no deposit is required',
      );
    }
  }
  if (
    (value.depositMode === 'fixed' || value.depositMode === undefined) &&
    value.depositValueMinor === 0
  ) {
    addIssue('depositValueMinor', 'Enter a deposit amount above 0');
  }
  if (
    (value.depositMode === 'percent' || value.depositMode === undefined) &&
    value.depositPercentBps === 0
  ) {
    addIssue('depositPercentBps', 'Enter a deposit percent above 0');
  }
  // Capacity-vs-kind is only judgeable when the patch states the
  // kind; a capacity-only patch is decided on the merged row in
  // the domain (an existing class may legitimately hold 5).
  if (value.kind !== undefined) {
    refineCapacity(value.kind, value.capacity, addIssue);
  }
}

const servicePatchObject = z.strictObject(servicePatchFields);

export const servicePatchInput = servicePatchObject.superRefine(refinePatch);
export type ServicePatchInput = z.infer<typeof servicePatchInput>;

export const updateServiceInput = z
  .strictObject({
    serviceId: z.string().trim().min(1),
    ...servicePatchFields,
  })
  .superRefine((value, ctx) => refinePatch(value, ctx));
export type UpdateServiceInput = z.infer<typeof updateServiceInput>;

export const serviceIdInput = z.strictObject({
  serviceId: z.string().trim().min(1),
});
export type ServiceIdInput = z.infer<typeof serviceIdInput>;

export const reorderServicesInput = z.strictObject({
  orderedIds: z.array(z.string().trim().min(1)).max(500),
});
export type ReorderServicesInput = z.infer<typeof reorderServicesInput>;

export const previewServiceChangeInput = z.strictObject({
  serviceId: z.string().trim().min(1),
  patch: servicePatchInput,
});
export type PreviewServiceChangeInput = z.infer<
  typeof previewServiceChangeInput
>;

// --- Staff assignment (service-editor surface, service:write) ---
// Overrides are nullable pass-throughs: null means "use the
// service's value" (staff_services comment in 0005).
export const setServiceStaffInput = z.strictObject({
  serviceId: z.string().trim().min(1),
  assignments: z
    .array(
      z.strictObject({
        staffProfileId: z.string().trim().min(1),
        durationMinutes: z
          .union([z.number().int().min(5).max(1440), z.null()])
          .optional(),
        priceMinor: z
          .union([z.number().int().min(0), z.null()])
          .optional(),
        isAvailable: z.boolean().optional(),
      }),
    )
    .max(500),
});
export type SetServiceStaffInput = z.infer<typeof setServiceStaffInput>;
export type ServiceStaffAssignment = SetServiceStaffInput['assignments'][number];

export const setServiceResourcesInput = z.strictObject({
  serviceId: z.string().trim().min(1),
  links: z
    .array(
      z.strictObject({
        resourceId: z.string().trim().min(1),
        requirement: z.enum(RESOURCE_REQUIREMENTS),
      }),
    )
    .max(500),
});
export type SetServiceResourcesInput = z.infer<
  typeof setServiceResourcesInput
>;

export const setServiceAddonsInput = z.strictObject({
  serviceId: z.string().trim().min(1),
  links: z
    .array(
      z.strictObject({
        addonId: z.string().trim().min(1),
        position: z.number().int().min(0).optional(),
      }),
    )
    .max(500),
});
export type SetServiceAddonsInput = z.infer<typeof setServiceAddonsInput>;

// --- Categories ---
export const createCategoryInput = z.strictObject({
  name: z.string().trim().min(1).max(80),
  description: nullableText(2000),
});
export type CreateCategoryInput = z.infer<typeof createCategoryInput>;

export const updateCategoryInput = z.strictObject({
  categoryId: z.string().trim().min(1),
  name: z.string().trim().min(1).max(80).optional(),
  description: nullableText(2000),
});
export type UpdateCategoryInput = z.infer<typeof updateCategoryInput>;

export const categoryIdInput = z.strictObject({
  categoryId: z.string().trim().min(1),
});
export type CategoryIdInput = z.infer<typeof categoryIdInput>;

export const reorderCategoriesInput = z.strictObject({
  orderedIds: z.array(z.string().trim().min(1)).max(500),
});
export type ReorderCategoriesInput = z.infer<typeof reorderCategoriesInput>;

// --- Addons ---
export const createAddonInput = z.strictObject({
  name: z.string().trim().min(1).max(80),
  durationMinutes: bufferMinutes.optional(),
  priceMajor: priceMajor.optional(),
});
export type CreateAddonInput = z.infer<typeof createAddonInput>;

export const updateAddonInput = z.strictObject({
  addonId: z.string().trim().min(1),
  name: z.string().trim().min(1).max(80).optional(),
  durationMinutes: bufferMinutes.optional(),
  priceMajor: priceMajor.optional(),
});
export type UpdateAddonInput = z.infer<typeof updateAddonInput>;

export const addonIdInput = z.strictObject({
  addonId: z.string().trim().min(1),
});
export type AddonIdInput = z.infer<typeof addonIdInput>;

// --- Resources ---
export const createResourceInput = z.strictObject({
  locationId: z.string().trim().min(1),
  name: z.string().trim().min(1).max(80),
  kind: z.enum(RESOURCE_KINDS).optional(),
  description: nullableText(2000),
  isActive: z.boolean().optional(),
});
export type CreateResourceInput = z.infer<typeof createResourceInput>;

export const updateResourceInput = z.strictObject({
  resourceId: z.string().trim().min(1),
  locationId: z.string().trim().min(1).optional(),
  name: z.string().trim().min(1).max(80).optional(),
  kind: z.enum(RESOURCE_KINDS).optional(),
  description: nullableText(2000),
  isActive: z.boolean().optional(),
});
export type UpdateResourceInput = z.infer<typeof updateResourceInput>;

export const resourceIdInput = z.strictObject({
  resourceId: z.string().trim().min(1),
});
export type ResourceIdInput = z.infer<typeof resourceIdInput>;

// --- Tenant booking settings (0002 tenants columns) ---
export const updateBookingSettingsInput = z.strictObject({
  slotGranularityMinutes: z
    .union([
      z.literal(5),
      z.literal(10),
      z.literal(15),
      z.literal(20),
      z.literal(30),
      z.literal(60),
    ])
    .optional(),
  minNoticeMinutes: z.number().int().min(0).optional(),
  maxAdvanceDays: z.number().int().min(1).max(730).optional(),
  allowAnyStaff: z.boolean().optional(),
  showUnavailableSlots: z.boolean().optional(),
  allowGuestBooking: z.boolean().optional(),
  holdMinutes: z.number().int().min(5).max(30).optional(),
});
export type UpdateBookingSettingsInput = z.infer<
  typeof updateBookingSettingsInput
>;
