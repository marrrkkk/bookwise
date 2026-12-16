'use server';

import { revalidatePath } from 'next/cache';
import {
  addVisitLineHandler,
  finaliseVisitHandler,
  getVisitHandler,
  listSalesVisitsHandler,
  openVisitForAppointmentHandler,
  openWalkInVisitHandler,
  prepareVisitCardPaymentHandler,
  refundPaymentHandler,
  removeVisitLineHandler,
  setVisitDiscountHandler,
  setVisitTipHandler,
  shiftReportHandler,
} from './handlers';

// Sales wrappers (Phase 9 M5) over the handler cores in handlers.ts.
// Mutations revalidate /app/sales after the core returns ok; finalise
// and refund also revalidate /app/calendar (the appointment completed
// / visit status changed under it). Reads never revalidate.

export async function openVisitForAppointmentAction(raw: unknown) {
  const result = await openVisitForAppointmentHandler({}, raw);
  if (result.ok) revalidatePath('/app/sales');
  return result;
}

export async function getVisitAction(raw: unknown) {
  return getVisitHandler({}, raw);
}

export async function addVisitLineAction(raw: unknown) {
  const result = await addVisitLineHandler({}, raw);
  if (result.ok) revalidatePath('/app/sales');
  return result;
}

export async function removeVisitLineAction(raw: unknown) {
  const result = await removeVisitLineHandler({}, raw);
  if (result.ok) revalidatePath('/app/sales');
  return result;
}

export async function setVisitDiscountAction(raw: unknown) {
  const result = await setVisitDiscountHandler({}, raw);
  if (result.ok) revalidatePath('/app/sales');
  return result;
}

export async function setVisitTipAction(raw: unknown) {
  const result = await setVisitTipHandler({}, raw);
  if (result.ok) revalidatePath('/app/sales');
  return result;
}

export async function prepareVisitCardPaymentAction(raw: unknown) {
  return prepareVisitCardPaymentHandler({}, raw);
}

export async function finaliseVisitAction(raw: unknown) {
  const result = await finaliseVisitHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/sales');
    revalidatePath('/app/calendar');
  }
  return result;
}

export async function refundPaymentAction(raw: unknown) {
  const result = await refundPaymentHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/sales');
    revalidatePath('/app/calendar');
  }
  return result;
}

export async function openWalkInVisitAction(raw: unknown) {
  const result = await openWalkInVisitHandler({}, raw);
  if (result.ok) revalidatePath('/app/sales');
  return result;
}

export async function listSalesVisitsAction(raw?: unknown) {
  return listSalesVisitsHandler({}, raw);
}

export async function shiftReportAction(raw: unknown) {
  return shiftReportHandler({}, raw);
}
