// P8 auth screens smoke (node env, renderToStaticMarkup like the
// Phase 0 page smoke): each auth form renders its heading, labels
// and mandatory autocomplete attributes; the auth shell renders its
// token classes. Forms receive fake action props — render only, no
// submit. next/navigation is mocked: the bare renderer has no app
// router mounted, and the forms only call useRouter().
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

import AuthLayout from '../../app/(auth)/layout';
import { ForgotPasswordForm } from '../../app/(auth)/forgot-password/form';
import { LoginForm } from '../../app/(auth)/login/form';
import { ResetPasswordForm } from '../../app/(auth)/reset-password/form';
import { SignupForm } from '../../app/(auth)/signup/form';
import { VerifyEmailForm } from '../../app/(auth)/verify-email/form';
import { Button } from '../../components/ui/button';
import { applyActionError } from '../../app/form-utils';
import type { ActionResult } from '../../lib/actions/result';
import { safeNextPath } from '../../lib/auth/redirect';

const okNull = async () => ({ ok: true as const, data: null });
const okUser = async () => ({ ok: true as const, data: { userId: 'u-1' } });
const okSignup = async () => ({
  ok: true as const,
  data: { userId: null, hasSession: false },
});

describe('auth screens render (P8)', () => {
  it('login: heading, labels, email + current-password autocomplete, Google', () => {
    const html = renderToStaticMarkup(
      createElement(LoginForm, {
        signInAction: vi.fn(okUser),
        requestMagicLinkAction: vi.fn(okNull),
        next: '/app',
      }),
    );
    expect(html).toContain('Sign in');
    expect(html).toContain('for="email"');
    expect(html).toContain('for="password"');
    expect(html).toMatch(/autocomplete="email"/i);
    // React DOM server renders autoComplete camelCase into string
    // markup; the browser DOM property (lowercase) is authoritative,
    // hence case-insensitive autocomplete assertions below.
    expect(html).toMatch(/autocomplete="current-password"/i);
    expect(html).toContain('Continue with Google');
    expect(html).toContain('Forgot your password?');
  });

  it('login with auth/reset params: danger + success banners render', () => {
    const html = renderToStaticMarkup(
      createElement(LoginForm, {
        signInAction: vi.fn(okUser),
        requestMagicLinkAction: vi.fn(okNull),
        next: '/app/calendar',
        authError: true,
        resetDone: true,
      }),
    );
    expect(html).toContain('did not work');
    expect(html).toContain('password has been updated');
  });

  it('signup: heading, name/email/new-password autocomplete', () => {
    const html = renderToStaticMarkup(
      createElement(SignupForm, { signUpAction: vi.fn(okSignup) }),
    );
    expect(html).toContain('Create your account');
    expect(html).toMatch(/autocomplete="name"/i);
    expect(html).toMatch(/autocomplete="email"/i);
    expect(html).toMatch(/autocomplete="new-password"/i);
    expect(html).toContain('At least 8 characters.');
  });

  it('forgot-password: heading + email autocomplete', () => {
    const html = renderToStaticMarkup(
      createElement(ForgotPasswordForm, {
        requestPasswordResetAction: vi.fn(okNull),
      }),
    );
    expect(html).toContain('Reset your password');
    expect(html).toMatch(/autocomplete="email"/i);
    expect(html).toContain('Send reset link');
  });

  it('reset-password: new + confirm fields with match copy targets', () => {
    const html = renderToStaticMarkup(
      createElement(ResetPasswordForm, {
        resetPasswordAction: vi.fn(okNull),
      }),
    );
    expect(html).toContain('Choose a new password');
    expect(html).toContain('for="confirmPassword"');
    expect(html).toContain('Confirm new password');
    expect(html).toContain('Set new password');
  });

  it('verify-email: explanation + resend form', () => {
    const html = renderToStaticMarkup(
      createElement(VerifyEmailForm, {
        resendConfirmationAction: vi.fn(okNull),
        initialEmail: 'ada@example.test',
      }),
    );
    expect(html).toContain('Check your email');
    expect(html).toContain('Resend verification email');
    // RHF applies defaultValues via ref, which static markup does not
    // run — the prefilled email is not asserted in SSR HTML.
  });

  it('auth layout shell: centred 400px card classes', () => {
    const html = renderToStaticMarkup(
      createElement(AuthLayout, null, createElement('p', null, 'Inside')),
    );
    expect(html).toContain('max-w-100');
    expect(html).toContain('bg-bg-canvas');
    expect(html).toContain('bg-bg-surface');
    expect(html).toContain('Inside');
  });

  it('Button loading: aria-busy + sr-only status, label retained', () => {
    const html = renderToStaticMarkup(
      createElement(Button, { loading: true }, 'Save'),
    );
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('Loading');
    expect(html).toContain('Save');
    expect(html).toContain('opacity-0');
  });

  it('Button asChild + loading throws instead of silently dropping the spinner', () => {
    expect(() =>
      renderToStaticMarkup(
        createElement(
          Button,
          { asChild: true, loading: true },
          createElement('span', null, 'Link'),
        ),
      ),
    ).toThrow(/loading is not supported with asChild/);
  });
});

describe('safeNextPath (login/callback redirect target)', () => {
  it('keeps single-slash absolute paths', () => {
    expect(safeNextPath('/app')).toBe('/app');
    expect(safeNextPath('/app/calendar?view=day')).toBe(
      '/app/calendar?view=day',
    );
  });

  it('rejects protocol-relative, backslash and relative values', () => {
    expect(safeNextPath('//evil.example/phish')).toBe('/app');
    expect(safeNextPath('/\\evil.example')).toBe('/app');
    expect(safeNextPath('https://evil.example')).toBe('/app');
    expect(safeNextPath('app')).toBe('/app');
    expect(safeNextPath(null)).toBe('/app');
    expect(safeNextPath(undefined)).toBe('/app');
    expect(safeNextPath('')).toBe('/app');
  });

  it('rejects encoded/control smuggling (review hardening)', () => {
    expect(safeNextPath('/%09/evil.example')).toBe('/app');
    expect(safeNextPath('/\n/evil')).toBe('/app');
    expect(safeNextPath('///evil')).toBe('/app');
    expect(safeNextPath('/%2f%2fevil.example')).toBe('/app');
    expect(safeNextPath('/app/calendar?x=1')).toBe('/app/calendar?x=1');
    // Malformed percent sequences must not throw.
    expect(safeNextPath('/app%zz')).toBe('/app%zz');
  });
});

describe('applyActionError rendered-fields routing (review critical)', () => {
  function recorder() {
    const calls: Array<[string, string]> = [];
    return {
      calls,
      setError: (field: string, message: string) => {
        calls.push([field, message]);
      },
    };
  }

  it('bound field error -> setError only, no form-level message', () => {
    const { calls, setError } = recorder();
    const result: ActionResult<unknown> = {
      ok: false,
      code: 'validation_failed',
      message: 'Nope',
      fieldErrors: { email: 'Bad email' },
    };
    expect(applyActionError(result, setError, ['email'])).toBeNull();
    expect(calls).toEqual([['email', 'Bad email']]);
  });

  it('unbound field error -> form-level message surfaces, never dropped', () => {
    const { calls, setError } = recorder();
    const result: ActionResult<unknown> = {
      ok: false,
      code: 'conflict',
      message: 'An account with this email already belongs to this workspace.',
      fieldErrors: {
        email: 'An account with this email already belongs to this workspace.',
      },
    };
    const message = applyActionError(result, setError, ['password']);
    expect(calls).toEqual([]);
    expect(message).toContain('already belongs to this workspace');
  });

  it('bound + unbound -> both surface (field setError + form-level)', () => {
    const { calls, setError } = recorder();
    const result: ActionResult<unknown> = {
      ok: false,
      code: 'validation_failed',
      message: 'Check the highlighted fields',
      fieldErrors: { email: 'Bad email', token: 'Unknown token' },
    };
    const message = applyActionError(result, setError, ['email']);
    expect(calls).toEqual([['email', 'Bad email']]);
    expect(message).toContain('Unknown token');
  });
});
