# System Overview

**Status:** Normative · **Owner:** `04-architecture` · **Depends on:** `02-tech-stack.md`

---

## 1. Shape

One deployable, one database, one job runner, three managed providers. Deliberately unambitious:
a booking platform's hard problems are correctness (time, money, concurrency), not scale, and every
distributed component is a new way to be wrong about both.

```
                           ┌──────────────────────────────────────────┐
   Customer (phone)        │  Next.js application (one deployable)    │
   ───────────────────────▶│                                          │
                           │  ┌────────────────┐  ┌────────────────┐  │
   Staff (desktop/phone)  │  │ Server         │  │ Route handlers │  │
   ───────────────────────▶│  │ Components +   │  │ /api/v1/*      │  │
                           │  │ Server Actions │  │ /api/webhooks/*│  │
   Partners (API/embed)   │  └───────┬────────┘  └───────┬────────┘  │
   ───────────────────────▶│          │                   │           │
                           │          ▼                   ▼           │
                           │  ┌─────────────────────────────────────┐ │
                           │  │ Application core (domain modules)   │ │
                           │  │ scheduling · booking · money ·      │ │
                           │  │ policy · comms · reporting          │ │
                           │  └───────┬──────────────┬──────────────┘ │
                           └──────────┼──────────────┼────────────────┘
                                      │              │
                        ┌─────────────▼───┐   ┌──────▼──────────────┐
                        │  Postgres 19+   │   │  Job runner          │
                        │  RLS · exclusion│   │  (separate process,  │
                        │  constraints    │   │   same codebase)     │
                        └─────────────────┘   └──────┬──────────────┘
                                                      │
              ┌────────────────┬──────────────────────┼───────────────────┐
              ▼                ▼                      ▼                   ▼
        ┌──────────┐    ┌────────────┐        ┌────────────┐      ┌────────────┐
        │  Stripe  │    │ Email (SES  │        │ SMS (Twilio│      │ Google /    │
        │  Connect │    │  or Resend) │        │   or Vonage)│     │ Microsoft   │
        └──────────┘    └────────────┘        └────────────┘      │ Calendar    │
                                                                    └────────────┘
```

### 1.1 Why one deployable

| Concern | Answer |
|---|---|
| "Won't the job runner compete with request handling?" | It runs as a **separate process** of the same image, so it scales independently; it shares the schema and the domain code, which is what keeps side effects correct |
| "Isn't a monolith a scalability dead end?" | The heavy read paths (availability, calendar) are indexed SQL; a tenant's working set is tiny (≤ 50 staff × ≤ 5000 appointments/month). The one place where this is not true — the public booking page — is cached |
| "What about a queue?" | Postgres is the queue (ADR-0007). It is durable, transactional with the state change, and observable with SQL. Redis is added only when a measured need appears, and never for correctness |

### 1.2 What is *not* in the diagram, on purpose

- No message broker, no Redis, no Kafka, no service mesh, no separate auth service.
- No serverless functions per endpoint: a booking commit touches 6 tables in one transaction.
- No CDN-side personalisation: the public page is cached per tenant/slug in full only when it has no
  live availability.

---

## 2. Request paths

### 2.1 The public booking page (the performance-critical path)

```
GET /b/[slug]                          → Server Component
  ├─ tenant + services + staff + hours + reviews      ┐ one SQL round trip
  │                                                    ┘ (a single query with CTEs)
  ├─ cache: `revalidate 60`, tagged `tenant:{id}`      → CDN/edge cache hit for 95% of traffic
  └─ render HTML with the first date's slots embedded  → LCP without a second request

Customer picks a date → GET /b/[slug]?step=3&date=…   → Server Component
  ├─ availability query (see §2.2)                      → 30 s cache keyed by (tenant, service,
  │                                                       staff, date, tz)
  └─ render slot grid

Customer submits details → POST server action `createBooking`
  ├─ validate (zod)                                      0 network
  ├─ create hold (or take one already created)          1 transaction
  ├─ create appointment                                  same transaction
  ├─ enqueue outbox events (confirmation email, etc.)    same transaction
  ├─ if payment required: create Stripe session         external call, after commit
  └─ redirect to /b/[slug]/confirmation/[ref]           renders from the committed row
```

**Rule:** the confirmation page never re-queries for the appointment it just created. It renders the
row returned by the transaction, so what the customer sees is provably what was committed.

### 2.2 The availability path

```
availability(tenant, service, staff|any, dateFrom, dateTo, tz)
  1. Rules       → working-hours intervals per staff per date, in the LOCATION's zone (§05-scheduling §3)
  2. Subtract    → overrides, time off, blocks          (materialised per date)
  3. Subtract    → appointments' occupied intervals     (indexed range query, §05-scheduling §4)
  4. Subtract    → external synced busy blocks
  5. Subtract    → live holds belonging to other sessions
  6. Filter      → resource availability (rooms/chairs)
  7. Generate    → candidate starts on the slot grid, where the whole occupied interval fits
  8. Filter      → notice window, max advance, per-client limit, service rules
  9. Return      → grouped by day, with a count
```

Steps 1–5 are one SQL query with a CTE per step and `generate_series` for the grid. Step 6–8 are
application code over a small result. **No N+1 loops; no per-slot queries.** The query plan and its
index requirements are in `05-data/05-indexes-performance-seed.md`.

### 2.3 The workspace path

Server Components fetch with the session's tenant context set (`app.tenant_id`, `app.member_id`) so RLS
applies. Mutations are **Server Actions**, not REST calls, so there is no duplicated validation layer
and no client-side auth token to leak. REST exists for partners (`/api/v1`) and for the widget's
availability reads.

### 2.4 The ops path

`/ops` is the same application with a different session scope and a different nav. It has no access to
tenant data except through an audited impersonation session, and RLS is *not* bypassed for `/ops` —
operators read tenant tables through `security definer` functions that write an audit row first.

---

## 3. Caching

| Data | Strategy | Invalidation |
|---|---|---|
| Public booking page shell (`/b/[slug]`) | `revalidate: 60`, tag `tenant:{id}` | On any change to services, staff, hours, or tenant branding: `revalidateTag` |
| Availability | Not cached in the DB; cached in the data layer for **30 s** keyed `avail:{tenant}:{service}:{staff}:{date}:{tz}` | Naturally short; explicit bust on booking commit for the affected key |
| Workspace pages | `dynamic`, no cache | — |
| Tenant/report aggregates | Materialised view refreshed every 5 min for `/app/insights`; on-demand refresh for the current day | `REFRESH MATERIALIZED VIEW CONCURRENTLY` |
| Static assets | Immutable, hashed | — |
| Embed script | `max-age=300` | Version-stamped URL |

Caching is never the source of truth for a commitment. **A booking is confirmed only by a committed row.**

---

## 4. Realtime

| Need | Mechanism | Fallback |
|---|---|---|
| New booking appears on the calendar | Supabase Realtime channel `tenant:{id}:appointments` (or SSE endpoint when not on Supabase) | 20 s poll on the day view |
| Hold countdown | Client timer from a server-provided `expires_at` | — |
| Job/delivery log in `/ops` | 5 s poll | — |
| Slot taken while a customer is choosing | The commit fails and the UI re-offers; plus a 15 s silent availability refresh while on step 3 | — |

Realtime is an enhancement for the staff's convenience; **correctness never depends on it**. Every
mutating path re-reads state in its own transaction.

---

## 5. Data flow: the four critical sequences

### 5.1 Booking with a deposit

```
client → createBooking(service, staff, startAt, details, policyVersion)
  server:
    1. BEGIN
    2. SELECT ... FOR UPDATE the staff row (cheap serialisation point per staff)
    3. verify the interval is inside working hours and free
    4. INSERT appointment (confirmed, policy_agreement recorded)
       ↳ the exclusion constraint is the final authority; 23P01 → conflict path
    5. INSERT outbox (appointment.created, payment.requested)
    6. COMMIT
    7. POST Stripe: create PaymentIntent (manual capture off; amount = deposit)
    8. UPDATE appointment SET payment_intent_id
    9. redirect to Stripe Checkout (or render Elements)
  webhook payment_intent.succeeded
    → mark payment paid, enqueue confirmation email
  hold expiry job → releases any hold still open (the appointment is not a hold)
```

**Note the ordering:** the appointment exists before the payment is attempted. A payment that never
completes leaves a `pending` appointment that a job expires, and the slot is released. The alternative
(pay first, book after) produces charged-but-unbooked customers, which is worse.

### 5.2 The conflict path

```
INSERT → SQLSTATE 23P01 (exclusion violation)
  → rollback
  → re-run availability for the requested service/day
  → return { error: 'slot_taken', alternatives: [3 nearest slots] }
  → UI keeps every entered field and shows the alternatives inline
```

### 5.3 Cancel with a fee

```
cancel(appointmentId, reason, actor)
  1. BEGIN
  2. load appointment + its policy version (not the current policy)
  3. evaluate: now vs start, free window, reschedule count, deposit taken, card on file
  4. outcome ∈ { free, fee(amount), forfeit(deposit) }
  5. UPDATE appointment status = cancelled, cancelled_at, cancellation_reason
  6. INSERT outbox (appointment.cancelled) → notification to both sides
  7. if fee: INSERT payment(kind='late_cancellation_fee', status='pending')
       + charge saved method (off-session) → webhook updates status
  8. COMMIT
  9. revalidate availability for the freed window
```

The UI shows step 3's outcome **before** step 1 runs (`previewCancellation` is a separate read-only
action). This is principle 4 in code.

### 5.4 Calendar sync

```
Push (Google) → POST /api/webhooks/google-calendar
  verify channel token, look up channel → member
  enqueue job `sync.pull` (do NOT do work in the webhook)
  respond 200 within 2 s

job sync.pull(memberId)
  incrementalSyncToken → changed events
  for each: upsert into external_busy_blocks (or delete)
  if a change collides with a Bookwise appointment:
      record a `sync_conflict` and notify the member; never delete the appointment
  store the new syncToken
```

---

## 6. Failure containment

| Failure | Containment |
|---|---|
| Stripe outage | Bookings that require payment are held as `pending` for the hold window; the UI says so. Non-payment bookings unaffected |
| Email provider outage | Jobs retry with backoff; the queue is durable; a booking is never blocked by email |
| SMS outage | Same, and SMS is best-effort by contract |
| Google Calendar outage | Sync jobs back off; availability excludes stale blocks with a `stale_since` marker so a slot is not offered on the basis of week-old data |
| Database primary down | The application returns 503 with a friendly page; nothing is lost because nothing was written |
| Job runner down | Outbox accumulates; no side effect is lost; alerts fire on outbox age > 5 min |
| Realtime down | The calendar polls; nothing is lost |
| Clock skew | All timestamps come from the database (`now()`), never the application server |

---

## 7. Deployment topology

| Environment | App | Database | Purpose |
|---|---|---|---|
| Codespace | `next dev` + Postgres 19 in the container (2-core) | The container's Postgres | Development — the only development environment (`09-delivery/04-codespaces.md`) |
| Preview (per PR) | Vercel preview or a container | Branch database or a schema-per-preview | Review, E2E |
| Staging | Production image | Separate DB, Stripe test mode, sandbox email/SMS | Release rehearsal, manual QA |
| Production | Production image, ≥ 2 instances | Managed Postgres with PITR | Live |

The job runner is deployed as a third process in staging and production, from the same image with a
different command (`node dist/jobs/main.js`).

---

## 8. Capacity assumptions (used to size indexes and caches)

| Quantity | v1 design point | Headroom factor | Consequence |
|---|---|---|---|
| Tenants | 2,000 | 5× | Everything tenant-scoped; no sharding |
| Staff per tenant | 50 | 2× | Calendar renders ≤ 12 columns; filters beyond |
| Appointments per tenant per month | 5,000 | 4× | 60k rows/tenant/year; 120M platform rows/year at 5× — still a single Postgres with partitioning on `appointments.start_at` by year when it exceeds 100M rows |
| Public booking page requests | 500k/month | 10× | Cached page + cached availability |
| Availability queries | 1.5M/month | 10× | Sub-100 ms indexed queries |
| Emails | 300k/month | 10× | Batched; provider rate limits apply |
| Concurrent checkout | 50 | 10× | Per-staff row lock is sufficient |

These numbers exist so that an engineer can make a decision ("do we need a cache here?") against a
stated load rather than a feeling.
