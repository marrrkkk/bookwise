import { EmptyState } from '@/components/ui/empty-state';

// Neutral 404 for unknown/deleted slugs: one sentence, no hint about
// whether the slug ever existed (workflow §3.3).
export default function BookingNotFound() {
  return (
    <EmptyState
      title="This booking page is not available."
      message="This booking page is not available. Check the link and try again."
    />
  );
}
