import { SkeletonRow } from '@/components/ui/skeleton';

// Route loading state: skeleton rows matching the list surfaces'
// shape (inventory §2: loading-first is a layout skeleton, never a
// blank spinner page). The parent owns the announcement.

export default function AppLoading() {
  return (
    <div
      role="status"
      aria-label="Loading"
      className="flex w-full flex-col gap-4"
    >
      <span className="sr-only">Loading</span>
      <div className="flex flex-col gap-3 rounded-md border border-border-subtle bg-bg-surface px-4 py-4">
        <SkeletonRow />
        <SkeletonRow />
        <SkeletonRow />
        <SkeletonRow />
      </div>
    </div>
  );
}
