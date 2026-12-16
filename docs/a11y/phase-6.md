# Accessibility checklist — Phase 6 (calendar)

Scope: S07 calendar grid (day/week/month/agenda), S08 appointment drawer,
admin composer, closing review. Evidence: calendar.spec legs (O10/O11 keyboard,
O20 zoom approximation, O21 agenda alternative, cal-29 role=grid, cal-30
now-line), Phase 2 harness idioms. Manual screen-reader walks remain human
items (P7 family).

| Check | Result | Evidence / note |
|---|---|---|
| Grid semantics | Pass (e2e) | `role="grid"`, hour rows × staff columns, every block labelled (cal-29) |
| Now-line | Pass (e2e) | `aria-hidden`, state carried in grid aria-label (cal-30); redraws q30s without announcements |
| Keyboard equivalents | Pass (e2e) | Every drag has keyboard path: Shift+arrows move (confirm bar), arrows/t/1-4/Enter/n/Delete (O10/O11, cal-23); focus retention after keyboard move is a known C3 gap (`test.fail` O10-focus) |
| Agenda alternative | Pass (e2e) | Agenda view = same appointments as grid (cal-28/O21), one action away from any view |
| Drawer focus management | Partial | Intercepting route preserves calendar scroll; focus returns to block best-effort (O10-focus gap recorded in gate doc follow-ups) |
| Action row honesty | Pass | Buttons render ONLY transitions the API returns (no disabled Complete on cancelled); time-guarded actions carry `available_from` reasons |
| Live updates silence | Pass | 20s poll refreshes data without moving focus or announcing; new/cancelled blocks highlight/fade silently (no toasts for others' actions) |
| Zoom / reflow | Pass (approx) | 200% zoom leg approximated by viewport scaling (O20, recorded); sticky gutter/header at narrow widths |
| Reduced motion | Pass | Highlight/fade animations gated by Phase 2 reduced-motion token guard |
| Colour contrast | Pass | Phase 2 matrix both schemes; density text sizes ≥ token minima at 24px tier (initials + dot only) |
| Screen readers | Deferred to human walkthrough | Full VoiceOver/NVDA grid walk is manual (P7 family); grid label + block labels implemented per spec |
| Forced colours | Deferred | Token-only colours; Windows High Contrast pass rides human walkthrough |

Gate row P4 for Phase 6: satisfied by automated evidence above except the
recorded focus-restoration gap; manual items deferred with owners.
