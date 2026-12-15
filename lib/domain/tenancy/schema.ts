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
