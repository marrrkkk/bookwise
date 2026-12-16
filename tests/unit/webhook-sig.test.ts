// pay-01 unit leg (Phase 9 M7): Stripe signature verification is
// pure HMAC-SHA256 over `${t}.${rawBody}` — fixtures are signed
// in-test with node:crypto directly (never via the impl under test).
import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifyStripeSignature } from '../../lib/domain/payments/webhook-sig';

const SECRET = 'whsec_test_secret';
const NOW = 1_700_000_000;
const BODY = '{"id":"evt_1","type":"payment_intent.succeeded"}';

function sign(body: string, t: number, secret: string = SECRET): string {
  const v1 = createHmac('sha256', secret).update(`${t}.${body}`).digest('hex');
  return `t=${t},v1=${v1}`;
}

describe('verifyStripeSignature (pay-01)', () => {
  it('accepts a correctly signed payload inside the tolerance window', () => {
    expect(verifyStripeSignature(BODY, sign(BODY, NOW), SECRET, 300, NOW)).toBe(
      true,
    );
  });

  it('rejects a tampered body', () => {
    const header = sign(BODY, NOW);
    expect(verifyStripeSignature(`${BODY} `, header, SECRET, 300, NOW)).toBe(
      false,
    );
  });

  it('rejects a signature made with the wrong secret', () => {
    expect(
      verifyStripeSignature(
        BODY,
        sign(BODY, NOW, 'whsec_other'),
        SECRET,
        300,
        NOW,
      ),
    ).toBe(false);
  });

  it('rejects timestamps outside the tolerance (both directions)', () => {
    expect(
      verifyStripeSignature(BODY, sign(BODY, NOW - 301), SECRET, 300, NOW),
    ).toBe(false);
    expect(
      verifyStripeSignature(BODY, sign(BODY, NOW + 301), SECRET, 300, NOW),
    ).toBe(false);
    // Exactly at the boundary is inside.
    expect(
      verifyStripeSignature(BODY, sign(BODY, NOW - 300), SECRET, 300, NOW),
    ).toBe(true);
  });

  it('accepts when any of multiple v1 signatures matches (rotation)', () => {
    const good = createHmac('sha256', SECRET)
      .update(`${NOW}.${BODY}`)
      .digest('hex');
    const header = `t=${NOW},v1=${'0'.repeat(64)},v1=${good}`;
    expect(verifyStripeSignature(BODY, header, SECRET, 300, NOW)).toBe(true);
  });

  it('rejects malformed headers without throwing', () => {
    for (const header of [
      '',
      'garbage',
      `v1=${'a'.repeat(64)}`,
      `t=${NOW}`,
      `t=notanumber,v1=${'a'.repeat(64)}`,
      `t=${NOW},v1=short`,
    ]) {
      expect(verifyStripeSignature(BODY, header, SECRET, 300, NOW)).toBe(false);
    }
    expect(verifyStripeSignature(BODY, sign(BODY, NOW), '', 300, NOW)).toBe(
      false,
    );
  });

  it('honours a custom tolerance', () => {
    const header = sign(BODY, NOW - 120);
    expect(verifyStripeSignature(BODY, header, SECRET, 60, NOW)).toBe(false);
    expect(verifyStripeSignature(BODY, header, SECRET, 300, NOW)).toBe(true);
  });
});
