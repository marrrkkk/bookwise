# REST API — Endpoint Catalogue

**Status:** Normative · **Owner:** `06-api` · **Base:** `/api/v1` · **Auth:** Bearer API key (except where marked public)

A `✎` marks a key capability. A `⚡` marks an endpoint that needs `Idempotency-Key`. `∅` marks public (no
key, CORS open, rate-limited by IP).

---

## 1. Booking page (public reads)

These are read-only, unauthenticated and cached. They exist for the widget and for partner sites that
want to render a tenant's bookable catalogue.

| Method | Path | Returns |
|---|---|---|
| `GET` | `/public/{tenant_slug}` | The tenant's public profile: name, branding, contact, hours, locations, policies summary |
| `GET` | `/public/{tenant_slug}/services` | Public services with duration, price, category, staff who deliver them |
| `GET` | `/public/{tenant_slug}/staff` | Bookable staff with title, bio, avatar, colour, services |
| `GET` | `/public/{tenant_slug}/reviews?limit=&cursor=` | Published reviews, newest first |
| `GET` | `/public/{tenant_slug}/availability?service_id=&staff_profile_id=&from=&to=&timezone=` | Slot map (§2) |
| `POST` | `/public/{tenant_slug}/bookings` ⚡ | Create a guest booking (the same path the booking page uses server-side) |
| `GET` | `/public/{tenant_slug}/bookings/{reference}?token=` | A booking by reference and manage token |
| `POST` | `/public/{tenant_slug}/bookings/{reference}/cancel` ⚡ | Cancel within policy, with the outcome previewed in `?preview=true` |
| `POST` | `/public/{tenant_slug}/bookings/{reference}/reschedule` ⚡ | Reschedule |

### 1.1 `GET /public/{slug}/availability`

**Query**

| Param | Required | Notes |
|---|---|---|
| `service_id` | yes | — |
| `staff_profile_id` | no | Omit or `any` for "any available" |
| `from`, `to` | yes | Dates; `to - from ≤ 60 days` |
| `timezone` | no | IANA; defaults to the location's zone. Affects **display only** |

**Response**

```json
{
  "data": {
    "timezone": "Asia/Manila",
    "service": { "id": "…", "name": "Haircut", "duration_minutes": 45,
                 "price": { "amount_minor": 4500, "currency": "PHP" } },
    "days": [
      { "date": "2026-12-16", "count": 6,
        "groups": [
          { "label": "morning", "slots": [
              { "start_at": "2026-12-16T01:00:00Z", "local_time": "09:00",
                "staff_options": 2 }
          ]},
          { "label": "afternoon", "slots": [ … ] }
        ] }
    ],
    "next_available_date": "2026-12-18"
  },
  "meta": { "generated_at": "2026-12-14T09:00:00Z", "cache_ttl_seconds": 30 }
}
```

`staff_options` is the number of staff free at that instant; the client must not pick the staff member —
the server does (§3.4 of `05-scheduling-engine.md`).

### 1.2 `POST /public/{slug}/bookings`

```json
{
  "service_id": "…",
  "staff_profile_id": "…",            // omit for "any"
  "start_at": "2026-12-16T07:15:00Z",
  "addon_ids": ["…"],
  "client": {
    "first_name": "Nadia",
    "email": "nadia@example.com",
    "phone": "+639171234567"
  },
  "intake_form_id": null,
  "policy_version_id": "…",
  "terms_hash": "sha256:…",
  "attribution": { "source": "instagram", "campaign": "dec-promo" },
  "session_key": "…"
}
```

**201**

```json
{
  "data": {
    "id": "…",
    "reference": "bw_9K3M7Q2X",
    "status": "confirmed",
    "start_at": "2026-12-16T07:15:00Z",
    "end_at": "2026-12-16T08:00:00Z",
    "timezone": "Asia/Manila",
    "service": { "id": "…", "name": "Haircut", "duration_minutes": 45,
                 "price": { "amount_minor": 4500, "currency": "PHP" } },
    "staff": { "id": "…", "display_name": "Marco R.", "avatar_url": "…" },
    "location": { "id": "…", "name": "High St", "address_line1": "12 High St",
                  "city": "Manila", "timezone": "Asia/Manila" },
    "payment": {
      "mode": "save_card",
      "client_secret": "pi_…_secret_…",
      "amount_due_at_visit": { "amount_minor": 4500, "currency": "PHP" }
    },
    "manage_url": "https://app.bookwise.app/b/acme/manage/9K3M…",
    "policy": { "version_id": "…", "terms_hash": "sha256:…",
                "free_cancellation_hours": 24,
                "late_fee": { "type": "percent", "value_bps": 5000 } }
  }
}
```

**409 `slot_taken`** returns `details.alternatives` with up to three nearest candidates, so the client can
re-offer without a second round trip.

**Note on `payment.mode`:** `"save_card"` means the appointment is confirmed and a SetupIntent must be
confirmed client-side; `"charge_now"` means a PaymentIntent must be confirmed; `"none"` means no payment
step. The mode is decided by the server from the service's deposit configuration and the client's flags —
never by the client (§3 of `06-payments.md`).

---

## 2. Appointments

| Method | Path | Capability |
|---|---|---|
| `GET` | `/appointments` | `appointment:read:*` |
| `GET` | `/appointments/{id}` | `appointment:read:*` |
| `POST` | `/appointments` ⚡ | `appointment:write:all` |
| `PATCH` | `/appointments/{id}` | `appointment:write:all` |
| `POST` | `/appointments/{id}/confirm` | `appointment:status:*` |
| `POST` | `/appointments/{id}/check-in` | `appointment:status:*` |
| `POST` | `/appointments/{id}/complete` | `appointment:status:*` |
| `POST` | `/appointments/{id}/no-show` | `appointment:status:*` |
| `POST` | `/appointments/{id}/cancel` ⚡ | `appointment:cancel:*` |
| `GET` | `/appointments/{id}/cancellation-preview` | `appointment:read:*` |
| `POST` | `/appointments/{id}/reschedule` ⚡ | `appointment:move:*` |
| `GET` | `/appointments/{id}/transitions` | `appointment:read:*` |
| `POST` | `/appointments/series` ⚡ | `appointment:write:all` |
| `GET` | `/appointments/export.ics?staff_profile_id=&from=&to=` | `appointment:read:*` |

### 2.1 `GET /appointments`

Query: `from`, `to` (required, ≤ 366 days), `staff_profile_id` (repeatable), `location_id`, `service_id`,
`status` (repeatable), `client_id`, `q` (client name/email fragment), `sort` ∈ `start_at|-start_at|created_at|-created_at`,
`limit`, `cursor`, `fields`.

### 2.2 The appointment resource

```json
{
  "id": "…",
  "tenant_id": "…",
  "location":  { "id": "…", "name": "High St" },
  "service":   { "id": "…", "name": "Haircut", "duration_minutes": 45 },
  "staff":     { "id": "…", "display_name": "Marco R.", "color": "data-2" },
  "client":    { "id": "…", "first_name": "Nadia", "last_name": null,
                 "email": "nadia@example.com", "phone": "+639171234567",
                 "no_show_count": 0, "is_blocked": false },
  "start_at": "2026-12-16T07:15:00Z",
  "end_at": "2026-12-16T08:00:00Z",
  "occupied_start_at": "2026-12-16T07:00:00Z",
  "occupied_end_at": "2026-12-16T08:15:00Z",
  "timezone": "Asia/Manila",
  "status": "confirmed",
  "source": "public",
  "dst_ambiguous": false,
  "price": {
    "service": { "amount_minor": 4000, "currency": "PHP" },
    "addons":  { "amount_minor": 500,  "currency": "PHP" }
  },
  "payment_summary": {
    "paid_minor": 0,
    "due_at_visit_minor": 4500,
    "method_on_file": { "brand": "visa", "last4": "4242" },
    "policy": { "version_id": "…", "free_cancellation_hours": 24 }
  },
  "client_note": null,
  "internal_note": "prefers clippers #2",
  "series_id": null,
  "rescheduled_to_id": null,
  "created_at": "2026-12-14T09:12:00Z",
  "confirmed_at": "2026-12-14T09:12:00Z",
  "checked_in_at": null,
  "completed_at": null,
  "no_show_at": null,
  "cancelled_at": null,
  "cancelled_by": null,
  "links": {
    "self": "/api/v1/appointments/…",
    "visit": null,
    "client": "/api/v1/clients/…"
  }
}
```

`price` is a **snapshot**: it never changes when the service's price changes. `internal_note` is omitted
for roles without `appointment:read:all` and is never returned to a client account.

### 2.3 `GET /appointments/{id}/transitions`

The UI uses this to render exactly the actions that are valid now, rather than hiding greyed-out buttons.

```json
{ "data": { "current": "confirmed",
            "allowed": [
              { "to": "in_progress", "action": "check_in",
                "requires": [],
                "label": "Check in" },
              { "to": "cancelled", "action": "cancel",
                "requires": ["appointment:cancel:all"],
                "label": "Cancel",
                "consequence_preview": "/api/v1/appointments/…/cancellation-preview" },
              { "to": "no_show", "action": "mark_no_show",
                "requires": [], "label": "No-show",
                "available_from": "2026-12-16T08:00:00Z" }
            ] } }
```

`available_from` is how the UI knows a no-show is not yet markable, instead of the user discovering it.

### 2.4 `POST /appointments/{id}/cancel`

Body: `{ "reason": "…", "acknowledge_fee": true }`.

If the policy outcome is a fee and `acknowledge_fee` is absent, the response is `422 policy_violation` with
the outcome in `details`, and nothing is changed. This is principle 4 at the API level: the caller cannot
accidentally incur a charge.

---

## 3. Clients

| Method | Path | Capability |
|---|---|---|
| `GET` | `/clients` | `client:read:*` |
| `GET` | `/clients/{id}` | `client:read:*` |
| `POST` | `/clients` | `client:write` |
| `PATCH` | `/clients/{id}` | `client:write` |
| `POST` | `/clients/{id}/block` · `/unblock` | `client:write` |
| `POST` | `/clients/{id}/merge` | `client:delete` |
| `DELETE` | `/clients/{id}` | `client:delete` |
| `GET` | `/clients/{id}/appointments` | `client:read:*` |
| `GET` | `/clients/{id}/visits` | `sale:read:*` |
| `GET` | `/clients/{id}/notes` · `POST` · `PATCH` · `DELETE` | `client:*` |
| `GET` | `/clients/{id}/packages` | `sale:read:*` |
| `GET` | `/clients/{id}/forms` | `client:read:*` |
| `GET` | `/clients/{id}/export` | `client:delete` (owner) |

`GET /clients` query: `q` (name/email/phone), `tags`, `blocked`, `has_upcoming`, `sort`
∈ `name|created_at|-last_visit|lifetime_value`, `limit`, `cursor`.

The client resource includes a `stats` block computed from `client_stats`:

```json
"stats": { "completed_visits": 12, "no_shows": 1,
           "first_visit_at": "2024-03-02T…Z", "last_visit_at": "2026-11-20T…Z",
           "lifetime_value": { "amount_minor": 54000, "currency": "PHP" } }
```

---

## 4. Services, staff, availability

| Method | Path | Capability |
|---|---|---|
| `GET`/`POST` | `/services` | `service:read` / `service:write` |
| `GET`/`PATCH`/`DELETE` | `/services/{id}` | `service:read` / `service:write` |
| `POST` | `/services/{id}/archive` · `/restore` | `service:write` |
| `GET`/`POST` | `/service-categories` | `service:read` / `service:write` |
| `GET`/`POST` | `/addons` | `service:read` / `service:write` |
| `GET`/`POST` | `/resources` | `service:read` / `service:write` |
| `GET`/`POST` | `/members` | `team:read` / `team:write` |
| `PATCH`/`DELETE` | `/members/{id}` | `team:write` |
| `PATCH` | `/members/{id}/role` | `team:role` |
| `GET` | `/staff` (bookable staff only) | `appointment:read:*` |
| `PUT` | `/staff/{id}/services` (replace the whole assignment set) | `team:write` |
| `GET`/`PUT` | `/staff/{id}/availability` (weekly rules, whole set) | `availability:*` |
| `GET`/`POST`/`DELETE` | `/staff/{id}/overrides` | `availability:*` |
| `GET`/`POST` | `/staff/{id}/time-off` | `availability:*` |
| `POST` | `/time-off/{id}/approve` · `/decline` | `availability:write:all` |
| `GET`/`POST` | `/calendar-blocks` | `availability:write:own` |
| `GET` | `/staff/{id}/availability-preview?service_id=&from=&to=` | `availability:read:all` |
| `POST` | `/holds` ⚡ | public (session key) |
| `DELETE` | `/holds/{id}` | public (session key) |

`GET /staff/{id}/availability-preview` returns the same shape as the public availability endpoint plus a
`blocking` array naming, for each interval that is not offered, which rule removed it:

```json
"blocking": [
  { "interval": { "start": "2026-12-16T04:00:00Z", "end": "2026-12-16T05:00:00Z" },
    "reason": "time_off", "reference_id": "…" },
  { "interval": { … }, "reason": "external_busy", "reference_id": null },
  { "interval": { … }, "reason": "appointment", "reference_id": "…" }
]
```

This is what makes "why isn't this slot showing?" answerable in the UI without a support ticket. It is also
the single most useful endpoint for debugging, and it is why the availability function returns its blocking
reasons internally even when the public endpoint discards them.

---

## 5. Visits and payments

| Method | Path | Capability |
|---|---|---|
| `GET` | `/visits` | `sale:read:*` |
| `GET` | `/visits/{id}` | `sale:read:*` |
| `POST` | `/visits` ⚡ (open a visit for an appointment) | `sale:write:*` |
| `PATCH` | `/visits/{id}` (lines, discount, tip — while `open`) | `sale:write:*` |
| `POST` | `/visits/{id}/finalise` ⚡ | `sale:write:*` |
| `POST` | `/visits/{id}/payments` ⚡ | `sale:write:*` |
| `GET` | `/visits/{id}/invoice` | `sale:read:*` |
| `POST` | `/payments/{id}/refund` ⚡ | `sale:refund` |
| `GET` | `/payments` | `sale:read:*` |
| `GET` | `/payouts` | `sale:read:*` |
| `POST` | `/payment-methods/setup-intent` | public (after booking) |

Visit resource (abridged):

```json
{
  "id": "…",
  "appointment_id": "…",
  "client": { "id": "…", "first_name": "Nadia" },
  "staff": { "id": "…", "display_name": "Marco R." },
  "status": "open",
  "lines": [
    { "id": "…", "kind": "service", "description": "Haircut", "quantity": 1,
      "unit_price": { "amount_minor": 4000, "currency": "PHP" },
      "amount":     { "amount_minor": 4000, "currency": "PHP" } },
    { "id": "…", "kind": "deposit_applied", "description": "Deposit paid",
      "amount": { "amount_minor": -1500, "currency": "PHP" } }
  ],
  "totals": {
    "subtotal": { "amount_minor": 4000, "currency": "PHP" },
    "discount": { "amount_minor": 0,    "currency": "PHP" },
    "tax":      { "amount_minor": 320,  "currency": "PHP" },
    "tip":      { "amount_minor": 0,    "currency": "PHP" },
    "total":    { "amount_minor": 2820, "currency": "PHP" }
  },
  "payments": [
    { "id": "…", "kind": "deposit", "status": "succeeded",
      "amount": { "amount_minor": 1500, "currency": "PHP" },
      "method": "card", "brand": "visa", "last4": "4242" }
  ]
}
```

---

## 6. Reports

| Method | Path | Capability |
|---|---|---|
| `GET` | `/reports/summary?from=&to=&location_id=` | `insights:read` |
| `GET` | `/reports/occupancy?from=&to=&group_by=staff\|service\|location` | `insights:read` |
| `GET` | `/reports/revenue?from=&to=&group_by=day\|week\|month\|service\|staff` | `insights:read` |
| `GET` | `/reports/funnel?from=&to=` | `insights:read` |
| `GET` | `/reports/retention?from=&to=` | `insights:read` |
| `GET` | `/reports/no-shows?from=&to=`. | `insights:read` |
| `GET` | `/reports/payouts?from=&to=` | `sale:read:*` |
| `GET` | `/reports/{name}/export.csv?from=&to=` | `insights:read` |

Metric definitions are in `07-workflows/07-reporting.md`; the API returns exactly those figures, with the
definition's `as_of` timestamp so a dashboard can state its staleness.

---

## 7. Settings and platform

| Method | Path | Capability |
|---|---|---|
| `GET`/`PATCH` | `/settings/business` | `settings:read` / `settings:write` |
| `GET`/`POST` | `/settings/locations` | `settings:read` / `settings:write` |
| `PATCH`/`DELETE` | `/settings/locations/{id}` | `settings:write` |
| `GET`/`PATCH` | `/settings/booking` | `settings:read` / `settings:write` |
| `GET`/`POST` | `/settings/cancellation-policies` (insert = new version) | `settings:read` / `settings:write` |
| `POST` | `/settings/cancellation-policies/preview` (affected bookings) | `settings:read` |
| `GET`/`POST` | `/settings/tax-rates` | `service:read` / `service:write` |
| `GET`/`POST` | `/settings/discount-codes` | `service:write` |
| `GET`/`POST` | `/packages` · `/memberships` · `/gift-cards` | per module |
| `GET`/`PATCH` | `/settings/notifications/templates` | `settings:write` |
| `POST` | `/settings/notifications/templates/{id}/test` | `settings:write` |
| `GET` | `/settings/notifications/deliveries` | `settings:read` |
| `GET` | `/settings/integrations` | `settings:read` |
| `POST` | `/settings/integrations/calendar/google/connect` | `settings:write` |
| `DELETE` | `/settings/integrations/calendar/{connection_id}` | `settings:write` |
| `GET`/`POST` | `/settings/api-keys` | `platform:write` |
| `DELETE` | `/settings/api-keys/{id}` | `platform:write` |
| `GET`/`POST` | `/settings/webhooks` | `platform:write` |
| `GET` | `/settings/webhooks/{id}/deliveries` | `platform:read` |
| `POST` | `/settings/webhooks/{id}/deliveries/{delivery_id}/replay` | `platform:write` |
| `POST` | `/settings/payments/connect` | `settings:payments` |
| `GET` | `/settings/payments/status` | `settings:read` |
| `POST` | `/settings/export` | `settings:danger` |
| `DELETE` | `/settings/tenant` | `settings:danger` |

---

## 8. Endpoint count and phase distribution

| Phase | Endpoints added | Cumulative |
|---|---|---|
| 3 | 12 (members, locations, business settings) | 12 |
| 4 | 14 (services, categories, addons, resources, booking settings) | 26 |
| 5 | 8 (public reads, availability, booking commit, hold) | 34 |
| 6 | 12 (appointments, transitions, availability editor, preview) | 46 |
| 7 | 16 (clients, notes, forms, walk-in) | 62 |
| 8 | 14 (cancel, reschedule, policies, notifications, calendar) | 76 |
| 9 | 16 (visits, payments, refunds, taxes, discounts, payouts) | 92 |
| 10 | 8 (reports) | 100 |
| 11 | 12 (packages, memberships, gift cards) | 112 |
| 12 | 14 (api keys, webhooks, waitlist, reviews, ops) | 126 |

Every endpoint listed is required. An endpoint added during implementation that is not in this document is
added here first — the catalogue is the contract, and a contract nobody wrote down is a rumour.
