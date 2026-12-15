# Performance Budgets

**Status:** Normative · **Owner:** `08-quality`

A budget without a measurement method is an opinion. Every row has a number, a percentile, a device
assumption, and a tool.

---

## 1. Front-end

| Budget | Value | Measured with | Where |
|---|---|---|---|
| `/b/[slug]` LCP | ≤ **1.8 s** p75 | Chrome field data; Lighthouse CI on a mid-tier profile (Moto G Power, 4G 9 Mbps, 170 ms RTT, 4× CPU slowdown) | Every PR |
| `/b/[slug]` first-load JS | ≤ **90 KB** gzipped | `next build` output + the bundle analyser | Every PR |
| `/b/[slug]` total transfer (HTML + CSS + JS + fonts + 1 logo) | ≤ **260 KB** | Lighthouse | Every PR |
| `/embed/[slug]` first-load JS | ≤ **90 KB** gzipped | Same | Every PR |
| `/embed/v1.js` | ≤ **6 KB** gzipped, zero deps | `size-limit` | Every PR |
| `/app/calendar` first-load JS | ≤ **200 KB** gzipped | Same | Every PR |
| Any other `/app` route first-load JS | ≤ **150 KB** gzipped | Same | Every PR |
| CLS | ≤ **0.02** all routes | Lighthouse CI | Every PR |
| INP | ≤ **200 ms** p75 | Field data; a synthetic proxy in Lighthouse | Nightly |
| Font payload | ≤ **120 KB** total, 2 files, subset | A size check on the font files | Every PR |
| CSS | ≤ **40 KB** gzipped, one file | Build output | Every PR |
| Images above the fold | ≤ **30 KB**, AVIF or WebP, explicit dimensions | Lighthouse | Every PR |
| Third-party scripts on `/b` | **0** (no analytics in the funnel) | A test that asserts no external script tags on the booking page beyond Stripe's own, loaded only at the payment step | Every PR |

**The zero-third-party rule on `/b` is a product decision**: a tracking script on a booking page costs more
conversions than it measures, and it is also a privacy problem for health-adjacent tenants.

---

## 2. API

| Budget | Value | Measured with | Where |
|---|---|---|---|
| `GET /public/{slug}/availability`, 1 day | ≤ **120 ms** p95, ≤ **250 ms** p99 | A load test against the seed database with 12 staff | Nightly |
| The same, 14 days | ≤ **350 ms** p95 | Same | Nightly |
| `POST /public/{slug}/bookings` | ≤ **900 ms** p95 | Same, 50 concurrent | Nightly |
| `GET /appointments` (1 week, 1 staff) | ≤ **250 ms** p95 | Same | Nightly |
| `GET /clients?q=` | ≤ **200 ms** p95, 1,000 clients | Same | Nightly |
| `POST /visits/{id}/finalise` | ≤ **500 ms** p95 | Same | Nightly |
| Any workspace mutation | ≤ **300 ms** p95 | Same | Nightly |
| 5xx rate at 10× design load | ≤ **0.1%** | Same, 30 minutes | Pre-release |
| Availability query count per page render | **≤ 3** | A query counter in a test | Every PR |
| DB pool utilisation at 10× | ≤ **85%** | Same | Pre-release |

### 2.1 The availability budgets and why they matter

The booking page's step 3 re-queries on every date change, so this endpoint is hit several times per
session. A 400 ms p95 on 14 days is the budget that keeps a date tap feeling instant, and it is the reason
the query is one statement rather than a loop.

---

## 3. Database

| Budget | Value | Measured with |
|---|---|---|
| A migration on staging | ≤ **5 s**, or split | Timed in CI against a staging copy |
| The availability query (12 staff, 14 days) | ≤ **150 ms** on 2,000 busy rows | `EXPLAIN ANALYZE` in a test |
| The calendar week query (7 days, 12 staff) | ≤ **40 ms** | Same |
| The client search with 1,000 clients | ≤ **50 ms** | Same |
| A visit finalisation transaction | ≤ **30 ms** | Same |
| The insights summary | ≤ **250 ms** | Timed test |
| An index's write overhead | ≤ **10 indexes** on `appointments` | A test that counts indexes on the hot tables |

**The write-overhead budget** is there because every index on `appointments` costs on the booking path, and a
booking is the one write that must not slow down. The budget is a number so that adding one more index is a
decision with a cost, not an afterthought.

---

## 4. Bundle composition rules

| Rule | Enforcement |
|---|---|
| `lib/domain` never imports React or Next | Lint |
| A client component never imports a server-only module | Next.js build error |
| The calendar island is one client component tree | A test asserting the number of `'use client'` modules on the calendar route is ≤ 8 |
| No date library other than `Temporal` | Lint (`no-restricted-imports` for `date-fns`, `moment`, `dayjs`, `luxon`) |
| No icon library other than `lucide-react` | Lint |

---

## 5. Runtime

| Budget | Value |
|---|---|
| Memory per app instance at 1,000 concurrent users | ≤ 512 MB |
| Cold start (the first request after idle) | ≤ 1.5 s p95 |
| Job runner throughput | ≥ 50 jobs/s with one worker |
| Outbox dispatch latency | p95 ≤ 2 s from commit |
| Hold expiry accuracy | within 60 s of `expires_at` |
| Availability cache TTL | 30 s; a hit rate of ≥ 80% on the booking page |

---

## 6. Regression policy

| Regression | Action |
|---|---|
| > 10% on any budget | Blocks the merge |
| 5–10% on any budget | Allowed only with a note in the PR explaining why, and a follow-up task |
| Any regression on the booking page's LCP or the availability endpoint | Blocks the merge, always, because these are the two numbers the product is measured by (8.1 in `01-product`) |
| A new third-party script on `/b` | Blocks the merge |

The budgets are checked by CI on the PR, and the field data is reviewed weekly. A budget that is broken in
production for a week without a ticket is a process failure, not a measurement failure.
