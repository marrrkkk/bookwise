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
