'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { disconnectCalendarAction } from '@/lib/actions/sync';

// Integrations client (08 §5): one block per staff member you may
// manage (own or all, decided server-side). Connect links start the
// OAuth routes with the direction fixed at connect time; disconnect
// revokes the connection and removes its imported busy blocks.

export interface IntegrationStaff {
  id: string;
  name: string;
  isOwn: boolean;
}

export interface IntegrationConnection {
  id: string;
  staffProfileId: string;
  provider: string;
  externalCalendarId: string;
  accountEmail: string | null;
  direction: string;
  lastSyncedAt: string | null;
  isDegraded: boolean;
  connectedAt: string;
}

export interface IntegrationsClientProps {
  staff: readonly IntegrationStaff[];
  connections: readonly IntegrationConnection[];
}

const DIRECTION_LABELS: Record<string, string> = {
  import: 'Import busy times only',
  export: 'Send bookings to calendar only',
  two_way: 'Two-way sync',
};

const PROVIDER_LABELS: Record<string, string> = {
  google: 'Google Calendar',
  microsoft: 'Microsoft 365',
};

function syncedLabel(iso: string | null): string {
  if (!iso) {
    return 'Not synced yet';
  }
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(iso));
}

export function IntegrationsClient(props: IntegrationsClientProps) {
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function disconnect(connectionId: string) {
    setBusyId(connectionId);
    setMessage(null);
    try {
      const result = await disconnectCalendarAction({ connectionId });
      if (!result.ok) {
        setMessage(result.message);
        return;
      }
      setMessage('Calendar disconnected. Imported busy times were removed.');
      router.refresh();
    } finally {
      setBusyId(null);
    }
  }

  if (props.staff.length === 0) {
    return (
      <p className="text-sm text-text-secondary">
        No staff profile is linked to your account yet, so there is no
        calendar to connect.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      {message ? (
        <p role="status" className="text-sm text-text-secondary">
          {message}
        </p>
      ) : null}
      {props.staff.map((member) => {
        const memberConnections = props.connections.filter(
          (c) => c.staffProfileId === member.id,
        );
        return (
          <section key={member.id} className="flex flex-col gap-3">
            <h2 className="text-base font-medium text-text-primary">
              {member.name}
              {member.isOwn ? (
                <span className="text-text-secondary"> (you)</span>
              ) : null}
            </h2>
            {memberConnections.length > 0 ? (
              <ul className="flex flex-col gap-2">
                {memberConnections.map((connection) => (
                  <li
                    key={connection.id}
                    className="flex flex-wrap items-center gap-2 rounded-md border border-border-subtle bg-bg-surface px-3 py-2"
                  >
                    <span className="text-sm font-medium text-text-primary">
                      {PROVIDER_LABELS[connection.provider] ??
                        connection.provider}
                    </span>
                    <span className="text-sm text-text-secondary">
                      {connection.accountEmail ??
                        connection.externalCalendarId}
                    </span>
                    <span className="text-sm text-text-secondary">
                      {DIRECTION_LABELS[connection.direction] ??
                        connection.direction}
                    </span>
                    <span className="text-sm text-text-secondary">
                      Last synced {syncedLabel(connection.lastSyncedAt)}
                    </span>
                    {connection.isDegraded ? (
                      <span className="rounded-xs border border-warning-border bg-warning-subtle px-1.5 py-0.5 text-xs font-medium text-warning-text">
                        Sync paused
                      </span>
                    ) : null}
                    <span className="ml-auto">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        loading={busyId === connection.id}
                        disabled={busyId !== null}
                        onClick={() => void disconnect(connection.id)}
                      >
                        Disconnect
                      </Button>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-text-secondary">
                No calendar connected.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button asChild variant="secondary" size="sm">
                <a
                  href={`/api/integrations/calendar/google/connect?staff=${member.id}&direction=two_way`}
                >
                  Connect Google Calendar
                </a>
              </Button>
              <Button asChild variant="secondary" size="sm">
                <a
                  href={`/api/integrations/calendar/microsoft/connect?staff=${member.id}&direction=two_way`}
                >
                  Connect Microsoft 365
                </a>
              </Button>
            </div>
            <p className="text-xs text-text-secondary">
              Two-way sync is the connect-time default: busy times are
              imported and bookings are sent out. Disconnecting removes
              imported busy times and stops both directions.
            </p>
          </section>
        );
      })}
    </div>
  );
}
