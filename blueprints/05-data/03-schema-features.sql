-- =============================================================================
-- Bookwise · Feature schema: clients, forms, commerce, engagement, platform, ops
-- Part 2 of 2. Core schema (identity, tenancy, catalog, scheduling) is
-- 02-schema-core.sql. RLS policies are 04-rls-policies.sql.
--
-- Assumes 02-schema-core.sql has been applied (tables: tenants, locations,
-- members, staff_profiles, services, resources, appointments, class_sessions).
-- =============================================================================


-- ----------------------------------------------------------------------------
-- 0007 · Clients
-- ----------------------------------------------------------------------------

create table public.clients (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references public.tenants(id) on delete cascade,
  first_name        text not null check (length(btrim(first_name)) between 1 and 80),
  last_name         text,
  email             citext,
  phone             text,          -- E.164
  birth_date        date,
  address_line1     text,
  address_line2     text,
  city              text,
  region            text,
  postal_code       text,
  country_code      char(2),
  notes             text check (length(notes) <= 4000),
  tags              text[] not null default '{}',
  -- consent is explicit and sourced
  marketing_email_opt_in boolean not null default false,
  marketing_sms_opt_in   boolean not null default false,
  consent_source         text,
  consent_at             timestamptz,
  -- behavioural flags, maintained by triggers/jobs
  no_show_count     int not null default 0 check (no_show_count >= 0),
  is_blocked        boolean not null default false,
  blocked_reason    text,
  requires_deposit  boolean not null default false,
  -- preferred staff, learned from history (nullable, advisory only)
  preferred_staff_profile_id uuid references public.staff_profiles(id) on delete set null,
  -- lifecycle
  anonymised_at     timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint ck_clients__contact check (email is not null or phone is not null),
  constraint ck_clients__consent check (
    (marketing_email_opt_in = false and marketing_sms_opt_in = false) or consent_at is not null
  )
);

-- Dedupe: at most one live client per (tenant, email) and per (tenant, phone).
create unique index uq_clients__tenant_email on public.clients (tenant_id, email)
  where email is not null and anonymised_at is null;
create unique index uq_clients__tenant_phone on public.clients (tenant_id, phone)
  where phone is not null and anonymised_at is null;
create index idx_clients__tenant_name on public.clients
  using gin ((coalesce(first_name,'') || ' ' || coalesce(last_name,'')) gin_trgm_ops)
  where anonymised_at is null;
create index idx_clients__tenant_created on public.clients (tenant_id, created_at desc);

alter table public.appointments
  add constraint fk_appointments__client
  foreign key (client_id) references public.clients(id) on delete restrict;

alter table public.class_attendees
  add constraint fk_class_attendees__client
  foreign key (client_id) references public.clients(id) on delete restrict;


create table public.client_accounts (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references public.tenants(id) on delete cascade,
  client_id  uuid not null references public.clients(id) on delete cascade,
  user_id    uuid not null,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz
);

create unique index uq_client_accounts__client on public.client_accounts (client_id);
create index idx_client_accounts__user on public.client_accounts (user_id);


create table public.client_notes (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references public.tenants(id) on delete cascade,
  client_id  uuid not null references public.clients(id) on delete cascade,
  author_id  uuid references public.members(id) on delete set null,
  body       text not null check (length(body) between 1 and 4000),
  visibility text not null default 'internal' check (visibility in ('internal','client_visible')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index idx_client_notes__client on public.client_notes (client_id, created_at desc);


create table public.client_merge_log (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants(id) on delete cascade,
  kept_client_id uuid not null references public.clients(id) on delete cascade,
  merged_client_id uuid not null,
  merged_by      uuid references public.members(id),
  moved          jsonb not null,   -- {"appointments": n, "notes": n, "payments": n, ...}
  created_at     timestamptz not null default now()
);


-- ----------------------------------------------------------------------------
-- 0010 · Intake forms
-- ----------------------------------------------------------------------------

create type public.form_field_type as enum (
  'text','textarea','number','date','select','multiselect','checkbox','consent'
);

create table public.forms (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  name        text not null check (length(btrim(name)) between 1 and 120),
  description text,
  is_required boolean not null default true,
  archived_at timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index idx_forms__tenant on public.forms (tenant_id) where archived_at is null;

alter table public.services
  add constraint fk_services__intake_form
  foreign key (intake_form_id) references public.forms(id) on delete set null;


create table public.form_fields (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  form_id       uuid not null references public.forms(id) on delete cascade,
  type          public.form_field_type not null,
  label         text not null check (length(btrim(label)) between 1 and 200),
  help_text     text,
  placeholder   text,
  is_required   boolean not null default false,
  options       jsonb,          -- [{"value":"…","label":"…"}] for select/multiselect
  validation    jsonb,          -- {"min":0,"max":120,"pattern":"…","maxLength":500}
  -- answers of this type are encrypted at rest (health-adjacent data)
  is_sensitive  boolean not null default false,
  position      smallint not null default 0,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint ck_form_fields__options check (
    type not in ('select','multiselect') or (options is not null and jsonb_array_length(options) > 0)
  )
);

create index idx_form_fields__form on public.form_fields (form_id, position);


create table public.form_submissions (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants(id) on delete cascade,
  form_id        uuid not null references public.forms(id) on delete restrict,
  client_id      uuid not null references public.clients(id) on delete cascade,
  appointment_id uuid references public.appointments(id) on delete set null,
  -- {"<field_id>": {"value": "…"}} ; values for sensitive fields are ciphertext
  answers        jsonb not null,
  encrypted      boolean not null default false,
  submitted_at   timestamptz not null default now()
);

create index idx_form_submissions__client on public.form_submissions (client_id, submitted_at desc);
create index idx_form_submissions__appointment on public.form_submissions (appointment_id);


-- ----------------------------------------------------------------------------
-- 0011 · Visits, payments, refunds, invoices
-- ----------------------------------------------------------------------------

create type public.visit_status as enum ('open','finalised','refunded','partially_refunded');
create type public.payment_kind as enum (
  'deposit','prepayment','balance','no_show_fee','late_cancellation_fee','package_purchase',
  'membership_renewal','gift_card_purchase'
);
create type public.payment_status as enum (
  'requires_payment','processing','succeeded','failed','refunded','partially_refunded'
);
create type public.payment_method as enum ('card','cash','other','package_credit','gift_card');
create type public.payment_provider as enum ('stripe','manual');

create table public.visits (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references public.tenants(id) on delete cascade,
  appointment_id    uuid unique references public.appointments(id) on delete set null,
  client_id         uuid not null references public.clients(id) on delete restrict,
  staff_profile_id  uuid references public.staff_profiles(id) on delete set null,
  location_id       uuid references public.locations(id) on delete set null,
  status            public.visit_status not null default 'open',
  subtotal_minor    bigint not null default 0 check (subtotal_minor >= 0),
  discount_minor    bigint not null default 0 check (discount_minor >= 0),
  tax_minor         bigint not null default 0 check (tax_minor >= 0),
  tip_minor         bigint not null default 0 check (tip_minor >= 0),
  total_minor       bigint not null default 0 check (total_minor >= 0),
  currency          char(3) not null references public.currencies(code),
  discount_code_id  uuid,
  note              text,
  finalised_at      timestamptz,
  created_by        uuid references public.members(id),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create index idx_visits__tenant_date on public.visits (tenant_id, created_at desc);
create index idx_visits__client on public.visits (client_id, created_at desc);
create index idx_visits__staff on public.visits (staff_profile_id, created_at desc);
create index idx_visits__finalised on public.visits (tenant_id, finalised_at)
  where status = 'finalised';


create table public.visit_lines (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants(id) on delete cascade,
  visit_id       uuid not null references public.visits(id) on delete cascade,
  kind           text not null check (kind in ('service','addon','product','fee','deposit_applied',
                                               'package_credit','gift_card','discount','other')),
  description    text not null,
  service_id     uuid references public.services(id) on delete set null,
  staff_profile_id uuid references public.staff_profiles(id) on delete set null,
  quantity       int not null default 1 check (quantity > 0),
  unit_price_minor bigint not null check (unit_price_minor >= 0),
  amount_minor   bigint not null,          -- may be negative for credits/discounts
  tax_rate_bps   int,
  position       smallint not null default 0
);

create index idx_visit_lines__visit on public.visit_lines (visit_id, position);


create table public.payments (
  id                        uuid primary key default gen_random_uuid(),
  tenant_id                 uuid not null references public.tenants(id) on delete cascade,
  client_id                 uuid references public.clients(id) on delete set null,
  appointment_id            uuid references public.appointments(id) on delete set null,
  visit_id                  uuid references public.visits(id) on delete set null,
  kind                      public.payment_kind not null,
  status                    public.payment_status not null default 'requires_payment',
  method                    public.payment_method not null default 'card',
  provider                  public.payment_provider not null default 'stripe',
  amount_minor              bigint not null check (amount_minor > 0),
  currency                  char(3) not null references public.currencies(code),
  refunded_amount_minor     bigint not null default 0 check (refunded_amount_minor >= 0),
  -- provider identifiers
  provider_payment_intent_id text,
  provider_charge_id         text,
  provider_payout_id         text,
  provider_customer_id       text,
  provider_payment_method_id text,
  -- audit
  failure_code              text,
  failure_message           text,
  metadata                  jsonb not null default '{}'::jsonb,
  recorded_by               uuid references public.members(id),
  succeeded_at              timestamptz,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  constraint ck_payments__refund_le_amount check (refunded_amount_minor <= amount_minor),
  constraint ck_payments__target check (appointment_id is not null or visit_id is not null),
  constraint ck_payments__manual_succeeded check (provider <> 'manual' or status = 'succeeded')
);

create unique index uq_payments__intent on public.payments (provider_payment_intent_id)
  where provider_payment_intent_id is not null;
create index idx_payments__tenant_created on public.payments (tenant_id, created_at desc);
create index idx_payments__appointment on public.payments (appointment_id) where appointment_id is not null;
create index idx_payments__visit on public.payments (visit_id) where visit_id is not null;
create index idx_payments__payout on public.payments (provider_payout_id) where provider_payout_id is not null;
create index idx_payments__open on public.payments (tenant_id, status)
  where status in ('requires_payment','processing');


create table public.saved_payment_methods (
  id                        uuid primary key default gen_random_uuid(),
  tenant_id                 uuid not null references public.tenants(id) on delete cascade,
  client_id                 uuid not null references public.clients(id) on delete cascade,
  provider                  public.payment_provider not null default 'stripe',
  provider_customer_id      text not null,
  provider_payment_method_id text not null,
  brand                     text,
  last4                     char(4),
  exp_month                 smallint check (exp_month between 1 and 12),
  exp_year                  smallint,
  is_default                boolean not null default true,
  created_at                timestamptz not null default now(),
  deleted_at                timestamptz
);

create unique index uq_saved_payment_methods__pm
  on public.saved_payment_methods (provider_payment_method_id) where deleted_at is null;
create index idx_saved_payment_methods__client
  on public.saved_payment_methods (client_id) where deleted_at is null;


create type public.refund_status as enum ('pending','succeeded','failed');

create table public.refunds (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references public.tenants(id) on delete cascade,
  payment_id        uuid not null references public.payments(id) on delete restrict,
  amount_minor      bigint not null check (amount_minor > 0),
  reason            text,
  status            public.refund_status not null default 'pending',
  provider_refund_id text,
  created_by        uuid references public.members(id),
  created_at        timestamptz not null default now(),
  succeeded_at      timestamptz
);

create index idx_refunds__payment on public.refunds (payment_id);


create table public.invoices (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants(id) on delete cascade,
  visit_id         uuid not null unique references public.visits(id) on delete restrict,
  sequence_number  bigint not null,
  invoice_number   text not null,
  issued_at        timestamptz not null default now(),
  -- frozen copy of the visit's figures at issue time
  snapshot         jsonb not null
);

create unique index uq_invoices__tenant_number on public.invoices (tenant_id, invoice_number);
create unique index uq_invoices__tenant_year_seq on public.invoices (tenant_id, sequence_number);


-- Gaps are allowed only if the tenant asks for it; by default numbering is
-- allocated inside the checkout transaction under a row lock.
create table public.invoice_sequences (
  tenant_id  uuid not null references public.tenants(id) on delete cascade,
  year       smallint not null,
  next_value bigint not null default 1,
  primary key (tenant_id, year)
);


-- ----------------------------------------------------------------------------
-- 0012 · Packages, memberships, gift cards, discounts, taxes
-- ----------------------------------------------------------------------------

create table public.packages (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references public.tenants(id) on delete cascade,
  name              text not null check (length(btrim(name)) between 1 and 120),
  description       text,
  service_id        uuid references public.services(id) on delete set null,
  credit_count      int not null check (credit_count > 0),
  price_minor       bigint not null check (price_minor >= 0),
  expires_after_days int check (expires_after_days > 0),
  archived_at       timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create index idx_packages__tenant on public.packages (tenant_id) where archived_at is null;


create table public.package_purchases (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants(id) on delete cascade,
  package_id      uuid not null references public.packages(id) on delete restrict,
  client_id       uuid not null references public.clients(id) on delete cascade,
  credits_total   int not null check (credits_total > 0),
  credits_used    int not null default 0 check (credits_used >= 0),
  amount_paid_minor bigint not null default 0 check (amount_paid_minor >= 0),
  payment_id      uuid references public.payments(id) on delete set null,
  expires_at      timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint ck_package_purchases__balance check (credits_used <= credits_total)
);

create index idx_package_purchases__client on public.package_purchases (client_id);


create table public.package_ledger (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references public.tenants(id) on delete cascade,
  package_purchase_id uuid not null references public.package_purchases(id) on delete cascade,
  delta               int not null check (delta <> 0),
  reason              text not null check (reason in ('purchase','redeem','refund','expire','adjust')),
  appointment_id      uuid references public.appointments(id) on delete set null,
  visit_id            uuid references public.visits(id) on delete set null,
  created_by          uuid references public.members(id),
  created_at          timestamptz not null default now()
);

create index idx_package_ledger__purchase on public.package_ledger (package_purchase_id, created_at);


create table public.memberships (
  id                   uuid primary key default gen_random_uuid(),
  tenant_id            uuid not null references public.tenants(id) on delete cascade,
  name                 text not null,
  description          text,
  price_minor          bigint not null check (price_minor >= 0),
  billing_period       text not null check (billing_period in ('monthly','quarterly','yearly')),
  credits_per_period   int not null default 0 check (credits_per_period >= 0),
  credit_service_id    uuid references public.services(id) on delete set null,
  discount_bps         int not null default 0 check (discount_bps between 0 and 10000),
  archived_at          timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

create type public.membership_status as enum ('active','past_due','cancelled','paused');

create table public.membership_subscriptions (
  id                        uuid primary key default gen_random_uuid(),
  tenant_id                 uuid not null references public.tenants(id) on delete cascade,
  membership_id             uuid not null references public.memberships(id) on delete restrict,
  client_id                 uuid not null references public.clients(id) on delete cascade,
  status                    public.membership_status not null default 'active',
  provider_subscription_id  text,
  provider_customer_id      text,
  current_period_start      date not null,
  current_period_end        date not null,
  credits_remaining         int not null default 0 check (credits_remaining >= 0),
  cancel_at_period_end      boolean not null default false,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now()
);

create unique index uq_membership_subscriptions__client_membership
  on public.membership_subscriptions (client_id, membership_id) where status <> 'cancelled';
create index idx_membership_subscriptions__tenant on public.membership_subscriptions (tenant_id, status);


create table public.gift_cards (
  id                   uuid primary key default gen_random_uuid(),
  tenant_id            uuid not null references public.tenants(id) on delete cascade,
  code                 citext not null,
  initial_amount_minor bigint not null check (initial_amount_minor > 0),
  balance_minor        bigint not null check (balance_minor >= 0),
  currency             char(3) not null references public.currencies(code),
  purchased_by_client_id uuid references public.clients(id) on delete set null,
  recipient_client_id  uuid references public.clients(id) on delete set null,
  expires_at           timestamptz,
  is_active            boolean not null default true,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  constraint ck_gift_cards__balance check (balance_minor <= initial_amount_minor)
);

create unique index uq_gift_cards__tenant_code on public.gift_cards (tenant_id, code);


create table public.gift_card_transactions (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  gift_card_id  uuid not null references public.gift_cards(id) on delete cascade,
  delta_minor   bigint not null check (delta_minor <> 0),
  balance_after_minor bigint not null check (balance_after_minor >= 0),
  reason        text not null check (reason in ('issue','redeem','refund','adjust')),
  visit_id      uuid references public.visits(id) on delete set null,
  created_by    uuid references public.members(id),
  created_at    timestamptz not null default now()
);

create index idx_gift_card_transactions__card on public.gift_card_transactions (gift_card_id, created_at);


create type public.discount_kind as enum ('percent','fixed');

create table public.discount_codes (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references public.tenants(id) on delete cascade,
  code                citext not null,
  kind                public.discount_kind not null,
  value_bps           int check (value_bps between 1 and 10000),
  value_minor         bigint check (value_minor > 0),
  applies_to          text not null default 'all' check (applies_to in ('all','services','first_visit')),
  min_subtotal_minor  bigint check (min_subtotal_minor >= 0),
  max_redemptions     int check (max_redemptions > 0),
  times_redeemed      int not null default 0 check (times_redeemed >= 0),
  valid_from          timestamptz,
  valid_until         timestamptz,
  is_active           boolean not null default true,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint ck_discount_codes__value check (
    (kind = 'percent' and value_bps is not null and value_minor is null) or
    (kind = 'fixed'   and value_minor is not null and value_bps is null)
  ),
  constraint ck_discount_codes__cap check (max_redemptions is null or times_redeemed <= max_redemptions)
);

create unique index uq_discount_codes__tenant_code on public.discount_codes (tenant_id, code);
create index idx_discount_codes__tenant on public.discount_codes (tenant_id) where is_active;

alter table public.visits
  add constraint fk_visits__discount_code
  foreign key (discount_code_id) references public.discount_codes(id) on delete set null;


create table public.tax_rates (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  name        text not null,
  rate_bps    int not null check (rate_bps between 0 and 10000),
  is_inclusive boolean not null default false,
  is_default  boolean not null default false,
  archived_at timestamptz,
  created_at  timestamptz not null default now()
);

create index idx_tax_rates__tenant on public.tax_rates (tenant_id) where archived_at is null;


-- ----------------------------------------------------------------------------
-- 0013 · Cancellation policy (versioned, append-only)
-- ----------------------------------------------------------------------------

create type public.fee_type as enum ('none','fixed','percent','full');

create table public.cancellation_policies (
  id                       uuid primary key default gen_random_uuid(),
  tenant_id                uuid not null references public.tenants(id) on delete cascade,
  version                  int not null,
  free_cancellation_hours  int not null default 24 check (free_cancellation_hours between 0 and 720),
  late_fee_type            public.fee_type not null default 'percent',
  late_fee_value_bps       int check (late_fee_value_bps between 0 and 10000),
  late_fee_value_minor     bigint check (late_fee_value_minor >= 0),
  no_show_fee_type         public.fee_type not null default 'percent',
  no_show_fee_value_bps    int check (no_show_fee_value_bps between 0 and 10000),
  no_show_fee_value_minor  bigint check (no_show_fee_value_minor >= 0),
  reschedule_limit         smallint not null default 2 check (reschedule_limit >= 0),
  reschedule_min_hours     int not null default 24 check (reschedule_min_hours >= 0),
  -- the exact wording shown to clients; hashed into the agreement
  terms_text               text not null,
  terms_hash               text not null,
  effective_from           timestamptz not null default now(),
  created_by               uuid references public.members(id),
  created_at               timestamptz not null default now(),
  constraint ck_cancellation_policies__late_fee check (
    (late_fee_type in ('none','full')) or
    (late_fee_type = 'percent' and late_fee_value_bps is not null) or
    (late_fee_type = 'fixed'   and late_fee_value_minor is not null)
  ),
  constraint ck_cancellation_policies__noshow_fee check (
    (no_show_fee_type in ('none','full')) or
    (no_show_fee_type = 'percent' and no_show_fee_value_bps is not null) or
    (no_show_fee_type = 'fixed'   and no_show_fee_value_minor is not null)
  )
);

create unique index uq_cancellation_policies__tenant_version
  on public.cancellation_policies (tenant_id, version);
create index idx_cancellation_policies__tenant_effective
  on public.cancellation_policies (tenant_id, effective_from desc);

alter table public.appointments
  add constraint fk_appointments__policy
  foreign key (policy_version_id) references public.cancellation_policies(id) on delete restrict;


-- ----------------------------------------------------------------------------
-- 0014 · Notifications
-- ----------------------------------------------------------------------------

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
-- 0015 · Waitlist and reviews
-- ----------------------------------------------------------------------------

create table public.waitlist_entries (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants(id) on delete cascade,
  location_id      uuid references public.locations(id) on delete cascade,
  service_id       uuid references public.services(id) on delete cascade,
  staff_profile_id uuid references public.staff_profiles(id) on delete cascade,
  client_id        uuid not null references public.clients(id) on delete cascade,
  earliest_date    date not null,
  latest_date      date not null,
  preferred_times  jsonb not null default '[]'::jsonb,   -- [{"start":"09:00","end":"12:00"}]
  status           text not null default 'waiting' check (status in (
                     'waiting','offered','accepted','expired','declined','cancelled')),
  offered_slot     tstzrange,
  offer_expires_at timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint ck_waitlist_entries__dates check (earliest_date <= latest_date)
);

create index idx_waitlist_entries__tenant_status on public.waitlist_entries (tenant_id, status);
create index idx_waitlist_entries__service on public.waitlist_entries (service_id, status)
  where status = 'waiting';


create table public.reviews (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants(id) on delete cascade,
  appointment_id uuid unique references public.appointments(id) on delete set null,
  client_id      uuid not null references public.clients(id) on delete cascade,
  staff_profile_id uuid references public.staff_profiles(id) on delete set null,
  rating         smallint not null check (rating between 1 and 5),
  body           text check (length(body) <= 2000),
  -- 1–3 stays private feedback; 4–5 may be published with consent
  is_published   boolean not null default false,
  published_at   timestamptz,
  reply_body     text,
  replied_at     timestamptz,
  created_at     timestamptz not null default now(),
  constraint ck_reviews__publish_requires_rating check (is_published = false or rating >= 4)
);

create index idx_reviews__tenant_published on public.reviews (tenant_id, published_at desc)
  where is_published;
create index idx_reviews__staff on public.reviews (staff_profile_id) where is_published;


-- ----------------------------------------------------------------------------
-- 0016 · Platform: API keys, webhooks, feature flags, referral tracking
-- ----------------------------------------------------------------------------

create table public.api_keys (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  name          text not null,
  prefix        text not null,
  secret_hash   text not null,
  scopes        text[] not null default '{}',
  last_used_at  timestamptz,
  last_used_ip  inet,
  expires_at    timestamptz,
  revoked_at    timestamptz,
  created_by    uuid references public.members(id),
  created_at    timestamptz not null default now()
);

create unique index uq_api_keys__prefix on public.api_keys (prefix);
create index idx_api_keys__tenant on public.api_keys (tenant_id) where revoked_at is null;


create table public.webhook_endpoints (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  url           text not null,
  description   text,
  events        text[] not null,
  secret        text not null,
  previous_secret text,
  is_active     boolean not null default true,
  failure_count int not null default 0,
  disabled_at   timestamptz,
  created_at    timestamptz not null default now()
);

create index idx_webhook_endpoints__tenant on public.webhook_endpoints (tenant_id) where is_active;


create table public.webhook_deliveries (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants(id) on delete cascade,
  endpoint_id    uuid not null references public.webhook_endpoints(id) on delete cascade,
  event_id       uuid not null,
  event_type     text not null,
  attempt        smallint not null default 1,
  status_code    int,
  duration_ms    int,
  request_body   jsonb not null,
  response_body  text,
  error          text,
  created_at     timestamptz not null default now()
);

create index idx_webhook_deliveries__endpoint_created
  on public.webhook_deliveries (endpoint_id, created_at desc);


create table public.feature_flags (
  tenant_id  uuid not null references public.tenants(id) on delete cascade,
  flag       text not null,
  is_enabled boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, flag)
);


create table public.booking_attribution (
  appointment_id uuid primary key references public.appointments(id) on delete cascade,
  tenant_id      uuid not null references public.tenants(id) on delete cascade,
  source         text,
  medium         text,
  campaign       text,
  referrer       text,
  landing_path   text,
  created_at     timestamptz not null default now()
);


-- ----------------------------------------------------------------------------
-- 0017 · Operations: outbox, jobs, audit, impersonation, exports
-- ----------------------------------------------------------------------------

create table public.outbox_events (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references public.tenants(id) on delete cascade,
  type          text not null,
  aggregate_id  uuid,
  payload       jsonb not null,
  created_at    timestamptz not null default now(),
  dispatched_at timestamptz,
  attempts      int not null default 0,
  last_error    text
);

create index idx_outbox_events__pending on public.outbox_events (created_at)
  where dispatched_at is null;
create index idx_outbox_events__aggregate on public.outbox_events (aggregate_id, created_at);


create table public.jobs (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid references public.tenants(id) on delete cascade,
  kind         text not null,
  run_at       timestamptz not null default now(),
  dedupe_key   text unique,
  payload      jsonb not null default '{}'::jsonb,
  state        text not null default 'queued' check (state in ('queued','running','done','failed','dead')),
  attempts     int not null default 0,
  max_attempts int not null default 8,
  locked_by    text,
  locked_until timestamptz,
  last_error   text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index idx_jobs__ready on public.jobs (run_at) where state = 'queued';
create index idx_jobs__tenant on public.jobs (tenant_id, state);
create index idx_jobs__stuck on public.jobs (locked_until) where state = 'running';


create table public.audit_log (
  id           bigint generated always as identity primary key,
  tenant_id    uuid references public.tenants(id) on delete cascade,
  actor_type   text not null check (actor_type in ('member','client','guest','api_key','operator','system')),
  actor_id     uuid,
  action       text not null,
  entity_type  text,
  entity_id    uuid,
  before       jsonb,
  after        jsonb,
  ip           inet,
  user_agent   text,
  created_at   timestamptz not null default now()
);

create index idx_audit_log__tenant_created on public.audit_log (tenant_id, created_at desc);
create index idx_audit_log__entity on public.audit_log (entity_type, entity_id);


create table public.operators (
  user_id    uuid primary key,
  email      citext not null,
  role       text not null check (role in ('support','engineer','admin')),
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);


create table public.impersonations (
  id               uuid primary key default gen_random_uuid(),
  operator_user_id uuid not null,
  tenant_id        uuid not null references public.tenants(id) on delete cascade,
  reason           text not null,
  started_at       timestamptz not null default now(),
  expires_at       timestamptz not null,
  revoked_at       timestamptz
);

create index idx_impersonations__operator on public.impersonations (operator_user_id)
  where revoked_at is null;


create table public.data_exports (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id) on delete cascade,
  requested_by uuid references public.members(id),
  scope        text not null check (scope in ('tenant','client')),
  client_id    uuid references public.clients(id) on delete set null,
  status       text not null default 'queued' check (status in ('queued','running','ready','failed','expired')),
  file_path    text,
  expires_at   timestamptz,
  created_at   timestamptz not null default now()
);


-- ----------------------------------------------------------------------------
-- 0019 · Views
-- ----------------------------------------------------------------------------

-- The public projection of a tenant. Guests never read `tenants` directly.
create view public.tenants_public
  with (security_invoker = true) as
select id, slug, name, timezone, currency, locale, logo_url, cover_url,
       brand_color, display_font, phone, email, website, about,
       slot_granularity_minutes, show_unavailable_slots
from public.tenants
where deleted_at is null;

-- A booking page's service list.
create view public.public_services
  with (security_invoker = true) as
select s.id, s.tenant_id, s.category_id, s.name, s.slug, s.description, s.image_url,
       s.duration_minutes, s.price_minor, s.kind, s.capacity, s.position
from public.services s
where s.archived_at is null and s.visibility = 'public';

-- Client lifetime value, maintained for the client list and reports.
create view public.client_stats
  with (security_invoker = true) as
select c.id as client_id,
       c.tenant_id,
       count(a.id) filter (where a.status = 'completed')          as completed_visits,
       count(a.id) filter (where a.status = 'no_show')             as no_shows,
       max(a.start_at) filter (where a.status = 'completed')       as last_visit_at,
       min(a.start_at)                                             as first_visit_at,
       coalesce(sum(v.total_minor) filter (where v.status = 'finalised'), 0) as lifetime_minor
from public.clients c
left join public.appointments a on a.client_id = c.id
left join public.visits v on v.appointment_id = a.id
group by c.id, c.tenant_id;
