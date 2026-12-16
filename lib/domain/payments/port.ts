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
  retrievePaymentIntent(
    id: string,
  ): Promise<
    PaymentIntentResult & {
      paymentMethodId: string | null;
      brand: string | null;
      last4: string | null;
    }
  >;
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
