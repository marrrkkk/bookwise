import { describe, expect, it } from 'vitest';
import { toMinorUnits } from '../../lib/domain/catalog/pricing';

describe('toMinorUnits', () => {
  it('converts exponent-2 major strings to minor units', () => {
    expect(toMinorUnits('45.00', 2)).toBe(4500);
    expect(toMinorUnits('45', 2)).toBe(4500);
    expect(toMinorUnits('0.5', 2)).toBe(50);
    expect(toMinorUnits('0', 2)).toBe(0);
  });

  it('rounds half-up at the exponent digit', () => {
    expect(toMinorUnits('10.005', 2)).toBe(1001);
    expect(toMinorUnits('10.0049', 2)).toBe(1000);
    expect(toMinorUnits('10.015', 2)).toBe(1002);
    expect(toMinorUnits('1.005', 2)).toBe(101);
  });

  it('handles the 999999.99 edge', () => {
    expect(toMinorUnits('999999.99', 2)).toBe(99999999);
  });

  it('exponent 0 (JPY): whole amounts pass, fractional rejected', () => {
    expect(toMinorUnits('1500', 0)).toBe(1500);
    expect(toMinorUnits('45.00', 0)).toBe(45);
    expect(() => toMinorUnits('1500.5', 0)).toThrow(/minor unit/);
    expect(() => toMinorUnits('1500.01', 0)).toThrow(/minor unit/);
  });

  it('rejects malformed input', () => {
    for (const bad of ['', 'abc', '-5.00', '1.2.3', '.5', '45,00', '£45']) {
      expect(() => toMinorUnits(bad, 2)).toThrow();
    }
    expect(() => toMinorUnits('45.00', 5)).toThrow();
    expect(() => toMinorUnits('45.00', -1)).toThrow();
  });

  it('trims whitespace', () => {
    expect(toMinorUnits(' 12.30 ', 2)).toBe(1230);
  });
});
