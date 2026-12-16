'use server';

import { revalidatePath } from 'next/cache';
import {
  cancelMyAppointmentHandler,
  deleteMyDataHandler,
  downloadMyDataHandler,
  getMyPortalHandler,
  previewMyAppointmentHandler,
  requestMagicLinkHandler,
  rescheduleMyAppointmentHandler,
  updateMyContactHandler,
} from './me-handlers';

// Thin /me portal wrappers over the handler cores in
// lib/actions/me-handlers.ts. The magic-link wrapper derives the
// origin from request headers (the core stays framework-free);
// writes revalidate the portal surfaces they change.

async function requestOrigin(): Promise<string> {
  const { headers } = await import('next/headers');
  const requestHeaders = await headers();
  const origin = requestHeaders.get('origin');
  if (origin) {
    return origin;
  }
  const host = requestHeaders.get('host');
  if (!host) {
    return '';
  }
  const proto =
    requestHeaders.get('x-forwarded-proto') ??
    (host.startsWith('localhost') || host.startsWith('127.')
      ? 'http'
      : 'https');
  return `${proto}://${host}`;
}

function slugOf(raw: unknown): string | null {
  if (raw && typeof raw === 'object') {
    const slug = (raw as { slug?: unknown }).slug;
    return typeof slug === 'string' && slug.trim() ? slug.trim() : null;
  }
  return null;
}

export async function requestMagicLinkAction(raw: unknown) {
  return requestMagicLinkHandler({ getOrigin: requestOrigin }, raw);
}

export async function getMyPortalAction(raw: unknown) {
  return getMyPortalHandler({}, raw);
}

export async function updateMyContactAction(raw: unknown) {
  const result = await updateMyContactHandler({}, raw);
  if (result.ok) {
    const slug = slugOf(raw);
    if (slug) {
      revalidatePath(`/me/${slug}/account`);
      revalidatePath(`/me/${slug}`);
    }
  }
  return result;
}

export async function deleteMyDataAction(raw: unknown) {
  const result = await deleteMyDataHandler({}, raw);
  if (result.ok) {
    const slug = slugOf(raw);
    if (slug) {
      revalidatePath(`/me/${slug}/account`);
      revalidatePath(`/me/${slug}`);
    }
  }
  return result;
}

export async function downloadMyDataAction(raw: unknown) {
  return downloadMyDataHandler({}, raw);
}

export async function previewMyAppointmentAction(raw: unknown) {
  return previewMyAppointmentHandler({}, raw);
}

export async function cancelMyAppointmentAction(raw: unknown) {
  const result = await cancelMyAppointmentHandler({}, raw);
  if (result.ok) {
    const slug = slugOf(raw);
    if (slug) {
      revalidatePath(`/me/${slug}`);
    }
  }
  return result;
}

export async function rescheduleMyAppointmentAction(raw: unknown) {
  const result = await rescheduleMyAppointmentHandler({}, raw);
  if (result.ok) {
    const slug = slugOf(raw);
    if (slug) {
      revalidatePath(`/me/${slug}`);
    }
  }
  return result;
}
