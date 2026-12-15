# Security and Observability

**Status:** Normative · **Owner:** `04-architecture`

---

## 1. Security posture

| Property | Commitment |
|---|---|
| Data at rest | Encrypted by the provider (AES-256) |
| Data in transit | TLS 1.2+; HSTS with `max-age=63072000; includeSubDomains; preload` |
| Tenant isolation | RLS on every tenant table; `withTenant` as the only connection path (`03-multi-tenancy-and-authz.md`) |
| Personal data | Only what the product needs; no analytics on clients' names, emails or health answers |
| Health-adjacent data | Intake form answers encrypted at field level with `ENCRYPTION_KEY`; readable only inside a request for that tenant; never in logs, never in analytics |
| Secrets | Environment variables, provider-managed; never in the repository; a pre-commit hook and CI grep block common key patterns |
| Backups | Point-in-time recovery, 7-day window; a monthly restore rehearsal on staging is a calendar item |
| Retention | Appointments and visits: 7 years (financial). Client contact: until deletion is requested or the tenant is deleted. Jobs/webhook deliveries: 90/30 days. Audit: 2 years |
| Right to erasure | A client erasure anonymises contact fields, keeps the financial record with a surrogate identifier, and writes an audit row |
| Deletion of a tenant | Hard-deleted 30 days after request, with a full export offered and produced first |

---

## 2. Threat model

| # | Threat | Likelihood | Impact | Controls |
|---|---|---|---|---|
| T1 | Cross-tenant data read via a query missing `tenant_id` | Medium | Severe | RLS + `withTenant` only + lint rule banning the raw client + a test per table asserting isolation |
| T2 | Privilege escalation by setting `role` in a member update | Low | Severe | Role is not in the member-update payload schema; separate action; `owner` required; DB trigger asserts an owner remains |
| T3 | Booking spam / slot squatting | High | Medium | Rate limits (per IP, per email, per tenant), holds bound to a session cookie, CAPTCHA after 3 failures/10 min, per-client booking limit |
| T4 | Booking enumeration by reference | Medium | Medium | 128-bit random booking refs; manage tokens are 256-bit, separate, and expirable |
| T5 | Webhook forgery (Stripe, calendar, outbound) | Medium | Severe | Stripe signature verification with the raw body; calendar channel token check; HMAC on outbound |
| T6 | Service-role key leaked to the client | Low | Severe | Lint rule; CI greps the client bundle; the key is only importable from files marked `'use server'` |
| T7 | Stolen session cookie | Medium | High | `HttpOnly`, `Secure`, `SameSite=Lax`, rotation on privilege change, "sign out other devices", 2FA for managers |
| T8 | Malicious file upload (logo, form attachment) | Medium | High | Type allow-list, size cap, re-encode images server-side, serve from a separate origin, `Content-Disposition: attachment` for non-images |
| T9 | SSRF via a tenant-supplied webhook URL | Medium | High | Egress allow-list by DNS resolution at send time (reject private ranges, localhost, link-local, metadata IPs), no redirects followed, 10 s timeout |
| T10 | Template injection in a notification | Low | Medium | Variables are interpolated from a closed set with escaping; HTML is sanitised with an allow-list |
| T11 | IDOR on an appointment or client by a staff member of the same tenant | Medium | Medium | RLS allows the tenant, so the risk is *within* a tenant: the capability matrix adds row-level predicates for `staff` (own appointments, own clients) |
| T12 | Replay of a Stripe webhook | Low | Medium | Idempotency by `provider_event_id`; events older than 5 min are ignored for state transitions that require freshness |
| T13 | Denial of service via the availability endpoint | Medium | Medium | Per-IP rate limit, cache, query cost bound (date range capped at 60 days), no unauthenticated unbounded range |
| T14 | Operator over-reach | Low | Severe | Impersonation requires a reason, expires in 30 min, writes audit first, blocks writes without a per-action reason |
| T15 | Dependency compromise | Low | Severe | Lockfiles, `npm audit` in CI with a fail threshold, no postinstall scripts from unknown packages, Dependabot |

T1, T5, T6 and T14 are the four that would end the product. Each has an automated test, named in
`08-quality/02-test-matrix.md` §4.

---

## 3. Authorisation checks in the domain, not only in the UI

The rule: **a capability check happens at the route guard, in the action, and in RLS.** Within a tenant, the
row-level predicate (`staff` sees own appointments) is applied in the **query**, not in a post-filter:

```ts
// lib/domain/booking/listAppointments.ts
export function listAppointments(ctx: TenantContext, filter: AppointmentFilter) {
  return ctx.db.query.appointments.findMany({
    where: and(
      eq(appointments.tenantId, ctx.tenantId),
      ctx.role === 'staff'
        ? eq(appointments.staffProfileId, ctx.staffProfileId!)   // predicate, not a filter after fetch
        : undefined,
      …
    ),
  });
}
```

Post-filtering is forbidden because a count, a pagination total or a report aggregate will leak the
existence of rows the user may not see.

---

## 4. Logging

### 4.1 Structured, one line per event

```json
{
  "ts": "2026-12-14T09:12:33.412Z",
  "level": "info",
  "msg": "appointment.created",
  "trace_id": "…", "span_id": "…",
  "tenant_id": "…", "member_id": "…", "actor_type": "member",
  "appointment_id": "…", "route": "POST /app/booking/new",
  "duration_ms": 42
}
```

### 4.2 Redaction (non-negotiable)

| Never logged | Instead |
|---|---|
| Client name, email, phone, address | `client_id` |
| Intake form answers | `submission_id` |
| Card data, tokens, secrets | Never — a `[redacted]` sentinel if a field is unavoidable |
| Request bodies | Field names and sizes only, in debug |
| Full URLs with query strings containing a token | Path only |

The logger has a redaction filter keyed on field names (`email`, `phone`, `name`, `answer`, `token`,
`secret`, `card`, `cvv`), applied recursively, and a test asserting it strips a nested object.

---

## 5. Metrics

| Metric | Type | Labels | Why |
|---|---|---|---|
| `http_requests_total` | counter | route, method, status | Baseline |
| `http_request_duration_ms` | histogram | route, method | p50/p95/p99 per route |
| `availability_duration_ms` | histogram | staff_count_bucket | The critical path |
| `availability_cache_hit_ratio` | gauge | — | Cache health |
| `booking_attempts_total` | counter | outcome (`confirmed`, `slot_taken`, `validation`, `payment_required`, `error`) | The funnel's truth |
| `booking_conflicts_total` | counter | — | Must be low; a spike means availability is stale or holds are failing |
| `payments_total` | counter | kind, status | Money |
| `payment_orphans_total` | counter | — | Must be 0 |
| `outbox_oldest_age_seconds` | gauge | — | Dispatch health |
| `jobs_dead_total` | counter | kind | Poison jobs |
| `notifications_total` | counter | channel, status | Delivery health |
| `sync_lag_seconds` | gauge | provider | Calendar freshness |
| `db_pool_in_use` | gauge | — | Saturation |
| `rls_denied_total` | counter | table | A spike is either a bug or an attack |
| `tenant_active_members` | gauge | — | Product health |

### 5.1 Alerts (page vs ticket)

| Alert | Threshold | Severity |
|---|---|---|
| 5xx rate | > 1% over 5 min | page |
| p95 latency, availability route | > 800 ms over 10 min | page |
| `booking_conflicts_total` rate | > 5/min | page (availability is lying) |
| `payment_orphans_total` | > 0 | page |
| `outbox_oldest_age_seconds` | > 300 | page |
| `jobs_dead_total` | any increase | ticket |
| `sync_lag_seconds` | > 1800 | ticket |
| `db_pool_in_use` | > 85% over 5 min | ticket |
| `rls_denied_total` | > 50/min | ticket (investigate) |
| Notification failure rate | > 2% over 30 min | ticket |
| tzdata age | > 2 releases | ticket |

---

## 6. Tracing

OpenTelemetry spans for: HTTP request → route handler/action → domain function → SQL query → external call.
Every span carries `tenant_id` and `route`. Sampling: 10% baseline, 100% for errors and for the booking
commit path.

A single trace of a booking must show: the availability query, the transaction with its statements, the
outbox insert, the Stripe call, and the total. If it does not, the instrumentation is incomplete.

---

## 7. Error reporting

Sentry, with the same redaction rules as logging. Errors are grouped by a fingerprint that includes the
domain error code, so `SLOT_TAKEN` is not one giant bucket but is instead not an error at all — expected
outcomes are not reported as errors. Only unexpected exceptions and 5xx reach Sentry.

Each error page shows a short reference id derived from the Sentry event id, so a support conversation can
be resolved by asking for the reference.

---

## 8. Health and readiness

| Endpoint | Returns |
|---|---|
| `/api/health` | `{ status, version, commit, tzdata, db: 'ok' }` — 200 if the process is alive and the DB answers within 500 ms |
| `/api/ready` | 200 only when the DB is reachable, migrations are current, and tzdata is loadable |

Migrations-current check is deliberate: a half-deployed schema is the most common cause of a subtle
production bug, and it is worth one query on a health check.

---

## 9. Incident playbooks

Each is one page, in `docs/runbooks/`, and is rehearsed before a phase is considered production-ready.

| Incident | First action | Then |
|---|---|---|
| Double booking reported | Confirm the constraint exists and is not `NOT VALID`; find both rows | If the constraint is missing, add it; if it exists, the rows were inserted with the constraint disabled — an ops task |
| Payments succeeded but no appointment | Run `payments.orphans` manually | Complete or refund each; find the code path that skipped the outbox |
| Notifications not sending | Check `outbox_oldest_age_seconds` and `jobs_dead_total` | Restart the runner; requeue dead jobs after fixing the cause |
| Availability empty for a tenant | Check rules, overrides, time off, and location hours for the date | The staff-facing message names which rule removed the day |
| Booking page slow | Check `availability_cache_hit_ratio` and p95 | If the query is the cost, examine the plan; never "add a cache" before measuring |
| Stripe webhook failing | Read the webhook log; verify the signing secret | Replay from the Stripe dashboard after the fix |
| Data breach suspicion | Rotate `SUPABASE_SERVICE_ROLE_KEY` and `ENCRYPTION_KEY`'s wrapping key if applicable; revoke all sessions | Preserve logs; notify per the documented policy |
| Database at capacity | Check the top queries by total time | Add the missing index; only then consider scaling |
