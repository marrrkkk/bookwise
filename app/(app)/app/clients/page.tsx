import Link from 'next/link';
import {
  loadBusinessSettingsPageData,
  loadClientsPageData,
} from '@/lib/actions/handlers';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/ui/page-header';
import { can } from '@/lib/domain/tenancy/permissions';
import type { ClientListSort } from '@/lib/domain/clients/list';
import { canAccess } from '@/lib/ui/nav';
import { EmptyState } from '@/components/ui/empty-state';
import { requireTenantContext } from '../guard';
import { ClientsList } from './clients-list';

// Clients list (S10): server page resolves the role (workspace shell
// pattern from the team page — canAccess is the guard, the loader
// honours RLS) and reads ?query/?sort/?cursor through
// loadClientsPageData. A loader failure renders the S10 error panel
// ('Couldn't load clients' + Try again) instead of throwing past
// the shell.

const SORTS: readonly string[] = [
  'name',
  '-last_visit',
  '-lifetime',
  '-created',
  'created',
];

export default async function ClientsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requireTenantContext();
  const role = ctx.role as NonNullable<typeof ctx.role>;

  if (!canAccess(role, 'clients')) {
    return (
      <EmptyState
        title="You don't have access to clients"
        message="Ask an owner if you need a change."
      />
    );
  }

  const queryParams = await searchParams;
  const query = typeof queryParams.query === 'string' ? queryParams.query : '';
  const sortRaw =
    typeof queryParams.sort === 'string' ? queryParams.sort : null;
  const sort: ClientListSort =
    sortRaw && SORTS.includes(sortRaw)
      ? (sortRaw as ClientListSort)
      : '-created';
  const cursor =
    typeof queryParams.cursor === 'string' && queryParams.cursor !== ''
      ? queryParams.cursor
      : undefined;

  const settingsData = await loadBusinessSettingsPageData().catch(() => null);
  const currency = settingsData?.settings?.currency ?? 'USD';

  let data: Awaited<ReturnType<typeof loadClientsPageData>> | null = null;
  try {
    data = await loadClientsPageData(
      {},
      { query: query || undefined, sort, cursor },
    );
  } catch {
    data = null;
  }

  return (
    <div className="flex w-full max-w-300 flex-col gap-6">
      <PageHeader
        title="Clients"
        description="Everyone you have booked, with their visits and spend at a glance."
      />
      {data === null ? (
        <div className="flex flex-col items-start gap-4">
          <Alert variant="danger">Couldn't load clients</Alert>
          <Button asChild variant="secondary">
            <Link href="/app/clients">Try again</Link>
          </Button>
        </div>
      ) : (
        <ClientsList
          initialClients={data.clients}
          initialNextCursor={data.nextCursor}
          query={query}
          sort={sort}
          currency={currency}
          canWrite={can(role, 'client:write')}
        />
      )}
    </div>
  );
}
