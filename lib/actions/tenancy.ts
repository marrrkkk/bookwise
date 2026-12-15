'use server';

import { revalidatePath } from 'next/cache';
import { createSupabaseAuthPort } from '@/lib/auth/supabase/auth-port';
import { createTenantHandler } from './handlers';
import type { ActionResult } from './result';

// Thin wrapper over createTenantHandler (lib/actions/handlers.ts):
// revalidatePath runs here, after the core returns ok — outside
// runAction's conversion boundary (see handlers.ts header).
export async function createTenantAction(
  raw: unknown,
): Promise<ActionResult<{ tenantId: string; slug: string }>> {
  const result = await createTenantHandler(
    { port: createSupabaseAuthPort() },
    raw,
  );
  if (result.ok) {
    revalidatePath('/app');
  }
  return result;
}
