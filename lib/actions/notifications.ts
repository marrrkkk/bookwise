'use server';

import { revalidatePath } from 'next/cache';
import {
  sendTestNotificationHandler,
  setSmsEnabledHandler,
  updateTemplateHandler,
} from './handlers';

// Thin wrappers over the notification cores in lib/actions/handlers.ts
// (capability-before-parse lives there). Reads go through the
// loadNotificationsData loader on the page; mutations revalidate here.

export async function updateTemplateAction(raw: unknown) {
  const result = await updateTemplateHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/settings/notifications');
  }
  return result;
}

export async function setSmsEnabledAction(raw: unknown) {
  const result = await setSmsEnabledHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/settings/notifications');
  }
  return result;
}

export async function sendTestNotificationAction(raw?: unknown) {
  const result = await sendTestNotificationHandler({}, raw ?? {});
  if (result.ok) {
    revalidatePath('/app/settings/notifications');
  }
  return result;
}
