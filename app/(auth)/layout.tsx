import type { ReactNode } from 'react';

// Auth shell (08-screen-inventory §1.1: centred card, 400px): server
// component, no hooks. max-w-100 is the spacing scale at 100 x 4px =
// 400px — arbitrary values are lint-banned, the token is not.
export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-dvh place-items-center bg-bg-canvas p-4">
      <article className="w-full max-w-100 rounded-lg border border-border-subtle bg-bg-surface p-6 shadow-sm">
        {children}
      </article>
    </div>
  );
}
