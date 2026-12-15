# Multi-Tenancy and Authorisation

**Status:** Normative · **Owner:** `04-architecture` · **Evidence:** `[S-4]` (Supabase RLS guide, followed as obligations)

---

## 1. Tenancy model

**One database, shared schema, `tenant_id` on every tenant-owned row, enforced by Row-Level Security.**

Why not schema-per-tenant: migrations across thousands of schemas are a deployment hazard, and
connection pooling degrades. Why not database-per-tenant: cost and operational load. Why RLS at all
rather than application-level filtering: a single missed `WHERE tenant_id = …` in a report, a webhook
handler or an ops script leaks another business's client list — the failure is silent and legal.

### 1.1 Isolation axes

| Axis | Column | Applies to |
|---|---|---|
| Tenant | `tenant_id` | Every tenant-owned table |
| Location | `location_id` | Appointments, resources, staff assignment, availability |
| Member (staff) | `staff_profile_id` / `member_id` | Working hours, calendar blocks, time off |
| Client | `client_id` | Notes, forms, packages, payments (a client's data is *within* a tenant) |

`tenant_id` is **denormalised onto child tables even when derivable**. This is deliberate: a policy that
must join to find the tenant cannot be indexed and will be evaluated per row. Every table that has a
`tenant_id` has `(tenant_id, …)` as the leading index.

### 1.2 What the database knows about the caller

A session-scoped pair of settings, set on every pooled connection checkout:

```sql
set local app.tenant_id  = '…uuid…';
set local app.member_id  = '…uuid…';
set local app.role       = 'owner|manager|staff|front_desk|readonly';
set local app.actor_type = 'member|client|guest|api_key|operator|system';
```

These are read by helper functions in a `private` schema (not exposed to the Data API) that every
policy calls. They are `set local`, so they are reverted at transaction end and cannot leak across a
pooled connection.

**Critical:** the settings are set by the server after verifying the session, never from a client-supplied
header. A request that carries no session sets `app.actor_type = 'anon'` and every tenant policy
evaluates to false.

---

## 2. Roles and permissions

### 2.1 Roles

| Role | Meaning | Typical |
|---|---|---|
| `owner` | Full control including billing, deletion, payment account | Business owner |
| `manager` | Everything operational, including settings and policies, **excluding** billing, danger zone, and changing an owner | Multi-location manager |
| `staff` | Own calendar, own appointments, clients who have seen them, own services read-only | Practitioner |
| `front_desk` | All calendars, all clients, all bookings, checkout, but read-only services and no settings | Reception |
| `readonly` | Read everything in the tenant, change nothing | Accountant, auditor |

### 2.2 The permission matrix (the single source)

Implemented as a typed table in `lib/domain/tenancy/permissions.ts` and mirrored in RLS. A UI that hides
a control and a policy that denies the operation must derive from the same row.

| Capability | owner | manager | staff | front_desk | readonly |
|---|---|---|---|---|---|
| Read calendar (all staff) | ✓ | ✓ | self only | ✓ | ✓ |
| Read calendar (own) | ✓ | ✓ | ✓ | ✓ | ✓ |
| Create appointment (own staff) | ✓ | ✓ | ✓ | ✓ | — |
| Create appointment (any staff) | ✓ | ✓ | — | ✓ | — |
| Move/cancel any appointment | ✓ | ✓ | self only | ✓ | — |
| Move/cancel own appointment | ✓ | ✓ | ✓ | ✓ | — |
| Check in / complete / no-show | ✓ | ✓ | self only | ✓ | — |
| Read client | ✓ | ✓ | own clients | ✓ | ✓ |
| Create/edit client | ✓ | ✓ | ✓ | ✓ | — |
| Read client notes (internal) | ✓ | ✓ | own clients | ✓ | ✓ |
| Delete client | ✓ | ✓ | — | — | — |
| Read money (own visits) | ✓ | ✓ | ✓ | ✓ | ✓ |
| Read money (all) | ✓ | ✓ | — | ✓ | ✓ |
| Take payment / checkout | ✓ | ✓ | self only | ✓ | — |
| Refund | ✓ | ✓ | — | — | — |
| Read/write services | ✓ | ✓ | — | — | read |
| Read/write availability (own) | ✓ | ✓ | ✓ (own) | — | read |
| Read/write availability (others) | ✓ | ✓ | — | — | read |
| Read/write team | ✓ | ✓ | — | — | read |
| Change a member's role | ✓ | ✓ (not to owner) | — | — | — |
| Read/write settings (business, booking, policies) | ✓ | ✓ | — | — | read |
| Read/write payment account | ✓ | — | — | — | read |
| Read/write API keys, webhooks | ✓ | ✓ | — | — | read |
| Read insights | ✓ | ✓ | — | — | ✓ |
| Delete tenant / export all | ✓ | — | — | — | — |

### 2.3 Enforcement points

Three, and all three must agree:

1. **Route guard** (`lib/auth/guards.ts`): server-side, before any data is read. Redirects or 403s.
2. **Server action / handler** (`lib/actions/*`): asserts the capability on the actor before calling the
   domain function. This is where the human message is produced (`Only an owner can change this`).
3. **RLS policy** (`05-data/04-rls-policies.sql`): the backstop. A missing guard in code becomes a
   denied query, not a leak.

A capability checked in only one of the three is a defect. The test matrix has a case per capability
per role, asserting 200/403 at the boundary and allow/deny at the database (`08-quality/02-test-matrix.md` §4).

---

## 3. RLS strategy

### 3.1 The pattern for a tenant table

Every tenant-owned table follows exactly this shape. No improvisation.

```sql
alter table public.appointments enable row level security;
revoke all on table public.appointments from anon, authenticated;
grant select, insert, update, delete on table public.appointments to authenticated;

-- read
create policy appointments_select on public.appointments
  for select to authenticated
  using ( private.authz_tenant_ids() @> array[tenant_id] );

-- insert
create policy appointments_insert on public.appointments
  for insert to authenticated
  with check ( private.authz_can(tenant_id, 'appointment:create') );

-- update (using = which rows;  with check = what they may become)
create policy appointments_update on public.appointments
  for update to authenticated
  using ( private.authz_can(tenant_id, 'appointment:update') )
  with check ( private.authz_can(tenant_id, 'appointment:update') );

-- delete: appointments are never deleted; status changes. No delete policy.
```

Obligations taken directly from `[S-4]`:

| Obligation | Where it appears |
|---|---|
| Explicit `revoke all` then targeted `grant` — policies do not revoke grants | Every table |
| One policy per operation; never `for all` | Every table |
| `to authenticated` named on every policy — a policy without `to` applies to `public` (includes `anon`) | Every policy |
| Helpers wrapped as `(select private.fn())` so the planner caches per statement | Every policy expression |
| Never `or auth.uid() is null` | Lint: a policy containing `is null` on a uid comparison fails review |
| Index every column a policy filters on | `user_id`, `tenant_id`, `member_id` indexes in `05-indexes-performance-seed.md` |
| `security definer` functions pin `set search_path = ''` and live in `private` | Every helper |
| Views use `security_invoker = true` | Reporting views |
| Break policy recursion with a `security definer` helper | `private.authz_tenant_ids()`, `private.authz_can()` |

### 3.2 The two helper functions

```sql
create schema if not exists private;

-- Which tenants may this actor see? One row for a member, one for a client account,
-- all for an operator in an impersonation session, none for anon.
create function private.authz_tenant_ids() returns uuid[]
  language sql stable security definer set search_path = '' as $$
    select coalesce(array_agg(distinct t.tenant_id), '{}'::uuid[])
    from (
      select m.tenant_id from public.members m
        where m.user_id = (select auth.uid()) and m.deactivated_at is null
      union
      select c.tenant_id from public.client_accounts ca
        join public.clients c on c.id = ca.client_id
        where ca.user_id = (select auth.uid())
      union
      select i.tenant_id from public.impersonations i
        where i.operator_user_id = (select auth.uid())
          and i.expires_at > now() and i.revoked_at is null
    ) t
  $$;

revoke execute on function private.authz_tenant_ids() from public;
grant usage on schema private to authenticated;
grant execute on function private.authz_tenant_ids() to authenticated;

-- Does the actor hold a capability in this tenant?
create function private.authz_can(p_tenant uuid, p_capability text) returns boolean
  language sql stable security definer set search_path = '' as $$
    select exists (
      select 1 from public.members m
      where m.user_id = (select auth.uid())
        and m.tenant_id = p_tenant
        and m.deactivated_at is null
        and p_capability = any (private.capabilities_for_role(m.role))
    )
    or exists (
      select 1 from public.impersonations i
      where i.operator_user_id = (select auth.uid())
        and i.tenant_id = p_tenant
        and i.expires_at > now() and i.revoked_at is null
        and p_capability = any (private.capabilities_for_role('manager'))
    )
  $$;
```

`private.capabilities_for_role(role)` is generated from the same table as `permissions.ts`, so the two
cannot drift. The generation is a script (`scripts/gen-capabilities.ts`) run in CI, which fails if the
SQL and TS disagree.

### 3.3 Tables that are not simply tenant-scoped

| Table class | Policy shape |
|---|---|
| **Public read** (`tenants` public columns, `services` with `visibility='public'`, `staff_profiles`, `reviews` published) | `for select to anon, authenticated using ( <published predicate> )`. Only through a `security_invoker` view that exposes the public subset of columns — never `select *` on `tenants` for a guest |
| **Guest write** (`appointments` created by a guest, `form_submissions`, `waitlist_entries`) | Guest writes go through the server with the service-role connection and explicit validation; there is **no** `anon` insert policy. The Data API is not the guest write path |
| **Client self-service** (`appointments` read by the booking's client, `client_accounts`) | Policy on `client_accounts.user_id = auth.uid()` joined through a `security definer` helper `private.authz_client_ids()`, plus a token-scoped path for magic links that resolves to a client id server-side |
| **Operator** (`/ops`) | No direct policies. Operators reach tenant data only through `security definer` functions that insert an `audit_log` row first, and only while an `impersonations` row is live |
| **System** (jobs, webhooks) | Connect with the service role. Jobs run in an explicit `app.actor_type = 'system'` and every job handler declares the tenant it acts for in its first statement |
| **Append-only** (`audit_log`, `outbox_events`, `webhook_deliveries`, `sync_events`) | `select` + `insert` policies only; no `update`, no `delete` |

### 3.4 What RLS must never be asked to do

- **Not for authorisation logic with side effects** (charging a card, sending a message). RLS answers
  "may this row be seen or written"; it cannot decide a business outcome.
- **Not as the only guard.** It produces a denial, not an explanation, and a denial at the wrong layer
  is a 500 instead of a helpful 403.
- **Not on the guest booking path.** That path runs server-side with validated input; an `anon` policy
  that permits inserts is an open door.

---

## 4. Session and context plumbing

### 4.1 The request lifecycle

```
middleware.ts
  ├─ resolve session cookie → user (Supabase JWT verified server-side)
  ├─ resolve active tenant: members[0], or ?tenant= for multi-tenant members, or cookie
  ├─ resolve member + role for that tenant
  └─ pass { user, tenantId, memberId, role, actorType } into the request context

data access (lib/db/withTenant.ts)
  ├─ acquire connection
  ├─ set local app.tenant_id / member_id / role / actor_type
  ├─ run the query
  └─ release (settings revert with the transaction)
```

`withTenant(...)` is the **only** way application code gets a connection. A direct `db.select(...)` in a
route or action fails code review and is caught by a lint rule that forbids importing the raw client
outside `lib/db/*` and `lib/jobs/*`.

### 4.2 Client-side tenancy is a display concern only

The client receives `tenantId`, `role` and a capability list for the *current* tenant, and uses them to
hide controls. It never receives another tenant's identifier. A tampered client capability list is
harmless because the server checks again.

### 4.3 Impersonation

```
POST /ops/tenants/[id]/impersonate
  1. operator must be in `operators` table with role >= support
  2. insert impersonations (operator_user_id, tenant_id, reason, expires_at = now() + 30 min)
  3. insert audit_log (action = 'impersonation.started', …)
  4. the operator's session then satisfies private.authz_tenant_ids() for that tenant
  5. every page in the session shows a persistent red banner:
     "Impersonating Acme Salon. Actions are logged. End session."
  6. writes are blocked by default; an operator must enter a per-action reason to enable writes
```

Impersonation is the only place a human can see another business's data, and it is never silent.

---

## 5. API keys

| Property | Rule |
|---|---|
| Format | `bw_live_<8 char prefix>_<32 char secret>`; only the SHA-256 of the secret is stored |
| Scope | Explicit list (`appointments:read`, `appointments:write`, `clients:read`, `services:read`, …) |
| Tenant binding | A key belongs to exactly one tenant; it cannot be re-scoped |
| Transport | `Authorization: Bearer bw_live_…` only; never a query string |
| Rotation | Create-new-then-revoke; the prefix is shown in the UI so a key is identifiable after creation |
| Rate limit | 600 requests/min/key, token bucket in Postgres; `429` with `Retry-After` |
| Audit | `last_used_at` and `last_used_ip` updated at most once per minute |
| Expiry | Optional; a key with an expiry is rejected after it |

An API key request sets `app.actor_type = 'api_key'`, `app.tenant_id` from the key, and a pseudo member
with the key's capabilities — so the same RLS policies apply, and an API key can never exceed them.

---

## 6. Threat model (abbreviated; full version in `09-security-and-observability.md` §2)

| Threat | Control |
|---|---|
| Cross-tenant read via a mis-scoped query | RLS + `withTenant` as the only connection path + lint rule |
| Booking spam / slot denial | Per-IP and per-email rate limits on the booking commit; holds require a session cookie; CAPTCHA only after 3 failures in 10 min |
| Enumeration of bookings by reference | Booking references are 128-bit random, not sequential; the manage token is a separate 256-bit secret |
| Privilege escalation via role field | Role changes are a dedicated action requiring `owner`; the field is not writable from a general member update |
| Webhook forgery | Stripe signature verification; Google channel token verification; outbound webhooks HMAC-signed |
| Client data exfiltration via export | Export requires `owner`, is queued, generates an audit row, and the download link expires in 1 hour |
| Service-role key leaked to the browser | Lint rule forbidding the key's reference in any file under `app/**` or `components/**` that lacks `'use server'`; CI greps the built client bundle for the key's prefix |
| Session fixation / theft | HTTP-only, `Secure`, `SameSite=Lax` cookies; sessions rotate on privilege change; “sign out other devices” |
