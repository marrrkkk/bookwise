import { sql } from 'drizzle-orm';
import { withPrivileged } from '@/lib/db/privileged';
import { enqueueJob } from '@/lib/jobs/enqueue';
import { pullDedupeKey } from '@/lib/domain/sync/service';

// Google Calendar watch webhook (08-calendar-sync §3.1, pay-09/10):
// the X-Goog-Channel-Token header must equal a live connection's
// channel_id (the connection id doubles as the secret). 'sync'
// notifications are acknowledged 204 with no job; 'exists' enqueues
// one deduped sync.pull for the connection. Unknown token -> 403.
// Always answer fast: the pull itself runs as a job.

interface GoogleWebhookDeps {
  runPrivileged?: typeof withPrivileged;
  nowISO?: string;
}

export async function handleGoogleCalendarWebhook(
  request: Request,
  deps: GoogleWebhookDeps = {},
): Promise<Response> {
  const token = request.headers.get('x-goog-channel-token');
  if (!token) {
    return new Response(null, { status: 403 });
  }
  const runPrivileged = deps.runPrivileged ?? withPrivileged;
  const nowMs = deps.nowISO
    ? Date.parse(deps.nowISO)
    : Date.now();

  const connection = await runPrivileged(async ({ db }) => {
    const rows = (await db.execute(sql`
      select id::text as id, tenant_id::text as tenant_id
        from public.calendar_connections
       where channel_id = ${token} and revoked_at is null
       limit 1
    `)) as unknown as Array<{ id: string; tenant_id: string }>;
    const found = rows[0];
    if (!found) {
      return null;
    }
    return found;
  });
  if (!connection) {
    return new Response(null, { status: 403 });
  }

  const state = request.headers.get('x-goog-resource-state');
  if (state === 'exists') {
    await runPrivileged(async ({ db }) => {
      await enqueueJob(db, {
        tenantId: connection.tenant_id,
        kind: 'sync.pull',
        payload: { connectionId: connection.id },
        dedupeKey: pullDedupeKey(
          connection.id,
          Number.isFinite(nowMs) ? nowMs : Date.now(),
        ),
      });
    });
  }
  // 'sync' (first notification) and every other state: ack, no pull.
  return new Response(null, { status: 204 });
}

export async function POST(request: Request): Promise<Response> {
  return handleGoogleCalendarWebhook(request);
}
