import { sql, type SQL } from 'drizzle-orm';
import type { TenantContext } from '../tenancy/context';
import { BookingError } from '../booking/errors';

// Client detail (S10 tabs, Ruling 9): header facts + flags, next 3
// upcoming, last-5 rhythm dates, history (limit 100), RLS-filtered
// notes, and form-submission summaries. Submissions NEVER select the
// answers column — the reveal path (forms domain) is the only read
// of plaintext/ciphertext. An anonymised or foreign-tenant client
// throws NOT_FOUND: the UI renders its removed state from that, and
// RLS hiding an read:own caller's unseen client lands the same way.

function iso(expr: string, alias: string): SQL {
  return sql.raw(
    `to_char(${expr} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as ${alias}`,
  );
}

export interface ClientDetailClient {
  id: string;
  firstName: string;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  countryCode: string | null;
  birthDate: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  region: string | null;
  postalCode: string | null;
  tags: string[];
  isBlocked: boolean;
  blockedReason: string | null;
  requiresDeposit: boolean;
  noShowCount: number;
  preferredStaffProfileId: string | null;
  createdAt: string;
}

export interface ClientDetailAppointment {
  id: string;
  serviceName: string;
  startAt: string;
  endAt: string;
  status: string;
}

export interface ClientHistoryAppointment extends ClientDetailAppointment {
  priceMinor: number;
  addonsTotalMinor: number;
}

export interface ClientNoteRow {
  id: string;
  authorId: string | null;
  visibility: string;
  body: string;
  createdAt: string;
}

export interface ClientSubmissionSummary {
  id: string;
  formId: string;
  formName: string;
  appointmentId: string | null;
  submittedAt: string;
  encrypted: boolean;
}

export interface ClientDetail {
  client: ClientDetailClient;
  lastVisitAt: string | null;
  nextAt: string | null;
  visitsCount: number;
  spendMinor: number;
  lastVisit: ClientDetailAppointment | null;
  upcoming: ClientDetailAppointment[];
  rhythmDates: string[];
  history: ClientHistoryAppointment[];
  notes: ClientNoteRow[];
  submissions: ClientSubmissionSummary[];
}

interface ClientDbRow {
  id: string;
  first_name: string;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  country_code: string | null;
  birth_date: string | null;
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  region: string | null;
  postal_code: string | null;
  tags: string[] | null;
  is_blocked: boolean;
  blocked_reason: string | null;
  requires_deposit: boolean;
  no_show_count: number;
  preferred_staff_profile_id: string | null;
  created_at: string;
}

interface AppointmentDbRow {
  id: string;
  service_name: string;
  start_at: string;
  end_at: string;
  status: string;
}

export async function getClientDetail(
  ctx: TenantContext,
  clientId: string,
): Promise<ClientDetail> {
  const clientRows = (await ctx.db.execute(sql`
    select id::text as id, first_name, last_name, email::text as email,
           phone, country_code::text as country_code, birth_date::text as birth_date,
           address_line1, address_line2, city, region, postal_code,
           tags, is_blocked, blocked_reason, requires_deposit,
           no_show_count, preferred_staff_profile_id::text as preferred_staff_profile_id,
           ${iso('created_at', 'created_at')}
      from public.clients
     where id = ${clientId} and tenant_id = ${ctx.tenantId}
       and anonymised_at is null
     limit 1
  `)) as unknown as ClientDbRow[];
  const clientRow = clientRows[0];
  if (!clientRow) {
    throw new BookingError('NOT_FOUND', 'Client not found in this workspace.');
  }

  const aggRows = (await ctx.db.execute(sql`
    select
      case when last_visit_at_raw is null then null
           else to_char(last_visit_at_raw at time zone 'UTC',
                        'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') end as last_visit_at,
      case when next_at_raw is null then null
           else to_char(next_at_raw at time zone 'UTC',
                        'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') end as next_at,
      visits_count,
      spend_minor_raw::text as spend_minor_text
    from (
      select
        max(end_at) filter (where status = 'completed') as last_visit_at_raw,
        min(start_at) filter (
          where status in ('pending', 'confirmed') and start_at > now()
        ) as next_at_raw,
        count(*) filter (where status = 'completed')::int as visits_count,
        coalesce(sum(service_price_minor + addons_total_minor)
                  filter (where status <> 'cancelled'), 0)::bigint as spend_minor_raw
        from public.appointments
       where client_id = ${clientId} and tenant_id = ${ctx.tenantId}
    ) agg
  `)) as unknown as Array<{
    last_visit_at: string | null;
    next_at: string | null;
    visits_count: number;
    spend_minor_text: string;
  }>;
  const agg = aggRows[0]!;

  const upcomingRows = (await ctx.db.execute(sql`
    select id::text as id, service_name,
           ${iso('start_at', 'start_at')}, ${iso('end_at', 'end_at')},
           status::text as status
      from public.appointments
     where client_id = ${clientId} and tenant_id = ${ctx.tenantId}
       and status in ('pending', 'confirmed') and start_at > now()
     order by start_at asc, id asc
     limit 3
  `)) as unknown as AppointmentDbRow[];

  const rhythmRows = (await ctx.db.execute(sql`
    select id::text as id, service_name,
           ${iso('start_at', 'start_at')}, ${iso('end_at', 'end_at')},
           status::text as status
      from public.appointments
     where client_id = ${clientId} and tenant_id = ${ctx.tenantId}
       and status = 'completed'
     order by end_at desc, id desc
     limit 5
  `)) as unknown as AppointmentDbRow[];

  const historyRows = (await ctx.db.execute(sql`
    select id::text as id, service_name,
           ${iso('start_at', 'start_at')}, ${iso('end_at', 'end_at')},
           status::text as status,
           service_price_minor::text as price_minor_text,
           addons_total_minor::text as addons_total_minor_text
      from public.appointments
     where client_id = ${clientId} and tenant_id = ${ctx.tenantId}
     order by start_at desc, id desc
     limit 100
  `)) as unknown as Array<
    AppointmentDbRow & {
      price_minor_text: string;
      addons_total_minor_text: string;
    }
  >;

  // Notes visibility is RLS's job (0030 §4.2 narrowing): under
  // withTenant the rows returned are already the caller's permitted
  // set (any visibility within it); the tenant pin is the backstop.
  const noteRows = (await ctx.db.execute(sql`
    select id::text as id, author_id::text as author_id, visibility, body,
           ${iso('created_at', 'created_at')}
      from public.client_notes
     where client_id = ${clientId} and tenant_id = ${ctx.tenantId}
     order by created_at desc, id desc
  `)) as unknown as Array<{
    id: string;
    author_id: string | null;
    visibility: string;
    body: string;
    created_at: string;
  }>;

  const submissionRows = (await ctx.db.execute(sql`
    select fs.id::text as id, fs.form_id::text as form_id, f.name as form_name,
           fs.appointment_id::text as appointment_id,
           ${iso('fs.submitted_at', 'submitted_at')},
           fs.encrypted as encrypted
      from public.form_submissions fs
      join public.forms f
        on f.id = fs.form_id and f.tenant_id = fs.tenant_id
     where fs.client_id = ${clientId} and fs.tenant_id = ${ctx.tenantId}
     order by fs.submitted_at desc, fs.id desc
  `)) as unknown as Array<{
    id: string;
    form_id: string;
    form_name: string;
    appointment_id: string | null;
    submitted_at: string;
    encrypted: boolean;
  }>;

  const toAppointment = (row: AppointmentDbRow): ClientDetailAppointment => ({
    id: row.id,
    serviceName: row.service_name,
    startAt: row.start_at,
    endAt: row.end_at,
    status: row.status,
  });

  return {
    client: {
      id: clientRow.id,
      firstName: clientRow.first_name,
      lastName: clientRow.last_name,
      email: clientRow.email,
      phone: clientRow.phone,
      countryCode: clientRow.country_code?.trim() || null,
      birthDate: clientRow.birth_date,
      addressLine1: clientRow.address_line1,
      addressLine2: clientRow.address_line2,
      city: clientRow.city,
      region: clientRow.region,
      postalCode: clientRow.postal_code,
      tags: clientRow.tags ?? [],
      isBlocked: clientRow.is_blocked,
      blockedReason: clientRow.blocked_reason,
      requiresDeposit: clientRow.requires_deposit,
      noShowCount: clientRow.no_show_count,
      preferredStaffProfileId: clientRow.preferred_staff_profile_id,
      createdAt: clientRow.created_at,
    },
    lastVisitAt: agg.last_visit_at,
    nextAt: agg.next_at,
    visitsCount: agg.visits_count,
    spendMinor: Number(agg.spend_minor_text),
    lastVisit: rhythmRows[0] ? toAppointment(rhythmRows[0]) : null,
    upcoming: upcomingRows.map(toAppointment),
    rhythmDates: rhythmRows.map((row) => row.end_at),
    history: historyRows.map((row) => ({
      ...toAppointment(row),
      priceMinor: Number(row.price_minor_text),
      addonsTotalMinor: Number(row.addons_total_minor_text),
    })),
    notes: noteRows.map((row) => ({
      id: row.id,
      authorId: row.author_id,
      visibility: row.visibility,
      body: row.body,
      createdAt: row.created_at,
    })),
    submissions: submissionRows.map((row) => ({
      id: row.id,
      formId: row.form_id,
      formName: row.form_name,
      appointmentId: row.appointment_id,
      submittedAt: row.submitted_at,
      encrypted: row.encrypted,
    })),
  };
}
