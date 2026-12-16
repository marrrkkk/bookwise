import Stripe from 'stripe';
import {
  ProviderUnavailableError,
  type PaymentIntentResult,
  type PayoutSummary,
  type RecentPaymentIntent,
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

function cardFields(paymentMethod: unknown): {
  brand: string | null;
  last4: string | null;
} {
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
        params as unknown as Stripe.PaymentIntentCreateParams,
        input.idempotencyKey
          ? { idempotencyKey: input.idempotencyKey }
          : undefined,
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
    const cardRecord = asRecord(asRecord(intent.payment_method).card);
    const expMonth =
      typeof cardRecord.exp_month === 'number' ? cardRecord.exp_month : null;
    const expYear =
      typeof cardRecord.exp_year === 'number' ? cardRecord.exp_year : null;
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

  async retrievePaymentIntent(id: string): Promise<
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

  private static epochSeconds(sinceISO: string): number {
    const ms = Date.parse(sinceISO);
    return Number.isFinite(ms) ? Math.floor(ms / 1000) : 0;
  }

  // Platform-account recent intents (limit 100, created >= since).
  // Connected-account intents are not visible on the platform list;
  // accountId is therefore null here (see port.ts note) — the fake
  // carries seeded account ids for tests. Swap to per-account lists
  // ({ stripeAccount }) when the sweep grows a tenant loop.
  async listRecentPaymentIntents(
    sinceISO: string,
  ): Promise<RecentPaymentIntent[]> {
    const list = await this.call((stripe) =>
      stripe.paymentIntents.list({
        limit: 100,
        created: { gte: RealStripePort.epochSeconds(sinceISO) },
      }),
    );
    return list.data.map((intent) => ({
      id: intent.id,
      status: intent.status,
      amountMinor: intent.amount,
      currency: intent.currency.toUpperCase(),
      customerId: expandedId(intent.customer),
      paymentMethodId: expandedId(intent.payment_method),
      accountId: null,
      metadata: Object.fromEntries(
        Object.entries(intent.metadata ?? {}).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string',
        ),
      ),
      createdAtISO:
        typeof intent.created === 'number'
          ? new Date(intent.created * 1000).toISOString()
          : null,
    }));
  }

  async listRecentPayouts(
    accountId: string,
    sinceISO: string,
  ): Promise<PayoutSummary[]> {
    const list = await this.call((stripe) =>
      stripe.payouts.list(
        {
          limit: 100,
          created: { gte: RealStripePort.epochSeconds(sinceISO) },
        },
        { stripeAccount: accountId },
      ),
    );
    return list.data.map((payout) => ({
      payoutId: payout.id,
      amountMinor: payout.amount,
      currency: payout.currency.toUpperCase(),
      status: payout.status,
      createdAtISO:
        typeof payout.created === 'number'
          ? new Date(payout.created * 1000).toISOString()
          : null,
    }));
  }

  // GET /v1/payouts/{id}/balance_transactions via raw fetch: avoids
  // depending on SDK surface for this one read. Single page (limit
  // 100) — shortcut: paginate when a payout can exceed one page.
  // Extracts PaymentIntent ids from `payment_intent`, falling back to
  // a `source` that is itself a pi_ id.
  async listPayoutTransactions(
    payoutId: string,
    accountId?: string,
  ): Promise<string[]> {
    const secretKey = this.getSecretKey()?.trim();
    if (!secretKey) {
      throw new ProviderUnavailableError('Stripe is not configured');
    }
    const headers: Record<string, string> = {
      Authorization: `Bearer ${secretKey}`,
    };
    if (accountId) {
      headers['Stripe-Account'] = accountId;
    }
    let response: Response;
    try {
      response = await fetch(
        `https://api.stripe.com/v1/payouts/${encodeURIComponent(payoutId)}/balance_transactions?limit=100`,
        { headers },
      );
    } catch (error) {
      throw new ProviderUnavailableError(errorMessage(error));
    }
    if (!response.ok) {
      throw new ProviderUnavailableError(
        `Stripe payout transactions failed (${response.status})`,
      );
    }
    const body = asRecord(await response.json().catch(() => null));
    const data = Array.isArray(body.data) ? body.data : [];
    const intentIds: string[] = [];
    for (const entry of data) {
      const txn = asRecord(entry);
      const direct =
        typeof txn.payment_intent === 'string' ? txn.payment_intent : null;
      const source =
        typeof txn.source === 'string' && txn.source.startsWith('pi_')
          ? txn.source
          : null;
      const intentId = direct ?? source;
      if (intentId) {
        intentIds.push(intentId);
      }
    }
    return intentIds;
  }
}
