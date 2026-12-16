'use server';

import { revalidatePath } from 'next/cache';
import {
  archiveFormHandler,
  attachIntakeFormHandler,
  createFormHandler,
  getAppointmentSubmissionHandler,
  getFormWithFieldsHandler,
  listFormsHandler,
  revealAnswerHandler,
  saveFormFieldsHandler,
} from './handlers';

// Thin wrappers over the Phase 7 F3 handler cores in lib/actions/
// handlers.ts (capability-before-parse lives there). Mutations
// revalidate after the core returns ok, outside runAction's
// conversion boundary; attach also revalidates /app/services (the
// service editor's Forms tab reads the attachment). Reads never
// revalidate. loadFormsPageData stays a server-only import for pages.

export async function listFormsAction(raw: unknown) {
  return listFormsHandler({}, raw);
}

export async function createFormAction(raw: unknown) {
  const result = await createFormHandler({}, raw);
  if (result.ok) revalidatePath('/app/settings/forms');
  return result;
}

export async function archiveFormAction(raw: unknown) {
  const result = await archiveFormHandler({}, raw);
  if (result.ok) revalidatePath('/app/settings/forms');
  return result;
}

export async function saveFormFieldsAction(raw: unknown) {
  const result = await saveFormFieldsHandler({}, raw);
  if (result.ok) revalidatePath('/app/settings/forms');
  return result;
}

export async function attachIntakeFormAction(raw: unknown) {
  const result = await attachIntakeFormHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/settings/forms');
    revalidatePath('/app/services');
  }
  return result;
}

export async function getFormWithFieldsAction(raw: unknown) {
  return getFormWithFieldsHandler({}, raw);
}

export async function getAppointmentSubmissionAction(raw: unknown) {
  return getAppointmentSubmissionHandler({}, raw);
}

export async function revealAnswerAction(raw: unknown) {
  return revealAnswerHandler({}, raw);
}
