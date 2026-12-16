'use client';

import { Temporal } from 'temporal-polyfill';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';

export interface ReportRangeValue {
  fromISO: string;
  toISO: string;
}

export type RangePreset =
  | 'today'
  | '7d'
  | '30d'
  | '90d'
  | 'this-month'
  | 'last-month'
  | 'this-year'
  | 'custom';

const PRESET_OPTIONS: Array<{ value: RangePreset; label: string }> = [
  { value: 'today', label: 'Today' },
  { value: '7d', label: '7 days' },
  { value: '30d', label: '30 days' },
  { value: '90d', label: '90 days' },
  { value: 'this-month', label: 'This month' },
  { value: 'last-month', label: 'Last month' },
  { value: 'this-year', label: 'This year' },
  { value: 'custom', label: 'Custom' },
];

/** Preset range ending today in the tenant timezone (inclusive). */
export function presetRange(
  preset: Exclude<RangePreset, 'custom'>,
  timeZone: string,
): ReportRangeValue {
  const today = Temporal.Now.zonedDateTimeISO(timeZone).toPlainDate();
  switch (preset) {
    case 'today':
      return { fromISO: today.toString(), toISO: today.toString() };
    case '7d':
      return {
        fromISO: today.subtract({ days: 6 }).toString(),
        toISO: today.toString(),
      };
    case '30d':
      return {
        fromISO: today.subtract({ days: 29 }).toString(),
        toISO: today.toString(),
      };
    case '90d':
      return {
        fromISO: today.subtract({ days: 89 }).toString(),
        toISO: today.toString(),
      };
    case 'this-month':
      return {
        fromISO: today.with({ day: 1 }).toString(),
        toISO: today.toString(),
      };
    case 'last-month': {
      const first = today.with({ day: 1 }).subtract({ months: 1 });
      return {
        fromISO: first.toString(),
        toISO: first
          .with({ day: 1 })
          .add({ months: 1 })
          .subtract({ days: 1 })
          .toString(),
      };
    }
    case 'this-year':
      return {
        fromISO: today.with({ month: 1, day: 1 }).toString(),
        toISO: today.toString(),
      };
  }
}

/** True when the span covers more than 2 years (S12 warning trigger). */
export function isLongRange(fromISO: string, toISO: string): boolean {
  try {
    const from = Temporal.PlainDate.from(fromISO);
    const to = Temporal.PlainDate.from(toISO);
    return Temporal.PlainDate.compare(from.add({ years: 2 }), to) < 0;
  } catch {
    return false;
  }
}

function presetForValue(
  value: ReportRangeValue,
  timeZone: string,
): RangePreset {
  const presets = PRESET_OPTIONS.map((option) => option.value).filter(
    (preset): preset is Exclude<RangePreset, 'custom'> => preset !== 'custom',
  );
  for (const preset of presets) {
    const range = presetRange(preset, timeZone);
    if (range.fromISO === value.fromISO && range.toISO === value.toISO) {
      return preset;
    }
  }
  return 'custom';
}

export interface RangePickerProps {
  value: ReportRangeValue;
  timeZone: string;
  onChange: (value: ReportRangeValue) => void;
}

// Range presets + custom dates (S12): today/7/30/90 days, this/last
// month, this year, custom. A custom span over 2 years warns about the
// query cost and the monthly grouping, but Apply still works.
export function RangePicker({ value, timeZone, onChange }: RangePickerProps) {
  const [preset, setPreset] = useState<RangePreset>(() =>
    presetForValue(value, timeZone),
  );
  const [customFrom, setCustomFrom] = useState(value.fromISO);
  const [customTo, setCustomTo] = useState(value.toISO);

  useEffect(() => {
    setPreset(presetForValue(value, timeZone));
    setCustomFrom(value.fromISO);
    setCustomTo(value.toISO);
  }, [value.fromISO, value.toISO, timeZone]);

  const invalidCustom =
    preset === 'custom' &&
    customFrom !== '' &&
    customTo !== '' &&
    customFrom > customTo;
  const longCustom =
    preset === 'custom' &&
    customFrom !== '' &&
    customTo !== '' &&
    !invalidCustom &&
    isLongRange(customFrom, customTo);

  function handlePreset(next: RangePreset) {
    setPreset(next);
    if (next !== 'custom') {
      onChange(presetRange(next, timeZone));
    }
  }

  function applyCustom() {
    if (invalidCustom || customFrom === '' || customTo === '') {
      return;
    }
    onChange({ fromISO: customFrom, toISO: customTo });
  }

  return (
    <div className="flex flex-wrap items-end gap-3">
      <Field id="insights-range-preset-field" label="Range">
        <Select
          data-testid="insights-range-preset"
          aria-label="Range preset"
          value={preset}
          onChange={(event) => handlePreset(event.target.value as RangePreset)}
        >
          {PRESET_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
      </Field>
      {preset === 'custom' ? (
        <>
          <Field id="insights-range-from" label="From">
            <Input
              type="date"
              value={customFrom}
              onChange={(event) => setCustomFrom(event.target.value)}
            />
          </Field>
          <Field id="insights-range-to" label="To">
            <Input
              type="date"
              value={customTo}
              onChange={(event) => setCustomTo(event.target.value)}
            />
          </Field>
          <Button
            variant="secondary"
            size="sm"
            disabled={invalidCustom || customFrom === '' || customTo === ''}
            onClick={applyCustom}
          >
            Apply
          </Button>
        </>
      ) : null}
      {invalidCustom ? (
        <p role="alert" className="w-full text-sm text-text-danger">
          End date must be on or after the start date.
        </p>
      ) : null}
      {longCustom ? (
        <p role="status" className="w-full text-sm text-text-warning">
          This range is over 2 years and may take longer to load. Use monthly
          grouping for ranges this long.
        </p>
      ) : null}
    </div>
  );
}
