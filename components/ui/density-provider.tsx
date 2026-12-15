'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import {
  BW_DENSITY,
  parseDensityPref,
  type DensityPref,
} from '@/lib/ui/preferences';

// Density provider (Phase 2 D1): `data-density` lives on <html>, set
// server-side by the root layout from the bw-density cookie. Components
// read the CSS vars (--control-h/--row-h/--row-py/--card-pad) and never
// branch on density in JS (04-spacing-layout-grid.md section 2).
// Note: inside the auth touch wrapper the wrapper's data-density wins
// over <html> for its subtree (closer ancestor defines the vars), so a
// density toggle there has no visual effect until Phase 3 settings.
export interface DensityContextValue {
  density: DensityPref;
  setDensity: (pref: DensityPref) => void;
}

const DensityContext = createContext<DensityContextValue | null>(null);

export function DensityProvider({
  initialDensity,
  children,
}: {
  initialDensity: DensityPref;
  children: ReactNode;
}) {
  const [density, setDensityState] = useState<DensityPref>(initialDensity);

  useEffect(() => {
    document.documentElement.dataset.density = density;
  }, [density]);

  const setDensity = useCallback((pref: DensityPref) => {
    const next = parseDensityPref(pref);
    setDensityState(next);
    const secure = window.location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${BW_DENSITY}=${next}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
  }, []);

  return (
    <DensityContext.Provider value={{ density, setDensity }}>
      {children}
    </DensityContext.Provider>
  );
}

export function useDensity(): DensityContextValue {
  const ctx = useContext(DensityContext);
  if (!ctx) {
    throw new Error('useDensity must be used inside <DensityProvider>.');
  }
  return ctx;
}
