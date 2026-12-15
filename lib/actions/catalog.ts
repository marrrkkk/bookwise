'use server';

import { revalidatePath } from 'next/cache';
import {
  archiveAddonHandler,
  archiveCategoryHandler,
  archiveResourceHandler,
  archiveServiceHandler,
  createAddonHandler,
  createCategoryHandler,
  createResourceHandler,
  createServiceHandler,
  previewServiceChangeHandler,
  reorderCategoriesHandler,
  reorderServicesHandler,
  restoreServiceHandler,
  setServiceAddonsHandler,
  setServiceResourcesHandler,
  setServiceStaffHandler,
  updateAddonHandler,
  updateCategoryHandler,
  updateResourceHandler,
  updateServiceHandler,
} from './handlers';
import type { ActionResult } from './result';

// Thin wrappers over the handler cores in lib/actions/handlers.ts
// (gate order lives there: capability before parse). Mutations
// revalidate /app/services (plus the owning list page) after the
// core returns ok, outside runAction's conversion boundary.
// createServiceAction here is the catalogue-surface twin of the
// onboarding wrapper (same core, services revalidation).

export async function createServiceAction(
  raw: unknown,
): Promise<ActionResult<{ serviceId: string }>> {
  const result = await createServiceHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/services');
  }
  return result;
}

export async function updateServiceAction(
  raw: unknown,
): Promise<
  ActionResult<{ serviceId: string; changedFields: string[] }>
> {
  const result = await updateServiceHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/services');
  }
  return result;
}

export async function archiveServiceAction(
  raw: unknown,
): Promise<ActionResult<{ serviceId: string }>> {
  const result = await archiveServiceHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/services');
  }
  return result;
}

export async function restoreServiceAction(
  raw: unknown,
): Promise<ActionResult<{ serviceId: string }>> {
  const result = await restoreServiceHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/services');
  }
  return result;
}

export async function reorderServicesAction(
  raw: unknown,
): Promise<ActionResult<{ orderedIds: string[] }>> {
  const result = await reorderServicesHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/services');
  }
  return result;
}

export async function setServiceStaffAction(
  raw: unknown,
): Promise<
  ActionResult<{ serviceId: string; staffProfileIds: string[] }>
> {
  const result = await setServiceStaffHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/services');
  }
  return result;
}

export async function setServiceResourcesAction(
  raw: unknown,
): Promise<
  ActionResult<{ serviceId: string; resourceIds: string[] }>
> {
  const result = await setServiceResourcesHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/services');
  }
  return result;
}

export async function setServiceAddonsAction(
  raw: unknown,
): Promise<ActionResult<{ serviceId: string; addonIds: string[] }>> {
  const result = await setServiceAddonsHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/services');
  }
  return result;
}

export async function createCategoryAction(
  raw: unknown,
): Promise<ActionResult<{ categoryId: string }>> {
  const result = await createCategoryHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/services');
    revalidatePath('/app/categories');
  }
  return result;
}

export async function updateCategoryAction(
  raw: unknown,
): Promise<
  ActionResult<{ categoryId: string; changedFields: string[] }>
> {
  const result = await updateCategoryHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/services');
    revalidatePath('/app/categories');
  }
  return result;
}

export async function archiveCategoryAction(
  raw: unknown,
): Promise<ActionResult<{ categoryId: string }>> {
  const result = await archiveCategoryHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/services');
    revalidatePath('/app/categories');
  }
  return result;
}

export async function reorderCategoriesAction(
  raw: unknown,
): Promise<ActionResult<{ orderedIds: string[] }>> {
  const result = await reorderCategoriesHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/services');
    revalidatePath('/app/categories');
  }
  return result;
}

export async function createAddonAction(
  raw: unknown,
): Promise<ActionResult<{ addonId: string }>> {
  const result = await createAddonHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/services');
    revalidatePath('/app/addons');
  }
  return result;
}

export async function updateAddonAction(
  raw: unknown,
): Promise<ActionResult<{ addonId: string; changedFields: string[] }>> {
  const result = await updateAddonHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/services');
    revalidatePath('/app/addons');
  }
  return result;
}

export async function archiveAddonAction(
  raw: unknown,
): Promise<ActionResult<{ addonId: string }>> {
  const result = await archiveAddonHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/services');
    revalidatePath('/app/addons');
  }
  return result;
}

export async function createResourceAction(
  raw: unknown,
): Promise<ActionResult<{ resourceId: string }>> {
  const result = await createResourceHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/services');
  }
  return result;
}

export async function updateResourceAction(
  raw: unknown,
): Promise<
  ActionResult<{ resourceId: string; changedFields: string[] }>
> {
  const result = await updateResourceHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/services');
  }
  return result;
}

export async function archiveResourceAction(
  raw: unknown,
): Promise<ActionResult<{ resourceId: string }>> {
  const result = await archiveResourceHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/services');
  }
  return result;
}

export async function previewServiceChangeAction(
  raw: unknown,
): Promise<
  ActionResult<{
    affectedCount: number;
    affected: Array<{ id: string; startAt: string }>;
  }>
> {
  return previewServiceChangeHandler({}, raw);
}
