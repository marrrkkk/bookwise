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
