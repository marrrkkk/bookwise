import type { ReactNode } from 'react';
import { SettingsLayout } from '@/components/ui/settings-nav';
import { can } from '@/lib/domain/tenancy/permissions';
import { resolvePageContext } from '../guard';
import { SettingsNavClient } from './settings-nav-client';

// Settings segment: nested nav (220px) + 720px content column via
// SettingsLayout. Own-account roles (staff/front_desk/readonly per
// inventory §3.1) and tenantless users see only Account; each
// settings page re-guards its own surface (business/locations
// require a tenant + settings:read visibility).

export default async function SettingsSegmentLayout({
  children,
}: {
  children: ReactNode;
}) {
  const ctx = await resolvePageContext();
  const fullSettings = ctx.role === 'owner' || ctx.role === 'manager';
  // Notifications (Phase 8): visible to any settings:read holder
  // (owner/manager/readonly) even where the rest of the tenant
  // settings stay owner/manager-only.
  const notificationsItem =
    ctx.role !== null && can(ctx.role, 'settings:read')
      ? [{ label: 'Notifications', href: '/app/settings/notifications' }]
      : [];
  // Policies (Phase 8 S14): same settings:read visibility as
  // Notifications; writes live in the page (settings:write).
  const policiesItem =
    ctx.role !== null && can(ctx.role, 'settings:read')
      ? [{ label: 'Policies', href: '/app/settings/policies' }]
      : [];
  // Calendar integrations (Phase 8): anyone who may manage a
  // connection (own calendar or all) sees the entry.
  const integrationsItem =
    ctx.role !== null &&
    (can(ctx.role, 'availability:write:own') ||
      can(ctx.role, 'availability:write:all'))
      ? [{ label: 'Integrations', href: '/app/settings/integrations' }]
      : [];
  // Payments (Phase 9 S16): owner-only (settings:payments), matching
  // the page guard and the handler cores.
  const paymentsItem =
    ctx.role !== null && can(ctx.role, 'settings:payments')
      ? [{ label: 'Payments', href: '/app/settings/payments' }]
      : [];
  const items = fullSettings
    ? [
        { label: 'Business', href: '/app/settings/business' },
        { label: 'Locations', href: '/app/settings/locations' },
        { label: 'Booking', href: '/app/settings/booking' },
        { label: 'Team roles', href: '/app/settings/team/roles' },
        { label: 'Forms', href: '/app/settings/forms' },
        ...policiesItem,
        ...notificationsItem,
        ...integrationsItem,
        ...paymentsItem,
        { label: 'Account', href: '/app/settings/account' },
      ]
    : [
        ...policiesItem,
        ...notificationsItem,
        ...integrationsItem,
        ...paymentsItem,
        { label: 'Account', href: '/app/settings/account' },
      ];

  return (
    <SettingsLayout nav={<SettingsNavClient items={items} />}>
      {children}
    </SettingsLayout>
  );
}
