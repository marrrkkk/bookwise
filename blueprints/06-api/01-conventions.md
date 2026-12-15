# API Conventions

**Status:** Normative · **Owner:** `06-api`

Three surfaces, deliberately separated by audience, not by fashion:

| Surface | Path | Consumer | Auth | Why it exists |
|---|---|---|---|---|
| **Server Actions** | `_actions` per route | Our own UI only | Session cookie, server-verified | No duplicated validation, no token in the browser, one round trip |
| **Public REST** | `/api/v1/*` | Partner integrations | API key (tenant-scoped) | A stable, documented contract |
| **Inbound webhooks** | `/api/webhooks/*` | Stripe, Google, Microsoft | Provider signature | — |

The booking page's availability reads use a **server action** for the initial render and
`GET /api/availability` only for the widget (which is cross-origin from the tenant's site).

---

## 1. Transport

| Property | Rule |
|---|---|
| Base | `https://app.bookwise.app/api/v1` |
| Format | JSON, UTF-8, `content-type: application/json` |
| Methods | `GET` (read), `POST` (create), `PATCH` (partial update), `DELETE` (where documented) |
| Casing | `snake_case` on the wire, matching the database and the domain |
| Timestamps | RFC 3339 with offset, always UTC `Z`: `2026-12-16T07:15:00Z`. A field that is a wall clock is named `local_time` |
| Dates | `YYYY-MM-DD` |
| Money | `{ "amount_minor": 4500, "currency": "USD" }` — never a bare number |
| Durations | `{ "minutes": 45 }` |
| Identifiers | UUID strings |
| Nullability | `null` is explicit; a field is omitted only when the client asked for a sparse response |
| Envelope | Resources are returned bare at the top level; lists are wrapped (§4) |

---

## 2. Authentication

### 2.1 API keys

```
Authorization: Bearer bw_live_7f3a9c21_<32 chars>
```

- Only the SHA-256 of the secret is stored; the prefix is stored in clear so a key is identifiable.
- The key is bound to one tenant and a fixed capability subset. **An API key can never exceed the
  capabilities of the role it was minted from** — v1 mints keys from a manager's capability set only.
- Every request runs with `app.actor_type='api_key'`, `app.tenant_id` from the key, so the same RLS
  policies apply as for a member.
- Rate limit: 600 requests/minute/key; `X-RateLimit-*` headers on every response; `429` with `Retry-After`.

### 2.2 Server actions

Not HTTP-addressable by design. Each action:
1. reads the session and tenant context (server-side, cookie-based);
2. asserts the capability;
3. parses input with the shared zod schema;
4. calls a domain function;
5. returns a discriminated result (§5.3) — never throws to the client.

---

## 3. Idempotency

| Rule | Detail |
|---|---|
| Mutating `POST` requests accept `Idempotency-Key` | A UUIDv4 supplied by the client |
| Behaviour | The first request is processed and its response stored for 24 h; a repeat with the same key returns the stored response with `Idempotent-Replay: true` |
| Scope | Per (key, tenant, route) |
| Storage | `idempotency_keys(key, tenant_id, route, request_hash, response_status, response_body, created_at)` — a table, because correctness must survive a restart |
| Mismatched payload | Same key, different body → `422 idempotency_key_reuse` |
| Required for | `POST /appointments`, `POST /appointments/{id}/cancel`, `POST /visits/{id}/payments`, `POST /refunds` |

Server actions get idempotency for free from the same mechanism where the double-submit risk is real
(booking commit, payment) by generating the key on the client before submit.

---

## 4. Pagination, filtering, sorting

### 4.1 Lists

```json
{
  "data": [ … ],
  "meta": {
    "has_more": true,
    "next_cursor": "eyJpZCI6Ii4uLiIsInN0YXJ0X2F0IjoiLi4uIn0",
    "total_estimated": 1284
  }
}
```

| Property | Rule |
|---|---|
| Pagination | Keyset (cursor), never offset. `?limit=` 1–100, default 25 |
| Cursor | Opaque base64 of the sort key tuple; must not be constructed by clients |
| `total_estimated` | Provided where cheap (a materialised count); omitted otherwise rather than computed expensively |
| Filtering | Query parameters named after the field: `?status=confirmed&staff_profile_id=…&from=2026-12-01&to=2026-12-31` |
| Multi-value | Repeated parameter (`?status=confirmed&status=pending`) |
| Sorting | `?sort=start_at`, `?sort=-start_at` (descending). A closed allow-list per endpoint; anything else is `400` |
| Date ranges | `from` inclusive, `to` inclusive for dates, excluded for instants. A range over 366 days is rejected |

### 4.2 Sparse fields

`?fields=id,start_at,status` limits the response. Documented per endpoint where the payload can be large.
Unknown field names are a `400`.

---

## 5. Errors

### 5.1 Shape

```json
{
  "error": {
    "code": "slot_taken",
    "message": "That time was just taken.",
    "details": {
      "requested": { "start_at": "2026-12-16T15:15:00Z", "staff_profile_id": "…" },
      "alternatives": [
        { "start_at": "2026-12-16T15:30:00Z", "staff_profile_id": "…" },
        { "start_at": "2026-12-16T16:00:00Z", "staff_profile_id": "…" }
      ]
    },
    "field_errors": { "email": "Enter an email we can reach you on" },
    "request_id": "req_01J8…"
  }
}
```

### 5.2 Code catalogue

| HTTP | `code` | When | Client behaviour |
|---|---|---|---|
| 400 | `invalid_request` | Malformed JSON, unknown parameter | Fix the request |
| 400 | `validation_failed` | Schema violation; `field_errors` populated | Show inline |
| 401 | `unauthenticated` | Missing/expired credential | Re-auth |
| 403 | `forbidden` | Authenticated, capability missing | Hide the control; show a reason |
| 404 | `not_found` | No such resource **in this tenant** | Treat as absent; never reveal another tenant's id exists |
| 409 | `conflict` | Generic state conflict | Reload and retry |
| 409 | `slot_taken` | Exclusion violation; `alternatives` populated | Re-offer alternatives, keep input |
| 409 | `already_cancelled` / `already_completed` | Illegal transition | Reload the resource |
| 409 | `class_full` | Capacity reached | Offer the waitlist |
| 410 | `gone` | The resource existed and was deliberately removed (e.g. a booking ref past retention) | Explain |
| 422 | `idempotency_key_reuse` | Same key, different body | Fix the caller |
| 422 | `payment_required` | An action needs a saved method or a deposit | Redirect to the payment step |
| 422 | `policy_violation` | Outside the free window; the resource carries `outcome` | Show the consequence, offer alternatives |
| 429 | `rate_limited` | With `Retry-After` | Back off |
| 500 | `internal_error` | Bug; logged with `request_id` | Show the reference |
| 503 | `maintenance` / `provider_unavailable` | Named dependency down | Retry with backoff; the message says what is safe |

**`409 conflict` vs `422 policy_violation`:** a conflict means "the world moved"; a policy violation means
"the rule says no". They lead to different UIs (`re-offer` vs `explain`), so they are different codes.

### 5.3 The server-action result type

Server actions do not throw. They return:

```ts
type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; code: ErrorCode; message: string;
      fieldErrors?: Record<string, string>; details?: unknown };
```

A thrown exception from a domain function is caught by the action wrapper and converted to
`internal_error` with a logged `request_id`. This means the UI never renders a Next.js error overlay for a
business outcome.

---

## 6. Versioning

| Rule | Detail |
|---|---|
| URL version | `/api/v1`. A breaking change is `v2`, never a silent change to `v1` |
| What is breaking | Removing a field, changing a type, changing a status value's meaning, making an optional field required |
| What is not breaking | Adding a field, adding an endpoint, adding an error code, adding an enum value **to an output-only field** |
| Enum additions | Clients must tolerate unknown enum values in outputs; documented in the API reference |
| Deprecation | A `Deprecation` header with a date, `Sunset` header, and a minimum 6 months before removal |
| Webhook version | Payloads carry `api_version`; a change in shape is a new version |

---

## 7. Rate limits

| Scope | Limit | Window |
|---|---|---|
| API key | 600 | 1 min |
| Booking commit, per IP | 10 | 10 min |
| Booking commit, per email | 5 | 1 h |
| Availability read, per IP (widget) | 120 | 1 min |
| Magic-link request, per email | 3 | 15 min |
| Public review submission, per IP | 5 | 1 h |

Implementation: a `rate_limits(bucket text, window_start timestamptz, count int, primary key(bucket, window_start))`
table with a `insert … on conflict do update count = count + 1 returning count`. One statement, no Redis,
correct under concurrency.

---

## 8. CORS

| Surface | Allowed origins |
|---|---|
| `/api/v1/*` | Any origin (key-authenticated, no cookies) with `Access-Control-Allow-Headers: Authorization, Content-Type, Idempotency-Key` |
| `/api/availability` | Any origin (public data) |
| Server actions | Same-origin only (Next.js enforces) |
| `/api/webhooks/*` | No CORS (server-to-server) |

Wildcard CORS on the key-authenticated API is safe because no cookie is involved; `Access-Control-Allow-Credentials` is never sent.

---

## 9. OpenAPI

The REST surface is described by a committed `openapi.yaml`, generated from zod schemas with
`zod-to-openapi` so that it cannot drift. CI fails if the committed file differs from the generated one,
and the `/app/settings/developers` page renders an interactive reference from it.

Public documentation reads it, which means the documentation cannot describe an endpoint that does not
exist.
