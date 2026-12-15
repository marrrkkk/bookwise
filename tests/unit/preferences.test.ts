// D1 preferences: cookie names, allowlist parsing with fallbacks,
// server theme resolution (system -> light), density route defaults.
import { describe, expect, it } from 'vitest';
import {
  BW_DENSITY,
  BW_THEME,
  densityFromCookie,
  parseDensityPref,
  parseThemePref,
  resolveThemeAttr,
  ROUTE_DENSITY_DEFAULTS,
} from '../../lib/ui/preferences';

describe('preference cookie names', () => {
  it('uses the bw-theme / bw-density cookie names', () => {
    expect(BW_THEME).toBe('bw-theme');
    expect(BW_DENSITY).toBe('bw-density');
  });
});

describe('parseThemePref', () => {
  it('accepts allowlisted values', () => {
    expect(parseThemePref('light')).toBe('light');
    expect(parseThemePref('dark')).toBe('dark');
    expect(parseThemePref('system')).toBe('system');
  });

  it('falls back to light for garbage or missing values', () => {
    expect(parseThemePref('garbage')).toBe('light');
    expect(parseThemePref('')).toBe('light');
    expect(parseThemePref(null)).toBe('light');
    expect(parseThemePref(undefined)).toBe('light');
  });
});

describe('resolveThemeAttr', () => {
  it('resolves dark, and everything else (incl. system) to light', () => {
    expect(resolveThemeAttr('dark')).toBe('dark');
    expect(resolveThemeAttr('light')).toBe('light');
    expect(resolveThemeAttr('system')).toBe('light');
    expect(resolveThemeAttr('garbage')).toBe('light');
    expect(resolveThemeAttr(undefined)).toBe('light');
  });
});

describe('parseDensityPref / densityFromCookie', () => {
  it('accepts allowlisted stored values', () => {
    expect(parseDensityPref('compact')).toBe('compact');
    expect(parseDensityPref('default')).toBe('default');
    expect(parseDensityPref('touch')).toBe('touch');
    expect(densityFromCookie('touch')).toBe('touch');
  });

  it('falls back to default for garbage, missing, or route-only modes', () => {
    expect(parseDensityPref('garbage')).toBe('default');
    expect(parseDensityPref(null)).toBe('default');
    expect(parseDensityPref(undefined)).toBe('default');
    // `comfortable` is a CSS/route mode, never a stored pref.
    expect(parseDensityPref('comfortable')).toBe('default');
    expect(densityFromCookie('comfortable')).toBe('default');
  });
});

describe('ROUTE_DENSITY_DEFAULTS', () => {
  it('forces touch for auth/public and default for the app workspace', () => {
    expect(ROUTE_DENSITY_DEFAULTS.auth).toBe('touch');
    expect(ROUTE_DENSITY_DEFAULTS.public).toBe('touch');
    expect(ROUTE_DENSITY_DEFAULTS.app).toBe('default');
  });
});
