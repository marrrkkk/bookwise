# Reporting

**Status:** Normative · **Owner:** `07-workflows` · **Screen:** `/app/insights`

Every number here has one definition, one query, and one place it is computed. A report that disagrees with
another report is a defect, not a nuance.

---

## 1. Rules

1. **One definition per metric**, in `lib/domain/reporting/metrics.ts`, exported as a named function and a
   SQL fragment. A dashboard, a CSV export and an API endpoint call the same function.
2. **Every metric carries `as_of`** — the timestamp of the underlying data. A dashboard says "as of 2 minutes
   ago", not "today".
3. **Money is `bigint` minor units until formatted.** A percentage is computed from integers, then rounded
   once, at the end.
4. **No metric reads a "current" price, name or duration.** Every monetary figure comes from a snapshot on
   the visit or the appointment. Renaming a service does not rename it in last quarter's report.
5. **Time zone is the tenant's** for day bucketing, unless the metric is explicitly per location.

---

## 2. The metric catalogue

| # | Metric | Definition | Source |
|---|---|---|---|
| M1 | **Bookings** | Appointments created in the period, excluding those created as `walk_in`? No — **including** them; excluding `rescheduled` (which are moved, not new) | `appointments.created_at` in the period |
| M2 | **Completed** | Appointments reaching `completed`, by `start_at` in the period | `appointments` |
| M3 | **Cancellations** | Reaching `cancelled`, by `start_at` | `appointments` |
| M4 | **No-shows** | Reaching `no_show`, by `start_at` | `appointments` |
| M5 | **No-show rate** | M4 / (M2 + M4) | — |
| M6 | **Cancellation rate** | M3 / (M2 + M3 + M4) | — |
| M7 | **Booked revenue** | Σ `visits.total_minor` where `status='finalised'`, by `finalised_at` | `visits` |
| M8 | **Net revenue** | M7 − Σ refunds in the period | `refunds` |
| M9 | **Service revenue** | Σ `visit_lines.amount_minor` where `kind in ('service','addon')` | `visit_lines` |
| M10 | **Fees income** | Σ payments where `kind in ('no_show_fee','late_cancellation_fee')` and `status='succeeded'` | `payments` |
| M11 | **Tax collected** | Σ `visits.tax_minor` | `visits` |
| M12 | **Tips** | Σ `visits.tip_minor` | `visits` |
| M13 | **Discounts given** | Σ `visits.discount_minor` | `visits` |
| M14 | **Average visit value** | M7 / count(finalised visits) | — |
| M15 | **Occupancy** | Σ `duration_minutes` of completed appointments ÷ Σ available minutes from working hours, per staff per day | `appointments` + `availability_rules` |
| M16 | **Utilisation** | Σ occupied minutes (including buffers) ÷ available minutes | as M15 |
| M17 | **Slot fill rate** | Slots booked ÷ slots offered, from the availability engine's own counts | `booking_page_impressions` + `slot_selected` |
| M18 | **Funnel conversion** | `booking_confirmed` ÷ `booking_page_viewed` per period | analytics events |
| M19 | **New clients** | Clients whose first appointment `start_at` falls in the period | `appointments` |
| M20 | **Returning clients** | Clients with ≥ 2 completed appointments, at least one in the period | `appointments` |
| M21 | **Retention (30/60/90)** | Share of clients who had a completed visit in the period and returned within 30/60/90 days | `appointments` |
| M22 | **Average interval** | Median days between consecutive completed visits, per client | `appointments` |
| M23 | **Lifetime value** | Σ `visits.total_minor` per client, all time | `client_stats` |
| M24 | **Past due** | Clients whose `last_visit_at` + their own average interval < today | derived |
| M25 | **Deposits outstanding** | Σ deposits for appointments not yet completed | `payments` |
| M26 | **Gift card liability** | Σ `gift_cards.balance_minor` where active and not expired | `gift_cards` |
| M27 | **Package liability** | Σ remaining credits × the service price | `package_purchases` |
| M28 | **Staff commission** | Σ (visit line amount − discounts) × the staff's rate, for lines attributed to them | `visit_lines` |
| M29 | **Payout reconciliation** | Σ payments per `provider_payout_id` vs the payout's amount | `payments` |
| M30 | **Uncollected fees** | Σ payments with `kind in (fees)` and `status='failed'` | `payments` |

### 2.1 Two definitions that are deliberately precise

**Occupancy vs utilisation.** Occupancy is the *service* time divided by the *available* time. Utilisation
includes the buffers. A barber with 15 minutes of cleanup between cuts is 80% occupied and 100% utilised; the
distinction matters because a business that optimises occupancy without buffers books itself into burnout.
Both are shown, labelled, side by side.

**No-show rate's denominator.** It excludes cancellations, because a cancellation is a different behaviour
with a different intervention. Including them makes the number look better than it is and hides the
no-shows that a deposit policy would fix.

---

## 3. The screens

### 3.1 `/app/insights` — the summary

```
●Insights                                   [Last 30 days ▾]
as of 2 minutes ago

┌─────────────┬─────────────┬─────────────┬─────────────┐
│ Revenue     │ Bookings    │ No-show rate│ New clients │
│ $12,480     │ 214         │ 4.2%        │ 38          │
│ +8% vs prev │ +12%        │ −1.1pp      │ +5          │
└─────────────┴─────────────┴─────────────┴─────────────┘

Revenue over time                          [bar chart, 30 days]
[direct labels, no legend, accessible table below the chart]

Top services            Occupancy by staff
1. Haircut    $6,200    Marco    87%   ████████████
2. Colour     $3,900    Lena     74%   ██████████
```

| Rule | Detail |
|---|---|
| KPI cards | Four, always the same four on this screen (revenue, bookings, no-show rate, new clients) with a comparison to the previous period of equal length. A fifth card is a design change, not a setting |
| Delta display | An arrow plus the signed number plus the unit (`−1.1pp` for percentage points). **Colour never the only signal**: the arrow carries the direction |
| Charts | One question per chart. Direct labels. No legend-only encoding. An accessible table behind a `View as table` toggle, and the same data in the API |
| Empty period | "No completed visits in this period. Try a longer range." with a `Last 90 days` shortcut |
| Range | Presets: today, 7, 30, 90 days, this month, last month, this year, custom. A custom range over 2 years warns about the query cost and offers the monthly grouping |

### 3.2 `/app/insights/revenue`

Revenue by day/week/month, split by service, staff, or location. A table below with the same figures, a
`Download CSV`, and a line stating the definition and the `as_of` timestamp.

### 3.3 `/app/insights/occupancy`

A heatmap: staff × day-of-week × hour, with the value as a percentage and an accessible table. This is the
report that answers "when should I open on Sundays?" and it is the only place a heatmap is justified.

### 3.4 `/app/insights/funnel`

```
Booking page viewed     1,204
Service selected          612   50.8%
Time selected             388   32.2%
Details started           301   25.0%
Booking confirmed         248   20.6%
```

With the period comparison and one sentence of interpretation the product can compute honestly: "Most
drop-off is between viewing and selecting a service. Your page shows 12 services; consider reordering." The
suggestion is generated from the numbers, never invented.

### 3.5 `/app/insights/clients`

New vs returning, retention cohorts, the average interval, and the past-due list with a one-tap
`Book with…` for each.

### 3.6 `/app/insights/staff`

Per staff member: completed, revenue, occupancy, utilisation, no-show rate, average value, and commission if
configured. This is the report an owner uses for a pay review, so it must be exportable and unambiguous.

### 3.7 `/app/insights/payouts`

A Stripe payout with its payments, its fees, and its net. Every row is traceable to a payment. A mismatch is
shown as a red row with the difference, not averaged away.

---

## 4. Exports

| Export | Format | Contents |
|---|---|---|
| Any report | CSV | The same rows as the table, RFC 4180, UTF-8 with a BOM (for Excel), money as a decimal with the currency in a separate column |
| Visits | CSV | One row per visit with lines in columns, not one row per line: a business opens this in a spreadsheet and expects one row per sale |
| Appointments | CSV | One row per appointment, with statuses in words |
| Clients | CSV | One row per client with lifetime figures |
| Full tenant | JSON + CSV per table | Everything, for a migration or a legal request |

Every export states the period, the time zone, and the definition, in the file's header rows. An exported
number without its definition is a future argument.

---

## 5. Performance

| Report | Budget | Mechanism |
|---|---|---|
| Summary KPIs | ≤ 250 ms p95 | Materialised views + a live query for today |
| Revenue chart, 30 days | ≤ 400 ms | `mv_visits_daily` |
| Occupancy heatmap, 90 days | ≤ 600 ms | A dedicated aggregate query, indexed by `(tenant_id, staff_profile_id, on_date)` |
| Retention cohorts, 12 months | ≤ 900 ms | A pre-computed cohort table refreshed nightly; a live computation is not attempted |
| Any CSV export | queued if > 10,000 rows | Job + email link |

---

## 6. What the product refuses to show

| Refused | Why |
|---|---|
| A "growth score" or an index nobody can verify | Unfalsifiable numbers erode trust in the verifiable ones |
| Forecasted revenue | Requires assumptions we would have to invent |
| A comparison to "similar businesses" | We do not have that data, and inventing a benchmark is dishonest |
| A chart with no y-axis labels | Unreadable at small sizes and inaccessible |
| A KPI with no period | Meaningless |
| A metric with two definitions in two places | The single most common failure of reporting products |

---

## 7. Test cases

| # | Case | Expected |
|---|---|---|
| R1 | Revenue on the dashboard vs the CSV | Identical, to the minor unit |
| R2 | A visit refunded after the report period | The refund appears in its own period; the original period's gross is unchanged |
| R3 | A service renamed | Historical reports show the old name |
| R4 | Occupancy with a holiday override | Available minutes reflect the override, not the weekly rule |
| R5 | Utilisation vs occupancy with buffers | They differ by exactly the buffer time |
| R6 | No-show rate denominator | Excludes cancellations |
| R7 | A tenant in `Asia/Manila`, a visit at 23:30 local | Bucketed on that local date, not the UTC date |
| R8 | A staff member deactivated mid-period | Their historical figures remain |
| R9 | Retention cohort with < 30 days of data | The cohort is marked incomplete rather than shown as 0% |
| R10 | Payout with one payment missing | The row is flagged with the difference |
| R11 | 100,000 visits | The dashboard still meets its budget |
| R12 | `readonly` role | Sees all reports, no exports of client contact data (only aggregates) |
| R13 | A report with a chart | The accessible table has the same values |
| R14 | CSV with a name containing a comma and a quote | Correctly escaped |
| R15 | Export over 10,000 rows | Queued; the email link arrives; the file is complete |
