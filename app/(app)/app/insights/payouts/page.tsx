import Link from 'next/link';
import { loadInsightsData } from '@/lib/actions/handlers';
import type { PayoutReportResult } from '@/lib/domain/reporting/payouts';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
import { canAccess } from '@/lib/ui/nav';
import { requireTenantContext } from '../../guard';
import {
  definitionFor,
  loadReportShell,
  parseReportParams,
  searchStringOf,
} from '../search-params';
import { PayoutsClient, type PayoutGroupView } from './payouts-client';

// Payout reconciliation (§3.7, M29): server passes plain group rows;
// the client island formats money, marks a mismatch with red text AND
// the word "mismatch" (never colour-only), and pills each status.

export default async function PayoutsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requireTenantContext();
  const role = ctx.role as NonNullable<typeof ctx.role>;
  if (!canAccess(role, 'insights')) {
    return (
      <EmptyState
        title="You don't have access to insights"
        message="Ask an owner if you need a change."
      />
    );
  }

  const params = await searchParams;
  const shell = await loadReportShell();
  const parsed = parseReportParams(params, {
    timeZone: shell.timeZone,
    locationIds: shell.locations.map((location) => location.id),
  });

  let result: PayoutReportResult | null = null;
  try {
    const page = await loadInsightsData(
      {},
      {
        report: 'payouts',
        range: parsed.range,
      },
    );
    result = page.data as PayoutReportResult;
  } catch {
    result = null;
  }

  const backHref = `/app/insights?${searchStringOf(params)}`;

  if (result === null) {
    return (
      <div className="flex flex-col items-start gap-4">
        <Alert variant="danger">Couldn't load payouts</Alert>
        <Button asChild variant="secondary">
          <Link href={backHref}>Try again</Link>
        </Button>
      </div>
    );
  }

  const groups: PayoutGroupView[] = result.groups.map((group) => ({
    payoutId: group.payoutId,
    label: group.label,
    currency: group.currency,
    grossMinor: group.grossMinor,
    expectedMinor: group.expectedMinor,
    differenceMinor: group.differenceMinor,
    count: group.count,
    status: group.status,
  }));

  return (
    <div className="flex w-full max-w-300 flex-col gap-6">
      <p>
        <Link
          href={backHref}
          className="text-sm text-text-brand underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus"
        >
          Back to insights
        </Link>
      </p>
      <PageHeader
        title="Payouts"
        description="Succeeded payments grouped by payout, checked against the payout record."
      />
      <PayoutsClient
        range={{ fromISO: parsed.range.fromISO, toISO: parsed.range.toISO }}
        timeZone={result.timezone}
        locations={shell.locations}
        loc={parsed.loc}
        searchString={searchStringOf(params)}
        asOfISO={result.asOfISO}
        definition={definitionFor('M29')}
        currency={result.currency}
        groups={groups}
      />
    </div>
  );
}
