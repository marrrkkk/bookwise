// Typed authz failures thrown by guards and domain code. The action
// wrapper (lib/actions/result.ts) converts them to ActionResult
// failures; only the human message crosses to the client.
export class ForbiddenError extends Error {
  readonly capability?: string;

  constructor(message: string, capability?: string) {
    super(message);
    this.name = 'ForbiddenError';
    this.capability = capability;
  }
}

export class UnauthenticatedError extends Error {
  constructor(message = 'Sign in to continue') {
    super(message);
    this.name = 'UnauthenticatedError';
  }
}

// Tenant-create slug collision (partial unique index on live tenants).
// lib/actions/result.ts maps it to code 'conflict' + fieldErrors.slug —
// the §5.2 catalogue has no slug-specific code.
export class SlugTakenError extends Error {
  constructor(message = 'That booking link is already taken. Choose another.') {
    super(message);
    this.name = 'SlugTakenError';
  }
}

// Invitation accept hit the (tenant_id, email) unique index: a member
// (or the auth account) with that email already belongs to the tenant.
export class EmailTakenError extends Error {
  constructor(
    message = 'An account with this email already belongs to this workspace.',
  ) {
    super(message);
    this.name = 'EmailTakenError';
  }
}

// Invitation token unknown, expired, or already accepted — deliberately
// one generic failure so the response cannot distinguish them.
export class InvitationInvalidError extends Error {
  constructor(message = 'This invitation link is invalid or has expired.') {
    super(message);
    this.name = 'InvitationInvalidError';
  }
}

// The user already has a workspace (duplicate tenant-create, incl. the
// concurrent race the advisory lock serializes). runAction maps it to
// code 'conflict'.
export class TenantExistsError extends Error {
  constructor(
    message = 'You already have a workspace. Open it instead of creating another.',
  ) {
    super(message);
    this.name = 'TenantExistsError';
  }
}

// A state conflict the caller can act on (last-owner guard, locked
// slug/timezone/currency seams, staff-profile requirement). runAction
// maps it to code 'conflict'; fieldErrors name the offending field
// when there is one (slug, brandColor seam fields are plain messages).
export class ConflictError extends Error {
  readonly fieldErrors?: Record<string, string>;

  constructor(message: string, fieldErrors?: Record<string, string>) {
    super(message);
    this.name = 'ConflictError';
    this.fieldErrors = fieldErrors;
  }
}

// The addressed row does not exist in this tenant (RLS makes foreign
// rows indistinguishable from missing ones — deliberately one answer).
export class NotFoundError extends Error {
  constructor(message = 'Not found in this workspace.') {
    super(message);
    this.name = 'NotFoundError';
  }
}

// A supplied reference value (timezone, currency) does not exist in
// seeded reference data. Carries fieldErrors so runAction can render
// it exactly like a schema validation failure (code
// 'validation_failed') instead of leaking a raw FK violation.
export class InvalidReferenceError extends Error {
  readonly fieldErrors: Record<string, string>;

  constructor(fieldErrors: Record<string, string>) {
    super(Object.values(fieldErrors)[0] ?? 'Choose a value from the list');
    this.name = 'InvalidReferenceError';
    this.fieldErrors = fieldErrors;
  }
}
