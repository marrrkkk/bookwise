# Design References

**Status:** Reference; the normative output is `03-design/*` · **Owner:** `02-research`

Six references were selected. Each contributes one specific quality, not a general "look". A
reference is included only if a named quality can be pointed at in a named screen. Anything not
listed here is not a reference and must not be imitated.

---

## R1 · Cal.com — public booking page and honest availability

**URL:** https://cal.com (public profile pages, e.g. `cal.com/<user>/<event>`)

**Evidence gathered (Dec 2026):** landing page and enterprise page `[S-1]`, `[S-11]`. Public
booking route: a single page that shows the calendar, duration chips, a 12h/24h toggle, the timezone,
and a confirmation panel that slides in — all without navigation.

**What we take:**

1. **The public page is one page.** Choosing a date does not navigate; the times replace in place.
   Our `/b/[slug]` uses four steps *without route changes* until the confirmation page — the step
   state lives in the URL as a search param so it is shareable and back-navigable, but the layout
   never reflows.
2. **Time is stated in the viewer's zone, once.** The zone label sits next to the time list heading,
   not on every row.
3. **A booking that is being created is visible as such.** Cal.com's “Booked” marker on a taken slot
   in the picker is a good example of telling the truth about the data.
4. **Dark-first polish is not required and its light mode is not our model** — Cal.com is dark-heavy;
   we take its *clarity*, not its palette.

**What we do not take:** its monochrome-plus-one-accent palette (see R2 for our colour approach),
its lack of a service list (we are service-first), and its developer-tool tone in copy.

---

## R2 · Linear — hierarchy, restraint, density, and interaction polish

**URL:** https://linear.app (product UI and the Linear Method pages `[S-14]`)

**What we take:**

1. **One accent, used only for state.** Linear's interface is essentially greyscale with a single
   accent appearing where *something is true or selected*. This is the core discipline of our
   workspace palette (`03-design/02-tokens-color.md` §4).
2. **Density that stays legible.** 13–14 px UI text at a 1.4 line height, 8 px spacing rhythm, hairline
   dividers at 1 px with low contrast, generous vertical rhythm between groups. Dense ≠ cramped.
3. **Borders over shadows.** Depth in Linear comes from `1px` borders and background steps, not from
   drop shadows. This scales to dark mode without re-tuning every elevation.
4. **Keyboard is the fast path, and it is discoverable.** Command palette, single-key shortcuts,
   visible hints on hover. We adopt ⌘K and a small, documented set (`03-design/06-interaction-and-motion.md` §6).
5. **Motion is short and purposeful.** 120–160 ms ease-out on enter, no bounce, no spring overshoot in
   the workspace. Reduced-motion is honoured by removing transforms, keeping opacity.

**What we do not take:** its near-black dark theme as *our* default — the workspace defaults to light
because service businesses work in daylight and under fluorescent salon lighting.

---

## R3 · Stripe — form, money, and state legibility

**URL:** https://docs.stripe.com and the Stripe Checkout / Elements surfaces `[S-13]`

**What we take:**

1. **Money entry is a first-class component.** Amount input with currency affix, no spinners,
   explicit minor-unit handling, inline validation that names the problem.
2. **Errors are never generic.** Stripe's error taxonomy maps a code to a human sentence and a fix.
   Our error model does the same (`06-api/01-conventions.md` §5).
3. **Dangerous operations are separated by layout, not just colour.** Capture vs cancel, refund vs
   void — each in its own region with its own verb.
4. **Documentation as a design artifact.** Every component documents its states; ours does too
   (Storybook is a deliverable, not a nicety — see `08-quality/01-testing-strategy.md`).

**What we do not take:** Stripe's own brand colours. Bookwise's accent is its own.

---

## R4 · Radix Colors — the colour system's mathematics

**URL:** https://www.radix-ui.com/colors `[S-15]`

**What we take:** the 12-step scale model and, specifically, its *semantics per step*, which we reuse
as the backbone of our token mapping:

| Step | Radix meaning | Bookwise use |
|---|---|---|
| 1 | App background | `bg-canvas` |
| 2 | Subtle background | `bg-subtle` — page sections, table stripe |
| 3 | UI element background | `bg-surface` — inputs, chips |
| 4 | Hovered UI element | `bg-hover` |
| 5 | Active / selected | `bg-active`, `bg-selected` |
| 6 | Subtle border | `border-subtle` |
| 7 | UI element border / focus ring | `border-default` |
| 8 | Hovered border / strong | `border-strong` |
| 9 | Solid fill (brand) | `accent-solid` |
| 10 | Hovered solid | `accent-solid-hover` |
| 11 | Text on subtle backgrounds | `text-secondary` (meets 4.5:1 on step-2 backgrounds) |
| 12 | High-contrast text | `text-primary` |

Its guarantee — that step 11 text on step 2 background passes APCA/WCAG contrast — is what we rely on
so that contrast compliance is a property of the token set rather than a per-screen review.

**What we take in addition:** the *idea* of alpha scales for overlays, and per-scale light/dark pairing
so that a single semantic name resolves correctly in both modes.

**What we do not take:** Radix's exact hues. Our primary hue is chosen in
`03-design/02-tokens-color.md` §3 with a contrast budget, and every step is verified before it is
committed as a token.

---

## R5 · Apple Human Interface Guidelines + Material 3 — platform conventions we must not fight

**Sources:** Apple HIG (navigation, sheets, hit targets) and Material 3 (touch feedback, motion
easing, elevation restraint).

**What we take, as concrete rules rather than homage:**

1. **44 × 44 pt minimum targets** on touch (Apple). Enforced as a token: `--size-tap-min: 2.75rem`.
2. **Bottom sheet on mobile, side drawer on desktop** for contextual detail — the platform-native
   container for each form factor.
3. **Scroll position and state are preserved** when a sheet or drawer is dismissed.
4. **Haptics are not available on web**; therefore no interaction may *depend* on haptic confirmation —
   every action gets a visual confirmation.
5. **Safe-area insets** honoured on the booking page and the mobile workspace (`env(safe-area-inset-*)`).

**What we do not take:** iOS-style blur-everywhere or Material's elevation ramp. Neither matches the
flat-border aesthetic of R2, and mixing them produces the generic look we are avoiding.

---

## R6 · Booksy and Fresha — the domain's information density and the customer's expectations

**URLs:** https://www.booksy.com `[S-9]`, https://www.fresha.com `[S-10]`

**What we take — and this is the most important reference for domain truth:**

1. **The taxonomy is the user's, not ours.** Booksy's category list (hair, barber, nails, skin, brows,
   lashes, massage, makeup, wellness, braids, tattoos, medical aesthetics, hair removal, home
   services, piercing, pet, dental, fitness, professional, other) is a reminder that the tenant's
   vocabulary must never be constrained by our schema. Service and category names are free text.
2. **What a customer needs to see before booking** is remarkably consistent: staff name and photo,
   service name, duration, price **from**, address with a map, opening hours with "open now",
   rating with count, and cancellation policy. Our booking page shows all seven.
3. **Price is per service and per staff**, and “from” pricing is normal. Our model allows a per-staff
   price override (`CAP-CAT-10`).
4. **Reviews are social proof in the funnel**, visible before service selection, not on a separate
   page.
5. **What we do not take:** their promotional density (badges, “save 10%”, carousels), their
   marketplace-first header, and their card-per-item layout on mobile — at 390 px a card with a photo
   costs 120 px of vertical space for four facts. We use rows.

---

## 7. Composite: how the references assemble

| Bookwise surface | Primary reference | Secondary | Deliberate departure |
|---|---|---|---|
| `/b/[slug]` booking page | R1 (one page, honest time) + R6 (domain content) | R3 (payment step) | Rows not cards; post-confirmation intake form |
| `/b/[slug]/confirmation` | R3 (state legibility) | R1 | A full page with calendar links, not a toast |
| `/app/calendar` | R2 (density, borders, keyboard) | R5 (mobile sheet) | Conflict shown, not prevented |
| `/app/sales` (checkout) | R3 (money) | — | Single-screen checkout with tip |
| `/app/clients` | R2 (tabs, density) | R6 (what a client record holds) | Pagination, saved filters |
| `/app/services` | R6 (taxonomy) | R2 (forms) | Consequence stated on save |
| `/app/insights` | R2 (data density) | — | No chart junk; numbers before charts |
| `/ops` | R2 (dense tables) | — | Mouse-first, keyboard-optional |

---

## 8. Explicit anti-references

Things a reviewer should flag as wrong, seen in the wild and rejected:

- Gradients on primary buttons; glassmorphism panels; neon accents on dark.
- Card-inside-card nesting with three levels of shadow.
- Emoji as iconography in the workspace (the product's chrome uses a single icon family).
- More than one accent hue used decoratively.
- Illustration-style empty states that cost more than 200 ms to paint.
- "Welcome to your dashboard!" hero blocks inside an operational tool.
- Rounded corners above 16 px on operational controls; pill-shaped buttons in dense tables.
- Font sizes below 13 px in the workspace or below 16 px on the booking page's body text.

---

## 9. Reference verification log

| Ref | Verified | How |
|---|---|---|
| R1 | Dec 2026 | Live pages read; public booking route inspected |
| R2 | Dec 2026 | Live product and method pages read |
| R3 | Dec 2026 | Stripe payment, hold-and-capture, and Connect documentation read |
| R4 | Dec 2026 | Radix Colors scale documentation read |
| R5 | Continuous | Public guidelines; enforced as tokens, not copied |
| R6 | Dec 2026 | Booksy and Fresha live surfaces read |

A reference that cannot be re-verified at the time of a design review is retired rather than
remembered.
