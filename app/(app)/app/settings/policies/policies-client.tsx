'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  createPolicyVersionAction,
  previewPolicyTextAction,
} from '@/lib/actions/policies';
import type { PolicyRow } from '@/lib/domain/booking/policy';
import type { FeeType } from '@/lib/domain/policies/evaluate';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

// S14 policy editor: fields prefilled from the current version, a
// LIVE preview of the exact client-facing text (server-rendered via
// previewPolicyTextAction), and a save that creates the next version
// — the warning line states the new number and how many existing
// appointments keep the current one BEFORE saving. Fee values ride
// minor units (fixed) / whole percent (percent → bps) — shortcut:
// whole-percent only, <1% fees need the bps field added when asked.
export interface PoliciesClientProps {
  current: (PolicyRow & { appointmentCount: number }) | null;
  canWrite: boolean;
}

type FeeKind = FeeType;

const DEFAULT_TERMS_TEXT =
  'Free cancellation until 24 hours before the appointment. ' +
  'No cancellation fee is charged at this time.';

function feeValueString(
  feeType: FeeKind,
  valueMinor: number | null,
  valueBps: number | null,
): string {
  if (feeType === 'fixed') {
    return valueMinor === null ? '' : String(valueMinor);
  }
  if (feeType === 'percent') {
    return valueBps === null ? '' : String(valueBps / 100);
  }
  return '';
}

function parseNonNegativeInt(value: string): number | null {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  return Number(trimmed);
}

export function PoliciesClient({ current, canWrite }: PoliciesClientProps) {
  const router = useRouter();
  const [termsText, setTermsText] = useState(
    current?.terms_text ?? DEFAULT_TERMS_TEXT,
  );
  const [freeHours, setFreeHours] = useState(
    String(current?.free_cancellation_hours ?? 24),
  );
  const [lateFeeType, setLateFeeType] = useState<FeeKind>(
    current?.late_fee_type ?? 'none',
  );
  const [lateFeeValue, setLateFeeValue] = useState(
    feeValueString(
      current?.late_fee_type ?? 'none',
      current?.late_fee_value_minor ?? null,
      current?.late_fee_value_bps ?? null,
    ),
  );
  const [noShowFeeType, setNoShowFeeType] = useState<FeeKind>(
    current?.no_show_fee_type ?? 'none',
  );
  const [noShowFeeValue, setNoShowFeeValue] = useState(
    feeValueString(
      current?.no_show_fee_type ?? 'none',
      current?.no_show_fee_value_minor ?? null,
      current?.no_show_fee_value_bps ?? null,
    ),
  );
  const [freeReschedules, setFreeReschedules] = useState(
    String(current?.free_reschedules ?? 2),
  );
  const [rescheduleMinHours, setRescheduleMinHours] = useState(
    String(current?.reschedule_min_hours ?? 0),
  );

  const [preview, setPreview] = useState<{ text: string; hash: string } | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [savedVersion, setSavedVersion] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const currentVersion = current?.version ?? 0;
  const nextVersion = currentVersion + 1;
  const affectedCount = current?.appointmentCount ?? 0;
  const showEnforcementWarning =
    lateFeeType !== 'none' || noShowFeeType !== 'none';

  function feeFields(type: FeeKind, value: string) {
    if (type === 'fixed') {
      return {
        valueMinor: parseNonNegativeInt(value) ?? 0,
        valueBps: null as number | null,
      };
    }
    if (type === 'percent') {
      const percent = Number(value.trim());
      return {
        valueMinor: null as number | null,
        valueBps: Number.isFinite(percent)
          ? Math.round(percent * 100)
          : null,
      };
    }
    return { valueMinor: null as number | null, valueBps: null as number | null };
  }

  function buildPayload() {
    const late = feeFields(lateFeeType, lateFeeValue);
    const noShow = feeFields(noShowFeeType, noShowFeeValue);
    return {
      termsText,
      freeCancellationHours: parseNonNegativeInt(freeHours) ?? 0,
      lateFeeType,
      lateFeeValueMinor: late.valueMinor,
      lateFeeValueBps: late.valueBps,
      noShowFeeType,
      noShowFeeValueMinor: noShow.valueMinor,
      noShowFeeValueBps: noShow.valueBps,
      freeReschedules: parseNonNegativeInt(freeReschedules) ?? 0,
      rescheduleMinHours: parseNonNegativeInt(rescheduleMinHours) ?? 0,
    };
  }

  useEffect(() => {
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
    }
    if (!termsText.trim()) {
      setPreview(null);
      return;
    }
    debounceRef.current = setTimeout(() => {
      void (async () => {
        const result = await previewPolicyTextAction(buildPayload());
        if (result.ok) {
          setPreview(result.data);
        }
      })();
    }, 300);
    return () => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
      }
    };
    // Rebuilds from the field state on every change (debounced above).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    termsText,
    freeHours,
    lateFeeType,
    lateFeeValue,
    noShowFeeType,
    noShowFeeValue,
    freeReschedules,
    rescheduleMinHours,
  ]);

  async function save(): Promise<void> {
    if (saving || !canWrite) {
      return;
    }
    setSaving(true);
    setError(null);
    setSavedVersion(null);
    const result = await createPolicyVersionAction(buildPayload());
    setSaving(false);
    if (result.ok) {
      setSavedVersion(result.data.version);
      router.refresh();
      return;
    }
    setError(result.message);
  }

  const disabled = !canWrite;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4">
        <Field id="policy-free-hours" label="Free cancellation until (hours before)">
          <Input
            type="number"
            min={0}
            max={720}
            value={freeHours}
            disabled={disabled}
            onChange={(event) => setFreeHours(event.target.value)}
          />
        </Field>

        <fieldset className="flex flex-col gap-2" disabled={disabled}>
          <legend className="text-sm font-medium text-text-primary">
            Late cancellation fee
          </legend>
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-sm text-text-secondary">
              Type
              <select
                aria-label="Late cancellation fee type"
                value={lateFeeType}
                onChange={(event) =>
                  setLateFeeType(event.target.value as FeeKind)
                }
                className="h-11 rounded-md border border-border-default bg-bg-surface px-3 text-base text-text-primary"
              >
                <option value="none">No fee</option>
                <option value="percent">Percent of the service</option>
                <option value="fixed">Fixed amount</option>
                <option value="full">Full service price</option>
              </select>
            </label>
            {lateFeeType === 'percent' ? (
              <label className="flex flex-col gap-1 text-sm text-text-secondary">
                Percent
                <Input
                  type="number"
                  min={0}
                  max={100}
                  value={lateFeeValue}
                  onChange={(event) => setLateFeeValue(event.target.value)}
                />
              </label>
            ) : null}
            {lateFeeType === 'fixed' ? (
              <label className="flex flex-col gap-1 text-sm text-text-secondary">
                Amount (minor units, e.g. cents)
                <Input
                  type="number"
                  min={0}
                  value={lateFeeValue}
                  onChange={(event) => setLateFeeValue(event.target.value)}
                />
              </label>
            ) : null}
          </div>
        </fieldset>

        <fieldset className="flex flex-col gap-2" disabled={disabled}>
          <legend className="text-sm font-medium text-text-primary">
            No-show fee
          </legend>
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-sm text-text-secondary">
              Type
              <select
                aria-label="No-show fee type"
                value={noShowFeeType}
                onChange={(event) =>
                  setNoShowFeeType(event.target.value as FeeKind)
                }
                className="h-11 rounded-md border border-border-default bg-bg-surface px-3 text-base text-text-primary"
              >
                <option value="none">No fee</option>
                <option value="percent">Percent of the service</option>
                <option value="fixed">Fixed amount</option>
                <option value="full">Full service price</option>
              </select>
            </label>
            {noShowFeeType === 'percent' ? (
              <label className="flex flex-col gap-1 text-sm text-text-secondary">
                Percent
                <Input
                  type="number"
                  min={0}
                  max={100}
                  value={noShowFeeValue}
                  onChange={(event) => setNoShowFeeValue(event.target.value)}
                />
              </label>
            ) : null}
            {noShowFeeType === 'fixed' ? (
              <label className="flex flex-col gap-1 text-sm text-text-secondary">
                Amount (minor units, e.g. cents)
                <Input
                  type="number"
                  min={0}
                  value={noShowFeeValue}
                  onChange={(event) => setNoShowFeeValue(event.target.value)}
                />
              </label>
            ) : null}
          </div>
        </fieldset>

        <div className="flex flex-wrap gap-4">
          <Field id="policy-free-reschedules" label="Free reschedules">
            <Input
              type="number"
              min={0}
              value={freeReschedules}
              disabled={disabled}
              onChange={(event) => setFreeReschedules(event.target.value)}
            />
          </Field>
          <Field
            id="policy-reschedule-min-hours"
            label="Reschedule at least (hours before)"
          >
            <Input
              type="number"
              min={0}
              value={rescheduleMinHours}
              disabled={disabled}
              onChange={(event) => setRescheduleMinHours(event.target.value)}
            />
          </Field>
        </div>

        <Field id="policy-terms" label="Client-facing terms">
          <Textarea
            rows={4}
            value={termsText}
            disabled={disabled}
            onChange={(event) => setTermsText(event.target.value)}
          />
        </Field>
      </div>

      <div className="flex flex-col gap-2">
        <p className="text-sm font-semibold text-text-primary">
          Preview of the client-facing text
        </p>
        <div className="rounded-md border border-border-subtle bg-bg-surface p-4">
          <p className="text-base text-text-primary">
            {preview?.text ?? 'Start typing the terms to see the preview.'}
          </p>
        </div>
        <p className="text-xs text-text-secondary">
          Terms hash: {preview?.hash ?? current?.renderedHash ?? '—'}
        </p>
      </div>

      {showEnforcementWarning ? (
        <p
          role="note"
          className="rounded-md border border-border-default bg-bg-surface p-3 text-sm text-text-primary"
        >
          Without a saved card or a deposit, this policy can&apos;t be
          enforced.
        </p>
      ) : null}

      {error ? (
        <p
          role="alert"
          className="rounded-md border border-border-danger bg-danger-subtle p-3 text-sm text-text-primary"
        >
          {error}
        </p>
      ) : null}
      {savedVersion !== null ? (
        <p role="status" className="text-sm text-text-primary">
          Saved as version {savedVersion}. New bookings use it
          immediately.
        </p>
      ) : null}

      <div className="flex flex-col gap-2">
        <p className="text-sm text-text-secondary">
          {current
            ? `This creates version ${nextVersion}. ${affectedCount} existing ${affectedCount === 1 ? 'appointment keeps' : 'appointments keep'} v${currentVersion}.`
            : `This creates version ${nextVersion}.`}
        </p>
        <div>
          <Button
            type="button"
            disabled={disabled}
            loading={saving}
            onClick={save}
          >
            Save as version {nextVersion}
          </Button>
        </div>
        {!canWrite ? (
          <p className="text-sm text-text-secondary">
            Only owners and managers can change policies.
          </p>
        ) : null}
      </div>
    </div>
  );
}
