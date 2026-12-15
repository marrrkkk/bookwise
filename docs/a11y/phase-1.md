# Accessibility checklist — Phase 1

Scope: auth screens (`/login`, `/signup`, `/forgot-password`, `/reset-password`,
`/verify-email`, `/invite/[token]`), auth shell, and the guarded `/app`
placeholder. Automated axe runs in Playwright (`tests/e2e/auth.spec.ts`, both
schemes); manual items are recorded as deferred to the Phase 0 P7-style human
walkthrough or to Phase 2/3 where the surface doesn't exist yet.

| Check | Result | Evidence / note |
|---|---|---|
| Labels & names | Pass | Every input has a visible `<label for>` via Field (2.11); icon-only buttons carry `aria-label` (lint-enforced); sign-in Google/magic buttons are text buttons |
| Autocomplete (WCAG 1.3.5) | Pass | `email`, `current-password`, `new-password`, `name` set at every personal-data call site (unit-asserted in `auth-screens.test.ts`; lint `found-11` backstop) |
| Error identification | Pass | Field errors replace helper text with `role="alert"`, `aria-invalid`, `aria-describedby` to the error id; unbound server errors surface as form-level alerts (P8 fix round) |
| Keyboard traversal | Partial | Native inputs/buttons/links in DOM order; focus-visible rings from tokens (`border-focus` 5.1/5.2, §8.1 vs input 4.9/4.6). Full tab-order walkthrough is a human (P7-style) check — no custom widgets this phase |
| Focus visible | Pass | Token focus ring on all interactive primitives (Button/Input/Field/Alert dismiss); auth text links carry focus-visible rings (P8 fix round) |
| Colour contrast | Pass (tokens) | §8 matrix script-verified both schemes; tertiary text is the documented exception (repeated info only) |
| Automated axe (both schemes) | **Violations found 15 Dec 2026 — fix in progress** | Playwright axe on login/signup light+dark (`tests/e2e/auth.spec.ts`): 4 failures at first run; remediation tracked in the Phase 1 gate doc follow-ups. Public-page render checks pass (7/11 e2e tests) |
| 200% zoom / reflow | Pass by construction | rem-based tokens, max-w-100 card (400px) fluid to 320px; visual check at human walkthrough |
| Reduced motion | Pass by construction | No animation in auth screens (bootstraps Phase 2 motion tokens + reduced-motion guard) |
| Forced colours | Deferred to Phase 2 | No forced-color adjustments yet; token-only colours are the base |
| Touch targets | Pass | Controls 44px (touch density on auth shell), sign-out `lg` (P8 fix round) |
| Screen readers | Deferred to human walkthrough | Landmarks (main/h1), `lang="en"`, alert/live semantics in place; VoiceOver/NVDA pass is a human check (Phase 0 P7 precedent) |

Gate row P4 for Phase 1: satisfied upon the axe fix landing (recorded in the
Phase 1 gate doc); manual items above are explicitly deferred, not silently skipped.
