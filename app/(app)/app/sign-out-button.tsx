'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/alert';
import type { ActionResult } from '@/lib/actions/result';

// Minimal sign-out (Phase 3 owns the real account menu): calls the
// server action, then routes to /login. A failed sign-out stays put
// and says why instead of pretending to be signed out.
export interface SignOutButtonProps {
  signOutAction: () => Promise<ActionResult<null>>;
}

export function SignOutButton({ signOutAction }: SignOutButtonProps) {
  const router = useRouter();
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function onSignOut() {
    setFormError(null);
    startTransition(async () => {
      const result = await signOutAction();
      if (!result.ok) {
        setFormError(result.message);
        return;
      }
      router.push('/login');
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-3">
      {formError ? (
        <Alert variant="danger">{formError}</Alert>
      ) : null}
      <Button
        type="button"
        variant="outline"
        size="lg"
        loading={pending}
        onClick={onSignOut}
      >
        Sign out
      </Button>
    </div>
  );
}
