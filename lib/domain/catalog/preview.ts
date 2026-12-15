import { sql } from 'drizzle-orm';
import type { TenantContext } from '../tenancy/context';
import { getService } from './services';
import type { ServicePatchInput } from './schema';

// Consequence preview for a service change (Phase 4 seam): the
// appointments table lands in Phase 5, so today the guarded
// count is definitionally zero and the shape is stable for the
// editor UI. When the relation exists the real future-count
// query runs (start_at column per the Phase 5 schema); the
// affected list is capped and Phase 5/6 enriches the entries.

export interface PreviewAffectedAppointment {
  id: string;
  startAt: string;
}

export interface ServiceChangePreview {
  affectedCount: number;
  affected: PreviewAffectedAppointment[];
}

export async function previewServiceChange(
  ctx: TenantContext,
  serviceId: string,
  patch: ServicePatchInput,
): Promise<ServiceChangePreview> {
  // Existence is the only Phase 4 consequence: a foreign/unknown
  // service previews nothing (404, same as every other read).
  await getService(ctx, serviceId);
  void patch;

  const relations = (await ctx.db.execute(sql`
    select to_regclass('public.appointments')::text as reg
  `)) as unknown as Array<{ reg: string | null }>;
  if (!relations[0]?.reg) {
    return { affectedCount: 0, affected: [] };
  }

  const rows = (await ctx.db.execute(sql`
    select id::text as id, start_at::text as start_at
      from public.appointments
     where tenant_id = ${ctx.tenantId} and service_id = ${serviceId}
       and start_at >= now()
     order by start_at asc
     limit 100
  `)) as unknown as Array<{ id: string; start_at: string }>;
  return {
    affectedCount: rows.length,
    affected: rows.map((row) => ({ id: row.id, startAt: row.start_at })),
  };
}
