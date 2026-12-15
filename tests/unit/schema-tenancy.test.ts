// Tenancy schemas (shared client/server): slugify derivation rules,
// strict updateProfile (auth-09 leg — `role` must never validate),
// and createTenant slug format validation.
import { describe, expect, it } from 'vitest';
import {
  createTenantInput,
  inviteMemberInput,
  signUpInput,
  slugify,
  updateProfileInput,
} from '../../lib/domain/tenancy/schema';

describe('slugify', () => {
  it('strips diacritics and collapses separator runs', () => {
    expect(slugify('Café Münchën')).toBe('cafe-munchen');
    expect(slugify('Ünïcödé Ñame')).toBe('unicode-name');
    expect(slugify('  Acme   Barbers -- Downtown ')).toBe(
      'acme-barbers-downtown',
    );
    expect(slugify("Bob's Cuts & Co.")).toBe('bob-s-cuts-co');
  });

  it('falls back to workspace when nothing slug-safe remains', () => {
    expect(slugify('!!!')).toBe('workspace');
    expect(slugify('💈💈💈')).toBe('workspace');
    expect(slugify('')).toBe('workspace');
    expect(slugify('---')).toBe('workspace');
  });

  it('caps at 40 chars without a trailing hyphen', () => {
    const long = slugify('a'.repeat(60));
    expect(long).toHaveLength(40);
    expect(long).toBe('a'.repeat(40));

    // Hyphen lands exactly on the cap boundary: trimmed, not kept.
    const boundary = slugify(`${'a'.repeat(39)} bcdefghij`);
    expect(boundary).toBe('a'.repeat(39));
    expect(boundary.endsWith('-')).toBe(false);
  });

  it('lowercases and keeps digits', () => {
    expect(slugify('Studio 54 North')).toBe('studio-54-north');
  });
});

describe('updateProfileInput (strict, auth-09)', () => {
  it('rejects a role key outright', () => {
    const result = updateProfileInput.safeParse({ role: 'owner' });
    expect(result.success).toBe(false);
    if (!result.success) {
      const messages = result.error.issues.map((issue) => issue.message);
      expect(messages.join(' ')).toContain('role');
    }
  });

  it('rejects role alongside otherwise-valid fields', () => {
    const result = updateProfileInput.safeParse({
      displayName: 'Ada',
      role: 'manager',
    });
    expect(result.success).toBe(false);
  });

  it('rejects any other unknown key', () => {
    expect(
      updateProfileInput.safeParse({ email: 'a@example.test' }).success,
    ).toBe(false);
    expect(updateProfileInput.safeParse({ userId: 'x' }).success).toBe(false);
  });

  it('accepts allow-listed fields and partial updates', () => {
    expect(updateProfileInput.safeParse({}).success).toBe(true);
    expect(updateProfileInput.safeParse({ theme: 'dark' }).success).toBe(true);
    expect(
      updateProfileInput.safeParse({
        displayName: 'Ada Lovelace',
        timezone: 'Europe/London',
        locale: 'en-GB',
        density: 'compact',
        timeFormat: '24h',
      }).success,
    ).toBe(true);
  });

  it('rejects out-of-enum preference values', () => {
    expect(updateProfileInput.safeParse({ theme: 'solarized' }).success).toBe(
      false,
    );
    expect(updateProfileInput.safeParse({ density: 'roomy' }).success).toBe(
      false,
    );
  });
});

describe('createTenantInput', () => {
  const base = {
    name: 'Acme Barbers',
    timezone: 'UTC',
    currency: 'USD',
    locale: 'en-US',
  };

  it('accepts a missing slug (derived server-side) and a well-formed one', () => {
    expect(createTenantInput.safeParse(base).success).toBe(true);
    expect(
      createTenantInput.safeParse({ ...base, slug: 'acme-barbers-2' }).success,
    ).toBe(true);
  });

  it('rejects malformed slugs', () => {
    for (const slug of [
      'Acme Barbers',
      '-bad-',
      'bad--slug',
      'bad_slug',
      'UPPER',
      'a'.repeat(41),
    ]) {
      expect(createTenantInput.safeParse({ ...base, slug }).success, slug).toBe(
        false,
      );
    }
  });

  it('rejects blank names and non-3-letter-uppercase currencies', () => {
    expect(createTenantInput.safeParse({ ...base, name: '   ' }).success).toBe(
      false,
    );
    expect(
      createTenantInput.safeParse({ ...base, currency: 'usd' }).success,
    ).toBe(false);
    expect(
      createTenantInput.safeParse({ ...base, currency: 'US' }).success,
    ).toBe(false);
  });

  it('trims the name', () => {
    const parsed = createTenantInput.safeParse({
      ...base,
      name: '  Acme Barbers  ',
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.name).toBe('Acme Barbers');
    }
  });
});

describe('signUpInput / inviteMemberInput', () => {
  it('enforces password minimum 8 and display name bounds', () => {
    expect(
      signUpInput.safeParse({
        email: 'a@example.test',
        password: 'short',
        displayName: 'Ada',
      }).success,
    ).toBe(false);
    expect(
      signUpInput.safeParse({
        email: 'a@example.test',
        password: 'long-enough',
        displayName: 'Ada',
      }).success,
    ).toBe(true);
    expect(
      signUpInput.safeParse({
        email: 'a@example.test',
        password: 'long-enough',
        displayName: 'x'.repeat(81),
      }).success,
    ).toBe(false);
  });

  it('invite role is the closed ROLES enum', () => {
    expect(
      inviteMemberInput.safeParse({ email: 'a@example.test', role: 'staff' })
        .success,
    ).toBe(true);
    expect(
      inviteMemberInput.safeParse({ email: 'a@example.test', role: 'admin' })
        .success,
    ).toBe(false);
  });
});
