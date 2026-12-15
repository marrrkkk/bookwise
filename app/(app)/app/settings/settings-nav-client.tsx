'use client';

import { usePathname } from 'next/navigation';
import {
  SettingsNav,
  type SettingsNavItem,
} from '@/components/ui/settings-nav';

// Settings nested nav with pathname-derived active state (layouts
// are server components and cannot see the path).

export function SettingsNavClient({
  items,
}: {
  items: readonly SettingsNavItem[];
}) {
  const pathname = usePathname() ?? '';
  const active = items.find(
    (item) => pathname === item.href || pathname.startsWith(`${item.href}/`),
  )?.href;
  return <SettingsNav items={items} activeHref={active} />;
}
