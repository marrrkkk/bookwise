// G1 matcher contract: static assets are excluded by extension-at-end
// (never by any dot in the path), while auth/api/well-known routes and
// dotted slugs still match the proxy. The regex is compiled the way
// Next applies it: against the pathname without its leading slash.
import { describe, expect, it } from 'vitest';
import {
  config,
  isPublicAuthPath,
  setVerifiedUserHeader,
  stripTrustedHeaders,
  PROXY_MATCHER,
  PROXY_MATCHER_SOURCE,
} from '../../proxy';

const MATCHER = new RegExp(`^(?:${PROXY_MATCHER_SOURCE.slice(1)})$`);

function matches(pathname: string): boolean {
  return MATCHER.test(pathname.slice(1));
}

describe('proxy matcher (G1)', () => {
  it('is exported both as source and via the Next config array', () => {
    expect(PROXY_MATCHER).toEqual([PROXY_MATCHER_SOURCE]);
  });

  it('pins config.matcher literal to PROXY_MATCHER_SOURCE (drift pin)', () => {
    // config.matcher is inlined as a literal because Next's build-time
    // static analysis cannot resolve the exported const (fix round 1);
    // this assertion fails if the two ever drift apart.
    expect(config.matcher[0]).toBe(PROXY_MATCHER_SOURCE);
    expect(config.matcher).toEqual(PROXY_MATCHER);
  });

  it('matches app, auth, api and well-known routes', () => {
    for (const pathname of [
      '/',
      '/app',
      '/app/calendar',
      '/login',
      '/auth/callback',
      '/api/webhooks/stripe',
      '/api/v1/items',
      '/.well-known/security.txt',
      '/.well-known/assetlinks.json',
    ]) {
      expect(matches(pathname), pathname).toBe(true);
    }
  });

  it('matches paths with dots inside segments (slugs)', () => {
    expect(matches('/tenants/acme.co/settings')).toBe(true);
    expect(matches('/app/v1.2/calendar')).toBe(true);
    expect(matches('/b/my.salon')).toBe(true);
  });

  it('matches faviconXico: the favicon dot is escaped (M4)', () => {
    expect(matches('/faviconXico')).toBe(true);
    expect(matches('/favicon.ico')).toBe(false);
  });

  it('excludes static assets by extension at end', () => {
    for (const pathname of [
      '/favicon.ico',
      '/logo.svg',
      '/icon.png',
      '/photo.jpg',
      '/feed.xml',
      '/robots.txt',
      '/font.woff2',
      '/app.js.map',
      '/static/app.js',
      '/styles.css',
      '/photo.avif',
      '/menu.pdf',
    ]) {
      expect(matches(pathname), pathname).toBe(false);
    }
  });

  it('excludes _next internals', () => {
    expect(matches('/_next/static/chunks/app.js')).toBe(false);
    expect(matches('/_next/image')).toBe(false);
  });
});

describe('isPublicAuthPath (M4: DB resolution skipped)', () => {
  it('classifies auth screens, invite and auth callback as public', () => {
    for (const pathname of [
      '/login',
      '/signup',
      '/forgot-password',
      '/reset-password',
      '/verify-email',
      '/invite/abc123',
      '/auth/callback',
      '/me',
      '/me/bluebell-salon',
      '/me/bluebell-salon/auth/callback',
    ]) {
      expect(isPublicAuthPath(pathname), pathname).toBe(true);
    }
  });

  it('does not classify app or lookalike paths as public', () => {
    for (const pathname of [
      '/app',
      '/login-evil',
      '/',
      '/invite',
      '/auth',
      '/me-evil',
      '/melody',
    ]) {
      expect(isPublicAuthPath(pathname), pathname).toBe(false);
    }
  });
});

describe('stripTrustedHeaders (I4b)', () => {
  it('removes all six trusted headers and preserves unrelated ones', () => {
    const input = new Headers({
      'x-nonce': 'inbound-nonce',
      'x-user-id': 'attacker',
      'x-tenant-id': 'attacker-tenant',
      'x-member-id': 'attacker-member',
      'x-role': 'owner',
      'x-actor-type': 'member',
      cookie: 'sb-access-token=token',
      'x-custom': 'keep-me',
    });
    const stripped = stripTrustedHeaders(input);
    for (const header of [
      'x-nonce',
      'x-user-id',
      'x-tenant-id',
      'x-member-id',
      'x-role',
      'x-actor-type',
    ]) {
      expect(stripped.get(header), header).toBeNull();
    }
    expect(stripped.get('cookie')).toBe('sb-access-token=token');
    expect(stripped.get('x-custom')).toBe('keep-me');
    // Input not mutated (pure clone semantics).
    expect(input.get('x-user-id')).toBe('attacker');
  });
});

describe('setVerifiedUserHeader (N1)', () => {
  it('sets x-user-id for a verified user and leaves other headers alone', () => {
    const headers = new Headers({ 'x-nonce': 'nonce-1' });
    const returned = setVerifiedUserHeader(headers, 'user-123');
    expect(returned).toBe(headers);
    expect(headers.get('x-user-id')).toBe('user-123');
    expect(headers.get('x-nonce')).toBe('nonce-1');
    // Tenant headers are NOT set here — public-auth paths skip tenant
    // resolution, so only the identity header crosses (asserted again
    // by the isPublicAuthPath classification above: /login & co. never
    // reach the tenant-resolution block in proxy()).
    expect(headers.get('x-tenant-id')).toBeNull();
    expect(headers.get('x-member-id')).toBeNull();
    expect(headers.get('x-role')).toBeNull();
  });

  it('is a no-op without a verified user', () => {
    const headers = new Headers({ 'x-nonce': 'nonce-1' });
    setVerifiedUserHeader(headers, null);
    expect(headers.get('x-user-id')).toBeNull();
    expect(headers.get('x-nonce')).toBe('nonce-1');
  });
});
