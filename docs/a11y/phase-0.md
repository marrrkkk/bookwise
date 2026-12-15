# Accessibility checklist — Phase 0

Scope: the Phase 0 placeholder page (`app/page.tsx`, root layout) — the only shippable
surface this phase. There are no interactive elements, forms, or components yet;
the full checklist (keyboard traversal, drag/keyboard equivalents, axe in Storybook)
applies from Phase 2 (`found-14`) and Phase 3 (shell). Items are recorded honestly
as pass-by-construction, deferred-to-human (P7 walkthrough), or deferred-to-phase.

| Check | Result | Evidence / note |
|---|---|---|
| Landmarks & headings | Pass | Single `h1` + paragraph in `<main>` via root layout; verified in served HTML (codespace `curl`, HTTP 200) |
| `lang` on `<html>` | Pass (placeholder) | `lang="en"` hardcoded in `app/layout.tsx`; locale-driven lang arrives with i18n (Phase 1+) |
| Keyboard traversal | Deferred to Phase 3 shell | Placeholder exposes no focusable elements; skip-link + focus order land with the app shell. Manual tab check is part of the P7 human walkthrough |
| Visible focus | Deferred to Phase 3 shell | No focusable elements this phase; `border-focus` token + 2px/2px-offset rule are defined and contrast-verified (5.1/5.2, §8.1 4.9/4.6) |
| Screen readers (VoiceOver/Safari, NVDA/Firefox) | Deferred to P7 human walkthrough | Cannot be automated here; placeholder copy is plain text with no icon-only controls |
| 200% text zoom | Pass by construction | All sizing from rem-based tokens (`--spacing: 0.25rem`, type scale in rem); no fixed-height text containers. Visual check at P7 |
| `prefers-reduced-motion` | Pass by construction | No animation or transitions are used anywhere in Phase 0 tokens/components |
| Forced colours | Deferred to Phase 2 | No `forced-color-adjust` rules yet; semantic colour tokens are the only colour source, so the Phase 2 check starts from a clean base |
| Colour as only signal | Pass | Placeholder conveys nothing by colour alone; status colour+label rule applies from the first component (Phase 2) |
| Automated axe | Deferred to Phase 2 (`found-14`) | `@storybook/test-runner` peers Storybook ^10 vs pinned 11.0.5 (registry-checked 15 Dec 2026) — not added this phase |

Gate row P4 is satisfied for Phase 0's actual surface by this checklist; every
deferred item names the phase that owns it.
