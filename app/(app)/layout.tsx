import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { signOutAction } from '@/lib/actions/auth';
import { loadShellData } from '@/lib/actions/handlers';
import { UnauthenticatedError } from '@/lib/domain/tenancy/errors';
import { availableDestinations } from '@/lib/ui/nav';
import { WorkspaceShell } from './shell';

// Workspace segment layout (Phase 3 shell): guard (defence in
// depth — the proxy already redirects unauthenticated /app/* to
// /login?next=…), then the real shell (sidebar/rail, top bar,
// bottom tabs, account menu, single live region) composed by the
// client island in ./shell.tsx. A signed-in user with NO tenant yet
// passes with a user-only shell (no destinations): onboarding step
// 1 creates the tenant, and account settings stay reachable.
// Page-level guards in app/(app)/app/** redirect tenantless users
// away from tenant surfaces.

export default async function AppLayout({ children }: { children: ReactNode }) {
  let shell;
  try {
    shell = await loadShellData();
  } catch (error) {
    if (error instanceof UnauthenticatedError) {
      redirect('/login?next=/app');
    }
    throw error;
  }

  const destinations = shell.role ? availableDestinations(shell.role) : [];

  return (
    <WorkspaceShell
      role={shell.role}
      destinations={destinations}
      displayName={shell.displayName}
      email={shell.email}
      tenantName={shell.tenantName}
      signOutAction={signOutAction}
    >
      {children}
    </WorkspaceShell>
  );
}
