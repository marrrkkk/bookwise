import { describe, expect, it } from 'vitest';
import {
  brandColorContrastError,
  contrastRatioHex,
} from '../../lib/domain/tenancy/brandColor';

describe('contrastRatioHex', () => {
  it('black on white is 21:1', () => {
    expect(contrastRatioHex('#000000', '#ffffff')).toBeCloseTo(21, 5);
  });

  it('identical colours are 1:1', () => {
    expect(contrastRatioHex('#1a73e8', '#1a73e8')).toBeCloseTo(1, 5);
  });

  it('is symmetric and accepts 3-digit hex', () => {
    const a = contrastRatioHex('#1a73e8', '#ffffff');
    const b = contrastRatioHex('#ffffff', '#1a73e8');
    expect(a).toBe(b);
    expect(contrastRatioHex('#fff', '#000')).toBeCloseTo(21, 5);
    expect(contrastRatioHex('#gggggg', '#ffffff')).toBeNull();
  });
});

describe('brandColorContrastError (workflow S6)', () => {
  it('refuses pale colours with the measured ratio in the message', () => {
    // A light yellow: white text on it is far below 4.5:1.
    const message = brandColorContrastError('#f5e663');
    expect(message).not.toBeNull();
    expect(message).toMatch(/White text on this colour is \d+\.\d:1/);
    expect(message).toContain('choose a darker shade');
  });

  it('passes a dark brand colour', () => {
    expect(brandColorContrastError('#1a73e8')).toBeNull();
    expect(brandColorContrastError('#0b3d91')).toBeNull();
  });

  it('null/empty passes (no colour set)', () => {
    expect(brandColorContrastError(null)).toBeNull();
    expect(brandColorContrastError('')).toBeNull();
  });
});
