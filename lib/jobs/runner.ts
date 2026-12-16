import { sql, type SQL } from 'drizzle-orm';
import { withPrivileged } from '@/lib/db/privileged';
import type { Tx } from '@/lib/domain/tenancy/context';
import { nextDelayMs } from './backoff';
import { JOB_HANDLERS } from './handlers';
import type { JobHandler, JobKind } from './types';

// The dispatch loop (§3): claim a batch with one atomic statement
// (CTE picking FOR UPDATE SKIP LOCKED rows, then UPDATE ... FROM
// the picked ids), stamp a 5-minute lock, then run each handler in
// its OWN privileged transaction. Success commits the handler's
// writes first; a separate small transaction then marks the job
// done — a crash in between re-runs the job (at-least-once), so
// handlers must stay idempotent through their dedupe keys and
// row-state guards. Failure increments attempts, truncates
// last_error, and either requeues with backoff or parks the job
// `dead` at max_attempts (retained forever, never silently dropped).

export type PrivilegedRunner = typeof withPrivileged;

export interface RunDueJobsDeps {
  withDb?: PrivilegedRunner;
  handlers?: Partial<Record<JobKind, JobHandler>>;
  nowISO?: string;
  workerId?: string;
  batchSize?: number;
  rng?: () => number;
}

export interface RunDueJobsResult {
  claimed: number;
  done: number;
  retried: number;
  dead: number;
}

const CLAIM_BATCH_SIZE = 20;
const DEFAULT_WORKER_ID = 'jobs-runner';
const LAST_ERROR_MAX_LENGTH = 500;

interface ClaimedJob {
  id: string;
  tenant_id: string | null;
  kind: string;
  payload: Record<string, unknown>;
  attempts: number;
  max_attempts: number;
}

function nowSql(nowISO?: string): SQL {
  return nowISO ? sql`${nowISO}::timestamptz` : sql`now()`;
}

function errorMessage(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.slice(0, LAST_ERROR_MAX_LENGTH);
}

async function claimBatch(
  withDb: PrivilegedRunner,
  kinds: JobKind[],
  batchSize: number,
  workerId: string,
  nowISO?: string,
): Promise<ClaimedJob[]> {
  const kindsList = sql.join(
    kinds.map((kind) => sql`${kind}`),
    sql.raw(', '),
  );
  return withDb(async ({ db }) => {
    const rows = (await db.execute(sql`
      with picked as (
        select id
          from public.jobs
         where state = 'queued'
           and run_at <= ${nowSql(nowISO)}
           and kind in (${kindsList})
         order by run_at asc, created_at asc
         limit ${batchSize}
           for update skip locked
      )
      update public.jobs j
         set state = 'running', locked_by = ${workerId},
             locked_until = ${nowSql(nowISO)} + interval '5 minutes'
        from picked
       where j.id = picked.id
       returning j.id::text as id, j.tenant_id::text as tenant_id,
                 j.kind, j.payload, j.attempts, j.max_attempts
    `)) as unknown as ClaimedJob[];
    return rows;
  });
}

async function markDone(
  withDb: PrivilegedRunner,
  jobId: string,
): Promise<void> {
  await withDb(async ({ db }) => {
    await db.execute(sql`
      update public.jobs
         set state = 'done', locked_by = null, locked_until = null,
             last_error = null
       where id = ${jobId} and state = 'running'
    `);
  });
}

async function markRetry(
  withDb: PrivilegedRunner,
  jobId: string,
  attempts: number,
  message: string,
  delayMs: number,
  nowISO?: string,
): Promise<void> {
  await withDb(async ({ db }) => {
    await db.execute(sql`
      update public.jobs
         set state = 'queued', attempts = ${attempts},
             last_error = ${message}, locked_by = null,
             locked_until = null,
             run_at = ${nowSql(nowISO)}
                      + (${delayMs}::text || ' milliseconds')::interval
       where id = ${jobId}
    `);
  });
}

async function markDead(
  withDb: PrivilegedRunner,
  jobId: string,
  attempts: number,
  message: string,
): Promise<void> {
  await withDb(async ({ db }) => {
    await db.execute(sql`
      update public.jobs
         set state = 'dead', attempts = ${attempts},
             last_error = ${message}, locked_by = null,
             locked_until = null
       where id = ${jobId}
    `);
  });
}

// One batch per call (claim limit 20); the worker loop / scheduler
// calls repeatedly. Only registered kinds are claimed, so jobs for
// handlers a later phase registers (notify.*, sync.*) wait queued
// instead of burning attempts against a missing handler.
export async function runDueJobs(
  deps: RunDueJobsDeps = {},
): Promise<RunDueJobsResult> {
  const withDb = deps.withDb ?? withPrivileged;
  const handlers = deps.handlers ?? JOB_HANDLERS;
  const kinds = (Object.keys(handlers) as JobKind[]).filter(
    (kind) => handlers[kind] !== undefined,
  );
  const result: RunDueJobsResult = {
    claimed: 0,
    done: 0,
    retried: 0,
    dead: 0,
  };
  if (kinds.length === 0) {
    return result;
  }

  const claimed = await claimBatch(
    withDb,
    kinds,
    deps.batchSize ?? CLAIM_BATCH_SIZE,
    deps.workerId ?? DEFAULT_WORKER_ID,
    deps.nowISO,
  );
  result.claimed = claimed.length;

  for (const job of claimed) {
    const handler = handlers[job.kind as JobKind];
    if (!handler) {
      continue;
    }
    try {
      await withDb(async ({ db }) =>
        handler({
          tenantId: job.tenant_id,
          db,
          jobId: job.id,
          kind: job.kind as JobKind,
          payload: job.payload ?? {},
          attempt: job.attempts,
        }),
      );
      await markDone(withDb, job.id);
      result.done += 1;
    } catch (error) {
      const attempts = job.attempts + 1;
      const message = errorMessage(error);
      if (attempts >= job.max_attempts) {
        await markDead(withDb, job.id, attempts, message);
        result.dead += 1;
      } else {
        const delayMs = nextDelayMs(attempts, job.kind as JobKind, deps.rng);
        await markRetry(
          withDb,
          job.id,
          attempts,
          message,
          delayMs,
          deps.nowISO,
        );
        result.retried += 1;
      }
    }
  }
  return result;
}

// Stuck sweeper (§3): a worker that died mid-job leaves the row
// `running` until locked_until passes; reset those to queued.
// attempts is deliberately unchanged — the crashed attempt may or
// may not have committed its writes, and the handler re-run is
// at-least-once either way.
export async function resetStuckJobs(
  db: Tx,
  nowISO?: string,
): Promise<number> {
  const rows = (await db.execute(sql`
    update public.jobs
       set state = 'queued', locked_by = null, locked_until = null
     where state = 'running'
       and locked_until < ${nowSql(nowISO)}
     returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  return rows.length;
}
