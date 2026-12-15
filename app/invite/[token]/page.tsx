import Link from 'next/link';
import { sql } from 'drizzle-orm';
import { acceptInvitationAction } from '@/lib/actions/auth';
import { withPrivileged } from '@/lib/db/privileged';
import { findInvitationByToken } from '@/lib/domain/tenancy/acceptInvitation';
import { Alert } from '@/components/ui/alert';
import { InviteAcceptForm } from './form';

// Invitation acceptance (Ruling 9): the token is checked with a
// privileged read before any account exists — one of the two
// sanctioned page-level privileged reads (eslint carve-out +
// lib/db/privileged.ts use 6). findInvitationByToken deliberately
// cannot distinguish invalid / expired / already-accepted, so all
// three render the same honest state below.
export default async function InvitePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;

  const invitation = await withPrivileged(async ({ db }) => {
    const found = await findInvitationByToken(db, token);
    if (!found) {
      return null;
    }
    const tenants = (await db.execute(sql`
      select name from public.tenants where id = ${found.tenantId}
    `)) as unknown as Array<{ name: string }>;
    return { ...found, tenantName: tenants[0]?.name ?? null };
  });

  return (
    <div className="grid min-h-dvh place-items-center bg-bg-canvas p-4">
      <article className="w-full max-w-100 rounded-lg border border-border-subtle bg-bg-surface p-6 shadow-sm">
        {invitation ? (
          <InviteAcceptForm
            token={token}
            email={invitation.email}
            role={invitation.role}
            tenantName={invitation.tenantName}
            acceptInvitationAction={acceptInvitationAction}
          />
        ) : (
          <div>
            <h1 className="text-2xl font-semibold text-text-primary">
              Invitation unavailable
            </h1>
            <Alert variant="danger" className="mt-4">
              This invitation link is invalid or has expired, or it has
              already been accepted.
            </Alert>
            <div className="mt-6 flex flex-col gap-2 text-sm text-text-secondary">
              <p>
                Ask the person who invited you to send a new invitation.
              </p>
              <p>
                Already joined this workspace?{' '}
                <Link
                  href="/login"
                  className="rounded-sm text-text-brand underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus"
                >
                  Sign in
                </Link>
              </p>
            </div>
          </div>
        )}
      </article>
    </div>
  );
}
