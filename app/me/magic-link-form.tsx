'use client';

import { useState, type FormEvent } from 'react';
import { requestMagicLinkAction } from '@/lib/actions/me';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';

// Magic-link request (workflow §9: the emailed link is the only
// sign-in). The result is identical whether or not the email has a
// booking account at this business — the sent state never confirms
// or denies an account exists.
export function MagicLinkForm({
  slug,
  notice,
}: {
  slug: string;
  notice?: string | null;
}) {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) {
      return;
    }
    setSubmitting(true);
    setError(null);
    const result = await requestMagicLinkAction({ slug, email });
    setSubmitting(false);
    if (result.ok) {
      setSent(true);
      return;
    }
    setError(result.message);
  }

  if (sent) {
    return (
      <div className="flex flex-col gap-3">
        <h1 className="text-xl font-semibold text-text-primary">
          Check your email
        </h1>
        <p role="status" className="text-base text-text-secondary">
          If that email has bookings here, a sign-in link is on its way. It
          signs you in and brings you back to your appointments.
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold text-text-primary">
          Sign in to see your bookings
        </h1>
        <p className="text-base text-text-secondary">
          Enter the email you booked with and we&apos;ll email you a sign-in
          link. No password needed.
        </p>
      </div>
      {notice ? (
        <p
          role="alert"
          className="rounded-md border border-border-danger bg-danger-subtle p-3 text-sm text-text-primary"
        >
          {notice}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-text-danger">
          {error}
        </p>
      ) : null}
      <Field id="me-email" label="Email" required>
        <Input
          type="email"
          autoComplete="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          required
        />
      </Field>
      <div>
        <Button type="submit" loading={submitting}>
          Email me a sign-in link
        </Button>
      </div>
    </form>
  );
}
