'use server';

import { revalidatePath } from 'next/cache';
import { listMembershipsForUser } from '@/lib/auth/memberships';
import type { AuthPortUser } from '@/lib/auth/supabase/auth-port';
import { createSupabaseAuthPort } from '@/lib/auth/supabase/auth-port';
import { withPrivileged } from '@/lib/db/privileged';
import { createTenant } from '@/lib/domain/tenancy/createTenant';
import { UnauthenticatedError } from '@/lib/domain/tenancy/errors';
import {
  createTenantInput,
  slugify,
} from '@/lib/domain/tenancy/schema';
import {
  runAction,
  validationFailure,
  type ActionResult,
} from './result';

// Display name for the owner member row, from the verified auth user
// (sign-up metadata), never from the create-tenant payload: the form
// has no display-name field, the account does.
function displayNameForUser(user: AuthPortUser): string {
  const fromMetadata = user.displayName?.trim();
  if (fromMetadata) {
    return fromMetadata.slice(0, 80);
  }
  const fromEmail = user.email?.split('@')[0]?.trim();
  if (fromEmail) {
    return fromEmail.slice(0, 80);
  }
  return 'Owner';
}

// Tenant creation (Ruling 6): the verified user comes from the auth
// port (supabase getUser), an existing membership short-circuits with
// a conflict BEFORE parsing (authorise-before-parse, §2.2), and the
// whole bootstrap runs in one privileged transaction. SlugTakenError
// from the domain propagates to runAction's conflict conversion.
export async function createTenantAction(
  raw: unknown,
): Promise<ActionResult<{ tenantId: string; slug: string }>> {
  return runAction(async () => {
    const port = createSupabaseAuthPort();
    const user = await port.getUser();
    if (!user || !user.email) {
      throw new UnauthenticatedError();
    }

    const memberships = await listMembershipsForUser(user.id);
    if (memberships.length > 0) {
      return {
        ok: false,
        code: 'conflict',
        message:
          'You already have a workspace. Open it instead of creating another.',
      };
    }

    const parsed = createTenantInput.safeParse(raw);
    if (!parsed.success) {
      return validationFailure(parsed.error);
    }

    const result = await withPrivileged(async ({ db }) =>
      createTenant(db, {
        userId: user.id,
        email: user.email as string,
        displayName: displayNameForUser(user),
        name: parsed.data.name,
        slug: parsed.data.slug ?? slugify(parsed.data.name),
        timezone: parsed.data.timezone,
        currency: parsed.data.currency,
        locale: parsed.data.locale,
      }),
    );
    revalidatePath('/app');
    return {
      ok: true,
      data: { tenantId: result.tenantId, slug: result.slug },
    };
  });
}
