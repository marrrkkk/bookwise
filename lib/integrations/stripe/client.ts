import Stripe from 'stripe';
import {
  ProviderUnavailableError,
  type PaymentIntentResult,
  type SetupIntentResult,
  type StripeAccountState,
  type StripePort,
} from '@/lib/domain/payments/port';

// Real StripePort over the stripe-node SDK (server-only: the secret key
// must never reach a client bundle — import this module only from
// server code). The client is built lazily on first use from the
// injected secret getter (default: STRIPE_SECRET_KEY env); a missing
// key throws ProviderUnavailableError('Stripe is not configured') at
// USE time, never at factory/construction time, so importing this
// module (and building the default handler deps) is safe in tests and
// in environments without Stripe configured. Every SDK failure is
// wrapped as ProviderUnavailableError preserving the SDK message.
//
// apiVersion is deliberately omitted: stripe-node defaults to the API
// version pinned by the installed package build (17.7.0). Pinning a
// datestamped string here without the SDK types at hand (editor-only
// laptop, no node_modules) would be a guess; revisit when the codespace
// proof installs the package and can read its ApiVersion literal.

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function cardFields(
  paymentMethod: unknown,
): { brand: string | null; last4: string | null } {
  const card = asRecord(asRecord(paymentMethod).card);
  return {
    brand: typeof card.brand === 'string' ? card.brand : null,
    last4: typeof card.last4 === 'string' ? card.last4 : null,
  };
}

function expandedId(value: unknown): string | null {
  if (typeof value === 'string') {
    return value;
  }
  const id = asRecord(value).id;
  return typeof id === 'string' ? id : null;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class RealStripePort implements StripePort {
  private readonly getSecretKey: () => string | undefined;
  private clientInstance: Stripe | null = null;

  constructor(
    getSecretKey: () => string | undefined = () =>
      process.env.STRIPE_SECRET_KEY,
  ) {
    this.getSecretKey = getSecretKey;
  }

  private client(): Stripe {
    if (this.clientInstance) {
      return this.clientInstance;
    }
    const secretKey = this.getSecretKey()?.trim();
    if (!secretKey) {
      throw new ProviderUnavailableError('Stripe is not configured');
    }
    this.clientInstance = new Stripe(secretKey);
    return this.clientInstance;
  }

  private async call<T>(fn: (stripe: Stripe) => Promise<T>): Promise<T> {
    try {
      return await fn(this.client());
    } catch (error) {
      if (error instanceof ProviderUnavailableError) {
        throw error;
      }
      throw new ProviderUnavailableError(errorMessage(error));
    }
  }

  async createExpressAccount(input: {
    tenantId: string;
    country: string;
    email: string;
  }): Promise<{ accountId: string }> {
    const account = await this.call((stripe) =>
      stripe.accounts.create({
        type: 'express',
        country: input.country,
        email: input.email || undefined,
        capabilities: {
          card_payments: { requested: true },
          transfers: { requested: true },
        },
        metadata: { tenant_id: input.tenantId },
      }),
    );
    return { accountId: account.id };
  }

  async createAccountLink(
    accountId: string,
    refreshUrl: string,
    returnUrl: string,
  ): Promise<{ url: string }> {
    const link = await this.call((stripe) =>
      stripe.accountLinks.create({
        account: accountId,
        refresh_url: refreshUrl,
        return_url: returnUrl,
        type: 'account_onboarding',
      }),
    );
    return { url: link.url };
  }

  async getAccount(accountId: string): Promise<StripeAccountState> {
    const account = await this.call((stripe) =>
      stripe.accounts.retrieve(accountId),
    );
    const capabilities = asRecord(account.capabilities);
    const capabilitiesNow: string[] = [];
    const capabilitiesPending: string[] = [];
    for (const [name, status] of Object.entries(capabilities)) {
      if (status === 'active') {
        capabilitiesNow.push(name);
      } else if (status === 'pending') {
        capabilitiesPending.push(name);
      }
    }
    return {
      accountId: account.id,
      chargesEnabled: account.charges_enabled,
      payoutsEnabled: account.payouts_enabled,
      requirements: account.requirements?.currently_due ?? [],
      currency: account.default_currency ?? null,
      capabilitiesNow,
      capabilitiesPending,
    };
  }

  async createCustomer(input: {
    tenantId: string;
    clientId: string;
    email?: string;
    name?: string;
  }): Promise<{ customerId: string }> {
    const customer = await this.call((stripe) =>
      stripe.customers.create({
        email: input.email,
        name: input.name,
        metadata: { tenant_id: input.tenantId, client_id: input.clientId },
      }),
    );
    return { customerId: customer.id };
  }

  async createPaymentIntent(input: {
    amountMinor: number;
    currency: string;
    customerId?: string;
    paymentMethodId?: string;
    offSession?: boolean;
    metadata: Record<string, string>;
    idempotencyKey?: string;
  }): Promise<PaymentIntentResult> {
    // automatic_payment_methods and an explicit payment_method are
    // mutually exclusive in the API; build the param bag per branch.
    const params: Record<string, unknown> = {
      amount: input.amountMinor,
      currency: input.currency.toLowerCase(),
      customer: input.customerId,
      metadata: input.metadata,
    };
    if (input.paymentMethodId) {
      params.payment_method = input.paymentMethodId;
      params.confirm = true;
      params.off_session = input.offSession ?? false;
    } else {
      params.automatic_payment_methods = { enabled: true };
    }
    const intent = await this.call((stripe) =>
      stripe.paymentIntents.create(
        params as Stripe.PaymentIntentCreateParams,
        input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : undefined,
      ),
    );
    return {
      id: intent.id,
      status: intent.status,
      clientSecret: intent.client_secret,
      amountMinor: intent.amount,
      currency: intent.currency.toUpperCase(),
    };
  }

  async createSetupIntent(input: {
    customerId: string;
    usage: 'off_session';
  }): Promise<SetupIntentResult> {
    const intent = await this.call((stripe) =>
      stripe.setupIntents.create({
        customer: input.customerId,
        usage: input.usage,
      }),
    );
    const paymentMethodId = expandedId(intent.payment_method);
    const card = cardFields(intent.payment_method);
    const expMonth =
      typeof asRecord(asRecord(intent.payment_method).card).exp_month === 'number'
        ? (asRecord(intent.payment_method).card.exp_month as number)
        : null;
    const expYear =
      typeof asRecord(asRecord(intent.payment_method).card).exp_year === 'number'
        ? (asRecord(intent.payment_method).card.exp_year as number)
        : null;
    return {
      id: intent.id,
      status: intent.status,
      clientSecret: intent.client_secret,
      customerId: expandedId(intent.customer) ?? input.customerId,
      paymentMethodId,
      brand: card.brand,
      last4: card.last4,
      expMonth,
      expYear,
    };
  }

  async createRefund(input: {
    paymentIntentId: string;
    amountMinor: number;
    metadata?: Record<string, string>;
  }): Promise<{ refundId: string; status: string }> {
    const refund = await this.call((stripe) =>
      stripe.refunds.create({
        payment_intent: input.paymentIntentId,
        amount: input.amountMinor,
        metadata: input.metadata,
      }),
    );
    return { refundId: refund.id, status: refund.status ?? 'pending' };
  }

  async retrievePaymentIntent(
    id: string,
  ): Promise<
    PaymentIntentResult & {
      paymentMethodId: string | null;
      brand: string | null;
      last4: string | null;
    }
  > {
    const intent = await this.call((stripe) =>
      stripe.paymentIntents.retrieve(id, { expand: ['payment_method'] }),
    );
    const card = cardFields(intent.payment_method);
    return {
      id: intent.id,
      status: intent.status,
      clientSecret: intent.client_secret,
      amountMinor: intent.amount,
      currency: intent.currency.toUpperCase(),
      paymentMethodId: expandedId(intent.payment_method),
      brand: card.brand,
      last4: card.last4,
    };
  }
}
