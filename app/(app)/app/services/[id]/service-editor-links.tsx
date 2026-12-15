'use client';

import type { UseFormReturn } from 'react-hook-form';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { Avatar, type AvatarColor } from '@/components/ui/avatar';
import { Checkbox } from '@/components/ui/checkbox';
import { Field } from '@/components/ui/field';
import { IconButton } from '@/components/ui/icon-button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { formatDuration } from '@/lib/format/duration';
import { formatMoney } from '@/lib/format/money';
import type {
  AddonRecord,
  LocationOption,
  ResourceRecord,
  StaffOption,
} from '../catalog-types';
import type { ServiceEditorValues } from './service-editor-schema';

// Staff / Resources / Add-ons panels: the linking tabs of the
// service editor. All rows render from the RHF arrays (one form
// save persists basics plus links via the set* actions). Staff
// overrides start blank (= use the service's duration/price).

export interface LinksPanelsProps {
  form: UseFormReturn<ServiceEditorValues>;
  readOnly: boolean;
  staff: StaffOption[];
  resources: ResourceRecord[];
  locations: LocationOption[];
  addons: AddonRecord[];
  currency: string;
  serviceDurationMinutes: number;
  servicePriceMajor: string;
}

export function StaffPanel(props: LinksPanelsProps) {
  const { form, readOnly, staff, currency, serviceDurationMinutes, servicePriceMajor } = props;
  const { watch, setValue, formState: { errors } } = form;
  const rows = watch('staff');
  void errors;

  if (staff.length === 0) {
    return (
      <p className="text-sm text-text-secondary">
        No bookable staff yet. Anyone with a staff profile appears
        here so you can assign them to this service.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {rows.map((row, index) => {
        const person = staff[index];
        if (!person) {
          return null;
        }
        return (
          <div
            key={row.staffProfileId}
            className="flex flex-col gap-3 rounded-md border border-border-subtle px-4 py-3"
          >
            <div className="flex items-center gap-3">
              <Avatar
                name={person.displayName}
                color={
                  (person.color ?? undefined) as AvatarColor | undefined
                }
                size={32}
              />
              <Checkbox
                id={`svc-staff-${row.staffProfileId}`}
                label={person.displayName}
                checked={row.assigned}
                disabled={readOnly}
                onCheckedChange={(checked) => {
                  const next = [...rows];
                  next[index] = {
                    ...row,
                    assigned: checked === true,
                    isAvailable: checked === true ? row.isAvailable : true,
                  };
                  setValue('staff', next, { shouldDirty: true });
                }}
              />
            </div>
            {row.assigned ? (
              <div className="flex flex-col gap-3 pl-11">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Field
                    id={`svc-staff-dur-${row.staffProfileId}`}
                    label="Duration override (optional)"
                    helper={`Blank uses ${serviceDurationMinutes} minutes.`}
                    error={errors.staff?.[index]?.durationMinutes?.message}
                  >
                    <Input
                      id={`svc-staff-dur-${row.staffProfileId}`}
                      type="number"
                      min={5}
                      max={1440}
                      inputMode="numeric"
                      disabled={readOnly}
                      value={row.durationMinutes}
                      onChange={(event) => {
                        const next = [...rows];
                        next[index] = {
                          ...row,
                          durationMinutes: event.target.value,
                        };
                        setValue('staff', next, { shouldDirty: true });
                      }}
                    />
                  </Field>
                  <Field
                    id={`svc-staff-price-${row.staffProfileId}`}
                    label={`Price override (${currency}, optional)`}
                    helper={`Blank uses ${servicePriceMajor}.`}
                    error={errors.staff?.[index]?.priceMajor?.message}
                  >
                    <Input
                      id={`svc-staff-price-${row.staffProfileId}`}
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      disabled={readOnly}
                      value={row.priceMajor}
                      onChange={(event) => {
                        const next = [...rows];
                        next[index] = {
                          ...row,
                          priceMajor: event.target.value,
                        };
                        setValue('staff', next, { shouldDirty: true });
                      }}
                    />
                  </Field>
                </div>
                <Switch
                  id={`svc-staff-avail-${row.staffProfileId}`}
                  label="Available for booking"
                  checked={row.isAvailable}
                  disabled={readOnly}
                  onCheckedChange={(checked) => {
                    const next = [...rows];
                    next[index] = {
                      ...row,
                      isAvailable: checked === true,
                    };
                    setValue('staff', next, { shouldDirty: true });
                  }}
                />
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

export function ResourcesPanel(props: LinksPanelsProps) {
  const { form, readOnly, resources, locations } = props;
  const { watch, setValue } = form;
  const rows = watch('resources');
  const rowByResource = new Map(rows.map((r) => [r.resourceId, r]));
  const indexByResource = new Map(rows.map((r, i) => [r.resourceId, i]));
  const locationName = (id: string) =>
    locations.find((l) => l.id === id)?.name ?? 'Location';

  const grouped = new Map<string, ResourceRecord[]>();
  for (const resource of resources.filter((r) => !r.archivedAt)) {
    const list = grouped.get(resource.locationId) ?? [];
    list.push(resource);
    grouped.set(resource.locationId, list);
  }

  if (resources.filter((r) => !r.archivedAt).length === 0) {
    return (
      <p className="text-sm text-text-secondary">
        No resources exist yet. Add rooms, chairs or equipment under
        Settings → Locations, then link them here.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {[...grouped.entries()].map(([locationId, items]) => (
        <div key={locationId} className="flex flex-col gap-2">
          <h3 className="text-base font-semibold text-text-primary">
            {locationName(locationId)}
          </h3>
          <div className="flex flex-col gap-3">
            {items.map((resource) => {
              const row = rowByResource.get(resource.id);
              const index = indexByResource.get(resource.id) ?? -1;
              if (!row || index < 0) {
                return null;
              }
              return (
                <div
                  key={resource.id}
                  className="flex flex-wrap items-end gap-3 rounded-md border border-border-subtle px-4 py-3"
                >
                  <Checkbox
                    id={`svc-res-${resource.id}`}
                    label={resource.name}
                    description={resource.kind}
                    checked={row.linked}
                    disabled={readOnly}
                    onCheckedChange={(checked) => {
                      const next = [...rows];
                      next[index] = { ...row, linked: checked === true };
                      setValue('resources', next, { shouldDirty: true });
                    }}
                  />
                  {row.linked ? (
                    <Field
                      id={`svc-res-req-${resource.id}`}
                      label="Requirement"
                      className="min-w-40"
                    >
                      <Select
                        id={`svc-res-req-${resource.id}`}
                        disabled={readOnly}
                        value={row.requirement}
                        onChange={(event) => {
                          const next = [...rows];
                          next[index] = {
                            ...row,
                            requirement: event.target.value as
                              | 'required'
                              | 'optional',
                          };
                          setValue('resources', next, { shouldDirty: true });
                        }}
                      >
                        <option value="required">Required</option>
                        <option value="optional">Optional</option>
                      </Select>
                    </Field>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

export function AddonsPanel(props: LinksPanelsProps) {
  const { form, readOnly, addons, currency } = props;
  const { watch, setValue } = form;
  const rows = watch('addons');
  const addonById = new Map(addons.map((a) => [a.id, a]));

  if (addons.length === 0) {
    return (
      <p className="text-sm text-text-secondary">
        No add-ons exist yet. Create them under Services → Add-ons,
        then link the ones clients can add to this service.
      </p>
    );
  }

  function move(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= rows.length) {
      return;
    }
    const next = [...rows];
    const [moved] = next.splice(index, 1);
    if (!moved) {
      return;
    }
    next.splice(target, 0, moved);
    setValue('addons', next, { shouldDirty: true });
  }

  return (
    <div className="flex flex-col gap-2">
      {rows.map((row, index) => {
        const addon = addonById.get(row.addonId);
        if (!addon) {
          return null;
        }
        return (
          <div
            key={row.addonId}
            className="flex items-center gap-2 rounded-md border border-border-subtle px-4 py-3"
          >
            <Checkbox
              id={`svc-addon-${row.addonId}`}
              label={addon.name}
              description={`${formatDuration(addon.durationMinutes)} · ${formatMoney(addon.priceMinorUnits, currency)}`}
              checked={row.linked}
              disabled={readOnly}
              onCheckedChange={(checked) => {
                const next = [...rows];
                next[index] = { ...row, linked: checked === true };
                setValue('addons', next, { shouldDirty: true });
              }}
            />
            {readOnly ? null : (
              <span className="ml-auto flex shrink-0 items-center gap-1">
                <IconButton
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={`Move ${addon.name} up`}
                  disabled={index === 0}
                  onClick={() => move(index, -1)}
                >
                  <ArrowUp aria-hidden="true" size={16} strokeWidth={1.75} />
                </IconButton>
                <IconButton
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={`Move ${addon.name} down`}
                  disabled={index === rows.length - 1}
                  onClick={() => move(index, 1)}
                >
                  <ArrowDown aria-hidden="true" size={16} strokeWidth={1.75} />
                </IconButton>
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}
