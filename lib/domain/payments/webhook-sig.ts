import { createHmac, timingSafeEqual } from 'node:crypto';
import { Temporal } from 'temporal-polyfill';

// Stripe webhook signature verification (Phase 9 M7, plan Ruling 2):
// pure HMAC-SHA256 over `${t}.${rawBody}` with the endpoint secret,
// 5-minute tolerance by default. Implemented here (no SDK) so tests
// sign fixtures with the same scheme and the route stays SDK-free on
// the verify path. Header shape: `t=<unix>,v1=<hex>[,v1=<hex>...]`
// (multiple v1 values appear during secret rotation; any match wins).

export const DEFAULT_SIGNATURE_TOLERANCE_SECONDS = 300;

function parseSignatureHeader(
  header: string,
): { timestamp: number; signatures: string[] } | null {
  let timestamp: number | null = null;
  const signatures: string[] = [];
  for (const part of header.split(',')) {
    const trimmed = part.trim();
    if (trimmed === '') continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) return null;
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim();
    if (key === 't') {
      const parsed = Number(value);
      if (!Number.isInteger(parsed)) return null;
      timestamp = parsed;
    } else if (key === 'v1') {
      if (value !== '') signatures.push(value);
    }
    // Unknown schemes (v0 etc.) are ignored, matching Stripe's parser.
  }
  if (timestamp === null || signatures.length === 0) return null;
  return { timestamp, signatures };
}

export function verifyStripeSignature(
  rawBody: string,
  signatureHeader: string,
  secret: string,
  toleranceSeconds: number = DEFAULT_SIGNATURE_TOLERANCE_SECONDS,
  nowSeconds: number = Math.floor(
    Temporal.Now.instant().epochMilliseconds / 1000,
  ),
): boolean {
  if (!secret || !signatureHeader) return false;
  const parsed = parseSignatureHeader(signatureHeader);
  if (!parsed) return false;
  if (Math.abs(nowSeconds - parsed.timestamp) > toleranceSeconds) {
    return false;
  }
  const expected = createHmac('sha256', secret)
    .update(`${parsed.timestamp}.${rawBody}`)
    .digest('hex');
  const expectedBuffer = Buffer.from(expected, 'utf8');
  return parsed.signatures.some((signature) => {
    const candidate = Buffer.from(signature, 'utf8');
    // timingSafeEqual throws on length mismatch; the length itself is
    // not secret (hex SHA-256 is always 64 chars), so gate on it.
    return (
      candidate.length === expectedBuffer.length &&
      timingSafeEqual(candidate, expectedBuffer)
    );
  });
}
