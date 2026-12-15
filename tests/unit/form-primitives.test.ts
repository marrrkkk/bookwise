// Form primitives (05-components §2.12): node env, no DOM —
// renderToStaticMarkup like tests/unit/auth-screens.test.ts. Focus
// behaviour (summary takes focus on failed submit, entries focus
// their field) cannot be asserted without a document; that coverage
// is the Playwright story harness (D5) over the live form story.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  FormErrorSummary,
  appFormOptions,
  fieldErrorMessage,
} from '../../components/ui/form';
import { signInInput } from '../../lib/domain/tenancy/schema';

describe('FormErrorSummary', () => {
  it('renders nothing when there are no errors', () => {
    expect(
      renderToStaticMarkup(createElement(FormErrorSummary, { errors: {} })),
    ).toBe('');
    expect(
      renderToStaticMarkup(
        createElement(FormErrorSummary, {
          errors: { email: undefined, password: { message: undefined } },
        }),
      ),
    ).toBe('');
  });

  it('lists each error as a button entry under the Check N fields heading', () => {
    const html = renderToStaticMarkup(
      createElement(FormErrorSummary, {
        errors: {
          email: { message: 'Enter an email we can reach you on' },
          password: { message: 'Use at least 8 characters' },
        },
        fieldLabels: { email: 'Email', password: 'Password' },
      }),
    );
    // Heading copy: 09-ui-screen-specs S04 — "Check 2 fields".
    expect(html).toContain('Check 2 fields');
    expect(html).toContain('role="alert"');
    expect(html).toContain('Email: Enter an email we can reach you on');
    expect(html).toContain('Password: Use at least 8 characters');
    expect(html).toContain('type="button"');
  });

  it('uses the singular heading for one error', () => {
    const html = renderToStaticMarkup(
      createElement(FormErrorSummary, {
        errors: { email: { message: 'Enter an email we can reach you on' } },
      }),
    );
    expect(html).toContain('Check 1 field');
    expect(html).not.toContain('Check 1 fields');
  });

  it('prettifies the field name when no label is supplied', () => {
    const html = renderToStaticMarkup(
      createElement(FormErrorSummary, {
        errors: { displayName: { message: 'Enter your name' } },
      }),
    );
    expect(html).toContain('Display name: Enter your name');
  });
});

describe('fieldErrorMessage', () => {
  const errors = {
    email: { message: 'Enter an email we can reach you on' },
    password: undefined,
  };

  it('returns the message for a field with an error', () => {
    expect(fieldErrorMessage(errors, 'email')).toBe(
      'Enter an email we can reach you on',
    );
  });

  it('returns undefined for missing or message-less errors', () => {
    expect(fieldErrorMessage(errors, 'password')).toBeUndefined();
    expect(fieldErrorMessage(errors, 'displayName')).toBeUndefined();
    expect(fieldErrorMessage({}, 'email')).toBeUndefined();
  });
});

describe('appFormOptions', () => {
  it('returns the blur-validation RHF options (05-components §3 rule 6)', () => {
    const options = appFormOptions(signInInput);
    expect(options.mode).toBe('onBlur');
    expect(options.reValidateMode).toBe('onChange');
    expect(typeof options.resolver).toBe('function');
  });
});
