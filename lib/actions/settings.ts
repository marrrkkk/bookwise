'use server';

import { revalidatePath } from 'next/cache';
import {
  createLocationHandler,
  deleteLocationHandler,
  updateBusinessSettingsHandler,
  updateLocationHandler,
  updateProfileHandler,
} from './handlers';
import type { ActionResult } from './result';

// Settings wrappers over the handler cores (lib/actions/handlers.ts):
// business fields, locations, and the self account update (profile
// + theme/density/timezone/locale preferences — updateProfileHandler
// already carries those strict-schema fields, so "update account"
// is its alias here for the settings surface).

export async function updateBusinessSettingsAction(
  raw: unknown,
): Promise<ActionResult<{ changedFields: string[] }>> {
  const result = await updateBusinessSettingsHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/settings/business');
    revalidatePath('/app');
  }
  return result;
}

export async function createLocationAction(
  raw: unknown,
): Promise<ActionResult<{ locationId: string }>> {
  const result = await createLocationHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/settings/locations');
    revalidatePath('/app/onboarding');
  }
  return result;
}

export async function updateLocationAction(
  raw: unknown,
): Promise<ActionResult<{ locationId: string }>> {
  const result = await updateLocationHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/settings/locations');
    revalidatePath('/app/onboarding');
  }
  return result;
}

export async function deleteLocationAction(
  raw: unknown,
): Promise<
  ActionResult<{ deleted: true; futureAppointments: number }>
> {
  const result = await deleteLocationHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/settings/locations');
  }
  return result;
}

export async function updateAccountAction(
  raw: unknown,
): Promise<ActionResult<{ updated: boolean }>> {
  const result = await updateProfileHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/settings/account');
    revalidatePath('/app');
  }
  return result;
}
