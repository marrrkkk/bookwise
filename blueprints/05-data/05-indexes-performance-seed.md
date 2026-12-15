# Indexes, Query Plans and Seed Data

**Status:** Normative · **Owner:** `05-data`

---

## 1. The index plan

Every index below exists because a named query needs it. An index with no query is deleted; a query in a
request path without an index is a defect caught by the seq-scan test (§5).

### 1.1 The availability query (the critical path)

| Index | Definition | Serves |
|---|---|---|
| `idx_appointments__staff_range` | GiST `(staff_profile_id, tstzrange(occupied_start_at, occupied_end_at, '[)'))` WHERE status in (pending, confirmed, in_progress) | Busy-set lookup for one staff member over a date range |
| `idx_calendar_blocks__staff_range` | GiST `(staff_profile_id, tstzrange(start_at, end_at, '[)'))` | Busy-set |
| `idx_external_busy_blocks__staff_range` | GiST `(staff_profile_id, interval)` WHERE suppression = false | Busy-set |
| `idx_slot_holds__staff_range` | GiST `(staff_profile_id, occupancy)` | Busy-set |
| `idx_time_off__staff_range` | GiST `(staff_profile_id, tstzrange(start_at, end_at, '[)'))` WHERE status = 'approved' | Closed-set |
| `idx_availability_rules__staff` | btree `(staff_profile_id, weekday, start_time)` | Closed-set |
| `uq_availability_overrides__staff_date` | btree `(staff_profile_id, on_date)` | Closed-set |
| `idx_appointment_resources__resource_range` | GiST `(resource_id, occupancy)` | Resource busy-set |
| `idx_class_sessions__service_start` | btree `(service_id, start_at)` | Session lookup |

**Why GiST for every busy source.** A range index is what makes "does anything overlap
`[start, end)`" an index scan rather than a table scan. With `btree_gist` also installed, the same
index shape is what the exclusion constraints use, so the constraint and the query share the
structure.

### 1.2 The calendar query

```sql
-- One week, all staff, one location.
select a.*
from public.appointments a
where a.tenant_id = $1
  and a.location_id = $2
  and a.start_at >= $3 and a.start_at < $4
  and a.status <> 'rescheduled'
  and ($5::uuid[] is null or a.staff_profile_id = any($5));
```
Served by `idx_appointments__tenant_start`. A covering variant with
`include (staff_profile_id, service_id, client_id, status, end_at, occupied_start_at, occupied_end_at)`
is added in Phase 6 if the plan shows heap fetches dominating.

### 1.3 Lists and search

| Query | Index |
|---|---|
| Client list, default sort by created | `idx_clients__tenant_created` |
| Client search by name (trigram) | `idx_clients__tenant_name` (GIN, trigram on the concatenated name) |
| Client dedupe on email / phone | `uq_clients__tenant_email`, `uq_clients__tenant_phone` |
| Visits by date | `idx_visits__tenant_date` |
| Visits by staff (commission report) | `idx_visits__staff` |
| Payments by date | `idx_payments__tenant_created` |
| Payments by payout (reconciliation) | `idx_payments__payout` |
| RLS filter on member identity | `idx_members__user` |
| RLS filter on client identity | `idx_client_accounts__user` |
| Audit by entity | `idx_audit_log__entity` |

### 1.4 Operational

| Query | Index |
|---|---|
| Job dispatch | `idx_jobs__ready` (partial, `state='queued'`) |
| Stuck-job recovery | `idx_jobs__stuck` (partial, `state='running'`) |
| Outbox dispatch | `idx_outbox_events__pending` |
| Hold expiry | `idx_slot_holds__expiry` |
| Notification dedupe | `uq_notification_deliveries__dedupe` |
| Webhook delivery log | `idx_webhook_deliveries__endpoint_created` |

### 1.5 Indexes that were deliberately *not* created

| Not created | Why |
|---|---|
| `services(name)` full text | Service lists are tiny (≤ 50 rows); a scan is faster |
| `clients(created_at)` standalone | Covered by the composite with `tenant_id` |
| `appointments(status)` standalone | Every query also filters tenant; the composite covers it |
| Any index on `outbox_events.dispatched_at` alone | Partial index on `where dispatched_at is null` is strictly better |
| `jobs(kind)` | The dispatch query orders by `run_at`; a kind filter is an ops query and can scan |

---

## 2. The availability query

One statement. It produces, per staff member per date: the closed intervals, the busy intervals, and the
date boundary.

```sql
with params as (
  select $1::uuid   as tenant_id,
         $2::uuid   as location_id,
         $3::uuid[] as staff_ids,
         $4::date   as date_from,
         $5::date   as date_to,
         $6::text   as location_tz
),
days as (
  select d::date as on_date
  from params, generate_series(params.date_from, params.date_to, interval '1 day') d
),
staff as (
  select sp.id as staff_profile_id, sp.tenant_id
  from public.staff_profiles sp, params p
  where sp.tenant_id = p.tenant_id
    and sp.is_bookable
    and (p.staff_ids is null or sp.id = any(p.staff_ids))
),
-- 1 · weekly rules, materialised to instants in the LOCATION's zone
rules as (
  select s.staff_profile_id, d.on_date,
         (d.on_date + r.start_time) at time zone p.location_tz as start_at,
         (d.on_date + r.end_time)   at time zone p.location_tz as end_at
  from staff s
  cross join days d
  join params p on true
  join public.availability_rules r
    on r.staff_profile_id = s.staff_profile_id
   and r.weekday = extract(dow from d.on_date)
),
-- 2 · overrides replace the day
overrides as (
  select o.staff_profile_id, o.on_date, o.kind, o.blocks
  from public.availability_overrides o
  join staff s on s.staff_profile_id = o.staff_profile_id
  join days d on d.on_date = o.on_date
),
-- 3 · busy: appointments
busy_appointments as (
  select a.staff_profile_id,
         tstzrange(a.occupied_start_at, a.occupied_end_at, '[)') as busy
  from public.appointments a
  join params p on p.tenant_id = a.tenant_id
  where a.status in ('pending','confirmed','in_progress')
    and a.occupied_start_at < (p.date_to + 2)::timestamptz
    and a.occupied_end_at   > (p.date_from)::timestamptz
),
-- 4 · busy: class sessions (the session occupies the staff member once)
busy_sessions as (
  select cs.staff_profile_id,
         tstzrange(cs.start_at, cs.end_at, '[)') as busy
  from public.class_sessions cs
  join params p on p.tenant_id = cs.tenant_id
  where cs.status in ('pending','confirmed','in_progress')
),
busy_blocks as (
  select b.staff_profile_id, tstzrange(b.start_at, b.end_at, '[)') as busy
  from public.calendar_blocks b join params p on p.tenant_id = b.tenant_id
),
busy_external as (
  select e.staff_profile_id, e.interval as busy
  from public.external_busy_blocks e join params p on p.tenant_id = e.tenant_id
  where not e.suppression
),
busy_holds as (
  select h.staff_profile_id, h.occupancy as busy
  from public.slot_holds h join params p on p.tenant_id = h.tenant_id
  where h.expires_at > now()
    and h.session_key <> $7
),
busy as (
  select * from busy_appointments
  union all select * from busy_sessions
  union all select * from busy_blocks
  union all select * from busy_external
  union all select * from busy_holds
),
-- 5 · closed: time off, subtracted from the rules in application code
closed as (
  select t.staff_profile_id, tstzrange(t.start_at, t.end_at, '[)') as off
  from public.time_off t join params p on p.tenant_id = t.tenant_id
  where t.status = 'approved'
)
select s.staff_profile_id,
       d.on_date,
       coalesce(jsonb_agg(distinct jsonb_build_object(
         'start', r.start_at, 'end', r.end_at) ) filter (where r.start_at is not null), '[]')  as rules,
       coalesce(jsonb_agg(distinct jsonb_build_object(
         'start', b.busy_start, 'end', b.busy_end)) filter (where b.busy_start is not null), '[]') as busy,
       coalesce(jsonb_agg(distinct jsonb_build_object(
         'start', c.off_start, 'end', c.off_end)) filter (where c.off_start is not null), '[]')  as time_off,
       (select jsonb_build_object('kind', o.kind, 'blocks', o.blocks)
          from overrides o
         where o.staff_profile_id = s.staff_profile_id and o.on_date = d.on_date)             as override
from staff s
cross join days d
left join rules r on r.staff_profile_id = s.staff_profile_id and r.on_date = d.on_date
left join lateral (
  select lower(busy) as busy_start, upper(busy) as busy_end
  from busy
  where busy.staff_profile_id = s.staff_profile_id
    and busy && tstzrange(d.on_date::timestamptz, (d.on_date + 1)::timestamptz, '[)')
) b on true
left join lateral (
  select lower(closed.off) as off_start, upper(closed.off) as off_end
  from closed
  where closed.staff_profile_id = s.staff_profile_id
) c on true
group by s.staff_profile_id, d.on_date
order by s.staff_profile_id, d.on_date;
```

**Notes on this query**

1. Rules are materialised with `at time zone <location_tz>` — the wall-clock-first rule from
   `04-architecture/05-scheduling-engine.md` §2.2. This is why the location's zone is a parameter and the
   tenant's zone is not used here.
2. `busy` is a `UNION ALL` of five partial sources; each source is index-backed, so the union is cheap.
3. The result is one row per (staff, date) with three small JSON arrays. Application code (S4/S5 of the
   algorithm) does the generation. **No per-slot query.**
4. The date range is capped at 60 days by the route's validation; a wider range is rejected with 400.

Expected plan: `Nested Loop` over staff × days, with GiST index scans inside the laterals. On 12 staff ×
14 days with ~2,000 busy rows, 60–150 ms.

---

## 3. Materialised views for reporting

```sql
create materialized view public.mv_visits_daily as
select v.tenant_id,
       v.location_id,
       v.staff_profile_id,
       (v.finalised_at at time zone t.timezone)::date as on_date,
       count(*)                                        as visits,
       sum(v.subtotal_minor)                           as subtotal_minor,
       sum(v.discount_minor)                           as discount_minor,
       sum(v.tax_minor)                                as tax_minor,
       sum(v.tip_minor)                                as tip_minor,
       sum(v.total_minor)                              as total_minor,
       count(distinct v.client_id)                     as clients
from public.visits v
join public.tenants t on t.id = v.tenant_id
where v.status in ('finalised','partially_refunded','refunded')
group by 1,2,3,4;

create unique index uq_mv_visits_daily on public.mv_visits_daily
  (tenant_id, coalesce(location_id,'00000000-0000-0000-0000-000000000000'::uuid),
   coalesce(staff_profile_id,'00000000-0000-0000-0000-000000000000'::uuid), on_date);

create materialized view public.mv_occupancy_daily as
select a.tenant_id,
       a.staff_profile_id,
       (a.start_at at time zone t.timezone)::date          as on_date,
       count(*)                                            as appointments,
       sum(a.duration_minutes)                             as booked_minutes,
       count(*) filter (where a.status = 'no_show')        as no_shows,
       count(*) filter (where a.status = 'cancelled')      as cancellations
from public.appointments a
join public.tenants t on t.id = a.tenant_id
group by 1,2,3;

create unique index uq_mv_occupancy_daily on public.mv_occupancy_daily
  (tenant_id, staff_profile_id, on_date);
```

Refreshed `concurrently` every 5 minutes by the `reports.refresh` job. The dashboard's "today" figure is
computed live (small query, indexed by `idx_visits__finalised`), so the view's 5-minute lag never shows a
wrong number for the day in progress — the view is used for periods that ended before today.

---

## 4. Capacity of the design

| Table | Rows after 1 year at the design point (2,000 tenants, 5,000 appts/month each) | Indexes that matter |
|---|---|---|
| `appointments` | ~120 M | `idx_appointments__staff_range`, `idx_appointments__tenant_start` |
| `visits` | ~100 M | `idx_visits__tenant_date`, `idx_visits__finalised` |
| `payments` | ~120 M | `idx_payments__tenant_created`, `uq_payments__intent` |
| `notification_deliveries` | ~400 M | `uq_notification_deliveries__dedupe` |
| `audit_log` | ~50 M | `idx_audit_log__tenant_created` |

At 120 M appointments, `appointments` is declared partitioned by `start_at` (yearly) with the partition key
included in the primary key. The migration that does this is written but **not applied** until a monitoring
alert fires at 80 M rows — because declaring a partition early costs complexity for no benefit.

`notification_deliveries` and `webhook_deliveries` are pruned by a job (90 / 30 days), so they plateau.

---

## 5. The seq-scan test

A CI test that, for each query in a declared list, runs `SET enable_seqscan = off` and asserts the plan
uses an index. It catches the case where a test with 100 rows never reveals a missing index.

```ts
// tests/db/index-usage.test.ts
const CRITICAL_QUERIES = [
  { name: 'availability', sql: availabilitySql, mustUse: ['idx_appointments__staff_range',
                                                            'idx_calendar_blocks__staff_range'] },
  { name: 'calendar-week', sql: calendarSql, mustUse: ['idx_appointments__tenant_start'] },
  { name: 'client-search', sql: clientSearchSql, mustUse: ['idx_clients__tenant_name'] },
  …
];
```

---

## 6. Seed data (development and E2E)

`scripts/seed.ts` creates a deterministic dataset with a fixed seed. Its shape exists to surface bugs:

| Tenant | Zone | Why it exists |
|---|---|---|
| **Acme Barbers** | `America/New_York` | The DST tenant: appointments on both transition dates, a 03:30 slot attempted on spring-forward |
| **Serene Studio** | `Asia/Manila` | No DST; two locations in different zones to test location-vs-tenant zones |
| **Northside Clinic** | `Europe/London` | Rooms as required resources; two staff sharing one room; intake forms with sensitive fields |

| Fixture | Contents |
|---|---|
| Staff | 4 per tenant, one on holiday, one with a lunch block, one with an external calendar |
| Services | 6 per tenant: one 15 min, one 45 min with buffers, one 2 h, one class with capacity 8, one hidden, one link-only |
| Clients | 60 per tenant, including three edge cases: a 60-character name, an emoji name, a client with 4 no-shows |
| Appointments | 120 across past/present/future, all statuses, one class session with 6 attendees |
| Payments | 40 visits with mixed methods, 3 refunds, 1 package with 2 redemptions, 1 gift card partly used |
| Policies | Two versions of the cancellation policy, with appointments bound to each |
| Notifications | Delivery log with one `bounced`, one `skipped_late`, one `suppressed` |

The E2E suite depends on these exact fixtures by name, so seeding is idempotent and resettable:

```
npm run db:reset && npm run db:seed
```

---

## 7. Migration safety checklist (used for every migration)

| Check | Why |
|---|---|
| Applied to a scratch database and to a copy of staging | A migration that only works on an empty DB is not tested |
| Runs in under 5 s on staging, or is split | A long lock is an outage |
| `NOT VALID` for new constraints on large tables, then `VALIDATE` separately | Avoids a full-table lock |
| `create index concurrently` for any index on a serving table | — |
| No `DROP COLUMN` in the same release as the code that stops using it | Two releases: stop writing, then drop |
| A rollback note (forward-fix steps) in the PR description | There is no down migration, so the fix must be known in advance |
| RLS enabled in the same migration as the table | A table without policies is a leak |
