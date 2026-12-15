// Theme/density preferences (cookie-backed, read server-side in the root
// layout to avoid flash). Pure + server-safe: no next/react imports, so
// layouts, providers and unit tests all share one parsing source.

export const BW_THEME = 'bw-theme';
export const BW_DENSITY = 'bw-density';

export type ThemePref = 'light' | 'dark' | 'system';
export type DensityPref = 'compact' | 'default' | 'touch';
// CSS density modes (tokens.css). `comfortable` is route-derived only
// (booking page, Phase 5) and is never a stored cookie/member value.
export type DensityMode = DensityPref | 'comfortable';

export const DEFAULT_THEME_PREF: ThemePref = 'light';
export const DEFAULT_DENSITY_PREF: DensityPref = 'default';

const THEME_PREFS: readonly ThemePref[] = ['light', 'dark', 'system'];
const DENSITY_PREFS: readonly DensityPref[] = ['compact', 'default', 'touch'];

// Route-segment density defaults (CSS `data-density` on the segment
// wrapper / root html). Stored cookie wins over these in (app); (auth)
// always forces touch via its own wrapper (see app/(auth)/layout.tsx).
export const ROUTE_DENSITY_DEFAULTS = {
  auth: 'touch',
  app: 'default',
  public: 'touch',
} as const satisfies Record<string, DensityMode>;

export function parseThemePref(
  value: string | null | undefined,
): ThemePref {
  return THEME_PREFS.includes(value as ThemePref)
    ? (value as ThemePref)
    : DEFAULT_THEME_PREF;
}

export function parseDensityPref(
  value: string | null | undefined,
): DensityPref {
  return DENSITY_PREFS.includes(value as DensityPref)
    ? (value as DensityPref)
    : DEFAULT_DENSITY_PREF;
}

export function densityFromCookie(
  value: string | null | undefined,
): DensityPref {
  return parseDensityPref(value);
}

// Server-side resolution for the <html data-theme> attribute. `system`
// has no server answer, so it resolves to light here; the client theme
// provider re-resolves it from matchMedia after mount.
export function resolveThemeAttr(
  value: string | null | undefined,
): 'light' | 'dark' {
  return parseThemePref(value) === 'dark' ? 'dark' : 'light';
}
