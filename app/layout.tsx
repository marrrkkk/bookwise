import type { ReactNode } from 'react';
import { cookies } from 'next/headers';
import { Inter, JetBrains_Mono } from 'next/font/google';
import { DensityProvider } from '@/components/ui/density-provider';
import { SkipLink } from '@/components/ui/skip-link';
import { ThemeProvider } from '@/components/ui/theme-provider';
import {
  BW_DENSITY,
  BW_THEME,
  parseDensityPref,
  parseThemePref,
  resolveThemeAttr,
} from '@/lib/ui/preferences';
import '../styles/tokens.css';

export const metadata = {
  title: 'Bookwise',
  description: 'Booking and workspace for service businesses.',
};

// Preload only the booking sans: this root layout is the booking-safe
// default, and mobile booking LCP must not pay for the mono face.
const inter = Inter({
  subsets: ['latin'],
  display: 'swap',
  preload: true,
  variable: '--font-inter',
});

const mono = JetBrains_Mono({
  subsets: ['latin'],
  display: 'swap',
  preload: false,
  variable: '--font-jetbrains-mono',
});

// Theme/density attrs are server-rendered on <html> from cookies (no
// flash for light/dark or density); the client providers hydrate from
// the same parsed values and own later toggles. `system` resolves to
// light here and is re-resolved client-side by ThemeProvider.
export default async function RootLayout({
  children,
}: {
  children: ReactNode;
}) {
  const cookieStore = await cookies();
  const themeCookie = cookieStore.get(BW_THEME)?.value;
  const densityCookie = cookieStore.get(BW_DENSITY)?.value;
  return (
    <html
      lang="en"
      data-theme={resolveThemeAttr(themeCookie)}
      data-density={parseDensityPref(densityCookie)}
      className={inter.variable + ' ' + mono.variable}
    >
      <body className="bg-bg-canvas text-text-primary font-sans antialiased">
        {/* Skip link first (07 SC 2.4.1: first focusable element);
            providers render no DOM, so DOM order starts here. The
            single <main id="content"> is the skip/route-focus target
            for every route (§8 focuses h1[tabindex=-1] in later
            shells; Phase 2 targets main itself, hence outline-none
            on the container rather than an interactive element). */}
        <SkipLink />
        <ThemeProvider initialTheme={parseThemePref(themeCookie)}>
          <DensityProvider initialDensity={parseDensityPref(densityCookie)}>
            <main id="content" tabIndex={-1} className="outline-none">
              {children}
            </main>
          </DensityProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
