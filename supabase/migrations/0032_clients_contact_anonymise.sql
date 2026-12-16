-- =============================================================================
-- Bookwise · 0032 clients contact check amendment (Phase 7)
--
-- 0024's ck_clients__contact (email OR phone required) makes anonymise /
-- merge-loser updates impossible: nulling contact fields violates it
-- (23514, flagged in F2 report). Anonymised rows are the one legitimate
-- both-null state (blueprint: contact gone, history retained).
-- =============================================================================

alter table public.clients
  drop constraint ck_clients__contact,
  add constraint ck_clients__contact check (
    anonymised_at is not null or email is not null or phone is not null
  );
