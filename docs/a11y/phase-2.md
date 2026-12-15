# Accessibility checklist — Phase 2 (components)

Scope: every `components/ui` primitive shipped this phase, checked in Storybook
(axe harness `tests/storybook/axe.spec.ts`, visual `visual.spec.ts`, edges
`edges.spec.ts`) and by unit tests. Manual screen-reader and keyboard walks are
recorded as deferred to the human P7-style walkthrough where automation can't reach.

| Check | Result | Evidence |
|---|---|---|
| Automated axe, both schemes | Pass | 144 story/scheme runs, 0 violations (wcag2a/2aa/21a/21aa/22aa). Found + fixed along the way: avatar/badge/input-affix contrast pairings, account-menu accessible name (label-content-name-mismatch), tabs/empty-state/onboarding tertiary text |
| Keyboard-only operation | Pass (harness) | All primitives are native/Radix controls (Tab/Enter/Space/arrows per Radix); SkipLink is first focusable element; shortcut hook refuses plain keys while typing or modal-open (unit matrix). Full Tab-order walk on stories is a human check (deferred, below) |
| Focus visible | Pass | Shared `focusRing` (2px `border-focus` + 2px offset) on every interactive primitive; focus never trapped outside Dialog (Radix trap + return-to-invoker) |
| Status messages | Pass | Single `LiveRegion` contract (polite default, assertive only for blocking errors); Alert danger uses `role="alert"`; form errors link from summary to fields |
| Colour contrast | Pass | §8 token matrix script-verified (Phase 0) + component pairings measured this phase (badge `on-*` tokens, data-hue darkening — axe-verified) |
| Target sizes | Pass | Touch density 44px controls on auth/public surfaces; workspace default 32px with ≥24px WCAG floor respected by every icon button (sm 28px) |
| Reflow / zoom | Pass (subset) | Edges spec: 320px + 380px no horizontal overflow (story root), 200% font-size, WCAG text-spacing overrides — no clipping on Button/Input/Card representatives |
| Reduced motion | Pass | tokens.css guard kills transitions/animations under `prefers-reduced-motion` (edges spec asserts skeleton duration collapse vs 1.4s control) |
| Forced colours | Deferred | No `forced-color-adjust` rules yet; token-only colours are the base. Visual check with Windows High Contrast is a human-walkthrough item (Phase 3 gate carries it) |
| Screen readers | Deferred to human walkthrough | Landmarks (single main, labelled groups), names/labels verified by axe `label`/`button-name` rules; VoiceOver/NVDA passes are human checks recorded at the Phase 3 gate |

Gate row P4 for Phase 2: satisfied by the automated evidence above; manual items
are explicitly deferred with owners, not silently skipped.
