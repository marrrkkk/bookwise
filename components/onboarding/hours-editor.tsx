'use client';

import { Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import {
  EMPTY_WEEK_HOURS,
  WEEK_DAYS,
  type WeekDay,
  type WeekHours,
} from '@/lib/domain/tenancy/schema';

// Weekly opening-hours editor (07-workflows/05 §1.3): one row per
// day, closed/open per day, multiple ranges per day, a
// same-every-day shortcut and a copy-Monday action. Controlled:
// the parent owns the WeekHours value (submitted as-is; the domain
// validates end>start / overlaps and names the day).

const DAY_LABELS: Record<WeekDay, string> = {
  mon: 'Monday',
  tue: 'Tuesday',
  wed: 'Wednesday',
  thu: 'Thursday',
  fri: 'Friday',
  sat: 'Saturday',
  sun: 'Sunday',
};

export interface HoursEditorProps {
  value: WeekHours;
  onChange: (value: WeekHours) => void;
  /** Field id prefix for labels (unique when several editors share a page). */
  idPrefix?: string;
  disabled?: boolean;
}

function rangesFor(value: WeekHours, day: WeekDay): Array<[string, string]> {
  return value[day] ?? [];
}

function withRanges(
  value: WeekHours,
  day: WeekDay,
  ranges: Array<[string, string]>,
): WeekHours {
  const next: WeekHours = { ...value };
  if (ranges.length === 0) {
    delete next[day];
  } else {
    next[day] = ranges;
  }
  return next;
}

export function HoursEditor({
  value,
  onChange,
  idPrefix = 'hours',
  disabled,
}: HoursEditorProps) {
  const mondayRanges = rangesFor(value, 'mon');
  const sameEveryDay =
    mondayRanges.length > 0 &&
    WEEK_DAYS.every((day) => {
      const ranges = rangesFor(value, day);
      return (
        ranges.length === mondayRanges.length &&
        ranges.every(
          (range, index) =>
            range[0] === mondayRanges[index]?.[0] &&
            range[1] === mondayRanges[index]?.[1],
        )
      );
    });

  function setDayRanges(day: WeekDay, ranges: Array<[string, string]>): void {
    if (sameEveryDay && day === 'mon') {
      const next: WeekHours = { ...EMPTY_WEEK_HOURS };
      for (const each of WEEK_DAYS) {
        if (ranges.length > 0) {
          next[each] = ranges.map((range) => [...range] as [string, string]);
        }
      }
      onChange(next);
      return;
    }
    onChange(withRanges(value, day, ranges));
  }

  function toggleSameEveryDay(checked: boolean): void {
    if (!checked) {
      return;
    }
    const source =
      mondayRanges.length > 0
        ? mondayRanges
        : [['09:00', '17:00'] as [string, string]];
    const next: WeekHours = { ...EMPTY_WEEK_HOURS };
    for (const day of WEEK_DAYS) {
      next[day] = source.map((range) => [...range] as [string, string]);
    }
    onChange(next);
  }

  function copyMondayToAll(): void {
    const next: WeekHours = { ...value };
    for (const day of WEEK_DAYS) {
      if (mondayRanges.length > 0) {
        next[day] = mondayRanges.map((range) => [...range] as [string, string]);
      } else {
        delete next[day];
      }
    }
    onChange(next);
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-4">
        <Checkbox
          id={`${idPrefix}-same-every-day`}
          label="Same hours every day"
          checked={sameEveryDay}
          disabled={disabled}
          onCheckedChange={(checked) => toggleSameEveryDay(checked === true)}
        />
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={disabled}
          onClick={copyMondayToAll}
        >
          Copy Monday to all days
        </Button>
      </div>

      <div className="flex flex-col gap-3">
        {WEEK_DAYS.map((day) => {
          const ranges = rangesFor(value, day);
          const open = ranges.length > 0;
          const dayId = `${idPrefix}-${day}`;
          return (
            <div key={day} className="flex flex-col gap-2">
              <div className="flex items-center gap-3">
                <span className="w-24 text-sm font-medium text-text-primary">
                  {DAY_LABELS[day]}
                </span>
                <Checkbox
                  id={`${dayId}-open`}
                  label={open ? 'Open' : 'Closed'}
                  aria-label={`${DAY_LABELS[day]} open`}
                  checked={open}
                  disabled={disabled}
                  onCheckedChange={(checked) => {
                    if (checked === true) {
                      setDayRanges(day, [['09:00', '17:00']]);
                    } else {
                      setDayRanges(day, []);
                    }
                  }}
                />
                {open ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={disabled}
                    onClick={() =>
                      setDayRanges(day, [
                        ...ranges,
                        ['09:00', '17:00'] as [string, string],
                      ])
                    }
                    icon={<Plus aria-hidden="true" className="h-4 w-4" />}
                  >
                    Add hours
                  </Button>
                ) : null}
              </div>
              {open
                ? ranges.map((range, index) => (
                    <div
                      key={`${dayId}-range-${index}`}
                      className="flex items-center gap-2 pl-27"
                    >
                      <label
                        className="sr-only"
                        htmlFor={`${dayId}-${index}-start`}
                      >
                        {DAY_LABELS[day]} opening time
                      </label>
                      <Input
                        id={`${dayId}-${index}-start`}
                        type="time"
                        value={range[0]}
                        disabled={disabled}
                        onChange={(event) =>
                          setDayRanges(
                            day,
                            ranges.map((current, i) =>
                              i === index
                                ? ([event.target.value, current[1]] as [
                                    string,
                                    string,
                                  ])
                                : current,
                            ),
                          )
                        }
                      />
                      <span aria-hidden="true" className="text-text-secondary">
                        –
                      </span>
                      <label
                        className="sr-only"
                        htmlFor={`${dayId}-${index}-end`}
                      >
                        {DAY_LABELS[day]} closing time
                      </label>
                      <Input
                        id={`${dayId}-${index}-end`}
                        type="time"
                        value={range[1]}
                        disabled={disabled}
                        onChange={(event) =>
                          setDayRanges(
                            day,
                            ranges.map((current, i) =>
                              i === index
                                ? ([current[0], event.target.value] as [
                                    string,
                                    string,
                                  ])
                                : current,
                            ),
                          )
                        }
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={disabled}
                        aria-label={`Remove ${DAY_LABELS[day]} hours ${range[0]} to ${range[1]}`}
                        onClick={() =>
                          setDayRanges(
                            day,
                            ranges.filter((_, i) => i !== index),
                          )
                        }
                        icon={<X aria-hidden="true" className="h-4 w-4" />}
                      >
                        Remove
                      </Button>
                    </div>
                  ))
                : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
