'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { ListRow } from '@/components/ui/list-row';
import { Section } from '@/components/ui/section';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import type { ActionResult } from '@/lib/actions/result';
import type { ResourceRecord } from '../../services/catalog-types';

// Resources per location (the ruling home for resource CRUD —
// there is no /app/services/resources route in the inventory):
// rooms/chairs/equipment a service can require, managed under
// each location. Linking to services happens in the service
// editor's Resources tab. Archived resources list muted.

export interface ResourcesManagerProps {
  locations: Array<{ id: string; name: string }>;
  resources: ResourceRecord[];
  createResourceAction: (
    raw: unknown,
  ) => Promise<ActionResult<{ resourceId: string }>>;
  updateResourceAction: (
    raw: unknown,
  ) => Promise<ActionResult<{ resourceId: string }>>;
  archiveResourceAction: (
    raw: unknown,
  ) => Promise<ActionResult<{ resourceId: string }>>;
}

const KIND_LABELS: Record<string, string> = {
  room: 'Room',
  chair: 'Chair',
  equipment: 'Equipment',
  vehicle: 'Vehicle',
  other: 'Other',
};

interface ResourceFormState {
  name: string;
  kind: string;
  description: string;
}

const EMPTY_FORM: ResourceFormState = {
  name: '',
  kind: 'room',
  description: '',
};

export function ResourcesManager({
  locations,
  resources,
  createResourceAction,
  updateResourceAction,
  archiveResourceAction,
}: ResourcesManagerProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editState, setEditState] = useState<ResourceFormState>(EMPTY_FORM);
  const [addingFor, setAddingFor] = useState<string | null>(null);
  const [newState, setNewState] = useState<ResourceFormState>(EMPTY_FORM);
  const [archiving, setArchiving] = useState<ResourceRecord | null>(null);

  function run(action: () => Promise<ActionResult<unknown>>, done: string) {
    setError(null);
    startTransition(async () => {
      const result = await action();
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setNotice(done);
      router.refresh();
    });
  }

  function payload(state: ResourceFormState) {
    return {
      name: state.name.trim(),
      kind: state.kind,
      description:
        state.description.trim() === '' ? null : state.description.trim(),
    };
  }

  function fields(
    state: ResourceFormState,
    onChange: (next: ResourceFormState) => void,
    idPrefix: string,
  ) {
    return (
      <div className="flex flex-col gap-4">
        <Field id={`${idPrefix}-name`} label="Resource name" required>
          <Input
            id={`${idPrefix}-name`}
            type="text"
            placeholder="Treatment room 1"
            value={state.name}
            onChange={(e) => onChange({ ...state, name: e.target.value })}
          />
        </Field>
        <Field id={`${idPrefix}-kind`} label="Kind" required>
          <Select
            id={`${idPrefix}-kind`}
            value={state.kind}
            onChange={(e) => onChange({ ...state, kind: e.target.value })}
          >
            {Object.entries(KIND_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        <Field id={`${idPrefix}-desc`} label="Description (optional)">
          <Textarea
            id={`${idPrefix}-desc`}
            rows={2}
            value={state.description}
            onChange={(e) =>
              onChange({ ...state, description: e.target.value })
            }
          />
        </Field>
      </div>
    );
  }

  const active = resources.filter((r) => !r.archivedAt);
  const archived = resources.filter((r) => r.archivedAt);

  return (
    <div className="flex flex-col gap-8">
      {error ? <Alert variant="danger">{error}</Alert> : null}
      {notice ? <Alert variant="success">{notice}</Alert> : null}

      {locations.map((location) => {
        const here = active.filter((r) => r.locationId === location.id);
        return (
          <Section
            key={location.id}
            heading={`Resources · ${location.name}`}
            description="Rooms, chairs and equipment services at this location can require."
          >
            <div className="overflow-hidden rounded-md border border-border-subtle bg-bg-surface">
              {here.map((resource) => (
                <div key={resource.id} className="flex flex-col">
                  <ListRow
                    primary={resource.name}
                    secondary={
                      resource.description ??
                      KIND_LABELS[resource.kind] ??
                      resource.kind
                    }
                    trailing={KIND_LABELS[resource.kind] ?? resource.kind}
                    chevron={false}
                  />
                  <div className="flex gap-2 px-4 pb-3">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={pending}
                      onClick={() => {
                        if (editingId === resource.id) {
                          setEditingId(null);
                        } else {
                          setEditingId(resource.id);
                          setEditState({
                            name: resource.name,
                            kind: resource.kind,
                            description: resource.description ?? '',
                          });
                        }
                      }}
                    >
                      {editingId === resource.id ? 'Close' : 'Edit'}
                    </Button>
                    <Button
                      type="button"
                      variant="danger-ghost"
                      size="sm"
                      disabled={pending}
                      onClick={() => setArchiving(resource)}
                    >
                      Archive
                    </Button>
                  </div>
                  {editingId === resource.id ? (
                    <div className="border-t border-border-subtle px-4 py-4">
                      {fields(
                        editState,
                        setEditState,
                        `edit-res-${resource.id}`,
                      )}
                      <div className="mt-4">
                        <Button
                          type="button"
                          loading={pending}
                          onClick={() => {
                            setEditingId(null);
                            run(
                              () =>
                                updateResourceAction({
                                  resourceId: resource.id,
                                  ...payload(editState),
                                }),
                              `Resource "${editState.name.trim()}" saved.`,
                            );
                          }}
                        >
                          Save resource
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </div>
              ))}
              {here.length === 0 ? (
                <p className="px-4 py-6 text-sm text-text-secondary">
                  No resources at this location yet.
                </p>
              ) : null}
            </div>

            {addingFor === location.id ? (
              <div className="flex flex-col gap-4 rounded-md border border-border-subtle bg-bg-surface px-4 py-4">
                {fields(newState, setNewState, `new-res-${location.id}`)}
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={pending}
                    onClick={() => setAddingFor(null)}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    loading={pending}
                    onClick={() => {
                      const name = newState.name.trim();
                      setAddingFor(null);
                      setNewState(EMPTY_FORM);
                      run(
                        () =>
                          createResourceAction({
                            locationId: location.id,
                            ...payload({ ...newState, name }),
                          }),
                        `Resource "${name}" added.`,
                      );
                    }}
                  >
                    Add resource
                  </Button>
                </div>
              </div>
            ) : (
              <div>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    setAddingFor(location.id);
                    setNewState(EMPTY_FORM);
                  }}
                >
                  Add a resource
                </Button>
              </div>
            )}
          </Section>
        );
      })}

      {locations.length === 0 ? (
        <p className="text-sm text-text-secondary">
          Add a location first — resources belong to a location.
        </p>
      ) : null}

      {archived.length > 0 ? (
        <details>
          <summary className="cursor-pointer text-sm font-medium text-text-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus">
            Archived resources ({archived.length})
          </summary>
          <div className="mt-2 overflow-hidden rounded-md border border-border-subtle bg-bg-surface">
            {archived.map((resource) => (
              <ListRow
                key={resource.id}
                primary={
                  <span className="text-text-tertiary">{resource.name}</span>
                }
                chevron={false}
              />
            ))}
          </div>
        </details>
      ) : null}

      <ConfirmDialog
        open={archiving !== null}
        onOpenChange={(next) => {
          if (!next) setArchiving(null);
        }}
        title="Archive this resource?"
        description={
          archiving
            ? `${archiving.name} will no longer be available to link to services.`
            : undefined
        }
        confirmLabel="Archive resource"
        cancelLabel="Keep resource"
        variant="danger"
        confirmLoading={pending}
        onConfirm={() => {
          if (archiving) {
            const target = archiving;
            setArchiving(null);
            run(
              () => archiveResourceAction({ resourceId: target.id }),
              `Resource "${target.name}" archived.`,
            );
          }
        }}
      />
    </div>
  );
}
