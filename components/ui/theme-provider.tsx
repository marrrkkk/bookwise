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
  BW_THEME,
  parseThemePref,
  resolveThemeAttr,
  type ThemePref,
} from '@/lib/ui/preferences';

// Theme provider (Phase 2 D1): `data-theme` lives on <html>, set
// server-side by the root layout from the bw-theme cookie (no flash for
// light/dark). For `system` the server resolves to light and this
// provider re-resolves from prefers-color-scheme after mount, staying
// subscribed while the pref is system. Cookie max-age: 1 year.
export interface ThemeContextValue {
  theme: ThemePref;
  resolvedTheme: 'light' | 'dark';
  setTheme: (pref: ThemePref) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({
  initialTheme,
  children,
}: {
  initialTheme: ThemePref;
  children: ReactNode;
}) {
  const [theme, setThemeState] = useState<ThemePref>(initialTheme);
  const [resolvedTheme, setResolvedTheme] = useState<'light' | 'dark'>(() =>
    resolveThemeAttr(initialTheme),
  );

  useEffect(() => {
    if (theme !== 'system') {
      setResolvedTheme(theme);
      return;
    }
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => setResolvedTheme(media.matches ? 'dark' : 'light');
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [theme]);

  useEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme;
  }, [resolvedTheme]);

  const setTheme = useCallback((pref: ThemePref) => {
    const next = parseThemePref(pref);
    setThemeState(next);
    const secure = window.location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${BW_THEME}=${next}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
  }, []);

  return (
    <ThemeContext.Provider value={{ theme, resolvedTheme, setTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useTheme must be used inside <ThemeProvider>.');
  }
  return ctx;
}
