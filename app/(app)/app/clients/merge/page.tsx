import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/ui/page-header';
import { can } from '@/lib/domain/tenancy/permissions';
import { canAccess } from '@/lib/ui/nav';
import Link from 'next/link';
import { EmptyState } from '@/components/ui/empty-state';
import { requireTenantContext } from '../../guard';
import { MergeClient } from './merge-client';

// Merge clients route (workflow 06 §2.3): pick two records, compare
// every field side by side, confirm by typing the kept client's
// first name. The irreversible warning lives in the client island;
// the merge core requires client:delete (owner), gated here too.

export default async function MergeClientsPage() {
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

  return (
    <div className="flex w-full max-w-300 flex-col gap-6">
      <PageHeader
        title="Merge clients"
        description="Combine two records for one person. Every field is compared first."
        actions={
          <Button asChild variant="secondary">
            <Link href="/app/clients">Back to clients</Link>
          </Button>
        }
      />
      <MergeClient canDelete={can(role, 'client:delete')} />
    </div>
  );
}
