// G1 matcher contract: static assets are excluded by extension-at-end
// (never by any dot in the path), while auth/api/well-known routes and
// dotted slugs still match the proxy. The regex is compiled the way
// Next applies it: against the pathname without its leading slash.
import { describe, expect, it } from 'vitest';
import { PROXY_MATCHER, PROXY_MATCHER_SOURCE } from '../../proxy';

const MATCHER = new RegExp(`^(?:${PROXY_MATCHER_SOURCE.slice(1)})$`);

function matches(pathname: string): boolean {
  return MATCHER.test(pathname.slice(1));
}

describe('proxy matcher (G1)', () => {
  it('is exported both as source and via the Next config array', () => {
    expect(PROXY_MATCHER).toEqual([PROXY_MATCHER_SOURCE]);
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
    ]) {
      expect(matches(pathname), pathname).toBe(false);
    }
  });

  it('excludes _next internals', () => {
    expect(matches('/_next/static/chunks/app.js')).toBe(false);
    expect(matches('/_next/image')).toBe(false);
  });
});
