import { describe, expect, it } from 'vitest';
import {
  buildContentSecurityPolicy,
  isEmbedPath,
  securityHeaders,
} from '../../lib/auth/csp';

function directive(csp: string, name: string): string {
  const found = csp.split('; ').find((part) => part.startsWith(`${name} `));
  if (!found) {
    throw new Error(`missing directive ${name} in: ${csp}`);
  }
  return found;
}

const base = { nonce: 'test-nonce', isDev: false };

describe('buildContentSecurityPolicy', () => {
  it('puts the nonce and strict-dynamic in script-src', () => {
    const scriptSrc = directive(buildContentSecurityPolicy(base), 'script-src');
    expect(scriptSrc).toContain(`'self'`);
    expect(scriptSrc).toContain(`'nonce-test-nonce'`);
    expect(scriptSrc).toContain(`'strict-dynamic'`);
  });

  it('allows unsafe-eval in dev only, never in production', () => {
    expect(
      directive(buildContentSecurityPolicy(base), 'script-src'),
    ).not.toContain(`'unsafe-eval'`);
    expect(
      directive(
        buildContentSecurityPolicy({ ...base, isDev: true }),
        'script-src',
      ),
    ).toContain(`'unsafe-eval'`);
  });

  it("denies framing by default and allows it when allowFraming is set", () => {
    expect(directive(buildContentSecurityPolicy(base), 'frame-ancestors')).toBe(
      `frame-ancestors 'none'`,
    );
    expect(
      directive(
        buildContentSecurityPolicy({ ...base, allowFraming: true }),
        'frame-ancestors',
      ),
    ).toBe('frame-ancestors *');
  });

  it('adds derived https/wss supabase connect origins only when a URL is given', () => {
    const withSupabase = directive(
      buildContentSecurityPolicy({
        ...base,
        supabaseUrl: 'https://xyz.supabase.co',
      }),
      'connect-src',
    );
    expect(withSupabase).toContain('https://xyz.supabase.co');
    expect(withSupabase).toContain('wss://xyz.supabase.co');

    const without = directive(buildContentSecurityPolicy(base), 'connect-src');
    expect(without).toBe(`connect-src 'self'`);
    expect(without).not.toContain('supabase');
  });

  it("sets object-src 'none'", () => {
    expect(directive(buildContentSecurityPolicy(base), 'object-src')).toBe(
      `object-src 'none'`,
    );
  });
});

describe('isEmbedPath', () => {
  it('matches /embed and nested embed paths only', () => {
    expect(isEmbedPath('/embed')).toBe(true);
    expect(isEmbedPath('/embed/acme')).toBe(true);
    expect(isEmbedPath('/app')).toBe(false);
    expect(isEmbedPath('/embed-looking')).toBe(false);
  });
});

describe('securityHeaders', () => {
  it('pins HSTS in production only (09-security §1)', () => {
    expect(securityHeaders(base)['Strict-Transport-Security']).toBe(
      'max-age=63072000; includeSubDomains; preload',
    );
    expect(
      securityHeaders({ ...base, isDev: true })[
        'Strict-Transport-Security'
      ],
    ).toBeUndefined();
  });

  it('always carries the CSP', () => {
    expect(securityHeaders(base)['Content-Security-Policy']).toContain(
      `'nonce-test-nonce'`,
    );
  });
});
