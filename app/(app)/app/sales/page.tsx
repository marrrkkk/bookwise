import Link from 'next/link';
import { loadSalesPageData } from '@/lib/actions/handlers';
import { Alert } from '@/components/ui/alert';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
import { can } from '@/lib/domain/tenancy/permissions';
import { formatMoney } from '@/lib/format/money';
import { canAccess } from '@/lib/ui/nav';
import { requireTenantContext } from '../guard';
import { NewSaleDialog } from './new-sale-dialog';

// Sales list (Phase 9 M5): recent visits + today's shift strip +
// payout groups over the same loader the checkout pages read.

const STATUS_TONE: Record<string, BadgeTone> = {
  open: 'warning',
  finalised: 'success',
  refunded: 'neutral',
  partially_refunded: 'warning',
};

const STATUS_LABEL: Record<string, string> = {
  open: 'Open',
  finalised: 'Finalised',
  refunded: 'Refunded',
  partially_refunded: 'Partly refunded',
};

export default async function SalesPage() {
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

  const canWrite = can(role, 'sale:write:all') || can(role, 'sale:write:own');

  let data: Awaited<ReturnType<typeof loadSalesPageData>> | null = null;
  try {
    data = await loadSalesPageData();
  } catch {
    data = null;
  }

  if (data === null) {
    return (
      <div className="flex flex-col items-start gap-4">
        <Alert variant="danger">Couldn't load sales</Alert>
        <Button asChild variant="secondary">
          <Link href="/app/sales">Try again</Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="flex w-full max-w-300 flex-col gap-6">
      <PageHeader
        title="Sales"
        description="Visits, today's takings, and payouts at a glance."
        actions={canWrite ? <NewSaleDialog /> : null}
      />

      <Card>
        <CardBody>
          <h2 className="text-base font-medium text-text-primary">
            Today · {data.todayISO}
          </h2>
          {data.shift.groups.length === 0 ? (
            <p className="pt-2 text-sm text-text-secondary">
              Nothing taken yet today.
            </p>
          ) : (
            <dl className="flex flex-wrap gap-4 pt-3">
              {data.shift.groups.map((group) => (
                <div key={group.key} className="flex flex-col">
                  <dt className="text-xs font-medium tracking-wide text-text-secondary uppercase">
                    {group.label} · {group.count}
                  </dt>
                  <dd className="font-numeric text-base text-text-primary">
                    {formatMoney(group.amountMinor, data.currency)}
                  </dd>
                </div>
              ))}
              <div className="flex flex-col">
                <dt className="text-xs font-medium tracking-wide text-text-secondary uppercase">
                  Total · {data.shift.count}
                </dt>
                <dd className="font-numeric text-base font-medium text-text-primary">
                  {formatMoney(data.shift.totalMinor, data.currency)}
                </dd>
              </div>
            </dl>
          )}
        </CardBody>
      </Card>

      {data.visits.length === 0 ? (
        <EmptyState
          title="No sales yet"
          message="Completed appointments and new sales will appear here."
          action={canWrite ? <NewSaleDialog /> : undefined}
        />
      ) : (
        <div className="flex flex-col">
          <div className="hidden grid-cols-5 gap-4 border-b border-border-subtle pb-2 text-xs font-medium tracking-wide text-text-secondary uppercase md:grid">
            <span>Date</span>
            <span>Client</span>
            <span>Status</span>
            <span>Invoice</span>
            <span className="text-right">Total</span>
          </div>
          <ul className="flex flex-col">
            {data.visits.map((visit) => (
              <li key={visit.visitId} className="border-b border-border-subtle">
                <Link
                  href={`/app/sales/${visit.visitId}`}
                  className="grid grid-cols-2 gap-2 py-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus md:grid-cols-5 md:gap-4"
                >
                  <span className="text-sm text-text-secondary">
                    {visit.atISO.slice(0, 10)}
                  </span>
                  <span className="text-sm font-medium text-text-primary">
                    {visit.clientName}
                  </span>
                  <span>
                    <Badge tone={STATUS_TONE[visit.status] ?? 'neutral'}>
                      {STATUS_LABEL[visit.status] ?? visit.status}
                    </Badge>
                  </span>
                  <span className="font-numeric text-sm text-text-secondary">
                    {visit.invoiceNumber ?? '—'}
                  </span>
                  <span className="text-right font-numeric text-sm text-text-primary">
                    {formatMoney(visit.totalMinor, visit.currency)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      {data.payouts.length > 0 ? (
        <Card>
          <CardBody>
            <h2 className="text-base font-medium text-text-primary">Payouts</h2>
            <ul className="flex flex-col gap-1 pt-2">
              {data.payouts.map((payout) => (
                <li
                  key={payout.providerPayoutId ?? 'unpaid'}
                  className="flex items-baseline justify-between gap-4 text-sm"
                >
                  <span className="text-text-secondary">
                    {payout.label} · {payout.count}
                    {payout.payoutKnown ? '' : ' · not yet matched to Stripe'}
                  </span>
                  <span className="font-numeric text-text-primary">
                    {formatMoney(payout.amountMinor, data.currency)}
                  </span>
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      ) : null}
    </div>
  );
}
