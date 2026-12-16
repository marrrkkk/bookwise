import { EmptyState } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
import {
  sendTestNotificationAction,
  setSmsEnabledAction,
  updateTemplateAction,
} from '@/lib/actions/notifications';
import { loadNotificationsData } from '@/lib/actions/handlers';
import { can } from '@/lib/domain/tenancy/permissions';
import { requireTenantContext } from '../../guard';
import { NotificationsMatrix } from './notifications-matrix';

// Notifications settings (07 §5): template matrix, SMS gate + cost,
// quiet hours, test send, delivery log. Visible to settings:read;
// writes need settings:write (readonly sees the screen disabled).

export default async function NotificationsSettingsPage() {
  const ctx = await requireTenantContext();
  const role = ctx.role as NonNullable<typeof ctx.role>;

  if (!can(role, 'settings:read')) {
    return (
      <EmptyState
        title="Only owners and managers can view notification settings"
        message="Your account settings are under Settings → Account."
      />
    );
  }

  const data = await loadNotificationsData();

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Notifications"
        description="Booking emails and texts: what is sent, when, and whether it arrived."
      />
      <NotificationsMatrix
        templates={data.templates}
        tenant={data.tenant}
        deliveries={data.deliveries}
        canWrite={can(role, 'settings:write')}
        updateTemplateAction={updateTemplateAction}
        setSmsEnabledAction={setSmsEnabledAction}
        sendTestNotificationAction={sendTestNotificationAction}
      />
    </div>
  );
}
