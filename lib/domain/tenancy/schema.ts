import { z } from 'zod';
import { ROLES } from './permissions';

// Shared client/server input schemas for the tenancy/auth flows (P8
// forms import these for react-hook-form resolvers; server actions
// parse the same schemas). Field limits mirror the DB checks in
// 0002/0003 (display_name 1-80, tenant name 1-120, members enums).
// This module is browser-safe: zod + pure helpers only, no server or
// node imports.

const emailSchema = z.string().trim().max(254).email();
const passwordSchema = z.string().min(8);
const displayNameSchema = z.string().trim().min(1).max(80);

// Slug format for a client-supplied tenant slug: lowercase
// alphanumeric segments joined by single hyphens, max 40 chars (the
// slugify() cap). A derived slug always satisfies this.
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SLUG_MAX_LENGTH = 40;

export const signUpInput = z.object({
  email: emailSchema,
  password: passwordSchema,
  displayName: displayNameSchema,
});
export type SignUpInput = z.infer<typeof signUpInput>;

export const signInInput = z.object({
  email: emailSchema,
  password: passwordSchema,
});
export type SignInInput = z.infer<typeof signInInput>;

export const requestResetInput = z.object({
  email: emailSchema,
});
export type RequestResetInput = z.infer<typeof requestResetInput>;

export const resetPasswordInput = z.object({
  password: passwordSchema,
});
export type ResetPasswordInput = z.infer<typeof resetPasswordInput>;

export const createTenantInput = z.object({
  name: z.string().trim().min(1).max(120),
  // Optional: when absent the server derives it with slugify(name).
  slug: z
    .string()
    .trim()
    .min(1)
    .max(SLUG_MAX_LENGTH)
    .regex(SLUG_RE, 'Use lowercase letters, numbers and hyphens')
    .optional(),
  timezone: z.string().trim().min(1).max(64),
  currency: z
    .string()
    .length(3)
    .regex(/^[A-Z]{3}$/, 'Use a 3-letter currency code'),
  locale: z.string().trim().min(1).max(35),
});
export type CreateTenantInput = z.infer<typeof createTenantInput>;

export const inviteMemberInput = z.object({
  email: emailSchema,
  role: z.enum(ROLES),
});
export type InviteMemberInput = z.infer<typeof inviteMemberInput>;

export const acceptInvitationInput = z.object({
  token: z.string().trim().min(1),
  displayName: displayNameSchema,
  password: passwordSchema,
});
export type AcceptInvitationInput = z.infer<typeof acceptInvitationInput>;

// STRICT (auth-09 leg): unknown keys — including `role` — fail
// validation. Self-profile update must never be a role-change vector;
// the allow-listed fields are the members columns a user may change
// about themselves (CAP-ID-06 within members columns).
export const updateProfileInput = z.strictObject({
  displayName: displayNameSchema.optional(),
  timezone: z.string().trim().min(1).max(64).optional(),
  locale: z.string().trim().min(1).max(35).optional(),
  theme: z.enum(['light', 'dark', 'system']).optional(),
  density: z.enum(['compact', 'default', 'touch']).optional(),
  timeFormat: z.enum(['12h', '24h']).optional(),
});
export type UpdateProfileInput = z.infer<typeof updateProfileInput>;

// --- Phase 3 workspace inputs (settings / team / onboarding) ---
// Same one-schema-two-consumers rule (§6 frontend): the client forms
// resolve with these, the server actions parse with these. Limits
// mirror the 0002/0003/0005 DDL checks.

export const STAFF_COLORS = [
  'data-1',
  'data-2',
  'data-3',
  'data-4',
  'data-5',
  'data-6',
  'data-7',
  'data-8',
] as const;
export type StaffColor = (typeof STAFF_COLORS)[number];

export const changeMemberRoleInput = z.strictObject({
  memberId: z.string().trim().min(1),
  role: z.enum(ROLES),
});
export type ChangeMemberRoleInput = z.infer<typeof changeMemberRoleInput>;

export const memberIdInput = z.strictObject({
  memberId: z.string().trim().min(1),
});
export type MemberIdInput = z.infer<typeof memberIdInput>;

export const setStaffServicesInput = z.strictObject({
  memberId: z.string().trim().min(1),
  serviceIds: z.array(z.string().trim().min(1)).max(200),
});
export type SetStaffServicesInput = z.infer<typeof setStaffServicesInput>;

// Manager/owner editing another member's profile facts (display name,
// staff colour). Role changes go through changeMemberRoleInput only.
export const updateMemberInput = z.strictObject({
  memberId: z.string().trim().min(1),
  displayName: displayNameSchema.optional(),
  color: z.enum(STAFF_COLORS).optional(),
});
export type UpdateMemberInput = z.infer<typeof updateMemberInput>;

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

// Allow-listed tenant settings (07-workflows/05 §2.1 + inventory
// /app/settings/business). Null clears a nullable column; absent
// leaves it unchanged. slug/timezone/currency seams (first
// appointment/payment locks) are enforced in the domain, not here.
export const updateBusinessSettingsInput = z.strictObject({
  name: z.string().trim().min(1).max(120).optional(),
  slug: z
    .string()
    .trim()
    .min(1)
    .max(SLUG_MAX_LENGTH)
    .regex(SLUG_RE, 'Use lowercase letters, numbers and hyphens')
    .optional(),
  logoUrl: z.string().trim().max(2048).nullable().optional(),
  brandColor: z
    .union([
      z.string().trim().regex(HEX_COLOR_RE, 'Use a colour like #1a73e8'),
      z.null(),
    ])
    .optional(),
  displayFont: z.enum(['system', 'editorial', 'geometric']).optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  email: z
    .union([z.string().trim().max(254).email(), z.null()])
    .optional(),
  website: z.string().trim().max(2048).nullable().optional(),
  about: z.string().trim().max(2000).nullable().optional(),
  locale: z.string().trim().min(1).max(35).optional(),
  timezone: z.string().trim().min(1).max(64).optional(),
  currency: z
    .string()
    .length(3)
    .regex(/^[A-Z]{3}$/, 'Use a 3-letter currency code')
    .optional(),
});
export type UpdateBusinessSettingsInput = z.infer<
  typeof updateBusinessSettingsInput
>;

// Weekly opening hours (0002 comment: {"mon":[["09:00","17:00"]]}).
// Range sanity (end > start, no overlap) is domain-validated so the
// error lands on fieldErrors.hours; the shape is pinned here.
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
export const WEEK_DAYS = [
  'mon',
  'tue',
  'wed',
  'thu',
  'fri',
  'sat',
  'sun',
] as const;
export type WeekDay = (typeof WEEK_DAYS)[number];

export const weekHoursSchema = z.record(
  z.enum(WEEK_DAYS),
  z
    .array(
      z.tuple([
        z.string().regex(TIME_RE, 'Use times like 09:00'),
        z.string().regex(TIME_RE, 'Use times like 17:00'),
      ]),
    )
    .max(6),
);
export type WeekHours = z.infer<typeof weekHoursSchema>;

/** Input-side hours: partial week is valid (domain normalizes to the
 * complete record via EMPTY_WEEK_HOURS). Zod 4's z.record over an enum
 * requires every key, so client payloads use partialRecord instead. */
export const weekHoursInputSchema = z.partialRecord(
  z.enum(WEEK_DAYS),
  z
    .array(
      z.tuple([
        z.string().regex(TIME_RE, 'Use times like 09:00'),
        z.string().regex(TIME_RE, 'Use times like 17:00'),
      ]),
    )
    .max(6),
);

/** Every day present with no ranges — the complete empty record. */
export const EMPTY_WEEK_HOURS: WeekHours = {
  mon: [],
  tue: [],
  wed: [],
  thu: [],
  fri: [],
  sat: [],
  sun: [],
};

const nullableText = (max: number) =>
  z.union([z.string().trim().max(max), z.null()]).optional();

export const createLocationInput = z.strictObject({
  name: z.string().trim().min(1).max(120),
  timezone: z.string().trim().min(1).max(64),
  addressLine1: nullableText(200),
  addressLine2: nullableText(200),
  city: nullableText(120),
  region: nullableText(120),
  postalCode: nullableText(20),
  countryCode: z
    .union([
      z
        .string()
        .trim()
        .length(2)
        .regex(/^[A-Z]{2}$/, 'Use a 2-letter country code'),
      z.null(),
    ])
    .optional(),
  phone: nullableText(40),
  email: z.union([z.string().trim().max(254).email(), z.null()]).optional(),
  hours: weekHoursInputSchema.optional(),
});
export type CreateLocationInput = z.infer<typeof createLocationInput>;

export const updateLocationInput = z.strictObject({
  ...createLocationInput.shape,
  locationId: z.string().trim().min(1),
});
export type UpdateLocationInput = z.infer<typeof updateLocationInput>;

export const deleteLocationInput = z.strictObject({
  locationId: z.string().trim().min(1),
});
export type DeleteLocationInput = z.infer<typeof deleteLocationInput>;

// Onboarding segments (07-workflows/05 §1.4 templates) + manual
// service (0005 DDL checks: name 1-120, duration 5-1440 %5, buffers
// 0-240). priceMajor is a decimal STRING in major units ("45.00") —
// converted with the tenant currency exponent in domain/pricing.
export const SERVICE_SEGMENTS = [
  'barber',
  'salon',
  'nails',
  'massage',
  'clinic',
  'class',
] as const;
export type ServiceSegment = (typeof SERVICE_SEGMENTS)[number];

export const applyTemplateInput = z.strictObject({
  segment: z.enum(SERVICE_SEGMENTS),
});
export type ApplyTemplateInput = z.infer<typeof applyTemplateInput>;

export const createServiceInput = z.strictObject({
  name: z.string().trim().min(1).max(120),
  durationMinutes: z
    .number()
    .int()
    .min(5)
    .max(1440)
    .refine((value) => value % 5 === 0, {
      message: 'Duration must be a multiple of 5 minutes',
    }),
  priceMajor: z
    .string()
    .trim()
    .regex(/^\d+(\.\d+)?$/, 'Enter a price like 45.00'),
  bufferAfterMinutes: z.number().int().min(0).max(240).optional(),
  categoryName: z.string().trim().min(1).max(80).optional(),
  showOnBookingPage: z.boolean().optional(),
});
export type CreateServiceInput = z.infer<typeof createServiceInput>;

// Two-factor verification (account settings): the 6-digit TOTP code.
export const verifyTwoFactorInput = z.strictObject({
  factorId: z.string().trim().min(1),
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Enter the 6-digit code from your app'),
});
export type VerifyTwoFactorInput = z.infer<typeof verifyTwoFactorInput>;

export const disableTwoFactorInput = z.strictObject({
  factorId: z.string().trim().min(1),
});
export type DisableTwoFactorInput = z.infer<typeof disableTwoFactorInput>;

// Derive a tenant slug from a display name: NFD-normalize, strip
// diacritics, lowercase, collapse every run of non-alphanumerics to a
// single '-', trim hyphens, cap at 40 chars, fall back to 'workspace'
// when nothing slug-safe remains (emoji-only names, punctuation).
export function slugify(name: string): string {
  const slug = name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, SLUG_MAX_LENGTH)
    .replace(/-+$/g, '');
  return slug === '' ? 'workspace' : slug;
}
