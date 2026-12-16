-- =============================================================================
-- Bookwise · 0035 notifications: notification_templates, notification_deliveries
--
-- Blueprint label: 0014 Notifications.
--
-- Verbatim sources: 03-schema-features.sql lines 570-623 (both tables, the
-- ck_notification_templates__body channel check, dedupe + tenant/appointment
-- indexes); 04-rls-policies.sql §3 templates generator call (line 344);
-- 06-triggers.sql §1 touch pattern (existence-guarded, as in
-- 0002/0003/0005/0024).
--
-- Adaptations (each marked inline):
--   A1. notification_deliveries RLS is hand-written, NOT 04 line 345's
--       generator call ('settings:read', null-write): that shape grants
--       SELECT only, tenant-wide, with no INSERT — a member-side test-send
--       through withTenant could never insert its delivery row. Here:
--       grant select+insert; SELECT requires settings:read, INSERT
--       requires settings:write (authz_can shape, as in the 0013
--       append-only precedent); no UPDATE/DELETE grants or policies, so
--       delivery status transitions (queued → sent/skipped/…) remain the
--       privileged job runner's writes (it bypasses RLS). Risk noted:
--       test-send must send through the runner/privileged path, or a
--       follow-up migration must grant UPDATE gated on settings:write.
--   A2. No 06 §7 append-only trigger on notification_deliveries here:
--       §7 lists the table whole-table append-only, but the delivery
--       lifecycle is status updates by design — the same conflict as
--       outbox_events (see 0036). Member writes are already append-only
--       at the grant level (A1); a per-transition trigger, if wanted,
--       lands with a later triggers migration (cf. 0030 A6).
-- =============================================================================

-- (03-schema-features.sql lines 570-592, verbatim.)
create table public.notification_templates (
  id                    uuid primary key default gen_random_uuid(),
  tenant_id             uuid not null references public.tenants(id) on delete cascade,
  event                 text not null check (event in (
                          'booking_confirmed','booking_rescheduled','booking_cancelled',
                          'reminder','receipt','review_request','waitlist_offer',
                          'no_show_fee','late_cancellation_fee','form_reminder','announcement')),
  channel               text not null check (channel in ('email','sms')),
  subject               text,
  body_html             text,
  body_text             text,
  is_enabled            boolean not null default true,
  send_offset_minutes   int check (send_offset_minutes between -43200 and 43200),
  respect_quiet_hours   boolean not null default true,
  min_lead_minutes      int not null default 30,
  version               int not null default 1,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  constraint ck_notification_templates__body check (
    (channel = 'email' and body_html is not null and subject is not null) or
    (channel = 'sms'   and body_text is not null)
  )
);

create unique index uq_notification_templates__tenant_event_channel
  on public.notification_templates (tenant_id, event, channel, version);


-- (03-schema-features.sql lines 598-623, verbatim.)
create table public.notification_deliveries (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references public.tenants(id) on delete cascade,
  appointment_id      uuid references public.appointments(id) on delete set null,
  client_id           uuid references public.clients(id) on delete set null,
  template_id         uuid references public.notification_templates(id) on delete set null,
  template_version    int,
  channel             text not null check (channel in ('email','sms')),
  to_address          text not null,
  status              text not null check (status in (
                        'queued','sent','delivered','bounced','failed','skipped_late',
                        'skipped_status','suppressed')),
  provider            text,
  provider_message_id text,
  error               text,
  attempts            int not null default 0,
  dedupe_key          text not null,
  sent_at             timestamptz,
  created_at          timestamptz not null default now()
);

create unique index uq_notification_deliveries__dedupe on public.notification_deliveries (dedupe_key);
create index idx_notification_deliveries__tenant_created
  on public.notification_deliveries (tenant_id, created_at desc);
create index idx_notification_deliveries__appointment
  on public.notification_deliveries (appointment_id) where appointment_id is not null;


-- ----------------------------------------------------------------------------
-- RLS. Templates: 04 §3 line 344 generator call, verbatim arguments.
-- Deliveries: hand-written per adaptation A1.
-- ----------------------------------------------------------------------------
select private.apply_tenant_rls('public.notification_templates', 'settings:read', 'settings:write');

alter table public.notification_deliveries enable row level security;
revoke all on table public.notification_deliveries from anon, authenticated;
grant select, insert on table public.notification_deliveries to authenticated;

create policy notification_deliveries_select on public.notification_deliveries
  for select to authenticated
  using ( private.authz_can(tenant_id, 'settings:read') );
create policy notification_deliveries_insert on public.notification_deliveries
  for insert to authenticated
  with check ( private.authz_can(tenant_id, 'settings:write') );

-- updated_at maintenance (06 §1 pattern, existence-guarded — same block
-- as 0002/0003/0005/0024). Attaches tg_notification_templates__touch_updated_at;
-- notification_deliveries has no updated_at column.
do $$
declare
  t record;
begin
  for t in
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    join pg_attribute a on a.attrelid = c.oid
    where n.nspname = 'public'
      and c.relkind = 'r'
      and a.attname = 'updated_at'
      and not a.attisdropped
      -- adaptation: skip tables whose touch trigger already exists
      and not exists (
        select 1 from pg_trigger tr
        where tr.tgrelid = c.oid
          and tr.tgname = format('tg_%s__touch_updated_at', c.relname)
          and not tr.tgisinternal
      )
  loop
    execute format(
      'create trigger tg_%1$s__touch_updated_at
         before update on public.%1$s
         for each row execute function private.tg_touch_updated_at()',
      t.relname
    );
  end loop;
end $$;

-- Self-check (04 §5, verbatim as in 0003/0005/0024).
do $$
declare
  v_missing text;
begin
  select string_agg(c.relname, ', ')
    into v_missing
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public'
     and c.relkind = 'r'
     and not c.relrowsecurity
     and c.relname not in ('schema_migrations');

  if v_missing is not null then
    raise exception 'RLS is not enabled on: %', v_missing;
  end if;
end $$;
