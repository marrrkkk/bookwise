import { ZodError } from 'zod';
import {
  ConflictError,
  EmailTakenError,
  ForbiddenError,
  InvalidReferenceError,
  InvitationInvalidError,
  NotFoundError,
  SlugTakenError,
  TenantExistsError,
  UnauthenticatedError,
} from '@/lib/domain/tenancy/errors';
import type { CancellationOutcome } from '@/lib/domain/policies/evaluate';

// Server-action result contract (06-api/01-conventions §5.3): actions
// return this shape and never throw to the client. runAction converts
// thrown typed errors; validationFailure is the early-return form for
// safeParse failures inside an action body.
export const ERROR_CODES = [
  'invalid_request',
  'validation_failed',
  'unauthenticated',
  'forbidden',
  'not_found',
  'conflict',
  'slot_taken',
  'already_cancelled',
  'already_completed',
  'class_full',
  'gone',
  'idempotency_key_reuse',
  'payment_required',
  'policy_violation',
  'rate_limited',
  'internal_error',
  'maintenance',
  'provider_unavailable',
  'guest_booking_disabled',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export type ActionResult<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      code: ErrorCode;
      message: string;
      fieldErrors?: Record<string, string>;
      details?: unknown;
      // Re-evaluated policy outcome on a policy_violation failure
      // (Phase 8): the consequence the client must confirm afresh.
      newOutcome?: CancellationOutcome;
      // Closest free times after a lost slot (Phase 5 public booking);
      // present only on slot_taken failures from the booking handlers.
      alternatives?: { startAt: string }[];
    };

// Public-booking handler cores (lib/actions/booking-handlers.ts) return
// this alias: same contract, no member session behind the call.
export type BookingActionResult<T> = ActionResult<T>;

export function validationFailure(error: ZodError): ActionResult<never> {
  const fieldErrors: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join('.');
    if (!Object.hasOwn(fieldErrors, key)) {
      fieldErrors[key] = issue.message;
    }
  }
  return {
    ok: false,
    code: 'validation_failed',
    message: error.issues[0]?.message ?? 'Check the highlighted fields',
    fieldErrors,
  };
}

export async function runAction<T>(
  fn: () => Promise<ActionResult<T>>,
): Promise<ActionResult<T>> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof ForbiddenError) {
      // The capability stays server-side; only the human message crosses.
      return { ok: false, code: 'forbidden', message: error.message };
    }
    if (error instanceof UnauthenticatedError) {
      return {
        ok: false,
        code: 'unauthenticated',
        message: 'Sign in to continue',
      };
    }
    if (error instanceof ZodError) {
      return validationFailure(error);
    }
    // P7 domain conflicts (§5.2: 409 'conflict' is the generic
    // state-conflict code; the field error names the colliding input).
    if (error instanceof SlugTakenError) {
      return {
        ok: false,
        code: 'conflict',
        message: error.message,
        fieldErrors: { slug: error.message },
      };
    }
    if (error instanceof EmailTakenError) {
      return {
        ok: false,
        code: 'conflict',
        message: error.message,
        fieldErrors: { email: error.message },
      };
    }
    if (error instanceof InvitationInvalidError) {
      // 410 'gone': the link existed (or not) — one answer either way.
      return { ok: false, code: 'gone', message: error.message };
    }
    if (error instanceof TenantExistsError) {
      return { ok: false, code: 'conflict', message: error.message };
    }
    if (error instanceof ConflictError) {
      return {
        ok: false,
        code: 'conflict',
        message: error.message,
        ...(error.fieldErrors ? { fieldErrors: error.fieldErrors } : {}),
      };
    }
    if (error instanceof NotFoundError) {
      return { ok: false, code: 'not_found', message: error.message };
    }
    if (error instanceof InvalidReferenceError) {
      // Seeded-reference miss (timezone/currency): present it exactly
      // like a schema failure so the form highlights the field.
      return {
        ok: false,
        code: 'validation_failed',
        message: error.message,
        fieldErrors: error.fieldErrors,
      };
    }
    const requestId = crypto.randomUUID();
    // Error name + truncated message only. Messages can embed values
    // (provider/PG errors), so keep them short; never log payloads or inputs.
    console.error(
      JSON.stringify({
        request_id: requestId,
        err_name: error instanceof Error ? error.name : 'UnknownError',
        err_message: (error instanceof Error
          ? error.message
          : 'non-Error thrown'
        ).slice(0, 120),
      }),
    );
    return {
      ok: false,
      code: 'internal_error',
      message: 'Something broke on our side',
      details: { request_id: requestId },
    };
  }
}
