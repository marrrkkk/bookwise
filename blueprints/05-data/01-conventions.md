# Database Conventions

**Status:** Normative · **Owner:** `05-data`

---

## 1. Naming

| Object | Convention | Example |
|---|---|---|
| Table | `snake_case`, **plural** | `appointments`, `class_attendees` |
| Column | `snake_case`, singular, no table prefix | `appointments.start_at`, not `appointments.appointment_start_at` |
| PK | `id` | `id uuid` |
| FK | `<singular>_id` | `staff_profile_id`, `client_id` |
| Boolean | `is_*` / `has_*` / past participle | `is_public`, `has_intake_form`, `archived_at is null` |
| Timestamp (instant) | `*_at`, type `timestamptz` | `created_at`, `start_at` |
| Date only | `*_date`, type `date` | `birth_date` |
| Duration | `*_minutes`, type `int` | `duration_minutes` |
| Money | `*_minor`, type `bigint` | `price_minor`, `total_minor` |
| Rate | `*_bps`, type `int` (basis points) | `tax_rate_bps` |
| Interval (range) | `*_range` or a pair `*_start_at` / `*_end_at` | `occupied_start_at`/`occupied_end_at` |
| Enum | a Postgres `enum` type named `<table>_<column>` | `appointments_status` |
| Index | `idx_<table>__<cols>` | `idx_appointments__tenant_start` |
| Unique index | `uq_<table>__<cols>` | `uq_tenants__slug` |
| Exclusion constraint | `<table>_<subject>_no_overlap` | `occupancy_staff_no_overlap` |
| Check constraint | `ck_<table>__<rule>` | `ck_services__duration_positive` |
| Trigger function | `tg_<table>_<action>` | `tg_appointments_touch_updated_at` |
| Migration | `NNNN_<verb>_<subject>.sql` | `0007_create_appointments.sql` |

---

## 2. Types

### 2.1 Identifiers

`uuid` from `gen_random_uuid()`. **UUIDv7** is preferred where the runtime supports it, because an
insertion-ordered PK keeps the B-tree tight; the application generates it via a small helper
(`lib/db/ids.ts`) and the default remains `gen_random_uuid()` as a safety net.

No integer sequences for entity ids. The one exception is `invoices.sequence_number`, which must be
human-readable and gap-free per tenant per year, and is therefore allocated under a lock.

### 2.2 Time

| Concept | Type | Note |
|---|---|---|
| Any instant | `timestamptz` | Always UTC at rest; Postgres stores UTC |
| Wall-clock rule | `time` + a `weekday smallint` | Interpreted in the location's zone |
| Date only | `date` | Birthdays, holidays |
| Duration | `int` minutes | Never an interval type, because it is always whole minutes |
| Time zone | `text` | IANA id; validated by a check against a generated list |
| "Now" | `now()` in SQL | Never the application server's clock |

### 2.3 Money

`bigint` minor units. Never `numeric` (a numeric has a scale that can drift), never `float`, never
`money` (its precision is locale-dependent and its rounding is a trap). Currency lives on `tenants` and,
where a processor is involved, on `payments`.

### 2.4 Enums

Postgres `enum` types, not `text` with a check, for the status columns that drive state machines. Benefits:
the type is discoverable, a typo is impossible, and `\dT` documents the state space. Cost: adding a value
requires `ALTER TYPE … ADD VALUE`, which is not transactional before Postgres 12 — we are well past that,
and it is documented in the migration guide.

### 2.5 JSONB

Permitted only for:

| Use | Where |
|---|---|
| A snapshot of something that must be preserved as it was | `appointments.price_snapshot`, `appointments.policy_agreement` |
| Provider payloads kept for debugging | `webhook_deliveries.request_body`, `sync_events.payload` |
| A small, schema-less configuration | `locations.hours` (a weekly map) |
| Audit before/after images | `audit_log.before`, `audit_log.after` |

Forbidden for anything that is queried, filtered, joined or constrained. If a value is used in a `WHERE`,
it is a column.

---

## 3. Keys and constraints

| Rule | Detail |
|---|---|
| Every tenant-owned table has `tenant_id uuid not null references tenants(id) on delete cascade` | The cascade is real: deleting a tenant deletes its data, which is the documented erasure path |
| Composite indexes lead with `tenant_id` | Because RLS filters on it and every query filters on it |
| Foreign keys are always declared | No "soft references"; a dangling `client_id` is a corrupted report |
| `on delete` behaviour is explicit | `cascade` for owned children, `restrict` for referenced lookups |
| Unique constraints are partial where soft deletion exists | `create unique index uq_services__tenant_slug on services(tenant_id, slug) where archived_at is null` |
| Every table has `created_at timestamptz not null default now()` | Audit and debugging |
| Mutable tables have `updated_at` maintained by one trigger function | Not by application code, which forgets |

### 3.1 The append-only tables

`audit_log`, `outbox_events`, `payments` (after `succeeded`), `refunds`, `invoices`,
`gift_card_transactions`, `package_ledger`, `webhook_deliveries`, `notification_deliveries`.

Each is protected by a trigger that raises on `UPDATE`/`DELETE` for the protected columns, and by the
absence of `update`/`delete` grants. Financial and audit history is not editable by any code path,
including ours.

---

## 4. Soft deletion

| Table | Mechanism | Why |
|---|---|---|
| `services`, `addons`, `service_categories`, `packages`, `memberships`, `discount_codes` | `archived_at timestamptz` | Referenced by history; must remain resolvable |
| `members` | `deactivated_at timestamptz` | Their appointments remain |
| `clients` | `anonymised_at timestamptz` + fields nulled | GDPR erasure with financial history retained |
| `appointments` | **No soft delete.** Status is the record | Cancellation is a status, not a deletion |
| `clients` hard delete | Forbidden when any financial row references them | — |

A soft-deleted row is excluded from list queries by default via a view or an explicit predicate; it is
never excluded from a history query that resolves an id.

---

## 5. Multi-tenancy in SQL

Every tenant table follows the exact pattern in `04-architecture/03-multi-tenancy-and-authz.md` §3.1.
In the schema files, each table is followed by its RLS block in the same migration, so a table can never
exist without its policies.

Conventions in the schema files:

```sql
create table public.appointments ( … );

alter table public.appointments enable row level security;
revoke all on table public.appointments from anon, authenticated;
grant select, insert, update, delete on table public.appointments to authenticated;
-- policies follow (see 04-rls-policies.sql for the canonical set)
```

---

## 6. Migrations

| Rule | Detail |
|---|---|
| Forward only | No `down` migrations. A mistake is corrected by a new migration |
| Reviewed as SQL | The `.sql` is the artefact; the ORM's diff is an input, not the output |
| One concern per migration | A migration that adds a table and backfills data is two migrations |
| Additive by default | Add nullable → backfill → add constraint. Never a destructive change in the same release as the code that stops using the column |
| `NOT VALID` + `VALIDATE` for constraints on big tables | Avoids a long lock |
| Concurrent index creation | `create index concurrently` for anything on a table that is already serving traffic |
| Every migration tested | Applied to a scratch database in CI; the full schema is asserted against a committed snapshot (`schema.sql`) |
| Enum additions | Their own migration, never mixed with a data change |
| Data backfills | Separate, batched (1,000 rows per statement), resumable, idempotent |

### 6.1 The naming and order

```
supabase/migrations/
  0001_extensions_and_schemas.sql
  0002_tenants_locations.sql
  0003_identity_members.sql
  0004_catalog_services.sql
  0005_resources_and_staff_services.sql
  0006_availability.sql
  0007_clients.sql
  0008_appointments.sql
  0009_class_sessions.sql
  0010_forms.sql
  0011_visits_payments.sql
  0012_packages_memberships_giftcards.sql
  0013_policies.sql
  0014_notifications.sql
  0015_waitlist_reviews.sql
  0016_platform_api_webhooks.sql
  0017_ops_jobs_outbox_audit.sql
  0018_rls_policies.sql   -- repurposed (Phase 1 Ruling 1): platform/ops policies + helper upgrades;
                              -- per-table RLS lives in each table's creating migration (conventions §5)
  0019_views_and_materialised_views.sql
  0020_triggers.sql
  0021_indexes.sql
  0022_seed_reference_data.sql
```

---

## 7. Query rules

| Rule | Why |
|---|---|
| Every query filters on `tenant_id` explicitly, even though RLS does | The planner uses it; RLS alone may not produce the index scan |
| No `select *` in application code | A column addition becomes a payload change |
| Pagination by keyset, not offset, for lists over 100 rows | Offset degrades and skips rows under concurrent writes |
| Aggregates come from the materialised views, not from `count(*)` on live tables in a request | Predictable latency |
| Money is summed in SQL as `bigint`, never in JS over many rows | Precision and transfer size |
| `explain analyze` is a required artefact for any query in `lib/domain/scheduling` and `lib/domain/reporting` | The two places where plans matter |
| A query that appears in a request path has an index behind it, asserted by a test that runs it with `SET enable_seqscan = off` | Catches a missing index that a small test dataset hides |

---

## 8. Seed data

`0022_seed_reference_data.sql` seeds only **reference** data, never demo tenants:

| Table | Content |
|---|---|
| `countries` (if created) | ISO codes with default currency, dial code, time zone |
| `time_zones` | A generated list of IANA identifiers for the picker and the check constraint |
| `currencies` | ISO-4217 with minor-unit exponent (see 0002 for the initial nine rows) |
| `notification_template_defaults` | The default copy for each event/channel |
| `feature_flag_definitions` | Known flags with descriptions and defaults |

Demo data for development lives in `scripts/seed.ts` (a real script, not a migration) and creates the three
tenants of `05-indexes-performance-seed.md` §6 — Acme Barbers (`America/New_York`), Serene Studio
(`Asia/Manila`), Northside Clinic (`Europe/London`) — so that time-zone bugs surface immediately.
