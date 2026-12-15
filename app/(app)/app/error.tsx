'use client';

import { useEffect } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';

// Workspace error boundary: the shell (sidebar/top bar from the
// segment layout) stays mounted; only the content area fails.
// Copy follows the S15 vocabulary ("Something broke on our side" +
// reference + Try again — never "Oops").

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="flex w-full max-w-180 flex-col gap-4">
      <h1 className="text-2xl font-semibold text-text-primary">
        Something broke on our side
      </h1>
      <Alert variant="danger">
        This page didn&apos;t load. Nothing was charged.
        {error.digest ? ` Reference ${error.digest}.` : ''}
      </Alert>
      <div>
        <Button type="button" onClick={() => reset()}>
          Try again
        </Button>
      </div>
    </div>
  );
}
