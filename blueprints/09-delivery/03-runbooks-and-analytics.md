# Runbooks and Analytics Event Schema

**Status:** Normative · **Owner:** `09-delivery`

---

## 1. Analytics event schema

The product's own events. These are how the success metrics in `01-product/product-definition.md` §8 are
measured, so an event that does not exist is a metric that cannot be measured.

### 1.1 Rules

| Rule | Detail |
|---|---|
| One event per user intent | Never a single `click` event with a payload describing what was clicked |
| `snake_case`, past tense | `booking_confirmed`, not `booking_confirm` |
| A closed property set per event | Documented here; an added property is an edit to this file |
| No personal data | No name, email, phone, address, birth date, free-text note, or form answer. A `client_id` is a hashed surrogate, never the raw id |
| No free text from the UI | Not a note, not a search term that might be a name |
| `tenant_id` is present on every event | Enables per-business analysis |
| `actor_type` on every event | `member`, `client`, `guest`, `api_key`, `system` |
| Server-side where it matters | Bookings, payments, cancellations are emitted server-side, so a blocked client cannot lose the event |
| Idempotent | An event carries a `dedupe_key` where a double fire is possible |

### 1.2 The events

| Event | Properties | Emitted |
|---|---|---|
| `tenant_signed_up` | `source`, `country` | Server |
| `onboarding_step_completed` | `step` (1–5), `skipped` (bool) | Client + server |
| `onboarding_completed` | `minutes_since_signup`, `services_created` | Server |
| `first_booking_received` | `hours_since_signup`, `service_count` | Server |
| `booking_page_viewed` | `has_service_param`, `referrer_host`, `is_embed` | Client |
| `service_selected` | `service_id`, `position_in_list`, `list_length` | Client |
| `staff_selected` | `choice` (`any` \| `specific`) | Client |
| `date_selected` | `days_from_today`, `slot_count` | Client |
| `slot_selected` | `hour_of_day`, `days_ahead` | Client |
| `slot_lost` | — | Client |
| `booking_started` | `payment_mode` | Server |
| `booking_confirmed` | `source`, `payment_mode`, `value_minor`, `currency`, `staff_choice` | Server |
| `booking_failed` | `code` | Server |
| `booking_cancelled` | `outcome_kind` (`free` \| `fee` \| `forfeit` \| `manual`), `fee_minor` | Server |
| `booking_rescheduled` | `hours_before_start`, `reschedules_used` | Server |
| `appointment_checked_in` | `minutes_relative_to_start` | Server |
| `appointment_completed` | `auto_completed` | Server |
| `appointment_no_show` | `fee_charged`, `auto` | Server |
| `client_created` | `source` | Server |
| `client_merged` | `moved_counts` (jsonb of counts) | Server |
| `client_blocked` | — | Server |
| `checkout_finalised` | `line_count`, `method`, `total_minor`, `tip_minor`, `discount_minor` | Server |
| `payment_succeeded` | `kind`, `method`, `provider`, `amount_minor` | Server |
| `payment_failed` | `kind`, `code` | Server |
| `refund_created` | `amount_minor`, `reason` | Server |
| `package_purchased` | `credits`, `amount_minor` | Server |
| `package_redeemed` | `credits_remaining` | Server |
| `membership_started` | `billing_period` | Server |
| `membership_cancelled` | `reason_category` | Server |
| `gift_card_issued` | `amount_minor` | Server |
| `review_received` | `rating`, `published` | Server |
| `waitlist_joined` | `has_preferred_staff` | Server |
| `waitlist_offer_accepted` | `minutes_since_offer` | Server |
| `calendar_view_used` | `view` (`day` \| `week` \| `month` \| `agenda`) | Client |
| `calendar_appointment_moved` | `via` (`drag` \| `keyboard` \| `menu`), `conflict` | Client + server |
| `availability_edit_blocked` | `affected_count` | Server |
| `notification_delivered` | `channel`, `status`, `template_event` | Server |
| `sync_conflict_shown` | `count` | Client |
| `admin_impersonation_started` | `operator_role`, `reason_category` | Server |
| `report_viewed` | `report`, `range_days` | Client |
| `report_exported` | `report`, `rows`, `format` | Server |
| `api_key_created` | `scopes_count` | Server |
| `webhook_delivery_failed` | `endpoint_id`, `status_code`, `attempt` | Server |

### 1.3 What is deliberately not tracked

| Not tracked | Why |
|---|---|
| Any client name, email, phone, or birthday | Personal data |
| Any form answer | Health-adjacent data |
| A search term | It is probably a name |
| The referral URL's query string | It can carry a client's identity |
| Device fingerprinting | Not needed, and a privacy liability |
| Session recording or heatmaps | Never |
| Mouse position, scroll depth | Not needed for any metric in §8 |

---

## 2. Runbooks

Each is one page, in `docs/runbooks/`, with the same five sections: **Symptom · First check · Decision tree ·
Escalate · Collect.**

### 2.1 A double booking is reported

| | |
|---|---|
| **Symptom** | Two appointments overlap for one staff member |
| **First check** | `select conname, convalidated from pg_constraint where conname like 'appointments%no_overlap'` |
| **If the constraint is missing or `convalidated = false`** | It was dropped or added `NOT VALID` and never validated: add or validate it, then find the rows and inform the affected businesses |
| **If the constraint exists and is valid** | The rows were inserted with the constraint disabled (`session_replication_role = replica`), by a script: find the script, fix it, and the two bookings are a business decision |
| **Escalate** | Any occurrence is a P1, because the database guarantee is the product's core promise |

### 2.2 A payment succeeded but no appointment exists

| | |
|---|---|
| **Symptom** | `payment_orphans_total > 0` |
| **First check** | `/ops/jobs` for the failed `payments.orphans` job; read its `last_error` |
| **Decision** | If the intent carries `metadata.appointment_ref`, complete the booking; if not, refund it |
| **Escalate** | If the sweep cannot decide, a human decides per case, and the client is emailed |
| **Collect** | The intent id, the metadata, the webhook events for it, and the code path |

### 2.3 Notifications are not sending

| | |
|---|---|
| **Symptom** | `outbox_oldest_age_seconds > 300` |
| **First check** | Is the job runner process alive? `outbox_events` with `dispatched_at is null` |
| **If the runner is down** | Restart it; the outbox drains; nothing is lost |
| **If the runner is up and the outbox is stuck** | One job is failing and blocking: find the `dead` jobs, fix the cause, requeue |
| **Escalate** | If the oldest is over 30 minutes, tell the affected tenants in-app |

### 2.4 A tenant reports no available slots

| | |
|---|---|
| **Symptom** | `/b/{slug}` shows no times on any date |
| **First check** | `GET /api/v1/staff/{id}/availability-preview` — it names the blocking reason per interval |
| **Decision tree** | `time_off` approved → intentional; `external_busy` → the sync; no working hours → the rules; the service has no staff → the assignment |
| **Escalate** | If the reason is `appointment` everywhere and the staff has hours, the engine has a bug: capture the tenant, the date, and the rules |

### 2.5 The booking page is slow

| | |
|---|---|
| **Symptom** | `http_request_duration_ms` p95 above the budget on the booking route |
| **First check** | The availability cache hit ratio; the query duration metric |
| **If the cache is cold** | The TTL is too short, or the cache key includes a changing parameter |
| **If the query is slow** | `EXPLAIN ANALYZE` it on a tenant of the affected size; check the GiST indexes exist and `enable_seqscan = off` |
| **Escalate** | Never add a cache before measuring the query |

### 2.6 Stripe webhooks are failing

| | |
|---|---|
| **Symptom** | 4xx on `/api/webhooks/stripe` |
| **First check** | The signature secret in the environment matches the dashboard's endpoint |
| **If 400 signatures** | Rotate the secret in both places; the missed events are replayable from the Stripe dashboard |
| **If 500** | Read the handler's log; it is a bug, and the events are replayable |

### 2.7 The database is at capacity

| | |
|---|---|
| **Symptom** | `db_pool_in_use > 85%` |
| **First check** | The top queries by total time; `pg_stat_user_tables` for sequential scans |
| **Decision** | A missing index is the usual cause; add it concurrently. A real growth problem is a scaling decision |
| **Escalate** | If the cause is an unindexed policy filter, that is a code defect, not a capacity problem |

### 2.8 A secret may be leaked

| | |
|---|---|
| **Symptom** | `bundle-guard` failure, a report, or a suspicious query |
| **First action** | Rotate the key (the service role, the Stripe secret, or the encryption key) and revoke all sessions |
| **Then** | Preserve the logs, determine the exposure window, and notify per the documented policy |
| **Never** | Investigate before rotating |

### 2.9 Restore from backup

| | |
|---|---|
| **Rehearsal** | Monthly, on staging, recorded with the restore duration |
| **Real** | Declare the incident, stop writes, restore to a new instance, verify with the smoke test, repoint, then reconcile the gap |
| **Never** | Restore over the primary |

---

## 3. The smoke test (after every production deploy)

Five minutes, by hand, in this order:

| # | Step | Expected |
|---|---|---|
| 1 | `GET /api/health` | 200, with the commit and the tzdata |
| 2 | Open a known tenant's booking page | The first date has slots |
| 3 | Make a test booking in a test tenant | Confirmed, with an email in the log |
| 4 | Open `/app/calendar` for the test tenant | The booking appears |
| 5 | Complete a visit with a cash payment | Finalised, with a numbered invoice |
| 6 | Open `/app/insights` | Numbers, not errors |
| 7 | Check the 5xx rate and the availability p95 for 5 minutes | Within budget |

A deploy without a smoke test is an unverified deploy, and the failure will be reported by a customer.

---

## 4. The weekly operational review

| Metric | Where | Action if out of range |
|---|---|---|
| 5xx rate | Dashboard | Investigate |
| p95 availability | Dashboard | Investigate, never cache first |
| Conflicts (`booking_conflicts_total`) | Dashboard | Any spike is an incident |
| Orphans | Dashboard | Any is an incident |
| Dead jobs | Dashboard | Ticket |
| Notification failure rate | Dashboard | Ticket |
| Outbox age | Dashboard | Page |
| tzdata age | `/api/health` | Ticket |
| Bundle budget trend | CI history | Ticket |
| Tenant churn, first-booking rate | Product analytics | Product decision |

---

## 5. On-call

| Severity | Response | Definition |
|---|---|---|
| **P1** | Immediate | Double bookings, payments succeeding without bookings, tenant data exposed, the booking flow down |
| **P2** | Within 2 hours | Notifications stalled, a provider outage, the booking page above 3× its budget |
| **P3** | Next business day | A report's number wrong, a non-critical provider limitation |
| **P4** | Backlog | A cosmetic defect, a documentation gap |

Every P1 has a written post-mortem within a week, naming the cause, the detection, the fix, and the
test that would have caught it. **A P1 without a new test is a P1 that will happen again.**
