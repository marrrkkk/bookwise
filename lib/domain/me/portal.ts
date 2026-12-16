import { sql, type SQL } from 'drizzle-orm';
import type { TenantContext, Tx } from '../tenancy/context';
import { BookingError, pgSqlState } from '../booking/errors';
import { ANONYMISE_SETS, writeAudit } from '../clients/admin';
import { decryptAnswer, isEncryptedValue } from '../forms/crypto';

// Client portal domain (Phase 8 P6, workflow §9): the magic-link claim
// (privileged, email-matched server-side — the client-supplied identity
// is never trusted) and the self-service reads/writes that ride the
// shipped 0030 client RLS (`authz_client_ids` union + §4.6 policies).
// Reads run under a withTenant({actorType:'client', userId}) context
// assembled by the handler, so every statement below is additionally
// scoped by the same any(authz_client_ids(...)) predicate the policies
// enforce — never a tenant-wide read keyed by slug alone.

export interface PrivilegedDb {
  db: Tx;
}

const NO_ACCOUNT_MESSAGE =
  'No booking account for that email at this business';

function iso(expr: string, alias: string): SQL {
  return sql.raw(
    `to_char(${expr} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as ${alias}`,
  );
}

export interface ClaimedAccount {
  clientId: string;
  tenantId: string;
}

// Claim flow (Ruling 6): the caller is a VERIFIED session user whose
// email the auth port returned — we find the tenant by slug, the live
// client by exact citext email, and link them. One message for missing
// tenant/client (no oracle for which half failed); a client already
// linked to a DIFFERENT user is a conflict, never silently re-linked.
export async function claimClientAccount(
  ctx: PrivilegedDb,
  input: {
    userId: string;
    userEmail: string;
    tenantSlug: string;
  },
): Promise<ClaimedAccount> {
  const tenantRows = (await ctx.db.execute(sql`
    select id::text as id
      from public.tenants
     where slug = ${input.tenantSlug} and deleted_at is null
     limit 1
  `)) as unknown as Array<{ id: string }>;
  const tenant = tenantRows[0];
  if (!tenant) {
    throw new BookingError('NOT_FOUND', NO_ACCOUNT_MESSAGE);
  }

  const clientRows = (await ctx.db.execute(sql`
    select id::text as id
      from public.clients
     where tenant_id = ${tenant.id}
       and email = ${input.userEmail}
       and anonymised_at is null
     limit 1
  `)) as unknown as Array<{ id: string }>;
  const client = clientRows[0];
  if (!client) {
    throw new BookingError('NOT_FOUND', NO_ACCOUNT_MESSAGE);
  }

  const existing = (await ctx.db.execute(sql`
    select user_id::text as user_id
      from public.client_accounts
     where client_id = ${client.id}
     limit 1
  `)) as unknown as Array<{ user_id: string }>;
  const linkedUserId = existing[0]?.user_id;
  if (linkedUserId !== undefined) {
    if (linkedUserId !== input.userId) {
      throw new BookingError(
        'CONFLICT',
        'This booking account is already linked to a different sign-in.',
      );
    }
    return { clientId: client.id, tenantId: tenant.id };
  }

  const inserted = (await ctx.db.execute(sql`
    insert into public.client_accounts (tenant_id, client_id, user_id)
    values (${tenant.id}, ${client.id}, ${input.userId})
    on conflict (client_id) do nothing
    returning id::text as id
  `)) as unknown as Array<{ id: string }>;
  if (inserted[0]) {
    return { clientId: client.id, tenantId: tenant.id };
  }

  // Lost the insert race: re-read the winner's link and judge it.
  const raced = (await ctx.db.execute(sql`
    select user_id::text as user_id
      from public.client_accounts
     where client_id = ${client.id}
     limit 1
  `)) as unknown as Array<{ user_id: string }>;
  if (raced[0]?.user_id === input.userId) {
    return { clientId: client.id, tenantId: tenant.id };
  }
  throw new BookingError(
    'CONFLICT',
    'This booking account is already linked to a different sign-in.',
  );
}

export interface MyClient {
  id: string;
  firstName: string;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  marketingEmailOptIn: boolean;
  marketingSmsOptIn: boolean;
}

export interface MyAppointment {
  id: string;
  serviceId: string;
  locationId: string;
  staffProfileId: string;
  serviceName: string;
  startAt: string;
  endAt: string;
  timezone: string;
  status: string;
  priceMinor: number;
}

export interface MyPortalData {
  client: MyClient | null;
  upcoming: MyAppointment[];
  past: MyAppointment[];
}

interface MyClientRow {
  id: string;
  first_name: string;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  marketing_email_opt_in: boolean;
  marketing_sms_opt_in: boolean;
}

interface MyAppointmentRow {
  id: string;
  service_id: string;
  location_id: string;
  staff_profile_id: string;
  service_name: string;
  start_at: string;
  end_at: string;
  timezone: string;
  status: string;
  price_minor_text: string;
}

const APPOINTMENT_COLUMNS = sql`
  a.id::text as id, a.service_id::text as service_id,
  a.location_id::text as location_id,
  a.staff_profile_id::text as staff_profile_id,
  a.service_name, ${iso('a.start_at', 'start_at')},
  ${iso('a.end_at', 'end_at')}, a.timezone, a.status::text as status,
  (a.service_price_minor + a.addons_total_minor)::text as price_minor_text
`;

function toMyAppointment(row: MyAppointmentRow): MyAppointment {
  return {
    id: row.id,
    serviceId: row.service_id,
    locationId: row.location_id,
    staffProfileId: row.staff_profile_id,
    serviceName: row.service_name,
    startAt: row.start_at,
    endAt: row.end_at,
    timezone: row.timezone,
    status: row.status,
    priceMinor: Number(row.price_minor_text),
  };
}

// The signed-in user's own live client row in this tenant, or null when
// unlinked (or anonymised by a self-delete). Shared by every self path.
async function loadOwnClient(
  ctx: TenantContext,
  tenantId: string,
): Promise<MyClientRow | null> {
  const rows = (await ctx.db.execute(sql`
    select id::text as id, first_name, last_name, email, phone,
           marketing_email_opt_in, marketing_sms_opt_in
      from public.clients
     where tenant_id = ${tenantId}
       and id = any (private.authz_client_ids(tenant_id))
       and anonymised_at is null
     order by created_at asc
     limit 1
  `)) as unknown as MyClientRow[];
  return rows[0] ?? null;
}

export async function getMyPortal(
  ctx: TenantContext,
  tenantId: string = ctx.tenantId,
): Promise<MyPortalData> {
  const clientRow = await loadOwnClient(ctx, tenantId);
  if (!clientRow) {
    return { client: null, upcoming: [], past: [] };
  }
  const client: MyClient = {
    id: clientRow.id,
    firstName: clientRow.first_name,
    lastName: clientRow.last_name,
    email: clientRow.email,
    phone: clientRow.phone,
    marketingEmailOptIn: clientRow.marketing_email_opt_in,
    marketingSmsOptIn: clientRow.marketing_sms_opt_in,
  };

  const upcomingRows = (await ctx.db.execute(sql`
    select ${APPOINTMENT_COLUMNS}
      from public.appointments a
     where a.tenant_id = ${tenantId}
       and a.client_id = any (private.authz_client_ids(a.tenant_id))
       and a.status in ('pending', 'confirmed')
       and a.start_at >= now()
     order by a.start_at asc
     limit 20
  `)) as unknown as MyAppointmentRow[];

  const pastRows = (await ctx.db.execute(sql`
    select ${APPOINTMENT_COLUMNS}
      from public.appointments a
     where a.tenant_id = ${tenantId}
       and a.client_id = any (private.authz_client_ids(a.tenant_id))
       and a.start_at < now()
     order by a.start_at desc
     limit 20
  `)) as unknown as MyAppointmentRow[];

  return {
    client,
    upcoming: upcomingRows.map(toMyAppointment),
    past: pastRows.map(toMyAppointment),
  };
}

export interface UpdateMyContactPatch {
  firstName?: string;
  lastName?: string | null;
  email?: string | null;
  phone?: string | null;
  marketingEmailOptIn?: boolean;
  marketingSmsOptIn?: boolean;
}

function normalizeOwnPhone(value: string | null): string | null {
  const stripped = value?.replace(/[\s().-]/g, '') ?? '';
  if (!stripped) {
    return null;
  }
  if (!/^\+?\d{6,20}$/.test(stripped)) {
    throw new BookingError('VALIDATION', 'Enter a valid phone number');
  }
  return stripped;
}

function normalizeOwnText(
  value: string | null,
  max: number,
  label: string,
): string | null {
  const trimmed = value?.trim() ?? '';
  if (!trimmed) {
    return null;
  }
  if (trimmed.length > max) {
    throw new BookingError('VALIDATION', `${label} is too long`);
  }
  return trimmed;
}

// Self-update of the own client row (0030 §4.6 clients_self_update —
// the column grant there lists exactly these columns; the domain
// allow-list here is the enforcement, per migration adaptation A5).
export async function updateMyContact(
  ctx: TenantContext,
  patch: UpdateMyContactPatch,
): Promise<{ clientId: string }> {
  const own = await loadOwnClient(ctx, ctx.tenantId);
  if (!own) {
    throw new BookingError('NOT_FOUND', NO_ACCOUNT_MESSAGE);
  }

  const sets: SQL[] = [];
  if (patch.firstName !== undefined) {
    const firstName = patch.firstName.trim();
    if (!firstName) {
      throw new BookingError('VALIDATION', 'Enter the first name');
    }
    if (firstName.length > 80) {
      throw new BookingError('VALIDATION', 'First name is too long');
    }
    sets.push(sql`first_name = ${firstName}`);
  }
  if (patch.lastName !== undefined) {
    sets.push(
      sql`last_name = ${normalizeOwnText(patch.lastName, 80, 'Last name')}`,
    );
  }
  if (patch.email !== undefined) {
    sets.push(sql`email = ${normalizeOwnText(patch.email, 254, 'Email')}`);
  }
  if (patch.phone !== undefined) {
    sets.push(sql`phone = ${normalizeOwnPhone(patch.phone)}`);
  }
  if (patch.marketingEmailOptIn !== undefined) {
    sets.push(sql`marketing_email_opt_in = ${patch.marketingEmailOptIn}`);
  }
  if (patch.marketingSmsOptIn !== undefined) {
    sets.push(sql`marketing_sms_opt_in = ${patch.marketingSmsOptIn}`);
  }

  if (sets.length === 0) {
    return { clientId: own.id };
  }
  try {
    await ctx.db.execute(sql`
      update public.clients
         set ${sql.join(sets, sql.raw(', '))}
       where id = ${own.id} and tenant_id = ${ctx.tenantId}
         and anonymised_at is null
    `);
  } catch (error) {
    if (pgSqlState(error) === '23505') {
      throw new BookingError(
        'CONFLICT',
        'Another client already has that email or phone number.',
      );
    }
    throw error;
  }
  return { clientId: own.id };
}

// Self-delete = the staff anonymise shape (0030/Phase 7) on the own
// row, audited as a self action. The audit row is written BEFORE the
// anonymising update: authz_tenant_ids()' client_accounts leg excludes
// anonymised clients, so the audit INSERT policy would refuse the row
// afterwards and roll the whole delete back.
export async function deleteMyData(
  ctx: TenantContext,
): Promise<{ clientId: string; anonymised: true }> {
  const own = await loadOwnClient(ctx, ctx.tenantId);
  if (!own) {
    const anonymised = (await ctx.db.execute(sql`
      select id::text as id
        from public.clients
       where tenant_id = ${ctx.tenantId}
         and id = any (private.authz_client_ids(tenant_id))
         and anonymised_at is not null
       limit 1
    `)) as unknown as Array<{ id: string }>;
    if (anonymised[0]) {
      throw new BookingError('CONFLICT', 'This data has already been deleted.');
    }
    throw new BookingError('NOT_FOUND', NO_ACCOUNT_MESSAGE);
  }
  await writeAudit(ctx, {
    action: 'client.anonymise_self',
    entityType: 'client',
    entityId: own.id,
    metadata: {},
  });
  await ctx.db.execute(sql`
    update public.clients
       set ${ANONYMISE_SETS}
     where id = ${own.id} and tenant_id = ${ctx.tenantId}
  `);
  return { clientId: own.id, anonymised: true };
}

export interface MyExportAnswer {
  value: unknown;
  sensitive: boolean;
  decryptionFailed?: true;
}

export interface MyExportData {
  client: MyClient & { createdAt: string };
  appointments: MyAppointment[];
  submissions: Array<{
    id: string;
    formId: string;
    appointmentId: string;
    submittedAt: string;
    answers: Record<string, MyExportAnswer>;
  }>;
}

// Data-subject export of the own rows: client + appointments + form
// submissions (sensitive answers DECRYPTED — it is the subject's own
// data; Phase 7 reveal machinery stays staff-side). A decryption
// failure (missing/rotated key) degrades that one answer to a flagged
// null instead of failing the whole export. Audited in the same tx.
export async function exportMyData(
  ctx: TenantContext,
): Promise<MyExportData> {
  const clientRows = (await ctx.db.execute(sql`
    select id::text as id, first_name, last_name, email, phone,
           marketing_email_opt_in, marketing_sms_opt_in,
           ${iso('created_at', 'created_at')}
      from public.clients
     where tenant_id = ${ctx.tenantId}
       and id = any (private.authz_client_ids(tenant_id))
       and anonymised_at is null
     order by created_at asc
     limit 1
  `)) as unknown as Array<MyClientRow & { created_at: string }>;
  const clientRow = clientRows[0];
  if (!clientRow) {
    throw new BookingError('NOT_FOUND', NO_ACCOUNT_MESSAGE);
  }
  const client: MyExportData['client'] = {
    id: clientRow.id,
    firstName: clientRow.first_name,
    lastName: clientRow.last_name,
    email: clientRow.email,
    phone: clientRow.phone,
    marketingEmailOptIn: clientRow.marketing_email_opt_in,
    marketingSmsOptIn: clientRow.marketing_sms_opt_in,
    createdAt: clientRow.created_at,
  };

  const appointmentRows = (await ctx.db.execute(sql`
    select ${APPOINTMENT_COLUMNS}
      from public.appointments a
     where a.tenant_id = ${ctx.tenantId}
       and a.client_id = any (private.authz_client_ids(a.tenant_id))
     order by a.start_at desc
     limit 500
  `)) as unknown as MyAppointmentRow[];
  const appointments = appointmentRows.map(toMyAppointment);

  const submissionRows = (await ctx.db.execute(sql`
    select id::text as id, form_id::text as form_id,
           appointment_id::text as appointment_id,
           answers::text as answers_text,
           ${iso('submitted_at', 'submitted_at')}
      from public.form_submissions
     where tenant_id = ${ctx.tenantId}
       and client_id = any (private.authz_client_ids(tenant_id))
     order by submitted_at desc
     limit 500
  `)) as unknown as Array<{
    id: string;
    form_id: string;
    appointment_id: string;
    answers_text: unknown;
    submitted_at: string;
  }>;

  const submissions = submissionRows.map((row) => {
    let parsed: unknown = row.answers_text;
    if (typeof parsed === 'string') {
      try {
        parsed = JSON.parse(parsed) as unknown;
      } catch {
        parsed = {};
      }
    }
    const answers: Record<string, MyExportAnswer> = {};
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [fieldId, entry] of Object.entries(
        parsed as Record<string, unknown>,
      )) {
        const raw =
          entry && typeof entry === 'object' && !Array.isArray(entry)
            ? (entry as { value?: unknown }).value
            : null;
        if (isEncryptedValue(raw)) {
          try {
            const plaintext = decryptAnswer(raw as string);
            let value: unknown = plaintext;
            if (plaintext.startsWith('[') || plaintext.startsWith('{')) {
              try {
                value = JSON.parse(plaintext) as unknown;
              } catch {
                value = plaintext;
              }
            }
            answers[fieldId] = { value, sensitive: true };
          } catch {
            answers[fieldId] = {
              value: null,
              sensitive: true,
              decryptionFailed: true,
            };
          }
        } else {
          answers[fieldId] = { value: raw ?? null, sensitive: false };
        }
      }
    }
    return {
      id: row.id,
      formId: row.form_id,
      appointmentId: row.appointment_id,
      submittedAt: row.submitted_at,
      answers,
    };
  });

  await writeAudit(ctx, {
    action: 'client.export_self',
    entityType: 'client',
    entityId: clientRow.id,
    metadata: { submissions: submissions.length },
  });

  return { client, appointments, submissions };
}
