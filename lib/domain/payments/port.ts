// Stripe port (Phase 9, 06-payments §2): the ONLY Stripe shape domain
// code (booking modes M4, fees M6, webhooks M7, checkout M5) may depend
// on. Normalized types — no SDK types leak past lib/integrations/stripe.
// Bookwise never holds funds: every charge is a direct charge on the
// tenant's Express account (no application_fee_amount in v1).

export interface StripeAccountState {
  accountId: string;
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  requirements: string[];
  currency: string | null;
  capabilitiesNow: string[];
  capabilitiesPending: string[];
}

export interface PaymentIntentResult {
  id: string;
  status: string;
  clientSecret: string | null;
  amountMinor: number;
  currency: string;
}

export interface SetupIntentResult {
  id: string;
  status: string;
  clientSecret: string | null;
  customerId: string;
  paymentMethodId: string | null;
  brand: string | null;
  last4: string | null;
  expMonth: number | null;
  expYear: number | null;
}

// Recent-intent / payout reads for the M7 ops sweeps (orphans,
// payouts.sync, reconcile). Normalized the same way: no SDK types.
// `accountId` is the connected account the intent belongs to when
// known (fake-seeded intents carry it; the platform-list real impl
// cannot attribute connected-account intents and returns null —
// documented Phase 9 limitation, tenant resolution then rides
// metadata.tenant_id cross-checked against DB rows).
export interface RecentPaymentIntent {
  id: string;
  status: string;
  amountMinor: number;
  currency: string;
  customerId: string | null;
  paymentMethodId: string | null;
  accountId: string | null;
  metadata: Record<string, string>;
  createdAtISO: string | null;
}

export interface PayoutSummary {
  payoutId: string;
  amountMinor: number;
  currency: string;
  status: string;
  createdAtISO: string | null;
}

export interface StripePort {
  createExpressAccount(input: {
    tenantId: string;
    country: string;
    email: string;
  }): Promise<{ accountId: string }>;
  createAccountLink(
    accountId: string,
    refreshUrl: string,
    returnUrl: string,
  ): Promise<{ url: string }>;
  getAccount(accountId: string): Promise<StripeAccountState>;
  createCustomer(input: {
    tenantId: string;
    clientId: string;
    email?: string;
    name?: string;
  }): Promise<{ customerId: string }>;
  createPaymentIntent(input: {
    amountMinor: number;
    currency: string;
    customerId?: string;
    paymentMethodId?: string;
    offSession?: boolean;
    metadata: Record<string, string>;
    idempotencyKey?: string;
  }): Promise<PaymentIntentResult>;
  createSetupIntent(input: {
    customerId: string;
    usage: 'off_session';
  }): Promise<SetupIntentResult>;
  createRefund(input: {
    paymentIntentId: string;
    amountMinor: number;
    metadata?: Record<string, string>;
  }): Promise<{ refundId: string; status: string }>;
  retrievePaymentIntent(id: string): Promise<
    PaymentIntentResult & {
      paymentMethodId: string | null;
      brand: string | null;
      last4: string | null;
    }
  >;
  // M7 sweeps. `sinceISO` bounds the window server-side where the
  // provider supports it. listPayoutTransactions returns the
  // PaymentIntent ids inside one payout (the attach key for
  // payouts.sync); empty when the payout carries none we can map.
  listRecentPaymentIntents(sinceISO: string): Promise<RecentPaymentIntent[]>;
  listRecentPayouts(
    accountId: string,
    sinceISO: string,
  ): Promise<PayoutSummary[]>;
  listPayoutTransactions(
    payoutId: string,
    accountId?: string,
  ): Promise<string[]>;
}

// Provider unreachable or unconfigured (missing secret key, Stripe 5xx,
// network). Callers map this at their boundary: booking handlers answer
// `provider_unavailable` with NO appointment written (plan Ruling 3),
// the settings page shows the persisted DB state, jobs retry.
export class ProviderUnavailableError extends Error {
  constructor(message = 'Stripe is not configured') {
    super(message);
    this.name = 'ProviderUnavailableError';
  }
}
