'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition, type DragEvent } from 'react';
import { ChevronDown, ChevronUp, GripVertical, Scissors } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { IconButton } from '@/components/ui/icon-button';
import { ListRow } from '@/components/ui/list-row';
import type { ActionResult } from '@/lib/actions/result';
import { formatDuration } from '@/lib/format/duration';
import { formatMoney } from '@/lib/format/money';
import type {
  CategoryRecord,
  ServiceRecord,
  ServiceVisibility,
} from './catalog-types';

// Services list (inventory /app/services): grouped by category
// (uncategorised last, under "Other services"), ListRow per service
// — Table (6.1) is Phase 6, so rows compose ListRow (3.6) instead.
// Reorder: HTML5 drag on the row wrapper plus up/down icon buttons
// (visible on hover/focus) as the keyboard alternative; either way
// the full active order goes to reorderServicesAction. Readonly
// roles get rows only: no drag, no move/archive buttons (absent
// primary actions, §3.1 rule 2).

export interface ServicesListProps {
  services: ServiceRecord[];
  categories: CategoryRecord[];
  currency: string;
  canWrite: boolean;
  reorderServicesAction: (
    raw: unknown,
  ) => Promise<ActionResult<{ orderedIds: string[] }>>;
  archiveServiceAction: (
    raw: unknown,
  ) => Promise<ActionResult<{ serviceId: string }>>;
  restoreServiceAction: (
    raw: unknown,
  ) => Promise<ActionResult<{ serviceId: string }>>;
}

const COLOR_CLASSES: Record<string, string> = {
  'data-1': 'bg-data-1',
  'data-2': 'bg-data-2',
  'data-3': 'bg-data-3',
  'data-4': 'bg-data-4',
  'data-5': 'bg-data-5',
  'data-6': 'bg-data-6',
  'data-7': 'bg-data-7',
  'data-8': 'bg-data-8',
};

const VISIBILITY_LABELS: Record<
  ServiceVisibility,
  { label: string; tone: 'success' | 'info' | 'neutral' }
> = {
  public: { label: 'Public', tone: 'success' },
  link: { label: 'Link only', tone: 'info' },
  hidden: { label: 'Hidden', tone: 'neutral' },
};

function groupServices(
  services: ServiceRecord[],
  categories: CategoryRecord[],
): Array<{ key: string; heading: string; items: ServiceRecord[] }> {
  const activeCategories = categories.filter((c) => !c.archivedAt);
  const byCategory = new Map<string, ServiceRecord[]>();
  const uncategorised: ServiceRecord[] = [];
  for (const service of services) {
    if (service.categoryId) {
      const list = byCategory.get(service.categoryId) ?? [];
      list.push(service);
      byCategory.set(service.categoryId, list);
    } else {
      uncategorised.push(service);
    }
  }
  const groups = activeCategories
    .map((category) => ({
      key: category.id,
      heading: category.name,
      items: byCategory.get(category.id) ?? [],
    }))
    .filter((group) => group.items.length > 0);
  // Services whose category was archived (or is missing) still list
  // under Other services rather than vanishing.
  const knownIds = new Set(activeCategories.map((c) => c.id));
  for (const service of services) {
    if (service.categoryId && !knownIds.has(service.categoryId)) {
      uncategorised.push(service);
    }
  }
  if (uncategorised.length > 0) {
    groups.push({
      key: 'uncategorised',
      heading: 'Other services',
      items: uncategorised,
    });
  }
  return groups;
}

export function ServicesList({
  services,
  categories,
  currency,
  canWrite,
  reorderServicesAction,
  archiveServiceAction,
  restoreServiceAction,
}: ServicesListProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [archiving, setArchiving] = useState<ServiceRecord | null>(null);
  // Optimistic order while dragging/keyboard-moving; persisted on
  // drop (drag) or immediately (buttons), then cleared on refresh.
  const [localOrder, setLocalOrder] = useState<string[] | null>(null);

  const active = services.filter((s) => !s.archivedAt);
  const archived = services.filter((s) => s.archivedAt);
  const orderedActive = localOrder
    ? [...active].sort(
        (a, b) =>
          Math.max(0, localOrder.indexOf(a.id)) -
          Math.max(0, localOrder.indexOf(b.id)),
      )
    : active;
  const groups = groupServices(orderedActive, categories);

  function persistOrder(nextActive: ServiceRecord[]) {
    setLocalOrder(nextActive.map((s) => s.id));
    setError(null);
    startTransition(async () => {
      const result = await reorderServicesAction({
        orderedIds: nextActive.map((s) => s.id),
      });
      setLocalOrder(null);
      if (!result.ok) {
        setError(result.message);
        router.refresh();
        return;
      }
      setNotice('Service order saved.');
      router.refresh();
    });
  }

  function moveWithin(
    groupItems: ServiceRecord[],
    serviceId: string,
    direction: -1 | 1,
  ): ServiceRecord[] {
    const index = groupItems.findIndex((s) => s.id === serviceId);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= groupItems.length) {
      return groupItems;
    }
    const next = [...groupItems];
    const [moved] = next.splice(index, 1);
    if (!moved) {
      return groupItems;
    }
    next.splice(target, 0, moved);
    return next;
  }

  function flattenedWith(groupKey: string, nextItems: ServiceRecord[]) {
    const flat: ServiceRecord[] = [];
    for (const group of groups) {
      flat.push(...(group.key === groupKey ? nextItems : group.items));
    }
    return flat;
  }

  function handleDragOver(event: DragEvent, groupKey: string, overId: string) {
    if (!draggedId || draggedId === overId) {
      return;
    }
    event.preventDefault();
    const group = groups.find((g) => g.key === groupKey);
    if (!group) {
      return;
    }
    const fromIndex = group.items.findIndex((s) => s.id === draggedId);
    const toIndex = group.items.findIndex((s) => s.id === overId);
    if (fromIndex < 0 || toIndex < 0) {
      return;
    }
    const next = [...group.items];
    const [moved] = next.splice(fromIndex, 1);
    if (!moved) {
      return;
    }
    next.splice(toIndex, 0, moved);
    // Visual only during the drag; persisted once on drag end.
    setLocalOrder(flattenedWith(groupKey, next).map((s) => s.id));
  }

  function archive(serviceId: string) {
    setError(null);
    startTransition(async () => {
      const result = await archiveServiceAction({ serviceId });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setNotice('Service archived.');
      router.refresh();
    });
  }

  function restore(serviceId: string) {
    setError(null);
    startTransition(async () => {
      const result = await restoreServiceAction({ serviceId });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setNotice('Service restored.');
      router.refresh();
    });
  }

  if (services.length === 0) {
    return (
      <EmptyState
        icon={<Scissors aria-hidden="true" className="h-10 w-10" />}
        title="Add your first service"
        message="You'll be bookable as soon as one is published."
        action={
          canWrite ? (
            <Button asChild>
              <a href="/app/services/new">Add a service</a>
            </Button>
          ) : undefined
        }
      />
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {error ? <Alert variant="danger">{error}</Alert> : null}
      {notice ? <Alert variant="success">{notice}</Alert> : null}

      {groups.map((group) => (
        <section key={group.key} className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold text-text-primary">
            {group.heading}
          </h2>
          <div className="overflow-hidden rounded-md border border-border-subtle bg-bg-surface">
            {group.items.map((service, index) => {
              const visibility = VISIBILITY_LABELS[service.visibility];
              return (
                <div
                  key={service.id}
                  className="group flex items-stretch"
                  draggable={canWrite && !pending}
                  onDragStart={() => setDraggedId(service.id)}
                  onDragEnd={() => {
                    setDraggedId(null);
                    if (localOrder) {
                      persistOrder(orderedActive);
                    }
                  }}
                  onDragOver={(event) =>
                    handleDragOver(event, group.key, service.id)
                  }
                >
                  {canWrite ? (
                    <div className="flex shrink-0 items-center gap-0.5 pl-2">
                      <span
                        aria-hidden="true"
                        className="flex items-center text-text-tertiary"
                      >
                        <GripVertical
                          aria-hidden="true"
                          size={16}
                          strokeWidth={1.75}
                          className="h-4 w-4"
                        />
                      </span>
                      <span className="flex flex-col opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-within:opacity-100">
                        <IconButton
                          type="button"
                          variant="ghost"
                          size="sm"
                          aria-label={`Move ${service.name} up`}
                          disabled={pending || index === 0}
                          onClick={() =>
                            persistOrder(
                              flattenedWith(
                                group.key,
                                moveWithin(group.items, service.id, -1),
                              ),
                            )
                          }
                        >
                          <ChevronUp
                            aria-hidden="true"
                            size={16}
                            strokeWidth={1.75}
                          />
                        </IconButton>
                        <IconButton
                          type="button"
                          variant="ghost"
                          size="sm"
                          aria-label={`Move ${service.name} down`}
                          disabled={pending || index === group.items.length - 1}
                          onClick={() =>
                            persistOrder(
                              flattenedWith(
                                group.key,
                                moveWithin(group.items, service.id, 1),
                              ),
                            )
                          }
                        >
                          <ChevronDown
                            aria-hidden="true"
                            size={16}
                            strokeWidth={1.75}
                          />
                        </IconButton>
                      </span>
                    </div>
                  ) : null}
                  <div className="min-w-0 flex-1">
                    <ListRow
                      href={`/app/services/${service.id}`}
                      leading={
                        service.color ? (
                          <span
                            aria-hidden="true"
                            className={`h-6 w-6 shrink-0 rounded-full ${COLOR_CLASSES[service.color] ?? 'bg-bg-subtle'}`}
                          />
                        ) : undefined
                      }
                      primary={service.name}
                      secondary={`${formatDuration(service.durationMinutes)} · ${formatMoney(service.priceMinorUnits, currency)}`}
                      trailing={
                        <>
                          {service.kind === 'class' ? (
                            <Badge tone="brand">Class</Badge>
                          ) : null}
                          <Badge tone={visibility.tone}>
                            {visibility.label}
                          </Badge>
                        </>
                      }
                    />
                  </div>
                  {canWrite ? (
                    <div className="flex shrink-0 items-center pr-2">
                      <Button
                        type="button"
                        variant="danger-ghost"
                        size="sm"
                        disabled={pending}
                        onClick={() => setArchiving(service)}
                      >
                        Archive
                      </Button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </section>
      ))}

      {archived.length > 0 ? (
        <details>
          <summary className="cursor-pointer text-sm font-medium text-text-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus">
            Archived services ({archived.length})
          </summary>
          <div className="mt-2 overflow-hidden rounded-md border border-border-subtle bg-bg-surface">
            {archived.map((service) => (
              <div key={service.id} className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <ListRow
                    primary={
                      <span className="text-text-tertiary">{service.name}</span>
                    }
                    secondary={`${formatDuration(service.durationMinutes)} · ${formatMoney(service.priceMinorUnits, currency)}`}
                    chevron={false}
                  />
                </div>
                {canWrite ? (
                  <div className="shrink-0 pr-2">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={pending}
                      onClick={() => restore(service.id)}
                    >
                      Restore
                    </Button>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </details>
      ) : null}

      <ConfirmDialog
        open={archiving !== null}
        onOpenChange={(next) => {
          if (!next) setArchiving(null);
        }}
        title="Archive this service?"
        description={
          archiving
            ? `${archiving.name} will disappear from your booking page. Bookings already made keep their details. You can restore it from here at any time.`
            : undefined
        }
        confirmLabel="Archive service"
        cancelLabel="Keep service"
        variant="danger"
        confirmLoading={pending}
        onConfirm={() => {
          if (archiving) {
            archive(archiving.id);
            setArchiving(null);
          }
        }}
      />
    </div>
  );
}
