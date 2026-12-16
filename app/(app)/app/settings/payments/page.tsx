import { EmptyState } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
import { getConnectStateHandler } from '@/lib/actions/handlers';
import { can } from '@/lib/domain/tenancy/permissions';
import { requireTenantContext } from '../../guard';
import { PaymentsClient } from './payments-client';

// Stripe Connect settings (S16, Phase 9): owner-only surface
// (settings:payments). The loader core refreshes state from Stripe
// when an account exists and falls back to the persisted row, so the
// page renders even while Stripe is unreachable.
export default async function PaymentsSettingsPage() {
  const ctx = await requireTenantContext();
  const role = ctx.role as NonNullable<typeof ctx.role>;

  if (!can(role, 'settings:payments')) {
    return (
      <EmptyState
        title="Only owners can manage payments"
        message="Payments settings live with the workspace owner."
      />
    );
  }

  const result = await getConnectStateHandler({});
  if (!result.ok) {
    return (
      <EmptyState
        title="Payments unavailable"
        message={result.message}
      />
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Payments"
        description="Connect your Stripe account to take deposits and card payments. Bookwise never holds your money — charges land directly in your Stripe account."
      />
      <PaymentsClient state={result.data} />
    </div>
  );
}
