'use client';

import { usePathname, useRouter } from 'next/navigation';

// URL param navigation for the report screens. The server page passes
// its serialized searchParams as `searchString`, so wrappers never need
// useSearchParams (and its Suspense boundary). Null/empty deletes.
export function useReportUrl(searchString: string) {
  const router = useRouter();
  const pathname = usePathname() ?? '';

  function navigate(updates: Record<string, string | null>) {
    const next = new URLSearchParams(searchString);
    for (const [key, value] of Object.entries(updates)) {
      if (value === null || value === '') {
        next.delete(key);
      } else {
        next.set(key, value);
      }
    }
    const qs = next.toString();
    router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  return { navigate };
}
