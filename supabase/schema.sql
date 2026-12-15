--
-- PostgreSQL database dump
--

\restrict uJVQUzHdb1thrmvbMawBvwB4kfIuOQ1bLG27KE48gciKD0KucLe3uc5hUbQ9LRG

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
-- Name: deposit_mode; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.deposit_mode AS ENUM (
    'none',
    'fixed',
    'percent',
    'full'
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
-- Name: tg_touch_updated_at(); Type: FUNCTION; Schema: private; Owner: -
--

CREATE FUNCTION private.tg_touch_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  new.updated_at := now();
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
-- Name: time_zones; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.time_zones (
    name text NOT NULL,
    utc_offset_now interval,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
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
-- Name: cancellation_policies cancellation_policies_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cancellation_policies
    ADD CONSTRAINT cancellation_policies_pkey PRIMARY KEY (id);


--
-- Name: currencies currencies_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.currencies
    ADD CONSTRAINT currencies_pkey PRIMARY KEY (code);


--
-- Name: invitations invitations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invitations
    ADD CONSTRAINT invitations_pkey PRIMARY KEY (id);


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
-- Name: resources resources_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.resources
    ADD CONSTRAINT resources_pkey PRIMARY KEY (id);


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
-- Name: tenants tenants_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tenants
    ADD CONSTRAINT tenants_pkey PRIMARY KEY (id);


--
-- Name: time_zones time_zones_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.time_zones
    ADD CONSTRAINT time_zones_pkey PRIMARY KEY (name);


--
-- Name: idx_addons__tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_addons__tenant ON public.addons USING btree (tenant_id) WHERE (archived_at IS NULL);


--
-- Name: idx_cancellation_policies__tenant_effective; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_cancellation_policies__tenant_effective ON public.cancellation_policies USING btree (tenant_id, effective_from DESC);


--
-- Name: idx_invitations__tenant_email; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_invitations__tenant_email ON public.invitations USING btree (tenant_id, email);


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
-- Name: idx_resources__tenant_location; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_resources__tenant_location ON public.resources USING btree (tenant_id, location_id) WHERE (archived_at IS NULL);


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
-- Name: idx_staff_profiles__tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_staff_profiles__tenant ON public.staff_profiles USING btree (tenant_id, "position");


--
-- Name: idx_staff_services__service; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_staff_services__service ON public.staff_services USING btree (service_id) WHERE is_available;


--
-- Name: uq_cancellation_policies__tenant_version; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_cancellation_policies__tenant_version ON public.cancellation_policies USING btree (tenant_id, version);


--
-- Name: uq_invitations__pending_email; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_invitations__pending_email ON public.invitations USING btree (tenant_id, email) WHERE (accepted_at IS NULL);


--
-- Name: uq_invitations__token; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_invitations__token ON public.invitations USING btree (token_hash);


--
-- Name: uq_members__tenant_email; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_members__tenant_email ON public.members USING btree (tenant_id, email);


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
-- Name: tenants tg_tenants__touch_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tg_tenants__touch_updated_at BEFORE UPDATE ON public.tenants FOR EACH ROW EXECUTE FUNCTION private.tg_touch_updated_at();


--
-- Name: time_zones tg_time_zones__touch_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tg_time_zones__touch_updated_at BEFORE UPDATE ON public.time_zones FOR EACH ROW EXECUTE FUNCTION private.tg_touch_updated_at();


--
-- Name: addons addons_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.addons
    ADD CONSTRAINT addons_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE;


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
-- Name: currencies; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.currencies ENABLE ROW LEVEL SECURITY;

--
-- Name: currencies currencies_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY currencies_select ON public.currencies FOR SELECT TO authenticated, anon USING (true);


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
-- Name: time_zones; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.time_zones ENABLE ROW LEVEL SECURITY;

--
-- Name: time_zones time_zones_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY time_zones_select ON public.time_zones FOR SELECT TO authenticated, anon USING (true);


--
-- PostgreSQL database dump complete
--

\unrestrict uJVQUzHdb1thrmvbMawBvwB4kfIuOQ1bLG27KE48gciKD0KucLe3uc5hUbQ9LRG

