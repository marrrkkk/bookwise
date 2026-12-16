'use server';

import { revalidatePath } from 'next/cache';
import {
  addServiceToAppointmentHandler,
  cancelAppointmentHandler,
  cancelClassSessionHandler,
  cancelSeriesHandler,
  chargeNoShowFeeHandler,
  checkInAppointmentHandler,
  completeAppointmentHandler,
  confirmAppointmentHandler,
  createAppointmentHandler,
  createCalendarBlockHandler,
  createClassSessionHandler,
  createSeriesHandler,
  createWalkInHandler,
  deleteCalendarBlockHandler,
  getAppointmentTransitionsHandler,
  getMemberAvailabilityHandler,
  issueManageTokenHandler,
  markNoShowAppointmentHandler,
  moveAppointmentHandler,
  searchClientsHandler,
  sendFeePaymentLinkHandler,
  setAppointmentNotesHandler,
  shortenAppointmentHandler,
  waiveNoShowFeeHandler,
} from './handlers';

// Thin wrappers over the Phase 6 handler cores in lib/actions/
// handlers.ts (capability-before-parse and own-scoping live there).
// Mutations revalidate /app/calendar after the core returns ok,
// outside runAction's conversion boundary; reads never revalidate.
// Loaders (loadCalendarData / loadAppointmentDrawerData) stay
// server-only imports for pages — they are not actions.

export async function createAppointmentAction(raw: unknown) {
  const result = await createAppointmentHandler({}, raw);
  if (result.ok) revalidatePath('/app/calendar');
  return result;
}

export async function createWalkInAction(raw: unknown) {
  const result = await createWalkInHandler({}, raw);
  if (result.ok) revalidatePath('/app/calendar');
  return result;
}

export async function moveAppointmentAction(raw: unknown) {
  const result = await moveAppointmentHandler({}, raw);
  if (result.ok) revalidatePath('/app/calendar');
  return result;
}

export async function addServiceToAppointmentAction(raw: unknown) {
  const result = await addServiceToAppointmentHandler({}, raw);
  if (result.ok) revalidatePath('/app/calendar');
  return result;
}

export async function shortenAppointmentAction(raw: unknown) {
  const result = await shortenAppointmentHandler({}, raw);
  if (result.ok) revalidatePath('/app/calendar');
  return result;
}

export async function setAppointmentNotesAction(raw: unknown) {
  const result = await setAppointmentNotesHandler({}, raw);
  if (result.ok) revalidatePath('/app/calendar');
  return result;
}

export async function confirmAppointmentAction(raw: unknown) {
  const result = await confirmAppointmentHandler({}, raw);
  if (result.ok) revalidatePath('/app/calendar');
  return result;
}

export async function checkInAppointmentAction(raw: unknown) {
  const result = await checkInAppointmentHandler({}, raw);
  if (result.ok) revalidatePath('/app/calendar');
  return result;
}

export async function completeAppointmentAction(raw: unknown) {
  const result = await completeAppointmentHandler({}, raw);
  if (result.ok) revalidatePath('/app/calendar');
  return result;
}

export async function markNoShowAppointmentAction(raw: unknown) {
  const result = await markNoShowAppointmentHandler({}, raw);
  if (result.ok) revalidatePath('/app/calendar');
  return result;
}

export async function cancelAppointmentAction(raw: unknown) {
  const result = await cancelAppointmentHandler({}, raw);
  if (result.ok) revalidatePath('/app/calendar');
  return result;
}

export async function getAppointmentTransitionsAction(raw: unknown) {
  return getAppointmentTransitionsHandler({}, raw);
}

export async function createSeriesAction(raw: unknown) {
  const result = await createSeriesHandler({}, raw);
  if (result.ok) revalidatePath('/app/calendar');
  return result;
}

export async function cancelSeriesAction(raw: unknown) {
  const result = await cancelSeriesHandler({}, raw);
  if (result.ok) revalidatePath('/app/calendar');
  return result;
}

export async function createClassSessionAction(raw: unknown) {
  const result = await createClassSessionHandler({}, raw);
  if (result.ok) revalidatePath('/app/calendar');
  return result;
}

export async function cancelClassSessionAction(raw: unknown) {
  const result = await cancelClassSessionHandler({}, raw);
  if (result.ok) revalidatePath('/app/calendar');
  return result;
}

export async function createCalendarBlockAction(raw: unknown) {
  const result = await createCalendarBlockHandler({}, raw);
  if (result.ok) revalidatePath('/app/calendar');
  return result;
}

export async function deleteCalendarBlockAction(raw: unknown) {
  const result = await deleteCalendarBlockHandler({}, raw);
  if (result.ok) revalidatePath('/app/calendar');
  return result;
}

export async function searchClientsAction(raw: unknown) {
  return searchClientsHandler({}, raw);
}

export async function getMemberAvailabilityAction(raw: unknown) {
  return getMemberAvailabilityHandler({}, raw);
}

export async function issueManageTokenAction(raw: unknown) {
  const result = await issueManageTokenHandler({}, raw);
  if (result.ok) revalidatePath('/app/calendar');
  return result;
}

// Phase 9 M6 fee prompt actions (drawer Charge/Waive + the
// send-payment-link task surrogate).
export async function chargeNoShowFeeAction(raw: unknown) {
  const result = await chargeNoShowFeeHandler({}, raw);
  if (result.ok) revalidatePath('/app/calendar');
  return result;
}

export async function waiveNoShowFeeAction(raw: unknown) {
  const result = await waiveNoShowFeeHandler({}, raw);
  if (result.ok) revalidatePath('/app/calendar');
  return result;
}

export async function sendFeePaymentLinkAction(raw: unknown) {
  const result = await sendFeePaymentLinkHandler({}, raw);
  if (result.ok) revalidatePath('/app/calendar');
  return result;
}
