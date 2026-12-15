import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { resolveContext } from '@/lib/auth/guards';
import { UnauthenticatedError } from '@/lib/domain/tenancy/errors';

// Workspace layout guard (defence in depth — the proxy already
// redirects unauthenticated /app/* requests to /login?next=…).
// Phase 3 replaces this minimal shell.
export default async function AppLayout({
  children,
}: {
  children: ReactNode;
}) {
  try {
    await resolveContext();
  } catch (error) {
    if (error instanceof UnauthenticatedError) {
      redirect('/login?next=/app');
    }
    throw error;
  }
  return <>{children}</>;
}
