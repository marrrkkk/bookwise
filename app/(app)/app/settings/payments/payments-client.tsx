'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  getConnectStateAction,
  startConnectOnboardingAction,
} from '@/lib/actions/payments';
import type { ConnectState } from '@/lib/domain/payments/connect';

// Connect settings client (S16): three states — not connected, Stripe
// still waiting on requirements (reduced capabilities), and enabled.
// "Connect Stripe" / "Finish setup" start hosted onboarding via the
// action and navigate away; "Refresh status" re-reads state (the
// handler refreshes from Stripe and persists).

const REQUIREMENT_LABELS: Array<[string, string]> = [
  ['tos_acceptance', "Accept Stripe's terms of service"],
  ['business_type', 'Tell Stripe your type of business'],
  ['external_account', 'Add a bank account for payouts'],
  ['business_', 'Add your business details'],
  ['business.', 'Add your business details'],
  ['company.', 'Add your company details'],
  ['individual.', 'Add identification details'],
  ['verification.', 'Verify your identity documents'],
  ['card_payments', 'Confirm card payments with Stripe'],
  ['transfers', 'Confirm payouts with Stripe'],
];

export function requirementLabel(key: string): string {
  for (const [prefix, label] of REQUIREMENT_LABELS) {
    if (key.startsWith(prefix)) {
      return label;
    }
  }
  const humanized = key
    .replace(/[._]+/g, ' ')
    .trim()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
  return humanized || key;
}

const STRIPE_DASHBOARD_URL = 'https://dashboard.stripe.com';

export function PaymentsClient({ state }: { state: ConnectState }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function startSetup() {
    setBusy(true);
    setMessage(null);
    try {
      const result = await startConnectOnboardingAction();
      if (!result.ok) {
        setMessage(result.message);
        return;
      }
      window.location.href = result.data.url;
    } finally {
      setBusy(false);
    }
  }

  async function refresh() {
    setBusy(true);
    setMessage(null);
    try {
      const result = await getConnectStateAction();
      if (!result.ok) {
        setMessage(result.message);
        return;
      }
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  const requirementsBlock =
    state.requirements.length > 0 ? (
      <div className="flex flex-col gap-2">
        <p className="text-sm font-medium text-text-primary">
          Stripe is waiting for:
        </p>
        <ul className="flex flex-col gap-1">
          {state.requirements.map((key) => (
            <li key={key} className="text-sm text-text-secondary">
              {requirementLabel(key)}{' '}
              <code className="text-xs text-text-tertiary">{key}</code>
            </li>
          ))}
        </ul>
      </div>
    ) : null;

  if (!state.accountId) {
    return (
      <div className="flex flex-col gap-4">
        {message ? (
          <p role="status" className="text-sm text-text-secondary">
            {message}
          </p>
        ) : null}
        <p className="text-sm text-text-secondary">
          Not connected yet. Connect a Stripe account so clients can pay
          deposits and fees by card. You&apos;ll finish setup on
          Stripe&apos;s secure site, and Bookwise never touches your
          money — every charge goes straight to your Stripe account.
        </p>
        <p className="text-sm text-text-secondary">
          Until Stripe enables charges, bookings that need a deposit or a
          saved card are turned off with an explanation. Cash and manual
          payments always work.
        </p>
        <div>
          <Button
            type="button"
            variant="primary"
            loading={busy}
            onClick={() => void startSetup()}
          >
            Connect Stripe
          </Button>
        </div>
      </div>
    );
  }

  if (!state.chargesEnabled) {
    return (
      <div className="flex flex-col gap-4">
        {message ? (
          <p role="status" className="text-sm text-text-secondary">
            {message}
          </p>
        ) : null}
        <div className="flex flex-col gap-2 rounded-md border border-warning-border bg-warning-subtle px-3 py-2">
          <p className="text-sm font-medium text-warning-text">
            Stripe needs a few more details before card payments can start
          </p>
          <p className="text-sm text-text-secondary">
            Until Stripe finishes verifying your account, card payments
            are unavailable — bookings that need a deposit or a saved
            card can&apos;t be completed. Cash and manual payments still
            work.
          </p>
        </div>
        {requirementsBlock}
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="primary"
            loading={busy}
            onClick={() => void startSetup()}
          >
            Finish setup
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => void refresh()}
          >
            Refresh status
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {message ? (
        <p role="status" className="text-sm text-text-secondary">
          {message}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="success">Charges enabled</Badge>
        {state.payoutsEnabled ? (
          <Badge tone="success">Payouts enabled</Badge>
        ) : (
          <Badge tone="warning">Payouts pending</Badge>
        )}
      </div>
      <p className="text-sm text-text-secondary">
        Clients can pay deposits, prepayments and fees by card. Payouts
        go straight from Stripe to your bank account.
      </p>
      {requirementsBlock}
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline" size="sm">
          <a
            href={STRIPE_DASHBOARD_URL}
            target="_blank"
            rel="noreferrer"
          >
            Open Stripe dashboard
          </a>
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          loading={busy}
          onClick={() => void refresh()}
        >
          Refresh status
        </Button>
      </div>
    </div>
  );
}
