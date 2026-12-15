# Bookwise Phase 2 — Design System Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (modified by direct user instruction 15 Dec 2026: review gates removed — implement + codespace proof + commit, no reviewer dispatch). Steps use checkbox syntax.

**Goal:** Phase 2 Design System (`09-delivery/01-phases.md` Phase 2): every non-phase-specific component in `03-design/05-components.md` §1 in `components/ui`, interaction primitives (focus rings, live region, skip link, keyboard hook), density/theme providers (cookie-backed), form primitives completion, clone-protocol practice loop on Button + Field. Gate: matrix §1, §2 layout-extremes-on-stories, §14 `clone-01…05`, component a11y checklist (`found-14`, `found-15`).

**Architecture:** Tokens first (motion + density vars in `tokens.css`), providers second (server-rendered `data-theme`/`data-density` from cookies + route defaults, client toggle components), primitives third, components in batches with stories, axe driven by Playwright over the Storybook build (test-runner peers SB ^10 vs pinned 11 — Playwright+`@axe-core/playwright` is the found-14 mechanism this phase), visual baselines via Playwright screenshots committed from codespace runs.

**Tech Stack:** Phase 0/1 stack + `lucide-react` 1.91.0 (locked stack, currently missing — adopt now, replace hand-rolled SVGs), Radix primitives as needed per component (`@radix-ui/react-select|tooltip|avatar|checkbox|radio-group|switch` latest exact pins, registry-verified at scaffold, peers vs React 19.3), `tailwind-merge` (latest exact pin — `cn()` must dedupe conflicting classes so `className` truly merges last).

**Spec:** `MASTERPROMPT.md` §2.3 Phase 2 row; `03-design/05-components.md` §1/§2/§3/§4/§5/§10/§11; `06-interaction-and-motion.md`; `07-accessibility.md`; `10-design-clone-protocol.md`; `04-spacing-layout-grid.md` §1–2; `04-architecture/10-frontend-architecture.md` §1/§5.

## Global Constraints

- Phase 0/1 plan constraints still bind (exact pins, codespace-only execution, tokens-only styling, layer rules, no global client store, components never fetch, components never format money/time — call `lib/format/*` only).
- **No review gates** (direct user instruction 15 Dec 2026): implement → codespace proof → commit. Reviewer subagents are not dispatched for Phase 2+.
- Density/theme: `data-density`/`data-theme` attributes (never JS branching in components); CSS variables carry density (`--control-h`, `--row-h`, `--row-py`, `--card-pad`); cookie + member row persistence, read server-side in root layout (no flash).
- Stories: one per variant+state (§11), axe-clean both schemes via the Playwright storybook harness, visual baselines committed.
- Clone practice (Button + Field): capture → measure → map → build → diff → record per `10-design-clone-protocol.md`, using the **Reverse Engineer Anything skill** for capture/measurement (MASTERPROMPT §3.9); no reference assets committed; mapping tables + dated reference URLs recorded in `09-ui-screen-specs.md` register / phase doc.
- P7 (Phase 0 human walkthrough) and hosted-Supabase provisioning remain user-owned follow-ups, recorded in gate docs, not blockers for Phase 2 code.

## Review Focus

- `cn()` without tailwind-merge silently keeps conflicting classes (later className loses by CSS order) — merging must be real.
- Density variables leaking the wrong height to touch surfaces (iOS zoom: inputs <16px on touch).
- Storybook axe harness visiting iframe URLs with globals for theme/density — wrong param shape = false-green dark-mode checks.
- Visual baselines flaking across codespace vs CI font rendering — baselines generated in codespace; CI tolerance via `toHaveScreenshot` maxDiffPixels small but nonzero.
- Lucide icon sizing/stroke (1.75) consistency vs hand-rolled SVGs being replaced.

---

### Task D1: Foundations — motion/density tokens, cn merge, lucide, providers

**Files:**
- Modify: `styles/tokens.css` — motion vars (`--duration-instant/fast/base/slow`, `--ease-out-expo: cubic-bezier(0.16,1,0.3,1)`, `--ease-in-out-soft: cubic-bezier(0.4,0,0.2,1)` exposed via `@theme` as `--ease-out-expo`/`--ease-in-out-soft` utilities + plain `:root` vars for duration); density var blocks `[data-density="compact|default|touch|comfortable"]` defining `--control-h`, `--row-h`, `--row-py`, `--card-pad` per 04 §2 table; reduced-motion guard (`@media (prefers-reduced-motion: reduce)` kills transforms/transitions per 06 §7.1); skeleton shimmer keyframes 1.4s (`--animate-skeleton`? TW4 animate theme var) if used by Skeleton in D3 — define keyframes in tokens.css.
- Modify: `components/ui/cn.ts` — `twMerge(clsx(...))` with `tailwind-merge` dep.
- Modify: `package.json` — add exact pins: `lucide-react` 1.91.0, `tailwind-merge` (registry latest at scaffold), Radix packages needed in D3 only (add then, not here).
- Create: `lib/ui/preferences.ts` (server-safe helpers: cookie names `bw-theme`/`bw-density`, parse/serialize, resolve route-default density: `(auth)`+public→touch, `(app)`→default; theme resolve cookie→member-row value passed from layout) + `components/ui/theme-provider.tsx` / `density-provider.tsx` (client: context + toggle setters writing cookies via document.cookie, setting html dataset attrs; values applied server-side by layout to avoid flash — providers hydrate from props).
- Modify: `app/layout.tsx` — read cookies server-side (`cookies()` from next/headers), set `data-theme` (resolved: cookie light/dark else light; `system` member pref resolved client-side post-mount by provider) + `data-density` (cookie else route default — layout is root: route-default needs pathname... root layout doesn't know route; set density attr on `(auth)`/`(app)` segment layouts instead (wrapper divs) + theme on `<html>` in root from cookie. CSS vars inherit to subtree either way.)
- Modify: `app/(auth)/layout.tsx`, `app/(app)/layout.tsx` — density wrappers (`data-density="touch"` auth — actually set on the wrapper div in each segment layout; `(app)` default with media-query behaviour in tokens.css for <lg → touch vars via `@media (max-width: 1023px)` block scoped `[data-density="default"]`).
- Modify: `.storybook/preview.ts` — add density globalTypes + decorator (sets `data-density` on a wrapper/html), theme decorator already exists.
- Create: `components/ui/focus.ts` — shared focus-ring class string const (`focus-visible:outline-2 ...`) used by primitives (single source).
- Replace hand-rolled SVGs with lucide in Button spinner (LoaderCircle), Field error icon (CircleAlert), Alert icons (per-variant lucide icons) — stroke width 1.75 via `strokeWidth={1.75}` prop, sizes per spec (16px dense, 20px default).

**Interfaces:**
- Produces: `cn()` (D3 everywhere), density/theme attrs contract (every component reads vars, never branches), `focusRing` const, lucide convention.

- [ ] Step 1: failing checks first where pure (preferences parse edge cases unit test; cn merge conflict test: `cn('p-2','p-4') === 'p-4'`).
- [ ] Step 2: tokens + providers + layouts + preview density global.
- [ ] Step 3: codespace: build (CSS contains density vars), storybook build + foundation story in both densities via Storybook UI globals (manual curl of storybook iframe with globals param 200), dev curl `/login` HTML has data-density touch wrapper, `/` root has data-theme from cookie default light.
- [ ] Step 4: commit.

### Task D2: Interaction primitives

**Files:**
- Create: `components/ui/skip-link.tsx` — anchor `Skip to content`, first focusable, visually-hidden-until-focus classes (token-based sr-only pattern), href `#content`.
- Create: `components/ui/live-region.tsx` — `LiveRegion` (polite default, assertive prop) + `useLiveRegion()` hook (announce(msg, priority)) rendering a single aria-live region (visually hidden), message updates clear-then-set for re-announce.
- Create: `lib/ui/keyboard.ts` — pure key-decision core `shouldHandleShortcut(eventLike, ctx)` (typing target check: input/textarea/select/contentEditable → only Esc passes; modalOpen flag → only Esc/definitions) + `useKeyboardShortcuts(handlers)` hook (⌘K/Ctrl+K, `?`, `g` sequences with 500ms buffer, `n`, `/` focus search by selector prop, Esc stack) — no global listeners leaking (cleanup), no fire while typing (SC 2.1.4) + `singleKeyEnabled` flag (default on, ops off — prop).
- Modify: `app/layout.tsx` — render `<SkipLink/>` first in body + `<main id="content" tabIndex={-1}>` wrapper around children (route-change focus target contract for later shells).
- Stories: `components/ui/skip-link.stories.tsx`, `live-region.stories.tsx` (announce demo button), keyboard hook story (demo surface listing bindings + `?` sheet state local).
- Tests: unit for shouldHandleShortcut matrix (typing targets, modal, modifiers, g-sequence state machine pure reducer if extracted); keyboard tests via Playwright in D5 harness (Tab order through skip link, Esc close) — at minimum in D5.

- [ ] Steps: RED unit (shortcut decision) → implement → codespace: vitest + build + dev curl (skip link first in DOM order on /login).

### Task D3: Component batch A — actions/inputs/display

**Files (each: component + stories per variant/state + axe via D5 harness later):**
- `components/ui/icon-button.tsx` (1.2, requires aria-label prop enforced by TS), `link.tsx` (1.4 default/subtle/external with ArrowUpRight lucide for external), `textarea.tsx` (2.2 auto-grow 1→8 rows via field-sizing or JS resize — `field-sizing: content` CSS with max-height cap + scroll), `select.tsx` (2.3 native styled select w/ chevron, density height var), `checkbox.tsx`+`radio.tsx`+`switch.tsx` (2.5 via Radix primitives styled, label+description+error slots composed with Field patterns), `avatar.tsx` (3.1 initials + data-n bg + status dot, sizes 24/32/40/56), `badge.tsx` (3.2 variants×styles), `card.tsx` (3.5 interactive/selected, header/body/footer slots), `skeleton.tsx` (3.8 text/avatar/row/card/table shapes, shimmer animation token), `separator.tsx` (3.9), `tooltip.tsx` (4.7 Radix, 400ms delay, Esc dismiss), `spinner.tsx` (6.6 lucide LoaderCircle, sizes, role=status + aria-label required).
- Radix deps added here exact-pinned: `@radix-ui/react-tooltip`, `@radix-ui/react-avatar`(if initials custom is simpler — custom initials + no Radix avatar needed; choose custom, skip dep), `@radix-ui/react-checkbox`, `@radix-ui/react-radio-group`, `@radix-ui/react-switch`, `@radix-ui/react-select` ONLY if listbox variant attempted (default: native select only, listbox deferred note in report).
- Modify: `components/ui/button.tsx` (active: one-step-darker via token hover-step classes per variant — no brightness filter; disabled cursor win already fixed in P8-fix; icon prop typed `icon?: ReactNode` rendered at size per size spec w/ gap), `input.tsx` (height `var(--control-h)` instead of fixed h-11 — auth touch wrapper supplies 44px, workspace default 32px), `field.tsx` (`optional` prop → "(optional)" suffix when not required per §3 default convention; keep required `*` when required).
- Stories for every new component + updated stories for changed Button/Input/Field (density global in preview proves heights).

- [ ] Steps: per component RED story-first (story renders variant/state matrix) → implement → batch codespace proof (build + storybook build).

### Task D4: Form primitives completion (2.12 pulled forward)

**Files:**
- Create: `components/ui/form.tsx` — `Form` wrapper (form element, noValidate, onSubmit via RHF handleSubmit passed by caller pattern per §6: actually a `FormProvider`-based helper `useAppForm`? Keep minimal per spec text: error summary component `FormErrorSummary({errors, fieldLabels})` (role=alert? spec §6: focus error summary, first link focuses field — implement summary list of anchor buttons calling field focus via document.getElementById), `fieldErrorMessage(errors, name)` helper, blur-validation wiring helper `appForm(schema)` returning useForm options (mode:'onBlur', reValidateMode:'onChange') typed loosely for RHF v7.
- Modify: `components/ui/field.tsx` — blur validation is caller/RHF concern (documented in form helper, not Field).
- Stories + validation test (summary lists errors, click focuses first invalid field — jsdom-less: Playwright D5 covers focus behaviour on a story; unit test summary rendering via renderToStaticMarkup).

### Task D5: Storybook axe + visual regression harness (found-14/15, §2 extremes)

**Files:**
- Create: `tests/storybook/axe.spec.ts` — Playwright: fetch `storybook-static/index.json` (after `npm run storybook build` in test setup globalSetup? simpler: test reads index.json if present else skips with clear message — CI order: storybook build step BEFORE playwright test step in ci.yml), iterate story entries, visit `iframe.html?id=<id>&viewMode=story&globals=theme:light,density:default` (+dark variant), AxeBuilder wcag2a/2aa/21a/21aa/22aa → expect 0 violations per story per scheme. Cap runtime: stories count is Phase-2 sized (~40 stories × 2 schemes).
- Create: `tests/storybook/visual.spec.ts` — toHaveScreenshot per story (light) + key stories dark, baselines in `tests/storybook/__snapshots__/` committed (generated in codespace; test-results gitignored already).
- Modify: `.github/workflows/ci.yml` — after Build Storybook: `npx playwright test tests/storybook` (axe+visual). Existing auth e2e step stays.
- found-15 inventory check: `tests/storybook/inventory.test.ts` (vitest): every §1 Phase-2 component ID has ≥1 story file (assert list of expected story files exists + storybook index contains entry per component display name... simplest honest check: expected stories registry in test mirroring D3 deliverables list).

### Task D6: Clone practice loop (Button + Field) + gate

**Files:**
- Capture/measure Button + Field reference states via REA skill (browser, reference product per 09-ui-screen-specs references — controller-selected public reference, any SaaS booking/app UI with button+form field; never committed assets).
- Create: mapping tables + verification register rows in `09-ui-screen-specs.md` (append practice-loop section with dated reference, Same/Snapped/Deliberate rows, diff verdicts vs §5.2 thresholds) + `docs/phases/2.md` gate checklist + `docs/a11y/phase-2.md` (07 §4.2 component checklist: keyboard tab counts on stories, zoom, reduced motion/contrast, forced colours, text-spacing overrides — recorded from harness runs + manual notes).

- [ ] Steps: REA capture (controller, browser) → measurement tables → adjust Button/Field only where mapping says Snapped within token rules → diff screenshots vs reference (controller) → register rows → codespace full verify + CI green → gate commit.

## Self-review notes

- Scope ruling: Phase 2 = the 15 §1 rows with Phase column 2 (1.1 1.2 1.4 2.1 2.2 2.3 2.5 2.11 3.1 3.2 3.5 3.8 3.9 4.7 6.6) + 2.12 form primitives pull-forward + 4.10 completion (sticky variant). Phase-3 generics (1.3/2.4/3.4/3.6/3.10/4.1/4.4/4.5/4.9/5.x/6.5/12.x) stay Phase 3 — recorded here so found-15's inventory check enumerates exactly this set.
- found-14 mechanism: test-runner is peer-blocked on SB11 (registry-verified) → Playwright-over-storybook-build is the mechanism; documented in gate doc.
- Density: stored enum (compact|default|touch) vs route modes (comfortable is route-derived only for /b ≥768px, Phase 5) — providers support all 4 CSS modes; cookie stores resolved theme/density.
