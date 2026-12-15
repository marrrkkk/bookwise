import type { ReactNode } from 'react';
import { requireTenantContext } from '../guard';

// Calendar segment layout: owns the @drawer parallel slot. The
// intercepted appointment drawer renders here over the calendar
// children on soft navigation; default.tsx keeps the slot empty
// everywhere else.

export default async function CalendarLayout({
  children,
  drawer,
}: {
  children: ReactNode;
  drawer: ReactNode;
}) {
  await requireTenantContext();
  return (
    <>
      {children}
      {drawer}
    </>
  );
}
