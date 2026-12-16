--
-- PostgreSQL database dump
--

\restrict fpJpz8EsGbLaJlwkVU4gZA7CUMdS4XPWhmqJEOdyO0cbv2wsuWRTk0zioWd9vff

-- Dumped from database version 19.0 (Ubuntu 19.0-2.pgdg24.04+1)
-- Dumped by pg_dump version 19.0 (Ubuntu 19.0-2.pgdg24.04+1)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: auth; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA auth;


--
-- Name: private; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA private;


--
-- Name: btree_gist; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public;


--
-- Name: EXTENSION btree_gist; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION btree_gist IS 'support for indexing common datatypes in GiST';


--
-- Name: citext; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS citext WITH SCHEMA public;


--
-- Name: EXTENSION citext; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION citext IS 'data type for case-insensitive character strings';


--
-- Name: pg_trgm; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;


--
-- Name: EXTENSION pg_trgm; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION pg_trgm IS 'text similarity measurement and index searching based on trigrams';


--
-- Name: pgcrypto; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;


--
-- Name: EXTENSION pgcrypto; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION pgcrypto IS 'cryptographic functions';


--
-- Name: appointment_source; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.appointment_source AS ENUM (
    'public',
    'admin',
    'walk_in',
    'api',
    'waitlist_offer'
);


--
-- Name: appointment_status; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.appointment_status AS ENUM (
    'pending',
    'confirmed',
    'in_progress',
    'completed',
    'no_show',
    'cancelled',
    'rescheduled'
);


--
-- Name: deposit_mode; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.deposit_mode AS ENUM (
    'none',
    'fixed',
    'percent',
    'full'
);


--
-- Name: discount_kind; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.discount_kind AS ENUM (
    'percent',
    'fixed'
);


--
-- Name: fee_type; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.fee_type AS ENUM (
    'none',
    'fixed',
    'percent',
    'full'
);


--
-- Name: form_field_type; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.form_field_type AS ENUM (
    'text',
    'textarea',
    'number',
    'date',
    'select',
    'multiselect',
    'checkbox',
    'consent'
);


--
-- Name: member_role; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.member_role AS ENUM (
    'owner',
    'manager',
    'staff',
    'front_desk',
    'readonly'
);


--
-- Name: override_kind; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.override_kind AS ENUM (
    'closed',
    'custom'
);


--
-- Name: payment_kind; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.payment_kind AS ENUM (
    'deposit',
    'prepayment',
    'balance',
    'no_show_fee',
    'late_cancellation_fee',
    'package_purchase',
    'membership_renewal',
    'gift_card_purchase'
);


--
-- Name: payment_method; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.payment_method AS ENUM (
    'card',
    'cash',
    'other',
    'package_credit',
    'gift_card'
);


--
-- Name: payment_provider; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.payment_provider AS ENUM (
    'stripe',
    'manual'
);


--
-- Name: payment_status; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.payment_status AS ENUM (
    'requires_payment',
    'processing',
    'succeeded',
    'failed',
    'refunded',
    'partially_refunded'
);


--
-- Name: refund_status; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.refund_status AS ENUM (
    'pending',
    'succeeded',
    'failed'
);


--
-- Name: resource_requirement; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.resource_requirement AS ENUM (
    'required',
    'optional'
);


--
-- Name: service_kind; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.service_kind AS ENUM (
    'appointment',
    'class'
);


--
-- Name: service_visibility; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.service_visibility AS ENUM (
    'public',
    'link',
    'hidden'
);


--
-- Name: tenant_plan; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.tenant_plan AS ENUM (
    'trial',
    'starter',
    'growth',
    'scale'
);


--
-- Name: time_off_status; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.time_off_status AS ENUM (
    'requested',
    'approved',
    'declined',
    'cancelled'
);


--
-- Name: time_subtype_diff(time without time zone, time without time zone); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.time_subtype_diff(x time without time zone, y time without time zone) RETURNS double precision
    LANGUAGE sql IMMUTABLE STRICT
    AS $$
    select extract(epoch from (x - y))::float8
  $$;


--
-- Name: timerange; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.timerange AS RANGE (
    subtype = time without time zone,
    multirange_type_name = public.timemultirange,
    subtype_diff = private.time_subtype_diff
);


--
-- Name: visit_status; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.visit_status AS ENUM (
    'open',
    'finalised',
    'refunded',
    'partially_refunded'
);


--
-- Name: uid(); Type: FUNCTION; Schema: auth; Owner: -
--

CREATE FUNCTION auth.uid() RETURNS uuid
    LANGUAGE sql STABLE
    AS $$select nullif(current_setting('app.user_id', true), '')::uuid$$;


--
-- Name: apply_tenant_rls(regclass, text, text, boolean); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.apply_tenant_rls(p_table regclass, p_read_intent text DEFAULT NULL::text, p_write_capability text DEFAULT NULL::text, p_delete_allowed boolean DEFAULT false) RETURNS void
    LANGUAGE plpgsql
    AS $_$
declare
  v_table text := p_table::text;
  v_schema text := case when position('.' in v_table) > 0 then split_part(v_table, '.', 1) else 'public' end;
  v_name text := coalesce(nullif(split_part(v_table, '.', 2), ''), v_table);
  v_qualified text := format('%I.%I', v_schema, v_name);
  v_read_clause text;
begin
  execute format('alter table %s enable row level security', v_qualified);
  execute format('revoke all on table %s from anon, authenticated', v_qualified);

  -- The generated select policy is tenant-wide, because every member of a tenant
  -- may read that tenant's rows through some role. Where the capability matrix
  -- narrows a read (a staff member sees only their own appointments and their own
  -- clients), the generated policy is replaced by a bespoke one in §4 below.
  --
  -- `p_read_intent` therefore documents what the read is *for*; it is not used, and
  -- that is deliberate: a per-table read capability would deny `staff` the
  -- availability and `service` reads the capability matrix grants them.
  v_read_clause := 'tenant_id = any (private.authz_tenant_ids())';

  if p_write_capability is null then
    execute format('grant select on table %s to authenticated', v_qualified);
  else
    execute format('grant select, insert, update on table %s to authenticated', v_qualified);
    if p_delete_allowed then
      execute format('grant delete on table %s to authenticated', v_qualified);
    end if;
  end if;

  execute format($f$
    create policy %I on %s
      for select to authenticated
      using ( %s )
  $f$, v_name || '_select', v_qualified, v_read_clause);

  if p_write_capability is not null then
    execute format($f$
      create policy %I on %s
        for insert to authenticated
        with check ( private.authz_can(tenant_id, %L) )
    $f$, v_name || '_insert', v_qualified, p_write_capability);

    execute format($f$
      create policy %I on %s
        for update to authenticated
        using ( private.authz_can(tenant_id, %L) )
        with check ( private.authz_can(tenant_id, %L) )
    $f$, v_name || '_update', v_qualified, p_write_capability, p_write_capability);

    if p_delete_allowed then
      execute format($f$
        create policy %I on %s
          for delete to authenticated
          using ( private.authz_can(tenant_id, %L) )
      $f$, v_name || '_delete', v_qualified, p_write_capability);
    end if;
  end if;
end $_$;


--
-- Name: authz_can(uuid, text); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.authz_can(p_tenant uuid, p_capability text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select exists (
    select 1 from public.members m
     where m.user_id = (select auth.uid())
       and m.tenant_id = p_tenant
       and m.deactivated_at is null
       and p_capability = any (private.capabilities_for_role(m.role))
  )
$$;


--
-- Name: authz_can_any(uuid, text[]); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.authz_can_any(p_tenant uuid, p_capabilities text[]) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select exists (
    select 1
    from unnest(p_capabilities) as c
    where private.authz_can(p_tenant, c)
  )
$$;


--
-- Name: authz_client_ids(uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.authz_client_ids(p_tenant uuid) RETURNS uuid[]
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select coalesce(array_agg(ca.client_id), '{}'::uuid[])
    from public.client_accounts ca
    join public.clients c on c.id = ca.client_id
   where ca.user_id = (select auth.uid())
     and c.tenant_id = p_tenant
$$;


--
-- Name: authz_member_id(uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.authz_member_id(p_tenant uuid) RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select m.id
    from public.members m
   where m.user_id = (select auth.uid())
     and m.tenant_id = p_tenant
     and m.deactivated_at is null
   limit 1
$$;


--
-- Name: authz_role(uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.authz_role(p_tenant uuid) RETURNS public.member_role
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select m.role
    from public.members m
   where m.user_id = (select auth.uid())
     and m.tenant_id = p_tenant
     and m.deactivated_at is null
   limit 1
$$;


--
-- Name: authz_staff_profile_id(uuid); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.authz_staff_profile_id(p_tenant uuid) RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select sp.id
    from public.staff_profiles sp
    join public.members m on m.id = sp.member_id
   where m.user_id = (select auth.uid())
     and sp.tenant_id = p_tenant
     and m.deactivated_at is null
   limit 1
$$;


--
-- Name: authz_tenant_ids(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.authz_tenant_ids() RETURNS uuid[]
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select coalesce(array_agg(distinct t.tenant_id), '{}'::uuid[])
  from (
    select m.tenant_id
      from public.members m
     where m.user_id = (select auth.uid())
       and m.deactivated_at is null
    union
    select c.tenant_id
      from public.client_accounts ca
      join public.clients c on c.id = ca.client_id
     where ca.user_id = (select auth.uid())
       and c.anonymised_at is null
  ) t
$$;


--
-- Name: capabilities_for_role(public.member_role); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.capabilities_for_role(p_role public.member_role) RETURNS text[]
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  select case p_role
    when 'owner' then array['appointment:read:all', 'appointment:write:all', 'appointment:move:all', 'appointment:cancel:all', 'appointment:status:all', 'client:read:all', 'client:write', 'client:delete', 'sale:read:all', 'sale:write:all', 'sale:refund', 'service:read', 'service:write', 'availability:read:all', 'availability:write:all', 'availability:write:own', 'team:read', 'team:write', 'team:role', 'settings:read', 'settings:write', 'settings:payments', 'settings:danger', 'platform:read', 'platform:write', 'insights:read']::text[]
    when 'manager' then array['appointment:read:all', 'appointment:write:all', 'appointment:move:all', 'appointment:cancel:all', 'appointment:status:all', 'client:read:all', 'client:write', 'sale:read:all', 'sale:write:all', 'sale:refund', 'service:read', 'service:write', 'availability:read:all', 'availability:write:all', 'availability:write:own', 'team:read', 'team:write', 'team:role', 'settings:read', 'settings:write', 'platform:read', 'platform:write', 'insights:read']::text[]
    when 'staff' then array['appointment:read:own', 'appointment:write:own', 'appointment:move:own', 'appointment:cancel:own', 'appointment:status:own', 'client:read:own', 'client:write', 'sale:read:own', 'sale:write:own', 'service:read', 'availability:read:all', 'availability:write:own', 'insights:read:none']::text[]
    when 'front_desk' then array['appointment:read:all', 'appointment:write:all', 'appointment:move:all', 'appointment:cancel:all', 'appointment:status:all', 'client:read:all', 'client:write', 'sale:read:all', 'sale:write:all', 'service:read', 'availability:read:all']::text[]
    when 'readonly' then array['appointment:read:all', 'client:read:all', 'sale:read:all', 'service:read', 'availability:read:all', 'team:read', 'settings:read', 'platform:read', 'insights:read']::text[]
    else '{}'::text[]
  end
$$;


--
-- Name: tg_append_only(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.tg_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  if current_setting('is_superuser', true) = 'on' then
    return coalesce(new, old);
  end if;
  raise exception '% is append-only', tg_table_name using errcode = '23514';
end $$;


--
-- Name: tg_appointment_resources_sync(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.tg_appointment_resources_sync() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_start timestamptz;
  v_end   timestamptz;
  v_status public.appointment_status;
  v_class_session_id uuid;
begin
  if tg_op = 'DELETE' then
    delete from public.resource_occupancy
     where appointment_id = old.appointment_id and resource_id = old.resource_id;
    return old;
  end if;

  select a.occupied_start_at, a.occupied_end_at, a.status, a.class_session_id
    into v_start, v_end, v_status, v_class_session_id
    from public.appointments a
   where a.id = new.appointment_id;

  -- C1: same exemption as the staff row above — per-seat resource rows
  -- would refuse every seat after the first.
  if v_class_session_id is not null then
    delete from public.resource_occupancy
     where appointment_id = new.appointment_id and resource_id = new.resource_id;
    return new;
  end if;

  if v_status not in ('pending','confirmed','in_progress') then
    return new;
  end if;

  insert into public.resource_occupancy (appointment_id, resource_id, tenant_id, occupancy)
  values (new.appointment_id, new.resource_id, new.tenant_id,
          tstzrange(v_start, v_end, '[)'))
  on conflict (appointment_id, resource_id) do update
    set occupancy = excluded.occupancy;

  return new;
end $$;


--
-- Name: tg_appointments_immutable_snapshot(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.tg_appointments_immutable_snapshot() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  if new.duration_minutes    <> old.duration_minutes
     or new.service_price_minor <> old.service_price_minor
     or new.addons_total_minor  <> old.addons_total_minor
     or new.buffer_before_minutes <> old.buffer_before_minutes
     or new.buffer_after_minutes  <> old.buffer_after_minutes
     or new.service_name        <> old.service_name then
    raise exception
      'an appointment''s price, duration and buffers are frozen at creation'
      using errcode = '23514';
  end if;
  return new;
end $$;


--
-- Name: tg_appointments_set_occupied(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.tg_appointments_set_occupied() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  new.occupied_start_at := new.start_at - new.buffer_before_minutes * interval '1 minute';
  new.occupied_end_at   := new.end_at   + new.buffer_after_minutes  * interval '1 minute';
  return new;
end $$;


--
-- Name: tg_appointments_sync_occupancy(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.tg_appointments_sync_occupancy() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_interval tstzrange;
  v_live     boolean;
begin
  if tg_op = 'DELETE' then
    return old;  -- on delete cascade removes the row
  end if;

  -- C1: a class attendee's appointment never occupies the instructor;
  -- the session row does (one row per session, any number of seats).
  if new.class_session_id is not null then
    delete from public.occupancy where appointment_id = new.id;
    delete from public.resource_occupancy where appointment_id = new.id;
    return new;
  end if;

  v_live     := new.status in ('pending','confirmed','in_progress');
  v_interval := tstzrange(new.occupied_start_at, new.occupied_end_at, '[)');

  if not v_live then
    -- A cancelled, completed, no-show or rescheduled booking frees its slot.
    delete from public.occupancy where appointment_id = new.id;
    delete from public.resource_occupancy where appointment_id = new.id;
    return new;
  end if;

  insert into public.occupancy
    (tenant_id, staff_profile_id, location_id, appointment_id, occupancy)
  values
    (new.tenant_id, new.staff_profile_id, new.location_id, new.id, v_interval)
  on conflict (appointment_id) do update
    set staff_profile_id = excluded.staff_profile_id,
        location_id      = excluded.location_id,
        occupancy        = excluded.occupancy;

  update public.resource_occupancy
     set occupancy = v_interval
   where appointment_id = new.id
     and occupancy <> v_interval;

  return new;
end $$;


--
-- Name: tg_appointments_transition_guard(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.tg_appointments_transition_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
declare
  v_allowed text[] := array[
    'pending->confirmed','pending->cancelled','pending->rescheduled',
    'confirmed->in_progress','confirmed->completed','confirmed->no_show',
    'confirmed->cancelled','confirmed->rescheduled',
    'in_progress->completed','in_progress->cancelled',
    'completed->no_show','completed->in_progress',
    'no_show->completed'
  ];
begin
  if new.status <> old.status
     and not ((old.status::text || '->' || new.status::text) = any (v_allowed)) then
    raise exception 'illegal appointment transition % -> %', old.status, new.status
      using errcode = '23514';
  end if;
  return new;
end $$;


--
-- Name: tg_class_attendees_capacity(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.tg_class_attendees_capacity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
declare
  v_capacity smallint;
  v_taken    int;
begin
  if new.status = 'cancelled' then
    return new;
  end if;
  select capacity into v_capacity
    from public.class_sessions where id = new.class_session_id for update;
  select count(*) into v_taken
    from public.class_attendees a
    where a.class_session_id = new.class_session_id
      and a.status <> 'cancelled'
      and a.id <> coalesce(new.id, gen_random_uuid());
  if v_taken >= v_capacity then
    raise exception 'class session is full' using errcode = '23514';
  end if;
  return new;
end $$;


--
-- Name: tg_class_sessions_sync_occupancy(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.tg_class_sessions_sync_occupancy() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if tg_op = 'DELETE' then
    return old;
  end if;

  if new.status not in ('pending','confirmed','in_progress') then
    delete from public.occupancy where class_session_id = new.id;
    return new;
  end if;

  insert into public.occupancy
    (tenant_id, staff_profile_id, location_id, class_session_id, occupancy)
  values
    (new.tenant_id, new.staff_profile_id, new.location_id, new.id,
     tstzrange(new.start_at, new.end_at, '[)'))
  on conflict (class_session_id) do update
    set staff_profile_id = excluded.staff_profile_id,
        location_id      = excluded.location_id,
        occupancy        = excluded.occupancy;

  return new;
end $$;


--
-- Name: tg_members_ensure_owner(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.tg_members_ensure_owner() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  if (tg_op = 'UPDATE' and old.role = 'owner' and (new.role <> 'owner' or new.deactivated_at is not null))
     or tg_op = 'DELETE' then
    if not exists (
      select 1 from public.members m
      where m.tenant_id = coalesce(old.tenant_id, new.tenant_id)
        and m.role = 'owner'
        and m.deactivated_at is null
        and m.id <> old.id
    ) then
      raise exception 'a tenant must keep at least one active owner' using errcode = '23514';
    end if;
  end if;
  return coalesce(new, old);
end $$;


--
-- Name: tg_outbox_events_append_only(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.tg_outbox_events_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  if current_setting('is_superuser', true) = 'on' then
    return coalesce(new, old);
  end if;
  if tg_op = 'DELETE' then
    raise exception 'outbox_events is append-only: a row cannot be deleted'
      using errcode = '23514';
  end if;
  if new.id is distinct from old.id
     or new.tenant_id is distinct from old.tenant_id
     or new.type is distinct from old.type
     or new.aggregate_id is distinct from old.aggregate_id
     or new.payload is distinct from old.payload
     or new.created_at is distinct from old.created_at then
    raise exception
      'outbox_events is append-only: only dispatched_at, attempts and last_error may change'
      using errcode = '23514';
  end if;
  return new;
end $$;


--
-- Name: tg_payments_append_only_when_settled(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.tg_payments_append_only_when_settled() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  if current_setting('is_superuser', true) = 'on' then
    return coalesce(new, old);
  end if;
  if old.status in ('succeeded','refunded','partially_refunded') then
    if tg_op = 'DELETE' then
      raise exception 'a settled payment cannot be deleted' using errcode = '23514';
    end if;
    if new.status <> old.status
       or new.amount_minor <> old.amount_minor
       or new.provider_payment_intent_id is distinct from old.provider_payment_intent_id then
      raise exception
        'a settled payment is immutable; record a Refund or a new Payment'
        using errcode = '23514';
    end if;
  end if;
  return coalesce(new, old);
end $$;


--
-- Name: tg_tenants_immutable_time(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.tg_tenants_immutable_time() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  if new.timezone <> old.timezone and exists (
    select 1 from public.appointments a where a.tenant_id = old.id limit 1
  ) then
    raise exception 'tenants.timezone is immutable after the first appointment'
      using errcode = '23514';
  end if;
  if new.currency <> old.currency and exists (
    select 1 from public.visits v where v.tenant_id = old.id limit 1
  ) then
    raise exception 'tenants.currency is immutable after the first visit'
      using errcode = '23514';
  end if;
  return new;
end $$;


--
-- Name: tg_tenants_lock_slug(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.tg_tenants_lock_slug() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  if new.slug <> old.slug and exists (
    select 1 from public.appointments a where a.tenant_id = old.id limit 1
  ) then
    raise exception 'tenants.slug is immutable after the first appointment'
      using errcode = '23514';
  end if;
  return new;
end $$;


--
-- Name: tg_touch_updated_at(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.tg_touch_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  new.updated_at := now();
  return new;
end $$;


--
-- Name: tg_visits_check_total(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.tg_visits_check_total() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
declare
  v_subtotal bigint;
begin
  if new.status <> 'open' then
    return new;  -- finalised totals are frozen and checked at finalisation time
  end if;

  select coalesce(sum(l.amount_minor) filter (where l.kind not in ('discount','deposit_applied')), 0)
    into v_subtotal
    from public.visit_lines l
    where l.visit_id = new.id;

  if new.subtotal_minor <> v_subtotal then
    raise exception
      'visit subtotal % does not match its lines (%)', new.subtotal_minor, v_subtotal
      using errcode = '23514';
  end if;
  return new;
end $$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: users; Type: TABLE; Schema: auth; Owner: -
--

CREATE TABLE auth.users (
    id uuid NOT NULL,
    email public.citext
);


--
-- Name: schema_migrations; Type: TABLE; Schema: private; Owner: -
--

CREATE TABLE private.schema_migrations (
    filename text NOT NULL,
    checksum text NOT NULL,
    applied_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: addons; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.addons (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    name text NOT NULL,
    duration_minutes smallint DEFAULT 0 NOT NULL,
    price_minor bigint DEFAULT 0 NOT NULL,
    archived_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT addons_duration_minutes_check CHECK (((duration_minutes >= 0) AND (duration_minutes <= 240))),
    CONSTRAINT addons_name_check CHECK (((length(btrim(name)) >= 1) AND (length(btrim(name)) <= 80))),
    CONSTRAINT addons_price_minor_check CHECK ((price_minor >= 0))
);


--
-- Name: appointment_external_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.appointment_external_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    appointment_id uuid NOT NULL,
    connection_id uuid NOT NULL,
    provider_event_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: appointment_manage_tokens; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.appointment_manage_tokens (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    appointment_id uuid NOT NULL,
    token_hash text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    revoked_at timestamp with time zone
);


--
-- Name: appointment_resources; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.appointment_resources (
    appointment_id uuid NOT NULL,
    resource_id uuid NOT NULL,
    tenant_id uuid NOT NULL
);


--
-- Name: appointments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.appointments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    location_id uuid NOT NULL,
    service_id uuid NOT NULL,
    staff_profile_id uuid NOT NULL,
    client_id uuid NOT NULL,
    class_session_id uuid,
    start_at timestamp with time zone NOT NULL,
    end_at timestamp with time zone NOT NULL,
    timezone text NOT NULL,
    buffer_before_minutes smallint DEFAULT 0 NOT NULL,
    buffer_after_minutes smallint DEFAULT 0 NOT NULL,
    occupied_start_at timestamp with time zone NOT NULL,
    occupied_end_at timestamp with time zone NOT NULL,
    duration_minutes smallint NOT NULL,
    service_name text NOT NULL,
    service_price_minor bigint NOT NULL,
    addons_total_minor bigint DEFAULT 0 NOT NULL,
    status public.appointment_status DEFAULT 'pending'::public.appointment_status NOT NULL,
    source public.appointment_source DEFAULT 'public'::public.appointment_source NOT NULL,
    policy_version_id uuid,
    policy_agreement jsonb,
    idempotency_key uuid,
    client_note text,
    internal_note text,
    cancelled_at timestamp with time zone,
    cancelled_by text,
    cancellation_reason text,
    rescheduled_to_id uuid,
    rescheduled_from_id uuid,
    series_id uuid,
    dst_ambiguous boolean DEFAULT false NOT NULL,
    is_override boolean DEFAULT false NOT NULL,
    override_reason text,
    confirmed_at timestamp with time zone,
    checked_in_at timestamp with time zone,
    completed_at timestamp with time zone,
    no_show_at timestamp with time zone,
    auto_completed boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT appointments_addons_total_minor_check CHECK ((addons_total_minor >= 0)),
    CONSTRAINT appointments_buffer_after_minutes_check CHECK (((buffer_after_minutes >= 0) AND (buffer_after_minutes <= 240))),
    CONSTRAINT appointments_buffer_before_minutes_check CHECK (((buffer_before_minutes >= 0) AND (buffer_before_minutes <= 240))),
    CONSTRAINT appointments_cancelled_by_check CHECK ((cancelled_by = ANY (ARRAY['client'::text, 'business'::text, 'system'::text]))),
    CONSTRAINT appointments_client_note_check CHECK ((length(client_note) <= 2000)),
    CONSTRAINT appointments_duration_minutes_check CHECK (((duration_minutes >= 5) AND (duration_minutes <= 1440))),
    CONSTRAINT appointments_internal_note_check CHECK ((length(internal_note) <= 4000)),
    CONSTRAINT appointments_service_price_minor_check CHECK ((service_price_minor >= 0)),
    CONSTRAINT ck_appointments__agreement CHECK (((source <> 'public'::public.appointment_source) OR ((policy_version_id IS NOT NULL) AND (policy_agreement IS NOT NULL)))),
    CONSTRAINT ck_appointments__order CHECK ((start_at < end_at))
);


--
-- Name: audit_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.audit_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid,
    actor_member_id uuid,
    actor_user_id uuid,
    action text NOT NULL,
    entity_type text,
    entity_id uuid,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: availability_overrides; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.availability_overrides (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    staff_profile_id uuid NOT NULL,
    location_id uuid,
    on_date date NOT NULL,
    kind public.override_kind NOT NULL,
    blocks jsonb DEFAULT '[]'::jsonb NOT NULL,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_availability_overrides__blocks CHECK ((((kind = 'closed'::public.override_kind) AND (blocks = '[]'::jsonb)) OR ((kind = 'custom'::public.override_kind) AND (jsonb_array_length(blocks) > 0))))
);


--
-- Name: availability_rules; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.availability_rules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    staff_profile_id uuid NOT NULL,
    location_id uuid NOT NULL,
    weekday smallint NOT NULL,
    start_time time without time zone NOT NULL,
    end_time time without time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT availability_rules_weekday_check CHECK (((weekday >= 0) AND (weekday <= 6))),
    CONSTRAINT ck_availability_rules__order CHECK ((start_time < end_time))
);


--
-- Name: booking_funnel_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.booking_funnel_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    kind text NOT NULL,
    appointment_id uuid,
    service_id uuid,
    session_key text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT booking_funnel_events_kind_check CHECK ((kind = ANY (ARRAY['page_viewed'::text, 'service_selected'::text, 'staff_selected'::text, 'date_selected'::text, 'slot_selected'::text, 'slot_lost'::text, 'details_started'::text, 'booking_submitted'::text, 'booking_confirmed'::text, 'booking_failed'::text])))
);


--
-- Name: booking_payment_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.booking_payment_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    idempotency_key text NOT NULL,
    payload jsonb NOT NULL,
    provider_payment_intent_id text,
    status text DEFAULT 'awaiting_payment'::text NOT NULL,
    appointment_id uuid,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    consumed_at timestamp with time zone,
    CONSTRAINT booking_payment_sessions_status_check CHECK ((status = ANY (ARRAY['awaiting_payment'::text, 'consumed'::text, 'failed'::text, 'expired'::text])))
);


--
-- Name: calendar_blocks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.calendar_blocks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    staff_profile_id uuid NOT NULL,
    location_id uuid,
    start_at timestamp with time zone NOT NULL,
    end_at timestamp with time zone NOT NULL,
    title text DEFAULT 'Blocked'::text NOT NULL,
    note text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_calendar_blocks__order CHECK ((start_at < end_at))
);


--
-- Name: calendar_connections; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.calendar_connections (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    staff_profile_id uuid NOT NULL,
    provider text NOT NULL,
    direction text DEFAULT 'export'::text NOT NULL,
    external_calendar_id text NOT NULL,
    external_account_email public.citext,
    access_token_encrypted text,
    refresh_token_encrypted text,
    token_expires_at timestamp with time zone,
    sync_token text,
    channel_id text,
    channel_expiry timestamp with time zone,
    last_synced_at timestamp with time zone,
    last_error text,
    is_degraded boolean DEFAULT false NOT NULL,
    connected_at timestamp with time zone DEFAULT now() NOT NULL,
    revoked_at timestamp with time zone,
    CONSTRAINT calendar_connections_direction_check CHECK ((direction = ANY (ARRAY['import'::text, 'export'::text, 'two_way'::text]))),
    CONSTRAINT calendar_connections_provider_check CHECK ((provider = ANY (ARRAY['google'::text, 'microsoft'::text])))
);


--
-- Name: cancellation_policies; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cancellation_policies (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    version integer NOT NULL,
    free_cancellation_hours integer DEFAULT 24 NOT NULL,
    late_fee_type public.fee_type DEFAULT 'percent'::public.fee_type NOT NULL,
    late_fee_value_bps integer,
    late_fee_value_minor bigint,
    no_show_fee_type public.fee_type DEFAULT 'percent'::public.fee_type NOT NULL,
    no_show_fee_value_bps integer,
    no_show_fee_value_minor bigint,
    reschedule_limit smallint DEFAULT 2 NOT NULL,
    reschedule_min_hours integer DEFAULT 24 NOT NULL,
    terms_text text NOT NULL,
    terms_hash text NOT NULL,
    effective_from timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT cancellation_policies_free_cancellation_hours_check CHECK (((free_cancellation_hours >= 0) AND (free_cancellation_hours <= 720))),
    CONSTRAINT cancellation_policies_late_fee_value_bps_check CHECK (((late_fee_value_bps >= 0) AND (late_fee_value_bps <= 10000))),
    CONSTRAINT cancellation_policies_late_fee_value_minor_check CHECK ((late_fee_value_minor >= 0)),
    CONSTRAINT cancellation_policies_no_show_fee_value_bps_check CHECK (((no_show_fee_value_bps >= 0) AND (no_show_fee_value_bps <= 10000))),
    CONSTRAINT cancellation_policies_no_show_fee_value_minor_check CHECK ((no_show_fee_value_minor >= 0)),
    CONSTRAINT cancellation_policies_reschedule_limit_check CHECK ((reschedule_limit >= 0)),
    CONSTRAINT cancellation_policies_reschedule_min_hours_check CHECK ((reschedule_min_hours >= 0)),
    CONSTRAINT ck_cancellation_policies__late_fee CHECK (((late_fee_type = ANY (ARRAY['none'::public.fee_type, 'full'::public.fee_type])) OR ((late_fee_type = 'percent'::public.fee_type) AND (late_fee_value_bps IS NOT NULL)) OR ((late_fee_type = 'fixed'::public.fee_type) AND (late_fee_value_minor IS NOT NULL)))),
    CONSTRAINT ck_cancellation_policies__noshow_fee CHECK (((no_show_fee_type = ANY (ARRAY['none'::public.fee_type, 'full'::public.fee_type])) OR ((no_show_fee_type = 'percent'::public.fee_type) AND (no_show_fee_value_bps IS NOT NULL)) OR ((no_show_fee_type = 'fixed'::public.fee_type) AND (no_show_fee_value_minor IS NOT NULL))))
);


--
-- Name: class_attendees; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.class_attendees (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    class_session_id uuid NOT NULL,
    appointment_id uuid NOT NULL,
    client_id uuid NOT NULL,
    status text DEFAULT 'booked'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT class_attendees_status_check CHECK ((status = ANY (ARRAY['booked'::text, 'attended'::text, 'no_show'::text, 'cancelled'::text])))
);


--
-- Name: class_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.class_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    service_id uuid NOT NULL,
    staff_profile_id uuid NOT NULL,
    location_id uuid NOT NULL,
    start_at timestamp with time zone NOT NULL,
    end_at timestamp with time zone NOT NULL,
    timezone text NOT NULL,
    capacity smallint NOT NULL,
    occupied_start_at timestamp with time zone GENERATED ALWAYS AS (start_at) STORED,
    occupied_end_at timestamp with time zone GENERATED ALWAYS AS (end_at) STORED,
    status public.appointment_status DEFAULT 'confirmed'::public.appointment_status NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_class_sessions__order CHECK ((start_at < end_at)),
    CONSTRAINT class_sessions_capacity_check CHECK ((capacity >= 1))
);


--
-- Name: client_accounts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.client_accounts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    client_id uuid NOT NULL,
    user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_seen_at timestamp with time zone
);


--
-- Name: client_merge_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.client_merge_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    kept_client_id uuid NOT NULL,
    merged_client_id uuid NOT NULL,
    merged_by uuid,
    moved jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: client_notes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.client_notes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    client_id uuid NOT NULL,
    author_id uuid,
    body text NOT NULL,
    visibility text DEFAULT 'internal'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT client_notes_body_check CHECK (((length(body) >= 1) AND (length(body) <= 4000))),
    CONSTRAINT client_notes_visibility_check CHECK ((visibility = ANY (ARRAY['internal'::text, 'client_visible'::text])))
);


--
-- Name: clients; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.clients (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    first_name text NOT NULL,
    last_name text,
    email public.citext,
    phone text,
    birth_date date,
    address_line1 text,
    address_line2 text,
    city text,
    region text,
    postal_code text,
    country_code character(2),
    notes text,
    tags text[] DEFAULT '{}'::text[] NOT NULL,
    marketing_email_opt_in boolean DEFAULT false NOT NULL,
    marketing_sms_opt_in boolean DEFAULT false NOT NULL,
    consent_source text,
    consent_at timestamp with time zone,
    no_show_count integer DEFAULT 0 NOT NULL,
    is_blocked boolean DEFAULT false NOT NULL,
    blocked_reason text,
    requires_deposit boolean DEFAULT false NOT NULL,
    preferred_staff_profile_id uuid,
    anonymised_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    email_bounced_at timestamp with time zone,
    stripe_customer_id text,
    CONSTRAINT ck_clients__consent CHECK ((((marketing_email_opt_in = false) AND (marketing_sms_opt_in = false)) OR (consent_at IS NOT NULL))),
    CONSTRAINT ck_clients__contact CHECK (((anonymised_at IS NOT NULL) OR (email IS NOT NULL) OR (phone IS NOT NULL))),
    CONSTRAINT clients_first_name_check CHECK (((length(btrim(first_name)) >= 1) AND (length(btrim(first_name)) <= 80))),
    CONSTRAINT clients_no_show_count_check CHECK ((no_show_count >= 0)),
    CONSTRAINT clients_notes_check CHECK ((length(notes) <= 4000))
);


--
-- Name: visits; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.visits (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    appointment_id uuid,
    client_id uuid NOT NULL,
    staff_profile_id uuid,
    location_id uuid,
    status public.visit_status DEFAULT 'open'::public.visit_status NOT NULL,
    subtotal_minor bigint DEFAULT 0 NOT NULL,
    discount_minor bigint DEFAULT 0 NOT NULL,
    tax_minor bigint DEFAULT 0 NOT NULL,
    tip_minor bigint DEFAULT 0 NOT NULL,
    total_minor bigint DEFAULT 0 NOT NULL,
    currency character(3) NOT NULL,
    discount_code_id uuid,
    note text,
    finalised_at timestamp with time zone,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT visits_discount_minor_check CHECK ((discount_minor >= 0)),
    CONSTRAINT visits_subtotal_minor_check CHECK ((subtotal_minor >= 0)),
    CONSTRAINT visits_tax_minor_check CHECK ((tax_minor >= 0)),
    CONSTRAINT visits_tip_minor_check CHECK ((tip_minor >= 0)),
    CONSTRAINT visits_total_minor_check CHECK ((total_minor >= 0))
);


--
-- Name: client_stats; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.client_stats WITH (security_invoker='true') AS
 SELECT c.id AS client_id,
    c.tenant_id,
    count(a.id) FILTER (WHERE (a.status = 'completed'::public.appointment_status)) AS completed_visits,
    count(a.id) FILTER (WHERE (a.status = 'no_show'::public.appointment_status)) AS no_shows,
    max(a.start_at) FILTER (WHERE (a.status = 'completed'::public.appointment_status)) AS last_visit_at,
    min(a.start_at) AS first_visit_at,
    COALESCE(sum(v.total_minor) FILTER (WHERE (v.status = 'finalised'::public.visit_status)), (0)::numeric) AS lifetime_minor
   FROM ((public.clients c
     LEFT JOIN public.appointments a ON ((a.client_id = c.id)))
     LEFT JOIN public.visits v ON ((v.appointment_id = a.id)))
  GROUP BY c.id, c.tenant_id;


--
-- Name: currencies; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.currencies (
    code character(3) NOT NULL,
    minor_unit smallint NOT NULL,
    symbol text NOT NULL,
    name text NOT NULL,
    CONSTRAINT currencies_minor_unit_check CHECK (((minor_unit >= 0) AND (minor_unit <= 4)))
);


--
-- Name: discount_codes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.discount_codes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    code public.citext NOT NULL,
    kind public.discount_kind NOT NULL,
    value_bps integer,
    value_minor bigint,
    applies_to text DEFAULT 'all'::text NOT NULL,
    min_subtotal_minor bigint,
    max_redemptions integer,
    times_redeemed integer DEFAULT 0 NOT NULL,
    valid_from timestamp with time zone,
    valid_until timestamp with time zone,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_discount_codes__cap CHECK (((max_redemptions IS NULL) OR (times_redeemed <= max_redemptions))),
    CONSTRAINT ck_discount_codes__value CHECK ((((kind = 'percent'::public.discount_kind) AND (value_bps IS NOT NULL) AND (value_minor IS NULL)) OR ((kind = 'fixed'::public.discount_kind) AND (value_minor IS NOT NULL) AND (value_bps IS NULL)))),
    CONSTRAINT discount_codes_applies_to_check CHECK ((applies_to = ANY (ARRAY['all'::text, 'services'::text, 'first_visit'::text]))),
    CONSTRAINT discount_codes_max_redemptions_check CHECK ((max_redemptions > 0)),
    CONSTRAINT discount_codes_min_subtotal_minor_check CHECK ((min_subtotal_minor >= 0)),
    CONSTRAINT discount_codes_times_redeemed_check CHECK ((times_redeemed >= 0)),
    CONSTRAINT discount_codes_value_bps_check CHECK (((value_bps >= 1) AND (value_bps <= 10000))),
    CONSTRAINT discount_codes_value_minor_check CHECK ((value_minor > 0))
);


--
-- Name: external_busy_blocks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.external_busy_blocks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    connection_id uuid NOT NULL,
    staff_profile_id uuid NOT NULL,
    provider_event_id text NOT NULL,
    "interval" tstzrange NOT NULL,
    is_all_day boolean DEFAULT false NOT NULL,
    summary text,
    suppression boolean DEFAULT false NOT NULL,
    stale_since timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: form_fields; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.form_fields (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    form_id uuid NOT NULL,
    type public.form_field_type NOT NULL,
    label text NOT NULL,
    help_text text,
    placeholder text,
    is_required boolean DEFAULT false NOT NULL,
    options jsonb,
    validation jsonb,
    is_sensitive boolean DEFAULT false NOT NULL,
    "position" smallint DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_form_fields__options CHECK (((type <> ALL (ARRAY['select'::public.form_field_type, 'multiselect'::public.form_field_type])) OR ((options IS NOT NULL) AND (jsonb_array_length(options) > 0)))),
    CONSTRAINT form_fields_label_check CHECK (((length(btrim(label)) >= 1) AND (length(btrim(label)) <= 200)))
);


--
-- Name: form_submissions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.form_submissions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    form_id uuid NOT NULL,
    client_id uuid NOT NULL,
    appointment_id uuid,
    answers jsonb NOT NULL,
    encrypted boolean DEFAULT false NOT NULL,
    submitted_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: forms; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.forms (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    name text NOT NULL,
    description text,
    is_required boolean DEFAULT true NOT NULL,
    archived_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT forms_name_check CHECK (((length(btrim(name)) >= 1) AND (length(btrim(name)) <= 120)))
);


--
-- Name: invitations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.invitations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    email public.citext NOT NULL,
    role public.member_role NOT NULL,
    token_hash text NOT NULL,
    invited_by uuid,
    expires_at timestamp with time zone NOT NULL,
    accepted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: invoice_sequences; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.invoice_sequences (
    tenant_id uuid NOT NULL,
    year smallint NOT NULL,
    next_value bigint DEFAULT 1 NOT NULL
);


--
-- Name: invoices; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.invoices (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    visit_id uuid NOT NULL,
    sequence_number bigint NOT NULL,
    invoice_number text NOT NULL,
    issued_at timestamp with time zone DEFAULT now() NOT NULL,
    snapshot jsonb NOT NULL
);


--
-- Name: jobs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.jobs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid,
    kind text NOT NULL,
    run_at timestamp with time zone DEFAULT now() NOT NULL,
    dedupe_key text,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    state text DEFAULT 'queued'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    max_attempts integer DEFAULT 8 NOT NULL,
    locked_by text,
    locked_until timestamp with time zone,
    last_error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT jobs_state_check CHECK ((state = ANY (ARRAY['queued'::text, 'running'::text, 'done'::text, 'failed'::text, 'dead'::text])))
);


--
-- Name: locations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.locations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    name text NOT NULL,
    timezone text NOT NULL,
    address_line1 text,
    address_line2 text,
    city text,
    region text,
    postal_code text,
    country_code character(2),
    latitude numeric(9,6),
    longitude numeric(9,6),
    phone text,
    email public.citext,
    hours jsonb DEFAULT '{}'::jsonb NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    "position" smallint DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT locations_name_check CHECK (((length(btrim(name)) >= 1) AND (length(btrim(name)) <= 120)))
);


--
-- Name: members; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.members (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    user_id uuid,
    email public.citext NOT NULL,
    display_name text NOT NULL,
    role public.member_role DEFAULT 'staff'::public.member_role NOT NULL,
    phone text,
    avatar_url text,
    timezone text,
    locale text,
    theme text DEFAULT 'light'::text NOT NULL,
    density text DEFAULT 'default'::text NOT NULL,
    time_format text DEFAULT '12h'::text NOT NULL,
    invited_by uuid,
    invited_at timestamp with time zone,
    joined_at timestamp with time zone,
    deactivated_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_members__owner_has_user CHECK (((role <> 'owner'::public.member_role) OR (user_id IS NOT NULL))),
    CONSTRAINT members_density_check CHECK ((density = ANY (ARRAY['compact'::text, 'default'::text, 'touch'::text]))),
    CONSTRAINT members_display_name_check CHECK (((length(btrim(display_name)) >= 1) AND (length(btrim(display_name)) <= 80))),
    CONSTRAINT members_theme_check CHECK ((theme = ANY (ARRAY['light'::text, 'dark'::text, 'system'::text]))),
    CONSTRAINT members_time_format_check CHECK ((time_format = ANY (ARRAY['12h'::text, '24h'::text])))
);


--
-- Name: tenants; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tenants (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    slug public.citext NOT NULL,
    name text NOT NULL,
    timezone text NOT NULL,
    currency character(3) NOT NULL,
    locale text DEFAULT 'en-US'::text NOT NULL,
    logo_url text,
    cover_url text,
    brand_color text,
    display_font text DEFAULT 'system'::text NOT NULL,
    slot_granularity_minutes smallint DEFAULT 15 NOT NULL,
    min_notice_minutes integer DEFAULT 120 NOT NULL,
    max_advance_days smallint DEFAULT 120 NOT NULL,
    hold_minutes smallint DEFAULT 10 NOT NULL,
    allow_any_staff boolean DEFAULT true NOT NULL,
    show_unavailable_slots boolean DEFAULT false NOT NULL,
    allow_guest_booking boolean DEFAULT true NOT NULL,
    phone text,
    email public.citext,
    website text,
    about text,
    plan public.tenant_plan DEFAULT 'trial'::public.tenant_plan NOT NULL,
    trial_ends_at timestamp with time zone,
    is_discoverable boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    auto_charge_no_show_fee boolean DEFAULT false NOT NULL,
    require_card boolean DEFAULT false NOT NULL,
    sms_enabled boolean DEFAULT false NOT NULL,
    quiet_hours_start time without time zone DEFAULT '21:00:00'::time without time zone NOT NULL,
    quiet_hours_end time without time zone DEFAULT '08:00:00'::time without time zone NOT NULL,
    stripe_account_id text,
    charges_enabled boolean DEFAULT false NOT NULL,
    payouts_enabled boolean DEFAULT false NOT NULL,
    stripe_requirements jsonb DEFAULT '[]'::jsonb NOT NULL,
    CONSTRAINT tenants_about_check CHECK ((length(about) <= 2000)),
    CONSTRAINT tenants_brand_color_check CHECK ((brand_color ~* '^#[0-9a-f]{6}$'::text)),
    CONSTRAINT tenants_display_font_check CHECK ((display_font = ANY (ARRAY['system'::text, 'editorial'::text, 'geometric'::text]))),
    CONSTRAINT tenants_hold_minutes_check CHECK (((hold_minutes >= 5) AND (hold_minutes <= 30))),
    CONSTRAINT tenants_max_advance_days_check CHECK (((max_advance_days >= 1) AND (max_advance_days <= 730))),
    CONSTRAINT tenants_min_notice_minutes_check CHECK ((min_notice_minutes >= 0)),
    CONSTRAINT tenants_name_check CHECK (((length(btrim(name)) >= 1) AND (length(btrim(name)) <= 120))),
    CONSTRAINT tenants_slot_granularity_minutes_check CHECK ((slot_granularity_minutes = ANY (ARRAY[5, 10, 15, 20, 30, 60])))
);


--
-- Name: mv_occupancy_daily; Type: MATERIALIZED VIEW; Schema: public; Owner: -
--

CREATE MATERIALIZED VIEW public.mv_occupancy_daily AS
 SELECT a.tenant_id,
    a.staff_profile_id,
    ((a.start_at AT TIME ZONE t.timezone))::date AS on_date,
    count(*) AS appointments,
    sum(a.duration_minutes) AS booked_minutes,
    count(*) FILTER (WHERE (a.status = 'no_show'::public.appointment_status)) AS no_shows,
    count(*) FILTER (WHERE (a.status = 'cancelled'::public.appointment_status)) AS cancellations
   FROM (public.appointments a
     JOIN public.tenants t ON ((t.id = a.tenant_id)))
  GROUP BY a.tenant_id, a.staff_profile_id, (((a.start_at AT TIME ZONE t.timezone))::date)
  WITH NO DATA;


--
-- Name: mv_visits_daily; Type: MATERIALIZED VIEW; Schema: public; Owner: -
--

CREATE MATERIALIZED VIEW public.mv_visits_daily AS
 SELECT v.tenant_id,
    v.location_id,
    v.staff_profile_id,
    ((v.finalised_at AT TIME ZONE t.timezone))::date AS on_date,
    count(*) AS visits,
    sum(v.subtotal_minor) AS subtotal_minor,
    sum(v.discount_minor) AS discount_minor,
    sum(v.tax_minor) AS tax_minor,
    sum(v.tip_minor) AS tip_minor,
    sum(v.total_minor) AS total_minor,
    count(DISTINCT v.client_id) AS clients
   FROM (public.visits v
     JOIN public.tenants t ON ((t.id = v.tenant_id)))
  WHERE (v.status = ANY (ARRAY['finalised'::public.visit_status, 'partially_refunded'::public.visit_status, 'refunded'::public.visit_status]))
  GROUP BY v.tenant_id, v.location_id, v.staff_profile_id, (((v.finalised_at AT TIME ZONE t.timezone))::date)
  WITH NO DATA;


--
-- Name: notification_deliveries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notification_deliveries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    appointment_id uuid,
    client_id uuid,
    template_id uuid,
    template_version integer,
    channel text NOT NULL,
    to_address text NOT NULL,
    status text NOT NULL,
    provider text,
    provider_message_id text,
    error text,
    attempts integer DEFAULT 0 NOT NULL,
    dedupe_key text NOT NULL,
    sent_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT notification_deliveries_channel_check CHECK ((channel = ANY (ARRAY['email'::text, 'sms'::text]))),
    CONSTRAINT notification_deliveries_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'sent'::text, 'delivered'::text, 'bounced'::text, 'failed'::text, 'skipped_late'::text, 'skipped_status'::text, 'suppressed'::text])))
);


--
-- Name: notification_templates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notification_templates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    event text NOT NULL,
    channel text NOT NULL,
    subject text,
    body_html text,
    body_text text,
    is_enabled boolean DEFAULT true NOT NULL,
    send_offset_minutes integer,
    respect_quiet_hours boolean DEFAULT true NOT NULL,
    min_lead_minutes integer DEFAULT 30 NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_notification_templates__body CHECK ((((channel = 'email'::text) AND (body_html IS NOT NULL) AND (subject IS NOT NULL)) OR ((channel = 'sms'::text) AND (body_text IS NOT NULL)))),
    CONSTRAINT notification_templates_channel_check CHECK ((channel = ANY (ARRAY['email'::text, 'sms'::text]))),
    CONSTRAINT notification_templates_event_check CHECK ((event = ANY (ARRAY['booking_confirmed'::text, 'booking_rescheduled'::text, 'booking_cancelled'::text, 'reminder'::text, 'receipt'::text, 'review_request'::text, 'waitlist_offer'::text, 'no_show_fee'::text, 'late_cancellation_fee'::text, 'form_reminder'::text, 'announcement'::text]))),
    CONSTRAINT notification_templates_send_offset_minutes_check CHECK (((send_offset_minutes >= '-43200'::integer) AND (send_offset_minutes <= 43200)))
);


--
-- Name: occupancy; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.occupancy (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    staff_profile_id uuid NOT NULL,
    location_id uuid,
    appointment_id uuid,
    class_session_id uuid,
    occupancy tstzrange NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_occupancy__owner CHECK ((num_nonnulls(appointment_id, class_session_id) = 1))
);


--
-- Name: outbox_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.outbox_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    type text NOT NULL,
    aggregate_id uuid,
    payload jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    dispatched_at timestamp with time zone,
    attempts integer DEFAULT 0 NOT NULL,
    last_error text
);


--
-- Name: payments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    client_id uuid,
    appointment_id uuid,
    visit_id uuid,
    kind public.payment_kind NOT NULL,
    status public.payment_status DEFAULT 'requires_payment'::public.payment_status NOT NULL,
    method public.payment_method DEFAULT 'card'::public.payment_method NOT NULL,
    provider public.payment_provider DEFAULT 'stripe'::public.payment_provider NOT NULL,
    amount_minor bigint NOT NULL,
    currency character(3) NOT NULL,
    refunded_amount_minor bigint DEFAULT 0 NOT NULL,
    provider_payment_intent_id text,
    provider_charge_id text,
    provider_payout_id text,
    provider_customer_id text,
    provider_payment_method_id text,
    failure_code text,
    failure_message text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    recorded_by uuid,
    succeeded_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_payments__manual_succeeded CHECK (((provider <> 'manual'::public.payment_provider) OR (status = 'succeeded'::public.payment_status))),
    CONSTRAINT ck_payments__refund_le_amount CHECK ((refunded_amount_minor <= amount_minor)),
    CONSTRAINT ck_payments__target CHECK (((appointment_id IS NOT NULL) OR (visit_id IS NOT NULL))),
    CONSTRAINT payments_amount_minor_check CHECK ((amount_minor > 0)),
    CONSTRAINT payments_refunded_amount_minor_check CHECK ((refunded_amount_minor >= 0))
);


--
-- Name: services; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.services (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    category_id uuid,
    kind public.service_kind DEFAULT 'appointment'::public.service_kind NOT NULL,
    name text NOT NULL,
    slug public.citext NOT NULL,
    description text,
    image_url text,
    color text,
    duration_minutes smallint NOT NULL,
    buffer_before_minutes smallint DEFAULT 0 NOT NULL,
    buffer_after_minutes smallint DEFAULT 0 NOT NULL,
    price_minor bigint DEFAULT 0 NOT NULL,
    tax_rate_bps integer,
    tax_inclusive boolean DEFAULT false NOT NULL,
    visibility public.service_visibility DEFAULT 'public'::public.service_visibility NOT NULL,
    min_notice_minutes integer,
    max_advance_days smallint,
    max_per_client_per_day smallint,
    requires_approval boolean DEFAULT false NOT NULL,
    deposit_mode public.deposit_mode DEFAULT 'none'::public.deposit_mode NOT NULL,
    deposit_value_minor bigint,
    deposit_percent_bps integer,
    intake_form_id uuid,
    capacity smallint DEFAULT 1 NOT NULL,
    "position" smallint DEFAULT 0 NOT NULL,
    archived_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_services__appointment_capacity CHECK (((kind <> 'appointment'::public.service_kind) OR (capacity = 1))),
    CONSTRAINT ck_services__class_capacity CHECK (((kind <> 'class'::public.service_kind) OR (capacity >= 2))),
    CONSTRAINT ck_services__deposit_consistent CHECK ((((deposit_mode = 'none'::public.deposit_mode) AND (deposit_value_minor IS NULL) AND (deposit_percent_bps IS NULL)) OR ((deposit_mode = 'fixed'::public.deposit_mode) AND (deposit_value_minor IS NOT NULL) AND (deposit_value_minor > 0)) OR ((deposit_mode = 'percent'::public.deposit_mode) AND (deposit_percent_bps IS NOT NULL) AND (deposit_percent_bps > 0)) OR (deposit_mode = 'full'::public.deposit_mode))),
    CONSTRAINT services_buffer_after_minutes_check CHECK (((buffer_after_minutes >= 0) AND (buffer_after_minutes <= 240))),
    CONSTRAINT services_buffer_before_minutes_check CHECK (((buffer_before_minutes >= 0) AND (buffer_before_minutes <= 240))),
    CONSTRAINT services_capacity_check CHECK ((capacity >= 1)),
    CONSTRAINT services_color_check CHECK ((color ~ '^data-[1-8]$'::text)),
    CONSTRAINT services_deposit_percent_bps_check CHECK (((deposit_percent_bps >= 0) AND (deposit_percent_bps <= 10000))),
    CONSTRAINT services_deposit_value_minor_check CHECK ((deposit_value_minor >= 0)),
    CONSTRAINT services_description_check CHECK ((length(description) <= 2000)),
    CONSTRAINT services_duration_minutes_check CHECK ((((duration_minutes >= 5) AND (duration_minutes <= 1440)) AND (((duration_minutes)::integer % 5) = 0))),
    CONSTRAINT services_max_advance_days_check CHECK (((max_advance_days >= 1) AND (max_advance_days <= 730))),
    CONSTRAINT services_max_per_client_per_day_check CHECK ((max_per_client_per_day > 0)),
    CONSTRAINT services_min_notice_minutes_check CHECK ((min_notice_minutes >= 0)),
    CONSTRAINT services_name_check CHECK (((length(btrim(name)) >= 1) AND (length(btrim(name)) <= 120))),
    CONSTRAINT services_price_minor_check CHECK ((price_minor >= 0)),
    CONSTRAINT services_tax_rate_bps_check CHECK (((tax_rate_bps >= 0) AND (tax_rate_bps <= 10000)))
);


--
-- Name: public_services; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.public_services WITH (security_invoker='true') AS
 SELECT id,
    tenant_id,
    category_id,
    name,
    slug,
    description,
    image_url,
    duration_minutes,
    price_minor,
    kind,
    capacity,
    "position"
   FROM public.services s
  WHERE ((archived_at IS NULL) AND (visibility = 'public'::public.service_visibility));


--
-- Name: refunds; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.refunds (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    payment_id uuid NOT NULL,
    amount_minor bigint NOT NULL,
    reason text,
    status public.refund_status DEFAULT 'pending'::public.refund_status NOT NULL,
    provider_refund_id text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    succeeded_at timestamp with time zone,
    CONSTRAINT refunds_amount_minor_check CHECK ((amount_minor > 0))
);


--
-- Name: reporting_meta; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.reporting_meta (
    tenant_id uuid NOT NULL,
    mv_name text NOT NULL,
    refreshed_at timestamp with time zone NOT NULL
);


--
-- Name: resource_occupancy; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.resource_occupancy (
    appointment_id uuid NOT NULL,
    resource_id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    occupancy tstzrange NOT NULL
);


--
-- Name: resources; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.resources (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    location_id uuid NOT NULL,
    name text NOT NULL,
    kind text DEFAULT 'room'::text NOT NULL,
    description text,
    is_active boolean DEFAULT true NOT NULL,
    archived_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT resources_kind_check CHECK ((kind = ANY (ARRAY['room'::text, 'chair'::text, 'equipment'::text, 'vehicle'::text, 'other'::text]))),
    CONSTRAINT resources_name_check CHECK (((length(btrim(name)) >= 1) AND (length(btrim(name)) <= 80)))
);


--
-- Name: saved_payment_methods; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.saved_payment_methods (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    client_id uuid NOT NULL,
    provider public.payment_provider DEFAULT 'stripe'::public.payment_provider NOT NULL,
    provider_customer_id text NOT NULL,
    provider_payment_method_id text NOT NULL,
    brand text,
    last4 character(4),
    exp_month smallint,
    exp_year smallint,
    is_default boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    CONSTRAINT saved_payment_methods_exp_month_check CHECK (((exp_month >= 1) AND (exp_month <= 12)))
);


--
-- Name: service_addons; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.service_addons (
    service_id uuid NOT NULL,
    addon_id uuid NOT NULL,
    "position" smallint DEFAULT 0 NOT NULL
);


--
-- Name: service_categories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.service_categories (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    name text NOT NULL,
    description text,
    "position" smallint DEFAULT 0 NOT NULL,
    archived_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT service_categories_name_check CHECK (((length(btrim(name)) >= 1) AND (length(btrim(name)) <= 80)))
);


--
-- Name: service_resources; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.service_resources (
    service_id uuid NOT NULL,
    resource_id uuid NOT NULL,
    requirement public.resource_requirement DEFAULT 'required'::public.resource_requirement NOT NULL
);


--
-- Name: slot_holds; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.slot_holds (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    staff_profile_id uuid NOT NULL,
    service_id uuid NOT NULL,
    session_key text NOT NULL,
    occupancy tstzrange NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: staff_profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_profiles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    member_id uuid NOT NULL,
    default_location_id uuid,
    title text,
    bio text,
    color text DEFAULT 'data-1'::text NOT NULL,
    is_bookable boolean DEFAULT true NOT NULL,
    "position" smallint DEFAULT 0 NOT NULL,
    max_daily_appointments integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT staff_profiles_bio_check CHECK ((length(bio) <= 1000)),
    CONSTRAINT staff_profiles_color_check CHECK ((color ~ '^data-[1-8]$'::text))
);


--
-- Name: staff_services; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_services (
    staff_profile_id uuid NOT NULL,
    service_id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    duration_minutes smallint,
    price_minor bigint,
    is_available boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT staff_services_duration_minutes_check CHECK (((duration_minutes >= 5) AND (duration_minutes <= 1440))),
    CONSTRAINT staff_services_price_minor_check CHECK ((price_minor >= 0))
);


--
-- Name: stripe_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.stripe_events (
    event_id text NOT NULL,
    type text NOT NULL,
    account_id text,
    received_at timestamp with time zone DEFAULT now() NOT NULL,
    processed_at timestamp with time zone
);


--
-- Name: sync_conflicts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sync_conflicts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    appointment_id uuid NOT NULL,
    connection_id uuid NOT NULL,
    external_event_id text NOT NULL,
    detected_at timestamp with time zone DEFAULT now() NOT NULL,
    resolved_at timestamp with time zone,
    resolution text,
    CONSTRAINT ck_sync_conflicts__resolution CHECK (((resolution IS NULL) OR (resolution = ANY (ARRAY['keep_both'::text, 'moved'::text, 'ignored'::text]))))
);


--
-- Name: tax_rates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tax_rates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    name text NOT NULL,
    rate_bps integer NOT NULL,
    is_inclusive boolean DEFAULT false NOT NULL,
    is_default boolean DEFAULT false NOT NULL,
    archived_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT tax_rates_rate_bps_check CHECK (((rate_bps >= 0) AND (rate_bps <= 10000)))
);


--
-- Name: tenants_public; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.tenants_public WITH (security_invoker='true') AS
 SELECT id,
    slug,
    name,
    timezone,
    currency,
    locale,
    logo_url,
    cover_url,
    brand_color,
    display_font,
    phone,
    email,
    website,
    about,
    slot_granularity_minutes,
    show_unavailable_slots
   FROM public.tenants
  WHERE (deleted_at IS NULL);


--
-- Name: time_off; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.time_off (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    staff_profile_id uuid NOT NULL,
    start_at timestamp with time zone NOT NULL,
    end_at timestamp with time zone NOT NULL,
    reason text,
    status public.time_off_status DEFAULT 'requested'::public.time_off_status NOT NULL,
    requested_by uuid,
    decided_by uuid,
    decided_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_time_off__order CHECK ((start_at < end_at))
);


--
-- Name: time_zones; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.time_zones (
    name text NOT NULL,
    utc_offset_now interval,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: visit_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.visit_lines (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    visit_id uuid NOT NULL,
    kind text NOT NULL,
    description text NOT NULL,
    service_id uuid,
    staff_profile_id uuid,
    quantity integer DEFAULT 1 NOT NULL,
    unit_price_minor bigint NOT NULL,
    amount_minor bigint NOT NULL,
    tax_rate_bps integer,
    "position" smallint DEFAULT 0 NOT NULL,
    CONSTRAINT visit_lines_kind_check CHECK ((kind = ANY (ARRAY['service'::text, 'addon'::text, 'product'::text, 'fee'::text, 'deposit_applied'::text, 'package_credit'::text, 'gift_card'::text, 'discount'::text, 'other'::text]))),
    CONSTRAINT visit_lines_quantity_check CHECK ((quantity > 0)),
    CONSTRAINT visit_lines_unit_price_minor_check CHECK ((unit_price_minor >= 0))
);


--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);


--
-- Name: schema_migrations schema_migrations_pkey; Type: CONSTRAINT; Schema: private; Owner: -
--

ALTER TABLE ONLY private.schema_migrations
    ADD CONSTRAINT schema_migrations_pkey PRIMARY KEY (filename);


--
-- Name: addons addons_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.addons
    ADD CONSTRAINT addons_pkey PRIMARY KEY (id);


--
-- Name: appointment_external_events appointment_external_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.appointment_external_events
    ADD CONSTRAINT appointment_external_events_pkey PRIMARY KEY (id);


--
-- Name: appointment_manage_tokens appointment_manage_tokens_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.appointment_manage_tokens
    ADD CONSTRAINT appointment_manage_tokens_pkey PRIMARY KEY (id);


--
-- Name: appointment_manage_tokens appointment_manage_tokens_token_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.appointment_manage_tokens
    ADD CONSTRAINT appointment_manage_tokens_token_hash_key UNIQUE (token_hash);


--
-- Name: appointment_resources appointment_resources_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.appointment_resources
    ADD CONSTRAINT appointment_resources_pkey PRIMARY KEY (appointment_id, resource_id);


--
-- Name: appointments appointments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.appointments
    ADD CONSTRAINT appointments_pkey PRIMARY KEY (id);


--
-- Name: audit_log audit_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_log
    ADD CONSTRAINT audit_log_pkey PRIMARY KEY (id);


--
-- Name: availability_overrides availability_overrides_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.availability_overrides
    ADD CONSTRAINT availability_overrides_pkey PRIMARY KEY (id);


--
-- Name: availability_rules availability_rules_no_overlap; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.availability_rules
    ADD CONSTRAINT availability_rules_no_overlap EXCLUDE USING gist (staff_profile_id WITH =, weekday WITH =, public.timerange(start_time, end_time) WITH &&);


--
-- Name: availability_rules availability_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.availability_rules
    ADD CONSTRAINT availability_rules_pkey PRIMARY KEY (id);


--
-- Name: booking_funnel_events booking_funnel_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.booking_funnel_events
    ADD CONSTRAINT booking_funnel_events_pkey PRIMARY KEY (id);


--
-- Name: booking_payment_sessions booking_payment_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.booking_payment_sessions
    ADD CONSTRAINT booking_payment_sessions_pkey PRIMARY KEY (id);


--
-- Name: calendar_blocks calendar_blocks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.calendar_blocks
    ADD CONSTRAINT calendar_blocks_pkey PRIMARY KEY (id);


--
-- Name: calendar_connections calendar_connections_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.calendar_connections
    ADD CONSTRAINT calendar_connections_pkey PRIMARY KEY (id);


--
-- Name: cancellation_policies cancellation_policies_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cancellation_policies
    ADD CONSTRAINT cancellation_policies_pkey PRIMARY KEY (id);


--
-- Name: class_attendees class_attendees_class_session_id_client_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.class_attendees
    ADD CONSTRAINT class_attendees_class_session_id_client_id_key UNIQUE (class_session_id, client_id);


--
-- Name: class_attendees class_attendees_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.class_attendees
    ADD CONSTRAINT class_attendees_pkey PRIMARY KEY (id);


--
-- Name: class_sessions class_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.class_sessions
    ADD CONSTRAINT class_sessions_pkey PRIMARY KEY (id);


--
-- Name: client_accounts client_accounts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_accounts
    ADD CONSTRAINT client_accounts_pkey PRIMARY KEY (id);


--
-- Name: client_merge_log client_merge_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_merge_log
    ADD CONSTRAINT client_merge_log_pkey PRIMARY KEY (id);


--
-- Name: client_notes client_notes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_notes
    ADD CONSTRAINT client_notes_pkey PRIMARY KEY (id);


--
-- Name: clients clients_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.clients
    ADD CONSTRAINT clients_pkey PRIMARY KEY (id);


--
-- Name: currencies currencies_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.currencies
    ADD CONSTRAINT currencies_pkey PRIMARY KEY (code);


--
-- Name: discount_codes discount_codes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.discount_codes
    ADD CONSTRAINT discount_codes_pkey PRIMARY KEY (id);


--
-- Name: external_busy_blocks external_busy_blocks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.external_busy_blocks
    ADD CONSTRAINT external_busy_blocks_pkey PRIMARY KEY (id);


--
-- Name: form_fields form_fields_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.form_fields
    ADD CONSTRAINT form_fields_pkey PRIMARY KEY (id);


--
-- Name: form_submissions form_submissions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.form_submissions
    ADD CONSTRAINT form_submissions_pkey PRIMARY KEY (id);


--
-- Name: forms forms_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.forms
    ADD CONSTRAINT forms_pkey PRIMARY KEY (id);


--
-- Name: invitations invitations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invitations
    ADD CONSTRAINT invitations_pkey PRIMARY KEY (id);


--
-- Name: invoice_sequences invoice_sequences_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_sequences
    ADD CONSTRAINT invoice_sequences_pkey PRIMARY KEY (tenant_id, year);


--
-- Name: invoices invoices_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoices
    ADD CONSTRAINT invoices_pkey PRIMARY KEY (id);


--
-- Name: invoices invoices_visit_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoices
    ADD CONSTRAINT invoices_visit_id_key UNIQUE (visit_id);


--
-- Name: jobs jobs_dedupe_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_dedupe_key_key UNIQUE (dedupe_key);


--
-- Name: jobs jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_pkey PRIMARY KEY (id);


--
-- Name: locations locations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.locations
    ADD CONSTRAINT locations_pkey PRIMARY KEY (id);


--
-- Name: members members_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.members
    ADD CONSTRAINT members_pkey PRIMARY KEY (id);


--
-- Name: notification_deliveries notification_deliveries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_deliveries
    ADD CONSTRAINT notification_deliveries_pkey PRIMARY KEY (id);


--
-- Name: notification_templates notification_templates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_templates
    ADD CONSTRAINT notification_templates_pkey PRIMARY KEY (id);


--
-- Name: occupancy occupancy_appointment_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.occupancy
    ADD CONSTRAINT occupancy_appointment_id_key UNIQUE (appointment_id);


--
-- Name: occupancy occupancy_class_session_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.occupancy
    ADD CONSTRAINT occupancy_class_session_id_key UNIQUE (class_session_id);


--
-- Name: occupancy occupancy_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.occupancy
    ADD CONSTRAINT occupancy_pkey PRIMARY KEY (id);


--
-- Name: occupancy occupancy_staff_no_overlap; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.occupancy
    ADD CONSTRAINT occupancy_staff_no_overlap EXCLUDE USING gist (staff_profile_id WITH =, occupancy WITH &&);


--
-- Name: outbox_events outbox_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.outbox_events
    ADD CONSTRAINT outbox_events_pkey PRIMARY KEY (id);


--
-- Name: payments payments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_pkey PRIMARY KEY (id);


--
-- Name: refunds refunds_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.refunds
    ADD CONSTRAINT refunds_pkey PRIMARY KEY (id);


--
-- Name: reporting_meta reporting_meta_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reporting_meta
    ADD CONSTRAINT reporting_meta_pkey PRIMARY KEY (tenant_id, mv_name);


--
-- Name: resource_occupancy resource_occupancy_no_overlap; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.resource_occupancy
    ADD CONSTRAINT resource_occupancy_no_overlap EXCLUDE USING gist (resource_id WITH =, occupancy WITH &&);


--
-- Name: resource_occupancy resource_occupancy_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.resource_occupancy
    ADD CONSTRAINT resource_occupancy_pkey PRIMARY KEY (appointment_id, resource_id);


--
-- Name: resources resources_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.resources
    ADD CONSTRAINT resources_pkey PRIMARY KEY (id);


--
-- Name: saved_payment_methods saved_payment_methods_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.saved_payment_methods
    ADD CONSTRAINT saved_payment_methods_pkey PRIMARY KEY (id);


--
-- Name: service_addons service_addons_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.service_addons
    ADD CONSTRAINT service_addons_pkey PRIMARY KEY (service_id, addon_id);


--
-- Name: service_categories service_categories_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.service_categories
    ADD CONSTRAINT service_categories_pkey PRIMARY KEY (id);


--
-- Name: service_resources service_resources_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.service_resources
    ADD CONSTRAINT service_resources_pkey PRIMARY KEY (service_id, resource_id);


--
-- Name: services services_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.services
    ADD CONSTRAINT services_pkey PRIMARY KEY (id);


--
-- Name: slot_holds slot_holds_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.slot_holds
    ADD CONSTRAINT slot_holds_pkey PRIMARY KEY (id);


--
-- Name: staff_profiles staff_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_profiles
    ADD CONSTRAINT staff_profiles_pkey PRIMARY KEY (id);


--
-- Name: staff_services staff_services_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_services
    ADD CONSTRAINT staff_services_pkey PRIMARY KEY (staff_profile_id, service_id);


--
-- Name: stripe_events stripe_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stripe_events
    ADD CONSTRAINT stripe_events_pkey PRIMARY KEY (event_id);


--
-- Name: sync_conflicts sync_conflicts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sync_conflicts
    ADD CONSTRAINT sync_conflicts_pkey PRIMARY KEY (id);


--
-- Name: tax_rates tax_rates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tax_rates
    ADD CONSTRAINT tax_rates_pkey PRIMARY KEY (id);


--
-- Name: tenants tenants_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tenants
    ADD CONSTRAINT tenants_pkey PRIMARY KEY (id);


--
-- Name: time_off time_off_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.time_off
    ADD CONSTRAINT time_off_pkey PRIMARY KEY (id);


--
-- Name: time_zones time_zones_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.time_zones
    ADD CONSTRAINT time_zones_pkey PRIMARY KEY (name);


--
-- Name: visit_lines visit_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.visit_lines
    ADD CONSTRAINT visit_lines_pkey PRIMARY KEY (id);


--
-- Name: visits visits_appointment_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.visits
    ADD CONSTRAINT visits_appointment_id_key UNIQUE (appointment_id);


--
-- Name: visits visits_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.visits
    ADD CONSTRAINT visits_pkey PRIMARY KEY (id);


--
-- Name: idx_addons__tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_addons__tenant ON public.addons USING btree (tenant_id) WHERE (archived_at IS NULL);


--
-- Name: idx_appointment_external_events__appointment; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_appointment_external_events__appointment ON public.appointment_external_events USING btree (appointment_id);


--
-- Name: idx_appointment_manage_tokens__appointment; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_appointment_manage_tokens__appointment ON public.appointment_manage_tokens USING btree (appointment_id);


--
-- Name: idx_appointment_resources__resource; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_appointment_resources__resource ON public.appointment_resources USING btree (resource_id);


--
-- Name: idx_appointments__client; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_appointments__client ON public.appointments USING btree (client_id, start_at DESC);


--
-- Name: idx_appointments__open; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_appointments__open ON public.appointments USING btree (tenant_id, start_at) WHERE (status = ANY (ARRAY['pending'::public.appointment_status, 'confirmed'::public.appointment_status]));


--
-- Name: idx_appointments__series; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_appointments__series ON public.appointments USING btree (series_id) WHERE (series_id IS NOT NULL);


--
-- Name: idx_appointments__staff_start; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_appointments__staff_start ON public.appointments USING btree (staff_profile_id, start_at);


--
-- Name: idx_appointments__tenant_location_start; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_appointments__tenant_location_start ON public.appointments USING btree (tenant_id, location_id, start_at);


--
-- Name: idx_appointments__tenant_staff_start; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_appointments__tenant_staff_start ON public.appointments USING btree (tenant_id, staff_profile_id, start_at);


--
-- Name: idx_appointments__tenant_start; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_appointments__tenant_start ON public.appointments USING btree (tenant_id, start_at DESC);


--
-- Name: idx_audit_log__entity; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_audit_log__entity ON public.audit_log USING btree (entity_type, entity_id);


--
-- Name: idx_audit_log__tenant_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_audit_log__tenant_created ON public.audit_log USING btree (tenant_id, created_at DESC);


--
-- Name: idx_availability_rules__staff; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_availability_rules__staff ON public.availability_rules USING btree (staff_profile_id, weekday, start_time);


--
-- Name: idx_booking_funnel_events__tenant_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_booking_funnel_events__tenant_created ON public.booking_funnel_events USING btree (tenant_id, created_at DESC);


--
-- Name: idx_booking_funnel_events__tenant_kind_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_booking_funnel_events__tenant_kind_created ON public.booking_funnel_events USING btree (tenant_id, kind, created_at DESC);


--
-- Name: idx_booking_payment_sessions__awaiting_expiry; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_booking_payment_sessions__awaiting_expiry ON public.booking_payment_sessions USING btree (expires_at) WHERE (status = 'awaiting_payment'::text);


--
-- Name: idx_calendar_blocks__staff_range; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_calendar_blocks__staff_range ON public.calendar_blocks USING gist (staff_profile_id, tstzrange(start_at, end_at, '[)'::text));


--
-- Name: idx_cancellation_policies__tenant_effective; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_cancellation_policies__tenant_effective ON public.cancellation_policies USING btree (tenant_id, effective_from DESC);


--
-- Name: idx_class_attendees__session; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_class_attendees__session ON public.class_attendees USING btree (class_session_id);


--
-- Name: idx_class_sessions__service_start; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_class_sessions__service_start ON public.class_sessions USING btree (service_id, start_at);


--
-- Name: idx_class_sessions__tenant_start; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_class_sessions__tenant_start ON public.class_sessions USING btree (tenant_id, start_at);


--
-- Name: idx_client_accounts__user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_client_accounts__user ON public.client_accounts USING btree (user_id);


--
-- Name: idx_client_notes__client; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_client_notes__client ON public.client_notes USING btree (client_id, created_at DESC);


--
-- Name: idx_clients__tenant_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_clients__tenant_created ON public.clients USING btree (tenant_id, created_at DESC);


--
-- Name: idx_clients__tenant_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_clients__tenant_name ON public.clients USING gin ((((COALESCE(first_name, ''::text) || ' '::text) || COALESCE(last_name, ''::text))) public.gin_trgm_ops) WHERE (anonymised_at IS NULL);


--
-- Name: idx_discount_codes__tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_discount_codes__tenant ON public.discount_codes USING btree (tenant_id) WHERE is_active;


--
-- Name: idx_external_busy_blocks__staff_range; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_external_busy_blocks__staff_range ON public.external_busy_blocks USING gist (staff_profile_id, "interval") WHERE (suppression = false);


--
-- Name: idx_form_fields__form; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_form_fields__form ON public.form_fields USING btree (form_id, "position");


--
-- Name: idx_form_submissions__appointment; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_form_submissions__appointment ON public.form_submissions USING btree (appointment_id);


--
-- Name: idx_form_submissions__client; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_form_submissions__client ON public.form_submissions USING btree (client_id, submitted_at DESC);


--
-- Name: idx_forms__tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_forms__tenant ON public.forms USING btree (tenant_id) WHERE (archived_at IS NULL);


--
-- Name: idx_invitations__tenant_email; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_invitations__tenant_email ON public.invitations USING btree (tenant_id, email);


--
-- Name: idx_jobs__ready; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_jobs__ready ON public.jobs USING btree (run_at) WHERE (state = 'queued'::text);


--
-- Name: idx_jobs__stuck; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_jobs__stuck ON public.jobs USING btree (locked_until) WHERE (state = 'running'::text);


--
-- Name: idx_jobs__tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_jobs__tenant ON public.jobs USING btree (tenant_id, state);


--
-- Name: idx_locations__tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_locations__tenant ON public.locations USING btree (tenant_id, "position");


--
-- Name: idx_members__tenant_active; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_members__tenant_active ON public.members USING btree (tenant_id) WHERE (deactivated_at IS NULL);


--
-- Name: idx_members__user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_members__user ON public.members USING btree (user_id) WHERE (user_id IS NOT NULL);


--
-- Name: idx_notification_deliveries__appointment; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_notification_deliveries__appointment ON public.notification_deliveries USING btree (appointment_id) WHERE (appointment_id IS NOT NULL);


--
-- Name: idx_notification_deliveries__tenant_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_notification_deliveries__tenant_created ON public.notification_deliveries USING btree (tenant_id, created_at DESC);


--
-- Name: idx_occupancy__staff; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_occupancy__staff ON public.occupancy USING gist (staff_profile_id, occupancy);


--
-- Name: idx_occupancy__tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_occupancy__tenant ON public.occupancy USING btree (tenant_id, lower(occupancy));


--
-- Name: idx_outbox_events__aggregate; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_outbox_events__aggregate ON public.outbox_events USING btree (aggregate_id, created_at);


--
-- Name: idx_outbox_events__pending; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_outbox_events__pending ON public.outbox_events USING btree (created_at) WHERE (dispatched_at IS NULL);


--
-- Name: idx_payments__appointment; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_payments__appointment ON public.payments USING btree (appointment_id) WHERE (appointment_id IS NOT NULL);


--
-- Name: idx_payments__open; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_payments__open ON public.payments USING btree (tenant_id, status) WHERE (status = ANY (ARRAY['requires_payment'::public.payment_status, 'processing'::public.payment_status]));


--
-- Name: idx_payments__payout; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_payments__payout ON public.payments USING btree (provider_payout_id) WHERE (provider_payout_id IS NOT NULL);


--
-- Name: idx_payments__tenant_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_payments__tenant_created ON public.payments USING btree (tenant_id, created_at DESC);


--
-- Name: idx_payments__visit; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_payments__visit ON public.payments USING btree (visit_id) WHERE (visit_id IS NOT NULL);


--
-- Name: idx_refunds__payment; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_refunds__payment ON public.refunds USING btree (payment_id);


--
-- Name: idx_resource_occupancy__resource; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_resource_occupancy__resource ON public.resource_occupancy USING gist (resource_id, occupancy);


--
-- Name: idx_resources__tenant_location; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_resources__tenant_location ON public.resources USING btree (tenant_id, location_id) WHERE (archived_at IS NULL);


--
-- Name: idx_saved_payment_methods__client; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_saved_payment_methods__client ON public.saved_payment_methods USING btree (client_id) WHERE (deleted_at IS NULL);


--
-- Name: idx_service_categories__tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_service_categories__tenant ON public.service_categories USING btree (tenant_id, "position") WHERE (archived_at IS NULL);


--
-- Name: idx_services__public; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_services__public ON public.services USING btree (tenant_id, category_id) WHERE ((archived_at IS NULL) AND (visibility = 'public'::public.service_visibility));


--
-- Name: idx_services__tenant_active; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_services__tenant_active ON public.services USING btree (tenant_id, "position") WHERE (archived_at IS NULL);


--
-- Name: idx_slot_holds__expiry; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_slot_holds__expiry ON public.slot_holds USING btree (expires_at);


--
-- Name: idx_slot_holds__staff_range; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_slot_holds__staff_range ON public.slot_holds USING gist (staff_profile_id, occupancy);


--
-- Name: idx_staff_profiles__tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_staff_profiles__tenant ON public.staff_profiles USING btree (tenant_id, "position");


--
-- Name: idx_staff_services__service; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_staff_services__service ON public.staff_services USING btree (service_id) WHERE is_available;


--
-- Name: idx_tax_rates__tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tax_rates__tenant ON public.tax_rates USING btree (tenant_id) WHERE (archived_at IS NULL);


--
-- Name: idx_time_off__staff_range; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_time_off__staff_range ON public.time_off USING gist (staff_profile_id, tstzrange(start_at, end_at, '[)'::text)) WHERE (status = 'approved'::public.time_off_status);


--
-- Name: idx_visit_lines__visit; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_visit_lines__visit ON public.visit_lines USING btree (visit_id, "position");


--
-- Name: idx_visits__client; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_visits__client ON public.visits USING btree (client_id, created_at DESC);


--
-- Name: idx_visits__finalised; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_visits__finalised ON public.visits USING btree (tenant_id, finalised_at) WHERE (status = 'finalised'::public.visit_status);


--
-- Name: idx_visits__staff; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_visits__staff ON public.visits USING btree (staff_profile_id, created_at DESC);


--
-- Name: idx_visits__tenant_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_visits__tenant_date ON public.visits USING btree (tenant_id, created_at DESC);


--
-- Name: uq_appointment_external_events__connection_event; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_appointment_external_events__connection_event ON public.appointment_external_events USING btree (connection_id, provider_event_id);


--
-- Name: uq_appointments__tenant_idempotency; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_appointments__tenant_idempotency ON public.appointments USING btree (tenant_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: uq_availability_overrides__staff_date; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_availability_overrides__staff_date ON public.availability_overrides USING btree (staff_profile_id, on_date);


--
-- Name: uq_booking_payment_sessions__payment_intent; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_booking_payment_sessions__payment_intent ON public.booking_payment_sessions USING btree (provider_payment_intent_id) WHERE (provider_payment_intent_id IS NOT NULL);


--
-- Name: uq_booking_payment_sessions__tenant_idempotency; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_booking_payment_sessions__tenant_idempotency ON public.booking_payment_sessions USING btree (tenant_id, idempotency_key);


--
-- Name: uq_calendar_connections__staff_provider; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_calendar_connections__staff_provider ON public.calendar_connections USING btree (staff_profile_id, provider, external_calendar_id) WHERE (revoked_at IS NULL);


--
-- Name: uq_cancellation_policies__tenant_version; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_cancellation_policies__tenant_version ON public.cancellation_policies USING btree (tenant_id, version);


--
-- Name: uq_client_accounts__client; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_client_accounts__client ON public.client_accounts USING btree (client_id);


--
-- Name: uq_clients__tenant_email; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_clients__tenant_email ON public.clients USING btree (tenant_id, email) WHERE ((email IS NOT NULL) AND (anonymised_at IS NULL));


--
-- Name: uq_clients__tenant_phone; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_clients__tenant_phone ON public.clients USING btree (tenant_id, phone) WHERE ((phone IS NOT NULL) AND (anonymised_at IS NULL));


--
-- Name: uq_discount_codes__tenant_code; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_discount_codes__tenant_code ON public.discount_codes USING btree (tenant_id, code);


--
-- Name: uq_external_busy_blocks__event; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_external_busy_blocks__event ON public.external_busy_blocks USING btree (connection_id, provider_event_id);


--
-- Name: uq_invitations__pending_email; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_invitations__pending_email ON public.invitations USING btree (tenant_id, email) WHERE (accepted_at IS NULL);


--
-- Name: uq_invitations__token; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_invitations__token ON public.invitations USING btree (token_hash);


--
-- Name: uq_invoices__tenant_number; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_invoices__tenant_number ON public.invoices USING btree (tenant_id, invoice_number);


--
-- Name: uq_invoices__tenant_year_seq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_invoices__tenant_year_seq ON public.invoices USING btree (tenant_id, sequence_number);


--
-- Name: uq_members__tenant_email; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_members__tenant_email ON public.members USING btree (tenant_id, email);


--
-- Name: uq_mv_occupancy_daily; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_mv_occupancy_daily ON public.mv_occupancy_daily USING btree (tenant_id, staff_profile_id, on_date);


--
-- Name: uq_mv_visits_daily; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_mv_visits_daily ON public.mv_visits_daily USING btree (tenant_id, location_id, staff_profile_id, on_date);


--
-- Name: uq_notification_deliveries__dedupe; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_notification_deliveries__dedupe ON public.notification_deliveries USING btree (dedupe_key);


--
-- Name: uq_notification_templates__tenant_event_channel; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_notification_templates__tenant_event_channel ON public.notification_templates USING btree (tenant_id, event, channel, version);


--
-- Name: uq_payments__intent; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_payments__intent ON public.payments USING btree (provider_payment_intent_id) WHERE (provider_payment_intent_id IS NOT NULL);


--
-- Name: uq_saved_payment_methods__pm; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_saved_payment_methods__pm ON public.saved_payment_methods USING btree (provider_payment_method_id) WHERE (deleted_at IS NULL);


--
-- Name: uq_services__tenant_slug; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_services__tenant_slug ON public.services USING btree (tenant_id, slug) WHERE (archived_at IS NULL);


--
-- Name: uq_staff_profiles__member; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_staff_profiles__member ON public.staff_profiles USING btree (member_id);


--
-- Name: uq_tenants__slug; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_tenants__slug ON public.tenants USING btree (slug) WHERE (deleted_at IS NULL);


--
-- Name: addons tg_addons__touch_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tg_addons__touch_updated_at BEFORE UPDATE ON public.addons FOR EACH ROW EXECUTE FUNCTION private.tg_touch_updated_at();


--
-- Name: appointment_resources tg_appointment_resources__sync_occupancy; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tg_appointment_resources__sync_occupancy AFTER INSERT OR DELETE ON public.appointment_resources FOR EACH ROW EXECUTE FUNCTION private.tg_appointment_resources_sync();


--
-- Name: appointments tg_appointments__immutable_snapshot; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tg_appointments__immutable_snapshot BEFORE UPDATE ON public.appointments FOR EACH ROW EXECUTE FUNCTION private.tg_appointments_immutable_snapshot();


--
-- Name: appointments tg_appointments__set_occupied; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tg_appointments__set_occupied BEFORE INSERT OR UPDATE ON public.appointments FOR EACH ROW EXECUTE FUNCTION private.tg_appointments_set_occupied();


--
-- Name: appointments tg_appointments__sync_occupancy; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tg_appointments__sync_occupancy AFTER INSERT OR UPDATE ON public.appointments FOR EACH ROW EXECUTE FUNCTION private.tg_appointments_sync_occupancy();


--
-- Name: appointments tg_appointments__touch_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tg_appointments__touch_updated_at BEFORE UPDATE ON public.appointments FOR EACH ROW EXECUTE FUNCTION private.tg_touch_updated_at();


--
-- Name: appointments tg_appointments__transition_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tg_appointments__transition_guard BEFORE UPDATE OF status ON public.appointments FOR EACH ROW EXECUTE FUNCTION private.tg_appointments_transition_guard();


--
-- Name: availability_overrides tg_availability_overrides__touch_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tg_availability_overrides__touch_updated_at BEFORE UPDATE ON public.availability_overrides FOR EACH ROW EXECUTE FUNCTION private.tg_touch_updated_at();


--
-- Name: calendar_blocks tg_calendar_blocks__touch_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tg_calendar_blocks__touch_updated_at BEFORE UPDATE ON public.calendar_blocks FOR EACH ROW EXECUTE FUNCTION private.tg_touch_updated_at();


--
-- Name: class_attendees tg_class_attendees__capacity; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tg_class_attendees__capacity BEFORE INSERT OR UPDATE ON public.class_attendees FOR EACH ROW EXECUTE FUNCTION private.tg_class_attendees_capacity();


--
-- Name: class_sessions tg_class_sessions__sync_occupancy; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tg_class_sessions__sync_occupancy AFTER INSERT OR UPDATE OF status, start_at, end_at, staff_profile_id ON public.class_sessions FOR EACH ROW EXECUTE FUNCTION private.tg_class_sessions_sync_occupancy();


--
-- Name: class_sessions tg_class_sessions__touch_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tg_class_sessions__touch_updated_at BEFORE UPDATE ON public.class_sessions FOR EACH ROW EXECUTE FUNCTION private.tg_touch_updated_at();


--
-- Name: client_notes tg_client_notes__touch_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tg_client_notes__touch_updated_at BEFORE UPDATE ON public.client_notes FOR EACH ROW EXECUTE FUNCTION private.tg_touch_updated_at();


--
-- Name: clients tg_clients__touch_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tg_clients__touch_updated_at BEFORE UPDATE ON public.clients FOR EACH ROW EXECUTE FUNCTION private.tg_touch_updated_at();


--
-- Name: discount_codes tg_discount_codes__touch_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tg_discount_codes__touch_updated_at BEFORE UPDATE ON public.discount_codes FOR EACH ROW EXECUTE FUNCTION private.tg_touch_updated_at();


--
-- Name: external_busy_blocks tg_external_busy_blocks__touch_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tg_external_busy_blocks__touch_updated_at BEFORE UPDATE ON public.external_busy_blocks FOR EACH ROW EXECUTE FUNCTION private.tg_touch_updated_at();


--
-- Name: form_fields tg_form_fields__touch_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tg_form_fields__touch_updated_at BEFORE UPDATE ON public.form_fields FOR EACH ROW EXECUTE FUNCTION private.tg_touch_updated_at();


--
-- Name: forms tg_forms__touch_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tg_forms__touch_updated_at BEFORE UPDATE ON public.forms FOR EACH ROW EXECUTE FUNCTION private.tg_touch_updated_at();


--
-- Name: invoices tg_invoices__append_only; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tg_invoices__append_only BEFORE DELETE OR UPDATE ON public.invoices FOR EACH ROW EXECUTE FUNCTION private.tg_append_only();


--
-- Name: jobs tg_jobs__touch_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tg_jobs__touch_updated_at BEFORE UPDATE ON public.jobs FOR EACH ROW EXECUTE FUNCTION private.tg_touch_updated_at();


--
-- Name: locations tg_locations__touch_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tg_locations__touch_updated_at BEFORE UPDATE ON public.locations FOR EACH ROW EXECUTE FUNCTION private.tg_touch_updated_at();


--
-- Name: members tg_members__ensure_owner; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tg_members__ensure_owner BEFORE DELETE OR UPDATE ON public.members FOR EACH ROW EXECUTE FUNCTION private.tg_members_ensure_owner();


--
-- Name: members tg_members__touch_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tg_members__touch_updated_at BEFORE UPDATE ON public.members FOR EACH ROW EXECUTE FUNCTION private.tg_touch_updated_at();


--
-- Name: notification_templates tg_notification_templates__touch_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tg_notification_templates__touch_updated_at BEFORE UPDATE ON public.notification_templates FOR EACH ROW EXECUTE FUNCTION private.tg_touch_updated_at();


--
-- Name: outbox_events tg_outbox_events__append_only; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tg_outbox_events__append_only BEFORE DELETE OR UPDATE ON public.outbox_events FOR EACH ROW EXECUTE FUNCTION private.tg_outbox_events_append_only();


--
-- Name: payments tg_payments__append_only_when_settled; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tg_payments__append_only_when_settled BEFORE DELETE OR UPDATE ON public.payments FOR EACH ROW EXECUTE FUNCTION private.tg_payments_append_only_when_settled();


--
-- Name: payments tg_payments__touch_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tg_payments__touch_updated_at BEFORE UPDATE ON public.payments FOR EACH ROW EXECUTE FUNCTION private.tg_touch_updated_at();


--
-- Name: refunds tg_refunds__append_only; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tg_refunds__append_only BEFORE DELETE OR UPDATE ON public.refunds FOR EACH ROW EXECUTE FUNCTION private.tg_append_only();


--
-- Name: resources tg_resources__touch_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tg_resources__touch_updated_at BEFORE UPDATE ON public.resources FOR EACH ROW EXECUTE FUNCTION private.tg_touch_updated_at();


--
-- Name: service_categories tg_service_categories__touch_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tg_service_categories__touch_updated_at BEFORE UPDATE ON public.service_categories FOR EACH ROW EXECUTE FUNCTION private.tg_touch_updated_at();


--
-- Name: services tg_services__touch_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tg_services__touch_updated_at BEFORE UPDATE ON public.services FOR EACH ROW EXECUTE FUNCTION private.tg_touch_updated_at();


--
-- Name: staff_profiles tg_staff_profiles__touch_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tg_staff_profiles__touch_updated_at BEFORE UPDATE ON public.staff_profiles FOR EACH ROW EXECUTE FUNCTION private.tg_touch_updated_at();


--
-- Name: tenants tg_tenants__lock_slug; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tg_tenants__lock_slug BEFORE UPDATE OF slug ON public.tenants FOR EACH ROW WHEN ((new.slug IS DISTINCT FROM old.slug)) EXECUTE FUNCTION private.tg_tenants_lock_slug();


--
-- Name: tenants tg_tenants__touch_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tg_tenants__touch_updated_at BEFORE UPDATE ON public.tenants FOR EACH ROW EXECUTE FUNCTION private.tg_touch_updated_at();


--
-- Name: time_off tg_time_off__touch_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tg_time_off__touch_updated_at BEFORE UPDATE ON public.time_off FOR EACH ROW EXECUTE FUNCTION private.tg_touch_updated_at();


--
-- Name: time_zones tg_time_zones__touch_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tg_time_zones__touch_updated_at BEFORE UPDATE ON public.time_zones FOR EACH ROW EXECUTE FUNCTION private.tg_touch_updated_at();


--
-- Name: visits tg_visits__check_total; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tg_visits__check_total BEFORE UPDATE OF subtotal_minor, status ON public.visits FOR EACH ROW EXECUTE FUNCTION private.tg_visits_check_total();


--
-- Name: visits tg_visits__touch_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tg_visits__touch_updated_at BEFORE UPDATE ON public.visits FOR EACH ROW EXECUTE FUNCTION private.tg_touch_updated_at();


--
-- Name: addons addons_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.addons
    ADD CONSTRAINT addons_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: appointment_external_events appointment_external_events_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.appointment_external_events
    ADD CONSTRAINT appointment_external_events_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.appointments(id) ON DELETE CASCADE;


--
-- Name: appointment_external_events appointment_external_events_connection_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.appointment_external_events
    ADD CONSTRAINT appointment_external_events_connection_id_fkey FOREIGN KEY (connection_id) REFERENCES public.calendar_connections(id) ON DELETE CASCADE;


--
-- Name: appointment_external_events appointment_external_events_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.appointment_external_events
    ADD CONSTRAINT appointment_external_events_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: appointment_manage_tokens appointment_manage_tokens_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.appointment_manage_tokens
    ADD CONSTRAINT appointment_manage_tokens_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.appointments(id) ON DELETE CASCADE;


--
-- Name: appointment_manage_tokens appointment_manage_tokens_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.appointment_manage_tokens
    ADD CONSTRAINT appointment_manage_tokens_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: appointment_resources appointment_resources_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.appointment_resources
    ADD CONSTRAINT appointment_resources_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.appointments(id) ON DELETE CASCADE;


--
-- Name: appointment_resources appointment_resources_resource_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.appointment_resources
    ADD CONSTRAINT appointment_resources_resource_id_fkey FOREIGN KEY (resource_id) REFERENCES public.resources(id) ON DELETE RESTRICT;


--
-- Name: appointment_resources appointment_resources_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.appointment_resources
    ADD CONSTRAINT appointment_resources_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: appointments appointments_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.appointments
    ADD CONSTRAINT appointments_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.locations(id) ON DELETE RESTRICT;


--
-- Name: appointments appointments_rescheduled_from_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.appointments
    ADD CONSTRAINT appointments_rescheduled_from_id_fkey FOREIGN KEY (rescheduled_from_id) REFERENCES public.appointments(id) ON DELETE SET NULL;


--
-- Name: appointments appointments_rescheduled_to_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.appointments
    ADD CONSTRAINT appointments_rescheduled_to_id_fkey FOREIGN KEY (rescheduled_to_id) REFERENCES public.appointments(id) ON DELETE SET NULL;


--
-- Name: appointments appointments_service_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.appointments
    ADD CONSTRAINT appointments_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.services(id) ON DELETE RESTRICT;


--
-- Name: appointments appointments_staff_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.appointments
    ADD CONSTRAINT appointments_staff_profile_id_fkey FOREIGN KEY (staff_profile_id) REFERENCES public.staff_profiles(id) ON DELETE RESTRICT;


--
-- Name: appointments appointments_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.appointments
    ADD CONSTRAINT appointments_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: appointments appointments_timezone_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.appointments
    ADD CONSTRAINT appointments_timezone_fkey FOREIGN KEY (timezone) REFERENCES public.time_zones(name);


--
-- Name: audit_log audit_log_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_log
    ADD CONSTRAINT audit_log_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE SET NULL;


--
-- Name: availability_overrides availability_overrides_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.availability_overrides
    ADD CONSTRAINT availability_overrides_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.locations(id) ON DELETE CASCADE;


--
-- Name: availability_overrides availability_overrides_staff_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.availability_overrides
    ADD CONSTRAINT availability_overrides_staff_profile_id_fkey FOREIGN KEY (staff_profile_id) REFERENCES public.staff_profiles(id) ON DELETE CASCADE;


--
-- Name: availability_overrides availability_overrides_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.availability_overrides
    ADD CONSTRAINT availability_overrides_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: availability_rules availability_rules_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.availability_rules
    ADD CONSTRAINT availability_rules_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.locations(id) ON DELETE CASCADE;


--
-- Name: availability_rules availability_rules_staff_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.availability_rules
    ADD CONSTRAINT availability_rules_staff_profile_id_fkey FOREIGN KEY (staff_profile_id) REFERENCES public.staff_profiles(id) ON DELETE CASCADE;


--
-- Name: availability_rules availability_rules_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.availability_rules
    ADD CONSTRAINT availability_rules_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: booking_funnel_events booking_funnel_events_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.booking_funnel_events
    ADD CONSTRAINT booking_funnel_events_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.appointments(id) ON DELETE SET NULL;


--
-- Name: booking_funnel_events booking_funnel_events_service_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.booking_funnel_events
    ADD CONSTRAINT booking_funnel_events_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.services(id) ON DELETE SET NULL;


--
-- Name: booking_funnel_events booking_funnel_events_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.booking_funnel_events
    ADD CONSTRAINT booking_funnel_events_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: booking_payment_sessions booking_payment_sessions_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.booking_payment_sessions
    ADD CONSTRAINT booking_payment_sessions_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.appointments(id) ON DELETE SET NULL;


--
-- Name: booking_payment_sessions booking_payment_sessions_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.booking_payment_sessions
    ADD CONSTRAINT booking_payment_sessions_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: calendar_blocks calendar_blocks_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.calendar_blocks
    ADD CONSTRAINT calendar_blocks_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.members(id);


--
-- Name: calendar_blocks calendar_blocks_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.calendar_blocks
    ADD CONSTRAINT calendar_blocks_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.locations(id) ON DELETE SET NULL;


--
-- Name: calendar_blocks calendar_blocks_staff_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.calendar_blocks
    ADD CONSTRAINT calendar_blocks_staff_profile_id_fkey FOREIGN KEY (staff_profile_id) REFERENCES public.staff_profiles(id) ON DELETE CASCADE;


--
-- Name: calendar_blocks calendar_blocks_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.calendar_blocks
    ADD CONSTRAINT calendar_blocks_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: calendar_connections calendar_connections_staff_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.calendar_connections
    ADD CONSTRAINT calendar_connections_staff_profile_id_fkey FOREIGN KEY (staff_profile_id) REFERENCES public.staff_profiles(id) ON DELETE CASCADE;


--
-- Name: calendar_connections calendar_connections_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.calendar_connections
    ADD CONSTRAINT calendar_connections_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: cancellation_policies cancellation_policies_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cancellation_policies
    ADD CONSTRAINT cancellation_policies_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.members(id);


--
-- Name: cancellation_policies cancellation_policies_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cancellation_policies
    ADD CONSTRAINT cancellation_policies_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: class_attendees class_attendees_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.class_attendees
    ADD CONSTRAINT class_attendees_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.appointments(id) ON DELETE CASCADE;


--
-- Name: class_attendees class_attendees_class_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.class_attendees
    ADD CONSTRAINT class_attendees_class_session_id_fkey FOREIGN KEY (class_session_id) REFERENCES public.class_sessions(id) ON DELETE CASCADE;


--
-- Name: class_attendees class_attendees_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.class_attendees
    ADD CONSTRAINT class_attendees_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: class_sessions class_sessions_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.class_sessions
    ADD CONSTRAINT class_sessions_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.locations(id) ON DELETE RESTRICT;


--
-- Name: class_sessions class_sessions_service_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.class_sessions
    ADD CONSTRAINT class_sessions_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.services(id) ON DELETE CASCADE;


--
-- Name: class_sessions class_sessions_staff_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.class_sessions
    ADD CONSTRAINT class_sessions_staff_profile_id_fkey FOREIGN KEY (staff_profile_id) REFERENCES public.staff_profiles(id) ON DELETE RESTRICT;


--
-- Name: class_sessions class_sessions_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.class_sessions
    ADD CONSTRAINT class_sessions_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: class_sessions class_sessions_timezone_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.class_sessions
    ADD CONSTRAINT class_sessions_timezone_fkey FOREIGN KEY (timezone) REFERENCES public.time_zones(name);


--
-- Name: client_accounts client_accounts_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_accounts
    ADD CONSTRAINT client_accounts_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: client_accounts client_accounts_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_accounts
    ADD CONSTRAINT client_accounts_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: client_merge_log client_merge_log_kept_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_merge_log
    ADD CONSTRAINT client_merge_log_kept_client_id_fkey FOREIGN KEY (kept_client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: client_merge_log client_merge_log_merged_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_merge_log
    ADD CONSTRAINT client_merge_log_merged_by_fkey FOREIGN KEY (merged_by) REFERENCES public.members(id);


--
-- Name: client_merge_log client_merge_log_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_merge_log
    ADD CONSTRAINT client_merge_log_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: client_notes client_notes_author_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_notes
    ADD CONSTRAINT client_notes_author_id_fkey FOREIGN KEY (author_id) REFERENCES public.members(id) ON DELETE SET NULL;


--
-- Name: client_notes client_notes_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_notes
    ADD CONSTRAINT client_notes_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: client_notes client_notes_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_notes
    ADD CONSTRAINT client_notes_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: clients clients_preferred_staff_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.clients
    ADD CONSTRAINT clients_preferred_staff_profile_id_fkey FOREIGN KEY (preferred_staff_profile_id) REFERENCES public.staff_profiles(id) ON DELETE SET NULL;


--
-- Name: clients clients_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.clients
    ADD CONSTRAINT clients_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: discount_codes discount_codes_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.discount_codes
    ADD CONSTRAINT discount_codes_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: external_busy_blocks external_busy_blocks_connection_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.external_busy_blocks
    ADD CONSTRAINT external_busy_blocks_connection_id_fkey FOREIGN KEY (connection_id) REFERENCES public.calendar_connections(id) ON DELETE CASCADE;


--
-- Name: external_busy_blocks external_busy_blocks_staff_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.external_busy_blocks
    ADD CONSTRAINT external_busy_blocks_staff_profile_id_fkey FOREIGN KEY (staff_profile_id) REFERENCES public.staff_profiles(id) ON DELETE CASCADE;


--
-- Name: external_busy_blocks external_busy_blocks_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.external_busy_blocks
    ADD CONSTRAINT external_busy_blocks_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: appointments fk_appointments__class_session; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.appointments
    ADD CONSTRAINT fk_appointments__class_session FOREIGN KEY (class_session_id) REFERENCES public.class_sessions(id) ON DELETE SET NULL;


--
-- Name: appointments fk_appointments__client; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.appointments
    ADD CONSTRAINT fk_appointments__client FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE RESTRICT;


--
-- Name: appointments fk_appointments__policy; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.appointments
    ADD CONSTRAINT fk_appointments__policy FOREIGN KEY (policy_version_id) REFERENCES public.cancellation_policies(id) ON DELETE RESTRICT;


--
-- Name: class_attendees fk_class_attendees__client; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.class_attendees
    ADD CONSTRAINT fk_class_attendees__client FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE RESTRICT;


--
-- Name: occupancy fk_occupancy__class_session; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.occupancy
    ADD CONSTRAINT fk_occupancy__class_session FOREIGN KEY (class_session_id) REFERENCES public.class_sessions(id) ON DELETE CASCADE;


--
-- Name: services fk_services__intake_form; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.services
    ADD CONSTRAINT fk_services__intake_form FOREIGN KEY (intake_form_id) REFERENCES public.forms(id) ON DELETE SET NULL;


--
-- Name: visits fk_visits__discount_code; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.visits
    ADD CONSTRAINT fk_visits__discount_code FOREIGN KEY (discount_code_id) REFERENCES public.discount_codes(id) ON DELETE SET NULL;


--
-- Name: form_fields form_fields_form_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.form_fields
    ADD CONSTRAINT form_fields_form_id_fkey FOREIGN KEY (form_id) REFERENCES public.forms(id) ON DELETE CASCADE;


--
-- Name: form_fields form_fields_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.form_fields
    ADD CONSTRAINT form_fields_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: form_submissions form_submissions_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.form_submissions
    ADD CONSTRAINT form_submissions_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.appointments(id) ON DELETE SET NULL;


--
-- Name: form_submissions form_submissions_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.form_submissions
    ADD CONSTRAINT form_submissions_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: form_submissions form_submissions_form_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.form_submissions
    ADD CONSTRAINT form_submissions_form_id_fkey FOREIGN KEY (form_id) REFERENCES public.forms(id) ON DELETE RESTRICT;


--
-- Name: form_submissions form_submissions_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.form_submissions
    ADD CONSTRAINT form_submissions_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: forms forms_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.forms
    ADD CONSTRAINT forms_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: invitations invitations_invited_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invitations
    ADD CONSTRAINT invitations_invited_by_fkey FOREIGN KEY (invited_by) REFERENCES public.members(id);


--
-- Name: invitations invitations_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invitations
    ADD CONSTRAINT invitations_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: invoice_sequences invoice_sequences_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_sequences
    ADD CONSTRAINT invoice_sequences_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: invoices invoices_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoices
    ADD CONSTRAINT invoices_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: invoices invoices_visit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoices
    ADD CONSTRAINT invoices_visit_id_fkey FOREIGN KEY (visit_id) REFERENCES public.visits(id) ON DELETE RESTRICT;


--
-- Name: jobs jobs_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: locations locations_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.locations
    ADD CONSTRAINT locations_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: locations locations_timezone_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.locations
    ADD CONSTRAINT locations_timezone_fkey FOREIGN KEY (timezone) REFERENCES public.time_zones(name);


--
-- Name: members members_invited_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.members
    ADD CONSTRAINT members_invited_by_fkey FOREIGN KEY (invited_by) REFERENCES public.members(id);


--
-- Name: members members_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.members
    ADD CONSTRAINT members_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: members members_timezone_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.members
    ADD CONSTRAINT members_timezone_fkey FOREIGN KEY (timezone) REFERENCES public.time_zones(name);


--
-- Name: notification_deliveries notification_deliveries_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_deliveries
    ADD CONSTRAINT notification_deliveries_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.appointments(id) ON DELETE SET NULL;


--
-- Name: notification_deliveries notification_deliveries_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_deliveries
    ADD CONSTRAINT notification_deliveries_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE SET NULL;


--
-- Name: notification_deliveries notification_deliveries_template_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_deliveries
    ADD CONSTRAINT notification_deliveries_template_id_fkey FOREIGN KEY (template_id) REFERENCES public.notification_templates(id) ON DELETE SET NULL;


--
-- Name: notification_deliveries notification_deliveries_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_deliveries
    ADD CONSTRAINT notification_deliveries_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: notification_templates notification_templates_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_templates
    ADD CONSTRAINT notification_templates_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: occupancy occupancy_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.occupancy
    ADD CONSTRAINT occupancy_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.appointments(id) ON DELETE CASCADE;


--
-- Name: occupancy occupancy_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.occupancy
    ADD CONSTRAINT occupancy_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.locations(id) ON DELETE SET NULL;


--
-- Name: occupancy occupancy_staff_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.occupancy
    ADD CONSTRAINT occupancy_staff_profile_id_fkey FOREIGN KEY (staff_profile_id) REFERENCES public.staff_profiles(id) ON DELETE CASCADE;


--
-- Name: occupancy occupancy_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.occupancy
    ADD CONSTRAINT occupancy_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: outbox_events outbox_events_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.outbox_events
    ADD CONSTRAINT outbox_events_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: payments payments_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.appointments(id) ON DELETE SET NULL;


--
-- Name: payments payments_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE SET NULL;


--
-- Name: payments payments_currency_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_currency_fkey FOREIGN KEY (currency) REFERENCES public.currencies(code);


--
-- Name: payments payments_recorded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_recorded_by_fkey FOREIGN KEY (recorded_by) REFERENCES public.members(id);


--
-- Name: payments payments_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: payments payments_visit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_visit_id_fkey FOREIGN KEY (visit_id) REFERENCES public.visits(id) ON DELETE SET NULL;


--
-- Name: refunds refunds_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.refunds
    ADD CONSTRAINT refunds_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.members(id);


--
-- Name: refunds refunds_payment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.refunds
    ADD CONSTRAINT refunds_payment_id_fkey FOREIGN KEY (payment_id) REFERENCES public.payments(id) ON DELETE RESTRICT;


--
-- Name: refunds refunds_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.refunds
    ADD CONSTRAINT refunds_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: reporting_meta reporting_meta_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reporting_meta
    ADD CONSTRAINT reporting_meta_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: resource_occupancy resource_occupancy_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.resource_occupancy
    ADD CONSTRAINT resource_occupancy_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.appointments(id) ON DELETE CASCADE;


--
-- Name: resource_occupancy resource_occupancy_resource_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.resource_occupancy
    ADD CONSTRAINT resource_occupancy_resource_id_fkey FOREIGN KEY (resource_id) REFERENCES public.resources(id) ON DELETE RESTRICT;


--
-- Name: resource_occupancy resource_occupancy_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.resource_occupancy
    ADD CONSTRAINT resource_occupancy_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: resources resources_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.resources
    ADD CONSTRAINT resources_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.locations(id) ON DELETE CASCADE;


--
-- Name: resources resources_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.resources
    ADD CONSTRAINT resources_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: saved_payment_methods saved_payment_methods_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.saved_payment_methods
    ADD CONSTRAINT saved_payment_methods_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: saved_payment_methods saved_payment_methods_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.saved_payment_methods
    ADD CONSTRAINT saved_payment_methods_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: service_addons service_addons_addon_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.service_addons
    ADD CONSTRAINT service_addons_addon_id_fkey FOREIGN KEY (addon_id) REFERENCES public.addons(id) ON DELETE CASCADE;


--
-- Name: service_addons service_addons_service_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.service_addons
    ADD CONSTRAINT service_addons_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.services(id) ON DELETE CASCADE;


--
-- Name: service_categories service_categories_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.service_categories
    ADD CONSTRAINT service_categories_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: service_resources service_resources_resource_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.service_resources
    ADD CONSTRAINT service_resources_resource_id_fkey FOREIGN KEY (resource_id) REFERENCES public.resources(id) ON DELETE CASCADE;


--
-- Name: service_resources service_resources_service_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.service_resources
    ADD CONSTRAINT service_resources_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.services(id) ON DELETE CASCADE;


--
-- Name: services services_category_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.services
    ADD CONSTRAINT services_category_id_fkey FOREIGN KEY (category_id) REFERENCES public.service_categories(id) ON DELETE SET NULL;


--
-- Name: services services_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.services
    ADD CONSTRAINT services_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: slot_holds slot_holds_service_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.slot_holds
    ADD CONSTRAINT slot_holds_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.services(id) ON DELETE CASCADE;


--
-- Name: slot_holds slot_holds_staff_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.slot_holds
    ADD CONSTRAINT slot_holds_staff_profile_id_fkey FOREIGN KEY (staff_profile_id) REFERENCES public.staff_profiles(id) ON DELETE CASCADE;


--
-- Name: slot_holds slot_holds_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.slot_holds
    ADD CONSTRAINT slot_holds_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: staff_profiles staff_profiles_default_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_profiles
    ADD CONSTRAINT staff_profiles_default_location_id_fkey FOREIGN KEY (default_location_id) REFERENCES public.locations(id) ON DELETE SET NULL;


--
-- Name: staff_profiles staff_profiles_member_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_profiles
    ADD CONSTRAINT staff_profiles_member_id_fkey FOREIGN KEY (member_id) REFERENCES public.members(id) ON DELETE CASCADE;


--
-- Name: staff_profiles staff_profiles_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_profiles
    ADD CONSTRAINT staff_profiles_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: staff_services staff_services_service_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_services
    ADD CONSTRAINT staff_services_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.services(id) ON DELETE CASCADE;


--
-- Name: staff_services staff_services_staff_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_services
    ADD CONSTRAINT staff_services_staff_profile_id_fkey FOREIGN KEY (staff_profile_id) REFERENCES public.staff_profiles(id) ON DELETE CASCADE;


--
-- Name: staff_services staff_services_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_services
    ADD CONSTRAINT staff_services_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: sync_conflicts sync_conflicts_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sync_conflicts
    ADD CONSTRAINT sync_conflicts_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.appointments(id) ON DELETE CASCADE;


--
-- Name: sync_conflicts sync_conflicts_connection_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sync_conflicts
    ADD CONSTRAINT sync_conflicts_connection_id_fkey FOREIGN KEY (connection_id) REFERENCES public.calendar_connections(id) ON DELETE CASCADE;


--
-- Name: sync_conflicts sync_conflicts_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sync_conflicts
    ADD CONSTRAINT sync_conflicts_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: tax_rates tax_rates_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tax_rates
    ADD CONSTRAINT tax_rates_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: tenants tenants_currency_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tenants
    ADD CONSTRAINT tenants_currency_fkey FOREIGN KEY (currency) REFERENCES public.currencies(code);


--
-- Name: tenants tenants_timezone_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tenants
    ADD CONSTRAINT tenants_timezone_fkey FOREIGN KEY (timezone) REFERENCES public.time_zones(name);


--
-- Name: time_off time_off_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.time_off
    ADD CONSTRAINT time_off_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.members(id);


--
-- Name: time_off time_off_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.time_off
    ADD CONSTRAINT time_off_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.members(id);


--
-- Name: time_off time_off_staff_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.time_off
    ADD CONSTRAINT time_off_staff_profile_id_fkey FOREIGN KEY (staff_profile_id) REFERENCES public.staff_profiles(id) ON DELETE CASCADE;


--
-- Name: time_off time_off_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.time_off
    ADD CONSTRAINT time_off_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: visit_lines visit_lines_service_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.visit_lines
    ADD CONSTRAINT visit_lines_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.services(id) ON DELETE SET NULL;


--
-- Name: visit_lines visit_lines_staff_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.visit_lines
    ADD CONSTRAINT visit_lines_staff_profile_id_fkey FOREIGN KEY (staff_profile_id) REFERENCES public.staff_profiles(id) ON DELETE SET NULL;


--
-- Name: visit_lines visit_lines_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.visit_lines
    ADD CONSTRAINT visit_lines_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: visit_lines visit_lines_visit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.visit_lines
    ADD CONSTRAINT visit_lines_visit_id_fkey FOREIGN KEY (visit_id) REFERENCES public.visits(id) ON DELETE CASCADE;


--
-- Name: visits visits_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.visits
    ADD CONSTRAINT visits_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.appointments(id) ON DELETE SET NULL;


--
-- Name: visits visits_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.visits
    ADD CONSTRAINT visits_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE RESTRICT;


--
-- Name: visits visits_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.visits
    ADD CONSTRAINT visits_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.members(id);


--
-- Name: visits visits_currency_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.visits
    ADD CONSTRAINT visits_currency_fkey FOREIGN KEY (currency) REFERENCES public.currencies(code);


--
-- Name: visits visits_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.visits
    ADD CONSTRAINT visits_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.locations(id) ON DELETE SET NULL;


--
-- Name: visits visits_staff_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.visits
    ADD CONSTRAINT visits_staff_profile_id_fkey FOREIGN KEY (staff_profile_id) REFERENCES public.staff_profiles(id) ON DELETE SET NULL;


--
-- Name: visits visits_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.visits
    ADD CONSTRAINT visits_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


--
-- Name: addons; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.addons ENABLE ROW LEVEL SECURITY;

--
-- Name: addons addons_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY addons_insert ON public.addons FOR INSERT TO authenticated WITH CHECK (private.authz_can(tenant_id, 'service:write'::text));


--
-- Name: addons addons_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY addons_select ON public.addons FOR SELECT TO authenticated USING ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: addons addons_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY addons_update ON public.addons FOR UPDATE TO authenticated USING (private.authz_can(tenant_id, 'service:write'::text)) WITH CHECK (private.authz_can(tenant_id, 'service:write'::text));


--
-- Name: appointment_external_events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.appointment_external_events ENABLE ROW LEVEL SECURITY;

--
-- Name: appointment_external_events appointment_external_events_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY appointment_external_events_delete ON public.appointment_external_events FOR DELETE TO authenticated USING (private.authz_can(tenant_id, 'availability:write:all'::text));


--
-- Name: appointment_external_events appointment_external_events_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY appointment_external_events_insert ON public.appointment_external_events FOR INSERT TO authenticated WITH CHECK (private.authz_can(tenant_id, 'availability:write:all'::text));


--
-- Name: appointment_external_events appointment_external_events_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY appointment_external_events_select ON public.appointment_external_events FOR SELECT TO authenticated USING ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: appointment_external_events appointment_external_events_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY appointment_external_events_update ON public.appointment_external_events FOR UPDATE TO authenticated USING (private.authz_can(tenant_id, 'availability:write:all'::text)) WITH CHECK (private.authz_can(tenant_id, 'availability:write:all'::text));


--
-- Name: appointment_manage_tokens; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.appointment_manage_tokens ENABLE ROW LEVEL SECURITY;

--
-- Name: appointment_resources; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.appointment_resources ENABLE ROW LEVEL SECURITY;

--
-- Name: appointment_resources appointment_resources_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY appointment_resources_delete ON public.appointment_resources FOR DELETE TO authenticated USING (private.authz_can(tenant_id, 'appointment:write:all'::text));


--
-- Name: appointment_resources appointment_resources_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY appointment_resources_insert ON public.appointment_resources FOR INSERT TO authenticated WITH CHECK (private.authz_can(tenant_id, 'appointment:write:all'::text));


--
-- Name: appointment_resources appointment_resources_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY appointment_resources_select ON public.appointment_resources FOR SELECT TO authenticated USING ((private.authz_can(tenant_id, 'appointment:read:all'::text) OR (EXISTS ( SELECT 1
   FROM public.appointments a
  WHERE ((a.id = appointment_resources.appointment_id) AND ((a.staff_profile_id = private.authz_staff_profile_id(a.tenant_id)) OR (a.client_id = ANY (private.authz_client_ids(a.tenant_id)))))))));


--
-- Name: appointment_resources appointment_resources_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY appointment_resources_update ON public.appointment_resources FOR UPDATE TO authenticated USING (private.authz_can(tenant_id, 'appointment:write:all'::text)) WITH CHECK (private.authz_can(tenant_id, 'appointment:write:all'::text));


--
-- Name: appointments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.appointments ENABLE ROW LEVEL SECURITY;

--
-- Name: appointments appointments_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY appointments_insert ON public.appointments FOR INSERT TO authenticated WITH CHECK (private.authz_can(tenant_id, 'appointment:write:all'::text));


--
-- Name: appointments appointments_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY appointments_select ON public.appointments FOR SELECT TO authenticated USING ((private.authz_can(tenant_id, 'appointment:read:all'::text) OR ((staff_profile_id = private.authz_staff_profile_id(tenant_id)) AND private.authz_can(tenant_id, 'appointment:read:own'::text)) OR (client_id = ANY (private.authz_client_ids(tenant_id)))));


--
-- Name: appointments appointments_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY appointments_update ON public.appointments FOR UPDATE TO authenticated USING (private.authz_can(tenant_id, 'appointment:write:all'::text)) WITH CHECK (private.authz_can(tenant_id, 'appointment:write:all'::text));


--
-- Name: audit_log; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;

--
-- Name: audit_log audit_log_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY audit_log_insert ON public.audit_log FOR INSERT TO authenticated WITH CHECK (((tenant_id IS NULL) OR (tenant_id = ANY (private.authz_tenant_ids()))));


--
-- Name: audit_log audit_log_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY audit_log_select ON public.audit_log FOR SELECT TO authenticated USING ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: availability_overrides; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.availability_overrides ENABLE ROW LEVEL SECURITY;

--
-- Name: availability_overrides availability_overrides_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY availability_overrides_delete ON public.availability_overrides FOR DELETE TO authenticated USING (private.authz_can(tenant_id, 'availability:write:all'::text));


--
-- Name: availability_overrides availability_overrides_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY availability_overrides_insert ON public.availability_overrides FOR INSERT TO authenticated WITH CHECK (private.authz_can(tenant_id, 'availability:write:all'::text));


--
-- Name: availability_overrides availability_overrides_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY availability_overrides_select ON public.availability_overrides FOR SELECT TO authenticated USING ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: availability_overrides availability_overrides_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY availability_overrides_update ON public.availability_overrides FOR UPDATE TO authenticated USING (private.authz_can(tenant_id, 'availability:write:all'::text)) WITH CHECK (private.authz_can(tenant_id, 'availability:write:all'::text));


--
-- Name: availability_rules; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.availability_rules ENABLE ROW LEVEL SECURITY;

--
-- Name: availability_rules availability_rules_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY availability_rules_delete ON public.availability_rules FOR DELETE TO authenticated USING ((private.authz_can(tenant_id, 'availability:write:all'::text) OR ((staff_profile_id = private.authz_staff_profile_id(tenant_id)) AND private.authz_can(tenant_id, 'availability:write:own'::text))));


--
-- Name: availability_rules availability_rules_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY availability_rules_insert ON public.availability_rules FOR INSERT TO authenticated WITH CHECK ((private.authz_can(tenant_id, 'availability:write:all'::text) OR ((staff_profile_id = private.authz_staff_profile_id(tenant_id)) AND private.authz_can(tenant_id, 'availability:write:own'::text))));


--
-- Name: availability_rules availability_rules_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY availability_rules_select ON public.availability_rules FOR SELECT TO authenticated USING ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: availability_rules availability_rules_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY availability_rules_update ON public.availability_rules FOR UPDATE TO authenticated USING ((private.authz_can(tenant_id, 'availability:write:all'::text) OR (staff_profile_id = private.authz_staff_profile_id(tenant_id)))) WITH CHECK ((private.authz_can(tenant_id, 'availability:write:all'::text) OR ((staff_profile_id = private.authz_staff_profile_id(tenant_id)) AND private.authz_can(tenant_id, 'availability:write:own'::text))));


--
-- Name: booking_funnel_events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.booking_funnel_events ENABLE ROW LEVEL SECURITY;

--
-- Name: booking_funnel_events booking_funnel_events_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY booking_funnel_events_insert ON public.booking_funnel_events FOR INSERT TO authenticated WITH CHECK ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: booking_funnel_events booking_funnel_events_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY booking_funnel_events_select ON public.booking_funnel_events FOR SELECT TO authenticated USING ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: booking_payment_sessions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.booking_payment_sessions ENABLE ROW LEVEL SECURITY;

--
-- Name: calendar_blocks; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.calendar_blocks ENABLE ROW LEVEL SECURITY;

--
-- Name: calendar_blocks calendar_blocks_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY calendar_blocks_delete ON public.calendar_blocks FOR DELETE TO authenticated USING (private.authz_can(tenant_id, 'availability:write:own'::text));


--
-- Name: calendar_blocks calendar_blocks_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY calendar_blocks_insert ON public.calendar_blocks FOR INSERT TO authenticated WITH CHECK (private.authz_can(tenant_id, 'availability:write:own'::text));


--
-- Name: calendar_blocks calendar_blocks_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY calendar_blocks_select ON public.calendar_blocks FOR SELECT TO authenticated USING ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: calendar_blocks calendar_blocks_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY calendar_blocks_update ON public.calendar_blocks FOR UPDATE TO authenticated USING (private.authz_can(tenant_id, 'availability:write:own'::text)) WITH CHECK (private.authz_can(tenant_id, 'availability:write:own'::text));


--
-- Name: calendar_connections; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.calendar_connections ENABLE ROW LEVEL SECURITY;

--
-- Name: calendar_connections calendar_connections_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY calendar_connections_insert ON public.calendar_connections FOR INSERT TO authenticated WITH CHECK (private.authz_can(tenant_id, 'availability:write:all'::text));


--
-- Name: calendar_connections calendar_connections_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY calendar_connections_select ON public.calendar_connections FOR SELECT TO authenticated USING ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: calendar_connections calendar_connections_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY calendar_connections_update ON public.calendar_connections FOR UPDATE TO authenticated USING (private.authz_can(tenant_id, 'availability:write:all'::text)) WITH CHECK (private.authz_can(tenant_id, 'availability:write:all'::text));


--
-- Name: cancellation_policies; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.cancellation_policies ENABLE ROW LEVEL SECURITY;

--
-- Name: cancellation_policies cancellation_policies_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY cancellation_policies_insert ON public.cancellation_policies FOR INSERT TO authenticated WITH CHECK (private.authz_can(tenant_id, 'settings:write'::text));


--
-- Name: cancellation_policies cancellation_policies_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY cancellation_policies_select ON public.cancellation_policies FOR SELECT TO authenticated USING ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: class_attendees; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.class_attendees ENABLE ROW LEVEL SECURITY;

--
-- Name: class_attendees class_attendees_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY class_attendees_delete ON public.class_attendees FOR DELETE TO authenticated USING (private.authz_can(tenant_id, 'appointment:write:all'::text));


--
-- Name: class_attendees class_attendees_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY class_attendees_insert ON public.class_attendees FOR INSERT TO authenticated WITH CHECK (private.authz_can(tenant_id, 'appointment:write:all'::text));


--
-- Name: class_attendees class_attendees_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY class_attendees_select ON public.class_attendees FOR SELECT TO authenticated USING ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: class_attendees class_attendees_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY class_attendees_update ON public.class_attendees FOR UPDATE TO authenticated USING (private.authz_can(tenant_id, 'appointment:write:all'::text)) WITH CHECK (private.authz_can(tenant_id, 'appointment:write:all'::text));


--
-- Name: class_sessions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.class_sessions ENABLE ROW LEVEL SECURITY;

--
-- Name: class_sessions class_sessions_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY class_sessions_insert ON public.class_sessions FOR INSERT TO authenticated WITH CHECK (private.authz_can(tenant_id, 'appointment:write:all'::text));


--
-- Name: class_sessions class_sessions_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY class_sessions_select ON public.class_sessions FOR SELECT TO authenticated USING ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: class_sessions class_sessions_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY class_sessions_update ON public.class_sessions FOR UPDATE TO authenticated USING (private.authz_can(tenant_id, 'appointment:write:all'::text)) WITH CHECK (private.authz_can(tenant_id, 'appointment:write:all'::text));


--
-- Name: client_accounts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.client_accounts ENABLE ROW LEVEL SECURITY;

--
-- Name: client_accounts client_accounts_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY client_accounts_delete ON public.client_accounts FOR DELETE TO authenticated USING (private.authz_can(tenant_id, 'client:write'::text));


--
-- Name: client_accounts client_accounts_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY client_accounts_insert ON public.client_accounts FOR INSERT TO authenticated WITH CHECK (private.authz_can(tenant_id, 'client:write'::text));


--
-- Name: client_accounts client_accounts_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY client_accounts_select ON public.client_accounts FOR SELECT TO authenticated USING ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: client_accounts client_accounts_self_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY client_accounts_self_insert ON public.client_accounts FOR INSERT TO authenticated WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: client_accounts client_accounts_self_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY client_accounts_self_select ON public.client_accounts FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: client_accounts client_accounts_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY client_accounts_update ON public.client_accounts FOR UPDATE TO authenticated USING (private.authz_can(tenant_id, 'client:write'::text)) WITH CHECK (private.authz_can(tenant_id, 'client:write'::text));


--
-- Name: client_merge_log; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.client_merge_log ENABLE ROW LEVEL SECURITY;

--
-- Name: client_merge_log client_merge_log_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY client_merge_log_insert ON public.client_merge_log FOR INSERT TO authenticated WITH CHECK (private.authz_can(tenant_id, 'client:delete'::text));


--
-- Name: client_merge_log client_merge_log_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY client_merge_log_select ON public.client_merge_log FOR SELECT TO authenticated USING ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: client_merge_log client_merge_log_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY client_merge_log_update ON public.client_merge_log FOR UPDATE TO authenticated USING (private.authz_can(tenant_id, 'client:delete'::text)) WITH CHECK (private.authz_can(tenant_id, 'client:delete'::text));


--
-- Name: client_notes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.client_notes ENABLE ROW LEVEL SECURITY;

--
-- Name: client_notes client_notes_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY client_notes_delete ON public.client_notes FOR DELETE TO authenticated USING (private.authz_can(tenant_id, 'client:write'::text));


--
-- Name: client_notes client_notes_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY client_notes_insert ON public.client_notes FOR INSERT TO authenticated WITH CHECK (private.authz_can(tenant_id, 'client:write'::text));


--
-- Name: client_notes client_notes_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY client_notes_select ON public.client_notes FOR SELECT TO authenticated USING ((((visibility = 'client_visible'::text) AND (client_id = ANY (private.authz_client_ids(tenant_id)))) OR private.authz_can(tenant_id, 'client:read:all'::text) OR (private.authz_can(tenant_id, 'client:read:own'::text) AND (EXISTS ( SELECT 1
   FROM public.appointments a
  WHERE ((a.client_id = client_notes.client_id) AND (a.staff_profile_id = private.authz_staff_profile_id(client_notes.tenant_id)))
 LIMIT 1)))));


--
-- Name: client_notes client_notes_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY client_notes_update ON public.client_notes FOR UPDATE TO authenticated USING (private.authz_can(tenant_id, 'client:write'::text)) WITH CHECK (private.authz_can(tenant_id, 'client:write'::text));


--
-- Name: clients; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.clients ENABLE ROW LEVEL SECURITY;

--
-- Name: clients clients_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY clients_insert ON public.clients FOR INSERT TO authenticated WITH CHECK (private.authz_can(tenant_id, 'client:write'::text));


--
-- Name: clients clients_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY clients_select ON public.clients FOR SELECT TO authenticated USING ((private.authz_can(tenant_id, 'client:read:all'::text) OR (id = ANY (private.authz_client_ids(tenant_id))) OR (private.authz_can(tenant_id, 'client:read:own'::text) AND (EXISTS ( SELECT 1
   FROM public.appointments a
  WHERE ((a.client_id = clients.id) AND (a.staff_profile_id = private.authz_staff_profile_id(clients.tenant_id)))
 LIMIT 1)))));


--
-- Name: clients clients_self_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY clients_self_update ON public.clients FOR UPDATE TO authenticated USING ((id = ANY (private.authz_client_ids(tenant_id)))) WITH CHECK ((id = ANY (private.authz_client_ids(tenant_id))));


--
-- Name: clients clients_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY clients_update ON public.clients FOR UPDATE TO authenticated USING (private.authz_can(tenant_id, 'client:write'::text)) WITH CHECK (private.authz_can(tenant_id, 'client:write'::text));


--
-- Name: currencies; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.currencies ENABLE ROW LEVEL SECURITY;

--
-- Name: currencies currencies_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY currencies_select ON public.currencies FOR SELECT TO authenticated, anon USING (true);


--
-- Name: discount_codes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.discount_codes ENABLE ROW LEVEL SECURITY;

--
-- Name: discount_codes discount_codes_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY discount_codes_insert ON public.discount_codes FOR INSERT TO authenticated WITH CHECK (private.authz_can(tenant_id, 'service:write'::text));


--
-- Name: discount_codes discount_codes_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY discount_codes_select ON public.discount_codes FOR SELECT TO authenticated USING ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: discount_codes discount_codes_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY discount_codes_update ON public.discount_codes FOR UPDATE TO authenticated USING (private.authz_can(tenant_id, 'service:write'::text)) WITH CHECK (private.authz_can(tenant_id, 'service:write'::text));


--
-- Name: external_busy_blocks; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.external_busy_blocks ENABLE ROW LEVEL SECURITY;

--
-- Name: external_busy_blocks external_busy_blocks_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY external_busy_blocks_delete ON public.external_busy_blocks FOR DELETE TO authenticated USING (private.authz_can(tenant_id, 'availability:write:all'::text));


--
-- Name: external_busy_blocks external_busy_blocks_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY external_busy_blocks_insert ON public.external_busy_blocks FOR INSERT TO authenticated WITH CHECK (private.authz_can(tenant_id, 'availability:write:all'::text));


--
-- Name: external_busy_blocks external_busy_blocks_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY external_busy_blocks_select ON public.external_busy_blocks FOR SELECT TO authenticated USING ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: external_busy_blocks external_busy_blocks_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY external_busy_blocks_update ON public.external_busy_blocks FOR UPDATE TO authenticated USING (private.authz_can(tenant_id, 'availability:write:all'::text)) WITH CHECK (private.authz_can(tenant_id, 'availability:write:all'::text));


--
-- Name: form_fields; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.form_fields ENABLE ROW LEVEL SECURITY;

--
-- Name: form_fields form_fields_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY form_fields_delete ON public.form_fields FOR DELETE TO authenticated USING (private.authz_can(tenant_id, 'service:write'::text));


--
-- Name: form_fields form_fields_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY form_fields_insert ON public.form_fields FOR INSERT TO authenticated WITH CHECK (private.authz_can(tenant_id, 'service:write'::text));


--
-- Name: form_fields form_fields_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY form_fields_select ON public.form_fields FOR SELECT TO authenticated USING ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: form_fields form_fields_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY form_fields_update ON public.form_fields FOR UPDATE TO authenticated USING (private.authz_can(tenant_id, 'service:write'::text)) WITH CHECK (private.authz_can(tenant_id, 'service:write'::text));


--
-- Name: form_submissions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.form_submissions ENABLE ROW LEVEL SECURITY;

--
-- Name: form_submissions form_submissions_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY form_submissions_insert ON public.form_submissions FOR INSERT TO authenticated WITH CHECK (private.authz_can(tenant_id, 'client:write'::text));


--
-- Name: form_submissions form_submissions_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY form_submissions_select ON public.form_submissions FOR SELECT TO authenticated USING ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: form_submissions form_submissions_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY form_submissions_update ON public.form_submissions FOR UPDATE TO authenticated USING (private.authz_can(tenant_id, 'client:write'::text)) WITH CHECK (private.authz_can(tenant_id, 'client:write'::text));


--
-- Name: forms; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.forms ENABLE ROW LEVEL SECURITY;

--
-- Name: forms forms_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY forms_insert ON public.forms FOR INSERT TO authenticated WITH CHECK (private.authz_can(tenant_id, 'service:write'::text));


--
-- Name: forms forms_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY forms_select ON public.forms FOR SELECT TO authenticated USING ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: forms forms_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY forms_update ON public.forms FOR UPDATE TO authenticated USING (private.authz_can(tenant_id, 'service:write'::text)) WITH CHECK (private.authz_can(tenant_id, 'service:write'::text));


--
-- Name: invitations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.invitations ENABLE ROW LEVEL SECURITY;

--
-- Name: invitations invitations_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY invitations_insert ON public.invitations FOR INSERT TO authenticated WITH CHECK (private.authz_can(tenant_id, 'team:write'::text));


--
-- Name: invitations invitations_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY invitations_select ON public.invitations FOR SELECT TO authenticated USING ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: invitations invitations_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY invitations_update ON public.invitations FOR UPDATE TO authenticated USING (private.authz_can(tenant_id, 'team:write'::text)) WITH CHECK (private.authz_can(tenant_id, 'team:write'::text));


--
-- Name: invoice_sequences; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.invoice_sequences ENABLE ROW LEVEL SECURITY;

--
-- Name: invoice_sequences invoice_sequences_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY invoice_sequences_insert ON public.invoice_sequences FOR INSERT TO authenticated WITH CHECK (private.authz_can(tenant_id, 'sale:write:all'::text));


--
-- Name: invoice_sequences invoice_sequences_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY invoice_sequences_select ON public.invoice_sequences FOR SELECT TO authenticated USING ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: invoice_sequences invoice_sequences_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY invoice_sequences_update ON public.invoice_sequences FOR UPDATE TO authenticated USING (private.authz_can(tenant_id, 'sale:write:all'::text)) WITH CHECK (private.authz_can(tenant_id, 'sale:write:all'::text));


--
-- Name: invoices; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;

--
-- Name: invoices invoices_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY invoices_insert ON public.invoices FOR INSERT TO authenticated WITH CHECK (private.authz_can(tenant_id, 'sale:write:all'::text));


--
-- Name: invoices invoices_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY invoices_select ON public.invoices FOR SELECT TO authenticated USING ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: invoices invoices_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY invoices_update ON public.invoices FOR UPDATE TO authenticated USING (private.authz_can(tenant_id, 'sale:write:all'::text)) WITH CHECK (private.authz_can(tenant_id, 'sale:write:all'::text));


--
-- Name: jobs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.jobs ENABLE ROW LEVEL SECURITY;

--
-- Name: jobs jobs_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY jobs_insert ON public.jobs FOR INSERT TO authenticated WITH CHECK ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: jobs jobs_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY jobs_select ON public.jobs FOR SELECT TO authenticated USING ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: locations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.locations ENABLE ROW LEVEL SECURITY;

--
-- Name: locations locations_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY locations_delete ON public.locations FOR DELETE TO authenticated USING (private.authz_can(tenant_id, 'settings:write'::text));


--
-- Name: locations locations_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY locations_insert ON public.locations FOR INSERT TO authenticated WITH CHECK (private.authz_can(tenant_id, 'settings:write'::text));


--
-- Name: locations locations_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY locations_select ON public.locations FOR SELECT TO authenticated USING ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: locations locations_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY locations_update ON public.locations FOR UPDATE TO authenticated USING (private.authz_can(tenant_id, 'settings:write'::text)) WITH CHECK (private.authz_can(tenant_id, 'settings:write'::text));


--
-- Name: members; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.members ENABLE ROW LEVEL SECURITY;

--
-- Name: members members_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY members_insert ON public.members FOR INSERT TO authenticated WITH CHECK (private.authz_can(tenant_id, 'team:write'::text));


--
-- Name: members members_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY members_select ON public.members FOR SELECT TO authenticated USING ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: members members_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY members_update ON public.members FOR UPDATE TO authenticated USING (private.authz_can(tenant_id, 'team:write'::text)) WITH CHECK (private.authz_can(tenant_id, 'team:write'::text));


--
-- Name: notification_deliveries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.notification_deliveries ENABLE ROW LEVEL SECURITY;

--
-- Name: notification_deliveries notification_deliveries_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY notification_deliveries_insert ON public.notification_deliveries FOR INSERT TO authenticated WITH CHECK (private.authz_can(tenant_id, 'settings:write'::text));


--
-- Name: notification_deliveries notification_deliveries_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY notification_deliveries_select ON public.notification_deliveries FOR SELECT TO authenticated USING (private.authz_can(tenant_id, 'settings:read'::text));


--
-- Name: notification_templates; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.notification_templates ENABLE ROW LEVEL SECURITY;

--
-- Name: notification_templates notification_templates_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY notification_templates_insert ON public.notification_templates FOR INSERT TO authenticated WITH CHECK (private.authz_can(tenant_id, 'settings:write'::text));


--
-- Name: notification_templates notification_templates_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY notification_templates_select ON public.notification_templates FOR SELECT TO authenticated USING ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: notification_templates notification_templates_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY notification_templates_update ON public.notification_templates FOR UPDATE TO authenticated USING (private.authz_can(tenant_id, 'settings:write'::text)) WITH CHECK (private.authz_can(tenant_id, 'settings:write'::text));


--
-- Name: occupancy; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.occupancy ENABLE ROW LEVEL SECURITY;

--
-- Name: occupancy occupancy_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY occupancy_select ON public.occupancy FOR SELECT TO authenticated USING ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: outbox_events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.outbox_events ENABLE ROW LEVEL SECURITY;

--
-- Name: outbox_events outbox_events_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY outbox_events_insert ON public.outbox_events FOR INSERT TO authenticated WITH CHECK ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: outbox_events outbox_events_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY outbox_events_select ON public.outbox_events FOR SELECT TO authenticated USING ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: outbox_events outbox_events_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY outbox_events_update ON public.outbox_events FOR UPDATE TO authenticated USING ((tenant_id = ANY (private.authz_tenant_ids()))) WITH CHECK ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: payments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;

--
-- Name: payments payments_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY payments_insert ON public.payments FOR INSERT TO authenticated WITH CHECK (private.authz_can(tenant_id, 'sale:write:all'::text));


--
-- Name: payments payments_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY payments_select ON public.payments FOR SELECT TO authenticated USING ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: payments payments_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY payments_update ON public.payments FOR UPDATE TO authenticated USING (private.authz_can(tenant_id, 'sale:write:all'::text)) WITH CHECK (private.authz_can(tenant_id, 'sale:write:all'::text));


--
-- Name: refunds; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.refunds ENABLE ROW LEVEL SECURITY;

--
-- Name: refunds refunds_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY refunds_insert ON public.refunds FOR INSERT TO authenticated WITH CHECK (private.authz_can(tenant_id, 'sale:refund'::text));


--
-- Name: refunds refunds_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY refunds_select ON public.refunds FOR SELECT TO authenticated USING ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: refunds refunds_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY refunds_update ON public.refunds FOR UPDATE TO authenticated USING (private.authz_can(tenant_id, 'sale:refund'::text)) WITH CHECK (private.authz_can(tenant_id, 'sale:refund'::text));


--
-- Name: reporting_meta; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.reporting_meta ENABLE ROW LEVEL SECURITY;

--
-- Name: resource_occupancy; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.resource_occupancy ENABLE ROW LEVEL SECURITY;

--
-- Name: resource_occupancy resource_occupancy_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY resource_occupancy_select ON public.resource_occupancy FOR SELECT TO authenticated USING ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: resources; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.resources ENABLE ROW LEVEL SECURITY;

--
-- Name: resources resources_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY resources_insert ON public.resources FOR INSERT TO authenticated WITH CHECK (private.authz_can(tenant_id, 'service:write'::text));


--
-- Name: resources resources_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY resources_select ON public.resources FOR SELECT TO authenticated USING ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: resources resources_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY resources_update ON public.resources FOR UPDATE TO authenticated USING (private.authz_can(tenant_id, 'service:write'::text)) WITH CHECK (private.authz_can(tenant_id, 'service:write'::text));


--
-- Name: saved_payment_methods; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.saved_payment_methods ENABLE ROW LEVEL SECURITY;

--
-- Name: saved_payment_methods saved_payment_methods_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY saved_payment_methods_delete ON public.saved_payment_methods FOR DELETE TO authenticated USING (private.authz_can(tenant_id, 'sale:write:all'::text));


--
-- Name: saved_payment_methods saved_payment_methods_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY saved_payment_methods_insert ON public.saved_payment_methods FOR INSERT TO authenticated WITH CHECK (private.authz_can(tenant_id, 'sale:write:all'::text));


--
-- Name: saved_payment_methods saved_payment_methods_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY saved_payment_methods_select ON public.saved_payment_methods FOR SELECT TO authenticated USING ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: saved_payment_methods saved_payment_methods_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY saved_payment_methods_update ON public.saved_payment_methods FOR UPDATE TO authenticated USING (private.authz_can(tenant_id, 'sale:write:all'::text)) WITH CHECK (private.authz_can(tenant_id, 'sale:write:all'::text));


--
-- Name: service_addons; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.service_addons ENABLE ROW LEVEL SECURITY;

--
-- Name: service_addons service_addons_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY service_addons_delete ON public.service_addons FOR DELETE TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.services s
  WHERE ((s.id = service_addons.service_id) AND private.authz_can(s.tenant_id, 'service:write'::text)))));


--
-- Name: service_addons service_addons_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY service_addons_insert ON public.service_addons FOR INSERT TO authenticated WITH CHECK ((EXISTS ( SELECT 1
   FROM public.services s
  WHERE ((s.id = service_addons.service_id) AND private.authz_can(s.tenant_id, 'service:write'::text)))));


--
-- Name: service_addons service_addons_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY service_addons_select ON public.service_addons FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.services s
  WHERE ((s.id = service_addons.service_id) AND (s.tenant_id = ANY (private.authz_tenant_ids()))))));


--
-- Name: service_addons service_addons_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY service_addons_update ON public.service_addons FOR UPDATE TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.services s
  WHERE ((s.id = service_addons.service_id) AND private.authz_can(s.tenant_id, 'service:write'::text))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.services s
  WHERE ((s.id = service_addons.service_id) AND private.authz_can(s.tenant_id, 'service:write'::text)))));


--
-- Name: service_categories; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.service_categories ENABLE ROW LEVEL SECURITY;

--
-- Name: service_categories service_categories_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY service_categories_delete ON public.service_categories FOR DELETE TO authenticated USING (private.authz_can(tenant_id, 'service:write'::text));


--
-- Name: service_categories service_categories_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY service_categories_insert ON public.service_categories FOR INSERT TO authenticated WITH CHECK (private.authz_can(tenant_id, 'service:write'::text));


--
-- Name: service_categories service_categories_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY service_categories_select ON public.service_categories FOR SELECT TO authenticated USING ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: service_categories service_categories_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY service_categories_update ON public.service_categories FOR UPDATE TO authenticated USING (private.authz_can(tenant_id, 'service:write'::text)) WITH CHECK (private.authz_can(tenant_id, 'service:write'::text));


--
-- Name: service_resources; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.service_resources ENABLE ROW LEVEL SECURITY;

--
-- Name: service_resources service_resources_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY service_resources_delete ON public.service_resources FOR DELETE TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.services s
  WHERE ((s.id = service_resources.service_id) AND private.authz_can(s.tenant_id, 'service:write'::text)))));


--
-- Name: service_resources service_resources_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY service_resources_insert ON public.service_resources FOR INSERT TO authenticated WITH CHECK ((EXISTS ( SELECT 1
   FROM public.services s
  WHERE ((s.id = service_resources.service_id) AND private.authz_can(s.tenant_id, 'service:write'::text)))));


--
-- Name: service_resources service_resources_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY service_resources_select ON public.service_resources FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.services s
  WHERE ((s.id = service_resources.service_id) AND (s.tenant_id = ANY (private.authz_tenant_ids()))))));


--
-- Name: service_resources service_resources_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY service_resources_update ON public.service_resources FOR UPDATE TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.services s
  WHERE ((s.id = service_resources.service_id) AND private.authz_can(s.tenant_id, 'service:write'::text))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.services s
  WHERE ((s.id = service_resources.service_id) AND private.authz_can(s.tenant_id, 'service:write'::text)))));


--
-- Name: services; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.services ENABLE ROW LEVEL SECURITY;

--
-- Name: services services_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY services_insert ON public.services FOR INSERT TO authenticated WITH CHECK (private.authz_can(tenant_id, 'service:write'::text));


--
-- Name: services services_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY services_select ON public.services FOR SELECT TO authenticated USING ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: services services_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY services_update ON public.services FOR UPDATE TO authenticated USING (private.authz_can(tenant_id, 'service:write'::text)) WITH CHECK (private.authz_can(tenant_id, 'service:write'::text));


--
-- Name: slot_holds; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.slot_holds ENABLE ROW LEVEL SECURITY;

--
-- Name: slot_holds slot_holds_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY slot_holds_delete ON public.slot_holds FOR DELETE TO authenticated USING (private.authz_can(tenant_id, 'appointment:write:all'::text));


--
-- Name: slot_holds slot_holds_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY slot_holds_insert ON public.slot_holds FOR INSERT TO authenticated WITH CHECK (private.authz_can(tenant_id, 'appointment:write:all'::text));


--
-- Name: slot_holds slot_holds_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY slot_holds_select ON public.slot_holds FOR SELECT TO authenticated USING ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: slot_holds slot_holds_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY slot_holds_update ON public.slot_holds FOR UPDATE TO authenticated USING (private.authz_can(tenant_id, 'appointment:write:all'::text)) WITH CHECK (private.authz_can(tenant_id, 'appointment:write:all'::text));


--
-- Name: staff_profiles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff_profiles ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_profiles staff_profiles_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY staff_profiles_insert ON public.staff_profiles FOR INSERT TO authenticated WITH CHECK (private.authz_can(tenant_id, 'team:write'::text));


--
-- Name: staff_profiles staff_profiles_public_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY staff_profiles_public_select ON public.staff_profiles FOR SELECT TO anon USING ((is_bookable AND (EXISTS ( SELECT 1
   FROM public.tenants t
  WHERE ((t.id = staff_profiles.tenant_id) AND (t.deleted_at IS NULL))))));


--
-- Name: staff_profiles staff_profiles_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY staff_profiles_select ON public.staff_profiles FOR SELECT TO authenticated USING ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: staff_profiles staff_profiles_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY staff_profiles_update ON public.staff_profiles FOR UPDATE TO authenticated USING (private.authz_can(tenant_id, 'team:write'::text)) WITH CHECK (private.authz_can(tenant_id, 'team:write'::text));


--
-- Name: staff_services; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff_services ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_services staff_services_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY staff_services_delete ON public.staff_services FOR DELETE TO authenticated USING (private.authz_can(tenant_id, 'service:write'::text));


--
-- Name: staff_services staff_services_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY staff_services_insert ON public.staff_services FOR INSERT TO authenticated WITH CHECK (private.authz_can(tenant_id, 'service:write'::text));


--
-- Name: staff_services staff_services_public_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY staff_services_public_select ON public.staff_services FOR SELECT TO anon USING (is_available);


--
-- Name: staff_services staff_services_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY staff_services_select ON public.staff_services FOR SELECT TO authenticated USING ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: staff_services staff_services_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY staff_services_update ON public.staff_services FOR UPDATE TO authenticated USING (private.authz_can(tenant_id, 'service:write'::text)) WITH CHECK (private.authz_can(tenant_id, 'service:write'::text));


--
-- Name: stripe_events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.stripe_events ENABLE ROW LEVEL SECURITY;

--
-- Name: sync_conflicts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.sync_conflicts ENABLE ROW LEVEL SECURITY;

--
-- Name: sync_conflicts sync_conflicts_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY sync_conflicts_insert ON public.sync_conflicts FOR INSERT TO authenticated WITH CHECK (private.authz_can(tenant_id, 'availability:write:all'::text));


--
-- Name: sync_conflicts sync_conflicts_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY sync_conflicts_select ON public.sync_conflicts FOR SELECT TO authenticated USING ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: sync_conflicts sync_conflicts_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY sync_conflicts_update ON public.sync_conflicts FOR UPDATE TO authenticated USING (private.authz_can(tenant_id, 'availability:write:all'::text)) WITH CHECK (private.authz_can(tenant_id, 'availability:write:all'::text));


--
-- Name: tax_rates; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.tax_rates ENABLE ROW LEVEL SECURITY;

--
-- Name: tax_rates tax_rates_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tax_rates_insert ON public.tax_rates FOR INSERT TO authenticated WITH CHECK (private.authz_can(tenant_id, 'service:write'::text));


--
-- Name: tax_rates tax_rates_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tax_rates_select ON public.tax_rates FOR SELECT TO authenticated USING ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: tax_rates tax_rates_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tax_rates_update ON public.tax_rates FOR UPDATE TO authenticated USING (private.authz_can(tenant_id, 'service:write'::text)) WITH CHECK (private.authz_can(tenant_id, 'service:write'::text));


--
-- Name: tenants; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.tenants ENABLE ROW LEVEL SECURITY;

--
-- Name: tenants tenants_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenants_select ON public.tenants FOR SELECT TO authenticated USING ((id = ANY (private.authz_tenant_ids())));


--
-- Name: tenants tenants_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenants_update ON public.tenants FOR UPDATE TO authenticated USING (private.authz_can(id, 'settings:write'::text)) WITH CHECK (private.authz_can(id, 'settings:write'::text));


--
-- Name: time_off; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.time_off ENABLE ROW LEVEL SECURITY;

--
-- Name: time_off time_off_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY time_off_delete ON public.time_off FOR DELETE TO authenticated USING (private.authz_can(tenant_id, 'availability:write:all'::text));


--
-- Name: time_off time_off_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY time_off_insert ON public.time_off FOR INSERT TO authenticated WITH CHECK (private.authz_can(tenant_id, 'availability:write:all'::text));


--
-- Name: time_off time_off_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY time_off_select ON public.time_off FOR SELECT TO authenticated USING ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: time_off time_off_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY time_off_update ON public.time_off FOR UPDATE TO authenticated USING (private.authz_can(tenant_id, 'availability:write:all'::text)) WITH CHECK (private.authz_can(tenant_id, 'availability:write:all'::text));


--
-- Name: time_zones; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.time_zones ENABLE ROW LEVEL SECURITY;

--
-- Name: time_zones time_zones_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY time_zones_select ON public.time_zones FOR SELECT TO authenticated, anon USING (true);


--
-- Name: visit_lines; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.visit_lines ENABLE ROW LEVEL SECURITY;

--
-- Name: visit_lines visit_lines_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY visit_lines_insert ON public.visit_lines FOR INSERT TO authenticated WITH CHECK (private.authz_can(tenant_id, 'sale:write:all'::text));


--
-- Name: visit_lines visit_lines_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY visit_lines_select ON public.visit_lines FOR SELECT TO authenticated USING ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: visit_lines visit_lines_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY visit_lines_update ON public.visit_lines FOR UPDATE TO authenticated USING (private.authz_can(tenant_id, 'sale:write:all'::text)) WITH CHECK (private.authz_can(tenant_id, 'sale:write:all'::text));


--
-- Name: visits; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.visits ENABLE ROW LEVEL SECURITY;

--
-- Name: visits visits_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY visits_insert ON public.visits FOR INSERT TO authenticated WITH CHECK (private.authz_can(tenant_id, 'sale:write:all'::text));


--
-- Name: visits visits_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY visits_select ON public.visits FOR SELECT TO authenticated USING ((tenant_id = ANY (private.authz_tenant_ids())));


--
-- Name: visits visits_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY visits_update ON public.visits FOR UPDATE TO authenticated USING (private.authz_can(tenant_id, 'sale:write:all'::text)) WITH CHECK (private.authz_can(tenant_id, 'sale:write:all'::text));


--
-- PostgreSQL database dump complete
--

\unrestrict fpJpz8EsGbLaJlwkVU4gZA7CUMdS4XPWhmqJEOdyO0cbv2wsuWRTk0zioWd9vff

