# Frontend Architecture

**Status:** Normative · **Owner:** `04-architecture` · **Evidence:** `[S-5]` `[S-6]` `[S-20]`

---

## 1. Layers

```
app/**            routes, layouts, loading/error boundaries        ← may import anything below
components/**     composition and presentation                     ← may import lib/*, never app/*
lib/actions/**    server actions: parse → authorise → domain → DTO  ← may import domain + db
lib/domain/**     business logic, framework-free                    ← may import only lib/domain, lib/db types
lib/db/**         schema, typed client, withTenant                  ← may import nothing above
lib/format/**     the only money/time formatters                     ← pure
styles/tokens.css the only colours, spacing, type                        ← no imports
```

**Import rules (lint-enforced):**

| From | May not import |
|---|---|
| `lib/domain/**` | `next/*`, `react`, `components/**`, `app/**`, `lib/integrations/**` (only its port interfaces) |
| `components/**` | `app/**`, `lib/actions/**` (a component receives action results, it does not call actions) |
| `lib/db/**` | anything |
| any file under `components/**` or `app/**` | the service-role Supabase client |

The first rule is what makes the domain testable. The last is what prevents a key leak.

---

## 2. Rendering strategy per surface

| Surface | Strategy | Why |
|---|---|---|
| `/b/[slug]` shell | Server-rendered, `revalidate: 60`, tagged | LCP; the tenant's catalogue changes rarely |
| `/b/[slug]` availability | Server-rendered on demand, 30 s data cache | Availability changes constantly; caching it longer is dishonest |
| `/b/[slug]/confirmation` | Server-rendered, `no-store` | Renders the committed row |
| `/app/**` | Server Components, `dynamic = 'force-dynamic'` for data routes | Tenant data must never be cached across users |
| `/app/calendar` | Server shell + **client island** for the grid | Drag, resize, keyboard and realtime need the client; the data arrives server-rendered |
| `/app/sales/[id]` | Server data + client island for the totals | Recomputation on keystroke is local arithmetic |
| `/me/**` | Server, `dynamic` | — |
| `/ops/**` | Server, `dynamic` | — |
| `/embed/[slug]` | Server shell + the same client flow as `/b` | The widget must be independent of the host page's JS |

### 2.1 The client island rule

A component is a client component only if it needs one of: pointer gestures, local form state, browser
APIs, or a subscription. Everything else is a Server Component. The calendar is the largest island and is
deliberately a single one — splitting it into many would multiply the serialisation cost of its data.

---

## 3. Route structure

Following the App Router conventions from `[S-5]`:

```
app/
├── layout.tsx                          root: html, fonts, tokens, providers
├── (marketing)/layout.tsx               marketing shell (no sidebar)
├── (auth)/layout.tsx                    auth shell (centred card)
├── (booking)/layout.tsx                 booking shell; reads tenant by slug from params
│   └── b/[slug]/
│       ├── layout.tsx                   tenant fetch + theme injection (brand colour, font)
│       ├── page.tsx                     the 4-step flow; searchParams drive the step
│       ├── confirmation/[ref]/page.tsx
│       ├── manage/[token]/page.tsx
│       ├── policy/page.tsx
│       ├── reviews/page.tsx
│       └── team/[staffId]/page.tsx
├── (client)/me/layout.tsx               client shell
├── (app)/app/
│   ├── layout.tsx                       sidebar + top bar; server-side role resolution
│   ├── @drawer/                         parallel route slot for the appointment drawer
│   │   └── (.)appointments/[id]/page.tsx
│   ├── calendar/
│   │   ├── layout.tsx                   full-height, no page scroll
│   │   ├── page.tsx                     server: fetch range, render <Calendar initial … />
│   │   └── loading.tsx                  calendar skeleton
│   ├── appointments/[id]/page.tsx       full page (the drawer's non-JS fallback)
│   ├── clients/…
│   ├── services/…
│   ├── team/…
│   ├── sales/…
│   ├── availability/…
│   ├── insights/…
│   └── settings/…
├── (ops)/ops/…                         separate layout, separate cookie scope
├── (embed)/embed/[slug]/page.tsx       no shell, minimal layout
└── api/
    ├── v1/…                            partner REST
    ├── webhooks/stripe/route.ts
    ├── webhooks/google-calendar/route.ts
    └── availability/route.ts           widget reads
```

**Intercepting routes** (`(.)appointments/[id]`) give the drawer its URL: clicking an appointment pushes
`/app/appointments/{id}` and renders the drawer over the calendar; a direct visit renders the full page;
back closes the drawer. That is `[S-5]`'s documented pattern, used for its documented purpose.

---

## 4. The design system's plumbing

### 4.1 One token source, three consumers

```
styles/tokens.css
  ├─ @theme declarations           → Tailwind utilities (bg-surface, text-secondary, …)
  ├─ :root / [data-theme] blocks   → CSS variables for inline values and runtime theming
  └─ scripts/gen-email-tokens.ts   → an sRGB map for email templates
```

The tenant's brand colour is injected on `/b` by a `<style>` tag in the booking layout that redefines
`--color-accent-solid`, `--color-accent-solid-hover`, `--color-accent-subtle`, `--color-accent-text`,
`--color-border-focus` from the tenant's chosen hue, computed server-side (§6.1 of `02-tokens-color.md`).
One style tag, five variables, no re-theming machinery.

### 4.2 Component conventions

| Convention | Rule |
|---|---|
| File | `components/ui/button.tsx` exporting `Button` and its `buttonVariants` |
| Props | A single `<Name>Props` interface extending the primitive's props; `className` always last |
| Variants | `cva` with a closed variant set; no boolean explosion (`isPrimary && isLarge && isGhost` is forbidden) |
| Composition | `Card`, `CardHeader`, `CardBody`, `CardFooter` as separate exports, not props |
| `forwardRef` | Every component that renders a focusable element, so Radix and forms can target it |
| `asChild` | Where a component must render as a link, via Radix `Slot` |
| No default exports | Named only, so renames are refactors rather than file moves |
| Story | `button.stories.tsx` co-located, one story per variant, one per state group |

### 4.3 Forbidden patterns (lint-enforced)

| Pattern | Rule | Why |
|---|---|---|
| `text-[13px]`, `p-[7px]` | `no-arbitrary-value` | Escapes the scale |
| `bg-[#fff]`, `text-red-500`, `bg-brand-9` in a component | `no-literal-color` | Escapes the semantic layer |
| `style={{ color: … }}` | `no-inline-style-color` | Same |
| `Date.now()`, `new Date()` in `lib/domain` or `lib/format` | `no-restricted-globals` | DST correctness |
| `formatMoney`-like logic inline (`${amount/100}`) | `no-money-math-outside-domain` (custom AST rule) | Rounding and currency |
| `<img>` | `no-img-element` | Optimiser, sizing, LCP |
| A missing `autocomplete` on `type=email\|tel\|password` | `require-autocomplete` | WCAG 1.3.5 |
| An icon-only button without `aria-label` | `require-aria-label` | WCAG 4.1.2 |
| Importing `lib/db` outside its allow-list | `no-restricted-imports` | Tenancy safety |

Every one of these is a build failure, not a warning. A design system whose rules are warnings is a design
system that will be broken within a month.

---

## 5. State

| Kind of state | Where | Tool |
|---|---|---|
| Server data (appointments, clients, services) | Server Components; passed as props | — |
| URL state (filters, view, date, step, selected tab) | Search params | `nuqs`-style typed parsers or plain `URLSearchParams` helpers |
| Local UI state (open/closed, draft text) | Component state | `useState` |
| Form state | react-hook-form | Uncontrolled; zod resolver shared with the server |
| Optimistic mutations | `useOptimistic` + server action | Calendar move, check-in, small edits |
| Realtime | Subscription that calls `router.refresh()` | Never a second client-side data store |
| Preferences (theme, density, 12/24h, time zone) | Cookie + member row | Read server-side, no flash |
| Cross-page ephemeral (a toast after a redirect) | Search param consumed on mount | Survives the redirect without a global store |

**No global client store.** There is no Redux, no Zustand, no React Query cache. The server owns the data;
the URL owns navigation state; the cookie owns preference. If a feature seems to need a global store, the
feature is probably holding server data on the client, which is the bug.

### 5.1 Optimistic rules

| Allowed to be optimistic | Never optimistic |
|---|---|
| Calendar move (with authoritative rollback) | Booking commit |
| Check-in / complete / no-show | Payment |
| Toggle a setting | Cancellation with a fee |
| Reorder services | Anything that writes money |
| Mark a notification read | Member role changes |

Rollback must restore the exact prior visual state and show why. A failed optimistic move that leaves the
block in the new position is worse than no optimism.

---

## 6. Forms

```
schema (zod, in lib/domain/<module>/schema.ts)
  ├─ client: react-hook-form resolver  → inline validation, no round trip
  └─ server: action parses with the SAME schema → 400 with field errors if tampered
```

| Rule | Detail |
|---|---|
| One schema, two consumers | Duplicated validation is how a UI lets through what the server rejects |
| Field errors | The server returns `{ ok: false, fieldErrors: { email: '…' } }`; the form maps them onto the same fields |
| Optimistic errors | `useTransition`'s pending state is the submit state; no separate `isSubmitting` |
| Unsaved changes | A `beforeunload` guard only when a form is dirty and the action is destructive |
| Long forms | Autosave where the entity is durable (service settings); explicit save where the change has a consequence (policy) |
| Multi-step | State in search params, not in a store; a refresh must not lose it |

---

## 7. Error boundaries

| Boundary | Catches | Renders |
|---|---|---|
| `app/global-error.tsx` | Anything uncaught | A minimal shell with the reference id and a link home |
| `app/(app)/app/error.tsx` | A workspace page failure | The shell stays (sidebar, top bar); the content area shows the error and `Try again` |
| `app/(booking)/b/[slug]/error.tsx` | A booking failure | A sentence, the business phone, and a `Try again` that re-renders the same URL |
| Component-level (`<ErrorBoundary>`) | The calendar island | The calendar area degrades to the agenda list, which is server-rendered and cannot fail the same way |

The booking page's error boundary is the most important: a customer must never see a broken page with no
way to reach the business.

---

## 8. Performance obligations in the front end

| Obligation | Budget |
|---|---|
| JS on `/b/[slug]` first load | ≤ 90 KB gzipped (the flow's interactive parts only) |
| JS on `/app/calendar` first load | ≤ 200 KB gzipped (the island) |
| LCP on `/b/[slug]`, mid-tier phone, 4G | ≤ 1.8 s |
| INP on the calendar | ≤ 200 ms |
| CLS | ≤ 0.02 (everything with a known size has a reserved box) |
| Fonts | 2 files, subset, `preload` for the booking page's sans only, `font-display: swap` |
| Images | AVIF → WebP, explicit dimensions, `loading="lazy"` except the logo |

Measured by Lighthouse CI on a pulled build in CI, and by real-user metrics in production. A regression of
more than 10% on any budget blocks a merge.

---

## 9. Accessibility in components

Covered fully in `03-design/07-accessibility.md`. The engineering obligations:

| Obligation | Implementation |
|---|---|
| Focus management on route change | The layout focuses the `h1` after navigation |
| Focus trap in modals | Radix `Dialog` (does this correctly) |
| Live regions | One `<LiveRegion>` per layout, driven by a hook |
| Skip link | First element in every layout |
| Keyboard model for the calendar | A roving tabindex over `role="grid"` cells |
| Reduced motion | A global CSS guard plus a `useReducedMotion` hook for JS-driven animation |

---

## 10. Testing the front end

| Layer | Tool | What it must cover |
|---|---|---|
| Every component | Storybook + `test-runner` (axe) | Every variant, every state, both schemes |
| Every form | Vitest + Testing Library | Validation messages, error summary, focus-to-error, submit payload |
| Every flow | Playwright | The booking flow, checkout, calendar move, cancellation — **keyboard-only too** |
| Every route | Playwright + axe | Zero violations at 380/768/1280 px, both schemes |
| Visual | Playwright screenshots | The calendar at five densities, the booking page at 320 px, the confirmation page |

The visual baselines are committed. A change to a token that shifts every page is visible in one diff,
which is exactly the review a design system needs.
