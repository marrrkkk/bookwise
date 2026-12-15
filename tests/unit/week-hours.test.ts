import { describe, expect, it } from 'vitest';
import { validateWeekHours } from '../../lib/domain/tenancy/locations';
import { EMPTY_WEEK_HOURS } from '../../lib/domain/tenancy/schema';

describe('validateWeekHours', () => {
  it('accepts a normal week and sorts ranges', () => {
    const result = validateWeekHours({
      mon: [
        ['13:00', '17:00'],
        ['09:00', '12:00'],
      ],
      tue: [['09:00', '17:00']],
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.hours.mon).toEqual([
        ['09:00', '12:00'],
        ['13:00', '17:00'],
      ]);
    }
  });

  it('empty/undefined is valid (closed all week)', () => {
    expect(validateWeekHours({})).toEqual({
      ok: true,
      hours: { ...EMPTY_WEEK_HOURS },
    });
    expect(validateWeekHours(undefined)).toEqual({
      ok: true,
      hours: { ...EMPTY_WEEK_HOURS },
    });
  });

  it('rejects end <= start naming the day', () => {
    const result = validateWeekHours({ wed: [['17:00', '09:00']] });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain('Wednesday');
  });

  it('rejects overlapping ranges within a day', () => {
    const result = validateWeekHours({
      mon: [
        ['09:00', '13:00'],
        ['12:00', '17:00'],
      ],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toMatch(/overlap.*Monday/);
  });

  it('allows adjacent ranges', () => {
    expect(
      validateWeekHours({
        mon: [
          ['09:00', '12:00'],
          ['12:00', '17:00'],
        ],
      }).ok,
    ).toBe(true);
  });

  it('rejects malformed times and unknown days', () => {
    expect(validateWeekHours({ mon: [['9am', '17:00']] }).ok).toBe(false);
    expect(validateWeekHours({ mon: [['25:00', '26:00']] }).ok).toBe(false);
    expect(validateWeekHours({ funday: [['09:00', '17:00']] }).ok).toBe(false);
    expect(validateWeekHours('nope').ok).toBe(false);
  });
});
