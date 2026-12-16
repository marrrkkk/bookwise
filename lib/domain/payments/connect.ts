import { sql } from 'drizzle-orm';
import { BookingError } from '../booking/errors';
import type { TenantContext } from '../tenancy/context';
import { NotFoundError } from '../tenancy/errors';
import { writeAudit } from '../clients/admin';
import {
  ProviderUnavailableError,
  type StripeAccountState,
  type StripePort,
} from './port';

// Stripe Connect onboarding + state (Phase 9 M3, 06-payments §2.2).
// The tenant row carries the persisted state (0041: stripe_account_id /
// charges_enabled / payouts_enabled / stripe_requirements); this module
// is the only writer. startConnectOnboarding runs on the member's
// withTenant transaction (handler gates settings:payments — owner
// only, who also holds settings:write, which the tenants UPDATE policy
// requires). applyAccountUpdated additionally accepts the webhook's
// privileged-ish {tenantId, db} context (M7): every statement stays
// tenant-pinned by ctx.tenantId either way.

export interface ConnectCtx {
  tenantId: string;
  db: TenantContext['db'];
  memberId?: string | null;
  userId?: string | null;
}

export interface ConnectState {
  accountId: string | null;
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  requirements: string[];
}

interface TenantConnectRow {
  currency: string;
  locale: string;
  email: string | null;
  stripe_account_id: string | null;
  charges_enabled: boolean;
  payouts_enabled: boolean;
  stripe_requirements: unknown;
}

function normalizeRequirements(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === 'string');
  }
  if (typeof value === 'string') {
    try {
      const parsed: unknown = JSON.parse(value);
      return Array.isArray(parsed)
        ? parsed.filter((item): item is string => typeof item === 'string')
        : [];
    } catch {
      return [];
    }
  }
  return [];
}

async function loadTenantConnectRow(
  ctx: ConnectCtx,
): Promise<TenantConnectRow | null> {
  const rows = (await ctx.db.execute(sql`
    select currency::text as currency, locale, email::text as email,
           stripe_account_id, charges_enabled, payouts_enabled,
           stripe_requirements
      from public.tenants
     where id = ${ctx.tenantId}
     limit 1
  `)) as unknown as TenantConnectRow[];
  return rows[0] ?? null;
}

// tenants has no country column (0002). Derivation order: the tenant's
// first location country_code, then the locale region suffix (en-US →
// US), then the seeded-currency map (0002 currencies), then 'US'.
// shortcut: 'US' fallback, upgrade if tenants gains a country column.
const CURRENCY_COUNTRY: Record<string, string> = {
  USD: 'US',
  EUR: 'DE',
  GBP: 'GB',
  PHP: 'PH',
  AUD: 'AU',
  CAD: 'CA',
  SGD: 'SG',
  AED: 'AE',
  JPY: 'JP',
};

export async function countryForTenant(
  ctx: ConnectCtx,
  row: Pick<TenantConnectRow, 'locale' | 'currency'>,
): Promise<string> {
  const locations = (await ctx.db.execute(sql`
    select country_code::text as country_code
      from public.locations
     where tenant_id = ${ctx.tenantId} and country_code is not null
     order by created_at asc
     limit 1
  `)) as unknown as Array<{ country_code: string | null }>;
  const locationCountry = locations[0]?.country_code?.trim().toUpperCase();
  if (locationCountry) {
    return locationCountry;
  }
  const region = row.locale.split('-')[1]?.trim().toUpperCase();
  if (region && /^[A-Z]{2}$/.test(region)) {
    return region;
  }
  return CURRENCY_COUNTRY[row.currency.trim().toUpperCase()] ?? 'US';
}

async function memberEmail(ctx: ConnectCtx): Promise<string | null> {
  if (!ctx.memberId) {
    return null;
  }
  const rows = (await ctx.db.execute(sql`
    select email::text as email
      from public.members
     where id = ${ctx.memberId} and tenant_id = ${ctx.tenantId}
     limit 1
  `)) as unknown as Array<{ email: string | null }>;
  return rows[0]?.email ?? null;
}

export async function startConnectOnboarding(
  ctx: ConnectCtx,
  input: { returnUrl: string; refreshUrl: string; actorEmail?: string },
  stripe: StripePort,
): Promise<{ url: string; accountId: string }> {
  const row = await loadTenantConnectRow(ctx);
  if (!row) {
    throw new NotFoundError('Workspace not found.');
  }

  let accountId = row.stripe_account_id;
  if (!accountId) {
    const email =
      input.actorEmail?.trim() ||
      row.email ||
      (await memberEmail(ctx)) ||
      '';
    const created = await stripe.createExpressAccount({
      tenantId: ctx.tenantId,
      country: await countryForTenant(ctx, row),
      email,
    });
    accountId = created.accountId;
    await ctx.db.execute(sql`
      update public.tenants
         set stripe_account_id = ${accountId}
       where id = ${ctx.tenantId}
    `);
  }

  const link = await stripe.createAccountLink(
    accountId,
    input.refreshUrl,
    input.returnUrl,
  );
  return { url: link.url, accountId };
}

// Persist an account.updated snapshot. Currency mismatch (arch §10:
// "a Stripe account with another currency cannot be connected") is
// refused: flags stay untouched, an audit row records the attempt, and
// a BookingError CONFLICT is thrown for the caller (the M7 webhook maps
// it to a 200 no-op; getConnectState below maps it to the DB state).
// Callers must catch the throw INSIDE their transaction (as both of
// those do) or the audit row rolls back with it.
export async function applyAccountUpdated(
  ctx: ConnectCtx,
  account: StripeAccountState,
): Promise<ConnectState> {
  const row = await loadTenantConnectRow(ctx);
  if (!row) {
    throw new NotFoundError('Workspace not found.');
  }

  const accountCurrency = account.currency?.trim().toUpperCase() || null;
  const tenantCurrency = row.currency.trim().toUpperCase();
  if (accountCurrency && accountCurrency !== tenantCurrency) {
    await writeAudit(
      {
        tenantId: ctx.tenantId,
        memberId: ctx.memberId ?? null,
        userId: ctx.userId ?? null,
        role: null,
        actorType: 'member',
        db: ctx.db,
      },
      {
        action: 'stripe.account_updated.currency_mismatch',
        entityType: 'tenant',
        entityId: ctx.tenantId,
        metadata: {
          stripeAccountId: account.accountId,
          tenantCurrency,
          accountCurrency,
        },
      },
    );
    throw new BookingError(
      'CONFLICT',
      `Stripe account currency mismatch: account is ${accountCurrency}, workspace is ${tenantCurrency}`,
    );
  }

  await ctx.db.execute(sql`
    update public.tenants
       set charges_enabled = ${account.chargesEnabled},
           payouts_enabled = ${account.payoutsEnabled},
           stripe_requirements = ${JSON.stringify(account.requirements)}::jsonb
     where id = ${ctx.tenantId}
  `);

  return {
    accountId: row.stripe_account_id ?? account.accountId,
    chargesEnabled: account.chargesEnabled,
    payoutsEnabled: account.payoutsEnabled,
    requirements: [...account.requirements],
  };
}

function stateFromRow(row: TenantConnectRow): ConnectState {
  return {
    accountId: row.stripe_account_id,
    chargesEnabled: row.charges_enabled,
    payoutsEnabled: row.payouts_enabled,
    requirements: normalizeRequirements(row.stripe_requirements),
  };
}

// Settings-page state. Without a port (or without an account yet) this
// is a pure DB read. With a port it refreshes from Stripe first and
// persists via applyAccountUpdated; a provider failure or a currency
// mismatch falls back to the DB state (the mismatch is audit-logged
// inside applyAccountUpdated) so the page never blanks on Stripe.
export async function getConnectState(
  ctx: ConnectCtx,
  stripe?: StripePort,
): Promise<ConnectState> {
  const row = await loadTenantConnectRow(ctx);
  if (!row) {
    throw new NotFoundError('Workspace not found.');
  }
  const stored = stateFromRow(row);
  if (!stripe || !stored.accountId) {
    return stored;
  }
  try {
    const account = await stripe.getAccount(stored.accountId);
    return await applyAccountUpdated(ctx, account);
  } catch (error) {
    if (error instanceof BookingError && error.code === 'CONFLICT') {
      const fresh = await loadTenantConnectRow(ctx);
      return fresh ? stateFromRow(fresh) : stored;
    }
    if (error instanceof ProviderUnavailableError) {
      return stored;
    }
    throw error;
  }
}
