'use client';

import { Field } from '@/components/ui/field';
import { Select } from '@/components/ui/select';

export interface LocationOption {
  id: string;
  name: string;
}

export interface LocationSelectProps {
  locations: LocationOption[];
  /** Selected location id, or null for all locations. */
  value: string | null;
  onChange: (locationId: string | null) => void;
}

// Location filter for the report screens (?loc= URL param). "All
// locations" is the empty value; the loaders treat null as unfiltered.
export function LocationSelect({
  locations,
  value,
  onChange,
}: LocationSelectProps) {
  return (
    <Field id="report-location" label="Location">
      <Select
        aria-label="Location"
        value={value ?? ''}
        onChange={(event) => onChange(event.target.value || null)}
      >
        <option value="">All locations</option>
        {locations.map((location) => (
          <option key={location.id} value={location.id}>
            {location.name}
          </option>
        ))}
      </Select>
    </Field>
  );
}
