'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CopyField } from '@/components/ui/copy-field';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import type { MfaFactor } from '@/lib/auth/supabase/auth-port';
import type { ActionResult } from '@/lib/actions/result';

// Two-factor card (account settings): factor list + inline enroll
// (secret + otpauth URI via CopyField — no QR dependency) + 6-digit
// verify. When the auth port is unconfigured (hosted auth not live
// yet) the card says so honestly with the action disabled, instead
// of pretending setup worked.

export interface TwoFactorFormProps {
  factors: MfaFactor[];
  unconfigured: boolean;
  enableTwoFactorAction: () => Promise<
    ActionResult<{ factorId: string; secret: string; uri: string }>
  >;
  verifyTwoFactorAction: (raw: unknown) => Promise<ActionResult<null>>;
  disableTwoFactorAction: (raw: unknown) => Promise<ActionResult<null>>;
}

interface Enrolled {
  factorId: string;
  secret: string;
  uri: string;
}

export function TwoFactorForm({
  factors,
  unconfigured,
  enableTwoFactorAction,
  verifyTwoFactorAction,
  disableTwoFactorAction,
}: TwoFactorFormProps) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [enrolled, setEnrolled] = useState<Enrolled | null>(null);
  const [code, setCode] = useState('');
  const [confirmingDisableId, setConfirmingDisableId] = useState<string | null>(
    null,
  );
  const [pending, startTransition] = useTransition();

  const unverified = factors.find((factor) => factor.status !== 'verified');
  const pendingFactorId = enrolled?.factorId ?? unverified?.id ?? null;

  function enroll() {
    setError(null);
    setNotice(null);
    startTransition(async () => {
      const result = await enableTwoFactorAction();
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setEnrolled(result.data);
      setCode('');
    });
  }

  function verify() {
    if (!pendingFactorId) {
      return;
    }
    setError(null);
    setNotice(null);
    startTransition(async () => {
      const result = await verifyTwoFactorAction({
        factorId: pendingFactorId,
        code: code.trim(),
      });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setEnrolled(null);
      setCode('');
      setNotice('Two-factor authentication is on.');
      router.refresh();
    });
  }

  function disable(factorId: string) {
    setError(null);
    setNotice(null);
    startTransition(async () => {
      const result = await disableTwoFactorAction({ factorId });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setConfirmingDisableId(null);
      setNotice('Two-factor authentication turned off for that factor.');
      router.refresh();
    });
  }

  if (unconfigured) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm text-text-secondary">
          Two-factor setup opens with hosted auth.
        </p>
        <div>
          <Button type="button" disabled>
            Set up two-factor authentication
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {error ? <Alert variant="danger">{error}</Alert> : null}
      {notice ? <Alert variant="success">{notice}</Alert> : null}

      {factors.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {factors.map((factor) => (
            <li
              key={factor.id}
              className="flex flex-wrap items-center gap-3 rounded-md border border-border-subtle bg-bg-surface px-3 py-2"
            >
              <span className="flex-1 text-sm text-text-primary">
                Authenticator app
                {factor.friendlyName ? ` — ${factor.friendlyName}` : ''}
              </span>
              <Badge
                tone={factor.status === 'verified' ? 'success' : 'warning'}
              >
                {factor.status === 'verified' ? 'On' : 'Not finished'}
              </Badge>
              {confirmingDisableId === factor.id ? (
                <>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={pending}
                    onClick={() => setConfirmingDisableId(null)}
                  >
                    Keep
                  </Button>
                  <Button
                    type="button"
                    variant="danger"
                    size="sm"
                    loading={pending}
                    onClick={() => disable(factor.id)}
                  >
                    Turn off
                  </Button>
                </>
              ) : (
                <Button
                  type="button"
                  variant="danger-ghost"
                  size="sm"
                  disabled={pending}
                  onClick={() => setConfirmingDisableId(factor.id)}
                >
                  Turn off
                </Button>
              )}
            </li>
          ))}
        </ul>
      ) : null}

      {pendingFactorId ? (
        <div className="flex flex-col gap-4">
          {enrolled ? (
            <>
              <p className="text-sm text-text-secondary">
                Add this secret to your authenticator app (or paste the setup
                key), then enter the 6-digit code to finish.
              </p>
              <CopyField
                id="totp-secret"
                label="Secret key"
                value={enrolled.secret}
                revealable
              />
              <CopyField
                id="totp-uri"
                label="Setup URI (otpauth)"
                value={enrolled.uri}
              />
            </>
          ) : (
            <p className="text-sm text-text-secondary">
              Finish setup: enter the current 6-digit code from your
              authenticator app.
            </p>
          )}
          <Field id="totp-code" label="6-digit code" required>
            <Input
              id="totp-code"
              type="text"
              autoComplete="one-time-code"
              inputMode="numeric"
              maxLength={6}
              value={code}
              disabled={pending}
              onChange={(event) => setCode(event.target.value)}
            />
          </Field>
          <div>
            <Button type="button" loading={pending} onClick={verify}>
              Verify and turn on
            </Button>
          </div>
        </div>
      ) : (
        <div>
          <Button type="button" loading={pending} onClick={enroll}>
            Set up two-factor authentication
          </Button>
        </div>
      )}
    </div>
  );
}
