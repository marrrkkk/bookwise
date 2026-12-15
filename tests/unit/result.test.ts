// runAction conversions (P5 contract, P7 additions): thrown typed
// errors become ActionResult failures without leaking internals, and
// a returned failure passes through untouched (identity).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  runAction,
  validationFailure,
  type ActionResult,
} from '../../lib/actions/result';
import {
  EmailTakenError,
  ForbiddenError,
  InvalidReferenceError,
  InvitationInvalidError,
  SlugTakenError,
  TenantExistsError,
  UnauthenticatedError,
} from '../../lib/domain/tenancy/errors';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('runAction', () => {
  it('passes ForbiddenError through with its human message only', async () => {
    const result = await runAction(async () => {
      throw new ForbiddenError(
        'Only an owner can change this',
        'settings:danger',
      );
    });
    expect(result).toEqual({
      ok: false,
      code: 'forbidden',
      message: 'Only an owner can change this',
    });
    // The capability never crosses to the client.
    expect(JSON.stringify(result)).not.toContain('settings:danger');
  });

  it('maps UnauthenticatedError to the fixed sign-in copy', async () => {
    const result = await runAction(async () => {
      throw new UnauthenticatedError('internal detail: no x-user-id header');
    });
    expect(result).toEqual({
      ok: false,
      code: 'unauthenticated',
      message: 'Sign in to continue',
    });
  });

  it('maps an async-refinement ZodError to validation_failed fieldErrors', async () => {
    const schema = z
      .object({ start_at: z.string() })
      .refine(async () => false, {
        message: 'That start time is taken',
        path: ['start_at'],
      });
    const result = await runAction(async () => {
      await schema.parseAsync({ start_at: '2026-12-16T09:00:00Z' });
      return { ok: true as const, data: null };
    });
    expect(result).toEqual({
      ok: false,
      code: 'validation_failed',
      message: 'That start time is taken',
      fieldErrors: { start_at: 'That start time is taken' },
    });
  });

  it('maps domain conflicts: slug/email -> conflict + fieldErrors, invitation -> gone', async () => {
    const slug = await runAction(async () => {
      throw new SlugTakenError();
    });
    expect(slug.ok).toBe(false);
    if (!slug.ok) {
      expect(slug.code).toBe('conflict');
      expect(slug.fieldErrors).toEqual({
        slug: 'That booking link is already taken. Choose another.',
      });
    }

    const email = await runAction(async () => {
      throw new EmailTakenError();
    });
    expect(email.ok).toBe(false);
    if (!email.ok) {
      expect(email.code).toBe('conflict');
      expect(email.fieldErrors).toEqual({
        email: 'An account with this email already belongs to this workspace.',
      });
    }

    const invitation = await runAction(async () => {
      throw new InvitationInvalidError();
    });
    expect(invitation).toEqual({
      ok: false,
      code: 'gone',
      message: 'This invitation link is invalid or has expired.',
    });
  });

  it('maps TenantExistsError to conflict and InvalidReferenceError to validation_failed + fieldErrors', async () => {
    const exists = await runAction(async () => {
      throw new TenantExistsError();
    });
    expect(exists).toEqual({
      ok: false,
      code: 'conflict',
      message:
        'You already have a workspace. Open it instead of creating another.',
    });

    const reference = await runAction(async () => {
      throw new InvalidReferenceError({
        timezone: 'Choose a time zone from the list',
      });
    });
    expect(reference).toEqual({
      ok: false,
      code: 'validation_failed',
      message: 'Choose a time zone from the list',
      fieldErrors: { timezone: 'Choose a time zone from the list' },
    });
  });

  it('returns a returned ok:false ActionResult untouched (identity)', async () => {
    const failure: ActionResult<never> = {
      ok: false,
      code: 'conflict',
      message: 'Already here',
    };
    const result = await runAction(async () => failure);
    expect(result).toBe(failure);
  });

  it('maps unknown errors to internal_error with request_id, logging no payload values', async () => {
    const errorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    // The payload canary exists in scope but is never thrown/logged:
    // the wrapper must not serialize inputs into its log line.
    const payloadCanary = 'payload-canary-do-not-log';
    void payloadCanary;
    const result = await runAction(async () => {
      throw new Error('boom');
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('internal_error');
      const details = result.details as { request_id?: unknown };
      expect(typeof details.request_id).toBe('string');
      expect(details.request_id).not.toBe('');
      const logged = errorSpy.mock.calls
        .map((call) => String(call[0]))
        .join('\n');
      expect(logged).toContain(details.request_id as string);
      expect(logged).toContain('"err_name":"Error"');
      expect(logged).not.toContain(payloadCanary);
    }
    expect(errorSpy).toHaveBeenCalledTimes(1);
  });
});

describe('validationFailure', () => {
  it('keeps the first issue per field path', () => {
    const schema = z.object({
      email: z.string().min(5),
      name: z.string().min(1),
    });
    const parsed = schema.safeParse({ email: 'a@b', name: '' });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      const failure = validationFailure(parsed.error);
      expect(failure.ok).toBe(false);
      if (!failure.ok) {
        expect(failure.code).toBe('validation_failed');
        expect(failure.fieldErrors?.email).toBeTruthy();
        expect(failure.fieldErrors?.name).toBeTruthy();
        expect(failure.message).toBe(failure.fieldErrors?.email);
      }
    }
  });
});
