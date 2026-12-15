# Calendar Sync

**Status:** Normative · **Owner:** `04-architecture` · **Evidence:** `[S-21]`

Two-way sync with Google Calendar and Microsoft 365, per staff member, so that the practitioner's personal
calendar and Bookwise do not disagree. This is a feature where being *approximately* right is worse than
being absent: a stale busy block costs a slot, a missing one costs a double booking.

---

## 1. Model

```
calendar_connections (id, tenant_id, staff_profile_id, provider, external_calendar_id,
                      external_account_email, direction, sync_token, channel_id, channel_expiry,
                      last_synced_at, last_error, connected_at, revoked_at)
external_busy_blocks (id, tenant_id, staff_profile_id, provider_event_id, interval tstzrange,
                      summary, is_all_day, stale_since, updated_at)
external_push_queue  (appointment_id, connection_id, operation, attempts, last_error)
```

### 1.1 Direction per connection

| Mode | Behaviour | When to use |
|---|---|---|
| `import` (default) | Pull busy blocks; never write to the external calendar | The staff member has a personal calendar and does not want work appointments in it |
| `export` | Push Bookwise appointments out; do not import | The staff member wants their day in Google Calendar and has nothing else there |
| `two_way` | Both, with conflict rules | Both calendars are real |

**Default is `export`**, because it produces the value (my day is in my phone) with the least risk. `import`
is offered because privacy matters more to some practitioners: they do not want their personal events
visible to the business.

**Privacy rule:** the business never sees the *content* of an imported external event — only a busy block
labelled `Busy` in the calendar. The `summary` is stored for the staff member's own reference only and is
never rendered for a manager. This is a deliberate product decision, not a limitation.

---

## 2. Push (Bookwise → external)

| Aspect | Rule |
|---|---|
| Trigger | `appointment.created/rescheduled/cancelled/completed` in the outbox → `sync.push` job |
| Target | The connection's `external_calendar_id` |
| Event content | Summary `{service} — {client first name}`, description with a manage link, location address, start/end with the location's zone |
| Update | Store the external event id on the appointment connection link; update on reschedule |
| Delete | On cancel, delete the external event (not "mark free") |
| Retry | Idempotent by `(appointment_id, connection_id)`; a duplicate push updates rather than creates |
| Failure | Recorded on the connection; after 3 consecutive failures the connection is marked `degraded` and the staff member is shown a banner |

The push queue is a table so that a provider outage does not lose a calendar write, and so that a re-push
after an outage is not a duplicate.

---

## 3. Pull (external → Bookwise)

### 3.1 The channel model (from `[S-21]`, applied literally)

1. **Watch**: `POST /calendar/v3/calendars/{id}/events/watch` with a unique `id` (UUID), `type: web_hook`,
   an HTTPS `address` with a valid certificate, a `token` carrying the connection id, and an `expiration`.
2. **Sync message**: the first notification has `X-Goog-Resource-State: sync` and
   `X-Goog-Message-Number: 1`. Ignored.
3. **Change message**: `X-Goog-Resource-State: exists`, **no body** — so the handler must fetch.
4. **Renewal**: there is **no auto-renew**; the job renews at 80% of lifetime with a **new unique channel
   id** because ids must be unique. The old channel is stopped.
5. **Success codes**: the handler returns `200/202/204` within 2 s. `5xx` triggers the provider's
   exponential backoff, which we do not want, so the handler enqueues and returns immediately.

```
POST /api/webhooks/google-calendar
  1. read X-Goog-Channel-Token → connection id, verify it exists and is not revoked
  2. read X-Goog-Resource-State → 'sync' ? return 204
  3. enqueue job { kind: 'sync.pull', connectionId } with dedupe_key = 'sync.pull:' + connectionId
     (a burst of notifications collapses to one pull)
  4. return 204
```

### 3.2 The pull

```
sync.pull(connectionId):
  loop:
    resp = provider.events.list({
      syncToken: connection.sync_token   // empty → full sync with timeMin = now - 7d, timeMax = now + 400d
    })
    for each event:
      if event.status == 'cancelled'  → delete external_busy_blocks where provider_event_id = event.id
      else if event.transparency == 'transparent' → ignore (a "free" event is not busy)
      else if event.is_own_event      → ignore (it is the Bookwise event we pushed; match by event id)
      else                            → upsert external_busy_blocks (interval from start/end, summary,
                                        is_all_day)
    if resp.nextPageToken → continue
    else if resp.nextSyncToken → store it; break
    if resp.status == 410 (sync token invalid) → clear the token; do a full sync once
```

| Rule | Why |
|---|---|
| Ignore `transparency: 'transparent'` | A Google event marked "Free" is not a busy block |
| Ignore our own pushed events | Otherwise every appointment blocks twice |
| Full sync window: −7 d to +400 d | Enough history for reporting context, enough future for booking rules |
| `410 Gone` → full resync | Sync tokens expire; the documented recovery is a full sync |
| All-day events block the whole day in the connection's zone | An all-day "Conference" means unavailable |
| Recurring events: expand within the window | A weekly recurring personal event must block every occurrence |
| Stale blocks are applied, and flagged | Under-offering is safe; over-offering is not |

---

## 4. Conflicts

A conflict is: an external busy block that overlaps a Bookwise appointment's occupied interval.

| Rule | Behaviour |
|---|---|
| **The appointment always wins** | It is a promise to a client. The external block is recorded and a `sync.conflict` row is created |
| Notification | A banner on the calendar for that staff member: `2 personal events overlap your appointments` with a link to a list |
| Resolution options, offered explicitly | `Keep both` · `Move the appointment` (opens the reschedule drawer) · `Ignore this event` (adds a suppression for that external event id) |
| Never automatic | The system does not move appointments because of a personal calendar |
| Recording | Conflicts are visible in `/ops` for support, with counts by tenant |

The suppression list matters: a practitioner with a recurring "Gym 18:00–19:00" that they do not care about
should not see a conflict every day. Suppression is per (connection, external event id) and reversible.

---

## 5. Connection lifecycle

```
Connect:
  1. staff opens Settings → Integrations → Connect Google Calendar
  2. OAuth with scopes: calendar.events (read/write events), calendar.readonly (list calendars)
  3. choose which calendar and which direction
  4. create connection row; initial full sync; create watch channel (if direction imports)
  5. show the count of events imported in the last 7 days, so the staff member can verify

Disconnect:
  1. stop the watch channel (best-effort; a failed stop is not fatal — the provider expires it)
  2. delete external_busy_blocks for that connection
  3. keep appointments; delete their external event ids
  4. mark the connection revoked (kept for audit)

Token refresh failure:
  - mark `degraded`, banner the staff member, stop pulls
  - availability falls back to no external blocks, and the calendar shows a "sync paused" chip
    so the practitioner knows their personal events are not being respected
```

The last point is the one that matters: **silence is the wrong failure mode.** A practitioner must be able
to see that sync has stopped, because otherwise they will trust a calendar that is no longer watching their
personal life.

---

## 6. Microsoft 365

The same shape with different plumbing:

| Concept | Google | Microsoft |
|---|---|---|
| Auth | OAuth 2.0, offline access | OAuth 2.0 via Microsoft identity platform, `offline_access` |
| Incremental sync | `syncToken` | `deltaLink` / `delta` endpoint |
| Change notification | `events/watch` channel | Graph subscription (`changeType: created,updated,deleted`, `notificationUrl`, `clientState`) |
| Subscription lifetime | Channel expiration; no auto-renew | Max ~ 4230 minutes for calendar; renew before expiry |
| Recovery | `410` → full sync | `410`/`syncStateNotFound` → full sync |
| Identifier | event id | event id + `iCalUId` for cross-calendar matching |

Both implement `CalendarPort` (`lib/domain/ports.ts`), so the domain never learns which provider it is.

---

## 7. Performance and limits

| Concern | Handling |
|---|---|
| Initial full sync of a calendar with 5,000 events | Paged, 250 per request, one job, progress visible on the connection row |
| Provider rate limits | Per-connection token bucket: Google 60/min/user, Microsoft 10,000/10 min/app, conservative constants in `lib/integrations/calendar/limits.ts` |
| A busy calendar producing thousands of blocks | Blocks are stored as ranges and indexed with GiST; the availability query treats them as one more busy set, so the cost is a range index scan |
| Watch channel storms | `dedupe_key` collapses bursts to one pull per connection |
| Appointment-heavy push | Batched per connection per minute |

---

## 8. Tests

| Case | Expected |
|---|---|
| Push creates an event with the correct zone | Event start equals the appointment's instant |
| Reschedule updates the same external event | No duplicate |
| Cancel deletes the external event | Gone |
| Pull imports a busy event; availability loses the slot | Slot removed |
| Pull ignores a `transparent` event | Slot kept |
| Pull ignores our own pushed event | No double block |
| All-day event blocks the day in the location's zone | Slot removed for that day only |
| Stale sync token (`410`) | Full resync, no duplicates |
| Push fails 3× | Connection `degraded`; banner shown |
| Conflict with an appointment | Appointment untouched; conflict recorded; banner shown |
| Disconnect | Blocks removed; appointments keep their history; slots return |
| Two connections for one member (work + personal) | Both sets of blocks applied; no interference |
