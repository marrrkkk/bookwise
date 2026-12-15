import type { CSSProperties, ReactNode } from 'react';
import { loadPublicBookingData } from '@/lib/actions/booking-handlers';
import { brandVars } from '@/lib/domain/tenancy/brandColor';

// Public booking shell segment (no app shell): tenant brand vars from
// the loader (five --accent-*/--border-focus overrides, 02 §6.1) plus
// a minimal business header. The root layout already provides the
// single <main id="content"> landmark, so no second <main> nests here.
// A missing tenant renders the shell without a name — the page below
// answers notFound() so the slug's existence is never confirmed.
export default async function BookingLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const data = await loadPublicBookingData({}, slug).catch(() => null);
  const vars = data ? brandVars(data.tenant.brandColor) : null;
  return (
    <div
      style={vars ? (vars as unknown as CSSProperties) : undefined}
      className="mx-auto flex min-h-dvh w-full max-w-160 flex-col bg-bg-canvas px-4 pb-6"
    >
      <header className="flex items-center gap-3 py-4">
        <p className="min-w-0 truncate text-lg font-semibold text-text-primary">
          {data?.tenant.name ?? 'Booking'}
        </p>
      </header>
      {children}
    </div>
  );
}
