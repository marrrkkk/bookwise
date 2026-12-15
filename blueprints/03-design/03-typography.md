# Tokens — Typography

**Status:** Normative · **Owner:** `03-design`

---

## 1. Families

| Token | Family | Fallback stack | Where |
|---|---|---|---|
| `font-sans` | **Inter** (variable, `wght` 400–700, `opsz`) | `"Inter var", "Inter", ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif` | Everything by default |
| `font-numeric` | **Inter** with `font-variant-numeric: tabular-nums` | inherits `font-sans` | Prices, times, counts, durations, table figures |
| `font-mono` | **JetBrains Mono** | `ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace` | API keys, webhook payloads, IDs, log lines — `/ops` and developer settings only |

**Why Inter.** It is designed for interface text at small sizes, its variable axis keeps the payload
small, its tabular figures are true tabular figures (essential for a calendar and for prices), and it
has an unusually complete `tnum` + `case` feature set. It also sets at 14 px without the optical
thinning that system stacks suffer at 200% zoom.

**Why not a second display face.** Two families are a maintenance cost and a consistency risk. The
booking page's headline weight comes from Inter at 32–40 px / 600, with tighter tracking — not from a
serif or a geometric display face. One exception is granted, and only for a tenant's own brand: the
tenant may set `tenant.display_font` to one of three approved Google-hosted faces (see §7). That is a
tenant choice, not a Bookwise token.

---

## 2. Type scale

Base 16 px at the root. The workspace uses a **dense** subset; the booking page uses the **generous**
subset. Both come from one scale so that a component can be reused across surfaces without a font
override.

| Token | Size | Line height | Tracking | Weight | Use |
|---|---|---|---|---|---|
| `text-2xs` | 11 px / 0.6875rem | 16 px | +0.02em | 500 | Uppercase category labels in the calendar gutter, table micro-labels. **Workspace only** |
| `text-xs` | 12 px / 0.75rem | 16 px | +0.01em | 400 | Metadata, badges, timestamps, helper text, table cells (compact) |
| `text-sm` | 13 px / 0.8125rem | 18 px | 0 | 400 | Dense workspace body, calendar appointment labels, form labels |
| `text-base` | 14 px / 0.875rem | 20 px | 0 | 400 | Workspace body default |
| `text-md` | 15 px / 0.9375rem | 22 px | 0 | 400 | Mobile workspace body, mobile form fields |
| `text-lg` | 16 px / 1rem | 24 px | 0 | 400 | **Booking page body default**, any input on iOS (prevents zoom) |
| `text-xl` | 18 px / 1.125rem | 26 px | −0.01em | 500 | Card titles, section headings |
| `text-2xl` | 20 px / 1.25rem | 28 px | −0.011em | 600 | Page section headings, drawer titles |
| `text-3xl` | 24 px / 1.5rem | 32 px | −0.014em | 600 | Page titles in `/app` |
| `text-4xl` | 28 px / 1.75rem | 36 px | −0.016em | 600 | Booking page step headings |
| `text-5xl` | 32 px / 2rem | 40 px | −0.018em | 600 | Booking page business name, confirmation headline |
| `text-6xl` | 40 px / 2.5rem | 48 px | −0.02em | 600 | Confirmation hero on ≥ 768 px; marketing only |

**Rules**

1. **Booking page body is `text-lg` (16 px), never smaller.** iOS zooms any input below 16 px, which
   breaks the funnel. This is enforced by a lint rule on `/b/*` and `/embed/*`.
2. **Workspace body is `text-base` (14 px)** at ≥ 1024 px and `text-md` (15 px) below.
3. **Never below 12 px anywhere**; `text-2xs` (11 px) is permitted only for uppercase labels with
   letter-spacing, where the shape is a symbol as much as a word.
4. **Line height is tokenised, not derived.** `leading-none` through `leading-loose` exist, but every
   scale step ships with its intended line height; overriding it is a defect unless documented.
5. **Tracking is negative above 18 px** and neutral below 16 px. Positive tracking only for uppercase
   micro-labels.

---

## 3. Text styles (composites)

Components consume these composites, not raw size + weight pairs. A style is a named bundle of size,
line height, weight, tracking and colour.

| Style | Definition | Use |
|---|---|---|
| `display-lg` | `text-6xl` / 600 / −0.02em / `text-primary` | Confirmation headline |
| `display-md` | `text-5xl` / 600 / −0.018em / `text-primary` | Business name on booking page |
| `heading-page` | `text-3xl` / 600 / `text-primary` | `/app` page title |
| `heading-section` | `text-2xl` / 600 / `text-primary` | Section within a page |
| `heading-card` | `text-xl` / 500 / `text-primary` | Card and drawer title |
| `heading-sub` | `text-sm` / 600 / +0.02em / uppercase / `text-secondary` | Group heading inside a form or list |
| `body-lg` | `text-lg` / 400 / `text-primary` | Booking page body |
| `body` | `text-base` / 400 / `text-primary` | Workspace body |
| `body-sm` | `text-sm` / 400 / `text-primary` | Dense table cells |
| `label` | `text-sm` / 500 / `text-primary` | Form labels; required marker is a separate element |
| `helper` | `text-xs` / 400 / `text-secondary` | Helper and hint text |
| `caption` | `text-xs` / 400 / `text-secondary` | Timestamps, counts, attribution |
| `numeric-lg` | `text-2xl` / 600 / `font-numeric` / `text-primary` | Totals, KPIs, price on confirmation |
| `numeric` | `text-base` / 500 / `font-numeric` | Prices in lists, durations |
| `numeric-sm` | `text-sm` / 400 / `font-numeric` | Table figures |
| `badge` | `text-xs` / 500 / `text-secondary` | Status chips |
| `link` | inherits / `text-brand` / underline on hover only | Inline links; always distinguishable from body by colour **and** by underline in prose |

---

## 4. Numeric and tabular rules

A booking product is made of numbers. These rules are absolute.

1. **`font-numeric` (tabular figures) is mandatory for**: prices, totals, durations, times in a list,
   counts, table columns, KPI figures, calendar hour labels, and the date strip.
2. **Times in prose are not tabular** and use `font-sans` normally, because a single time in a
   sentence reads better proportionally (`3:15 pm`).
3. **Colon separators are always `:` and always in the viewer's 12h/24h preference**; a narrow
   no-break space is inserted between the number and `am`/`pm`.
4. **Prices** use the tenant's locale grouping and the currency's symbol position, rendered by
   `Intl.NumberFormat`. The component never formats money itself.
5. **Durations** are `45 min`, `1 hr`, `1 hr 30 min`. Never `0:45`, never `45m` in the workspace, never
   `00:45:00`.
6. **Ranges** are `9:00 – 10:30 am` with a single `am` when both sides share a meridiem, and an en dash
   with hair spacing. Across meridiem or day boundaries both are written: `11:30 am – 1:00 pm`.
7. **Negative money** is `−$20.00` with a true minus sign (U+2212) and the danger text colour, never
   parentheses.

---

## 5. Measure and wrapping

| Context | Max line length |
|---|---|
| Booking page body text (descriptions, policy copy) | 68 characters (`max-w-[34ch]`–`max-w-[38ch]` at 16 px) |
| Workspace prose (notes, form help) | 80 characters |
| Table cells | No limit; truncate with ellipsis and a `title` |
| Email body | 560 px container, 65 characters |

Never hyphenate. Never justify. `text-wrap: balance` on headings of 3 lines or fewer;
`text-wrap: pretty` on paragraphs ≥ 2 lines. Truncation always pairs with a way to see the whole value
(tooltip on hover, expansion on tap, or a detail view) — never a silent ellipsis on data the user needs.

---

## 6. Accessibility obligations

1. **200% text zoom without loss of content or function** (WCAG 1.4.4). Consequences: no fixed-height
   text containers, no `overflow: hidden` on anything containing text that is not a deliberate single-line
   truncation with a tooltip, and every spacing value in `rem`.
2. **Text is never an image.** Prices, times and headings are text. The only images containing text are
   the tenant's logo and uploaded photos, which carry `alt`.
3. **Colour is never the only carrier of meaning** (WCAG 1.4.1): status is colour + label; a link in
   prose is colour + underline; a required field is a marker plus `aria-required`.
4. **`lang` is set** on `<html>` from the locale, and on any inline passage in another language.
5. **Letter-spacing is never used to justify** (breaks screen-reader word boundaries and dyslexic
   reading at small sizes).

---

## 7. Tenant typography on the booking page

A tenant may choose a display face for their **business name and headings only**, from a closed list
of three, all served as variable fonts subset to Latin:

| Key | Family | Feel |
|---|---|---|
| `system` (default) | Inter | Neutral, Bookwise-native |
| `editorial` | Fraunces (variable, `SOFT`/`WONK`) | Characterful, for studios and independent brands |
| `geometric` | Outfit | Clean and modern, for clinics and fitness |

Rules: body text is always Inter regardless of the display choice, so legibility and the numeric rules
are preserved. A tenant without a choice gets `system`. The chosen face is loaded with
`font-display: swap`, subset, `preload` only if it is above the fold, and its total weight budget is
60 KB.

---

## 8. Token declaration

```css
@theme {
  --font-sans: "Inter var", "Inter", ui-sans-serif, system-ui, -apple-system,
               "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  --font-mono: "JetBrains Mono", ui-monospace, SFMono-Regular, "SF Mono", Menlo,
               Consolas, monospace;

  --text-2xs: 0.6875rem;  --text-2xs--line-height: 1rem;
  --text-xs:  0.75rem;    --text-xs--line-height: 1rem;
  --text-sm:  0.8125rem;  --text-sm--line-height: 1.125rem;
  --text-base:0.875rem;   --text-base--line-height: 1.25rem;
  --text-md:  0.9375rem;  --text-md--line-height: 1.375rem;
  --text-lg:  1rem;       --text-lg--line-height: 1.5rem;
  --text-xl:  1.125rem;   --text-xl--line-height: 1.625rem;
  --text-2xl: 1.25rem;    --text-2xl--line-height: 1.75rem;
  --text-3xl: 1.5rem;     --text-3xl--line-height: 2rem;
  --text-4xl: 1.75rem;    --text-4xl--line-height: 2.25rem;
  --text-5xl: 2rem;       --text-5xl--line-height: 2.5rem;
  --text-6xl: 2.5rem;     --text-6xl--line-height: 3rem;

  --font-weight-normal: 400;
  --font-weight-medium: 500;
  --font-weight-semibold: 600;
  --font-weight-bold: 700;

  --tracking-tight: -0.02em;
  --tracking-snug: -0.014em;
  --tracking-normal: 0em;
  --tracking-wide: 0.02em;
}
```

`font-feature-settings` on the root: `"cv05" 1, "cv11" 1, "ss01" 1` — Inter's single-storey `g`
alternative and the alternative `1` with a base serif, both of which improve legibility at 13–14 px in
numeric-heavy UI. `font-variant-numeric: tabular-nums` is applied by the `font-numeric` utility, not
globally, so prose is unaffected.
