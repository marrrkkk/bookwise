import type { Tx } from '@/lib/domain/tenancy/context';
import { getDirectDb } from './client';

// PRIVILEGED bootstrap path — bypasses RLS by design (direct superuser
// locally / service_role direct hosted). Sanctioned uses ONLY —
// the complete list; do not widen it without a reviewer ruling, a
// lint carve-out change, and an update to this comment in the same
// commit:
//   1. Tenant creation (tenants has no INSERT policy): handler core
//      in lib/actions/handlers.ts behind lib/actions/tenancy.ts.
//   2. Invitation-token lookup + acceptance: handler core in
//      lib/actions/handlers.ts behind lib/actions/auth.ts (the
//      invitee has no tenant session yet).
//   3. Membership resolution for session, by verified user id, before
//      any tenant is known: lib/auth/memberships.ts (P6).
//   4. Self-profile update: fields allow-listed by strict zod,
//      member id + tenant pinned — the members UPDATE policy
//      requires team:write, so staff self-service has no withTenant
//      path (handler core behind lib/actions/auth.ts; Phase 3
//      policy revisit).
//   5. Reference-data reads for the create-workspace form
//      (time_zones/currencies lists): a signed-in user with no
//      tenant yet has no withTenant context — app/(app)/app/page.tsx
//      only, via lib/domain/tenancy/referenceData.ts (P8).
//   6. Invitation pre-check read on the accept page (same token
//      lookup as use 2, before any account exists):
//      app/invite/[token]/page.tsx only (P8).
//   7. Public booking by slug + manage-token paths (Phase 5): no
//      member session exists, so handler cores in
//      lib/actions/booking-handlers.ts run tenant-pinned queries on
//      this executor with the slug-/token-derived tenant id in every
//      statement (guest actor). Tenant creation/invitation uses
//      above stay in handlers.ts; this use is booking-only.
//   8. Job runner / outbox dispatcher / cron enqueue (Phase 8 P3):
//      lib/jobs + app/api/webhooks/jobs/route.ts. jobs/outbox_events
//      are cross-tenant queues (0036), so claiming, handler
//      transactions and dispatch stamps run here with tenant_id
//      pinned from the job/outbox row in every statement (global
//      sweep jobs carry tenant_id null; their handlers pin per-row
//      tenants from the rows they touch). Member INSERTs ride the
//      caller's withTenant transaction under 0038 instead.
//   9. Calendar-sync member mutations + OAuth connect/disconnect
//      (Phase 8 P5): calendar_connections RLS is
//      availability:write:all (0034), so staff-own paths cannot ride
//      withTenant; handler cores and the /api/integrations routes
//      run tenant-pinned here (tenant from the verified session,
//      own-or-all asserted) — the updateProfileHandler pattern.
//      Webhook token lookups (/api/webhooks/*calendar*) ride it too,
//      pinned by the channel_id / clientState match.
//   10. /me client portal claim + appointment writes (Phase 8 P6):
//      magic-link claim by verified email (lib/domain/me/portal.ts)
//      and session-ownership-checked cancel/reschedule, where the
//      ownership assert (appointment.client_id in the user's linked
//      clients) runs inside the same transaction before any domain
//      write. Portal reads ride withTenant client-actor instead.
//   11. Stripe webhook ingestion (Phase 9 M7): signature-verified
//      events resolve tenant from connected-account/session/payment
//      rows (never from payload claims alone) and apply on this
//      executor — app/api/webhooks/stripe/route.ts only.
// Never for ordinary tenant-scoped reads/writes — those go through
// withTenant (uses 7-8 above are the pinned exceptions).
// Keep call sites greppable: `grep -r withPrivileged lib`.
export interface PrivilegedContext {
  db: Tx;
}

export async function withPrivileged<T>(
  fn: (ctx: PrivilegedContext) => Promise<T>,
): Promise<T> {
  return getDirectDb().transaction(async (tx) => fn({ db: tx }));
}
