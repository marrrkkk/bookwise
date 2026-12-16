'use server';

import { revalidatePath } from 'next/cache';
import {
  getConnectStateHandler,
  startConnectOnboardingHandler,
} from './handlers';
import type { ActionResult } from './result';
import type { ConnectState } from '@/lib/domain/payments/connect';

// Payments wrappers (Phase 9 M3) over the handler cores in
// handlers.ts. startConnect returns the hosted onboarding URL; the
// client navigates (window.location) — no revalidation can follow a
// redirect away, so the settings page simply re-reads state on return.

export async function startConnectOnboardingAction(): Promise<
  ActionResult<{ url: string; accountId: string }>
> {
  const result = await startConnectOnboardingHandler({}, {});
  if (result.ok) {
    revalidatePath('/app/settings/payments');
  }
  return result;
}

export async function getConnectStateAction(): Promise<
  ActionResult<ConnectState>
> {
  return getConnectStateHandler({}, {});
}
