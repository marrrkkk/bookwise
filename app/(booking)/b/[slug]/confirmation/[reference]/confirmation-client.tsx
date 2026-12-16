'use client';

import { useEffect, useState } from 'react';
import { Temporal } from 'temporal-polyfill';
import {
  getFormByTokenAction,
  previewManageAction,
} from '@/lib/actions/booking';
import type { PreviewManageData } from '@/lib/actions/booking-handlers';
import { Button } from '@/components/ui/button';
import { Card, CardBody } from '@/components/ui/card';
import { formatMoney } from '@/lib/format/money';

// Confirmation (S05): renders the committed appointment read through
// the manage token the booking flow stored in sessionStorage. With
// no token (refresh, direct visit, new device) the page stays honest
// and minimal — booked, reference, check your email — because the
// committed row is only reachable with that token server-side.
const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;
const WEEKDAY_SHORT = [
  'Mon',
  'Tue',
  'Wed',
  'Thu',
  'Fri',
  'Sat',
  'Sun',
] as const;

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function wall12(hour: number, minute: number): string {
  const suffix = hour < 12 ? 'am' : 'pm';
  return `${hour % 12 === 0 ? 12 : hour % 12}:${pad2(minute)} ${suffix}`;
}

function formatDateTime(instantISO: string, timeZone: string): string {
  const zoned = Temporal.Instant.from(instantISO).toZonedDateTimeISO(timeZone);
  return `${WEEKDAY_SHORT[zoned.dayOfWeek - 1]} ${zoned.day} ${MONTH_SHORT[zoned.month - 1]}, ${wall12(zoned.hour, zoned.minute)}`;
}

function formatDate(instantISO: string, timeZone: string): string {
  const zoned = Temporal.Instant.from(instantISO).toZonedDateTimeISO(timeZone);
  return `${WEEKDAY_SHORT[zoned.dayOfWeek - 1]} ${zoned.day} ${MONTH_SHORT[zoned.month - 1]} ${zoned.year}`;
}

function formatRange(
  startISO: string,
  endISO: string,
  timeZone: string,
): string {
  const start = Temporal.Instant.from(startISO).toZonedDateTimeISO(timeZone);
  const end = Temporal.Instant.from(endISO).toZonedDateTimeISO(timeZone);
  return `${wall12(start.hour, start.minute)} – ${wall12(end.hour, end.minute)} (${timeZone})`;
}

export interface ConfirmationClientProps {
  slug: string;
  reference: string;
  currency: string;
  tenantName: string;
  tenantPhone: string | null;
  staffNameById: Record<string, string>;
  locationById: Record<string, { name: string; address: string | null }>;
}

export function ConfirmationClient({
  slug,
  reference,
  currency,
  tenantName,
  tenantPhone,
  staffNameById,
  locationById,
}: ConfirmationClientProps) {
  const [view, setView] = useState<PreviewManageData | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  // Additive (F4): required intake form still outstanding for this
  // booking (token-derived, only knowable client-side here).
  const [hasFormOutstanding, setHasFormOutstanding] = useState(false);

  useEffect(() => {
    let stored: string | null = null;
    try {
      stored = window.sessionStorage.getItem(`bw-manage:${reference}`);
    } catch {
      stored = null;
    }
    if (!stored) {
      setLoaded(true);
      return;
    }
    setToken(stored);
    let cancelled = false;
    void (async () => {
      const formResult = await getFormByTokenAction({ token: stored });
      if (!cancelled && formResult.ok) {
        setHasFormOutstanding(formResult.data.hasOutstanding);
      }
      const result = await previewManageAction({ token: stored });
      if (cancelled) {
        return;
      }
      if (result.ok && result.data.appointmentId === reference) {
        setView(result.data);
      }
      setLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [reference]);

  const location = view ? locationById[view.locationId] : undefined;
  const staffName = view ? staffNameById[view.staffProfileId] : undefined;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col items-center gap-2 text-center">
        <span
          aria-hidden="true"
          className="flex h-12 w-12 items-center justify-center rounded-full bg-success-subtle text-xl font-semibold text-text-success"
        >
          ✓
        </span>
        <h1 className="text-5xl font-semibold text-text-primary">
          You're booked
        </h1>
        <p className="text-base text-text-secondary">
          {view
            ? "We'll email a confirmation."
            : loaded
              ? 'Check your email for your confirmation and your manage link.'
              : 'Your booking is confirmed.'}
        </p>
      </div>

      {view ? (
        <>
          <Card>
            <CardBody className="flex flex-col gap-3">
              <div className="flex items-baseline justify-between gap-3">
                <p className="text-sm text-text-secondary">Service</p>
                <p className="text-right text-base text-text-primary">
                  {view.serviceName}
                  <span className="font-numeric text-text-secondary">
                    {' · '}
                    {formatMoney(view.priceMinor, currency)}
                  </span>
                </p>
              </div>
              <div className="flex items-start justify-between gap-3">
                <p className="text-sm text-text-secondary">When</p>
                <p className="text-right text-base text-text-primary">
                  {formatDate(view.startAt, view.timezone)}
                  <span className="block text-sm text-text-secondary">
                    {formatRange(view.startAt, view.endAt, view.timezone)}
                  </span>
                </p>
              </div>
              {staffName ? (
                <div className="flex items-baseline justify-between gap-3">
                  <p className="text-sm text-text-secondary">With</p>
                  <p className="text-right text-base text-text-primary">
                    {staffName}
                  </p>
                </div>
              ) : null}
              {location ? (
                <div className="flex items-baseline justify-between gap-3">
                  <p className="text-sm text-text-secondary">Where</p>
                  <p className="text-right text-base text-text-primary">
                    {[location.name, location.address]
                      .filter(Boolean)
                      .join(', ')}
                  </p>
                </div>
              ) : null}
              <div className="flex items-baseline justify-between gap-3">
                <p className="text-sm text-text-secondary">Pay</p>
                <p className="text-right text-base text-text-primary">
                  {formatMoney(view.priceMinor, currency)} at the visit
                  {view.addonsTotalMinor > 0 ? (
                    <span className="block text-sm text-text-secondary">
                      Add-ons {formatMoney(view.addonsTotalMinor, currency)}
                    </span>
                  ) : null}
                </p>
              </div>
            </CardBody>
          </Card>

          {view.freeUntil ? (
            <div className="flex flex-col gap-1">
              <p className="text-sm font-semibold text-text-primary">
                Cancellation policy
              </p>
              <p className="text-sm text-text-secondary">
                Free cancellation until{' '}
                {formatDateTime(view.freeUntil, view.timezone)}.
              </p>
            </div>
          ) : null}

          <div className="flex flex-col gap-2 sm:flex-row sm:justify-center">
            {token ? (
              <Button asChild variant="secondary">
                <a
                  href={`/b/${slug}/calendar.ics?appointment=${view.appointmentId}&token=${encodeURIComponent(token)}`}
                >
                  Add to calendar
                </a>
              </Button>
            ) : null}
            {token ? (
              <Button asChild variant="secondary">
                <a href={`/b/${slug}/manage/${encodeURIComponent(token)}`}>
                  Manage booking
                </a>
              </Button>
            ) : null}
            {token && hasFormOutstanding ? (
              <Button asChild>
                <a
                  href={`/b/${slug}/manage/${encodeURIComponent(token)}/form`}
                  data-testid="confirmation-form-link"
                >
                  Complete your intake form
                </a>
              </Button>
            ) : null}
          </div>
        </>
      ) : (
        <p className="text-center text-sm text-text-secondary">
          Reference {reference}
        </p>
      )}

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle pt-4 text-sm text-text-secondary">
        <p className="min-w-0">
          {tenantName}
          {location?.address ? ` · ${location.address}` : ''}
          {tenantPhone ? ` · ${tenantPhone}` : ''}
        </p>
        <a className="text-text-brand underline" href={`/b/${slug}`}>
          Book again →
        </a>
      </footer>
    </div>
  );
}
