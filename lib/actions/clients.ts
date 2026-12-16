'use server';

import { revalidatePath } from 'next/cache';
import {
  addClientNoteHandler,
  anonymiseClientHandler,
  createClientHandler,
  deleteClientNoteHandler,
  getClientDetailHandler,
  linkClientAccountHandler,
  listClientsHandler,
  mergeClientsHandler,
  setClientBlockedHandler,
  updateClientHandler,
} from './handlers';

// Thin wrappers over the Phase 7 handler cores in lib/actions/
// handlers.ts (capability-before-parse lives there). Mutations
// revalidate /app/clients after the core returns ok, outside
// runAction's conversion boundary; reads never revalidate.
// Loaders (loadClientsPageData / loadClientDetailData) stay
// server-only imports for pages — they are not actions.

export async function listClientsAction(raw: unknown) {
  return listClientsHandler({}, raw);
}

export async function getClientDetailAction(raw: unknown) {
  return getClientDetailHandler({}, raw);
}

export async function createClientAction(raw: unknown) {
  const result = await createClientHandler({}, raw);
  if (result.ok) revalidatePath('/app/clients');
  return result;
}

export async function updateClientAction(raw: unknown) {
  const result = await updateClientHandler({}, raw);
  if (result.ok) revalidatePath('/app/clients');
  return result;
}

export async function setClientBlockedAction(raw: unknown) {
  const result = await setClientBlockedHandler({}, raw);
  if (result.ok) revalidatePath('/app/clients');
  return result;
}

export async function anonymiseClientAction(raw: unknown) {
  const result = await anonymiseClientHandler({}, raw);
  if (result.ok) revalidatePath('/app/clients');
  return result;
}

export async function mergeClientsAction(raw: unknown) {
  const result = await mergeClientsHandler({}, raw);
  if (result.ok) revalidatePath('/app/clients');
  return result;
}

export async function addClientNoteAction(raw: unknown) {
  const result = await addClientNoteHandler({}, raw);
  if (result.ok) revalidatePath('/app/clients');
  return result;
}

export async function deleteClientNoteAction(raw: unknown) {
  const result = await deleteClientNoteHandler({}, raw);
  if (result.ok) revalidatePath('/app/clients');
  return result;
}

export async function linkClientAccountAction(raw: unknown) {
  const result = await linkClientAccountHandler({}, raw);
  if (result.ok) revalidatePath('/app/clients');
  return result;
}
