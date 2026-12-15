'use server';

import {
  cancelByTokenHandler,
  createHoldHandler,
  getPublicAvailabilityHandler,
  previewManageHandler,
  rescheduleByTokenHandler,
  submitBookingHandler,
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
