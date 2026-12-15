# AGENTS.md — working conventions for Bookwise

**Read this file first.** Then read [`MASTERPROMPT.md`](./MASTERPROMPT.md) (§2 reading
order, §3 non-negotiable rules), then the documents for the phase you are about to work
on. Do not write code before finishing that reading.

`MASTERPROMPT.md` and the blueprints are the specification. This file is how we work
within them: how code is written, sized, and committed. If this file and a blueprint
disagree, a blueprint wins — except on commits and pull requests (§5), where this file
is the current rule. Direct instructions from the user in the current conversation
outrank both.

---

## 1. Follow the blueprints (best practices for this codebase)

- Use the locked stack and layering in
  [`blueprints/04-architecture/02-tech-stack.md`](./blueprints/04-architecture/02-tech-stack.md)
  and [`10-frontend-architecture.md`](./blueprints/04-architecture/10-frontend-architecture.md).
  Put code in the layer it belongs to (`lib/domain`, `lib/actions`, `components`, …);
  never blur layers to save a file.
- Use the fixed vocabulary from
  [`blueprints/01-product/domain-glossary.md`](./blueprints/01-product/domain-glossary.md)
  for every identifier, route, table, and label (`MASTERPROMPT.md` §3.1).
- Build in the phase order (`09-delivery/01-phases.md`) and the order inside a phase
  (`MASTERPROMPT.md` §4.2): migration → domain → action/handler → component → route,
  each with its test from `08-quality/02-test-matrix.md`, named by its matrix ID.
- Reuse what exists before writing anything new: an existing helper, component
  (`03-design/05-components.md`), token, or domain function in this codebase beats a
  new one. A platform/stdlib feature beats an installed dependency; an installed
  dependency beats new code. Never add a dependency for a few lines, and never add one
  outside the locked stack without an ADR.
- Never invent a field, status, route, component, or metric that is not in the
  blueprints. If it is needed, add it to the right document first, then implement it
  (`MASTERPROMPT.md` §4.3–§4.4).
- Every new behaviour gets a test, and every change is verified before it is committed
  (§5). A change that cannot be verified is reported as unverified, not assumed fine.

## 2. Keep it clean and simple — no overcomplication

- Smallest complete change that fully works. No speculative abstraction, options,
  config flags, or "for later" code nobody asked for.
- One responsibility per file, function, and component (§4). Readable names from the
  glossary; no clever one-liners that need decoding.
- Deletion beats addition. Do not refactor, reformat, or rename unrelated code in the
  same change; do not leave dead code, commented-out code, or unused exports behind.
- Comments explain *why* the code cannot show, in one line — never narrate the code.
- Keep the structure, naming, and style of the surrounding code. Consistency with the
  codebase beats personal preference.

## 3. No hardcoded values

No literal value with a single source of truth anywhere in code, UI, or copy:

| Value | Lives in |
|---|---|
| Colour, spacing, radius, type | Design tokens (`styles/tokens.css`, `03-design/02`–`04`) — no literal colours, no arbitrary Tailwind values |
| URLs, hosts, keys, credentials, feature flags | Environment variables (documented in `.env.example`, never committed) |
| Tunables (limits, timeouts, cache windows, budgets) | Named constants in one config/domain module, or the database — never magic numbers inline |
| Business data (services, prices, policies, copy) | The database / the blueprint that owns it — never arrays in components |
| Money and time behaviour | `lib/domain/money`, `lib/format` only (`MASTERPROMPT.md` §3.2–§3.3) |

If a value appears in two places, name it once and import it. Secrets never reach a
client bundle or a commit (`.env` stays git-ignored; only `.env.example` is committed).

## 4. No giant files

- A file has one reason to change. Split by concern as it grows: domain logic,
  component, hook, formatter, query, and route each get their own file. Do not grow a
  "utils" dumping ground or a barrel file that re-exports everything.
- Soft trigger: when a hand-written file approaches ~300 lines or mixes two concerns,
  split it *before* adding more to it. Generated files, lockfiles, migrations, and the
  blueprint SQL/schemas are exempt — a schema is one coherent artifact, not a giant
  component file.
- A migration is one logical schema change; a component file is one component (plus its
  private sub-parts); a screen composes components, it does not inline them all.

## 5. Commits — small, conventional, verified. No PR yet.

- **Commit every small change.** Each commit is one logical change, complete on its
  own: it builds, passes the checks that exist for it, and can be reverted alone.
  Do not accumulate a phase into one giant commit.
- **Message format — Conventional Commits:**
  `<type>(<scope>): <imperative summary>`
  - Types: `feat`, `fix`, `docs`, `refactor`, `test`, `chore`, `style`, `perf`, `build`, `ci`, `revert`
  - Scopes name the area: `agents`, `plan`, `db`, `domain/scheduling`, `booking`, `ui/calendar`, `auth`, …
  - Examples: `feat(booking): add slot_taken alternatives on 23P01`,
    `fix(money): round discounts per line`, `docs(plan): add AGENTS.md to Phase 0`
  - Body (when needed) says *why*, not what. No `WIP`, no `fix stuff`, no `update`.
- Verify before committing: run the relevant lint / typecheck / tests for the change
  first. Never commit a knowingly red or half-finished change.
- A blueprint correction and the code that depends on it land together — in the same
  small commit — so the docs and the code never disagree on `main`.
- **No pull request yet.** Until the user explicitly asks for one: commit locally,
  do not push, do not open a PR. (The PR/CI flow in `MASTERPROMPT.md` §4 and
  `09-delivery/02` applies once PRs are opened; it does not apply now.)
- When PRs do start: one small change per PR, conventional-commit history kept as-is
  (no squash-to-one), template and §4.1 loop from `MASTERPROMPT.md`.

## 6. Definition of done

A change is done when it implements a named blueprint row, has its matrix-ID test,
passes the applicable checks, respects §2–§4 above, and is committed per §5. Full
gate: [`blueprints/08-quality/04-definition-of-done.md`](./blueprints/08-quality/04-definition-of-done.md)
and `MASTERPROMPT.md` §6.
