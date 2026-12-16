'use server';

import {
  cancelByTokenHandler,
  createHoldHandler,
  getFormByTokenHandler,
  getPublicAvailabilityHandler,
  previewManageHandler,
  rescheduleByTokenHandler,
  submitBookingHandler,
  submitFormByTokenHandler,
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
  return submitBookingHandler({}, raw);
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
