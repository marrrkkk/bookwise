# Accessibility

**Status:** Normative · **Owner:** `03-design` · **Conformance target:** WCAG 2.2 Level AA, verified

Bookwise commits to **WCAG 2.2 AA** on every surface (`[S-22]`). This is not aspirational: the criteria
below are enforced by automated tests, a manual checklist per phase, and a sign-off in the Definition
of Done (`08-quality/04-definition-of-done.md`).

Why it matters here beyond compliance: a booking page is used in a hurry, one-handed, in poor light, by
people with uncorrected vision, by people with motor impairments holding a phone, and by staff who are
themselves disabled. Accessibility in this product is a usability requirement.

---

## 1. Scope and exemptions

| Surface | Target |
|---|---|
| `/b/*`, `/embed/*`, `/me` | WCAG 2.2 AA, full |
| `/app/*` | WCAG 2.2 AA, full |
| `/ops/*` | WCAG 2.2 AA except 1.4.10 Reflow below 1024 px (an internal tool declared desktop-only) — recorded as a documented partial conformance |
| Transactional email | Accessible HTML: semantic table layout, ≥ 4.5:1 text, `alt` on every image, a plain-text alternative |
| SMS | Not applicable beyond plain language |

The `/ops` exemption is the only one and is stated in the conformance statement.

---

## 2. Criteria that bind this product, and what they require

Only the criteria that actually constrain our screens are listed. Each row states the requirement and
the concrete implementation obligation.

| SC | Level | Requirement | Implementation obligation |
|---|---|---|---|
| 1.1.1 | A | Non-text content has a text alternative | Every icon that conveys meaning has `aria-label` or an adjacent label; decorative icons are `aria-hidden`; the business logo has the business name as `alt`; avatars with initials are `role="img"` + `aria-label="Marco Rossi"` |
| 1.3.1 | A | Structure is programmatically determinable | The calendar is a `<table>` at the semantic level (day view: rows = hours, columns = staff) with `scope` attributes, **or** a list structure with `aria-label` per appointment — decision in §3.1. Headings are `h1`–`h3` with no skips. Forms use `fieldset`/`legend` for groups (tip amount, staff choice) |
| 1.3.2 | A | Meaningful sequence | DOM order matches visual order. The sticky summary bar is last in DOM order, not floating early |
| 1.3.4 | AA | No orientation lock | No `screen.orientation.lock`; layouts work in landscape at 640 × 360 |
| 1.3.5 | AA | Identify input purpose | `autocomplete` on every personal-data field (listed in `05-components.md` §3 rule 4); lint-enforced |
| 1.4.1 | A | Colour is not the only means | Status = colour + label + icon; staff colour = colour + name; conflict = colour + text label; links in prose = colour + underline |
| 1.4.3 | AA | 4.5:1 text, 3:1 large | Verified by the contrast script (`02-tokens-color.md` §8) and by axe in CI |
| 1.4.4 | AA | 200% text resize without loss | All layout in `rem`; no fixed-height text containers; the calendar's hour height scales with `rem`; tested at 200% in `02-test-matrix.md` |
| 1.4.10 | AA | Reflow at 320 px / 400% | The booking page is fully usable at 320 px; the workspace at 380 px |
| 1.4.11 | AA | Non-text contrast 3:1 | Control boundaries and focus indicators (§8.1 of `02-tokens-color.md`) |
| 1.4.12 | AA | Text spacing overrides | No clipping when line-height is 1.5×, letter-spacing 0.12em, word-spacing 0.16em, paragraph spacing 2em. Test by injecting the override stylesheet |
| 1.4.13 | AA | Content on hover/focus | Tooltips are dismissible with `Esc`, hoverable, and persistent |
| 2.1.1 | A | Keyboard operable | Every action, including calendar move/resize and every drag, has a keyboard path |
| 2.1.2 | A | No keyboard trap | Modals trap focus deliberately and release on close; nothing else traps |
| 2.1.4 | A | Character key shortcuts can be turned off | Single-key shortcuts are disabled while a text input has focus, and there is a Settings toggle `Enable single-key shortcuts` (default on for `/app`, off for `/ops`) |
| 2.2.2 | A | Pause, stop, hide | No auto-advancing content anywhere. The calendar's now-line moves, but it is not a moving *content* region and carries no meaning that is lost by pausing |
| 2.3.1 | A | No flashing | Nothing flashes; the shimmer's contrast delta is under threshold and it is `opacity` only |
| 2.4.1 | A | Bypass blocks | Skip link to content, first focusable element |
| 2.4.3 | A | Focus order | Matches DOM order; drawers trap focus; the summary bar is reachable |
| 2.4.4 | A | Link purpose | No `Read more` without context; appointment links name the client and time |
| 2.4.6 | AA | Headings and labels describe purpose | `h1` is the page's task, not the product name |
| 2.4.7 | AA | Focus visible | 2 px outline, 2 px offset, `:focus-visible` |
| 2.4.11 | AA | Focus not obscured (minimum) | The sticky summary bar and sticky headers must not cover a focused control; content padding accounts for them; scrolling brings a focused element into an unobscured area |
| 2.5.1 | A | Pointer gestures — single pointer alternatives | No multipoint or path-based gesture is required; the calendar's drag has a `Move to…` menu item |
| 2.5.3 | A | Label in name | A button whose accessible name starts with different visible text is a defect: the visible label is part of the accessible name |
| 2.5.7 | AA | Dragging alternatives | Every drag (calendar move/resize, availability blocks, form field reorder) has a menu or keyboard alternative |
| 2.5.8 | AA | Target size (minimum) 24 × 24 | All targets ≥ 24 px, and ≥ 44 px on touch surfaces |
| 3.2.6 | A | Consistent help | Support access is in the same place on every workspace page (account menu) |
| 3.3.1 | A | Error identification | Errors are text, next to the field, and in a summary |
| 3.3.2 | A | Labels or instructions | Every input has a visible label; expected formats are stated before the error |
| 3.3.3 | AA | Error suggestion | Every error names the fix |
| 3.3.7 | A | Redundant entry | A returning client's details are prefilled and not re-asked within one booking flow; a multi-step flow keeps its state |
| 3.3.8 | AA | Accessible authentication | No puzzle, no memorisation: the client area uses a magic link; staff may use a password manager (`autocomplete` correct, paste allowed) |
| 4.1.2 | A | Name, role, value | Custom widgets use Radix primitives with correct roles; the calendar grid and its blocks expose `role="grid"`, `role="row"`, `role="gridcell"` with `aria-label` |
| 4.1.3 | AA | Status messages | A single `aria-live="polite"` region for status, `assertive` only for errors that block |

---

## 3. Per-surface obligations

### 3.1 The calendar — the hardest case

A calendar is a two-dimensional time grid. Screen readers do not perceive time spatially.

**Chosen structure (decision):**

```
<div role="grid" aria-label="Appointments, Tuesday 16 December, staff view">
  <div role="rowgroup">  <!-- time gutter headers -->
  <div role="row">        <!-- one hour band -->
    <div role="rowheader">9:00 am</div>
    <div role="gridcell" aria-label="Marco Rossi, 9:00 to 9:45 am, Confirmed, Nadia Cruz, Haircut">
    …
```

Plus, and this is the part that matters:

1. **An accessible alternative view is always available**: `?view=agenda`, a chronological list with the
   same data, one appointment per row, reachable from a visible "Agenda" control that is not hidden
   behind a menu.
2. **The grid announces only occupied cells** plus a count of free bands: `role="gridcell"` for the hours
   with appointments, and one summary cell per column: `Marco has 3 free hours: 12:00–1:00 pm, 2:00–3:00 pm,
   4:00–5:00 pm`.
3. **Keyboard model**: arrows move the cell focus in time and across staff; `Enter` opens; the roving
   `tabindex` keeps one cell tabbable so the grid is one tab stop.
4. **The now-line is `aria-hidden`** and its information is conveyed in the grid's `aria-label`
   (`It is now 2:15 pm`), so it is not a decorative element read aloud.

### 3.2 The booking flow

1. **Step changes are announced** via a polite live region: `Step 3 of 4. Choose a time. Tuesday 16
   December. 6 times available.`
2. **The date strip is a `radiogroup`**, not a carousel: each date is a radio with an accessible name
   that includes weekday, date, and availability (`Tuesday 16 December, 6 times available`). Arrow keys
   move and select.
3. **The slot grid is a `radiogroup`** grouped by `fieldset`/`legend` (`Afternoon, 6 times`). Selecting a
   slot does not auto-advance if the user is keyboard-navigating; it requires the summary bar's action,
   so a screen-reader user is never moved by surprise.
4. **The sticky summary bar** is a `<footer>` with an `aria-live="polite"` summary that updates on
   selection: `Haircut, Tuesday 16 December at 3:15 pm, 45 minutes, $45. Continue to details.`
5. **The details form** has three fields, each with a visible label and correct `autocomplete`. The
   submit button is `Confirm booking`.
6. **The confirmation page** receives focus on its `h1` after navigation, and its content is the first
   thing read.

### 3.3 The payment step

Card fields use the processor's hosted elements, which are themselves accessible. Our obligations:

1. Do not wrap them in a label that duplicates their label.
2. State the amount and the purpose in text above the fields, associated with `aria-describedby`.
3. Announce state changes: `Payment authorised` / `Payment failed: your bank declined the card. Try another card.`
4. Never time out the form without warning: a session with a payment in progress shows a 2-minute warning.

### 3.4 Transactional email

- Single-column, max 560 px, semantic `<table>` with `role="presentation"` only for layout tables.
- Text ≥ 14 px, ≥ 4.5:1 against the email background.
- The appointment details are text, not an image.
- `Add to calendar` is a link with a real `.ics` URL, plus a fallback sentence with the date and time.
- Every image has `alt`; the logo's `alt` is the business name.
- `prefers-color-scheme` handled with `[data-ogsc]` fallbacks; the template is readable in forced dark mode.

---

## 4. Testing method

Three layers. All three run before a phase is signed off.

### 4.1 Automated (in CI, blocking)

| Tool | Scope | Gate |
|---|---|---|
| `axe-core` via Playwright, per route | Every route in `08-screen-inventory.md`, in **both** colour schemes, at 3 viewport widths | Zero violations of `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa` |
| `scripts/verify-contrast.ts` | The token set | Every text/background pair used in code passes; the matrix is regenerated and diffed |
| `eslint-plugin-jsx-a11y` | All JSX | Strict; errors, not warnings |
| Custom lint rules | `autocomplete` on personal inputs; `aria-label` on icon buttons; no arbitrary colour/spacing | Errors |
| Storybook `test-runner` | Every story | axe clean |
| Keyboard-only E2E | Booking flow, checkout, calendar move | Passes with no mouse events |

### 4.2 Manual, per phase (recorded)

A checklist file per phase, committed to `docs/a11y/phase-N.md`, containing the outcomes of:

1. Keyboard-only traversal of every new route, in order, with the tab count recorded.
2. Screen-reader pass with **VoiceOver + Safari on iOS** and **NVDA + Firefox on Windows** — the two
   combinations that reach our two audiences (the booking page is used on iOS; the workspace on Windows).
3. 200% text zoom and 400% zoom with reflow.
4. `prefers-reduced-motion: reduce` and `prefers-contrast: more` emulation.
5. Windows High Contrast Mode (forced colours) on the calendar and the booking flow.
6. Text-spacing override (1.4.12) on every form.
7. A one-handed phone test on the booking flow (thumb reach for every primary action).

### 4.3 User testing (per major phase)

At least one session per phase with a participant using assistive technology, for phases that introduce
a new interaction model (Phase 5 booking, Phase 6 calendar, Phase 9 checkout). Findings are filed as
issues and block the phase exit if they concern task completion.

---

## 5. Documented exceptions

| Exception | Scope | Justification | Mitigation |
|---|---|---|---|
| `text-tertiary` at 4.6:1 only used for non-essential, duplicated information | Whole product | The value is repeated in an accessible form (absolute time next to relative time; a `title` and an `aria-label`) | Verified per instance in the a11y checklist |
| `/ops` does not reflow below 1024 px | Internal tool | Operator surface; no mobile use case; declared in the conformance statement | An operator on a small screen can use `/app` read-only views |
| The calendar grid, at very small hour heights (40 px, user-chosen "compact"), truncates to initials | `/app` calendar | The user explicitly chose density; the appointment drawer and agenda view carry the full information | The compact density is off by default and its trade-off is stated in the density selector |

There are no other exceptions. Any new exception requires an ADR and an entry here.

---

## 6. Conformance statement (draft, published at `/accessibility`)

> Bookwise aims to conform to WCAG 2.2 Level AA. The booking pages (`/b/*`), the client area (`/me`) and
> the workspace (`/app/*`) are designed and tested against all Level AA success criteria. The internal
> operations console does not reflow below 1024 px and is not offered on small screens.
>
> Testing combines automated checks on every route in both colour schemes, keyboard-only walkthroughs,
> and screen-reader testing with VoiceOver on iOS and NVDA on Windows, at each release.
>
> Accessibility problems can be reported to `accessibility@bookwise.app`; we aim to respond within five
> working days.

This statement is a deliverable of Phase 13 and must be re-verified whenever a phase changes a route.
