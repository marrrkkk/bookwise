# Tokens — Spacing, Layout, Grid, Radius and Elevation

**Status:** Normative · **Owner:** `03-design`

---

## 1. Spacing scale

A 4 px base unit. Every spacing value in the product is a multiple, and comes from this scale.

| Token | Value | Common use |
|---|---|---|
| `space-0` | 0 | — |
| `space-px` | 1 px | Hairline separators, inset rings |
| `space-0-5` | 2 px | Icon-to-label in a chip |
| `space-1` | 4 px | Tight inline gap |
| `space-1-5` | 6 px | Chip padding vertical |
| `space-2` | 8 px | Base gap between related inline items |
| `space-2-5` | 10 px | — |
| `space-3` | 12 px | Control horizontal padding (compact), list row vertical (dense) |
| `space-4` | 16 px | Standard gap; card padding (compact); page gutter on mobile |
| `space-5` | 20 px | — |
| `space-6` | 24 px | Card padding (comfortable); section gap |
| `space-8` | 32 px | Between blocks; booking page section gap |
| `space-10` | 40 px | — |
| `space-12` | 48 px | Between page sections |
| `space-16` | 64 px | Booking page major section separation |
| `space-20` | 80 px | — |
| `space-24` | 96 px | Empty-state vertical centring on booking page |

**Rules**

1. **No arbitrary spacing.** `p-[13px]` is a defect. The only exception is `space-px`.
2. **Vertical rhythm is the multiple of the base unit**: a card's inner padding and its gap to the next
   card come from the same 4 px grid so that stacked cards align.
3. **Density mode changes the token, not the markup.** A dense table sets `--row-py: var(--space-1-5)`;
   a comfortable one sets `--row-py: var(--space-3)`. Components read the variable.
4. **Inline gaps use `gap`, not margins.** No component sets a margin on a child it does not own.

---

## 2. Density modes

| Mode | Row height | Control height | Card padding | Where |
|---|---|---|---|---|
| `compact` | 32 px | 28 px | `space-3` | `/ops`, dense tables in `/app` at ≥ 1280 px if the user chooses |
| `default` | 36 px | 32 px | `space-4` | `/app` at ≥ 1024 px |
| `touch` | 48 px | 44 px | `space-4` | `/app` at < 1024 px, all of `/b/*`, `/me` |
| `comfortable` | 56 px | 44 px | `space-6` | `/b/*` on ≥ 768 px |

The mode is a CSS variable set on a wrapper (`data-density="touch"`), resolved at the layout level from
the route and viewport. Components never branch on density in JavaScript; they read the variable. This
keeps one component tree and makes the density auditable in one place.

---

## 3. Breakpoints

Tailwind defaults are reset and replaced so that there is exactly one set of breakpoints in the product.

| Token | Value | Becomes |
|---|---|---|
| `xs` | 380 px | Smallest supported workspace width |
| `sm` | 640 px | Large phone landscape |
| `md` | 768 px | Tablet portrait — booking page gains the two-column summary |
| `lg` | 1024 px | Workspace switches from touch to default density; sidebar expands from rail to full |
| `xl` | 1280 px | Calendar gains the resource column; tables gain the compact density option |
| `2xl` | 1536 px | Content max-width reached |

```css
@theme {
  --breakpoint-xs: 23.75rem;
  --breakpoint-sm: 40rem;
  --breakpoint-md: 48rem;
  --breakpoint-lg: 64rem;
  --breakpoint-xl: 80rem;
  --breakpoint-2xl: 96rem;
}
```

There is no `3xl`. Beyond 1536 px the content is centred with a max width; a wider screen buys nothing.

---

## 4. Page shells

### 4.1 Booking surface shell (`/b/[slug]`)

```
┌─────────────────────────────────────────┐
│  header (business identity)             │  sticky, 56 px, bg-canvas/85 + blur
├─────────────────────────────────────────┤
│                                         │
│  content                                │  max-width: 640 px (step 1–3)
│  ↕ space-8 between sections            │             560 px (step 4 details)
│                                         │  gutter: space-4 (< md) / space-6 (≥ md)
│                                         │
├─────────────────────────────────────────┤
│  sticky summary bar (from step 3)       │  72 px + safe-area-inset-bottom
└─────────────────────────────────────────┘
```

- **One column at every width.** A two-column booking page (service list beside calendar) is a
  desktop convention that hides the service list behind a scroll on a phone. At `≥ md` the *summary*
  becomes a fixed right column (320 px) and the flow stays single-column on the left.
- **Header** holds: logo (32 px), business name, and — on step 1 only — the rating and “open now” chip.
  It does not hold navigation.
- **Progress dots** sit directly under the header, 4 dots, 24 px total height, with the step label
  (`1 of 4 · Choose a service`) as `caption` text. Steps before the current one are tappable.
- **Sticky summary bar** appears from step 3: chosen service · date/time · price on the left, primary
  action on the right (full width below `sm`).
- **Safe areas** are always respected: `padding-bottom: calc(var(--space-4) + env(safe-area-inset-bottom))`.

### 4.2 Workspace shell (`/app/*`)

```
┌──────────┬──────────────────────────────────────────────┐
│ sidebar  │ top bar (56 px fixed)                        │
│ 240 px   │  page title · filters · primary action        │
│ (64 px   ├──────────────────────────────────────────────┤
│  rail    │                                              │
│  < lg)   │ content                                      │
│          │  padding: space-6 (≥ lg) / space-4 (< lg)     │
│          │  max-width: none — the calendar needs width   │
│          │                                              │
└──────────┴──────────────────────────────────────────────┘
```

- **Sidebar**: 240 px expanded at `≥ lg`, 64 px icon rail at `md`–`lg`, replaced by a bottom tab bar
  (56 px + safe area) below `md`. The account menu is pinned to the bottom of the sidebar in all three
  forms.
- **Top bar**: fixed, 56 px, `bg-canvas` with a `border-subtle` bottom. Left: page title (`heading-page` at
  `≥ lg`, `heading-section` below). Right: filters, then one primary action. No breadcrumbs inside `/app`
  — the sidebar *is* the breadcrumb.
- **Content max width**: unconstrained for `/app/calendar` and `/app/sales` (they use the width), 1200 px
  for list and settings pages, 720 px for forms and reading pages.
- **The calendar owns the viewport height.** `/app/calendar` uses `h-[calc(100dvh-56px)]` and scrolls
  internally; the page itself never scrolls. Every other page scrolls normally.

### 4.3 Client area shell (`/me/*`)

Same as the booking shell, plus a two-item bottom navigation (Appointments, Account) at 56 px.

### 4.4 Ops shell (`/ops/*`)

Sidebar 200 px, top bar 44 px, content full width, `compact` density. Distinct from `/app` so that an
operator can never confuse the two — and so that a screenshot in a support ticket is unambiguous.

---

## 5. Grids and layouts used in the product

| Layout | Spec | Where |
|---|---|---|
| **Service list** | Single column, rows 64 px (comfortable) / 56 px (touch); name left, `duration · price` right, chevron | `/b` step 1 |
| **Date strip** | Horizontal scroll, 14 items, each 56 × 72 px, `snap-x` with `snap-start`, 8 px gap | `/b` step 2 |
| **Slot grid** | 3 columns at ≥ 380 px, 2 columns below; chips 44 px tall; grouped by Morning / Afternoon / Evening | `/b` step 3 |
| **Details form** | Single column, `space-4` between fields, labels above inputs, no placeholders as labels | `/b` step 4 |
| **Summary (desktop)** | Right column 320 px, sticky, `top: 72 px` | `/b` ≥ md |
| **Calendar day view** | One column per staff; time gutter 56 px left; 1 hour = 56 px default, user-scale 40–80 px; appointments absolutely positioned by minute | `/app/calendar` |
| **Calendar week view** | 7 day columns × staff rows (staff rows only when > 1 staff and `resource mode` is on) | `/app/calendar` |
| **Calendar month view** | 7 columns, row height responsive, ≤ 3 appointment chips + “+N more” | `/app/calendar` |
| **Agenda list** | Rows 72 px: time column 72 px, then client + service + staff, then status + price | `/app/calendar?view=agenda` |
| **Client list** | Table: name (with avatar), contact, last visit, next visit, visits, spend; sticky header | `/app/clients` |
| **Checkout** | Two columns at ≥ lg: lines/summary 1fr, payment 360 px; single column below | `/app/sales/[id]` |
| **Settings** | Nested nav 220 px + form 720 px | `/app/settings/*` |
| **KPI row** | 4 cards, `grid-cols-2 md:grid-cols-4`, each 96 px tall, number `numeric-lg` | `/app/insights` |
| **Charts** | Single column, full width, 280 px tall, one chart per question | `/app/insights` |

---

## 6. Radius

| Token | Value | Use |
|---|---|---|
| `radius-xs` | 4 px | Badges, chips, checkboxes |
| `radius-sm` | 6 px | Inputs, selects, small buttons |
| `radius-md` | 8 px | Buttons, cards, appointment chips |
| `radius-lg` | 10 px | Panels, popovers, drawers |
| `radius-xl` | 14 px | Dialogs, sheets (mobile) |
| `radius-2xl` | 20 px | The booking page's primary action card only |
| `radius-full` | 9999 px | Avatars, status dots, the now-indicator dot |

**Rules**

1. **Concentric nesting.** A child inside a parent with `radius-md` and `space-1` padding uses
   `radius-sm`, computed as `calc(var(--radius-md) - var(--space-1))`. Never a hard-coded value.
2. **Appointment chips in the calendar use `radius-sm` (6 px)** — larger radii clip the label at
   20-minute durations.
3. **No fully-round buttons in the workspace.** `radius-full` is for dots and avatars only. On the
   booking page, the primary CTA is `radius-md`; the client area may use `radius-full` for the single
   primary pill.

---

## 7. Elevation

Three levels. Elevation means "this floats above the page", nothing else.

| Token | Light | Dark | Use |
|---|---|---|---|
| `shadow-sm` | `0 1px 2px oklch(0% 0 0 / 0.06), 0 1px 1px oklch(0% 0 0 / 0.04)` | none | Cards at rest in a scrolling list (optional), sticky headers |
| `shadow-md` | `0 2px 4px oklch(0% 0 0 / 0.06), 0 4px 12px oklch(0% 0 0 / 0.05)` | `0 2px 6px oklch(0% 0 0 / 0.45)` | Popovers, dropdowns, the command palette |
| `shadow-lg` | `0 8px 24px oklch(0% 0 0 / 0.10), 0 2px 6px oklch(0% 0 0 / 0.06)` | `0 8px 24px oklch(0% 0 0 / 0.55)` | Drawers, dialogs, bottom sheets |

**Rules**

1. **Borders before shadows.** Every floating surface also has `border-subtle`; the shadow adds
   separation from the surface behind, the border defines the edge. This is what makes dark mode work
   with almost no shadow.
2. **A card inside a card never gets a shadow.** Nested containers use `bg-subtle` + `border-subtle`.
3. **No shadow on the page background, the sidebar, or the calendar grid.** They are the page.
4. **`shadow-focus`** is not a shadow token: focus is `outline: 2px solid var(--border-focus);
   outline-offset: 2px`, applied with `:focus-visible` only.

---

## 8. Iconography

| Property | Value |
|---|---|
| Family | **Lucide** (single family, tree-shaken, `stroke-width: 1.75`) |
| Sizes | 16 px (inside dense controls), 20 px (default in `/app`), 24 px (booking page, empty states) |
| Colour | `currentColor`, inheriting the text token |
| Alignment | Optical alignment to the text baseline; `translateY(0.5px)` on 16 px icons in buttons |
| Decorative icons | `aria-hidden="true"` |
| Meaningful icons | Adjacent visible label, or `aria-label` when genuinely icon-only |

**Forbidden:** mixing icon families; emoji as iconography; filled and outline icons in the same view;
icons as the sole label in the workspace except for a documented closed set (search, filter, close,
more, chevron) that always carries a `title` and an `aria-label`.

---

## 9. Media and imagery

| Context | Ratio | Notes |
|---|---|---|
| Tenant logo | 1:1, displayed at 32/40/56 px | `object-contain` on a `bg-subtle` rounded square; never stretched |
| Staff avatar | 1:1, displayed at 24/32/40 px | Initials fallback on `data-n` background; no generic silhouette |
| Service image (booking page, optional) | 4:3, displayed 72 × 54 px in a row | If absent, the row has no empty image slot — the text left-aligns |
| Business cover (booking page header, optional) | 16:9 at 96 px tall | Only shown at ≥ md; never pushes content below the fold |
| Client photo (intake, optional) | 4:3 | Never required |

All images: `loading="lazy"` except the logo, explicit `width`/`height` to reserve space, `alt` always
present (empty for decorative), served through the image optimiser at 1×/2× with AVIF then WebP.
