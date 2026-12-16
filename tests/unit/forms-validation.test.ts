// Per-type intake answer validation (workflow 06 §3.1, Phase 7 F3):
// pure validateAnswers/validateAndNormalizeAnswers matrix — required,
// ranges, options, consent, pattern, unknown fields. No DB.
import { describe, expect, it } from 'vitest';
import type {
  FormFieldRecord,
  FormFieldType,
} from '../../lib/domain/forms/forms';
import {
  validateAndNormalizeAnswers,
  validateAnswers,
} from '../../lib/domain/forms/submissions';

let counter = 0;

function field(
  partial: Partial<FormFieldRecord> & { type: FormFieldType },
): FormFieldRecord {
  counter += 1;
  return {
    id: `field-${counter}`,
    label: 'Field',
    helpText: null,
    placeholder: null,
    isRequired: false,
    isSensitive: false,
    options: [],
    validation: null,
    position: 0,
    ...partial,
  };
}

const selectField = (overrides: Partial<FormFieldRecord> = {}) =>
  field({
    type: 'select',
    options: [
      { value: 'friend', label: 'Friend' },
      { value: 'search', label: 'Search' },
    ],
    ...overrides,
  });

describe('text/textarea', () => {
  it('required text rejects missing, empty and whitespace-only', () => {
    const f = field({ type: 'text', isRequired: true });
    expect(validateAnswers([f], {})[f.id]).toBeTruthy();
    expect(validateAnswers([f], { [f.id]: '' })[f.id]).toBeTruthy();
    expect(validateAnswers([f], { [f.id]: '   ' })[f.id]).toBeTruthy();
    expect(validateAnswers([f], { [f.id]: 'Ada' })).toEqual({});
  });

  it('optional text accepts missing; trims stored value', () => {
    const f = field({ type: 'text' });
    expect(validateAnswers([f], {})).toEqual({});
    const { values } = validateAndNormalizeAnswers([f], {
      [f.id]: '  Ada  ',
    });
    expect(values[f.id]).toBe('Ada');
  });

  it('maxLength validation applies; defaults are 2000 text / 10000 textarea', () => {
    const capped = field({
      type: 'text',
      validation: { maxLength: 3 },
    });
    expect(
      validateAnswers([capped], { [capped.id]: 'abcd' })[capped.id],
    ).toBeTruthy();
    expect(validateAnswers([capped], { [capped.id]: 'abc' })).toEqual({});

    const text = field({ type: 'text' });
    expect(
      validateAnswers([text], { [text.id]: 'x'.repeat(2001) })[text.id],
    ).toBeTruthy();
    const area = field({ type: 'textarea' });
    expect(validateAnswers([area], { [area.id]: 'x'.repeat(2001) })).toEqual(
      {},
    );
    expect(
      validateAnswers([area], { [area.id]: 'x'.repeat(10001) })[area.id],
    ).toBeTruthy();
  });

  it('pattern must match when configured', () => {
    const f = field({
      type: 'text',
      validation: { pattern: '^[A-Z]+$' },
    });
    expect(validateAnswers([f], { [f.id]: 'ABC' })).toEqual({});
    expect(validateAnswers([f], { [f.id]: 'abc' })[f.id]).toBeTruthy();
  });

  it('non-string text is refused', () => {
    const f = field({ type: 'text' });
    expect(validateAnswers([f], { [f.id]: 42 })[f.id]).toBeTruthy();
  });
});

describe('number', () => {
  const ranged = () =>
    field({ type: 'number', validation: { min: 0, max: 120 } });

  it('accepts numbers and numeric strings, storing a number', () => {
    const f = ranged();
    expect(validateAnswers([f], { [f.id]: 33 })).toEqual({});
    const { values } = validateAndNormalizeAnswers([f], { [f.id]: '33' });
    expect(values[f.id]).toBe(33);
  });

  it('min/max bounds are enforced', () => {
    const f = ranged();
    expect(validateAnswers([f], { [f.id]: -1 })[f.id]).toBeTruthy();
    expect(validateAnswers([f], { [f.id]: 121 })[f.id]).toBeTruthy();
    expect(validateAnswers([f], { [f.id]: 0 })).toEqual({});
    expect(validateAnswers([f], { [f.id]: 120 })).toEqual({});
  });

  it('non-numeric and non-finite values are refused', () => {
    const f = ranged();
    expect(validateAnswers([f], { [f.id]: 'abc' })[f.id]).toBeTruthy();
    expect(validateAnswers([f], { [f.id]: Number.NaN })[f.id]).toBeTruthy();
    expect(
      validateAnswers([f], { [f.id]: Number.POSITIVE_INFINITY })[f.id],
    ).toBeTruthy();
  });

  it('required number rejects missing', () => {
    const f = field({ type: 'number', isRequired: true });
    expect(validateAnswers([f], {})[f.id]).toBeTruthy();
  });
});

describe('date', () => {
  const bounded = () =>
    field({
      type: 'date',
      validation: { min: '2026-01-01', max: '2026-12-31' },
    });

  it('accepts YYYY-MM-DD inside the range', () => {
    const f = bounded();
    expect(validateAnswers([f], { [f.id]: '2026-06-15' })).toEqual({});
  });

  it('rejects malformed and impossible dates', () => {
    const f = bounded();
    expect(validateAnswers([f], { [f.id]: '15/06/2026' })[f.id]).toBeTruthy();
    expect(validateAnswers([f], { [f.id]: '2026-02-30' })[f.id]).toBeTruthy();
    expect(validateAnswers([f], { [f.id]: 20260615 })[f.id]).toBeTruthy();
  });

  it('min/max plain-date bounds are enforced', () => {
    const f = bounded();
    expect(validateAnswers([f], { [f.id]: '2025-12-31' })[f.id]).toBeTruthy();
    expect(validateAnswers([f], { [f.id]: '2027-01-01' })[f.id]).toBeTruthy();
    expect(validateAnswers([f], { [f.id]: '2026-01-01' })).toEqual({});
    expect(validateAnswers([f], { [f.id]: '2026-12-31' })).toEqual({});
  });
});

describe('select / multiselect', () => {
  it('select requires a listed option value', () => {
    const f = selectField();
    expect(validateAnswers([f], { [f.id]: 'friend' })).toEqual({});
    expect(
      validateAnswers([f], { [f.id]: 'carrier-pigeon' })[f.id],
    ).toBeTruthy();
    expect(validateAnswers([f], { [f.id]: 42 })[f.id]).toBeTruthy();
  });

  it('required select rejects missing', () => {
    const f = selectField({ isRequired: true });
    expect(validateAnswers([f], {})[f.id]).toBeTruthy();
  });

  it('multiselect requires an array subset of options and dedupes', () => {
    const f = field({
      type: 'multiselect',
      options: [
        { value: 'a', label: 'A' },
        { value: 'b', label: 'B' },
      ],
    });
    expect(validateAnswers([f], { [f.id]: ['a', 'b'] })).toEqual({});
    expect(validateAnswers([f], { [f.id]: 'a' })[f.id]).toBeTruthy();
    expect(validateAnswers([f], { [f.id]: ['a', 'zzz'] })[f.id]).toBeTruthy();
    const { values } = validateAndNormalizeAnswers([f], {
      [f.id]: ['b', 'a', 'b'],
    });
    expect(values[f.id]).toEqual(['b', 'a']);
  });

  it('required multiselect rejects an empty array', () => {
    const f = field({
      type: 'multiselect',
      isRequired: true,
      options: [{ value: 'a', label: 'A' }],
    });
    expect(validateAnswers([f], { [f.id]: [] })[f.id]).toBeTruthy();
  });
});

describe('checkbox / consent', () => {
  it('checkbox accepts booleans; optional accepts false', () => {
    const f = field({ type: 'checkbox' });
    expect(validateAnswers([f], { [f.id]: true })).toEqual({});
    expect(validateAnswers([f], { [f.id]: false })).toEqual({});
    expect(validateAnswers([f], {})).toEqual({});
  });

  it('required checkbox must be true', () => {
    const f = field({ type: 'checkbox', isRequired: true });
    expect(validateAnswers([f], { [f.id]: true })).toEqual({});
    expect(validateAnswers([f], { [f.id]: false })[f.id]).toBeTruthy();
    expect(validateAnswers([f], {})[f.id]).toBeTruthy();
    expect(validateAnswers([f], { [f.id]: 'yes' })[f.id]).toBeTruthy();
  });

  it('consent must be true, including the passthrough object with termsHash', () => {
    const f = field({ type: 'consent', isRequired: true });
    expect(validateAnswers([f], { [f.id]: true })).toEqual({});
    expect(validateAnswers([f], { [f.id]: 'true' })).toEqual({});
    expect(validateAnswers([f], { [f.id]: false })[f.id]).toBeTruthy();
    expect(validateAnswers([f], {})[f.id]).toBeTruthy();

    const passthrough = { value: true, termsHash: 'abc123' };
    expect(validateAnswers([f], { [f.id]: passthrough })).toEqual({});
    const { values } = validateAndNormalizeAnswers([f], {
      [f.id]: passthrough,
    });
    expect(values[f.id]).toEqual({ value: true, termsHash: 'abc123' });
    expect(
      validateAnswers([f], { [f.id]: { value: false, termsHash: 'x' } })[f.id],
    ).toBeTruthy();
  });

  it('consent is required even when isRequired is false (workflow §3.1)', () => {
    const f = field({ type: 'consent', isRequired: false });
    expect(validateAnswers([f], {})[f.id]).toBeTruthy();
  });
});

describe('unknown fields', () => {
  it('unknown answer keys are errors keyed by the unknown id', () => {
    const f = field({ type: 'text' });
    const errors = validateAnswers([f], {
      [f.id]: 'ok',
      'some-other-field': 'smuggled',
    });
    expect(errors['some-other-field']).toBe('Unknown field');
  });
});
