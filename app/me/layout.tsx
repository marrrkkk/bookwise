import type { ReactNode } from 'react';

// Client-portal shell (workflow §9): one tenant per area, named by the
// slug in the URL. Minimal header only — the pages carry the tenant's
// own name from the booking loader.
export default function MeLayout({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-160 flex-col bg-bg-canvas px-4 pb-6">
      <header className="flex items-center gap-3 py-4">
        <p className="min-w-0 truncate text-lg font-semibold text-text-primary">
          Your bookings
        </p>
      </header>
      {children}
    </div>
  );
}
