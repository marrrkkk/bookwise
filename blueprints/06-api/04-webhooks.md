# Webhooks

**Status:** Normative · **Owner:** `06-api` · **Evidence:** `[S-13]` `[S-21]`

Two directions, with different rules and a shared security model.

| Direction | Path | Sender | Receiver | Verification |
|---|---|---|---|---|
| **Inbound** | `/api/webhooks/stripe` | Stripe | Bookwise | Stripe signature |
| **Inbound** | `/api/webhooks/google-calendar` | Google | Bookwise | Channel token (§`08-calendar-sync.md`) |
| **Inbound** | `/api/webhooks/microsoft-graph` | Microsoft | Bookwise | `clientState` echo |
| **Inbound** | `/api/webhooks/email` | Email provider | Bookwise | Provider signature or a shared secret |
| **Inbound** | `/api/webhooks/jobs` | Cron | Bookwise | `CRON_SECRET` bearer |
| **Outbound** | tenant-registered URLs | Bookwise | Tenant | HMAC-SHA256 |

---

## 1. Rules common to every inbound handler

1. **Verify before parsing.** The raw body is read as a `Buffer`; JSON is parsed only after the signature
   check. A framework that parses first makes verification impossible (`[S-13]` requires the raw body).
2. **Respond fast.** Under 2 s, always. Work goes to the outbox or the jobs table; a handler that calls a
   third party will be retried by the provider when it times out, producing duplicates.
3. **Be idempotent.** Every provider event carries an id; store it and ignore a repeat.
4. **Return the provider's success codes.** For Google: 200/201/202/204/102 (`[S-21]`). A 5xx triggers the
   provider's exponential backoff, which we do not want.
5. **Never trust the payload's shape.** Providers add fields; parse with a permissive schema and read only
   what is needed.
6. **Log the event id, never the body.** Bodies contain personal data.

---

## 2. Stripe

### 2.1 Handler skeleton

```ts
// app/api/webhooks/stripe/route.ts
export async function POST(req: Request) {
  const raw = Buffer.from(await req.arrayBuffer());
  const signature = req.headers.get('stripe-signature')!;

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(raw, signature, env.STRIPE_WEBHOOK_SECRET);
  } catch (e) {
    return new Response('invalid signature', { status: 400 });
  }

  const inserted = await systemDb.insertEventIfNew(event.id, event.type); // unique on provider_event_id
  if (!inserted) return new Response(null, { status: 204 });            // replay

  await enqueueJob({
    kind: 'stripe.handle',
    payload: { eventId: event.id },
    dedupe_key: `stripe:${event.id}`,
  });

  return new Response(null, { status: 204 });
}
```

The handler does **not** process the event. A failure to process must not cause Stripe to retry the
delivery, because the job runner has its own retries and its own visibility.

### 2.2 Subscribed events, and what each does

| Event | Effect |
|---|---|
| `payment_intent.succeeded` | Mark the payment `succeeded`; if it is a deposit/prepay, confirm the appointment; emit `payment.succeeded` |
| `payment_intent.payment_failed` | Mark `failed` with the decline code; notify the client by email if the failure happened during booking |
| `payment_intent.canceled` | Mark `voided` if it was a booking payment; expire the pending appointment |
| `payment_intent.requires_action` | Notify the business that an off-session fee needs authentication; do not retry automatically |
| `setup_intent.succeeded` | Store the saved payment method; mark the appointment's payment requirement as met |
| `charge.refunded` / `refund.updated` | Update the refund row |
| `charge.dispute.created` / `.closed` | Create an ops task; flag the visit; notify the tenant |
| `payout.paid` / `payout.failed` | Attach the payout id to payments; notify the tenant of a failed payout |
| `account.updated` | Update `charges_enabled` / `payouts_enabled` / `requirements`; if a capability is lost, disable payment-required flows and tell the tenant exactly what Stripe needs |
| `customer.updated`, `payment_method.detached` | Keep the saved-method rows honest; a detached method is soft-deleted |
| `invoice.payment_failed` (platform subscription) | Dunning email; after 3 failures, restrict the tenant to read-only |

### 2.3 Idempotency and ordering

| Concern | Handling |
|---|---|
| Duplicate delivery | `provider_event_id` unique index; a repeat is a no-op |
| Out-of-order delivery | Events are applied by their own semantics, not arrival order: a `succeeded` arriving after a `failed` for the same intent wins **because the payment row is keyed on the intent id and the states are ranked**; the handler compares state rank |
| A `succeeded` for an intent we have no row for | The orphans sweep finds it by `metadata.appointment_ref` and either completes or refunds (§8 of `06-payments.md`) |
| Stripe CLI in development | Not available in the Codespace the project uses (`09-delivery/04-codespaces.md` §8): a **test-mode dashboard endpoint** points at the codespace's public port, and its signing secret is a Codespaces secret. Fixtures cover the handler in tests (`pay-01`…`pay-04`) |

---

## 3. Outbound tenant webhooks

### 3.1 Registration

```json
{
  "url": "https://acme.example.com/bookwise",
  "description": "Acme scheduling bridge",
  "events": ["appointment.created", "appointment.cancelled", "payment.succeeded"]
}
```

The response includes the endpoint's `secret` **once**, at creation. Subsequent reads return `secret_last4`.

### 3.2 Request

```
POST https://acme.example.com/bookwise
Content-Type: application/json
User-Agent: Bookwise-Webhook/1.0
X-Bookwise-Event: appointment.created
X-Bookwise-Delivery: 0192f3a4-…
X-Bookwise-Signature: t=1750241553,v1=6f1c…
X-Bookwise-Api-Version: 2026-12-01

{
  "id": "0192f3a4-…",
  "type": "appointment.created",
  "occurred_at": "2026-12-14T09:12:33.412Z",
  "api_version": "2026-12-01",
  "tenant_id": "…",
  "data": { "object": "appointment", … }
}
```

### 3.3 Signature

```
signed_payload = `${t}.${raw_body}`
v1             = HMAC_SHA256(signed_payload, endpoint_secret)   // hex
```

Verification, documented for the tenant:

```ts
// Tolerance: 5 minutes, to stop a replay.
const [t, v1] = header.replace('t=','').replace('v1=','').split(',');
if (Math.abs(Date.now() / 1000 - Number(t)) > 300) reject();
const expected = createHmac('sha256', secret).update(`${t}.${body}`).digest('hex');
if (!timingSafeEqual(expected, v1)) reject();
```

- **Two secrets during rotation.** A rotation writes the new secret to `secret` and the old to
  `previous_secret` for 24 hours; a request is accepted with either.
- **No secrets in URLs.** Ever.

### 3.4 Retry policy

| Attempt | Delay | Note |
|---|---|---|
| 1 | immediate | |
| 2 | 1 min | |
| 3 | 5 min | |
| 4 | 30 min | |
| 5 | 2 h | |
| 6 | 6 h | Then `failed` |

Success is any `2xx`. `410 Gone` disables the endpoint immediately. A `4xx` other than `410` is treated as a
permanent failure for that event and not retried (the tenant's code is wrong; retrying will not help), but
the endpoint is not disabled until 50 consecutive failures.

After 50 consecutive failures the endpoint is disabled, the tenant is notified in-app, and the delivery log
shows the disable reason. **A webhook endpoint is never silently disabled.**

### 3.5 Event types

| Type | Payload object | When |
|---|---|---|
| `appointment.created` | appointment | After commit, before notifications |
| `appointment.confirmed` | appointment | On confirmation |
| `appointment.rescheduled` | appointment + `previous` | After the move |
| `appointment.cancelled` | appointment + `outcome` | After the cancel, carrying the fee outcome |
| `appointment.completed` | appointment | On completion |
| `appointment.no_show` | appointment + `outcome` | On no-show |
| `visit.finalised` | visit | On checkout finalisation |
| `payment.succeeded` · `payment.failed` | payment | Per payment |
| `refund.created` | refund | Per refund |
| `client.created` | client | On creation by any path |
| `client.merged` | kept + merged ids | After a merge |
| `package.purchased` · `package.redeemed` | purchase | Balance changes |
| `membership.renewed` · `membership.cancelled` | subscription | — |
| `review.received` | review (rating and body only if published) | After a review |

Payloads are the same shapes as the REST resources, so a partner can reuse one parser.

### 3.6 The delivery log

Visible in Settings → Developers → Webhooks → the endpoint → Deliveries. For each attempt: timestamp,
status code, duration, the response body's first 2 KB, and a `Replay` action. A tenant debugging an
integration can see exactly what we sent and what came back — which is the difference between a
five-minute fix and a support thread.

---

## 4. Cron-protected internal triggers

Some jobs must be triggered externally when the platform's scheduler is not the source of truth (a
platform whose long-running processes may be paused):

```
POST /api/webhooks/jobs
Authorization: Bearer ${CRON_SECRET}
{ "kind": "all" }
```

`kind` ∈ `all` (dispatch due jobs once, expire holds, run scheduled sweeps) or a specific kind. The
handler enqueues and returns `202`. It is idempotent by design: running it twice runs the due jobs once,
because each job has its own `dedupe_key` and `state`.

This endpoint exists so that a hosting platform without a persistent worker can still run the system,
by pointing its scheduler at it once a minute. It is not the primary mechanism in production (the job
runner is), and it is disabled unless `CRON_SECRET` is set.

---

## 5. Testing webhooks

| Test | Method |
|---|---|
| Signature accepted | Construct a payload with a known secret; assert 2xx |
| Signature rejected | Flip one byte; assert 400 and no state change |
| Duplicate delivery | Send twice; assert one row, one email |
| Out-of-order Stripe events | Send `failed` then `succeeded`; assert `succeeded` |
| Outbound retry | A local receiver that fails twice then succeeds; assert 3 attempts, one success, correct backoff |
| Outbound signature | Verify with the documented snippet in the test |
| Endpoint disabled after 50 failures | Loop; assert the flag and the notification |
| Google channel token mismatch | Assert 403 and no pull job |
| Google `sync` message | Assert 204 and no pull job |
| Cron without the secret | Assert 401 |
