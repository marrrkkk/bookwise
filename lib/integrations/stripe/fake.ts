import { randomUUID } from 'node:crypto';
import {
  ProviderUnavailableError,
  type PaymentIntentResult,
  type PayoutSummary,
  type RecentPaymentIntent,
  type SetupIntentResult,
  type StripeAccountState,
  type StripePort,
} from '@/lib/domain/payments/port';

// Ids must be unique across FakeStripePort INSTANCES (tests share one
// DB; provider ids are globally unique in Stripe and our unique
// indexes mirror that), so suffix a random tag per id.
function fakeId(prefix: string, seq: number): string {
  return `${prefix}_fake_${seq}_${randomUUID().slice(0, 8)}`;
}

// Scriptable in-memory StripePort for tests (mirror of
// FakeCalendarPort): deterministic ids (acct_fake_1, pi_fake_1, …),
// per-method call log for assertions, failNext failure injection, and
// confirm-simulation helpers. Decline: a PaymentIntent created with
// paymentMethodId 'pm_card_declined' comes back
// 'requires_payment_method' (the shape a declined confirmation leaves);
// markIntentSucceeded flips it. Off-session / saved-method intents
// auto-succeed like a confirm:true call against a good card.
// Phase 9 M6 sentinel: paymentMethodId 'pm_card_requires_action'
// comes back 'requires_action' (off-session SCA needing the client).

export type FakeStripeMethod =
  | 'createExpressAccount'
  | 'createAccountLink'
  | 'getAccount'
  | 'createCustomer'
  | 'createPaymentIntent'
  | 'createSetupIntent'
  | 'createRefund'
  | 'retrievePaymentIntent'
  | 'listRecentPaymentIntents'
  | 'listRecentPayouts'
  | 'listPayoutTransactions';

export interface FakeStripeCall {
  method: FakeStripeMethod;
  input: unknown;
}

interface StoredIntent extends PaymentIntentResult {
  paymentMethodId: string | null;
  brand: string | null;
  last4: string | null;
  customerId: string | null;
  metadata: Record<string, string>;
  accountId: string | null;
  createdAtISO: string;
}

interface StoredPayout extends PayoutSummary {
  accountId: string | null;
  paymentIntentIds: string[];
}

interface StoredSetup extends SetupIntentResult {
  seq: number;
}

const DECLINED_PAYMENT_METHOD = 'pm_card_declined';
const REQUIRES_ACTION_PAYMENT_METHOD = 'pm_card_requires_action';

export class FakeStripePort implements StripePort {
  readonly calls: FakeStripeCall[] = [];
  private readonly accounts = new Map<string, StripeAccountState>();
  private readonly customers = new Map<
    string,
    { tenantId: string; clientId: string; customerId: string }
  >();
  private readonly intents = new Map<string, StoredIntent>();
  private readonly payouts = new Map<string, StoredPayout>();
  private readonly setups = new Map<string, StoredSetup>();
  private readonly refunds = new Map<string, { status: string }>();
  private readonly failures = new Map<FakeStripeMethod, number>();
  private readonly idempotencyKeys = new Map<string, string>();
  private accountSeq = 0;
  private customerSeq = 0;
  private intentSeq = 0;
  private setupSeq = 0;
  private refundSeq = 0;

  failNext(method: FakeStripeMethod, times = 1): void {
    this.failures.set(method, (this.failures.get(method) ?? 0) + times);
  }

  callsFor(method: FakeStripeMethod): FakeStripeCall[] {
    return this.calls.filter((call) => call.method === method);
  }

  private maybeFail(method: FakeStripeMethod): void {
    const remaining = this.failures.get(method) ?? 0;
    if (remaining > 0) {
      this.failures.set(method, remaining - 1);
      throw new ProviderUnavailableError(
        `fake Stripe: ${method} injected failure`,
      );
    }
  }

  private log(method: FakeStripeMethod, input: unknown): void {
    this.calls.push({ method, input });
    this.maybeFail(method);
  }

  // Test seeding helpers (not port methods).

  setAccountState(
    accountId: string,
    partial: Partial<StripeAccountState>,
  ): void {
    const current = this.accounts.get(accountId);
    if (!current) {
      throw new Error(`fake Stripe: unknown account ${accountId}`);
    }
    this.accounts.set(accountId, { ...current, ...partial });
  }

  // Seed a succeeded intent directly (M7 orphan/payout sweeps read
  // the recent-intent list, so tests need intents with NO payments
  // row — the orphan shape — without a booking flow around them).
  seedSucceededIntent(input: {
    amountMinor: number;
    currency?: string;
    metadata?: Record<string, string>;
    accountId?: string | null;
    customerId?: string | null;
    createdAtISO?: string;
  }): string {
    this.intentSeq += 1;
    const id = fakeId('pi', this.intentSeq);
    this.intents.set(id, {
      id,
      status: 'succeeded',
      clientSecret: `${id}_secret_fake`,
      amountMinor: input.amountMinor,
      currency: input.currency ?? 'USD',
      paymentMethodId: 'pm_card_fake',
      brand: 'visa',
      last4: '4242',
      customerId: input.customerId ?? null,
      metadata: input.metadata ?? {},
      accountId: input.accountId ?? null,
      createdAtISO: input.createdAtISO ?? new Date().toISOString(),
    });
    return id;
  }

  // Seed one payout + the intent ids it contains (M7 payouts.sync /
  // money-15). accountId null matches any listRecentPayouts account.
  seedPayout(input: {
    payoutId: string;
    amountMinor: number;
    currency?: string;
    status?: string;
    accountId?: string | null;
    paymentIntentIds?: string[];
    createdAtISO?: string;
  }): void {
    this.payouts.set(input.payoutId, {
      payoutId: input.payoutId,
      amountMinor: input.amountMinor,
      currency: input.currency ?? 'USD',
      status: input.status ?? 'paid',
      createdAtISO: input.createdAtISO ?? new Date().toISOString(),
      accountId: input.accountId ?? null,
      paymentIntentIds: [...(input.paymentIntentIds ?? [])],
    });
  }

  markIntentSucceeded(id: string): void {
    const intent = this.intents.get(id);
    if (!intent) {
      throw new Error(`fake Stripe: unknown intent ${id}`);
    }
    intent.status = 'succeeded';
    intent.brand ??= 'visa';
    intent.last4 ??= '4242';
  }

  markIntentFailed(id: string): void {
    const intent = this.intents.get(id);
    if (!intent) {
      throw new Error(`fake Stripe: unknown intent ${id}`);
    }
    intent.status = 'requires_payment_method';
  }

  markSetupSucceeded(
    id: string,
    details: Partial<
      Pick<
        SetupIntentResult,
        'paymentMethodId' | 'brand' | 'last4' | 'expMonth' | 'expYear'
      >
    > = {},
  ): void {
    const setup = this.setups.get(id);
    if (!setup) {
      throw new Error(`fake Stripe: unknown setup intent ${id}`);
    }
    setup.status = 'succeeded';
    setup.paymentMethodId ??=
      details.paymentMethodId ?? fakeId('pm', setup.seq);
    setup.brand = details.brand ?? setup.brand ?? 'visa';
    setup.last4 = details.last4 ?? setup.last4 ?? '4242';
    setup.expMonth = details.expMonth ?? setup.expMonth ?? 12;
    setup.expYear = details.expYear ?? setup.expYear ?? 2035;
  }

  async createExpressAccount(input: {
    tenantId: string;
    country: string;
    email: string;
  }): Promise<{ accountId: string }> {
    this.log('createExpressAccount', input);
    this.accountSeq += 1;
    const accountId = fakeId('acct', this.accountSeq);
    this.accounts.set(accountId, {
      accountId,
      chargesEnabled: false,
      payoutsEnabled: false,
      requirements: [],
      currency: null,
      capabilitiesNow: [],
      capabilitiesPending: ['card_payments', 'transfers'],
    });
    return { accountId };
  }

  async createAccountLink(
    accountId: string,
    refreshUrl: string,
    returnUrl: string,
  ): Promise<{ url: string }> {
    this.log('createAccountLink', { accountId, refreshUrl, returnUrl });
    return {
      url: `https://connect.stripe.test/accounts/${accountId}/onboarding?return_url=${encodeURIComponent(returnUrl)}&refresh_url=${encodeURIComponent(refreshUrl)}`,
    };
  }

  async getAccount(accountId: string): Promise<StripeAccountState> {
    this.log('getAccount', { accountId });
    const account = this.accounts.get(accountId);
    if (!account) {
      throw new ProviderUnavailableError(
        `fake Stripe: unknown account ${accountId}`,
      );
    }
    return { ...account, requirements: [...account.requirements] };
  }

  async createCustomer(input: {
    tenantId: string;
    clientId: string;
    email?: string;
    name?: string;
  }): Promise<{ customerId: string }> {
    this.log('createCustomer', input);
    const key = `${input.tenantId}:${input.clientId}`;
    const existing = this.customers.get(key);
    if (existing) {
      return { customerId: existing.customerId };
    }
    this.customerSeq += 1;
    const customerId = fakeId('cus', this.customerSeq);
    this.customers.set(key, {
      tenantId: input.tenantId,
      clientId: input.clientId,
      customerId,
    });
    return { customerId };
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
    this.log('createPaymentIntent', input);
    if (input.idempotencyKey) {
      const existingId = this.idempotencyKeys.get(input.idempotencyKey);
      const existing = existingId ? this.intents.get(existingId) : undefined;
      if (existing) {
        return {
          id: existing.id,
          status: existing.status,
          clientSecret: existing.clientSecret,
          amountMinor: existing.amountMinor,
          currency: existing.currency,
        };
      }
    }
    this.intentSeq += 1;
    const id = fakeId('pi', this.intentSeq);
    const declined = input.paymentMethodId === DECLINED_PAYMENT_METHOD;
    const requiresAction =
      input.paymentMethodId === REQUIRES_ACTION_PAYMENT_METHOD;
    const confirmed =
      Boolean(input.paymentMethodId) && !declined && !requiresAction;
    const stored: StoredIntent = {
      id,
      status: declined
        ? 'requires_payment_method'
        : requiresAction
          ? 'requires_action'
          : confirmed
            ? 'succeeded'
            : 'requires_payment_method',
      clientSecret: `${id}_secret_fake`,
      amountMinor: input.amountMinor,
      currency: input.currency,
      paymentMethodId: input.paymentMethodId ?? null,
      brand: confirmed ? 'visa' : null,
      last4: confirmed ? '4242' : null,
      customerId: input.customerId ?? null,
      metadata: input.metadata,
      accountId: null,
      createdAtISO: new Date().toISOString(),
    };
    this.intents.set(id, stored);
    if (input.idempotencyKey) {
      this.idempotencyKeys.set(input.idempotencyKey, id);
    }
    return {
      id: stored.id,
      status: stored.status,
      clientSecret: stored.clientSecret,
      amountMinor: stored.amountMinor,
      currency: stored.currency,
    };
  }

  async createSetupIntent(input: {
    customerId: string;
    usage: 'off_session';
  }): Promise<SetupIntentResult> {
    this.log('createSetupIntent', input);
    this.setupSeq += 1;
    const id = fakeId('seti', this.setupSeq);
    const stored: StoredSetup = {
      id,
      seq: this.setupSeq,
      status: 'requires_payment_method',
      clientSecret: `${id}_secret_fake`,
      customerId: input.customerId,
      paymentMethodId: null,
      brand: null,
      last4: null,
      expMonth: null,
      expYear: null,
    };
    this.setups.set(id, stored);
    return {
      id: stored.id,
      status: stored.status,
      clientSecret: stored.clientSecret,
      customerId: stored.customerId,
      paymentMethodId: null,
      brand: null,
      last4: null,
      expMonth: null,
      expYear: null,
    };
  }

  async createRefund(input: {
    paymentIntentId: string;
    amountMinor: number;
    metadata?: Record<string, string>;
  }): Promise<{ refundId: string; status: string }> {
    this.log('createRefund', input);
    this.refundSeq += 1;
    const refundId = fakeId('re', this.refundSeq);
    this.refunds.set(refundId, { status: 'succeeded' });
    return { refundId, status: 'succeeded' };
  }

  async retrievePaymentIntent(id: string): Promise<
    PaymentIntentResult & {
      paymentMethodId: string | null;
      brand: string | null;
      last4: string | null;
    }
  > {
    this.log('retrievePaymentIntent', { id });
    const intent = this.intents.get(id);
    if (!intent) {
      throw new ProviderUnavailableError(
        `fake Stripe: unknown payment intent ${id}`,
      );
    }
    return {
      id: intent.id,
      status: intent.status,
      clientSecret: intent.clientSecret,
      amountMinor: intent.amountMinor,
      currency: intent.currency,
      paymentMethodId: intent.paymentMethodId,
      brand: intent.brand,
      last4: intent.last4,
    };
  }

  // M7 sweeps read every stored intent (any status, like the real
  // list) created at/after `sinceISO`; the sweep filters succeeded.
  async listRecentPaymentIntents(
    sinceISO: string,
  ): Promise<RecentPaymentIntent[]> {
    this.log('listRecentPaymentIntents', { sinceISO });
    const sinceMs = Date.parse(sinceISO);
    return [...this.intents.values()]
      .filter(
        (intent) =>
          !Number.isFinite(sinceMs) ||
          Date.parse(intent.createdAtISO) >= sinceMs,
      )
      .map((intent) => ({
        id: intent.id,
        status: intent.status,
        amountMinor: intent.amountMinor,
        currency: intent.currency,
        customerId: intent.customerId,
        paymentMethodId: intent.paymentMethodId,
        accountId: intent.accountId,
        metadata: { ...intent.metadata },
        createdAtISO: intent.createdAtISO,
      }));
  }

  async listRecentPayouts(
    accountId: string,
    sinceISO: string,
  ): Promise<PayoutSummary[]> {
    this.log('listRecentPayouts', { accountId, sinceISO });
    const sinceMs = Date.parse(sinceISO);
    return [...this.payouts.values()]
      .filter(
        (payout) =>
          (payout.accountId === null || payout.accountId === accountId) &&
          (!Number.isFinite(sinceMs) ||
            payout.createdAtISO === null ||
            Date.parse(payout.createdAtISO) >= sinceMs),
      )
      .map(({ payoutId, amountMinor, currency, status, createdAtISO }) => ({
        payoutId,
        amountMinor,
        currency,
        status,
        createdAtISO,
      }));
  }

  async listPayoutTransactions(
    payoutId: string,
    accountId?: string,
  ): Promise<string[]> {
    this.log('listPayoutTransactions', { payoutId, accountId });
    return [...(this.payouts.get(payoutId)?.paymentIntentIds ?? [])];
  }
}
