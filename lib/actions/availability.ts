'use server';

import { revalidatePath } from 'next/cache';
import {
  decideTimeOffHandler,
  deleteOverrideHandler,
  previewAvailabilityChangeHandler,
  requestTimeOffHandler,
  saveAvailabilityRulesHandler,
  upsertOverrideHandler,
} from './handlers';

// Thin wrappers over the availability-editor handler cores in
// lib/actions/handlers.ts (gate order lives there: capability before
// parse, own-or-all inside the transaction). Mutations revalidate
// /app/availability after the core returns ok, outside runAction's
// conversion boundary; the preview is a read and never revalidates.

export async function saveAvailabilityRulesAction(
  raw: unknown,
): Promise<Awaited<ReturnType<typeof saveAvailabilityRulesHandler>>> {
  const result = await saveAvailabilityRulesHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/availability');
  }
  return result;
}

export async function upsertOverrideAction(
  raw: unknown,
): Promise<Awaited<ReturnType<typeof upsertOverrideHandler>>> {
  const result = await upsertOverrideHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/availability');
  }
  return result;
}

export async function deleteOverrideAction(
  raw: unknown,
): Promise<Awaited<ReturnType<typeof deleteOverrideHandler>>> {
  const result = await deleteOverrideHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/availability');
  }
  return result;
}

export async function requestTimeOffAction(
  raw: unknown,
): Promise<Awaited<ReturnType<typeof requestTimeOffHandler>>> {
  const result = await requestTimeOffHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/availability');
  }
  return result;
}

export async function decideTimeOffAction(
  raw: unknown,
): Promise<Awaited<ReturnType<typeof decideTimeOffHandler>>> {
  const result = await decideTimeOffHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/availability');
  }
  return result;
}

export async function previewAvailabilityChangeAction(
  raw: unknown,
): Promise<Awaited<ReturnType<typeof previewAvailabilityChangeHandler>>> {
  return previewAvailabilityChangeHandler({}, raw);
}
