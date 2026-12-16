'use client';

import { useState } from 'react';
import {
  deleteMyDataAction,
  downloadMyDataAction,
  updateMyContactAction,
} from '@/lib/actions/me';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import type { MyClient } from '@/lib/domain/me/portal';

// Account (workflow §9): contact details, marketing consent, download
// my data, delete my data. Delete needs the first name typed back —
// the handler re-checks it server-side before anonymising.
export interface AccountClientProps {
  slug: string;
  client: MyClient;
}

export function AccountClient({ slug, client }: AccountClientProps) {
  const [firstName, setFirstName] = useState(client.firstName);
  const [lastName, setLastName] = useState(client.lastName ?? '');
  const [email, setEmail] = useState(client.email ?? '');
  const [phone, setPhone] = useState(client.phone ?? '');
  const [marketingEmail, setMarketingEmail] = useState(
    client.marketingEmailOptIn,
  );
  const [marketingSms, setMarketingSms] = useState(client.marketingSmsOptIn);

  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [confirmName, setConfirmName] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleted, setDeleted] = useState(false);

  if (deleted) {
    return (
      <div className="flex flex-col gap-3">
        <h1 className="text-xl font-semibold text-text-primary">
          Your account
        </h1>
        <p role="status" className="text-base text-text-primary">
          Your data has been deleted. Your booking history is kept
          without your contact details, as financial records must be.
        </p>
      </div>
    );
  }

  async function saveContact(): Promise<void> {
    if (saving) {
      return;
    }
    setSaving(true);
    setError(null);
    setSaved(false);
    const result = await updateMyContactAction({
      slug,
      firstName,
      lastName,
      email,
      phone,
      marketingEmailOptIn: marketingEmail,
      marketingSmsOptIn: marketingSms,
    });
    setSaving(false);
    if (result.ok) {
      setSaved(true);
      return;
    }
    setError(result.message);
  }

  async function downloadData(): Promise<void> {
    if (downloading) {
      return;
    }
    setDownloading(true);
    setError(null);
    const result = await downloadMyDataAction({ slug });
    setDownloading(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    const blob = new Blob([JSON.stringify(result.data, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `my-data-${slug}.json`;
    link.click();
    URL.revokeObjectURL(url);
  }

  async function deleteData(): Promise<void> {
    if (deleting || confirmName !== client.firstName) {
      return;
    }
    setDeleting(true);
    setError(null);
    const result = await deleteMyDataAction({ slug, confirmName });
    setDeleting(false);
    if (result.ok) {
      setDeleted(true);
      return;
    }
    setError(result.message);
  }

  const confirmMatches = confirmName === client.firstName && confirmName !== '';

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-xl font-semibold text-text-primary">Your account</h1>

      {error ? (
        <p
          role="alert"
          className="rounded-md border border-border-danger bg-danger-subtle p-3 text-sm text-text-primary"
        >
          {error}
        </p>
      ) : null}
      {saved ? (
        <p role="status" className="text-sm text-text-primary">
          Saved.
        </p>
      ) : null}

      <div className="flex flex-col gap-4">
        <Field id="me-first-name" label="First name" required>
          <Input
            autoComplete="given-name"
            value={firstName}
            onChange={(event) => setFirstName(event.target.value)}
            required
          />
        </Field>
        <Field id="me-last-name" label="Last name">
          <Input
            autoComplete="family-name"
            value={lastName}
            onChange={(event) => setLastName(event.target.value)}
          />
        </Field>
        <Field id="me-account-email" label="Email">
          <Input
            type="email"
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </Field>
        <Field id="me-account-phone" label="Phone">
          <Input
            type="tel"
            autoComplete="tel"
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
          />
        </Field>
        <Switch
          id="me-marketing-email"
          label="Email offers and news from this business"
          checked={marketingEmail}
          onCheckedChange={setMarketingEmail}
        />
        <Switch
          id="me-marketing-sms"
          label="Text offers and news from this business"
          checked={marketingSms}
          onCheckedChange={setMarketingSms}
        />
        <div>
          <Button type="button" loading={saving} onClick={saveContact}>
            Save changes
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <h2 className="text-base font-semibold text-text-primary">
          Your data
        </h2>
        <p className="text-sm text-text-secondary">
          Download everything we hold about you at this business —
          your details, appointments and form answers.
        </p>
        <div>
          <Button
            type="button"
            variant="secondary"
            loading={downloading}
            onClick={downloadData}
          >
            Download my data
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-3 rounded-md border border-border-danger bg-danger-subtle p-4">
        <h2 className="text-base font-semibold text-text-primary">
          Delete my data
        </h2>
        <p className="text-sm text-text-secondary">
          This removes your contact details and sign-in from this
          business. Type your first name ({client.firstName}) to
          confirm.
        </p>
        <Field id="me-delete-confirm" label="Type your first name">
          <Input
            autoComplete="off"
            value={confirmName}
            onChange={(event) => setConfirmName(event.target.value)}
          />
        </Field>
        <div>
          <Button
            type="button"
            variant="danger"
            disabled={!confirmMatches}
            loading={deleting}
            onClick={deleteData}
          >
            Delete my data
          </Button>
        </div>
      </div>
    </div>
  );
}
