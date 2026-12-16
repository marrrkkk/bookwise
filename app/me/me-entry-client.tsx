'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';

// Bare /me entry (P6 ruling): the portal is per-business, so the
// tenant-less entry asks for the business link code from the booking
// confirmation and routes to /me/{slug}. Links in booking emails
// carry the slug directly and skip this screen.
export function MeEntryClient() {
  const router = useRouter();
  const [slug, setSlug] = useState('');

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = slug.trim();
    if (!code) {
      return;
    }
    router.push(`/me/${encodeURIComponent(code)}`);
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold text-text-primary">
          Your bookings
        </h1>
        <p className="text-base text-text-secondary">
          Each business keeps your bookings in its own area. Enter the
          business link from your booking confirmation — it looks like
          the name at the end of the booking page address.
        </p>
      </div>
      <Field id="me-business-code" label="Business link" required>
        <Input
          value={slug}
          onChange={(event) => setSlug(event.target.value)}
          placeholder="e.g. bluebell-salon"
          autoComplete="off"
          required
        />
      </Field>
      <div>
        <Button type="submit" disabled={!slug.trim()}>
          Continue
        </Button>
      </div>
    </form>
  );
}
