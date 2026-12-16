# Bookwise Phase 10 — Reporting Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: post-implementation verification via CI/codespace (no review gates per user instruction 15 Dec 2026).

**Goal:** Phase 9 money exists → Phase 10 makes it legible: metrics defined once in `lib/domain/reporting/metrics.ts`, materialised views + refresh job, `/app/insights` + 5 sub-reports (every chart with a table), CSV exports, past-due list (C17). Gate: matrix §11 + §12 (reporting legs), R1–R15 scoped below.

**Architecture:** `metrics.ts` = catalogue of named pure-SQL-fragment/metric definitions (single source for dashboard + CSV + future API) → MVs (0042) fed by Phase 8 `reports.refresh` job → insights loaders (tenant tz bucketing, snapshot-only fields) → presentational charts (CSS bars/heatmap, no chart dep) each paired with a data table (`View as table` toggle) → CSV route handlers (same loader rows, RFC4180+BOM).

**Tech Stack:** As shipped through Phase 9. No new deps (charts hand-built from tokens; CSV hand-rolled escaper + unit tests).

**Spec:** `09-delivery/01-phases.md` Phase 10; `07-workflows/07-reporting.md` (FULL: M1–M30 catalogue, screens, exports, perf); `03-design/09-ui-screen-specs.md` S12; `05-data/05-indexes-performance-seed.md` MV DDL 213-252; matrix §11/§12.

## Global Constraints

- Phase 0–9 constraints bind. One definition per metric (rep-16 static test enforces catalogue completeness); metrics read SNAPSHOT fields only (rep-17 static test greps metric SQL for forbidden current-price/name joins).
- Every figure carries `asOf` (MV refresh timestamp or live-today marker); money bigint minor until format; % computed from integers, rounded once.
- Day bucketing in tenant timezone (per-location variant where screen is per-location).

## Rulings

1. **Funnel events table** `booking_funnel_events` (0042): {id, tenant_id, kind ('page_viewed','service_selected','staff_selected','date_selected','slot_selected','slot_lost','details_started','booking_submitted','booking_confirmed','booking_failed'), appointment_id nullable, service_id nullable, session_key, created_at} — NO PII/free text. Emitted from booking handlers/step transitions (server actions already know transitions; page_viewed from booking page server render; slot_selected from hold creation). Funnel screen computes M17/M18 from it. (No blueprint DDL — added per research §6.11 ruling.)
2. **Cohorts:** retention cohorts computed from `client_stats` view + appointments in loader (12mo window, indexed query ≤900ms target) — NO separate cohort MV table in Phase 10 (revisit if perf test fails).
3. **Perf legs:** R11 (100k visits) proven by seeded-volume integration test with soft timing + reported ms (not hard CI gate); §12 full-suite perf re-run belongs Phase 13.
4. **Exports >10k rows:** synchronous CSV capped: if row estimate >10000 → enqueue `data.export` job (Phase 12 runner exists from Phase 8 ✓) + email link via notification template kind 'data_export'?? Templates enum has no export kind — reuse 'announcement'? NO: Phase 10 ruling: job writes CSV to... storage problem (no object store): export job renders + stores in `data_exports` table?? Blueprint 0017 has data_exports (Phase 12 table). Pull minimal `data_exports` (id, tenant, kind, status, payload bytea/text?, created) into 0042 OR simpler: cap exports at 10000 rows synchronous with clear UI note (documented deviation; Phase 12 full export system). Choose cap-now (deviation recorded) to avoid storage invention.
5. **readonly role:** insights visible; client-contact exports (clients CSV with emails/phones) denied for readonly (R12) — aggregates only.

## Review Focus

- rep-17: metric SQL fragments must reference snapshot cols only (appointments.service_name/price snapshots, visits totals) — static test allowlist.
- MV refresh CONCURRENTLY requires unique indexes (0042 includes them); refresh job failure must never cascade to reads (MV stale + asOf shown).
- Bucketing: `(finalised_at AT TIME ZONE tenant.tz)::date` — R7 Kathmandu-style test (tenant tz +45 offset zone-like Asia/Kathmandu 23:30 local visit).
- Every chart has table parity (R13 test: table rows == chart data points in e2e/DOM test).

---

### Task R1: Migrations 0042 (MVs + funnel events) + metrics catalogue

**Files:**
- Create: `supabase/migrations/0042_reporting.sql` — `mv_visits_daily` + `mv_occupancy_daily` materialized views verbatim (05-indexes 213-252 READ; unique indexes with coalesced null uuids `[tenant, coalesce(location,'0000...'::uuid), coalesce(staff,...), on_date]`), `booking_funnel_events` (+indexes tenant/kind/created), `client_stats` VIEW verbatim (03-schema-features 876+ READ — if view references visits (Phase 9 ✓ exists) fine).
- Create: `lib/domain/reporting/metrics.ts` — catalogue: each metric = {id 'M5', name, definition SQL fragment builder fn (tenant+range params → {sql, params}), unit ('minor'|'count'|'percent'|'minutes'), format fn ref}; implement M1–M30 subset needed by screens (document deferred M26/M27 Phase 11 sources return 0/null w/ comment until tables exist): revenue (M7/M8), bookings count M2, no-show rate M5, new clients, occupancy M15/utilisation M16 (available minutes from availability_rules+overrides+location hours intersect — reuse scheduling materialisation? MV occupancy has booked_minutes from appointments; available minutes computed in loader TS from rules for period (staff×date) — define carefully in code), funnel M17/M18, retention cohorts M21, LTV M23 (client_stats), past-due M24, deposits outstanding M25 (payments kind=deposit status succeeded, visit not finalised... define from payments), payout recon M29, uncollected fees M30, commission M28 (staff commission rate — tenant setting? services/staff commission config absent: metric returns 0 until config exists — check blueprint for commission source; if none, document stub).
- Test: `tests/unit/reporting-metrics.test.ts` — rep-16 (every catalogue id referenced by ≥1 screen loader or export fn — maintain explicit registry list in test), rep-17 (static: metric SQL strings contain no `services.price`/`clients.first_name` current-field joins — assert against fragment strings), percent rounding cases (M5 denominator excludes cancellations R6), bucketing tz test at SQL level via integration below.

### Task R2: Domain loaders + refresh job + exports

**Files:**
- Create: `lib/domain/reporting/{insights,revenue,occupancy,funnel,clients,staff,payouts,series}.ts` — loaders per screen using metrics catalogue: `getKpiSummary(ctx, range)`, `getRevenueSeries(ctx, range, granularity, splitBy)`, `getOccupancyHeatmap(ctx, range)`, `getFunnel(ctx, range)`, `getClientReport(ctx, range)` (new vs returning + cohorts + past-due list C17: last_visit + own median interval < today), `getStaffReport`, `getPayoutReport`, `getPastDue(ctx)`; `asOf` from MV max(refreshed) via pg_matviews last refresh? MVs don't store refresh ts — track via jobs row (reports.refresh last done) or query `pg_stat`? Ruling: store refresh marker in a tiny `reporting_meta(tenant_id, mv_name, refreshed_at)` written by refresh job (add to 0042).
- Job handler `reports.refresh` registered (Phase 8 runner): REFRESH MATERIALIZED VIEW CONCURRENTLY both MVs + meta stamps; registered in lib/jobs/handlers.ts (additive edit).
- CSV: `lib/domain/reporting/csv.ts` pure escaper (RFC4180 quote/double-quote, BOM prefix, CRLF) + export builders per report (same rows as loaders); route handler `app/(app)/app/insights/export/route.ts`? Exports as server actions returning CSV text → client download blob (simpler than route): `exportReportAction({report, range, format})` cap checks (R12 contact denial for readonly on clients export) + >10k cap ruling 4.
- Handlers/loaders in handlers.ts Phase 10 section (`loadInsightsData(deps, {report, range, ...})` dispatch) + wrappers `lib/actions/reporting.ts`.
- Test: `tests/integration/reporting.test.ts` — R1 dashboard==CSV minor-unit equality, R2 refund period placement, R3 renamed service historical name (snapshot), R4 occupancy override shrinks available, R5 utilisation−occupancy == buffer minutes, R7 tz bucketing edge (23:30 Kathmandu), R8 deactivated staff historical kept, R9 cohort <30d incomplete marker, R10 payout mismatch flagged w/ difference, R12 readonly export denial, R14 CSV escaping (comma/quote/newline in names), C17 past-due computation (seeded client interval math), funnel counts from emitted events.

### Task R3: Insights UI (S12 + sub-reports)

**Files:**
- Create: `app/(app)/app/insights/page.tsx` + `insights-client.tsx` (S12: 4 KPI cards w/ deltas (arrow+sign, not colour-only), range presets + custom date inputs (>2y warn + monthly grouping note), charts (revenue bars via divs w/ direct labels), `View as table` toggle per chart (R13), empty-period copy, Export CSV buttons, definition/asOf lines under each figure).
- Create: `app/(app)/app/insights/{revenue,occupancy,funnel,clients,staff,payouts}/page.tsx` (server loaders + client chart/table components in `components/reporting/` presentational: BarSeries, HeatmapTable, FunnelSteps, DataTable — tokens only, every chart paired table DESKTOP-FIRST + toggle, SR table available always via toggle).
- Nav: insights destination available:true (exists in nav table Phase 3 as available:false → flip + nav-table test update).
- Stories: minimal presentational stories for BarSeries/Heatmap if harness picks components/reporting (mirror calendar stories placement) — axe-clean required.

### Task R4: E2E + gate

- Create: `tests/e2e/insights.spec.ts` — dashboard KPIs render seeded figures (create visits via finalise domain in setup SQL/domain calls through test world helpers), range preset changes numbers, View-as-table parity (R13 DOM: table rows count == chart bars), CSV export downloads (content rows match, escaping case w/ comma name), past-due list shows seeded overdue client + Book button, readonly role: reports visible + clients CSV export refused (login legs skip without hosted env like calendar.spec — mirror skip pattern; public-safe legs run).
- `docs/phases/10.md` + `docs/a11y/phase-10.md` (chart a11y: tables behind charts, colour-never-alone, heatmap table equivalence, export announcements via LiveRegion).

## Self-review notes

- M26/M27 (gift/package liability) return null until Phase 11 tables (catalogue entries exist with deferred note).
- Commission M28: no config source in schema — metric stub 0 + documented (Phase 11 may add staff commission config if blueprints do).
- Full §12 perf suite re-run is Phase 13; Phase 10 proves R11-class legs only.
