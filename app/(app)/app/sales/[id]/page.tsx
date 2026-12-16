import Link from 'next/link';
import { loadCheckoutData } from '@/lib/actions/handlers';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
import { NotFoundError } from '@/lib/domain/tenancy/errors';
import { can } from '@/lib/domain/tenancy/permissions';
import { canAccess } from '@/lib/ui/nav';
import { requireTenantContext } from '../../guard';
import { CheckoutClient } from './checkout-client';

// S09 checkout (Phase 9 M5): server loader reads the visit, lines,
// totals, tax rates, active discount codes, saved cards and the
// required-form flag; the client persists edits incrementally and
// previews totals through the shared money domain.

export default async function CheckoutPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const ctx = await requireTenantContext();
  const role = ctx.role as NonNullable<typeof ctx.role>;

  if (!canAccess(role, 'sales')) {
    return (
      <EmptyState
        title="You don't have access to sales"
        message="Ask an owner if you need a change."
      />
    );
  }

  const { id } = await params;
  let data: Awaited<ReturnType<typeof loadCheckoutData>> | null = null;
  try {
    data = await loadCheckoutData({}, id);
  } catch (error) {
    if (error instanceof NotFoundError) {
      return (
        <EmptyState
          title="Visit not found"
          message="That sale isn't in this workspace. It may have been removed."
          action={
            <Button asChild variant="secondary">
              <Link href="/app/sales">Back to sales</Link>
            </Button>
          }
        />
      );
    }
    throw error;
  }

  const canWrite =
    can(role, 'sale:write:all') || can(role, 'sale:write:own');

  return (
    <div className="flex w-full max-w-300 flex-col gap-6">
      <PageHeader
        title={`Checkout · ${data.visit.clientName}`}
        description="Lines, discount, tax and tip — then take payment."
        actions={
          <Button asChild variant="ghost">
            <Link href="/app/sales">Back to sales</Link>
          </Button>
        }
      />
      {!canWrite && data.visit.status === 'open' ? (
        <Alert variant="info">
          You can view this sale. Taking payment needs a sales role.
        </Alert>
      ) : null}
      <CheckoutClient data={data} canWrite={canWrite} />
    </div>
  );
}
