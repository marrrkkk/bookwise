'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { ListRow } from '@/components/ui/list-row';
import type { ActionResult } from '@/lib/actions/result';
import { formatDuration } from '@/lib/format/duration';
import { formatMoney, toMajorString } from '@/lib/format/money';
import type { AddonRecord } from '../catalog-types';

// Add-ons manager (inventory /app/services/addons, compact
// list): inline create/edit (name, duration, price), archive
// behind a confirm. Archived add-ons list muted at the bottom.

export interface AddonsManagerProps {
  addons: AddonRecord[];
  currency: string;
  canWrite: boolean;
  createAddonAction: (
    raw: unknown,
  ) => Promise<ActionResult<{ addonId: string }>>;
  updateAddonAction: (
    raw: unknown,
  ) => Promise<ActionResult<{ addonId: string }>>;
  archiveAddonAction: (
    raw: unknown,
  ) => Promise<ActionResult<{ addonId: string }>>;
}

interface AddonFormState {
  name: string;
  durationMinutes: string;
  priceMajor: string;
}

const EMPTY_FORM: AddonFormState = {
  name: '',
  durationMinutes: '0',
  priceMajor: '0.00',
};

export function AddonsManager({
  addons,
  currency,
  canWrite,
  createAddonAction,
  updateAddonAction,
  archiveAddonAction,
}: AddonsManagerProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editState, setEditState] = useState<AddonFormState>(EMPTY_FORM);
  const [newState, setNewState] = useState<AddonFormState>(EMPTY_FORM);
  const [adding, setAdding] = useState(false);
  const [archiving, setArchiving] = useState<AddonRecord | null>(null);

  const active = addons.filter((a) => !a.archivedAt);
  const archived = addons.filter((a) => a.archivedAt);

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

  function payload(state: AddonFormState) {
    return {
      name: state.name.trim(),
      durationMinutes: Number(state.durationMinutes),
      priceMajor: state.priceMajor.trim(),
    };
  }

  function fields(
    state: AddonFormState,
    onChange: (next: AddonFormState) => void,
    idPrefix: string,
  ) {
    return (
      <div className="flex flex-col gap-4">
        <Field id={`${idPrefix}-name`} label="Add-on name" required>
          <Input
            id={`${idPrefix}-name`}
            type="text"
            value={state.name}
            onChange={(e) => onChange({ ...state, name: e.target.value })}
          />
        </Field>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field
            id={`${idPrefix}-duration`}
            label="Extra time (minutes)"
            helper="Added to the service duration when chosen."
          >
            <Input
              id={`${idPrefix}-duration`}
              type="number"
              min={0}
              max={240}
              inputMode="numeric"
              value={state.durationMinutes}
              onChange={(e) =>
                onChange({ ...state, durationMinutes: e.target.value })
              }
            />
          </Field>
          <Field
            id={`${idPrefix}-price`}
            label={`Price (${currency})`}
            required
          >
            <Input
              id={`${idPrefix}-price`}
              type="text"
              inputMode="decimal"
              autoComplete="off"
              placeholder="15.00"
              value={state.priceMajor}
              onChange={(e) =>
                onChange({ ...state, priceMajor: e.target.value })
              }
            />
          </Field>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {error ? <Alert variant="danger">{error}</Alert> : null}
      {notice ? <Alert variant="success">{notice}</Alert> : null}

      <div className="overflow-hidden rounded-md border border-border-subtle bg-bg-surface">
        {active.map((addon) => (
          <div key={addon.id} className="flex flex-col">
            <ListRow
              primary={addon.name}
              secondary={`${formatDuration(addon.durationMinutes)} · ${formatMoney(addon.priceMinorUnits, currency)}`}
              chevron={false}
            />
            {canWrite ? (
              <div className="flex gap-2 px-4 pb-3">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={pending}
                  onClick={() => {
                    if (editingId === addon.id) {
                      setEditingId(null);
                    } else {
                      setEditingId(addon.id);
                      setEditState({
                        name: addon.name,
                        durationMinutes: String(addon.durationMinutes),
                        priceMajor: toMajorString(
                          addon.priceMinorUnits,
                          currency,
                        ),
                      });
                    }
                  }}
                >
                  {editingId === addon.id ? 'Close' : 'Edit'}
                </Button>
                <Button
                  type="button"
                  variant="danger-ghost"
                  size="sm"
                  disabled={pending}
                  onClick={() => setArchiving(addon)}
                >
                  Archive
                </Button>
              </div>
            ) : null}
            {editingId === addon.id ? (
              <div className="border-t border-border-subtle px-4 py-4">
                {fields(editState, setEditState, `edit-addon-${addon.id}`)}
                <div className="mt-4">
                  <Button
                    type="button"
                    loading={pending}
                    onClick={() => {
                      setEditingId(null);
                      run(
                        () =>
                          updateAddonAction({
                            addonId: addon.id,
                            ...payload(editState),
                          }),
                        `Add-on "${editState.name.trim()}" saved.`,
                      );
                    }}
                  >
                    Save add-on
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        ))}
        {active.length === 0 ? (
          <p className="px-4 py-6 text-sm text-text-secondary">
            No add-ons yet. Add-ons are extras clients can add to a service,
            like a scalp massage.
          </p>
        ) : null}
      </div>

      {archived.length > 0 ? (
        <details>
          <summary className="cursor-pointer text-sm font-medium text-text-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-focus">
            Archived add-ons ({archived.length})
          </summary>
          <div className="mt-2 overflow-hidden rounded-md border border-border-subtle bg-bg-surface">
            {archived.map((addon) => (
              <ListRow
                key={addon.id}
                primary={
                  <span className="text-text-tertiary">{addon.name}</span>
                }
                secondary={`${formatDuration(addon.durationMinutes)} · ${formatMoney(addon.priceMinorUnits, currency)}`}
                chevron={false}
              />
            ))}
          </div>
        </details>
      ) : null}

      {canWrite ? (
        adding ? (
          <div className="flex flex-col gap-4 rounded-md border border-border-subtle bg-bg-surface px-4 py-4">
            {fields(newState, setNewState, 'new-addon')}
            <div className="flex gap-2">
              <Button
                type="button"
                variant="secondary"
                disabled={pending}
                onClick={() => setAdding(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                loading={pending}
                onClick={() => {
                  const name = newState.name.trim();
                  setAdding(false);
                  setNewState(EMPTY_FORM);
                  run(
                    () => createAddonAction(payload({ ...newState, name })),
                    `Add-on "${name}" added.`,
                  );
                }}
              >
                Add add-on
              </Button>
            </div>
          </div>
        ) : (
          <div>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setAdding(true)}
            >
              Add an add-on
            </Button>
          </div>
        )
      ) : null}

      <ConfirmDialog
        open={archiving !== null}
        onOpenChange={(next) => {
          if (!next) setArchiving(null);
        }}
        title="Archive this add-on?"
        description={
          archiving
            ? `${archiving.name} will no longer be offered. Services keep their other add-ons.`
            : undefined
        }
        confirmLabel="Archive add-on"
        cancelLabel="Keep add-on"
        variant="danger"
        confirmLoading={pending}
        onConfirm={() => {
          if (archiving) {
            const target = archiving;
            setArchiving(null);
            run(
              () => archiveAddonAction({ addonId: target.id }),
              `Add-on "${target.name}" archived.`,
            );
          }
        }}
      />
    </div>
  );
}
