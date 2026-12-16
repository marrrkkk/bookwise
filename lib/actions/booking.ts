'use server';

import {
  cancelByTokenHandler,
  createHoldHandler,
  getBookingPaymentStatusHandler,
  getFormByTokenHandler,
  getPublicAvailabilityHandler,
  previewManageHandler,
  rescheduleByTokenHandler,
  submitBookingHandler,
  submitFormByTokenHandler,
  trackFunnelHandler,
} from './booking-handlers';

// Thin public-booking wrappers over the handler cores in
// lib/actions/booking-handlers.ts. No session, no revalidation: the
// public pages own their cache (30s availability cache lives in the
// scheduling domain and busts on booking writes).

export async function getPublicAvailabilityAction(raw: unknown) {
  return getPublicAvailabilityHandler({}, raw);
}

export async function createHoldAction(raw: unknown) {
  return createHoldHandler({}, raw);
}

export async function submitBookingAction(raw: unknown) {
  // Ruling-14 evidence fields for the policy snapshot: read from the
  // request headers here (the handler core stays framework-free).
  const { headers } = await import('next/headers');
  const requestHeaders = await headers();
  const forwardedFor = requestHeaders.get('x-forwarded-for');
  return submitBookingHandler(
    {
      getClientMeta: () => ({
        ip:
          forwardedFor?.split(',')[0]?.trim() ??
          requestHeaders.get('x-real-ip') ??
          null,
        userAgent: requestHeaders.get('user-agent') ?? null,
      }),
    },
    raw,
  );
}

// Phase 9 payment poll: after a charge_now confirmPayment or a
// save_card confirmSetup, step 4 polls until the webhook consumes /
// confirms (see getBookingPaymentStatusHandler).
export async function getBookingPaymentStatusAction(raw: unknown) {
  return getBookingPaymentStatusHandler({}, raw);
}

export async function previewManageAction(raw: unknown) {
  return previewManageHandler({}, raw);
}

export async function cancelByTokenAction(raw: unknown) {
  return cancelByTokenHandler({}, raw);
}

export async function rescheduleByTokenAction(raw: unknown) {
  return rescheduleByTokenHandler({}, raw);
}

export async function getFormByTokenAction(raw: unknown) {
  return getFormByTokenHandler({}, raw);
}

export async function submitIntakeFormAction(raw: unknown) {
  return submitFormByTokenHandler({}, raw);
}

// Phase 10 funnel beacon: client step transitions (service/staff/
// date/details). Fire-and-forget from steps-client; no PII crosses.
export async function trackFunnelAction(raw: unknown) {
  return trackFunnelHandler({}, raw);
}
