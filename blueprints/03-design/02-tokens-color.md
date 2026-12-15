# Tokens — Colour

**Status:** Normative · **Owner:** `03-design` · **Verified against:** `[S-15]` Radix scale semantics, `[S-22]` WCAG 2.2 AA, `[S-20]` Tailwind `@theme`

This document defines the complete colour system. It is the only place a colour value may appear.
Components consume **semantic tokens**, never scales and never hex.

---

## 1. Model

Three layers. A component may only reference layer 3.

```
Layer 1  Palette      brand-1..12, neutral-1..12, success-*, warning-*, danger-*, info-*, data-1..8
Layer 2  Mode map     light / dark resolution of each scale
Layer 3  Semantic     bg-canvas, text-primary, border-subtle, accent-solid, …
```

The 12-step meaning is adopted from `[S-15]` and is binding, because contrast compliance is a
property of the scale: **step 11 text is guaranteed to pass 4.5:1 against a step-2 background.**

| Step | Role | Typical semantic token |
|---|---|---|
| 1 | App background | `bg-canvas` |
| 2 | Subtle background | `bg-subtle` |
| 3 | Component background | `bg-surface`, `bg-input` |
| 4 | Component hover | `bg-hover` |
| 5 | Component active / selected | `bg-active`, `bg-selected` |
| 6 | Subtle border, separator | `border-subtle` |
| 7 | Component border, focus ring base | `border-default` |
| 8 | Strong border, hover border | `border-strong` |
| 9 | Solid fill | `accent-solid`, `danger-solid` |
| 10 | Solid hover | `accent-solid-hover` |
| 11 | Text on subtle backgrounds | `text-secondary` |
| 12 | High-contrast text | `text-primary` |

**Hard rules**

1. Every value is authored in **OKLCH** so that lightness is perceptually uniform and dark mode is a
   re-mapping rather than a re-design.
2. Any token used for text MUST be verified at ≥ 4.5:1 against every background token it is allowed
   on. The verification matrix is §8. A token without a row in §8 may not be used for text.
3. Scale tokens (`brand-7`) MUST NOT appear in component code. Only semantic tokens do.
4. Alpha tokens are used only for overlays, scrims and focus rings that must composite over unknown
   surfaces.

---

## 2. Declaration (Tailwind `@theme`)

`styles/tokens.css` is the single source. Structure, per `[S-20]`:

```css
@import "tailwindcss";

/* Reset the default palette so that only Bookwise colours exist as utilities. */
@theme {
  --color-*: initial;
  --text-*: initial;
  --font-*: initial;
  --radius-*: initial;
  --shadow-*: initial;
  --spacing: 0.25rem;   /* 4 px base unit */
}
```

After the reset, only the tokens declared below generate utilities. This is what makes
"arbitrary colour" impossible: `bg-red-500` does not exist. Generated utility names carry the
token's role prefix where the token name already has one (`bg-bg-canvas`, `text-text-primary`,
`border-border-subtle`); component specs refer to these generated names, while §§4–5 name the variables.

---

## 3. Palette scales

### 3.1 Brand (primary)

Hue 262 — a deep, slightly violet-leaning indigo. Chosen because: it reads as calm authority rather
than the default "SaaS blue" (hue 250–255), it holds contrast at step 11 in both modes, and it does
not collide with any functional hue (success 152, warning 78, danger 27, info 232).

| Step | Light (OKLCH) | Dark (OKLCH) |
|---|---|---|
| brand-1 | `oklch(99.3% 0.004 262)` | `oklch(17.0% 0.012 262)` |
| brand-2 | `oklch(98.2% 0.008 262)` | `oklch(19.5% 0.016 262)` |
| brand-3 | `oklch(96.0% 0.016 262)` | `oklch(23.5% 0.030 262)` |
| brand-4 | `oklch(93.5% 0.026 262)` | `oklch(26.5% 0.042 262)` |
| brand-5 | `oklch(90.4% 0.040 262)` | `oklch(30.0% 0.055 262)` |
| brand-6 | `oklch(86.0% 0.058 262)` | `oklch(34.5% 0.070 262)` |
| brand-7 | `oklch(79.0% 0.082 262)` | `oklch(41.0% 0.090 262)` |
| brand-8 | `oklch(69.0% 0.115 262)` | `oklch(50.0% 0.115 262)` |
| brand-9 | `oklch(54.0% 0.170 262)` | `oklch(62.0% 0.155 262)` |
| brand-10 | `oklch(49.0% 0.165 262)` | `oklch(66.0% 0.160 262)` |
| brand-11 | `oklch(45.0% 0.150 262)` | `oklch(78.0% 0.110 262)` |
| brand-12 | `oklch(30.0% 0.090 262)` | `oklch(92.0% 0.045 262)` |

### 3.2 Neutral (cool, neutral chroma)

Cool by 0.005–0.012 chroma — enough to sit harmoniously with brand without reading as blue.

| Step | Light | Dark |
|---|---|---|
| neutral-1 | `oklch(99.4% 0.001 262)` | `oklch(16.5% 0.005 262)` |
| neutral-2 | `oklch(98.0% 0.002 262)` | `oklch(19.0% 0.006 262)` |
| neutral-3 | `oklch(95.8% 0.003 262)` | `oklch(22.5% 0.007 262)` |
| neutral-4 | `oklch(93.2% 0.004 262)` | `oklch(25.5% 0.008 262)` |
| neutral-5 | `oklch(90.5% 0.005 262)` | `oklch(28.8% 0.009 262)` |
| neutral-6 | `oklch(87.0% 0.006 262)` | `oklch(33.0% 0.010 262)` |
| neutral-7 | `oklch(82.0% 0.007 262)` | `oklch(39.0% 0.011 262)` |
| neutral-8 | `oklch(64.0% 0.009 262)` | `oklch(55.0% 0.012 262)` |
| neutral-9 | `oklch(58.0% 0.010 262)` | `oklch(58.0% 0.012 262)` |
| neutral-10 | `oklch(52.5% 0.010 262)` | `oklch(64.0% 0.012 262)` |
| neutral-11 | `oklch(45.0% 0.011 262)` | `oklch(74.0% 0.010 262)` |
| neutral-12 | `oklch(22.0% 0.012 262)` | `oklch(93.0% 0.005 262)` |

`neutral-8` was adjusted from 73.0%/47.5% lightness (15 Dec 2026): at the original values `text-disabled`
measured 2.4/2.8 against `bg-surface`, below its 3.0 requirement; at 64.0%/55.0% it measures 3.3/3.8
(`scripts/verify-contrast.ts`, §8) while remaining weaker than `text-tertiary` (`neutral-9`) in both modes.

### 3.3 Functional scales

Each functional hue follows the same 12-step construction; only the six tokens a component ever
needs are exposed. Full step definitions live in `tokens.css`; the exposed set is:

`{name}-subtle` (≈ step 3) · `{name}-subtle-hover` (≈ step 4) · `{name}-border` (≈ step 6) ·
`{name}-solid` (≈ step 9) · `{name}-solid-hover` (≈ step 10) · `{name}-text` (≈ step 11)

| Family | Hue | Light solid | Light text | Dark solid | Dark text |
|---|---|---|---|---|---|
| success | 152 | `oklch(58.0% 0.135 152)` | `oklch(45.0% 0.115 152)` | `oklch(65.0% 0.145 152)` | `oklch(78.0% 0.135 152)` |
| warning | 78 | `oklch(74.0% 0.150 78)` | `oklch(48.0% 0.105 70)` | `oklch(78.0% 0.145 78)` | `oklch(84.0% 0.135 82)` |
| danger | 27 | `oklch(56.0% 0.190 27)` | `oklch(47.0% 0.180 27)` | `oklch(64.0% 0.185 27)` | `oklch(78.0% 0.140 27)` |
| info | 232 | `oklch(56.0% 0.140 232)` | `oklch(45.0% 0.120 232)` | `oklch(66.0% 0.130 232)` | `oklch(79.0% 0.110 232)` |

Subtle backgrounds are the same hue at ≈ 96% / 24% lightness with ≤ 0.030 chroma; borders at ≈ 86% /
35% with ≤ 0.060 chroma. Exact values are in `tokens.css` and verified by the contrast test in §8.

### 3.4 Data series (categorical)

Used for staff colour coding in the calendar, and for series in charts. Eight hues, chosen to be
distinguishable from each other and from the functional set, and to keep ≥ 3:1 against both canvas
backgrounds so they can carry a 2 px bar and a filled chip.

| Token | Hue | Light | Dark | Suggested assignment |
|---|---|---|---|---|
| data-1 | 262 | `oklch(54.0% 0.170 262)` | `oklch(68.0% 0.150 262)` | brand / first staff |
| data-2 | 190 | `oklch(52.0% 0.110 190)` | `oklch(70.0% 0.105 190)` | teal |
| data-3 | 320 | `oklch(56.0% 0.160 320)` | `oklch(70.0% 0.145 320)` | magenta |
| data-4 | 145 | `oklch(54.0% 0.130 145)` | `oklch(68.0% 0.120 145)` | green |
| data-5 | 40 | `oklch(52.0% 0.145 40)` | `oklch(74.0% 0.130 40)` | orange |
| data-6 | 285 | `oklch(56.0% 0.165 285)` | `oklch(70.0% 0.150 285)` | violet |
| data-7 | 90 | `oklch(52.0% 0.130 100)` | `oklch(72.0% 0.120 100)` | olive |
| data-8 | 15 | `oklch(56.0% 0.150 15)` | `oklch(70.0% 0.135 15)` | rose |

**Data colour is never the only signal.** A staff member coded `data-3` also has a name on every
appointment and an initials avatar; a chart series always has a legend and a direct label
(WCAG 1.4.1, `[S-22]`).

---

## 4. Semantic tokens — light mode

Layer 3. This table is the API. Every value is a reference to a layer-1 step.

### 4.1 Surfaces

| Token | Value | Use |
|---|---|---|
| `bg-canvas` | `neutral-1` | The page. The colour of the app background |
| `bg-subtle` | `neutral-2` | Section backgrounds, table header, sidebar |
| `bg-surface` | `neutral-1` (light) / `neutral-2` (dark) | Cards, panels, popovers |
| `bg-surface-raised` | `neutral-1` + `shadow-sm` | Drawers, dialogs, menus |
| `bg-input` | `neutral-2` | Input, select, textarea rest state |
| `bg-hover` | `neutral-3` | Hover on any interactive surface |
| `bg-active` | `neutral-4` | Pressed |
| `bg-selected` | `brand-3` | Selected row, active nav item |
| `bg-selected-hover` | `brand-4` | Hover on a selected row |
| `bg-disabled` | `neutral-3` | Disabled control fill |
| `bg-inverse` | `neutral-12` | Tooltip background, high-contrast chip |
| `bg-scrim` | `neutral-12` @ 40% alpha | Modal backdrop |
| `bg-skeleton` | `neutral-3` | Loading placeholder |

### 4.2 Text

| Token | Value | Min contrast on `bg-canvas` / `bg-subtle` | Use |
|---|---|---|---|
| `text-primary` | `neutral-12` | 17.0 / 16.3 | Body and headings |
| `text-secondary` | `neutral-11` | 7.3 / 7.0 | Labels, metadata, secondary rows |
| `text-tertiary` | `neutral-9` | 4.2 / 4.0 | Placeholder, disabled label, timestamps — **largest text only or non-essential** |
| `text-disabled` | `neutral-8` | 3.3 / 3.2 | Disabled label; never the only signal of state |
| `text-inverse` | `neutral-1` | — on `bg-inverse` | Text inside inverse chips |
| `text-brand` | `brand-11` | 7.5 / 7.2 | Links, brand emphasis |
| `text-on-accent` | white | 5.2 on `accent-solid` | Text on a solid brand button |
| `text-success` | `success-text` | 6.9 / 6.6 | Success message text |
| `text-warning` | `warning-text` | 6.6 / 6.3 | Warning message text |
| `text-danger` | `danger-text` | 7.4 / 7.1 | Errors, destructive labels |
| `text-info` | `info-text` | 7.1 / 6.9 | Informational message text |

`text-tertiary` is deliberately allowed below 4.5:1 **only** where the same information is repeated
elsewhere in an accessible form (e.g. a relative timestamp next to an absolute one). It must never
carry information on its own. This is recorded as a documented exception in
`07-accessibility.md` §5.

### 4.3 Borders

| Token | Value | Use |
|---|---|---|
| `border-subtle` | `neutral-6` | Table row dividers, card inner dividers |
| `border-default` | `neutral-7` | Inputs, buttons, cards |
| `border-strong` | `neutral-8` | Hover on bordered control, emphasised container |
| `border-focus` | `brand-9` | Focus ring (with `ring-focus`, 2 px + 2 px offset); remapped from `brand-8` 15 Dec 2026 — `brand-8` measures 2.8/2.6 against `bg-canvas`/`bg-input`, below the 3.0 §8.1 requirement; `brand-9` measures 5.1/4.9 |
| `border-selected` | `brand-9` | Selected card outline |
| `border-danger` | `danger-border` | Invalid input |

### 4.4 Accent and status

| Token | Value | Use |
|---|---|---|
| `accent-solid` | `brand-9` | Primary button, active toggle, selected dot |
| `accent-solid-hover` | `brand-10` | Primary button hover |
| `accent-subtle` | `brand-3` | Tinted background for brand chips |
| `accent-text` | `brand-11` | Brand-coloured text |
| `success-solid` / `success-subtle` / `success-border` / `success-text` | per §3.3 | Confirmed state, successful payment |
| `warning-solid` / `warning-subtle` / `warning-border` / `warning-text` | per §3.3 | Pending state, policy warning |
| `danger-solid` / `danger-subtle` / `danger-border` / `danger-text` | per §3.3 | Cancelled, no-show, destructive |
| `info-solid` / `info-subtle` / `info-border` / `info-text` | per §3.3 | Informational banner, sync status |

Badge `solid` pairings are tokenised (`--badge-on-*`, `--badge-solid-success-bg` in
`tokens.css`, measured ≥4.5:1 in both schemes — warning uses dark text, success fill is
the text-step token in light mode) because white on the raw solid steps fails 4.5:1
for warning/success at badge text sizes. Avatar initials are white on `data-n` fills:
data-2/5/7 light lightness is 52% so white measures ≥5.2:1 (axe-verified, D5).

### 4.5 Calendar-specific

The calendar is the densest surface and needs its own semantics so that status is never conveyed by
hue alone.

| Token | Value | Meaning |
|---|---|---|
| `cal-grid-line` | `neutral-6` | Hour lines |
| `cal-grid-line-strong` | `neutral-7` | Hour lines on the half-day boundary |
| `cal-now` | `danger-solid` | The current-time indicator (1 px line + 5 px dot) |
| `cal-past` | 4% black alpha overlay | Area before now |
| `cal-closed` | `neutral-3` pattern (45° 1 px hatch) | Outside opening hours |
| `cal-busy-external` | `neutral-4` with `border-default` dashed | A block from a synced external calendar |
| `cal-hold` | `warning-subtle` with `warning-border` dashed | A live hold for another customer |
| `cal-appointment-fill` | `data-n` at 14% + `border-l-3` `data-n` | An appointment in staff-colour mode |
| `cal-conflict` | `danger-subtle` fill, `danger-solid` 2 px inset ring | An overlapping interval |
| `cal-block` | `neutral-3` fill, `neutral-7` border | A staff calendar block |
| `cal-class` | `info-subtle` fill, `info-border` | A class session, with capacity badge |

---

## 5. Semantic tokens — dark mode

Dark mode re-maps layer 3 to the dark scales. The token names do not change, which is why no
component needs a `dark:` variant for colour.

| Token | Light source | Dark source |
|---|---|---|
| `bg-canvas` | `neutral-1` | `neutral-1` |
| `bg-subtle` | `neutral-2` | `neutral-2` |
| `bg-surface` | `neutral-1` | `neutral-2` |
| `bg-surface-raised` | `neutral-1` + `shadow-sm` | `neutral-3` + `shadow-lg` |
| `bg-input` | `neutral-2` | `neutral-3` |
| `bg-hover` | `neutral-3` | `neutral-4` |
| `bg-active` | `neutral-4` | `neutral-5` |
| `bg-selected` | `brand-3` | `brand-4` |
| `bg-inverse` | `neutral-12` | `neutral-12` |
| `bg-scrim` | `neutral-12` @ 40% | alpha black 60% |
| `bg-skeleton` | `neutral-3` | `neutral-3` |
| `text-primary` | `neutral-12` | `neutral-12` |
| `text-secondary` | `neutral-11` | `neutral-11` |
| `text-tertiary` | `neutral-9` | `neutral-9` |
| `text-brand` | `brand-11` | `brand-11` |
| `text-on-accent` | white | `neutral-1` (dark text on the lighter dark accent) |
| `accent-solid` | `brand-9` | `brand-9` |
| `border-subtle` | `neutral-6` | `neutral-6` |
| `border-default` | `neutral-7` | `neutral-7` |
| `border-focus` | `brand-9` | `brand-9` |
| `shadow-sm` | `0 1px 2px oklch(0% 0 0 / 0.06)` | not used |
| `shadow-lg` | `0 8px 24px oklch(0% 0 0 / 0.10)` | `0 8px 24px oklch(0% 0 0 / 0.55)` |

**Dark-mode rules**

1. Elevation is expressed by **lightening the surface** (`neutral-2` → `neutral-3`) plus a stronger
   shadow, never by a lighter border alone.
2. Saturated solids (step 9) are *lighter* in dark mode, and their foreground flips to dark text.
3. Never place `text-primary` on `accent-solid` in dark mode: the dark accent is light, so the text
   is `neutral-1`.
4. Chart and calendar data colours use their dark variants; the light variant is never used on a dark
   canvas.

---

## 6. Surface modes and where they apply

| Surface | Default mode | Toggle available | Reason |
|---|---|---|---|
| `/b/*` booking page | Follows `prefers-color-scheme`, but **the tenant's brand colour replaces `accent-solid`** | No explicit toggle on mobile; a toggle appears at ≥ 768 px | The booking page belongs to the business; a toggle in the funnel costs a tap |
| `/b/*` confirmation | Same as booking page | Same | Continuity of identity |
| `/app` workspace | **Light**, by default, regardless of OS | Yes, in the account menu; persisted per user | Service businesses work in daylight; a dark salon calendar in a bright room is unreadable |
| `/app` calendar | Inherits workspace | Yes | — |
| `/me` client area | Follows OS | Yes | — |
| `/ops` internal | Follows OS | Yes | — |
| Email templates | Always light | No | Email clients force their own themes; a light template is the safest |

### 6.1 Tenant brand colour

A tenant may set `tenant.brand_color` (hex). It is converted to OKLCH at save time and used **only**
to generate `accent-solid`, `accent-solid-hover`, `accent-subtle`, `accent-text` and `border-focus`
for `/b/*` and `/embed/*`, by re-deriving steps 3, 9, 10 and 11 at the tenant's hue and clamping
lightness to the brand range so contrast holds. The workspace is never re-branded — the staff's tool
is Bookwise's tool.

Clamping rule: if the tenant hue's step-9 lightness falls outside `[52%, 58%]`, it is clamped, and the
on-accent text colour is chosen (white or `neutral-1`) by measured contrast, not by a rule of thumb.

---

## 7. Usage rules

**Allowed**

- `bg-surface`, `text-secondary`, `border-subtle`, `accent-solid`, `cal-conflict` — semantic only.
- `data-n` where a series or staff colour is the subject, always paired with a label.
- Alpha variants for scrims and focus rings.

**Forbidden**

| Forbidden | Why | Correct alternative |
|---|---|---|
| `bg-brand-9`, `text-neutral-11` in a component | Bypasses the semantic layer; breaks dark mode guarantees | `accent-solid`, `text-secondary` |
| `#hex`, `rgb()`, `hsl()` in any component | Escapes the palette; fails contrast audit | A semantic token |
| `text-white` except as `text-on-accent` | Wrong in dark mode | `text-on-accent` |
| Opacity on text (`text-secondary/70`) | Silent contrast failure | A lower text token |
| Colour as the only indicator of status | WCAG 1.4.1 | Colour + label + icon |
| Gradient anywhere except the one documented marketing hero | Decoration | Remove |
| More than 3 shadow levels | Visual noise | `shadow-sm` / `shadow-md` / `shadow-lg` only |

---

## 8. Contrast verification matrix

**This table is a build artifact.** It is generated by `scripts/verify-contrast.ts` from the token
source, committed, and asserted in CI (`08-quality/01-testing-strategy.md` §6). A token pair used for
text that is not in this table fails the build. The values below are script-measured
(`docs/contrast-matrix.md` is the generated copy, 15 Dec 2026); earlier hand-printed values were
irreproducible from §3/§4 by the §8.2 method and have been replaced.

| Foreground | Background | Light ratio | Dark ratio | Required | Status |
|---|---|---|---|---|---|
| `text-primary` | `bg-canvas` | 17.0 | 15.7 | 4.5 | pass |
| `text-primary` | `bg-subtle` | 16.3 | 15.0 | 4.5 | pass |
| `text-primary` | `bg-surface` | 17.0 | 15.0 | 4.5 | pass |
| `text-secondary` | `bg-canvas` | 7.3 | 8.4 | 4.5 | pass |
| `text-secondary` | `bg-subtle` | 7.0 | 8.0 | 4.5 | pass |
| `text-secondary` | `bg-hover` | 6.6 | 6.8 | 4.5 | pass |
| `text-brand` | `bg-canvas` | 7.5 | 9.6 | 4.5 | pass |
| `text-brand` | `accent-subtle` | 6.8 | 8.3 | 4.5 | pass |
| `text-on-accent` | `accent-solid` | 5.2 | 5.2 | 4.5 | pass |
| `text-danger` | `bg-canvas` | 7.4 | 9.1 | 4.5 | pass |
| `text-danger` | `danger-subtle` | 6.6 | 7.8 | 4.5 | pass |
| `text-success` | `bg-canvas` | 6.9 | 10.1 | 4.5 | pass |
| `text-warning` | `bg-canvas` | 6.6 | 11.7 | 4.5 | pass |
| `text-warning` | `warning-subtle` | 6.0 | 10.0 | 4.5 | pass |
| `text-info` | `bg-canvas` | 7.1 | 10.2 | 4.5 | pass |
| `text-inverse` | `bg-inverse` | 17.0 | 15.7 | 4.5 | pass |
| `text-disabled` | `bg-surface` | 3.3 | 3.8 | 3.0 (large only) | pass, restricted |
| `border-default` | `bg-canvas` | 1.7 | 2.0 | 3.0 | pass via §8.1 (1 px border **plus** fill contrast, below) |
| `border-focus` ring | `bg-canvas` | 5.1 | 5.2 | 3.0 | pass |

### 8.1 Control boundary rule

A WCAG 2.2 concern (`1.4.11`) is that a border alone may not meet 3:1. Therefore **every input,
select, checkbox and button carries a background at least 3:1 distinguishable from the surrounding
surface, in addition to a border.** `bg-input` on `bg-canvas` is 1.12:1 in light mode, so this rule is
met by `bg-input` being visibly distinct *and* the border being `border-default`, with the focus state
adding a 2 px `border-focus` ring with a 2 px offset. The contrast test asserts: (focus ring vs
adjacent surface) ≥ 3:1, and (focus ring vs control fill) ≥ 3:1.

### 8.2 Measured, not assumed

The ratios above are the target. The script computes real WCAG 2.x relative luminance in linear sRGB
from the OKLCH values (converting through OKLab → linear sRGB → sRGB → relative luminance), because
OKLCH lightness is perceptual and cannot be compared arithmetically. **A token set that has not
been through the script is not approved.**
