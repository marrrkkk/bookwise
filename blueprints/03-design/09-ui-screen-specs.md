# UI Screen Specs — the copy reference

**Status:** Normative · **Owner:** `03-design` · **Companions:** `05-components.md` (component contract),
`10-design-clone-protocol.md` (how to measure and reproduce), `04-spacing-layout-grid.md` (layout system)

This file is the **copy sheet**. Every screen the product needs, with the numbers, the component tree, the exact
copy and the acceptance diff. An implementer should be able to build a screen from its section here without making
a layout decision of their own.

**Every number is in CSS pixels at a 1× device pixel ratio.** A measurement without a viewport is meaningless,
so every spec states the viewport.

---

## 1. How to use this file

```
1. Pick the screen. It has a reference (§3) and a capture list.
2. Capture the reference (10-design-clone-protocol.md §2). Do not skip this: a spec that has never been
   compared to a real screen is a guess with numbers.
3. Build the component tree in §3 with the props exactly as written. It uses only components in
   05-components.md — if it needs another, add it there first.
4. Compare at 390 and 1440, at the same viewport as the reference. Fix the difference that is visible
   at arm's length, then stop. This is not a pixel-perfect exercise; it is a "can I copy this" exercise.
5. Record the verification in the screen's own row (§4).
```

**Two surfaces, two densities, one vocabulary.** The booking surface is generous (56 px rows, 16 px body, one
action per screen). The workspace is dense (36/32 px rows, 13–14 px body, everything visible). The numbers
below are per surface and do not leak across.

---

## 2. The measurement grid

### 2.1 Viewports and columns

| Name | Width | Booking content | Workspace content | Gutter |
|---|---|---|---|---|
| `phone` | 390 | 1 column, 358 (16 px each side) | 1 column, 358 | 16 |
| `phone-sm` | 320 | 1 column, 288 | 1 column, 288 | 16 |
| `tablet` | 768 | 1 column, 608 (80 each side, capped 640) | 1 column, min(100% − 48) | 24 |
| `desktop` | 1440 | flow 560 + summary 320, gap 48, centred in 1024 | sidebar 240 + content 1200 max | 24/32 |

**The booking page's content max-width** is 640 px in steps 1–3 and 560 px in step 4 (a form is narrower than
a list). At ≥ 768 px the summary becomes a second, fixed column of 320 px, `top: 88 px`, with a 48 px gap.

### 2.2 Vertical rhythm per surface

| Surface | Section gap | Component gap | Block gap | Page bottom padding |
|---|---|---|---|---|
| Booking | 32 | 16 | 8 | 24 + `safe-area-inset-bottom` + summary height |
| Workspace | 24 | 12 | 6 | 16 |

### 2.3 Type per surface (from `03-typography.md`)

| Role | Booking | Workspace |
|---|---|---|
| Page title | `text-5xl` 32/600 | `text-3xl` 24/600 |
| Section heading | `text-2xl` 20/600 | `text-2xl` 20/600 |
| Card / row title | `text-xl` 18/500 | `text-base` 14/500 |
| Body | `text-lg` 16/400 | `text-base` 14/400 |
| Metadata | `text-sm` 13/400 | `text-xs` 12/400 |
| Micro-label | `text-xs` 12/500 uppercase +0.02em | `text-2xs` 11/500 uppercase +0.02em |

### 2.4 Control heights

| Control | Booking | Workspace desktop | Workspace mobile |
|---|---|---|---|
| Button `lg` | 48 | — | — |
| Button `md` | 48 | 32 | 44 |
| Button `sm` | — | 28 | — |
| Input | 48 | 32 | 44 |
| Select | 48 | 32 | 44 |
| Checkbox | 24 (visual) / 48 hit | 16 / 32 hit | 20 / 44 hit |
| Date chip | 56 × 72 | — | — |
| Slot chip | 48 tall, 3 columns | — | — |
| Calendar block | — | min 20 tall | min 20 tall |
| Table row | — | 32 | 48 |

---

## 3. The screens

Fifteen screens. Each has: **Reference** (what to copy), **Capture** (what to shoot), **Wireframe** (the
layout at `phone`), **Tree** (the component composition), **Copy** (strings, exact), **States** (all of them),
**Acceptance** (what must be true after the compare).

---

### S01 · Booking step 1 — choose a service

**Reference:** Booksy's service list (`booksy.com/en-us/`) for grouping and price placement; Fresha's row rhythm
for a phone list; **not** their cards — at 390 px a card with a photo spends 120 px on four facts.

**Capture:** the reference page at 390 × 844 and at 1440 × 900; one screen per state (populated, empty).
Record the computed `height` of one service row, its `padding`, `font-size` of the name and of the
`duration · price` line, and the `gap` between them.

**Wireframe at 390**

```
0                                                                       390
┌───────────────────────────────────────────────────────────────────────┐
│ ●16  [logo 32] Acme Barbers                                  ●16   │  56   header (sticky, bg-canvas/85 + blur)
│      ●4.9 (128)  ●Open now                                            │  20   rating row (step 1 only)
├───────────────────────────────────────────────────────────────────────┤
│ ●16  ●Step 1 of 4 · Choose a service   ●●●○                    ●16  │  24   progress
├───────────────────────────────────────────────────────────────────────┤
│ ●16                                                                   │
│      ●Haircuts                                         ●micro      │  20   category heading
│      ──────────────────────────────────────────────────────────      │   1   border-subtle
│      Haircut                          ●45 min · $45              ▲   │  64   row
│      Cut & beard                       ●1 hr · $65               ▲   │  64
│      ●16                                                              │
│      ●Colour                                           ●micro      │  20
│      ──────────────────────────────────────────────────────────      │   1
│      Full colour                      ●1 hr 30 · $95             ▲   │  64
│      ●16                                                              │
└───────────────────────────────────────────────────────────────────────┘
   16 px gutter each side; content 358; row padding-inline 16
   no summary bar (nothing chosen yet)
```

**Tree**

```tsx
<BookingShell>                                         {/* 03-design/05 §7.1 */}
  <BookingHeader logo={tenant.logo} name={tenant.name}
                 rating={{ value: 4.9, count: 128 }} openNow />
  <BookingProgress step={1} total={4} label="Choose a service" />
  <main className="px-4 pb-24">
    <ServiceList
      groups={categories}                              {/* one level only */}
      onSelect={selectService}
      rowHeight={64}
      showImage="if-any"                               {/* reserves 72×54 on every row when one exists */}
      priceDisplay="from-if-override"
    />
  </main>
</BookingShell>
```

**Copy**

| Element | Text |
|---|---|
| Progress | `Step 1 of 4 · Choose a service` |
| Rating | `4.9` + `(128)` — the count is required next to it |
| Open chip | `Open now` / `Closed · opens Tue 9:00 am` (location's zone) |
| Row | service name as written by the business, then `45 min · $45` |
| Empty (no services) | `This business isn't taking bookings online right now.` + the phone as a `tel:` link |

**States:** populated; loading (server-rendered, so none); empty (no public services); error (shell boundary:
a sentence, the phone, `Try again`); 320 px (name truncates to one line, price keeps its width); a name with 60
characters (wraps to two lines and the row grows to 80); price with an override (prefixes `from`).

**Acceptance:** the row's height is 64 ± 2 at 390; the name is `text-lg` 16/400; the `duration · price` line is
`text-sm` 13/400 `text-secondary` with `font-numeric`; tapping anywhere on the row navigates and focuses the
first control on step 2; no horizontal scroll at 320.

---

### S02 · Booking step 2 — choose who

**Reference:** Cal.com's attendee chooser for the "any" idea; Booksy's professional list for the avatar + next
availability line. Take both: the first row is the aggregate.

**Capture:** the reference at 390; measure the avatar size, the gap between avatar and name, and the height of the
"any" row.

**Wireframe at 390**

```
┌───────────────────────────────────────────────────────────────────────┐
│ ●16  ●Step 2 of 4 · Choose who     ●●●○                        ●16  │  24
│      ●Any available                                   ●selected    │  64   selected row (bg-selected, border-selected 1.5)
│         ●avatar-group 32×3  ●4 people                                │
│      ──────────────────────────────────────────────────────────      │   1
│      ●avatar 40  Marco R.             ●Tomorrow                      │  64
│      ●avatar 40  Lena S.              ●Thursday                      │  64
│      ●avatar 40  Sam O.               ●Tomorrow                      │  64
│      ●avatar 40  Ivy T.               ●Next week       ●disabled      │  64
└───────────────────────────────────────────────────────────────────────┘
```

**Tree**

```tsx
<BookingShell>
  <BookingHeader compact />                            {/* no rating row from step 2 on */}
  <BookingProgress step={2} total={4} label="Choose who" />
  <main className="px-4 pb-24">
    <RadioGroup aria-label="Who would you like to see?">
      <StaffChoice any={{ count: 4 }} nextAvailability="Tomorrow" />
      {staff.map(s => (
        <StaffChoice key={s.id} staff={s} nextAvailability={s.nextLabel}
                     disabled={!s.hasAvailabilityIn60Days} />
      ))}
    </RadioGroup>
  </main>
</BookingShell>
```

**Copy**

| Element | Text |
|---|---|
| Progress | `Step 2 of 4 · Choose who` |
| Any row | `Any available` then `4 people` |
| Availability word | `Today` · `Tomorrow` · `Thursday` · `Next week` · `No times in the next 60 days` |
| Group label (a11y) | `Who would you like to see?` |

**States:** "any" allowed / not allowed (the tenant may force assignment — then the row is absent and the list
is the staff only); one staff member (this step is skipped and the URL still records `?staff=`); a staff member
with no availability (row disabled, `aria-disabled`, the reason visible); selected (border 1.5
`border-selected`, `bg-selected`); 320 px.

**Acceptance:** the avatar is 40 px, `radius-full`; the name is `text-lg` 16/500; the availability word is
`text-sm` 13/400 `text-secondary`; the first row is visually distinct from the others (it is an aggregate, not a
person); selecting does not navigate until the next tap on the summary bar on step 3 — this step *does* navigate,
which is the one asymmetry and it is deliberate (the customer has decided).

---

### S03 · Booking step 3 — choose a date and time

**Reference:** Fresha's date strip and slot grid for the phone; Cal.com's inline timezone label and 12h/24h toggle.
Take Fresha's strip, Cal.com's honesty about the zone.

**Capture:** the reference at 390 × 844 and 1440 × 900; measure one date chip, the gap between chips, the slot
chip height, the group heading, and where the zone label sits.

**Wireframe at 390**

```
┌───────────────────────────────────────────────────────────────────────┐
│ ●16  ●Step 3 of 4 · Choose a time   ●●●○                        ●16  │  24
├───────────────────────────────────────────────────────────────────────┤
│ ●16  ●Times shown in Asia/Manila (GMT+8)                    ●12h|24h │  20   zone line (only when it differs)
├───────────────────────────────────────────────────────────────────────┤
│ ◀ ●Tue 16 ●  Wed 17 ●  Thu 18 ○  Fri 19 ●  Sat 20 ○  Sun 21 —  …  ▶ │  72   strip (scroll-snap)
│    56     14                                      ●8 px gap          │       each 56×72
├───────────────────────────────────────────────────────────────────────┤
│ ●16  ●Morning · 4 times                                              │  20
│      [9:00] [9:45] [10:30] [11:15]                                    │  48 each, 3 cols, 8 gap
│      ●Afternoon · 6 times                                            │  20
│      [1:00] [1:45] [2:30] [3:15] [4:00] [4:45]                        │
│      ●Evening · 2 times                                              │  20
│      [5:30] [6:15]                                                     │
├───────────────────────────────────────────────────────────────────────┤
│ ▓▓▓▓▓▓▓▓ summary bar 72 + safe area ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓ │
│ ●Haircut · Tue 16 Dec · 45 min · $45                ●Continue    │
└───────────────────────────────────────────────────────────────────────┘
```

**Tree**

```tsx
<BookingShell>
  <BookingProgress step={3} total={4} label="Choose a time" />
  <main className="px-4 pb-[calc(72px+env(safe-area-inset-bottom))]">
    <TimezoneLine timeZone="Asia/Manila" offset="GMT+8" showOnlyIfDiffers />
    <DateStrip days={14} selected={date} counts={availabilityCounts}
               onSelect={setDate} />                    {/* 56×72, scroll-snap-x */}
    {groups.map(g => (
      <fieldset key={g.label}>
        <legend className="text-xs text-secondary">{g.label} · {g.count} times</legend>
        <SlotGrid slots={g.slots} columns={3} chipHeight={48}
                  showUnavailable={tenant.showUnavailableSlots} />
      </fieldset>
    ))}
  </main>
  <BookingSummaryBar service staff date time price action="Continue" />
</BookingShell>
```

**Copy**

| Element | Text |
|---|---|
| Progress | `Step 3 of 4 · Choose a time` |
| Zone | `Times shown in Asia/Manila (GMT+8)` — only when the viewer's zone differs |
| Group | `Morning` · `Afternoon` · `Evening`, each `· 6 times` |
| Empty day | `Fully booked on Tuesday 16 December` then `Next available: Thursday 18 →` |
| Waitlist | `Join the waitlist` (only if enabled) |
| Summary | `Haircut · Tue 16 Dec · 45 min · $45` and `Continue` |

**States:** a day with slots; a day with none (three-part empty state, never a dead end); a slot taken while
the customer is choosing (`slot_lost`: a banner naming the three closest, the selection cleared, everything else
untouched); unavailability shown (non-interactive, `aria-disabled`, never announced as a button); 320 px
(slots go to 2 columns); 200% zoom (the strip becomes a scrolling list, the summary does not cover a chip).

**Acceptance:** one slot chip is 48 tall and ≥ 100 wide at 3 columns in 358; the strip's selected chip is
`bg-inverse` with `text-inverse`; the summary bar never covers the last row (bottom padding equals its height
plus the safe area); selecting a slot does not navigate (the summary bar's action does).

---

### S04 · Booking step 4 — your details

**Reference:** Stripe Checkout's payment step for field composition and error placement; Cal.com's minimal details
form for field count. Take Stripe's error summary and inline errors; take Cal.com's three fields.

**Capture:** the reference at 390; measure the label-to-input gap, the input height, the error text size and
distance, and where the summary bar sits above the keyboard.

**Wireframe at 390**

```
┌───────────────────────────────────────────────────────────────────────┐
│ ●16  ●Step 4 of 4 · Your details   ●●●●                         ●16  │  24
├───────────────────────────────────────────────────────────────────────┤
│      ●First name                                                    │  20 label
│      [_____________________________________]                        │  48 input
│      ●Email                                                         │  20
│      [_____________________________________]                        │  48
│      ●Phone                                                         │  20
│      [+63 ▾][______________________________]                        │  48
│      ●Add a note for the business                          ▲         │  48 collapsed row
│      ☐ Send me occasional news from Acme                              │  24 + 44 hit
├───────────────────────────────────────────────────────────────────────┤
│ ◻ policy notice  bg-subtle  radius-md  p-16                          │
│   ●Cancellation policy                                              │  18
│   ●Free until 24 hours before. After that, 50% ($22) is charged.      │  18
│   ●We'll save your card now. Nothing is charged today.               │  17
│   ●Read the full policy →                                          │  17 link
├───────────────────────────────────────────────────────────────────────┤
│ ▓▓▓▓ summary bar ▓▓▓▓  ●Confirm booking  (full width)  ▓▓▓▓▓▓▓▓▓▓▓▓▓ │  72
└───────────────────────────────────────────────────────────────────────┘
```

**Tree**

```tsx
<BookingShell>
  <BookingProgress step={4} total={4} label="Your details" />
  <form action={submitBooking}>
    <Field label="First name" required autoComplete="given-name" />
    <Field label="Email" type="email" required autoComplete="email" />
    <Field label="Phone" type="tel" required autoComplete="tel" countryPicker />
    <Collapsible label="Add a note for the business"><Textarea maxLength={2000} /></Collapsible>
    <Checkbox label="Send me occasional news from Acme" name="marketing" />
    <PolicyNotice policy={policy} mode="save_card" />
    <BookingSummaryBar action="Confirm booking" />
  </form>
</BookingShell>
```

**Copy**

| Element | Text |
|---|---|
| Progress | `Step 4 of 4 · Your details` |
| Labels | `First name` · `Email` · `Phone` · `Add a note for the business` |
| Marketing | `Send me occasional news from {business}` — unchecked by default |
| Policy heading | `Cancellation policy` |
| Policy body (mode `save_card`) | `Free until 24 hours before. After that, 50% ($22) is charged to the card on file.` |
| Enforcement line | `We'll save your card now. Nothing is charged today.` — required whenever a card is involved |
| Policy body (mode `charge_now`) | `A $20 deposit is charged now and taken off your final bill.` |
| Policy body (mode `none`) | `No card needed. Please cancel at least 24 hours ahead.` — and then no enforcement claim |
| Submit | `Confirm booking`; while pending, the label keeps its width and a spinner sits over it |
| Error summary | `Check 2 fields` and each field as a link |
| Slot taken | `That time was just taken.` + `3:30 pm` `4:00 pm` `4:45 pm` chips |
| Email sent | `We've emailed a confirmation to nadia@example.com.` |

**States:** empty (blank fields, no summary); invalid (summary + inline + focus moved to the first invalid);
submitting (`aria-busy`, the button keeps its width); `slot_taken` (banner + alternatives, details retained);
`payment_required` (the payment element revealed); declined (Stripe's message as a sentence, `Try another card`);
`provider_unavailable` (`We couldn't reach the payment provider. Nothing was charged.` + `Try again`); success
(navigates to confirmation); 320 px; 200% zoom; keyboard-only (submit from any input, summary links focus their
field).

**Acceptance:** three visible fields and no fourth; inputs are 48 tall with 16 px text (no iOS zoom); the policy
notice states the rule **and** how it is enforced; the submit button is enabled throughout and the page shows what
failed on submit rather than disabling it; the summary bar sits above the keyboard, not under it.

---

### S05 · Confirmation

**Reference:** Stripe's success page for the single card and one primary action; Cal.com's booking confirmation for
the add-to-calendar block. Take both, and add the manage link.

**Capture:** the reference at 390 and at 1440; measure the check glyph, the card's padding, the definition list's
label/value columns and the action row.

**Wireframe at 390**

```
┌───────────────────────────────────────────────────────────────────────┐
│ ●16                                                                   │
│                       ●check-circle 48 success-solid                  │  48
│                       ●You're booked       text-5xl 32/600            │  40
│                       ●A confirmation is on its way to                │  24
│                        nadia@example.com                             │
│ ●16                                                                   │
│ ◻ card  radius-xl  p-20  border-subtle                                │
│   Service   Haircut                          $45                     │  22
│   When      Tue 16 Dec 2026                                       │
│             3:15 pm – 4:00 pm (Asia/Manila)                        │  22
│   With      Marco R.                                               │
│   Where     12 High St, Manila                                     │
│             ●Open in maps →                                        │  20 link
│   Pay       $20 deposit paid · $25 at the visit                     │
│ ●16                                                                   │
│ ●Cancellation policy   text-sm font-semibold                           │  18
│ ●Free cancellation until Mon 15 Dec, 3:15 pm.                      │  18
│ ●The policy you agreed to · View →                                 │  17 link
│ ●16                                                                   │
│ [◆Add to calendar ▾]  [◆Email me]  [◆Manage booking]               │  48 each, stacked on phone
│ ●16                                                                   │
│ ●Acme Barbers · 12 High St · +63 2 1234 5678    ●Book again →        │  20 footer
└───────────────────────────────────────────────────────────────────────┘
```

**Tree**

```tsx
<BookingShell chrome={false}>
  <ConfirmationHeading checkIcon state="confirmed" />
  <AppointmentCard>
    <DefinitionList rows={[Service, When, With, Where, Pay]} />
  </AppointmentCard>
  <PolicyNotice policy={agreedPolicy} deadline={`Mon 15 Dec, 3:15 pm`} />
  <ActionRow>
    <AddToCalendar icsUrl googleUrl outlookUrl />
    <Button variant="secondary">Email me</Button>
    <Button variant="secondary" asChild><a href={manageUrl}>Manage booking</a></Button>
  </ActionRow>
  <BusinessFooter />
</BookingShell>
```

**Copy**

| Element | Text |
|---|---|
| Heading | `You're booked` |
| Sub | `A confirmation is on its way to nadia@example.com.` or, if not yet sent, `We'll email a confirmation to …` |
| Rows | `Service` · `When` · `With` · `Where` · `Pay` |
| When | date, time range, then the zone in parentheses — always once |
| Pay | `$20 deposit paid · $25 at the visit`, or `$45 at the visit`, or `Paid in full` |
| Policy | `Free cancellation until Mon 15 Dec, 3:15 pm.` + `The policy you agreed to · View →` |
| Actions | `Add to calendar` · `Email me` · `Manage booking` |
| Footer | business name, address, phone, `Book again →` |

**States:** confirmed; pending approval (`We'll confirm shortly` replaces the heading, and the sub says when);
pending payment (`Finishing your booking…` with a determinate state, never a spinner with no explanation); email
failed (`We'll email a confirmation`, no false claim); zero-total visit (no `Pay` row); 320 px (the card pads to
16, the rows stack, the action row becomes three full-width buttons).

**Acceptance:** the page is one screen at 390 with no scroll for a standard booking; the time is stated with its zone
exactly once; the policy states its exact deadline for **this** appointment; there is a way to change the booking;
the page never re-queries the appointment (it renders the committed row).

---

### S06 · Manage booking

**Reference:** Cal.com's booking management for the date-change flow; Square's cancellation for the policy consequence
dialog. Take the consequence-first dialog from `03-design/06-interaction-and-motion.md` §5.

**Capture:** the reference manage page at 390; the cancellation dialog at 390; measure the dialog's padding, its
body, and the two buttons' widths.

**Wireframe at 390**

```
┌───────────────────────────────────────────────────────────────────────┐
│ ●16  ●Your appointment                                         ●16  │  24
│ ●16                                                                   │
│ Tue 16 Dec · 3:15 – 4:00 pm (Asia/Manila)                          │  22
│ Haircut with Marco R.                                              │  22
│ 12 High St, Manila                                                  │  22
│ ●16                                                                   │
│ ●Cancellation policy                                                │  18
│ Free until Mon 15 Dec, 3:15 pm.                                     │  18
│ ●16                                                                   │
│ [◆Reschedule]   [◆Cancel appointment]   ← both outline, not filled      │  48
└───────────────────────────────────────────────────────────────────────┘

cancel dialog (sheet, snap 90%):
┌───────────────────────────────────────────────────────────────────────┐
│  ●Cancel this appointment?                                      ▲    │
│  $22.50 (50% of $45) will be charged to the card ending 4242.         │
│  The time will be released. Marco will be told.                       │
│  ●The policy you agreed to · View →                                   │
│  [Keep appointment]   [Cancel and charge $22.50]  ← label carries amount │
└───────────────────────────────────────────────────────────────────────┘
```

**Tree**

```tsx
<BookingShell chrome="minimal">
  <AppointmentCard readOnly />
  <PolicyNotice policy={agreedPolicy} />
  <ActionRow>
    <Button variant="outline" onClick={openReschedule}>Reschedule</Button>
    <Button variant="outline" onClick={openCancel}>Cancel appointment</Button>
  </ActionRow>
  <Sheet snap={0.9}>
    <CancelDialog outcome={previewedOutcome} />
  </Sheet>
</BookingShell>
```

**Copy**

| Situation | Dialog body | Confirm label |
|---|---|---|
| Free | `Cancelling now is free. The time will be released and the business will be told.` | `Cancel appointment` |
| Fee | `$22.50 (50% of $45) will be charged to the card ending 4242.` | `Cancel and charge $22.50` |
| Deposit forfeited | `Your $20 deposit won't be refunded.` | `Cancel and forfeit deposit` |
| Not enforceable | `The policy asks for 50% ($22.50), but there's no card on file. The business may contact you.` | `Cancel appointment` |
| Reschedule free | `Moving this appointment is free.` | `Confirm move` |
| Reschedule limit reached | `You've used 2 of 2 free reschedules. Moving now is treated as a late cancellation.` | `Move anyway` |

**States:** free outcome; fee outcome; forfeit; manual; expired token (a sentence, and a `Book again` link);
already cancelled (the page shows the cancellation and what was charged); the dialog is a sheet on mobile and a
dialog at ≥ 768.

**Acceptance:** the confirm button's **label carries the amount**; the preview is a read (no write until confirm);
the dialog can be dismissed without a decision and nothing is lost; the fee is never charged without the
acknowledgement.

---

### S07 · Workspace calendar — day view

**Reference:** Cal.com's booker/booking list density is the wrong subject here; Linear's **density and hairline
borders** are the reference for the shell; Square Appointments' day grid is the reference for the columns.

**Capture:** the workspace at 1440 × 900 and at 390 × 844; measure the top bar, the staff chip row, the date header,
one hour (pixels per hour), the time gutter, one appointment block at five durations, and the now line.

**Wireframe at 1440**

```
┌──────────┬─────────────────────────────────────────────────────────────────────────────┐
│ sidebar  │ top bar 56                                                   [New appointment]│
│ 240      │ ●Calendar ●Today ‹ › ●Day|Week|Month|Agenda ●Filters ▲                        │
│          ├─────────────────────────────────────────────────────────────────────────────┤
│ ●Calendar│ staff chips 40  [●Marco] [●Lena] [●Sam] [●Ivy]                                │
│ ●Sales   ├───────┬──────────────┬──────────────┬──────────────┬───────────────────────┤
│ ●Clients │ 9 am  │ ▢ Nadia Cruz │              │ ▢ Walk-in    │                       │ 56 hour
│ ●Services│       │   9:15–10:00 │              │              │                       │
│ ●Team    │ 10 am │              │ ▢ Tom B.     │ ▩ Class 6/8  │                       │
│ ●Insights│       │              │              │              │                       │
│          │ 11 am │              │              │              │                       │
│ ● ⋯      │ ─ ─ ─ │ ─ ─ now 11:12 am ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─│ 1 + dot
│          │ 12 pm │              │              │              │                       │
└──────────┴───────┴──────────────┴──────────────┴──────────────┴───────────────────────┘
  gutter 56            22.4 px per 15 min at hourHeight 56
```

**Tree**

```tsx
<WorkspaceShell>                                      {/* 03-design/04 §4.2 */}
  <Sidebar role={role} />
  <TopBar title="Calendar" actions={<NewAppointmentButton />}
          views={<ViewSwitch />} dateNav={<DateNav />} filters={<FiltersButton />} />
  <main className="flex h-[calc(100dvh-56px)] flex-col">
    <StaffChips staff={visibleStaff} selected={staffOrder} />
    <Calendar
      view="day" date={date} columns="staff"
      hourHeight={56} density="default"
      nowLine="if-visible"
      showExternal={true}
      onSelectSlot={openComposer} onOpenAppointment={openDrawer}
      onMoveAppointment={moveAppointment} onResizeAppointment={resizeAppointment}
    />
  </main>
</WorkspaceShell>
```

**Copy**

| Element | Text |
|---|---|
| Views | `Day` · `Week` · `Month` · `Agenda` |
| Primary action | `New appointment` |
| Empty day | `No appointments today` + `Add appointment` + the next opening |
| Conflict | `Overlaps 3:15 pm` + `Move anyway` · `Find another time` · `Undo` |
| Attention | `2 need attention` (badge, top bar) |
| Sync paused | `Sync paused` chip on the staff column |
| Hold | `Someone is booking` + countdown |

**States:** populated; loading (route skeleton matching the grid, never a spinner on a blank page); empty day;
filtered-empty (`No appointments match these filters` + `Clear filters`); error (the content region fails, the
shell stays); 390 px (one column, the staff chosen from a segmented control); month (`+3 more`); agenda (a list);
realtime off (`Last updated 2 minutes ago · Refresh`).

**Acceptance:** the grid is `role="grid"` with hour rows and staff columns and every block labelled; the now line is
`aria-hidden` and its state is in the grid's label; the time gutter and date header stay sticky while the columns
scroll; an appointment at 15 minutes is at least 20 px tall and still readable; the agenda view carries the same
appointments as the grid.

---

### S08 · Appointment drawer

**Reference:** Linear's issue peek for the header and the action bar; Square's appointment detail for the money rows.
Take the peek's structure and the money's clarity.

**Capture:** the reference drawer at 1440; measure the header height, the action row, the definition rows and the
drawer width at 1440 (480) and 1600 (640).

**Wireframe at 480**

```
┌──────────────────────────────────────────────────────┐
│ ◆Nadia Cruz            ●Confirmed          ▲close    │  56
│ Tue 16 Dec · 9:15 – 10:00 am · 45 min                 │  22
├──────────────────────────────────────────────────────┤
│ [◆Check in] [◆Complete] [◆No-show]      ▲more        │  48
├──────────────────────────────────────────────────────┤
│ Service   Haircut                            $45     │  28
│ With      Marco R.                                   │  28
│ Client    ●nadia@example.com  ●+63 917 123 4567      │  28
│ Notes     ◻ internal note (editable inline)          │  56
│ Paid      $20 deposit · $25 due                     │  28
├──────────────────────────────────────────────────────┤
│ [◆Checkout]  [◆Reschedule]  [◆Cancel]               │  48
│ History   created 3 Dec by Nadia via the booking page │  20
└──────────────────────────────────────────────────────┘
```

**Tree**

```tsx
<Drawer side="right" width={{ lg: 480, xl: 640 }}>
  <AppointmentHeader status={<StatusPill status={a.status} />} onClose={close} />
  <ActionBar actions={transitions.allowed} more={<MoreMenu />} />
  <DefinitionList rows={[Service, With, Client, Notes, Paid]} editable={['Notes']} />
  <ActionRow actions={[Checkout, Reschedule, Cancel]} />
  <HistoryLink />
</Drawer>
```

**Copy**

| Element | Text |
|---|---|
| Status | `Pending` · `Confirmed` · `In progress` · `Completed` · `No-show` · `Cancelled` · `Moved` |
| Actions | `Check in` · `Complete` · `No-show` · `Checkout` · `Reschedule` · `Cancel` |
| Disabled reason | `Only a manager can book overlapping appointments` |
| Paid | `$20 deposit · $25 due` or `Paid in full` |
| History | `created 3 Dec by Nadia via the booking page` |

**States:** each status (actions match exactly the transitions the API returns — never a greyed-out `Complete` on a
cancelled appointment); a required form outstanding (the check-in is disabled with the reason and `Send the form
again`); a fee on cancel; editable notes saving inline; the drawer over the calendar with the scroll position kept.

**Acceptance:** the action row shows only valid transitions; the drawer is `480` at `lg` and `640` at `xl`, a
full-height sheet below `lg`; closing restores the calendar's scroll position exactly; focus returns to the block.

---

### S09 · Checkout (the visit)

**Reference:** Stripe's payment step for the amount hierarchy; Square's checkout for the line items and the tip
control. Take Stripe's clarity about what is charged, Square's one-screen shape.

**Capture:** the reference at 1440 and 390; measure the two columns, the line rows, the totals' alignment and the
tip control.

**Wireframe at 1440**

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ ●Checkout · Nadia Cruz                        ●Tue 16 Dec, 9:15 am    ▲close│
├───────────────────────────────────────┬──────────────────────────────────────┤
│ ◻ Lines                                │ ◻ Payment                             │
│   Haircut                       $45.00 │   Amount due        $25.00            │
│   Scalp massage +15 min          $15.00 │   deposit $20.00 applied              │
│   ◆Add a service   ◆Add a product       │                                        │
│ ◻ Discount   ◆Add code       −$0.00    │   ◆Card •••• 4242   ○Cash   ○Other ▾   │
│ ◻ Tip      0 ·10% ·15% ·20% ·custom     │                                        │
│ ◻ Tax 8%                           $4.80 │   ◆Complete payment  $25.00          │
│ ─────────────────────────────────────  │   ◆Save without payment                │
│ Total                             $64.80 │                                        │
└───────────────────────────────────────┴──────────────────────────────────────┘
   left 1fr, right 360 at ≥ lg; single column below
```

**Tree**

```tsx
<WorkspaceShell chrome="focused">
  <CheckoutHeader client={client} appointment={appointment} />
  <div className="grid lg:grid-cols-[1fr_360px] gap-6">
    <VisitLines editable={<><AddService /><AddProduct /></>} />
    <DiscountControl />
    <TipControl presets={[0, 10, 15, 20]} custom />
    <Totals />
    <PaymentPanel method="card|cash|other" savedCard={<SavedCard />} />
    <Button>Complete payment {formatMoney(total)}</Button>
    <Button variant="ghost">Save without payment</Button>
  </div>
</WorkspaceShell>
```

**Copy**

| Element | Text |
|---|---|
| Heading | `Checkout` then the client name |
| Amount due | `$25.00` with `deposit $20.00 applied` beneath |
| Button | `Complete payment $25.00` — the amount is in the label |
| Without payment | `Save without payment` — a real path, never hidden |
| Total | `Total` then the amount; every change recomputes it in place |
| Tip | `0` `10%` `15%` `20%` then a custom field |
| Tip base | `On the subtotal` when the tenant taxes tips differently |
| Paid in full | `Nothing due` and the button reads `Complete` |

**States:** a deposit applied (a line, never a silent subtraction); zero total (no payment row, the button reads
`Complete`, the visit finalises immediately); a gift card and cash (two payment rows, the balance changes); the
server's totals differ from the client's (a `409` on save, the message shows the server's figures, nothing is
written); a required form outstanding (a banner, the payment allowed, the check-in not); cash chosen (no card
fields); 390 px.

**Acceptance:** the totals recompute without a network round trip; the payment button carries the amount; the
deposit is visible as a line; a cash path exists on every screen; the invoice number is allocated inside the
finalise transaction (never shown before).

---

### S10 · Clients list

**Reference:** Linear's list rows and filter bar; Square's client list columns. Take the density and the filter
behaviour, not the columns.

**Capture:** at 1440; measure the row, the header, the filter bar, and the search field.

**Wireframe at 1440**

```
┌──────────┬──────────────────────────────────────────────────────────────────────────────┐
│ sidebar  │ top bar 56                                                     [New client] │
│          │ ●Clients        ●Search  ●Filters ●Saved view ▾                    ●Export  │
│          ├──────────────────────────────────────────────────────────────────────────────┤
│          │ Name ▲              Contact            Last visit   Next     Visits  Spend   │ 32 header
│          │ ●avatar Nadia Cruz  nadia@ex…           20 Nov       16 Dec   12     $640    │ 36 row
│          │ ●avatar Tom B.      +63 917…            2 Nov        —        4      $180    │
│          │ …                                                                          │
│          │ ◀ 1 2 3 … ▶                                        25 per page ▾         │
└──────────┴──────────────────────────────────────────────────────────────────────────────┘
```

**Tree**

```tsx
<WorkspaceShell>
  <TopBar title="Clients" actions={<NewClientButton />} />
  <FilterBar search={<Search />} filters={<Filters />} savedView={<SavedView />} export={<ExportCSV />} />
  <Table
    columns={[Name, Contact, LastVisit, Next, Visits, Spend]}
    sortable={{ default: 'name', keys: ['name', '-last_visit', '-lifetime'] }}
    rowHeight={36} stickyHeader
    onRowOpen={openClient}
  />
  <Pagination cursor pageSize={25} />
</WorkspaceShell>
```

**Copy**

| Element | Text |
|---|---|
| Columns | `Name` `Contact` `Last visit` `Next` `Visits` `Spend` |
| Empty (no clients) | `No clients yet` + `Add your first client` |
| Empty (filtered) | `No clients match “mar”` + `Clear search` |
| Error | `Couldn't load clients` + `Try again` |

**States:** populated (1 row, 50 rows, 1,000 rows via keyset); empty; filtered-empty; loading (skeleton rows
at the same height); error; 390 px (name + last visit only, the rest in the client record); sort direction
visible on the header.

**Acceptance:** the row is 36 px and the whole row is the hit target; money is `font-numeric`, right-aligned, with
the currency symbol; dates are relative (`20 Nov`) and the absolute is in a `title`; the filters stay visible
with their count.

---

### S11 · Availability editor

**Reference:** Cal.com's availability editor for the weekly blocks; our own consequence sheet (§`03-design/06` §5) is
the part no reference has, so it is specified here rather than copied.

**Capture:** the reference editor at 1440 and 390; measure the day labels, the block, the add button and the
summary.

**Wireframe at 1440**

```
┌──────────┬──────────────────────────────────────────────────────────────────────────────┐
│ sidebar  │ top bar 56                                          [Save]  ● Unsaved        │
│          │ ●Availability · Marco R.                        ●Staff ▾                     │
│          ├──────┬──────────────────────────────────────────────────────────────┤
│          │ Mon  │ [09:00 ─────── 17:00]                              ▲            │ 44
│          │ Tue  │ [09:00 ─ 13:00] [14:00 ─ 18:00]                      ▲            │ 44
│          │ Wed  │ closed                                            ◆Add           │ 44
│          │ …    │                                                               │
│          ├──────┴──────────────────────────────────────────────────────────────┤
│          │ ●This gives 32 slots a week for a 45-minute service.                  │
│          │ ●3 future appointments fall outside these hours.   ●Review →          │
│          ├──────────────────────────────────────────────────────────────────────┤
│          │ Upcoming changes                                                     │
│          │  Fri 26 Dec — closed (holiday)                            ●Remove    │
└──────────┴──────────────────────────────────────────────────────────────────────┘
```

**Tree**

```tsx
<WorkspaceShell>
  <TopBar title="Availability" actions={<SaveBar dirty />} context={<StaffPicker />} />
  <WeeklyEditor
    rows={7} blockHeight={44}
    onCreateBlock={onDragCreate} onResizeBlock={onDragResize}
    copyMondayToWeekdays
  />
  <ConsequenceSummary slotsPerWeek={32} affectedAppointments={3} onReview={openResolution} />
  <OverridesList />
</WorkspaceShell>
```

**Copy**

| Element | Text |
|---|---|
| Summary | `This gives 32 slots a week for a 45-minute service.` |
| Affected | `3 future appointments fall outside these hours.` |
| Save blocked | `Resolve 3 appointments before saving.` |
| Override | `Add a date override` · `Closed` · `Different hours` |
| Unsaved | `Unsaved changes` + `Save` · `Discard` |

**States:** no hours (an empty week with `Add your hours`); a block being dragged; a save blocked by affected
appointments; saved (the summary updates, `Unsaved` disappears); read-only role (one notice at the top, no
disabled controls per field).

**Acceptance:** the summary is computed on every change and never stale; saving is blocked, not warned, while
appointments are affected; every block has a keyboard path (`Shift+arrows`); the editor is usable at 390 px.

---

### S12 · Insights (summary)

**Reference:** Linear's restraint in dashboards — numbers before charts, no chart junk; Stripe's typography for
figures. Take both and add the accessible table behind every chart.

**Capture:** at 1440 and 390; measure the KPI card, the number, the delta and the chart's height.

**Wireframe at 1440**

```
┌──────────┬──────────────────────────────────────────────────────────────────────────────┐
│ sidebar  │ top bar 56                                          [Last 30 days ▾]           │
│          │ ●Insights                              ●as of 2 minutes ago                    │
│          ├────────────────┬───────────────┬───────────────┬──────────────────────────┤
│          │ Revenue        │ Bookings      │ No-show rate  │ New clients              │ 96 card
│          │ $12,480        │ 214           │ 4.2%          │ 38                       │ 40 number
│          │ ▲ +8% vs prev  │ ▲ +12%        │ ▼ −1.1pp      │ ▲ +5                     │ 20 delta
│          ├──────────────────────────────────────────────────────────────────────────────┤
│          │ Revenue over time                                   [30 days]  [bar|line]   │
│          │ ▁▂▃▅▆▇█▇▆▅▆▇█  direct labels, no legend, table behind the chart       │ 280
└──────────┴──────────────────────────────────────────────────────────────────────────────┘
```

**Tree**

```tsx
<WorkspaceShell>
  <TopBar title="Insights" actions={<RangePicker default="last30" />} />
  <AsOfLine at={data.as_of} />
  <KpiRow cards={[Revenue, Bookings, NoShowRate, NewClients]} comparison="previous-period" />
  <Chart title="Revenue over time" type="bar" directLabels accessibleTable />
</WorkspaceShell>
```

**Copy**

| Element | Text |
|---|---|
| Range | `Today` · `7 days` · `30 days` · `90 days` · `This month` · `Custom` |
| As of | `as of 2 minutes ago` |
| Delta | `+8% vs previous 30 days` · `−1.1pp` (percentage points) |
| Empty | `No completed visits in this period.` + `Last 90 days` |
| Definition | `Revenue is the total of visits finalised in the period, after refunds.` |

**States:** populated; empty period; loading (skeleton cards at the same height); error; a range over 2 years
(warning with the cost and the monthly grouping); 390 px (cards stack 2 × 2, the chart's labels thin out but
never disappear).

**Acceptance:** every KPI carries its period and its comparison period; every chart has a table behind it with the
same figures; the number's typeface is tabular; colour is never the only signal for a delta (an arrow and a sign
carry it).

---

### S13 · Onboarding

**Reference:** Square's setup rail for the checklist; Linear's calm for the copy. Take the rail and the
consequence-per-step.

**Capture:** at 390 and 1440; measure the rail item, the step card and the summary line.

**Wireframe at 1440**

```
┌───────────────┬──────────────────────────────────────────────────────────────┐
│ rail 280      │                                                              │
│ ①Your business│  Add your first service                                      │  32
│  ✓ Acme       │  Pick a template and edit it, or add one yourself.            │  22
│ ②Where        │                                                              │
│  ✓ 12 High St │  [Barber] [Salon] [Nails] [Massage] [Clinic] [Class]  ← template cards │
│ ③Services →   │                                                              │
│ ④Who          │  …or [Add a service manually]                                 │
│ ⑤Get paid     │                                                              │
│               │  [Continue]                                                  │
└───────────────┴──────────────────────────────────────────────────────────────┘
```

**Tree**

```tsx
<OnboardingShell>
  <SetupRail steps={steps} current={3} dismissible />
  <StepCard title="Add your first service" consequence="You'll be bookable as soon as one service is published.">
    <TemplateGrid segments={6} onPick={applyTemplate} />
    <Button variant="ghost">Add a service manually</Button>
  </StepCard>
</OnboardingShell>
```

**Copy**

| Step | Title | Consequence |
|---|---|---|
| 1 | `Your business` | `This is the name on your booking page.` |
| 2 | `Where you work` | `Your hours here decide when you can be booked.` |
| 3 | `What you offer` | `You'll be bookable as soon as one service is published.` |
| 4 | `Who works` | `You can add colleagues later; it isn't needed to take a booking.` |
| 5 | `Get paid` | `Optional. You can take deposits later in Settings.` |
| Done | `You can take bookings now.` | + `Open your booking page →` |

**Acceptance:** a bookable state is reachable in ≤ 10 minutes with a template; steps 4 and 5 are skippable with
their consequence stated; the rail persists until all five are done; nothing asks for a card.

---

### S14 · Settings — policy editor with consequence

**Reference:** Stripe's settings for the form density; our own consequence sheet for the preview. The second is
ours and it is the screen that makes policy trustworthy.

**Wireframe at 1440**

```
┌──────────┬──────────────────────────────────────────────────────────────┐
│ settings │ ●Policies                                                    │
│ nav 220   │ Current policy · v4 · since 3 Dec 2026                          │
│ ●Business │   Free cancellation until   [24] hours before                  │
│ ●Locations│   Late cancellation          [50%] of the service   [100% ▾]     │
│ ●Booking  │   No-show                    [100%] of the service            │
│ ●Policies │   Free reschedules            [2]                                │
│ ●Payments │ [Edit → creates v5]                                          │
│ ●Team     │                                                              │
│ ●…        │ Preview of the client-facing text                             │
│           │ ┌──────────────────────────────────────────────────────────┐   │
│           │ │ Free cancellation until 24 hours before. After that, 50%  │   │
│           │ │ ($22) is charged to the card on file.                     │   │
│           │ └──────────────────────────────────────────────────────────┘   │
└──────────┴──────────────────────────────────────────────────────────────┘
```

**Copy**

| Element | Text |
|---|---|
| Heading | `Policies` |
| Current | `Current policy · v4 · since 3 Dec 2026` |
| Edit | `Edit` → `This creates version 5. 34 existing appointments keep v4.` |
| Preview label | `Preview of the client-facing text` |
| Enforcement warning | `Without a saved card or a deposit, this policy can't be enforced.` |
| Save | `Save as version 5` |

**Acceptance:** the preview is the exact rendered text the client sees; the version and the affected count appear
before saving; the editor never modifies a version in place; the enforcement sentence appears only when it is true.

---

### S15 · Empty and error states (cross-screen)

Not a screen: the vocabulary every list uses. A list that invents its own empty state is a list that will contradict
the others.

| Context | Heading | Body | Action |
|---|---|---|---|
| Booking, no services | `This business isn't taking bookings online.` | the phone | `Call {business}` |
| Booking, no slots that day | `Fully booked on Tuesday 16 December` | `Your next opening is Thursday 18.` | `See Thursday 18` |
| Calendar, empty day | `No appointments today` | `Your next opening is Thursday at 9:00 am.` | `Add appointment` |
| Calendar, filtered | `No appointments match these filters` | the active filter count | `Clear filters` |
| Clients, none | `No clients yet` | `They're added automatically when they book.` | `Add a client` |
| Clients, filtered | `No clients match “{query}”` | — | `Clear search` |
| Insights, empty period | `No completed visits in this period` | — | `Last 90 days` |
| Services, none | `Add your first service` | `You'll be bookable as soon as one is published.` | `Add a service` |
| Waitlist, none | `Nobody is waiting` | `This is good news.` | none |
| Any failure | `Something broke on our side` | `Reference {id}. Nothing was charged.` | `Reload` |
| Permission | `Only an owner can change this` | the role needed | `Ask an owner` |

**Rules:** an empty state names the reason and the next action; an error names what survived; neither uses an
illustration larger than 48 px; neither says "Oops".

---

### S16 · Stripe Connect settings (`/app/settings/payments`) — Phase 9

Owner-only (`settings:payments`; the nav item, the page guard and both handler cores use the same cap).
One column in the settings layout: `PageHeader` ("Payments") + a single state block. There is no form —
the only writes are starting hosted Stripe onboarding and refreshing state from Stripe.

| State | Trigger | What renders |
|---|---|---|
| Not connected | `stripe_account_id` is null | Explanation copy + primary **Connect Stripe** button → `startConnectOnboardingAction` → `window.location` to the hosted onboarding URL |
| Reduced capabilities | Account exists, `charges_enabled = false` | Warning box, the verbatim requirements list, primary **Finish setup** (a fresh onboarding link) + outline **Refresh status** |
| Enabled | `charges_enabled = true` | `Charges enabled` success badge (+ `Payouts enabled` / `Payouts pending`), remaining requirements if any, `Open Stripe dashboard` link, **Refresh status** |
| No permission | Role lacks `settings:payments` | Empty state: "Only owners can manage payments" |
| Unavailable | State load fails | Empty state: "Payments unavailable" + the failure message |

**Requirements list:** every key in `stripe_requirements` renders as a friendly label with the verbatim
Stripe key beside it in code type. Friendly labels come from a prefix map (`external_account*` → "Add a
bank account for payouts", `business_*`/`business.*` → "Add your business details", `company.*` →
"Add your company details", `individual.*` → "Add identification details", `tos_acceptance` → "Accept
Stripe's terms of service", `verification.*` → "Verify your identity documents"); anything else is
humanized (snake/dot case → words, capitalized). The verbatim key always shows — the label never
replaces the evidence.

**Copy (verbatim):**

| Element | Copy |
|---|---|
| Header description | "Connect your Stripe account to take deposits and card payments. Bookwise never holds your money — charges land directly in your Stripe account." |
| Not connected | "Not connected yet. Connect a Stripe account so clients can pay deposits and fees by card. You'll finish setup on Stripe's secure site, and Bookwise never touches your money — every charge goes straight to your Stripe account." / "Until Stripe enables charges, bookings that need a deposit or a saved card are turned off with an explanation. Cash and manual payments always work." / Button: **Connect Stripe** |
| Reduced capabilities heading | "Stripe needs a few more details before card payments can start" |
| Reduced capabilities body | "Until Stripe finishes verifying your account, card payments are unavailable — bookings that need a deposit or a saved card can't be completed. Cash and manual payments still work." |
| Requirements heading | "Stripe is waiting for:" |
| Enabled body | "Clients can pay deposits, prepayments and fees by card. Payouts go straight from Stripe to your bank account." |
| Dashboard link | **Open Stripe dashboard** → `https://dashboard.stripe.com` (new tab) |

**Acceptance:** the three states render from persisted tenant state alone (a Stripe outage never blanks
the page — refresh falls back to the DB row); the requirements list is verbatim-complete; the primary
action per state is the only filled button; returning from onboarding (`?return=1` / `?refresh=1`)
re-reads state, which is how `charges_enabled` flips after the `account.updated` webhook lands.

---

## 4. Verification register

Each screen is verified once against its reference, and the row is updated; a screen whose row is empty is not built.

| Screen | Reference captured | Compared at 390 | Compared at 1440 | Diff accepted | Verified on | By |
|---|---|---|---|---|---|---|
| S01 | ☐ | ☐ | ☐ | ☐ | | |
| S02 | ☐ | ☐ | ☐ | ☐ | | |
| S03 | ☐ | ☐ | ☐ | ☐ | | |
| S04 | ☐ | ☐ | ☐ | ☐ | | |
| S05 | ☐ | ☐ | ☐ | ☐ | | |
| S06 | ☐ | ☐ | ☐ | ☐ | | |
| S07 | ☐ | ☐ | ☐ | ☐ | | |
| S08 | ☐ | ☐ | ☐ | ☐ | | |
| S09 | ☐ | ☐ | ☐ | ☐ | | |
| S10 | ☐ | ☐ | ☐ | ☐ | | |
| S11 | ☐ | ☐ | ☐ | ☐ | | |
| S12 | ☐ | ☐ | ☐ | ☐ | | |
| S13 | ☐ | ☐ | ☐ | ☐ | | |
| S14 | ☐ | ☐ | ☐ | ☐ | | |
| S15 | — (vocabulary, not a screen) | — | — | — | | |
| S16 | ☐ | ☐ | ☐ | ☐ | | |

### Component practice loop (Phase 2, 15 Dec 2026)

The first two components (Button 1.1, Field/Input 2.1) were put through the
§2 loop before any screen used it. Reference: Calendly login,
`https://calendly.com/login`, captured 15 Dec 2026 at 1440 and 390 (light).
REA `capture_browser_scenario` (launch Chromium) confirmed page load and
structure at both viewports; its retained-artifact selection schema is not
exposed by this MCP profile (capture keys rejected), so the computed-style
table was taken with the §3 script via Playwright Chromium
(`scripts/clone-measure.mjs`, codespace) — the same values the §3 console
script produces. Screenshots were not committed (protocol rule). Hover/focus
states: no computed changes in the captured property set (outline is not in
script v1's property list — recorded limitation).

Measured reference (1440; 390 identical heights, fluid widths):
primary button "Continue with email" 368×50, padding 12/20, radius 20px,
16px/500, line-height 22.4px, gap 8px, 2px transparent border; email input
368×48, padding 12/16 (12px at 390), radius 16px, 16px/400, 1px border.

| Element | Property | Reference | Bookwise token/value | Kind |
|---|---|---|---|---|
| Button | height | 50px | touch 44px (`h-11`/`--control-h`), lg 40px | Changed deliberately — §2 density heights are normative (Δ6 within §5.2 tolerance) |
| Button | radius | 20px | `radius-md` 8px | Changed deliberately — §2 concentric radius system |
| Button | padding | 12/20px | `space-3` / `px-4` (lg) | Snapped (Δ4 horizontal) |
| Button | font | 16px/500, lh 22.4 | `text-lg` 16/24 `font-medium` | Snapped (line-height to token) |
| Button | gap | 8px | `space-2` | Same |
| Button | border | 2px transparent | borderless + `focus-visible` 2px outline, 2px offset | Changed deliberately — §2 focus pattern (no layout shift either way) |
| Input | height | 48px | `--control-h` (touch 44px) | Changed deliberately — density system (Δ4) |
| Input | radius | 16px | `radius-sm` 6px | Changed deliberately — 04 §6 assigns inputs `radius-sm` |
| Input | padding | 12/16px (12 at 390) | `space-3`/`space-3` | Snapped (Δ4 horizontal at desktop) |
| Input | font | 16px/400, lh 22.4 | `text-lg` on touch surfaces | Snapped (line-height to token) |
| Input | border | 1px neutral | `border-default` | Same (role only; colour discarded per protocol) |
| Both | focus | no computed change captured | 2px `border-focus` outline, 2px offset (5.1:1 measured) | Changed deliberately — §6.4.1 focus ring |

Diff verdict: **accepted** — no reordering, no undecided present/absent element,
primary action unchanged; every delta is Snapped or recorded-deliberate above.
No code changes resulted: both components already conform to the Bookwise specs
the mapping references, which is the practice loop's point (procedure proven on
Button + Field before the calendar, per `01-phases.md` Phase 2). Screen rows
above stay ☐ until their screens are built.

---

## 5. The twenty checks every screen passes before its phase is done

| # | Check |
|---|---|
| C1 | Every number in this file is used; none is invented during the build |
| C2 | Only components from `05-components.md` appear; a new one was added there first |
| C3 | No literal colour; every colour is a semantic token |
| C4 | No arbitrary spacing or font size |
| C5 | Every state in the screen's §"States" exists, is reachable, and is in Storybook |
| C6 | Every string matches §"Copy" exactly, including the labels that carry an amount |
| C7 | Usable at 320 px (booking) or 380 px (workspace) |
| C8 | Usable at 200% text zoom with no loss |
| C9 | Keyboard-only path completes the screen's primary task |
| C10 | Focus is visible and follows DOM order |
| C11 | Screen-reader pass: the screen's purpose in its `h1`, its groups named |
| C12 | Reduced motion removes transforms |
| C13 | Dark mode resolves from tokens with no component change |
| C14 | Contrast passes the §8 matrix |
| C15 | The stress fixtures (`05-indexes-performance-seed.md` §6) render: 60-character name, emoji name, 12-hour appointment |
| C16 | The empty, loading, filtered-empty and error states are all implemented, not just described |
| C17 | The performance budget for the route is met |
| C18 | No dialog opens by itself |
| C19 | The screen's primary action is obvious in one glance at arm's length |
| C20 | The verification register row is filled in |
