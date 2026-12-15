// I3 mergeSetCookiesIntoHeader: rotated Set-Cookie pairs override
// same-name request cookies in place, new names append, attributes are
// ignored, values containing '=' survive.
import { describe, expect, it } from 'vitest';
import { mergeSetCookiesIntoHeader } from '../../lib/auth/cookies';

describe('mergeSetCookiesIntoHeader', () => {
  it('overrides a rotated cookie in place, keeping order', () => {
    expect(
      mergeSetCookiesIntoHeader('sb-access-token=old; theme=dark', [
        'sb-access-token=new-token; HttpOnly; Path=/; Max-Age=3600',
      ]),
    ).toBe('sb-access-token=new-token; theme=dark');
  });

  it('appends a new cookie name after existing pairs', () => {
    expect(
      mergeSetCookiesIntoHeader('theme=dark', [
        'sb-refresh-token=refresh-1; HttpOnly; Path=/',
      ]),
    ).toBe('theme=dark; sb-refresh-token=refresh-1');
  });

  it('handles empty inputs', () => {
    expect(mergeSetCookiesIntoHeader(null, [])).toBe('');
    expect(mergeSetCookiesIntoHeader('', [])).toBe('');
    expect(mergeSetCookiesIntoHeader(null, ['a=1; Path=/'])).toBe('a=1');
    expect(mergeSetCookiesIntoHeader('a=1', [])).toBe('a=1');
  });

  it('ignores Set-Cookie attributes', () => {
    expect(
      mergeSetCookiesIntoHeader('a=old', [
        'a=new; Expires=Wed, 21 Oct 2099 07:28:00 GMT; Path=/api; SameSite=Lax; Secure',
      ]),
    ).toBe('a=new');
  });

  it('preserves values containing = (base64 padding)', () => {
    expect(
      mergeSetCookiesIntoHeader('t=old', ['t=ab+c==; Path=/']),
    ).toBe('t=ab+c==');
  });

  it('applies multiple set-cookies deterministically', () => {
    expect(
      mergeSetCookiesIntoHeader('a=1; b=2', [
        'b=22; Path=/',
        'c=3; Path=/',
        'a=11; Path=/',
      ]),
    ).toBe('a=11; b=22; c=3');
  });
});
