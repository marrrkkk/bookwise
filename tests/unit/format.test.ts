import { describe, expect, it } from 'vitest';
import { formatDuration } from '../../lib/format/duration';
import {
  currencyExponent,
  formatMoney,
  toMajorString,
} from '../../lib/format/money';

// lib/format minimal Phase-4 surface (MASTERPROMPT §3.3): display
// formatting only. Money maths stays in lib/domain (Phase 9).
describe('formatMoney', () => {
  it('formats exponent-2 minor units with the currency symbol', () => {
    expect(formatMoney(4500, 'USD')).toBe('$45.00');
    expect(formatMoney(0, 'USD')).toBe('$0.00');
    expect(formatMoney(5, 'USD')).toBe('$0.05');
    expect(formatMoney(123456, 'USD')).toBe('$1,234.56');
  });

  it('formats exponent-0 currencies (JPY) with no fraction', () => {
    expect(formatMoney(1500, 'JPY')).toBe('¥1,500');
    expect(formatMoney(45, 'JPY')).toBe('¥45');
  });

  it('honours an explicit exponent override', () => {
    expect(currencyExponent('USD', 0)).toBe(0);
    expect(formatMoney(1500, 'USD', 0)).toContain('1,500');
  });

  it('falls back to a plain decimal for an unknown currency code', () => {
    expect(formatMoney(4500, '')).toBe('45.00');
  });
});

describe('toMajorString', () => {
  it('renders the major-unit string forms use as defaults', () => {
    expect(toMajorString(4500, 'USD')).toBe('45.00');
    expect(toMajorString(50, 'USD')).toBe('0.50');
    expect(toMajorString(5, 'USD')).toBe('0.05');
    expect(toMajorString(0, 'USD')).toBe('0.00');
    expect(toMajorString(1500, 'JPY')).toBe('1500');
  });
});

describe('formatDuration', () => {
  it('formats sub-hour, whole-hour and mixed durations', () => {
    expect(formatDuration(0)).toBe('0 min');
    expect(formatDuration(45)).toBe('45 min');
    expect(formatDuration(60)).toBe('1 h');
    expect(formatDuration(90)).toBe('1 h 30 min');
    expect(formatDuration(1500)).toBe('25 h');
  });
});
