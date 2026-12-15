# Accessibility checklist — Phase 3 (shell + setup)

Scope: workspace shell (sidebar/rail/bottom tabs, top bar, account menu),
onboarding wizard, team pages, settings pages. Evidence from the Phase 2
harness (axe 144/144 over all stories incl. shell components at 380/768/1280
viewports) plus Phase 3 suites. Manual screen-reader walks remain human items.

| Check | Result | Evidence / note |
|---|---|---|
| Landmarks & headings | Pass | Single `<main id="content">`, shell nav landmarks, PageHeader h1 per page, Section heading hierarchy |
| Skip link | Pass | First focusable element on every page (Phase 2 primitive, wired in root layout) |
| Keyboard operation | Pass (automated) | Radix dialog/popover/menu keyboard contracts; combobox listbox keyboard model unit-tested; HoursEditor native time inputs; shortcut hook refuses plain keys while typing |
| Focus visible & order | Pass | Shared focus ring tokens on all shell controls; Dialog focuses least-destructive action, returns focus to invoker |
| Read-only presentation | Pass | Primary actions absent (not disabled) for readonly roles + one top notice; checked in nav-table + handler suites |
| Target sizes | Pass | Sidebar/bottom-tab targets ≥44px at touch widths; rail icon buttons 32px+ with labels |
| Zoom / reflow | Pass (harness) | 380px workspace story (bottom tabs), 320px no-overflow edges subset, 200% zoom + text-spacing overrides green in Phase 2 harness |
| Reduced motion | Pass | Token guard kills transforms/transitions (Phase 2); onboarding wizard has no animation beyond token fades |
| Colour contrast | Pass | §8 matrix + component pairings axe-verified both schemes (Phase 2) |
| Screen readers | Deferred to human walkthrough | LiveRegion announcements wired in shell/forms; VoiceOver/NVDA pass is a human check (shared with Phase 0/1 P7) |
| Forced colours | Deferred | Token-only colours; Windows High Contrast visual pass rides the human walkthrough |

Gate row P4 for Phase 3: satisfied by the automated evidence above; manual
items are explicitly deferred with owners.
