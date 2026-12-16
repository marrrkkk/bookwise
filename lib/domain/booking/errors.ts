import type { CancellationOutcome } from '../policies/evaluate';

// Booking failures that cross to actions/UI. Codes mirror the workflow
// failure table (07-workflows/01 §6.5): slot_taken is owned by the
// scheduling domain (SlotUnavailableError, code 'SLOT_TAKEN') and is NOT
// re-wrapped here; this union covers the outcomes booking itself raises.
export type BookingErrorCode =
  | 'SLOT_TAKEN'
  | 'PAYMENT_REQUIRED'
  | 'CLASS_FULL'
  | 'GUEST_BOOKING_DISABLED'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'VALIDATION'
  | 'POLICY_VIOLATION';

// One alternative for a lost slot: an instant and, when a concrete staff
// member was resolved, who is free then (null for an 'any' collapse).
export interface SlotAlternative {
  startAt: string;
  staffProfileId: string | null;
}

export class BookingError extends Error {
  readonly code: BookingErrorCode;
  readonly alternatives?: SlotAlternative[];
  // Phase 6 add-service conflict carrier ({ nextAppointmentId }) etc.
  readonly details?: unknown;

  constructor(
    code: BookingErrorCode,
    message: string,
    alternatives?: SlotAlternative[],
    details?: unknown,
  ) {
    super(message);
    this.name = 'BookingError';
    this.code = code;
    this.alternatives = alternatives;
    this.details = details;
  }
}

// Policy re-evaluation at write time (Phase 8, workflow §2.3): the
// outcome worsened (or first became non-free) since the client's
// preview, so the write aborts before any state change and the handler
// surfaces the new outcome for a fresh confirmation (422-shaped
// `policy_violation` on the wire). Carries the outcome, never a charge.
export class PolicyViolationBookingError extends BookingError {
  readonly newOutcome: CancellationOutcome;

  constructor(newOutcome: CancellationOutcome) {
    super(
      'POLICY_VIOLATION',
      'The cancellation terms have changed. Review the new consequence and try again.',
      undefined,
      { newOutcome },
    );
    this.name = 'PolicyViolationBookingError';
    this.newOutcome = newOutcome;
  }
}

// Intake-form answer validation (Phase 7 F3): a VALIDATION BookingError
// carrying per-field messages keyed by form_field id. Messages never
// embed submitted values (a sensitive answer must not reach logs or
// error output); the generic message is what crosses to the client.
export class FormValidationError extends BookingError {
  readonly fieldErrors: Record<string, string>;

  constructor(fieldErrors: Record<string, string>) {
    super('VALIDATION', 'Check the highlighted fields', undefined, {
      fieldErrors,
    });
    this.name = 'FormValidationError';
    this.fieldErrors = fieldErrors;
  }
}

// Drizzle wraps PG errors in .cause; walk the chain for the SQLSTATE
// (pattern from lib/domain/tenancy/createTenant.ts).
export function pgSqlState(error: unknown): string | undefined {
  let current: unknown = error;
  for (let hop = 0; hop < 5 && current; hop += 1) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string') {
      return code;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

// The deepest message in the cause chain is the database's own wording
// (e.g. the class capacity trigger's 'class session is full').
export function pgErrorMessage(error: unknown): string {
  let current: unknown = error;
  let message = '';
  for (let hop = 0; hop < 5 && current; hop += 1) {
    const text = (current as { message?: unknown }).message;
    if (typeof text === 'string' && text !== '') {
      message = text;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return message === '' ? String(error) : message;
}
