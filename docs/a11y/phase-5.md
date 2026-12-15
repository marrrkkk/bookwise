# Accessibility checklist — Phase 5 (booking flow)

Scope: public `/b/[slug]` steps 1–4, confirmation, manage page, `/app/availability`
editor. Evidence: booking e2e legs (B15 keyboard-only, B17 320px, B19 reduced
motion, B21 third-zone display), Phase 2 harness idioms (LiveRegion, focus rings),
plus code inspection. Manual screen-reader walks remain human items (P7 family).

| Check | Result | Evidence / note |
|---|---|---|
| Landmarks & headings | Pass | Single main per page, step headings, booking chrome intentionally minimal (no app shell) |
| Keyboard-only completion | Pass (e2e) | B15: full Tab/Enter/Space path service → staff → slot → details → confirm, no pointer events |
| Slot selection ≠ navigation | Pass | Selecting a slot only arms the summary bar (S03 deliberate asymmetry); SR users never lose place |
| Live announcements | Pass (code) | `slot_lost`/slot-taken banner uses LiveRegion; silent 15s refresh never moves focus or announces (data-only update) |
| Focus management | Pass | Step changes focus the step heading; invalid submit focuses first invalid field + error summary with links (S04); dialog (consequence preview) traps + returns focus via Dialog primitive |
| Target sizes | Pass | Slot chips ≥48px tall, 320px viewport leg (B17) no horizontal scroll |
| Reduced motion | Pass (e2e) | B19 emulated reduced-motion completes flow; token guard kills transitions (Phase 2) |
| Zoom / reflow | Pass (approx) | Step 3 strip becomes horizontally scrolling snap list at narrow widths; 200% zoom leg approximated by viewport scaling (recorded) |
| Colour contrast | Pass | Phase 2 matrix both schemes; brand-var injection clamps tenant colour (brandVars) — unclamped-brand contrast on dark schemes is first-run risk noted in M6 report |
| Third-zone display | Pass (e2e) | B21: NY viewer booking UTC business sees zone label; times always labelled with location zone when viewer differs (S03) |
| Screen readers | Deferred to human walkthrough | VoiceOver/NVDA pass (B16) is manual; group labels (`Who would you like to see?`), aria-disabled unavailable slots (never buttons) implemented per spec |
| Forced colours | Deferred | Token-only colours; Windows High Contrast pass rides human walkthrough |

Gate row P4 for Phase 5: satisfied by automated evidence above; manual items
explicitly deferred with owners.
