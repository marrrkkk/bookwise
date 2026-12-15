# Jobs, Notifications and the Outbox

**Status:** Normative · **Owner:** `04-architecture` · **ADR:** 0007

---

## 1. Why Postgres is the queue

A booking commit must do five things atomically: write the appointment, write the hold's removal, record
the policy agreement, enqueue the confirmation message, and enqueue the calendar sync. If the message
enqueue is a call to an external queue, there is a window where the appointment exists and the message is
lost — and the opposite, where the message is sent for a booking that rolled back.

Enqueuing into a table **inside the same transaction** removes both windows. `SELECT … FOR UPDATE SKIP
LOCKED` gives multiple workers without a broker. The costs are honest: polling latency (mitigated by
`LISTEN/NOTIFY` for immediate dispatch) and table growth (mitigated by an archival job).

---

## 2. Tables

```sql
-- Transactional side effects, written in the same transaction as the state change.
create table outbox_events (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references tenants(id),
  type           text not null,             -- 'appointment.created', …
  payload        jsonb not null,
  aggregate_id   uuid,                      -- for ordering per aggregate
  created_at     timestamptz not null default now(),
  dispatched_at  timestamptz,
  attempts       int not null default 0,
  last_error     text
);

-- Durable scheduled work.
create table jobs (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid references tenants(id),
  kind            text not null,            -- 'notify.send', 'sync.pull', 'hold.expire', …
  run_at          timestamptz not null,
  dedupe_key      text unique,              -- idempotency; e.g. 'reminder:{appt}:{tmpl}:{channel}'
  payload         jsonb not null,
  state           text not null default 'queued',  -- queued|running|done|failed|dead
  attempts        int not null default 0,
  max_attempts    int not null default 8,
  locked_by       text,
  locked_until    timestamptz,
  last_error      text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
```

**`dedupe_key` is mandatory on every job.** A reminder for (appointment, template, channel) can be
enqueued any number of times and will run once. This is the single control that prevents the
double-text failure (F4 in `02-research/workflows-research.md` §3).

---

## 3. Dispatch loop

```
loop every 1s (and immediately on LISTEN 'job_available'):
  BEGIN
    select * from jobs
      where state = 'queued' and run_at <= now()
      order by run_at
      limit 20
      for update skip locked
  COMMIT

  for each job:
    UPDATE state='running', locked_by=$worker, locked_until=now()+interval '5 min'
    run handler(job)
      success → state='done'
      retryable error → attempts+1, state='queued',
                        run_at = now() + backoff(attempts), locked_*=null
      permanent error → state='dead', last_error, alert if kind is critical
  END
```

| Rule | Value |
|---|---|
| Backoff | `min(2^attempts seconds, 1 hour)` with ±20% jitter |
| Max attempts | 8 for notifications, 12 for sync, 3 for jobs that charge money (a repeated off-session charge must not be automatic) |
| Stuck recovery | A sweeper resets `running` jobs whose `locked_until` has passed |
| Poison jobs | After `max_attempts`, `state='dead'` and an ops row appears. A dead job is never silently dropped |
| Ordering | Per `aggregate_id`, the outbox dispatcher processes in `created_at` order by taking one event per aggregate at a time |
| Throughput | One worker handles ~200 jobs/s; the v1 design point needs < 5/s. Two workers for redundancy |

### 3.1 Time-windowed jobs (failure F14)

A reminder whose window has passed is **skipped**, never sent late:

```
notify.send(reminder, appointment, template, channel):
  if appointment.start_at - now() < template.min_lead   → skip, record 'skipped_late'
  if appointment.status not in (pending, confirmed)     → skip, record 'skipped_status'
  if now outside quiet hours and template.respect_quiet  → defer to the next allowed instant (max 1 defer)
```

Sending a "your appointment is in 2 hours" text six hours after an outage is worse than not sending it.

---

## 4. Job catalogue

| Kind | Schedule | Purpose |
|---|---|---|
| `hold.expire` | every 60 s | Delete expired `slot_holds`; emit `slot.released` |
| `appointment.expire_pending` | every 5 min | Cancel `pending` appointments past their payment window |
| `appointment.auto_complete` | every 15 min | `confirmed` past `end_at + grace` with no staff action → prompt, **not** auto-complete; after 24 h, mark `completed` with `auto_completed=true` |
| `notify.send` | queued | Render and deliver one message on one channel |
| `notify.schedule_appointment` | on create/reschedule/cancel | Enqueue the reminder jobs for all enabled templates |
| `sync.pull` | every 5 min per connected member, plus webhook-triggered | Incremental calendar pull |
| `sync.watch_renew` | daily 02:00 | Renew Google/Microsoft watch channels at 80% lifetime |
| `waitlist.offer` | on `slot.released` | Offer the slot to matching waitlist entries in order |
| `waitlist.expire_offers` | every 5 min | Expire offers not accepted in the window |
| `review.request` | `appointment.completed` + 2 h | Send a review request |
| `booking.reminder_rebook` | daily | Optional rebooking nudge for clients past their usual interval |
| `membership.renew` | hourly | Renew subscriptions due, grant credits, charge |
| `reports.refresh` | every 5 min | Refresh the insights materialised views |
| `payments.reconcile` | daily 03:00 tenant-local | See `06-payments.md` §8 |
| `payments.orphans` | hourly | Paid-but-unbooked sweep |
| `data.export` | on request | Build a tenant or client export, email a link |
| `audit.prune`, `jobs.archive` | daily 04:00 | Retention: `jobs` older than 90 days, `webhook_deliveries` older than 30 days |

---

## 5. Notification system

### 5.1 Model

```
notification_templates (tenant_id, event, channel, subject, body_html, body_text, enabled,
                        send_offset_minutes, respect_quiet_hours, min_lead_minutes, version)
notification_deliveries (tenant_id, appointment_id?, client_id?, channel, template_id, template_version,
                         to_address, status, provider, provider_message_id, error, attempts,
                         sent_at, dedupe_key)
```

| Decision | Value |
|---|---|
| Templates are per-tenant, per-event, per-channel, versioned | A tenant may reword everything; the version is recorded so a receipt can be re-rendered exactly |
| Defaults are seeded at tenant creation | A new tenant has working emails without touching anything |
| Variables | A closed set, documented in the template editor with a preview: `{{client.first_name}}`, `{{appointment.date}}`, `{{appointment.time}}`, `{{appointment.timezone}}`, `{{service.name}}`, `{{staff.name}}`, `{{business.name}}`, `{{business.address}}`, `{{manage_url}}`, `{{policy_text}}`, `{{amount_due}}` |
| No arbitrary code | Variables only; a typo renders as an empty string and is flagged in the preview |
| Quiet hours | Default 21:00–08:00 in the **client's** inferred zone (from the location), applied to SMS only; email is exempt |
| Opt-out | Per client, per channel, recorded with a timestamp and source; transactional messages (confirmation, cancellation by the business) are always allowed and marked as such |
| Email from | `{business name} <bookings@{tenant-slug}.bookwise.app>` with `reply-to` set to the business's email if configured |

### 5.2 Event → channel matrix (defaults)

| Event | Email | SMS | Timing |
|---|---|---|---|
| Booking confirmed | ✓ | ✓ (if opted in) | immediate |
| Reminder | ✓ | ✓ | 24 h before, and 2 h before for SMS |
| Rescheduled (by client) | ✓ | ✓ | immediate |
| Rescheduled (by business) | ✓ | ✓ | immediate |
| Cancelled | ✓ | ✓ | immediate |
| Late-cancellation fee charged | ✓ | — | immediate |
| No-show fee charged | ✓ | — | immediate |
| Receipt | ✓ | — | after checkout |
| Review request | ✓ | ✓ | 2 h after completion |
| Waitlist offer | ✓ | ✓ | immediate, with a 30-min accept window |
| Pre-visit form reminder | ✓ | — | 48 h before, if a required form is incomplete |

**SMS is off by default.** Turning it on is a per-tenant action in Settings with a stated cost
(`~$0.04 per message`) — because an owner who is surprised by a bill stops trusting the product.

### 5.3 Rendering

- Email: React Email components, rendered server-side, inlined CSS, 560 px, a plain-text alternative
  auto-generated from the same data, `List-Unsubscribe` on non-transactional mail.
- The design system's tokens are the source of colours for email too — one token file, two renderers.
  Email cannot use OKLCH, so the tokens module also emits an sRGB fallback map at build time
  (`scripts/gen-email-tokens.ts`).
- SMS: plain text, ≤ 160 characters for a single segment where possible; the segment count is shown in the
  template editor.

### 5.4 Delivery attempts and reporting

| Status | Meaning |
|---|---|
| `queued` | In the jobs table |
| `sent` | Handed to the provider |
| `delivered` | Provider webhook: accepted by the receiving server / handset |
| `bounced` | Hard bounce → flag the client's email, stop sending, notify the business |
| `failed` | Transient provider error; the job retries |
| `skipped_late` | Its window passed during an outage (F14) |
| `skipped_status` | The appointment is no longer in a state that warrants the message |
| `suppressed` | Opt-out or a complaint |

Every row is visible to the business in Settings → Notifications → Delivery log, because "I never got a
confirmation" is the most common support ticket in this product category, and the answer should be a
visible record, not a guess.

---

## 6. Outbound webhooks

| Property | Value |
|---|---|
| Registration | Per tenant, up to 10 endpoints, each with an event-type subscription list |
| Signing | `X-Bookwise-Signature: t={unix},v1={hex hmac-sha256 of "{t}.{body}"}` with the endpoint's secret |
| Replay protection | Receivers compare `t` to their clock; documented tolerance 5 minutes |
| Delivery | 10 s timeout, 3 retries with backoff (1 m, 5 m, 30 m), then `failed` |
| Ordering | At-least-once; the payload carries `id` and `occurred_at`; receivers must be idempotent |
| Payload | `{ id, type, occurred_at, api_version, tenant_id, data: {…} }` — the same shape as `06-api/02-rest-endpoints.md` resources |
| Log | Every attempt stored in `webhook_deliveries` with status, duration, and response body (first 2 KB) — visible in Settings, with a "Replay" action |
| Secret rotation | Two active secrets during a rotation window |

---

## 7. The staff-facing notification surface

The product must not become a source of noise. Inside `/app` there is exactly one notification mechanism:

| Signal | Where | Loudness |
|---|---|---|
| A new booking arrived | The calendar updates; the row appears with a 2 s highlight | Silent |
| A booking was cancelled | Same, plus a subtle row in a "Changes today" sheet reachable from the top bar badge | Badge count only |
| A payment failed | A persistent banner on the affected appointment and in Sales | Banner |
| A calendar sync conflict | A banner on the calendar with a count and a link to the list | Banner |
| A message could not be delivered | In Settings → Notifications only | Silent |
| Bookwise product news | **Nowhere in `/app`.** Email only, opt-in | — |

No modal interruptions. No toasts for things the user did not do. The badge, the banner and the highlighted
row are the whole system.

---

## 8. Operational visibility

| Metric | Alert |
|---|---|
| `outbox_events` oldest undispatched age | > 60 s → page |
| `jobs` where `state='dead'` | any increase → ticket |
| Job failure rate by kind | > 5% over 15 min → page |
| Notification delivery failure rate | > 2% over 30 min → ticket |
| Webhook endpoint failure rate per tenant | > 50% over 1 h → notify the tenant in-app |
| Average job latency (`run_at` → start) | > 30 s → ticket |
| Pending appointments older than their window | any → ticket (indicates a broken expiry job) |

The `/ops/jobs` screen exposes the same data for humans: filters by kind, state, tenant; a job's payload,
attempts, last error; a manual retry. Support cannot answer "did the text go out?" any other way.
