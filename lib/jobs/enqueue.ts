import { sql } from 'drizzle-orm';
import type { Tx } from '@/lib/domain/tenancy/context';
import { maxAttemptsFor } from './backoff';
import type { JobKind } from './types';

// Enqueue + outbox helpers run on the caller's transaction (the
// withTenant tx for member domain writes, a privileged tx for the
// runner/dispatcher/cron). That is the whole point of the outbox
// (§1): the state change and its side-effect row commit or roll back
// together. Member transactions are allowed by migration 0038
// (INSERT + id-only SELECT for RETURNING, tenant-pinned by RLS);
// row-content reads and updates stay privileged-only.

export interface EnqueueJobInput {
  tenantId: string | null;
  kind: JobKind;
  payload: Record<string, unknown>;
  dedupeKey: string;
  runAtISO?: string;
  maxAttempts?: number;
}

export interface EnqueueJobResult {
  jobId: string | null;
  enqueued: boolean;
}

// Insert on conflict (dedupe_key) do nothing: the unique dedupe_key
// is the exactly-once control (§2) — the same logical job enqueued
// any number of times produces one row.
export async function enqueueJob(
  db: Tx,
  input: EnqueueJobInput,
): Promise<EnqueueJobResult> {
  const rows = (await db.execute(sql`
    insert into public.jobs (
      tenant_id, kind, run_at, dedupe_key, payload, max_attempts
    )
    values (
      ${input.tenantId}, ${input.kind},
      coalesce(${input.runAtISO ?? null}::timestamptz, now()),
      ${input.dedupeKey}, ${JSON.stringify(input.payload)}::jsonb,
      ${input.maxAttempts ?? maxAttemptsFor(input.kind)}
    )
    on conflict (dedupe_key) do nothing
    returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  const row = rows[0];
  return row
    ? { jobId: row.id, enqueued: true }
    : { jobId: null, enqueued: false };
}

export interface EmitOutboxInput {
  tenantId: string;
  type: string;
  payload: Record<string, unknown>;
  aggregateId?: string | null;
}

// Columns per 0036: dispatched_at/attempts/last_error are dispatcher
// bookkeeping (null/0/null on insert); the append-only trigger only
// forbids changing the identity columns after this insert.
export async function emitOutbox(
  db: Tx,
  input: EmitOutboxInput,
): Promise<string> {
  const rows = (await db.execute(sql`
    insert into public.outbox_events (tenant_id, type, aggregate_id, payload)
    values (
      ${input.tenantId}, ${input.type}, ${input.aggregateId ?? null},
      ${JSON.stringify(input.payload)}::jsonb
    )
    returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  const row = rows[0];
  if (!row) {
    throw new Error('emitOutbox: insert returned no row');
  }
  return row.id;
}
