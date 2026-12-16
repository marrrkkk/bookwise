import { sql } from 'drizzle-orm';
import { withPrivileged } from '@/lib/db/privileged';
import { enqueueJob } from '@/lib/jobs/enqueue';
import { pullDedupeKey } from '@/lib/domain/sync/service';

// Microsoft Graph subscription webhook (08 §6): validationToken
// handshake echoes the token as plain text; change notifications
// carry clientState = connection id (header, or the body's first
// notification value), which must match a live microsoft
// connection before a sync.pull is enqueued. Bad state -> 403.

interface MicrosoftWebhookDeps {
  runPrivileged?: typeof withPrivileged;
  nowISO?: string;
}

async function clientStateFromBody(request: Request): Promise<string | null> {
  try {
    const parsed = (await request.json()) as {
      value?: Array<{ clientState?: unknown }>;
    };
    const first = parsed.value?.[0]?.clientState;
    return typeof first === 'string' && first !== '' ? first : null;
  } catch {
    return null;
  }
}

export async function handleMicrosoftGraphWebhook(
  request: Request,
  deps: MicrosoftWebhookDeps = {},
): Promise<Response> {
  const url = new URL(request.url);
  const validationToken = url.searchParams.get('validationToken');
  if (validationToken) {
    return new Response(validationToken, {
      status: 200,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    });
  }

  const headerState = request.headers.get('clientstate');
  const clientState =
    headerState && headerState !== ''
      ? headerState
      : await clientStateFromBody(request);
  if (!clientState) {
    return new Response(null, { status: 403 });
  }

  const runPrivileged = deps.runPrivileged ?? withPrivileged;
  const nowMs = deps.nowISO ? Date.parse(deps.nowISO) : Date.now();
  const connection = await runPrivileged(async ({ db }) => {
    const rows = (await db.execute(sql`
      select id::text as id, tenant_id::text as tenant_id
        from public.calendar_connections
       where id = ${clientState}
         and provider = 'microsoft'
         and revoked_at is null
       limit 1
    `)) as unknown as Array<{ id: string; tenant_id: string }>;
    const found = rows[0];
    if (!found) {
      return null;
    }
    await enqueueJob(db, {
      tenantId: found.tenant_id,
      kind: 'sync.pull',
      payload: { connectionId: found.id },
      dedupeKey: pullDedupeKey(
        found.id,
        Number.isFinite(nowMs) ? nowMs : Date.now(),
      ),
    });
    return found;
  });
  if (!connection) {
    return new Response(null, { status: 403 });
  }
  return new Response(null, { status: 202 });
}

export async function POST(request: Request): Promise<Response> {
  return handleMicrosoftGraphWebhook(request);
}
