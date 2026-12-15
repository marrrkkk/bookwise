# Bookwise Phase 3 — Shell + Setup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Direct user instruction 15 Dec 2026: **no review gates** — implement → codespace proof → commit.

**Goal:** Phase 3 (`01-phases.md` Phase 3): workspace shell (sidebar/rail/bottom tabs, top bar, account menu), `/app/onboarding` 5-step setup (bookable ≤10 min with template), settings (business/locations/account/team-roles), team management (invite, role change, last-owner + reassignment guards), role-filtered nav + read-only presentation. Gate: matrix §4 + §2, workflow S1–S15, shell a11y checklist.

**Architecture:** Migrations first (catalog skeletons 0005, policy skeleton 0013), then shell components, then routes over domain actions. Onboarding rail is the tour; `/app` redirects to onboarding until setup complete, then to the Phase-1 workspace home (calendar is Phase 6 — no placeholder calendar route exists in inventory; `/app` home remains the post-setup landing this phase).

**Tech Stack:** As Phases 0–2. New Radix deps as needed per component (exact pins, registry-verified): dialog, popover, dropdown-menu, tabs, progress, switch already in, separator already in.

## Global Constraints

- Phase 0–2 constraints bind (exact pins, codespace-only execution, tokens-only styling, layer rules, ADR-0026 context leaf, canonical capabilities).
- **Migration numbering ruling:** repo 0004 is taken (invitation pending-unique, Phase 1). Phase 3 migrations: `0005_catalog.sql` (services, service_categories, addons, service_addons, resources, service_resources, staff_services — verbatim schema-core `-- 0005 · Catalog`), `0013_policies_skeleton.sql` (cancellation_policies from 03-schema-features, without the appointments FK — that FK lands with appointments Phase 5). "0014 template defaults" = onboarding service templates as code constants (`lib/domain/onboarding/templates.ts`), no table. Settings columns already exist on tenants (Phase 1) — no settings-columns migration needed; slug-lock trigger defined in 0005-file era but ATTACHED only when appointments exists (Phase 5), same pattern as tenants-immutable.
- RLS in creating migrations (Phase 1 ruling); catalog tables via `apply_tenant_rls` generator calls per 04-rls (read exact calls from 04); services/addons writable by `settings:write`? — read 04 calls verbatim, do not invent.
- Nav filtering: ONE table in code (`lib/ui/nav.ts` destination×role visibility from inventory §3.1) imported by sidebar AND route guards; readonly role: primary actions ABSENT (not disabled) + single top notice "You have read-only access."
- Settings pages: explicit save with sticky bar when dirty (`Unsaved changes` + Save/Discard), consequence preview before save for hours/duration/price-affecting changes (count + list affected appointments — none exist Phase 3, preview still renders the pattern with 0 affected), success copy names the change.
- Team guards: promote-to-owner requires exact owner role (P7 ruling) + confirmation copy stating scope; demote/deactivate last owner refused by DB trigger AND UI; deactivate with future appointments blocked with reassignment flow (appointments Phase 5 — Phase 3 implements the guard shape against zero appointments + domain function seam); staff cannot change own role (auth-09); self-deactivate ends session, refused if last owner.
- Onboarding: rail persists until all 5 done, dismissible but returns every `/app` visit; steps 4–5 skippable with stated consequences; step 3 template path creates real service rows (accept-all ⇒ bookable); nothing asks for a card; email verification never blocks.
- Slug: editable until first booking (Phase 5 trigger attaches then); Phase 3 enforces server-side: slug change allowed only while zero appointments exist — appointments table doesn't exist yet, so the check is `appointments` relation absence ⇒ allow (documented seam: Phase 5 attaches trigger + this check becomes live). Timezone/currency immutability warnings are inline helpers before the field (workflow §1.2), enforcement via existing triggers when attached (Phase 5/9) + domain checks now against appointments/visits existence via to_regclass guards.

## Review Focus

- Nav visibility table drifting from guards (single source violated = auth-02 failure class).
- Onboarding step state stored server-side vs URL: refresh must not lose progress (searchParams per frontend-arch multi-step rule + rail completion derived from DB facts: tenant fields set, ≥1 location with hours, ≥1 service, ≥1 extra member invited-or-skipped marker, payment choice marker — completion flags storage design is implementer's call recorded in report; simplest honest: `tenants.onboarding` jsonb? NOT in schema — do NOT invent columns silently: derive completion from real rows where possible (business fields present, location exists, service exists) and steps 4/5 skip state in a cookie? Cookie is client-controlled… decision in T-C report with rationale; the rail rule is UX persistence, not security).
- Settings save without consequence preview for hours changes (S7-class flow tested Phase 5 when appointments exist; Phase 3 renders pattern with zero-affected state).
- Role-change capability delta copy (manager demo text in workflow §2.8 verbatim where given).

---

### Task T-A: Migrations 0005 catalog + 0013 policies

**Files:** `supabase/migrations/0005_catalog.sql` (verbatim schema-core catalog section: service_categories, services, addons, service_addons, resources, service_resources, staff_services + enums/indexes/FKs), `0013_policies_skeleton.sql` (cancellation_policies verbatim from 03-features minus appointments FK), RLS via generator calls per 04 (read exact), touch triggers, seed-phase1-style schema tests `tests/db/schema-catalog.test.ts` (FK cascades, partial uniques verbatim, RLS enabled via runner assert). Controller: snapshot regen + commit after proof.

### Task T-B: Shell + Phase-3 components

**Files:** `components/ui/{dialog,popover,dropdown-menu,toast,tabs,breadcrumb,progress-bar,button-group,tag-chip,list-row,empty-state,kbd,combobox}.tsx` (Radix where spec'd), `components/ui/{sidebar,top-bar,page-header,section,settings-nav,account-menu,onboarding-checklist,copy-field,danger-zone,usage-meter}.tsx`, each + stories (variant/state matrix). `lib/ui/nav.ts` (single visibility table). Density: sidebar rail/bottom-tabs via tokens.css breakpoints (no JS branching on viewport except matchMedia for More-sheet behavior if needed — CSS-first).

### Task T-C: Routes + domain/actions

**Files:** `lib/domain/tenancy/{changeMemberRole,deactivateMember,reassignAppointments?(seam),updateBusinessSettings,upsertLocation,listLocations}.ts`, `lib/domain/onboarding/{templates,progress}.ts`, `lib/domain/catalog/{createService,applyTemplate}.ts` (minimal Step-3 writes), `lib/actions/{team,settings,onboarding}.ts` (handlerscores pattern from P7), `app/(app)/app/layout.tsx` (real shell: rail/sidebar/topbar/account menu from nav table + guards), `app/(app)/app/page.tsx` (redirect: onboarding incomplete → /app/onboarding; complete → workspace home summary replacing Phase-1 placeholder), `app/(app)/app/onboarding/page.tsx` (5 steps, rail), `app/(app)/app/team/**`, `app/(app)/app/settings/{layout,business,locations,account,team/roles}/**`, `app/(app)/app/error.tsx`, `loading.tsx`.
Tests: domain integration (role change guards auth-08/09 legs, deactivate last-owner, slug-lock seam, template apply creates services, location CRUD), e2e auth-03 leg (readonly nav+no primary actions on workspace pages via Playwright with seeded DB session? Hosted deferred — prove via guard/NavTable unit + Playwright public render of settings pages redirecting unauthenticated; role-filtered rendering tested via server-component render with fabricated ctx headers in vitest node? Implementer chooses honest seams, states limits).

### Task T-D: Gate

Playwright e2e workspace legs (auth-02 role 403 on team route as staff via headers-fabricated request? — implementer designs within hosted-deferral honesty), edge-09 380px shell checks via storybook edges harness extension, `docs/phases/3.md` + `docs/a11y/phase-3.md`, full codespace verify + CI green.
