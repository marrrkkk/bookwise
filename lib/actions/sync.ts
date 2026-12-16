'use server';

import { revalidatePath } from 'next/cache';
import {
  disconnectCalendarHandler,
  resolveSyncConflictHandler,
  setBlockSuppressedHandler,
} from './handlers';

// Thin wrappers over the Phase 8 sync cores in lib/actions/
// handlers.ts (capability-before-parse and own-scoping live there).
// Mutations revalidate the calendar (conflict banner) and the
// integrations settings page after the core returns ok.

export async function disconnectCalendarAction(raw: unknown) {
  const result = await disconnectCalendarHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/settings/integrations');
    revalidatePath('/app/calendar');
  }
  return result;
}

export async function resolveSyncConflictAction(raw: unknown) {
  const result = await resolveSyncConflictHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/calendar');
  }
  return result;
}

export async function setBlockSuppressedAction(raw: unknown) {
  const result = await setBlockSuppressedHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/calendar');
    revalidatePath('/app/settings/integrations');
  }
  return result;
}
