'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { HoursEditor } from '@/components/onboarding/hours-editor';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { ListRow } from '@/components/ui/list-row';
import { Select } from '@/components/ui/select';
import type { ActionResult } from '@/lib/actions/result';
import type { LocationRecord } from '@/lib/domain/tenancy/locations';
import { EMPTY_WEEK_HOURS } from '@/lib/domain/tenancy/schema';
import type { WeekHours } from '@/lib/domain/tenancy/schema';

// Locations manager: list rows with edit toggles, an add form, and
// delete behind the consequence dialog (§2.6 pattern). The delete
// copy states the appointment count the domain returned (0 until
// appointments exist) — plainly, with no roadmap language.

export interface LocationsManagerProps {
  locations: LocationRecord[];
  timeZones: string[];
  createLocationAction: (
    raw: unknown,
  ) => Promise<ActionResult<{ locationId: string }>>;
  updateLocationAction: (
    raw: unknown,
  ) => Promise<ActionResult<{ locationId: string }>>;
  deleteLocationAction: (
    raw: unknown,
  ) => Promise<ActionResult<{ deleted: true; futureAppointments: number }>>;
}

function nullableOrNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

const DAY_SUMMARY: Array<[keyof WeekHours, string]> = [
  ['mon', 'Mon'],
  ['tue', 'Tue'],
  ['wed', 'Wed'],
  ['thu', 'Thu'],
  ['fri', 'Fri'],
  ['sat', 'Sat'],
  ['sun', 'Sun'],
];

function hoursSummary(hours: WeekHours): string {
  const openDays = DAY_SUMMARY.filter(([day]) => (hours[day]?.length ?? 0) > 0);
  if (openDays.length === 0) {
    return 'No opening hours set';
  }
  return openDays
    .map(([day, label]) => {
      const first = hours[day]?.[0];
      return first ? `${label} ${first[0]}–${first[1]}` : label;
    })
    .join(' · ');
}

interface LocationFormState {
  name: string;
  timezone: string;
  addressLine1: string;
  city: string;
  postalCode: string;
  countryCode: string;
  phone: string;
  hours: WeekHours;
}

function formFrom(
  location: LocationRecord | null,
  timeZones: string[],
): LocationFormState {
  return {
    name: location?.name ?? '',
    timezone:
      location?.timezone ??
      (timeZones.includes('UTC') ? 'UTC' : (timeZones[0] ?? '')),
    addressLine1: location?.addressLine1 ?? '',
    city: location?.city ?? '',
    postalCode: location?.postalCode ?? '',
    countryCode: location?.countryCode ?? '',
    phone: location?.phone ?? '',
    hours: location?.hours ?? { ...EMPTY_WEEK_HOURS },
  };
}

function LocationFields({
  state,
  onChange,
  timeZones,
  idPrefix,
  hoursError,
}: {
  state: LocationFormState;
  onChange: (next: LocationFormState) => void;
  timeZones: string[];
  idPrefix: string;
  hoursError?: string;
}) {
  const set = (patch: Partial<LocationFormState>) =>
    onChange({ ...state, ...patch });
  return (
    <div className="flex flex-col gap-4">
      <Field id={`${idPrefix}-name`} label="Location name" required>
        <Input
          id={`${idPrefix}-name`}
          type="text"
          value={state.name}
          onChange={(e) => set({ name: e.target.value })}
        />
      </Field>
      <Field id={`${idPrefix}-address`} label="Address">
        <Input
          id={`${idPrefix}-address`}
          type="text"
          autoComplete="street-address"
          value={state.addressLine1}
          onChange={(e) => set({ addressLine1: e.target.value })}
        />
      </Field>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Field id={`${idPrefix}-city`} label="City">
          <Input
            id={`${idPrefix}-city`}
            type="text"
            autoComplete="address-level2"
            value={state.city}
            onChange={(e) => set({ city: e.target.value })}
          />
        </Field>
        <Field id={`${idPrefix}-postal`} label="Postal code">
          <Input
            id={`${idPrefix}-postal`}
            type="text"
            autoComplete="postal-code"
            value={state.postalCode}
            onChange={(e) => set({ postalCode: e.target.value })}
          />
        </Field>
        <Field
          id={`${idPrefix}-country`}
          label="Country code"
          helper="Two letters, for example GB."
        >
          <Input
            id={`${idPrefix}-country`}
            type="text"
            autoComplete="country"
            maxLength={2}
            value={state.countryCode}
            onChange={(e) => set({ countryCode: e.target.value })}
          />
        </Field>
      </div>
      <Field id={`${idPrefix}-timezone`} label="Time zone" required>
        <Select
          id={`${idPrefix}-timezone`}
          value={state.timezone}
          onChange={(e) => set({ timezone: e.target.value })}
        >
          {timeZones.map((zone) => (
            <option key={zone} value={zone}>
              {zone}
            </option>
          ))}
        </Select>
      </Field>
      <Field id={`${idPrefix}-phone`} label="Phone">
        <Input
          id={`${idPrefix}-phone`}
          type="tel"
          autoComplete="tel"
          value={state.phone}
          onChange={(e) => set({ phone: e.target.value })}
        />
      </Field>
      <Field
        id={`${idPrefix}-hours`}
        label="Opening hours"
        required
        error={hoursError}
      >
        <HoursEditor
          value={state.hours}
          onChange={(hours) => set({ hours })}
          idPrefix={`${idPrefix}-hours`}
        />
      </Field>
    </div>
  );
}

function payloadFrom(state: LocationFormState) {
  return {
    name: state.name.trim(),
    timezone: state.timezone,
    addressLine1: nullableOrNull(state.addressLine1),
    city: nullableOrNull(state.city),
    postalCode: nullableOrNull(state.postalCode),
    countryCode: state.countryCode.trim()
      ? state.countryCode.trim().toUpperCase()
      : null,
    phone: nullableOrNull(state.phone),
    hours: state.hours,
  };
}

export function LocationsManager({
  locations,
  timeZones,
  createLocationAction,
  updateLocationAction,
  deleteLocationAction,
}: LocationsManagerProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [adding, setAdding] = useState(false);
  const [newState, setNewState] = useState<LocationFormState>(() =>
    formFrom(null, timeZones),
  );
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editStates, setEditStates] = useState<
    Record<string, LocationFormState>
  >({});
  const [formError, setFormError] = useState<string | null>(null);
  const [hoursError, setHoursError] = useState<string | undefined>(undefined);
  const [notice, setNotice] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  function editStateFor(location: LocationRecord): LocationFormState {
    return editStates[location.id] ?? formFrom(location, timeZones);
  }

  function saveNew() {
    setFormError(null);
    setHoursError(undefined);
    startTransition(async () => {
      const result = await createLocationAction(payloadFrom(newState));
      if (!result.ok) {
        if (result.fieldErrors?.hours) setHoursError(result.fieldErrors.hours);
        setFormError(result.message);
        return;
      }
      setNotice('Location added.');
      setAdding(false);
      setNewState(formFrom(null, timeZones));
      router.refresh();
    });
  }

  function saveEdit(location: LocationRecord) {
    setFormError(null);
    setHoursError(undefined);
    const state = editStateFor(location);
    startTransition(async () => {
      const result = await updateLocationAction({
        ...payloadFrom(state),
        locationId: location.id,
      });
      if (!result.ok) {
        if (result.fieldErrors?.hours) setHoursError(result.fieldErrors.hours);
        setFormError(result.message);
        return;
      }
      setNotice(`${location.name} updated.`);
      setEditingId(null);
      router.refresh();
    });
  }

  function doDelete(locationId: string) {
    setFormError(null);
    startTransition(async () => {
      const result = await deleteLocationAction({ locationId });
      if (!result.ok) {
        setFormError(result.message);
        return;
      }
      setNotice(
        `Location deleted. It had ${result.data.futureAppointments} future appointments.`,
      );
      router.refresh();
    });
  }

  const deleting = locations.find((l) => l.id === deletingId) ?? null;

  return (
    <div className="flex flex-col gap-6">
      {formError ? <Alert variant="danger">{formError}</Alert> : null}
      {notice ? <Alert variant="success">{notice}</Alert> : null}

      <div className="overflow-hidden rounded-md border border-border-subtle bg-bg-surface">
        {locations.map((location) => (
          <div key={location.id} className="flex flex-col">
            <ListRow
              primary={location.name}
              secondary={`${hoursSummary(location.hours)} · ${location.timezone}${location.addressLine1 ? ` · ${location.addressLine1}` : ''}`}
              chevron={false}
            />
            <div className="flex gap-2 px-4 pb-3">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() =>
                  setEditingId(editingId === location.id ? null : location.id)
                }
              >
                {editingId === location.id ? 'Close' : 'Edit'}
              </Button>
              <Button
                type="button"
                variant="danger-ghost"
                size="sm"
                onClick={() => setDeletingId(location.id)}
              >
                Delete
              </Button>
            </div>
            {editingId === location.id ? (
              <div className="border-t border-border-subtle px-4 py-4">
                <LocationFields
                  state={editStateFor(location)}
                  onChange={(next) =>
                    setEditStates((current) => ({
                      ...current,
                      [location.id]: next,
                    }))
                  }
                  timeZones={timeZones}
                  idPrefix={`edit-${location.id}`}
                  hoursError={hoursError}
                />
                <div className="mt-4">
                  <Button
                    type="button"
                    loading={pending}
                    onClick={() => saveEdit(location)}
                  >
                    Save location
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        ))}
        {locations.length === 0 ? (
          <p className="px-4 py-6 text-sm text-text-secondary">
            No locations yet. Add your first location below.
          </p>
        ) : null}
      </div>

      {adding ? (
        <div className="flex flex-col gap-4 rounded-md border border-border-subtle bg-bg-surface px-4 py-4">
          <LocationFields
            state={newState}
            onChange={setNewState}
            timeZones={timeZones}
            idPrefix="new-location"
            hoursError={hoursError}
          />
          <div className="flex gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={pending}
              onClick={() => setAdding(false)}
            >
              Cancel
            </Button>
            <Button type="button" loading={pending} onClick={saveNew}>
              Add location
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
            Add a location
          </Button>
        </div>
      )}

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(next) => {
          if (!next) setDeletingId(null);
        }}
        title="Delete this location?"
        description={
          deleting
            ? `${deleting.name} will be removed. This can't be undone.`
            : undefined
        }
        confirmLabel="Delete location"
        cancelLabel="Keep location"
        variant="danger"
        confirmLoading={pending}
        onConfirm={() => {
          if (deleting) {
            doDelete(deleting.id);
            setDeletingId(null);
          }
        }}
      />
    </div>
  );
}
