# Components

**Status:** Normative · **Owner:** `03-design` · **Built on:** shadcn/ui open-code model `[S-6]`, Radix primitives

Every component listed here is built once, in `components/ui/`, with a Storybook story covering all
states. A screen that needs something not in this list adds it **here first**, then builds it.

Anatomy notation: `◻` container · `◆` interactive · `●` text · `▲` icon · `▣` media.

---

## 1. Component inventory and phase

Phase numbers match `09-delivery/01-phases.md`.

| # | Component | Variants | Phase |
|---|---|---|---|
| 1.1 | Button | `primary` `secondary` `ghost` `outline` `danger`; sizes `sm` `md` `lg`; `icon`; `loading` | 2 |
| 1.2 | Icon Button | same variants; requires `aria-label` | 2 |
| 1.3 | Button Group | segmented, single-select and multi-select | 3 |
| 1.4 | Link / Inline Link | `default` `subtle` `external` | 2 |
| 2.1 | Input | `text` `email` `tel` `number` `search` `password`; `prefix` `suffix` slots; `invalid` `disabled` `readonly` | 2 |
| 2.2 | Textarea | auto-grow 1→8 rows | 2 |
| 2.3 | Select | native (mobile) and listbox (desktop); searchable via Combobox | 2 |
| 2.4 | Combobox | single, multi, async, create-new | 3 |
| 2.5 | Checkbox / Radio / Switch | with label, description, error | 2 |
| 2.6 | Date Picker | single, range, with availability dots | 4 |
| 2.7 | Time Picker | 12h/24h, 15/30/60 min step | 4 |
| 2.8 | Duration Input | `15 min` stepping, keyboard-editable | 4 |
| 2.9 | Money Input | currency affix, minor-unit aware, no spinner | 9 |
| 2.10 | Phone Input | country picker, E.164 normalisation, national display | 5 |
| 2.11 | Field wrapper | label, required marker, helper, error, `aria-describedby` wiring | 2 |
| 2.12 | Form (react-hook-form + zod) | error summary, focus-to-first-error | 3 |
| 3.1 | Avatar | initials fallback, `data-n` background, sizes 24/32/40/56, `status` dot | 2 |
| 3.2 | Badge | `neutral` `brand` `success` `warning` `danger` `info`; `dot` `outline` `solid` | 2 |
| 3.3 | Status Pill | appointment status; colour + label + icon | 6 |
| 3.4 | Tag / Chip | removable, selectable | 3 |
| 3.5 | Card | `default` `interactive` `selected`; header/body/footer slots | 2 |
| 3.6 | List Row | leading, primary, secondary, trailing, chevron; density-aware | 3 |
| 3.7 | Empty State | icon + sentence + action | 3 |
| 3.8 | Skeleton | text, avatar, row, card, table | 2 |
| 3.9 | Separator | horizontal, vertical, with label | 2 |
| 3.10 | Kbd | inline key hint | 3 |
| 4.1 | Dialog | sizes `sm` `md` `lg`; confirm variant with consequence body | 3 |
| 4.2 | Sheet (bottom sheet, mobile) | snap points 40/90% | 5 |
| 4.3 | Drawer (side, desktop) | right, 480/640 px | 6 |
| 4.4 | Popover | anchored, collision-aware | 3 |
| 4.5 | Dropdown Menu | with icons, groups, danger item | 3 |
| 4.6 | Context Menu | calendar right-click | 6 |
| 4.7 | Tooltip | 400 ms delay, never sole carrier of information | 2 |
| 4.8 | Command Palette | ⌘K, fuzzy, grouped, recent | 6 |
| 4.9 | Toast | `info` `success` `warning` `danger`; one at a time; never the only confirmation of a commitment | 3 |
| 4.10 | Alert / Banner | inline, dismissible, `info` `warning` `danger` `success`; sticky variant | 3 |
| 5.1 | Tabs | underline (workspace), segmented (settings) | 3 |
| 5.2 | Sidebar / Nav Rail / Bottom Tabs | role-filtered, collapsible | 3 |
| 5.3 | Top Bar | title, filters slot, action slot | 3 |
| 5.4 | Breadcrumb | `/ops` and deep settings only | 3 |
| 5.5 | Page Header | title, description, actions | 3 |
| 5.6 | Section | heading, description, actions, content | 3 |
| 6.1 | Table | sortable, sticky header, row selection, column config, dense | 6 |
| 6.2 | Pagination | page size 25/50/100, cursor-based | 6 |
| 6.3 | Filter Bar | saved views, date range, multi-select, clear-all | 6 |
| 6.4 | Data List (virtualised) | for > 200 rows | 6 |
| 6.5 | Progress Bar | determinate, indeterminate | 3 |
| 6.6 | Spinner | 16/20/24 px, with `role="status"` | 2 |
| 7.1 | **Booking flow** | 4-step container with URL state | 5 |
| 7.2 | Service Row | name, `duration · price`, optional image, selectable | 5 |
| 7.3 | Staff Chooser | “Any available” + avatars | 5 |
| 7.4 | Date Strip | 14 days, counts, scroll-snap | 5 |
| 7.5 | Slot Grid | grouped, empty state, timezone label | 5 |
| 7.6 | Booking Summary Bar | sticky, step ≥ 3 | 5 |
| 7.7 | Confirmation Card | date/time/zone/staff/address/price/policy + actions | 5 |
| 7.8 | Policy Notice | states the rule and how it is enforced | 5 |
| 7.9 | Payment Step | deposit vs card-on-file, stated plainly | 9 |
| 8.1 | **Calendar** (day/week/month/agenda) | staff columns, time gutter, now line, drag | 6 |
| 8.2 | Appointment Block | 5 density levels by duration; status; conflict ring; hold | 6 |
| 8.3 | Time Gutter | hour labels, half-hour ticks, sticky | 6 |
| 8.4 | Availability Editor | weekly grid, drag blocks, per-date overrides | 6 |
| 8.5 | Mini Month | navigator with availability density | 6 |
| 8.6 | Appointment Detail Drawer | header, client, service, notes, actions, history | 6 |
| 8.7 | Walk-in Composer | 3-field create-and-start | 7 |
| 9.1 | Visit / Checkout Panel | lines, discounts, tax, tip, total, payment | 9 |
| 9.2 | Line Item Editor | service, add-on, qty, price, discount | 9 |
| 9.3 | Payment Method Picker | card, cash, other; saved cards | 9 |
| 9.4 | Refund Dialog | amount, reason, consequence | 9 |
| 10.1 | Client Card / Header | avatar, name, contact, flags, quick actions | 7 |
| 10.2 | Client Timeline | chronological history with money | 7 |
| 10.3 | Form Builder | field list, drag reorder, field editor, preview | 7 |
| 10.4 | Form Renderer | fills a form, validates, submits | 7 |
| 11.1 | KPI Card | value, delta, sparkline, period | 10 |
| 11.2 | Chart (bar / line / stacked) | direct labels, no legend-only encoding, accessible table fallback | 10 |
| 11.3 | Report Table | totals row, export | 10 |
| 12.1 | Onboarding Checklist | persistent rail, step consequence | 3 |
| 12.2 | Settings Nav | nested | 3 |
| 12.3 | Copy Field | read-only value + copy button + reveal toggle | 3 |
| 12.4 | Danger Zone | destructive actions with typed confirmation | 3 |
| 12.5 | Usage Meter | used / included / limit | 3 |

---

## 2. Button

### Anatomy

```
◆[ ▲? ●label ●loading? ]     gap: space-2
```

### Variants

| Variant | Fill | Border | Text | Use | Count in product |
|---|---|---|---|---|---|
| `primary` | `accent-solid`, hover `accent-solid-hover` | none | `text-on-accent` | The one action a screen exists for | Exactly one per screen region |
| `secondary` | `bg-surface` | `border-default` | `text-primary` | Supporting action | Any |
| `ghost` | transparent, hover `bg-hover` | none | `text-secondary` → `text-primary` on hover | Toolbar, inline, table row actions | Any |
| `outline` | transparent | `border-default`, hover `border-strong` | `text-primary` | Actions beside a primary that need equal weight but less emphasis | ≤ 2 per region |
| `danger` | `danger-solid` | none | `text-on-accent` | Irreversible destructive confirm **inside a dialog only** | — |
| `danger-ghost` | transparent, hover `danger-subtle` | none | `text-danger` | Destructive action in a menu or row | Any |

### Sizes

| Size | Height | Padding-x | Text | Icon | Radius |
|---|---|---|---|---|---|
| `sm` | 28 px | `space-2-5` | `text-sm` | 16 | `radius-sm` |
| `md` | 32 px | `space-3` | `text-base` | 20 | `radius-md` |
| `lg` | 40 px | `space-4` | `text-lg` | 20 | `radius-md` |
| `touch` | 44 px | `space-4` | `text-md` | 20 | `radius-md` |

On touch surfaces (`/b/*`, `/embed/*`, `/me/*`, `/app` < `lg`), `md` resolves to 44 px height.

### States

| State | Appearance |
|---|---|
| Rest | Per variant |
| Hover | Fill/border per variant; **120 ms** `ease-out`; no transform, no scale |
| Active | One step darker (`accent-solid` → `brand-10` → `brand-11`-equivalent) |
| Focus-visible | `outline: 2px solid var(--border-focus); outline-offset: 2px` |
| Disabled | `bg-disabled`, `text-disabled`, `cursor: not-allowed`, **no** opacity-only change; `aria-disabled` when it must stay focusable to explain why |
| Loading | Label replaced by `Spinner` + label retained at 0 opacity (preserves width), `aria-busy="true"`, pointer-events none |
| Full-width | Mobile primary actions only; `w-full` |

### Rules

- **One primary button per region.** A dialog has one; a page header has one; a card body has none.
- **Loading never changes width.** The label stays in the layout at `opacity: 0` and a spinner is
  absolutely centred over it.
- **Never a disabled primary as a teaching device.** If the user cannot proceed, the button is enabled
  and explains, or the reason sits adjacent as visible text.
- **Icon-only buttons require `aria-label`.** The icon alone is never the accessible name.
- **Destructive buttons are never primary-styled outside a confirmation dialog.**

---

## 3. Field (form control wrapper)

This is the most reused component in the product and the one that decides whether forms are accessible.

### Anatomy

```
◻
  ●label (label[for])  ●required marker (aria-hidden + aria-required on input)
  ◆control                       aria-invalid, aria-describedby="hint error"
  ●helper  (id=hint)             text-xs text-secondary
  ●error   (id=error, role=alert) text-xs text-danger, ▲ 16 px
◻
```

### Rules

1. **Label above the control, always visible.** No placeholder-as-label. Placeholders are examples
   only and disappear when typing.
2. **Required fields are marked; optional fields are labelled "optional".** Choose one convention per
   form, never both. Bookwise default: mark optional, because most fields in booking forms are
   required and a field of asterisks is noise.
3. **Errors replace the helper, they do not stack.** The error text is `text-danger`, prefixed by a
   16 px icon, and the control gains `border-danger` + `aria-invalid`.
4. **`autocomplete` is mandatory on every personal-data input** (WCAG 1.3.5, `[S-22]`):
   `given-name`, `family-name`, `email`, `tel`, `street-address`, `postal-code`, `bday`, `cc-number`,
   `cc-exp`, `cc-csc`. A missing `autocomplete` on `/b/*` fails the build.
5. **Every input on `/b/*` and `/embed/*` is at least 16 px** so iOS does not zoom.
6. **Validation timing**: validate on blur; re-validate on change once a field has been blurred; never
   show an error while the user is still typing the first time.

---

## 4. Card

### Anatomy

```
◻ bg-surface, border-subtle, radius-md, shadow-none (shadow-sm only in a long scroll)
  ◻ header   p space-4, title heading-card + optional description
  ◻ body     p space-4, no top border if header present
  ◻ footer   p space-4, border-top border-subtle, actions right-aligned
```

### Variants

| Variant | Change | Use |
|---|---|---|
| `default` | as above | Static content groups |
| `interactive` | `hover: border-default`, `hover: shadow-sm`, cursor pointer, whole card is a link, focus ring on the card | Navigating cards |
| `selected` | `border-selected` 1.5 px + `bg-selected` | Multi-select lists |

Never nest a card in a card. Use `Section` + `List Row` instead.

---

## 5. List Row

The workhorse of the workspace. Replaces tables where a table would be over-structured.

```
◻ row  min-h var(--row-h)  px space-4  py var(--row-py)  border-b border-subtle  hover:bg-hover
  ▣ leading  (avatar | icon | time)    w 32/40/56
  ◻ main     (primary ●text-base text-primary) (secondary ●text-xs text-secondary)
  ◻ trailing (badge | money | meta | chevron)
```

Rules: the entire row is the hit target; a trailing action button does not steal the row's click
(`stopPropagation`); the row is keyboard-focusable when it navigates; the row announces
`role="button"` only when it is one.

---

## 6. Status Pill

The appointment status component. Colour is never the only encoding.

| Status | Fill | Border | Dot/Icon | Label | Text token |
|---|---|---|---|---|---|
| `pending` | `warning-subtle` | `warning-border` | ● warning-solid | Pending | `text-warning` |
| `confirmed` | `success-subtle` | `success-border` | ✓ | Confirmed | `text-success` |
| `in_progress` | `brand-subtle` | `brand-border` | ▶ | In progress | `text-brand` |
| `completed` | `bg-subtle` | `border-default` | ✓ | Completed | `text-secondary` |
| `no_show` | `danger-subtle` | `danger-border` | ✕ | No-show | `text-danger` |
| `cancelled` | `bg-subtle` | `border-subtle` | strikethrough label | Cancelled | `text-secondary` |
| `rescheduled` | `bg-subtle` | `border-subtle` | ↗ | Moved | `text-secondary` |

In the calendar, the pill collapses to a 6 px dot plus the label inside the block; when the block is
under 32 px tall, only the dot remains and the block's `title`/`aria-label` carries the status.

---

## 7. The booking flow components

### 7.1 Booking flow container

```
◻ /b/[slug]
  header: logo, name, (rating, open-now)   h 56, sticky
  ●progress: 4 dots + "2 of 4 · Choose a time"      h 24
  ◻ step content   max-w 640 (560 on step 4)   py space-6
  ◻ summary bar (step ≥ 3)   sticky bottom, 72 + safe-area
```

Step state lives in `?step=` and `?service=`, `?staff=`, `?date=`, `?time=`. All of it is shareable;
back navigates steps within the same layout with no page transition.

### 7.2 Service Row

```
◻ row  min-h 64  px space-4  py space-3  border-b border-subtle
  ◻ main   ●name text-lg text-primary          ·  ●description text-sm text-secondary (1 line, clamp)
           ●duration · price   font-numeric text-sm text-secondary
  ◻ trailing  ▲chevron 16 text-tertiary
```

Selecting navigates to step 2 and sets focus to the staff chooser's first option.

### 7.3 Staff Chooser

```
◻
  ◆ Any available        ●avatar-group  ●"Any available · 4 people"      ← first option, default
  ◆ ◆avatar ●name        ●next availability "Tomorrow"  (optional)
```

Only shown when the service is deliverable by > 1 staff and the tenant has not forced assignment.

### 7.4 Date Strip

14 items. Each: weekday (`text-xs text-secondary`), day number (`text-lg font-numeric`), availability
indicator (`●` filled when ≥ 1 slot; `○` hollow when none; nothing when closed). Selected item:
`bg-inverse` text `text-inverse` for a filled dot, `bg-selected` otherwise. Scroll-snap, initial scroll
position set to the first date with availability.

### 7.5 Slot Grid

Groups: **Morning** `< 12:00`, **Afternoon** `12:00–16:59`, **Evening** `≥ 17:00`, in the location's
zone. Each group heading carries its count: `Afternoon · 6 times`. Chips: 44 px tall, `radius-sm`,
`border-default`, `font-numeric`. Booked slots are **hidden** by default; the tenant may enable
"show unavailable" which renders them as `bg-subtle`, `text-disabled`, `aria-disabled`,
never clickable and never announced as a button.

Timezone label appears once, under the day heading: `Times shown in Asia/Manila (GMT+8)`, and only when
the viewer's zone differs from the location's.

**Empty day state** (mandatory, tested): a sentence naming the next date with availability, a link to
it, and — if configured — a waitlist button and the business phone. No bare "no times available".

### 7.6 Booking Summary Bar

```
◻ sticky bottom  h 72 + safe-area   bg-surface  border-t-subtle  px space-4
  ◻ left (≥ sm): ●service text-sm font-medium   ●"Tue 16 Dec · 3:15 pm · 45 min" text-xs text-secondary
  ◆ right: primary button "Continue → Details"   (full width < sm)
```

On `< sm`, the left block shows one line only (service · time) and the button is full width beneath.

### 7.7 Confirmation Card

The most important screen in the product: it is the proof.

```
◻ card  max-w 560
  ◻ head  ▲check-circle 48 success-solid   ●"You're booked" display-md
  ◻ body  (dl grid, 2 cols: label text-sm text-secondary / value text-base text-primary)
          Service · Duration · Price
          Date    · Tue 16 December 2026
          Time    · 3:15 pm – 4:00 pm (Asia/Manila)
          With    · Marco R.
          Where   · 12 High St, Suite 3  + "Open in maps →"
          Pay     · $20 deposit paid, $40 due at the visit
  ◻ policy ●"Free cancellation until Mon 15 Dec, 3:15 pm." + "Manage booking →"
  ◻ actions  ◆ Add to calendar ▾  ◆ Email me  ◆ Manage booking
```

Rules: the time is stated twice (absolute and with zone), the price and what remains due are stated,
the policy and its exact deadline are stated, and there is a way to change it. **Nothing else on the
page.**

### 7.8 Policy Notice

Used at booking and before any cancellation.

```
◻ bg-subtle border-subtle radius-md p space-4
  ●heading text-sm font-semibold   "Cancellation policy"
  ●body text-sm text-secondary      "Free until 24 hours before. After that, 50% ($30) is charged to the card on file."
  ●enforcement text-xs text-tertiary  "We save your card now. Nothing is charged unless you cancel late."
```

The enforcement line is mandatory whenever a card is involved. Its absence is a trust defect.

---

## 8. Calendar components

### 8.1 Calendar

The most complex component. Its specification is `03-design/08-screen-inventory.md` §4 and
`07-workflows/04-staff-daily-operations.md` §2. Here: the component contract.

| Prop | Meaning |
|---|---|
| `view` | `day` \| `week` \| `month` \| `agenda` |
| `date` | The anchor date in the **location's** zone |
| `columns` | `staff` \| `resource` — what the columns represent |
| `visibleStaffIds` | Filter selection, persisted per member |
| `density` | Hour height, 40–80 px, default 56 |
| `showExternal` | Whether synced busy blocks are drawn |
| `onSelectSlot`, `onOpenAppointment`, `onMoveAppointment` | Callbacks; the move callback receives the target time and the conflict list |

Rendering rules:

1. **Time flows down.** Never a horizontal time axis.
2. **The now-line is drawn only if now is inside the visible range** and is 1 px `cal-now` with a 5 px
   dot in the gutter.
3. **Past time is dimmed** with a 4% overlay, not removed — the practitioner needs to see what happened.
4. **Appointment blocks are positioned by minute**, `top = (start − dayStart) / minuteHeight`,
   `height = duration / minuteHeight`, minimum 20 px so a 15-minute appointment is still legible.
5. **Five density levels**, chosen by rendered height:
   | Height | Content |
   |---|---|
   | < 24 px | Client initials only, status dot |
   | 24–40 px | Client first name, status dot |
   | 40–64 px | Client name, time, status dot |
   | 64–96 px | Client name, service, time, status dot, price |
   | > 96 px | All of the above + notes indicator + payment indicator |
6. **Conflicts** render the block with `cal-conflict` (danger-subtle fill + 2 px danger inset ring) and
   an inline label `Overlaps 3:15`. Never a modal, never a silent snap-back.
7. **Holds** render as dashed `cal-hold` blocks with a countdown (`9:41 left`) and are draggable by
   nobody; a manager may release one.
8. **Drag** previews the new interval as a 1 px outline with a time tooltip; drop commits via a server
   action; failure restores the original position and shows a toast naming the reason.
9. **Resize** the bottom edge to change duration, same rules, snapping to `slot_granularity`.
10. **Columns scroll together**; the time gutter is sticky; each staff column scrolls independently only
    when the user enables "compare" — off by default.

### 8.2 Appointment Block states

| State | Appearance |
|---|---|
| Rest | `cal-appointment-fill` (staff `data-n` at 14%) + 3 px left border in `data-n` + `text-primary` |
| Hover | Fill 20%, `border-default`, quick actions fade in (check-in, more) |
| Selected | 1.5 px `border-selected` outline + `bg-selected` at 8% |
| Dragging | 60% opacity, 2 px offset shadow, cursor `grabbing` |
| Conflict | `cal-conflict` + label |
| Cancelled | 45% opacity, strikethrough client name |
| No-show | `danger-subtle` fill, `▲ ✕` icon in the corner |

### 8.4 Availability Editor

```
◻ weekly grid: 7 columns (Mon–Sun), rows are 30-minute slots from 06:00 to 23:00
  ◆ drag to create a block     ◆ drag block edges to resize     ◆ click to delete (with undo)
  ◻ summary: "Mon–Fri 9:00–17:00 = 32 slots/week of 45 min"
  ◻ per-date overrides list below, with "Add a date override"
```

The consequence summary is mandatory: after any edit, before save, the editor states how many slots
per week the current rules produce and how many future appointments are affected. If an edit removes
availability that has bookings, the save is blocked until a resolution screen is acknowledged.

---

## 9. Checkout components

### 9.1 Visit / Checkout Panel

```
◻ two columns (≥ lg)
  ◻ left:  ◻ client header (avatar, name, "2 visits")
            ◻ line items (editable)   ◆Add a service / product
            ◻ totals: Subtotal · Discount · Tax · Tip (segmented 0/10/15/20/custom) · Total
  ◻ right (360): ◻ payment method
                 ◻ amount being charged now (with deposit already paid, shown applied)
                 ◆ Complete payment  (primary, full width)
                 ◆ Save without payment
```

Rules: the total is recalculated visibly on every change, with numbers in `font-numeric`; a deposit
already taken is shown as an applied line, never silently subtracted; "Complete payment" is disabled
until a method is chosen, and the disabled state carries the reason as adjacent text.

### 9.4 Refund Dialog

Body must state: amount, that it returns to the original payment method, the estimated arrival, and
whether it also reopens a package credit. Confirm button label is `Refund $45.00`, not `Confirm`.

---

## 10. Feedback components

| Component | Rule |
|---|---|
| Toast | Bottom-centre on mobile above the safe area, bottom-left on desktop. Max 1 visible; a second replaces the first. 5 s auto-dismiss for `success`/`info`; persists for `danger`. Never the sole confirmation of a booking, payment, or cancellation |
| Banner | Inline, above the content it concerns, dismissible unless it reports a failure that needs action |
| Skeleton | Shape must match the final content's shape and size; no spinners for content that has a known layout |
| Spinner | Only for actions with unknown duration; every spinner has `role="status"` and an accessible label |
| Progress | Determinate whenever a total is known (file upload, import) |

---

## 11. Cross-cutting component rules

1. **Every component ships**: a Storybook story for each variant and state, an axe-clean render test,
   a keyboard interaction test where interactive, and a visual-regression baseline.
2. **Every component takes `className`** and merges it last, so a layout may adjust spacing without
   forking.
3. **Every component forbids raw colour and raw spacing** through the lint rules in
   `09-delivery/02-environments-ci-deployment.md` §4.
4. **Every interactive component is keyboard operable** and shows a focus ring that survives on both
   canvases.
5. **Every component that shows a status uses the Status Pill vocabulary**, never its own colours.
6. **Components never fetch.** Data arrives as props; fetching lives in the route/loader layer.
7. **Components never format money or time themselves.** They call `formatMoney`, `formatTimeRange`,
   `formatDuration` from `lib/format/*`, which are the only implementations.
