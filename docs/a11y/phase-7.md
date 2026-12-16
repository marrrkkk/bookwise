# Accessibility checklist — Phase 7 (clients and forms)

Scope: S10 clients list/detail/merge, settings form builder + service-editor
Forms tab, public intake-form renderer (manage token), drawer form-resend
sheet. Evidence: code review against the shipped F4 components, the
`clients.spec.ts` legs (list/detail/merge/C7, edge-01/02/09), Phase 2 harness
idioms. Manual screen-reader walks remain human items (P7 family).

| Check | Result | Evidence / note |
|---|---|---|
| Form renderer labels | Pass (code) | `FormRenderer`: every control carries `Field` label linked by id (`form-field-{id}`); required marker is `aria-hidden` star text, requirement rides the label association |
| Fieldset/legend grouping | Pass (code) | One `fieldset` + sr-only `legend` ("Form fields") wraps the renderer; multiselect gets its own nested `fieldset`/`legend` with the field label; checkbox/consent render label + description through the Phase 2 `Checkbox` |
| Error summary + focus | Pass (code) | Public form: `role="alert"` summary ("Check N fields") with per-field links; failed submit focuses the first invalid control (`form-field-{id}`); inline errors wire via `aria-describedby` (multiselect fieldset `tabIndex={-1}` is the focus target) |
| Form progress | Pass (code) | Only rendered over 8 fields: `role="progressbar"` with labelled min/max/now + "N of M fields completed" text |
| Masked sensitive answers (SR-safe) | Pass (code) | Server-side withholding: masked reads return `value: null` — plaintext never reaches the DOM. Detail Forms tab renders `••••` with `aria-label="Sensitive answer hidden"`; public already-submitted summary renders disabled masked inputs + helper "Sensitive answer — hidden" / "Sensitive answers are hidden." Reveal is `client:read:all`-only, behind a confirm dialog, and announces "Reveal recorded" inline |
| Merge typed-confirm | Pass (code) | Labelled input (`Type {firstName} to confirm the merge`, `autocomplete="off"`); Merge button stays `disabled` until the typed keeper first name matches exactly. Page-level surface (no modal/focus trap owed); compare table uses real `th scope="col"/"row"` semantics |
| Clients list semantics | Pass (code/e2e) | Rows are whole-row links inside a `<ul>` (no `<table>`); the visual column-header row is `aria-hidden="true"` and each row link's text carries name/contact/last-visit/spend, so screen readers hear complete rows without a duplicated header. Long names truncate inside `min-w-0` (edge-01) |
| Client detail tabs | Pass (code) | Phase 2 `Tabs` (Overview/History/Notes/Forms) with testid triggers; notes visibility is a labelled select defaulting to internal; flags (Blocked/reason) render as text beside the badge, not colour alone |
| Drawer resend sheet | Pass (code) | `Dialog` with labelled `CopyField` ("Form link", htmlFor-linked readonly input); copy feedback announces through the shell live region (Phase 2 `CopyField` pattern); check-in block reason renders as plain text under the action row, not only a `title` |
| Zoom / reflow | Pass (e2e) | edge-09: 380px clients list shows rows with no horizontal scroll; edge-01: 60-char name does not overflow |
| Colour contrast | Pass | Phase 2 token matrix both schemes (unchanged tokens) |
| Screen readers | Deferred to human walkthrough | Full VoiceOver/NVDA pass over list → detail → merge → public form is manual (P7 family); semantics above are code-verified, not SR-verified |
| Forced colours | Deferred | Token-only colours; Windows High Contrast pass rides the human walkthrough |

Gate row P4 for Phase 7: satisfied by the code+e2e evidence above; manual
screen-reader and forced-colours items deferred with owners (P7 family).
