// Prerequisite: run `npm run db:reset` first (migrations through 0041
// applied). Phase 9 M3 proof for the Stripe port + Connect domain:
// onboarding creates + persists the Express account and returns a
// hosted link, account.updated enables flags, pay-05 reduced
// capabilities persist charges_enabled=false with requirements, a
// currency mismatch is refused (flags unchanged + audit row), and the
// real-port factory with no secret fails loud with NO DB write.
// Tests never call live Stripe: FakeStripePort only. Slim direct-SQL
// world mirrors tests/integration/jobs.test.ts.
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, describe, expect, it } from 'vitest';
import { withTenant } from '../../lib/db/withTenant';
import { getDb } from '../../lib/db/client';
import {
  applyAccountUpdated,
  getConnectState,
  startConnectOnboarding,
} from '../../lib/domain/payments/connect';
import { BookingError } from '../../lib/domain/booking/errors';
import {
  createStripePort,
  FakeStripePort,
  ProviderUnavailableError,
} from '../../lib/integrations/stripe';

const DIRECT_DATABASE_URL =
  process.env.DATABASE_URL_DIRECT ??
  process.env.DATABASE_URL ??
  'postgres://postgres@127.0.0.1:5432/bookwise';

const sqlDirect = postgres(DIRECT_DATABASE_URL);
const tenantIds: string[] = [];
const authUserIds: string[] = [];
const TIMEOUT = 30_000;

function uniq(prefix: string): string {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}

interface World {
  tenantId: string;
  ownerUserId: string;
  ownerMemberId: string;
}

async function makeWorld(): Promise<World> {
  const suffix = randomUUID().slice(0, 8);
  const ownerUserId = randomUUID();
  await sqlDirect`
    insert into auth.users (id, email)
    values (${ownerUserId}, ${`connect-owner-${suffix}@example.test`})
  `;
  authUserIds.push(ownerUserId);
  const [tenant] = await sqlDirect<{ id: string }[]>`
    insert into public.tenants (slug, name, timezone, currency, locale, email)
    values (
      ${uniq('connect-p9')}, 'Connect Phase9 Test', 'UTC', 'USD', 'en-US',
      ${`owner-${suffix}@example.test`}
    )
    returning id
  `;
  if (!tenant) {
    throw new Error('tenant insert returned no row');
  }
  tenantIds.push(tenant.id);
  const [ownerMember] = await sqlDirect<{ id: string }[]>`
    insert into public.members (tenant_id, user_id, email, display_name, role)
    values (
      ${tenant.id}, ${ownerUserId}, ${`owner-${suffix}@example.test`},
      'Owner', 'owner'
    )
    returning id
  `;
  if (!ownerMember) {
    throw new Error('owner member insert returned no row');
  }
  return {
    tenantId: tenant.id,
    ownerUserId,
    ownerMemberId: ownerMember.id,
  };
}

function ownerCtx(world: World) {
  return {
    tenantId: world.tenantId,
    memberId: world.ownerMemberId,
    role: 'owner' as const,
    actorType: 'member' as const,
    userId: world.ownerUserId,
  };
}

async function connectRow(world: World) {
  const [row] = await sqlDirect<
    Array<{
      stripe_account_id: string | null;
      charges_enabled: boolean;
      payouts_enabled: boolean;
      stripe_requirements: string[];
    }>
  >`
    select stripe_account_id, charges_enabled, payouts_enabled,
           stripe_requirements
      from public.tenants
     where id = ${world.tenantId}
  `;
  if (!row) {
    throw new Error('connectRow: tenant missing');
  }
  return row;
}

// The ensure-owner trigger blocks member deletes on tenant cascade
// (jobs.test.ts pattern); audit_log rows survive via set-null FK.
async function deleteTenantWithMembers(id: string): Promise<void> {
  await sqlDirect`alter table public.members disable trigger tg_members__ensure_owner`;
  try {
    await sqlDirect`delete from public.tenants where id = ${id}`;
  } finally {
    await sqlDirect`alter table public.members enable trigger tg_members__ensure_owner`;
  }
}

afterAll(async () => {
  try {
    for (const id of [...tenantIds]) {
      await deleteTenantWithMembers(id);
    }
    for (const id of [...authUserIds]) {
      await sqlDirect`delete from auth.users where id = ${id}`;
    }
  } finally {
    await sqlDirect.end();
    await getDb().$client.end();
  }
}, TIMEOUT);

describe('Stripe Connect onboarding + state (M3, pay-05)', () => {
  it(
    'onboarding creates the Express account, persists its id, and returns a hosted link; a second start reuses the account',
    async () => {
      const world = await makeWorld();
      const stripe = new FakeStripePort();

      const started = await withTenant(ownerCtx(world), (ctx) =>
        startConnectOnboarding(
          ctx,
          {
            returnUrl:
              'https://app.example.test/app/settings/payments?return=1',
            refreshUrl:
              'https://app.example.test/app/settings/payments?refresh=1',
          },
          stripe,
        ),
      );
      expect(started.accountId).toMatch(/^acct_fake_/);
      expect(started.url).toContain(started.accountId);

      const created = stripe.callsFor('createExpressAccount');
      expect(created).toHaveLength(1);
      expect(created[0]?.input).toMatchObject({
        tenantId: world.tenantId,
        country: 'US',
      });
      expect((created[0]?.input as { email: string }).email).toContain(
        '@example.test',
      );

      const row = await connectRow(world);
      expect(row.stripe_account_id).toBe(started.accountId);
      expect(row.charges_enabled).toBe(false);

      const again = await withTenant(ownerCtx(world), (ctx) =>
        startConnectOnboarding(
          ctx,
          {
            returnUrl:
              'https://app.example.test/app/settings/payments?return=1',
            refreshUrl:
              'https://app.example.test/app/settings/payments?refresh=1',
          },
          stripe,
        ),
      );
      expect(again.accountId).toBe(started.accountId);
      expect(stripe.callsFor('createExpressAccount')).toHaveLength(1);
      expect(stripe.callsFor('createAccountLink')).toHaveLength(2);
    },
    TIMEOUT,
  );

  it(
    'account.updated enables charges + payouts and persists requirements verbatim',
    async () => {
      const world = await makeWorld();
      const stripe = new FakeStripePort();
      const { accountId } = await withTenant(ownerCtx(world), (ctx) =>
        startConnectOnboarding(
          ctx,
          {
            returnUrl: 'https://app.example.test/return',
            refreshUrl: 'https://app.example.test/refresh',
          },
          stripe,
        ),
      );
      stripe.setAccountState(accountId, {
        chargesEnabled: true,
        payoutsEnabled: true,
        requirements: [],
        currency: 'USD',
        capabilitiesNow: ['card_payments', 'transfers'],
        capabilitiesPending: [],
      });

      const state = await withTenant(ownerCtx(world), (ctx) =>
        getConnectState(ctx, stripe),
      );
      expect(state).toEqual({
        accountId,
        chargesEnabled: true,
        payoutsEnabled: true,
        requirements: [],
      });

      const row = await connectRow(world);
      expect(row.charges_enabled).toBe(true);
      expect(row.payouts_enabled).toBe(true);
      expect(row.stripe_requirements).toEqual([]);
    },
    TIMEOUT,
  );

  it(
    'pay-05: reduced capabilities persist charges_enabled=false and surface the requirements (payment-mode gating itself is M4)',
    async () => {
      const world = await makeWorld();
      const stripe = new FakeStripePort();
      const { accountId } = await withTenant(ownerCtx(world), (ctx) =>
        startConnectOnboarding(
          ctx,
          {
            returnUrl: 'https://app.example.test/return',
            refreshUrl: 'https://app.example.test/refresh',
          },
          stripe,
        ),
      );
      stripe.setAccountState(accountId, {
        chargesEnabled: false,
        payoutsEnabled: false,
        requirements: ['external_account_verification', 'business_profile.url'],
        currency: 'USD',
      });
      const applied = await withTenant(ownerCtx(world), (ctx) =>
        applyAccountUpdated(ctx, {
          accountId,
          chargesEnabled: false,
          payoutsEnabled: false,
          requirements: [
            'external_account_verification',
            'business_profile.url',
          ],
          currency: 'USD',
          capabilitiesNow: [],
          capabilitiesPending: ['card_payments'],
        }),
      );
      expect(applied.chargesEnabled).toBe(false);
      expect(applied.requirements).toEqual([
        'external_account_verification',
        'business_profile.url',
      ]);

      const state = await withTenant(ownerCtx(world), (ctx) =>
        getConnectState(ctx),
      );
      expect(state.chargesEnabled).toBe(false);
      expect(state.requirements).toContain('external_account_verification');

      const row = await connectRow(world);
      expect(row.charges_enabled).toBe(false);
      expect(row.stripe_requirements).toEqual([
        'external_account_verification',
        'business_profile.url',
      ]);
    },
    TIMEOUT,
  );

  it(
    'currency mismatch is refused: enabled flags unchanged, conflict raised, audit row written',
    async () => {
      const world = await makeWorld();
      const stripe = new FakeStripePort();
      const { accountId } = await withTenant(ownerCtx(world), (ctx) =>
        startConnectOnboarding(
          ctx,
          {
            returnUrl: 'https://app.example.test/return',
            refreshUrl: 'https://app.example.test/refresh',
          },
          stripe,
        ),
      );
      stripe.setAccountState(accountId, {
        chargesEnabled: true,
        payoutsEnabled: true,
        currency: 'USD',
      });
      await withTenant(ownerCtx(world), (ctx) =>
        applyAccountUpdated(ctx, {
          accountId,
          chargesEnabled: true,
          payoutsEnabled: true,
          requirements: [],
          currency: 'USD',
          capabilitiesNow: ['card_payments'],
          capabilitiesPending: [],
        }),
      );

      // Caught INSIDE the transaction (the webhook/getConnectState
      // contract): an uncaught throw would roll the audit row back.
      let caught: unknown;
      await withTenant(ownerCtx(world), async (ctx) => {
        try {
          await applyAccountUpdated(ctx, {
            accountId,
            chargesEnabled: true,
            payoutsEnabled: true,
            requirements: [],
            currency: 'EUR',
            capabilitiesNow: [],
            capabilitiesPending: [],
          });
        } catch (error) {
          caught = error;
        }
      });
      expect(caught).toBeInstanceOf(BookingError);
      expect((caught as BookingError).code).toBe('CONFLICT');
      expect((caught as BookingError).message).toContain('currency mismatch');

      const row = await connectRow(world);
      expect(row.charges_enabled).toBe(true);
      expect(row.payouts_enabled).toBe(true);

      const audits = await sqlDirect<Array<{ action: string }>>`
        select action from public.audit_log
         where tenant_id = ${world.tenantId}
           and action = 'stripe.account_updated.currency_mismatch'
      `;
      expect(audits).toHaveLength(1);
    },
    TIMEOUT,
  );

  it(
    'missing secret: the real-port factory throws ProviderUnavailableError on use and writes nothing',
    async () => {
      const world = await makeWorld();
      const port = createStripePort({});
      await expect(
        port.createExpressAccount({
          tenantId: world.tenantId,
          country: 'US',
          email: 'owner@example.test',
        }),
      ).rejects.toBeInstanceOf(ProviderUnavailableError);

      await expect(
        withTenant(ownerCtx(world), (ctx) =>
          startConnectOnboarding(
            ctx,
            {
              returnUrl: 'https://app.example.test/return',
              refreshUrl: 'https://app.example.test/refresh',
            },
            port,
          ),
        ),
      ).rejects.toBeInstanceOf(ProviderUnavailableError);

      const row = await connectRow(world);
      expect(row.stripe_account_id).toBeNull();
    },
    TIMEOUT,
  );

  it(
    'fake port contract for M4/M6 consumers: declined card stays requires_payment_method until marked succeeded; failure injection throws',
    async () => {
      const stripe = new FakeStripePort();
      const declined = await stripe.createPaymentIntent({
        amountMinor: 2000,
        currency: 'USD',
        paymentMethodId: 'pm_card_declined',
        metadata: { tenant_id: 'tenant-1' },
      });
      expect(declined.id).toMatch(/^pi_fake_/);
      expect(declined.status).toBe('requires_payment_method');
      stripe.markIntentSucceeded(declined.id);
      const retrieved = await stripe.retrievePaymentIntent(declined.id);
      expect(retrieved.status).toBe('succeeded');
      expect(retrieved.brand).toBe('visa');

      stripe.failNext('createPaymentIntent');
      await expect(
        stripe.createPaymentIntent({
          amountMinor: 100,
          currency: 'USD',
          metadata: {},
        }),
      ).rejects.toBeInstanceOf(ProviderUnavailableError);
    },
    TIMEOUT,
  );
});
