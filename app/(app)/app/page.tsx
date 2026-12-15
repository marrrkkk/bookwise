import { redirect } from 'next/navigation';
import { sql } from 'drizzle-orm';
import { createTenantAction } from '@/lib/actions/tenancy';
import { signOutAction } from '@/lib/actions/auth';
import { resolveContext } from '@/lib/auth/guards';
import { withPrivileged } from '@/lib/db/privileged';
import { withTenant } from '@/lib/db/withTenant';
import { UnauthenticatedError } from '@/lib/domain/tenancy/errors';
import type { SessionContext } from '@/lib/auth/session';
import { listReferenceData } from '@/lib/domain/tenancy/referenceData';
import { Alert } from '@/components/ui/alert';
import { CreateWorkspaceForm } from './create-workspace-form';
import { SignOutButton } from './sign-out-button';

// Minimal guarded workspace placeholder (Phase 3 replaces the shell):
// member -> tenant/role summary via withTenant; signed-in with no
// tenant -> create-workspace form fed by reference data read through
// the sanctioned privileged path (no tenant context exists yet —
// eslint carve-out for this exact file, lib/db/privileged.ts use 5).
export default async function AppHomePage() {
  let ctx: SessionContext;
  try {
    ctx = await resolveContext();
  } catch (error) {
    if (error instanceof UnauthenticatedError) {
      redirect('/login?next=/app');
    }
    throw error;
  }

  if (ctx.tenantId && ctx.memberId) {
    const tenantId = ctx.tenantId;
    const memberId = ctx.memberId;
    const role = ctx.role;
    const summary = await withTenant(
      {
        tenantId,
        memberId,
        role,
        actorType: 'member',
        userId: ctx.userId,
      },
      async (tenantCtx) => {
        const tenants = (await tenantCtx.db.execute(sql`
          select name from public.tenants where id = ${tenantId}
        `)) as unknown as Array<{ name: string }>;
        const members = (await tenantCtx.db.execute(sql`
          select display_name from public.members where id = ${memberId}
        `)) as unknown as Array<{ display_name: string }>;
        return {
          tenantName: tenants[0]?.name ?? 'Your workspace',
          displayName: members[0]?.display_name ?? '',
        };
      },
    );

    return (
      <main className="p-6">
        <div className="flex flex-col items-start gap-3">
          <h1 className="text-3xl font-semibold text-text-primary">
            Signed in to {summary.tenantName}
          </h1>
          <p className="text-base text-text-secondary">
            {summary.displayName}
          </p>
          {role ? (
            <span className="inline-flex items-center rounded-full border border-border-default bg-bg-surface px-2 py-0.5 text-xs font-medium text-text-secondary">
              {role}
            </span>
          ) : null}
        </div>
        <Alert variant="info" className="mt-6">
          Your workspace shell arrives in the next phase. For now,
          signing in and permissions are fully active.
        </Alert>
        <div className="mt-6">
          <SignOutButton signOutAction={signOutAction} />
        </div>
      </main>
    );
  }

  const options = await withPrivileged(({ db }) => listReferenceData(db));

  return (
    <main className="p-6">
      <h1 className="text-3xl font-semibold text-text-primary">
        Create your workspace
      </h1>
      <p className="mt-1 text-base text-text-secondary">
        Tell Bookwise about your business. You can change all of this
        later in settings.
      </p>
      <CreateWorkspaceForm
        timeZones={options.timeZones}
        currencies={options.currencies}
        createTenantAction={createTenantAction}
      />
      <div className="mt-6">
        <SignOutButton signOutAction={signOutAction} />
      </div>
    </main>
  );
}
