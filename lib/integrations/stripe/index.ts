import type { StripePort } from '@/lib/domain/payments/port';
import { RealStripePort } from './client';
import { FakeStripePort } from './fake';

// Stripe port factory (Phase 9): env-selected, never silently fake.
//   - STRIPE_FAKE=1            -> FakeStripePort (tests/CI only; the
//                                 fake makes no network calls and its
//                                 ids are obviously fake).
//   - anything else            -> RealStripePort reading
//                                 STRIPE_SECRET_KEY from the same env
//                                 object; a missing key throws
//                                 ProviderUnavailableError at USE time
//                                 (lazy client), not here — so building
//                                 default handler deps is always safe.
// Production must never set STRIPE_FAKE; there is no other fake path.

export { ProviderUnavailableError } from '@/lib/domain/payments/port';
export type {
  PaymentIntentResult,
  SetupIntentResult,
  StripeAccountState,
  StripePort,
} from '@/lib/domain/payments/port';
export { RealStripePort } from './client';
export { FakeStripePort } from './fake';
export type { FakeStripeCall, FakeStripeMethod } from './fake';

type EnvLike = Record<string, string | undefined>;

export function createStripePort(
  env: EnvLike = process.env,
): StripePort {
  if (env.STRIPE_FAKE === '1') {
    return new FakeStripePort();
  }
  return new RealStripePort(() => env.STRIPE_SECRET_KEY);
}
