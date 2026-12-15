import { sql, type SQL } from 'drizzle-orm';
import type { Tx } from './context';
import { InvalidReferenceError } from './errors';
import type { UpdateProfileInput } from './schema';

// Self-profile update (CAP-ID-06): deliberately runs on the privileged
// executor the action supplies, with the member id AND tenant pinned
// in the WHERE clause. The members UPDATE policy requires the
// team:write capability (owner/manager only), so a staff/front_desk/
// readonly member updating their own row through withTenant would be
// denied by RLS — a narrower privileged path with the zod allow-list
// (updateProfileInput is a strict object: displayName/timezone/locale/
// theme/density/timeFormat only, never role/email/user_id) is the
// deliberate §3.3-style self-service exception. A dedicated
// members_self_update policy would be cleaner; that policy amendment
// is a Phase 3 team-settings revisit (see P7 report).
export async function updateMemberProfile(
  executor: Tx,
  input: {
    tenantId: string;
    memberId: string;
    fields: UpdateProfileInput;
  },
): Promise<{ updated: boolean }> {
  // Seeded-reference check inside the tx: a bogus timezone surfaces as
  // field validation, not a raw FK violation.
  if (input.fields.timezone !== undefined) {
    const zones = (await executor.execute(sql`
      select name from public.time_zones
       where name = ${input.fields.timezone} limit 1
    `)) as unknown as Array<{ name: string }>;
    if (zones.length === 0) {
      throw new InvalidReferenceError({
        timezone: 'Choose a time zone from the list',
      });
    }
  }

  const fragments: SQL[] = [];
  if (input.fields.displayName !== undefined) {
    fragments.push(sql`display_name = ${input.fields.displayName}`);
  }
  if (input.fields.timezone !== undefined) {
    fragments.push(sql`timezone = ${input.fields.timezone}`);
  }
  if (input.fields.locale !== undefined) {
    fragments.push(sql`locale = ${input.fields.locale}`);
  }
  if (input.fields.theme !== undefined) {
    fragments.push(sql`theme = ${input.fields.theme}`);
  }
  if (input.fields.density !== undefined) {
    fragments.push(sql`density = ${input.fields.density}`);
  }
  if (input.fields.timeFormat !== undefined) {
    fragments.push(sql`time_format = ${input.fields.timeFormat}`);
  }
  if (fragments.length === 0) {
    return { updated: false };
  }

  const rows = (await executor.execute(sql`
    update public.members
       set ${sql.join(fragments, sql.raw(', '))}
     where id = ${input.memberId}
       and tenant_id = ${input.tenantId}
    returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  return { updated: rows.length > 0 };
}
