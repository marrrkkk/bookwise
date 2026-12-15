import { z } from 'zod';
import { toMajorString } from '@/lib/format/money';
import type { ServiceEditorData } from '../catalog-types';

// Service editor form schema + defaults/payload builders (one
// schema, two consumers: RHF resolves with it client-side, the
// server actions parse the same fields). Nullable numerics stay
// STRINGS in the form ('' = inherit/clear) and convert to
// number|null only in servicePayload below. Field limits mirror
// the 0005 DDL checks (duration 5-1440 %5, buffers 0-240, tax
// 0-10000 bps, advance 1-730, deposit consistency).

const optInt = (min: number, max: number, message: string) =>
  z.string().refine((value) => {
    const trimmed = value.trim();
    if (trimmed === '') {
      return true;
    }
    if (!/^\d+$/.test(trimmed)) {
      return false;
    }
    const parsed = Number(trimmed);
    return parsed >= min && parsed <= max;
  }, message);

export const staffRowSchema = z.object({
  staffProfileId: z.string(),
  assigned: z.boolean(),
  durationMinutes: optInt(5, 1440, 'Duration override must be 5–1440 minutes'),
  priceMajor: z.union([
    z.literal(''),
    z
      .string()
      .trim()
      .regex(/^\d+(\.\d+)?$/, 'Enter a price like 45.00'),
  ]),
  isAvailable: z.boolean(),
});

export const resourceRowSchema = z.object({
  resourceId: z.string(),
  linked: z.boolean(),
  requirement: z.enum(['required', 'optional']),
});

export const addonRowSchema = z.object({
  addonId: z.string(),
  linked: z.boolean(),
});

export const serviceEditorSchema = z
  .object({
    name: z.string().trim().min(1, 'Enter a service name').max(120),
    slug: z.union([
      z.literal(''),
      z
        .string()
        .trim()
        .max(40)
        .regex(
          /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
          'Use lowercase letters, numbers and hyphens',
        ),
    ]),
    categoryId: z.string(),
    description: z.string().trim().max(2000),
    imageUrl: z.string().trim().max(2048),
    color: z.enum([
      '',
      'data-1',
      'data-2',
      'data-3',
      'data-4',
      'data-5',
      'data-6',
      'data-7',
      'data-8',
    ]),
    kind: z.enum(['appointment', 'class']),
    priceMajor: z
      .string()
      .trim()
      .regex(/^\d+(\.\d+)?$/, 'Enter a price like 45.00'),
    taxRateBps: optInt(0, 10000, 'Tax rate must be between 0 and 10000'),
    taxInclusive: z.boolean(),
    durationMinutes: z
      .number()
      .int('Enter whole minutes')
      .min(5, 'Duration must be at least 5 minutes')
      .max(1440, 'Duration must be at most 1440 minutes')
      .refine(
        (value) => value % 5 === 0,
        'Duration must be a multiple of 5 minutes',
      ),
    bufferBeforeMinutes: z.number().int().min(0).max(240),
    bufferAfterMinutes: z.number().int().min(0).max(240),
    capacity: z.number().int().min(1).max(999),
    visibility: z.enum(['public', 'link', 'hidden']),
    minNoticeMinutes: optInt(
      0,
      100000,
      'Minimum notice must be 0 or more minutes',
    ),
    maxAdvanceDays: optInt(
      1,
      730,
      'Maximum advance must be between 1 and 730 days',
    ),
    maxPerClientPerDay: optInt(1, 999, 'Enter 1 or more bookings per day'),
    requiresApproval: z.boolean(),
    depositMode: z.enum(['none', 'fixed', 'percent', 'full']),
    depositValueMajor: z.union([
      z.literal(''),
      z
        .string()
        .trim()
        .regex(/^\d+(\.\d+)?$/, 'Enter an amount like 20.00'),
    ]),
    depositPercent: optInt(1, 100, 'Enter a percentage between 1 and 100'),
    staff: z.array(staffRowSchema),
    resources: z.array(resourceRowSchema),
    addons: z.array(addonRowSchema),
  })
  .superRefine((values, ctx) => {
    if (values.kind === 'class' && values.capacity < 2) {
      ctx.addIssue({
        code: 'custom',
        path: ['capacity'],
        message: 'Classes need a capacity of at least 2',
      });
    }
    if (
      values.depositMode === 'fixed' &&
      values.depositValueMajor.trim() === ''
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['depositValueMajor'],
        message: 'Enter the deposit amount',
      });
    }
    if (
      values.depositMode === 'percent' &&
      values.depositPercent.trim() === ''
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['depositPercent'],
        message: 'Enter the deposit percentage',
      });
    }
  });

export type ServiceEditorValues = z.infer<typeof serviceEditorSchema>;
export type StaffRow = ServiceEditorValues['staff'][number];
export type ResourceRow = ServiceEditorValues['resources'][number];
export type AddonRow = ServiceEditorValues['addons'][number];

export const SERVICE_FIELD_LABELS: Record<string, string> = {
  name: 'Name',
  slug: 'Link slug',
  categoryId: 'Category',
  description: 'Description',
  imageUrl: 'Image URL',
  color: 'Colour',
  kind: 'Kind',
  priceMajor: 'Price',
  taxRateBps: 'Tax rate',
  taxInclusive: 'Tax inclusive pricing',
  durationMinutes: 'Duration',
  bufferBeforeMinutes: 'Buffer before',
  bufferAfterMinutes: 'Buffer after',
  capacity: 'Capacity',
  visibility: 'Visibility',
  minNoticeMinutes: 'Minimum notice',
  maxAdvanceDays: 'Maximum advance',
  maxPerClientPerDay: 'Max per client per day',
  requiresApproval: 'Requires approval',
  depositMode: 'Deposit',
  depositValueMajor: 'Deposit amount',
  depositPercent: 'Deposit percentage',
};

export const SERVICE_RENDERED_FIELDS = Object.keys(SERVICE_FIELD_LABELS);

function nullableInt(value: string): number | null {
  const trimmed = value.trim();
  return trimmed === '' ? null : Number(trimmed);
}

export function defaultsFromData(data: ServiceEditorData): ServiceEditorValues {
  const service = data.service;
  const assignmentByStaff = new Map(
    data.staffAssignments.map((a) => [a.staffProfileId, a]),
  );
  const linkByResource = new Map(
    data.resourceLinks.map((l) => [l.resourceId, l]),
  );
  const linkedAddonIds = [...data.addonLinks]
    .sort((a, b) => a.position - b.position)
    .map((l) => l.addonId);
  const addonById = new Map(data.addons.map((a) => [a.id, a]));
  const orderedAddons = [
    ...linkedAddonIds
      .map((id) => addonById.get(id))
      .filter((a): a is NonNullable<typeof a> => Boolean(a)),
    ...data.addons.filter((a) => !linkedAddonIds.includes(a.id)),
  ];

  return {
    name: service?.name ?? '',
    slug: service?.slug ?? '',
    categoryId: service?.categoryId ?? '',
    description: service?.description ?? '',
    imageUrl: service?.imageUrl ?? '',
    color: (service?.color ?? '') as ServiceEditorValues['color'],
    kind: service?.kind ?? 'appointment',
    priceMajor: service
      ? toMajorString(service.priceMinorUnits, data.currency)
      : '',
    taxRateBps: service?.taxRateBps == null ? '' : String(service.taxRateBps),
    taxInclusive: service?.taxInclusive ?? false,
    durationMinutes: service?.durationMinutes ?? 30,
    bufferBeforeMinutes: service?.bufferBeforeMinutes ?? 0,
    bufferAfterMinutes: service?.bufferAfterMinutes ?? 0,
    capacity: service?.capacity ?? 1,
    visibility: service?.visibility ?? 'public',
    minNoticeMinutes:
      service?.minNoticeMinutes == null ? '' : String(service.minNoticeMinutes),
    maxAdvanceDays:
      service?.maxAdvanceDays == null ? '' : String(service.maxAdvanceDays),
    maxPerClientPerDay:
      service?.maxPerClientPerDay == null
        ? ''
        : String(service.maxPerClientPerDay),
    requiresApproval: service?.requiresApproval ?? false,
    depositMode: service?.depositMode ?? 'none',
    depositValueMajor:
      service?.depositValueMinorUnits == null
        ? ''
        : toMajorString(service.depositValueMinorUnits, data.currency),
    depositPercent:
      service?.depositPercentBps == null
        ? ''
        : String(Math.round(service.depositPercentBps / 100)),
    staff: data.staff.map((person) => {
      const assignment = assignmentByStaff.get(person.staffProfileId);
      return {
        staffProfileId: person.staffProfileId,
        assigned: Boolean(assignment),
        durationMinutes:
          assignment?.durationMinutes == null
            ? ''
            : String(assignment.durationMinutes),
        priceMajor:
          assignment?.priceMinorUnits == null
            ? ''
            : toMajorString(assignment.priceMinorUnits, data.currency),
        isAvailable: assignment?.isAvailable ?? true,
      };
    }),
    resources: data.resources
      .filter((r) => !r.archivedAt)
      .map((resource) => {
        const link = linkByResource.get(resource.id);
        return {
          resourceId: resource.id,
          linked: Boolean(link),
          requirement: link?.requirement ?? 'required',
        };
      }),
    addons: orderedAddons.map((addon) => ({
      addonId: addon.id,
      linked: linkedAddonIds.includes(addon.id),
    })),
  };
}

/** The services-table payload (server converts priceMajor). */
export function servicePayload(values: ServiceEditorValues) {
  const slug = values.slug.trim();
  const percentNumber =
    values.depositMode === 'percent' && values.depositPercent.trim() !== ''
      ? Math.round(Number(values.depositPercent.trim()) * 100)
      : null;
  return {
    name: values.name.trim(),
    ...(slug ? { slug } : {}),
    categoryId: values.categoryId === '' ? null : values.categoryId,
    description:
      values.description.trim() === '' ? null : values.description.trim(),
    imageUrl: values.imageUrl.trim() === '' ? null : values.imageUrl.trim(),
    color: values.color === '' ? null : values.color,
    kind: values.kind,
    priceMajor: values.priceMajor.trim(),
    taxRateBps: nullableInt(values.taxRateBps),
    taxInclusive: values.taxInclusive,
    durationMinutes: values.durationMinutes,
    bufferBeforeMinutes: values.bufferBeforeMinutes,
    bufferAfterMinutes: values.bufferAfterMinutes,
    capacity: values.kind === 'class' ? values.capacity : 1,
    visibility: values.visibility,
    minNoticeMinutes: nullableInt(values.minNoticeMinutes),
    maxAdvanceDays: nullableInt(values.maxAdvanceDays),
    maxPerClientPerDay: nullableInt(values.maxPerClientPerDay),
    requiresApproval: values.requiresApproval,
    depositMode: values.depositMode,
    depositValueMajor:
      values.depositMode === 'fixed' ? values.depositValueMajor.trim() : null,
    depositPercentBps: percentNumber,
  };
}

export function staffPayload(values: ServiceEditorValues) {
  return values.staff
    .filter((row) => row.assigned)
    .map((row) => ({
      staffProfileId: row.staffProfileId,
      durationMinutes: nullableInt(row.durationMinutes),
      priceMajor: row.priceMajor.trim() === '' ? null : row.priceMajor.trim(),
      isAvailable: row.isAvailable,
    }));
}

export function resourcesPayload(values: ServiceEditorValues) {
  return values.resources
    .filter((row) => row.linked)
    .map((row) => ({
      resourceId: row.resourceId,
      requirement: row.requirement,
    }));
}

export function addonsPayload(values: ServiceEditorValues): string[] {
  return values.addons.filter((row) => row.linked).map((row) => row.addonId);
}
