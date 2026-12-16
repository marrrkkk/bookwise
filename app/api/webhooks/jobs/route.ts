import { createHash, timingSafeEqual } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import { withPrivileged } from '@/lib/db/privileged';
import type { Tx } from '@/lib/domain/tenancy/context';
import { dispatchOutbox } from '@/lib/jobs/dispatch';
import { enqueueJob } from '@/lib/jobs/enqueue';
import { JOB_HANDLERS } from '@/lib/jobs/handlers';
import { runDueJobs } from '@/lib/jobs/runner';
import { JOB_KINDS, type JobKind } from '@/lib/jobs/types';

// Cron-protected job trigger (06-api/04-webhooks §4, pay-14): POST
// with `Authorization: Bearer ${CRON_SECRET}` enqueues the sweep
// jobs whose handlers are registered (hold.expire every minute,
// appointment.expire_pending every 5, reports.refresh every 5,
// appointment.auto_complete every 15, payments.orphans every 60 — dedupe keys carry the
// matching minute bucket, so a double-fired cron enqueues once). notify.*/sync.* are per-event
// or per-connection jobs, not cron sweeps: asking for one whose
// handler is not registered yet (sync.* in P3) is a silent no-op
// 202, never an error. This route only enqueues; runDueJobs is the
// worker side (see lib/jobs/runner.ts). No CRON_SECRET configured
// disables the endpoint with the same indistinguishable 401.

interface JobsWebhookDeps {
  cronSecret?: string | null;
  nowISO?: string;
  runPrivileged?: typeof withPrivileged;
}

const SWEEP_KINDS: JobKind[] = [
  'hold.expire',
  'appointment.expire_pending',
  'appointment.auto_complete',
  // Phase 9 M7: hourly orphan sweep (arch 06 §8). payouts.sync /
  // payments.reconcile are daily and stay out of this sweep list
  // until a daily scheduler enqueues them.
  'payments.orphans',
  // Phase 10: reporting MV refresh every 5 minutes (arch 01 §1).
  'reports.refresh',
];

function bucketMinutesFor(kind: JobKind): number {
  if (kind === 'hold.expire') {
    return 1;
  }
  if (kind === 'appointment.expire_pending') {
    return 5;
  }
  if (kind === 'reports.refresh') {
    return 5;
  }
  if (kind === 'payments.orphans') {
    return 60;
  }
  return 15;
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function nonEmpty(value: string | undefined): string | undefined {
  return value !== undefined && value.trim() !== '' ? value : undefined;
}

function bearerToken(request: Request): string | null {
  const header = request.headers.get('authorization');
  if (!header || !header.startsWith('Bearer ')) {
    return null;
  }
  const token = header.slice('Bearer '.length).trim();
  return token === '' ? null : token;
}

// Compare fixed-length digests so timingSafeEqual never throws on a
// length mismatch and the answer leaks nothing about the secret.
function secretMatches(given: string, expected: string): boolean {
  const givenDigest = createHash('sha256').update(given).digest();
  const expectedDigest = createHash('sha256').update(expected).digest();
  return timingSafeEqual(givenDigest, expectedDigest);
}

async function bucketFor(
  db: Tx,
  kind: JobKind,
  nowISO?: string,
): Promise<number> {
  const bucketMs = bucketMinutesFor(kind) * 60_000;
  if (nowISO) {
    return Math.floor(
      Temporal.Instant.from(nowISO).epochMilliseconds / bucketMs,
    );
  }
  const rows = (await db.execute(sql`
    select (extract(epoch from now()) / ${bucketMs})::bigint::text as bucket_text
  `)) as unknown as Array<{ bucket_text: string }>;
  return Number(rows[0]?.bucket_text ?? 0);
}

async function handleJobsWebhook(
  request: Request,
  deps: JobsWebhookDeps = {},
): Promise<Response> {
  const expected =
    deps.cronSecret !== undefined
      ? deps.cronSecret
      : nonEmpty(process.env.CRON_SECRET);
  const given = bearerToken(request);
  if (
    !expected ||
    !expected.trim() ||
    !given ||
    !secretMatches(given, expected)
  ) {
    return jsonResponse({ error: 'unauthorized' }, 401);
  }

  const body: unknown = await request.json().catch(() => null);
  const kindRaw =
    body !== null &&
    typeof body === 'object' &&
    'kind' in body &&
    (body as { kind?: unknown }).kind !== undefined
      ? (body as { kind?: unknown }).kind
      : undefined;
  if (kindRaw !== undefined && typeof kindRaw !== 'string') {
    return jsonResponse({ error: 'invalid_kind' }, 400);
  }

  let selected: JobKind[];
  if (kindRaw === undefined || kindRaw === 'all') {
    selected = SWEEP_KINDS.filter((kind) => JOB_HANDLERS[kind] !== undefined);
  } else if ((JOB_KINDS as readonly string[]).includes(kindRaw)) {
    const kind = kindRaw as JobKind;
    selected =
      SWEEP_KINDS.includes(kind) && JOB_HANDLERS[kind] !== undefined
        ? [kind]
        : [];
  } else {
    return jsonResponse({ error: 'invalid_kind' }, 400);
  }

  if (selected.length === 0) {
    return jsonResponse({ enqueued: [] }, 202);
  }

  const runPrivileged = deps.runPrivileged ?? withPrivileged;
  const enqueued = await runPrivileged(async ({ db }) => {
    const kinds: string[] = [];
    for (const kind of selected) {
      const bucket = await bucketFor(db, kind, deps.nowISO);
      await enqueueJob(db, {
        tenantId: null,
        kind,
        payload: {},
        dedupeKey: `${kind}:${bucket}`,
      });
      // Attempted kinds are reported whether newly inserted or deduped
      // against a job queued in the same bucket by an earlier ping.
      kinds.push(kind);
    }
    return kinds;
  });
  // Single-instance cadence: an external cron pinging this route every
  // minute also drives execution (dispatch outbox, then run due jobs).
  // Bounded batches; failures here never fail the enqueue response —
  // jobs stay queued for the next ping or a dedicated worker.
  try {
    await dispatchOutbox({ withDb: runPrivileged });
    await runDueJobs({ handlers: JOB_HANDLERS, withDb: runPrivileged });
  } catch (error) {
    console.error('jobs webhook run failed', error);
  }
  return jsonResponse({ enqueued }, 202);
}

export async function POST(request: Request): Promise<Response> {
  return handleJobsWebhook(request);
}
