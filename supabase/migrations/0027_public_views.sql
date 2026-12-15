-- =============================================================================
-- Bookwise · 0027 public booking views
--
-- Blueprint label: 0019 Views (renumbered 0027, see plan Ruling 1 — repo
-- 0019+ labels collide with the Phase 1-renumbered sequence). This is the
-- public-booking slice of blueprint 0019 only: client_stats (03 lines
-- 877-888) references public.visits, which does not exist yet, and lands
-- with the reporting/visits phase.
--
-- Verbatim sources: 03-schema-features.sql lines 859-873 (tenants_public,
-- public_services — exact columns and exclusions, security_invoker=true);
-- 04-rls-policies.sql §4.5 grants / alter-view lines (lines 528-531).
--
-- Adaptation A1 (blueprint bug, corrected as in 0003 A3/A4): 04 lines
-- 533-536 create ROW LEVEL SECURITY policies ON the views
-- (tenants_public_read, public_services_read). Postgres policies are
-- defined on tables — CREATE POLICY on a view is rejected — and access
-- control for a security_invoker view flows through grants + policies on
-- the underlying tables. The two CREATE POLICY statements are therefore
-- omitted here; the grants and alter-view statements are verbatim. See
-- the M1 report: anon direct reads through these views additionally need
-- base-table grants/policies, which Phase 5 booking does not use (reads
-- go through the privileged/withTenant server paths, plan Global
-- Constraints) — recorded there as a risk, not silently widened here.
-- =============================================================================

-- The public projection of a tenant. Guests never read `tenants` directly.
-- (03-schema-features.sql lines 859-865, verbatim.)
create view public.tenants_public
  with (security_invoker = true) as
select id, slug, name, timezone, currency, locale, logo_url, cover_url,
       brand_color, display_font, phone, email, website, about,
       slot_granularity_minutes, show_unavailable_slots
from public.tenants
where deleted_at is null;

-- A booking page's service list.
-- (03-schema-features.sql lines 868-873, verbatim. Excludes everything
-- non-public by construction: visibility/link/hidden services, archived
-- services, buffers, deposit terms and prices beyond price_minor are
-- not projected.)
create view public.public_services
  with (security_invoker = true) as
select s.id, s.tenant_id, s.category_id, s.name, s.slug, s.description, s.image_url,
       s.duration_minutes, s.price_minor, s.kind, s.capacity, s.position
from public.services s
where s.archived_at is null and s.visibility = 'public';

-- (04-rls-policies.sql lines 528-531, verbatim.)
grant select on public.tenants_public, public.public_services to anon, authenticated;

alter view public.tenants_public   set (security_invoker = true);
alter view public.public_services  set (security_invoker = true);

-- Self-check (04 §5, verbatim as in 0003/0005): views are relkind 'v', so
-- this still asserts every public TABLE created so far carries RLS.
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
