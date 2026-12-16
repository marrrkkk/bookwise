'use server';

import { revalidatePath } from 'next/cache';
import {
  createPolicyVersionHandler,
  previewNoShowHandler,
  previewPolicyTextHandler,
} from './policy-handlers';

// Thin wrappers over the policy cores in lib/actions/policy-handlers.ts
// (capability-before-parse lives there). Reads never revalidate.

export async function createPolicyVersionAction(raw: unknown) {
  const result = await createPolicyVersionHandler({}, raw);
  if (result.ok) {
    revalidatePath('/app/settings/policies');
  }
  return result;
}

export async function previewPolicyTextAction(raw: unknown) {
  return previewPolicyTextHandler({}, raw);
}

export async function previewNoShowFeeAction(raw: unknown) {
  return previewNoShowHandler({}, raw);
}
