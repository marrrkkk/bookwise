import { sql, type SQL } from 'drizzle-orm';
import type { TenantContext } from '../tenancy/context';
import { BookingError } from '../booking/errors';

// Client notes (0030 client_notes, §1.4): free text with an author
// and a timestamp, visibility 'internal' | 'client_visible'.
// author_id is the 0030 column name (FK members, SET NULL on member
// deletion). Read visibility narrowing is RLS's (§4.2, detail.ts);
// writes here are tenant-pinned and author-stamped from ctx.

function iso(expr: string, alias: string): SQL {
  return sql.raw(
    `to_char(${expr} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as ${alias}`,
  );
}

export type ClientNoteVisibility = 'internal' | 'client_visible';

export interface AddClientNoteResult {
  id: string;
  clientId: string;
  authorId: string | null;
  visibility: ClientNoteVisibility;
  body: string;
  createdAt: string;
}

export async function addClientNote(
  ctx: TenantContext,
  input: {
    clientId: string;
    visibility: ClientNoteVisibility;
    body: string;
  },
): Promise<AddClientNoteResult> {
  const body = input.body.trim();
  if (body.length < 1 || body.length > 4000) {
    throw new BookingError(
      'VALIDATION',
      'Add a note between 1 and 4000 characters.',
    );
  }
  if (
    input.visibility !== 'internal' &&
    input.visibility !== 'client_visible'
  ) {
    throw new BookingError('VALIDATION', 'Choose who can see this note.');
  }

  const rows = (await ctx.db.execute(sql`
    select id::text as id
      from public.clients
     where id = ${input.clientId} and tenant_id = ${ctx.tenantId}
       and anonymised_at is null
     limit 1
  `)) as unknown as Array<{ id: string }>;
  if (!rows[0]) {
    throw new BookingError('NOT_FOUND', 'Client not found in this workspace.');
  }

  const inserted = (await ctx.db.execute(sql`
    insert into public.client_notes (tenant_id, client_id, author_id, body, visibility)
    values (${ctx.tenantId}, ${input.clientId}, ${ctx.memberId ?? null}, ${body}, ${input.visibility})
    returning id::text as id, author_id::text as author_id, visibility,
              body, ${iso('created_at', 'created_at')}
  `)) as unknown as Array<{
    id: string;
    author_id: string | null;
    visibility: ClientNoteVisibility;
    body: string;
    created_at: string;
  }>;
  const row = inserted[0]!;
  return {
    id: row.id,
    clientId: input.clientId,
    authorId: row.author_id,
    visibility: row.visibility,
    body: row.body,
    createdAt: row.created_at,
  };
}

export async function deleteClientNote(
  ctx: TenantContext,
  noteId: string,
): Promise<{ noteId: string; deleted: true }> {
  const deleted = (await ctx.db.execute(sql`
    delete from public.client_notes
     where id = ${noteId} and tenant_id = ${ctx.tenantId}
     returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  if (!deleted[0]) {
    throw new BookingError('NOT_FOUND', 'Note not found in this workspace.');
  }
  return { noteId, deleted: true };
}
