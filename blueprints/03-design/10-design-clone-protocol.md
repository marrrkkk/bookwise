# Design Clone Protocol

**Status:** Normative · **Owner:** `03-design` · **Companions:** `09-ui-screen-specs.md` (what to build),
`02-tokens-color.md`, `03-typography.md`, `04-spacing-layout-grid.md`

How to reproduce a screen from a reference product — with an agent skill, or by hand — and then make it Bookwise's.
This is the procedure behind every screen in `09-ui-screen-specs.md`. A screen built without it is a screen built
from memory, and a screen built from memory is a screen that will be rebuilt.

---

## 1. What "copy the UI" means here

We copy **structure, metrics and behaviour**. We never copy **expression**.

| Copied (facts about an interface) | Not copied (someone's property) |
|---|---|
| Column counts, order of sections, where an action sits | Logos, brand marks, illustrations, icon sets beyond Lucide |
| Heights, paddings, gaps, column widths, breakpoints | Colour schemes and gradients |
| Type sizes, line heights, weights, tracking | Copy, taglines, marketing text, reviews |
| Which information is shown and its hierarchy | Screenshots or assets of any kind |
| Interaction: what opens a drawer, what a drag does | Page source, CSS files, fonts, or code |
| State vocabulary: what an empty day says, structurally | Their photography or avatars |

Two rules follow, and they are not negotiable:

1. **No screenshot, font, image or CSS file of a reference product is committed to this repository.**
2. **No more than ten consecutive words of a reference's copy appear in our UI**, and never as a paragraph. Our
   copy is written in `09-ui-screen-specs.md` and in `07-workflows/*`, in our own words, against our own
   vocabulary.

The reference products are public pages we study the way a designer studies a shop's layout: by standing in it.

---

## 2. The loop

Six steps per screen. Each has an artefact.

```
① CAPTURE   → screenshots at 390 and 1440, light (and dark if the reference has one)
② MEASURE   → a computed-style table from §3, for the elements in the screen's spec
③ MAP       → reference value → Bookwise token, in the screen's mapping table (§4)
④ BUILD     → the component tree from 09-ui-screen-specs.md, with our components only
⑤ DIFF      → our story's screenshot against the reference's, at the same viewport, §5
⑥ RECORD    → the screen's verification row, with the diff accepted
```

**Do not skip ① and ②.** Step ④ without them is decorating a guess. It takes about fifteen minutes per screen and
saves the rebuild.

**One screen at a time.** A phase that captures ten screens and then builds them all has no feedback until the end,
and by then the mapping is wrong in the same way ten times.

### 2.1 With the Reverse Engineer Anything skill

**The skill to use is *Reverse Engineer Anything* ("REA").** It is the fastest route for ①–③: it opens a page, takes
it apart, and returns a written specification of how it is built. Its output is used **as measurement and structure
evidence**, and its output is **never pasted into the product**.

| REA is used for | REA's output is not |
|---|---|
| The computed-style table for named elements (§3's fields) | Our components, tokens or CSS |
| The layout hierarchy: sections, order, nesting, and what wraps what | A component library, and never a framework |
| The breakpoints it can detect, and what changes at each | Our decisions about `03-design/04` breakpoints |
| The interaction it observes: what opens a drawer, what a tap navigates to | Our state model (`07-workflows/08-state-machines.md`) |
| The screenshots it saves, at 390 and 1440, in both schemes | A screenshot committed to the repository |
| A statement of what it could not determine | A claim it did not measure |

**Three prompts, and nothing else.** Each returns one artefact; none returns code to paste.

**① Structure and metrics**

> Reverse engineer `https://www.booksy.com/en-us/` at a 390 × 844 viewport, as a **specification**, not a rebuild. Return
> (a) the section order with each section's height and its vertical gap to the next; (b) for each of these elements — the
> service list, one service row, the service name, the `duration · price` line, the section heading, the primary action —
> a row with `height`, `padding-top`, `padding-bottom`, `padding-left`, `font-size`, `font-weight`, `line-height`,
> `letter-spacing`, `color`, `background-color`, `border-radius`, `gap`, `margin-bottom`; (c) the count of visible
> actions and where each sits; (d) what you could not determine. Do not write HTML, CSS or components.

**② The states**

> For the same page, reverse engineer the same elements in each state it has: default, hover, focus-visible, selected,
> disabled, invalid. Return only the properties that **change** between states, and say which state changes them.

**③ The diff**

> Reverse engineer two pages at 390 × 844: `{our preview URL}` and `https://www.booksy.com/en-us/`. Do not rebuild
> either. Return: every element whose vertical position differs by more than 8 px, every font size that differs, every
> element present in one and absent in the other, and the order of sections in each. Say nothing about colour, typeface
> or copy.

**What to do with the output.** The numbers go in the screen's mapping table (§4), the structure in the component tree
of `09-ui-screen-specs.md`, and the state differences in our own state tokens. **Anything REA wrote about components,
colours, classes or code is discarded**, because a reverse-engineered replica is the reference's expression, not our
design.

**A REA diff is evidence, not a verdict.** It reports what differs; whether a difference is acceptable is decided by
§5.2's thresholds and recorded in the mapping table's last column.

**Without the skill**, the same measurements come from §3's script pasted into the chat's browser console, and the
structure from the screen's own specification.

---

## 3. The measurement script

Run it in the chat's browser (`browse` → `eval`) on the reference page, after scrolling the element into view. It
returns one line per element, which pastes straight into the mapping table.

```js
(() => {
  const specs = [
    ['service-row',      'a[href*="/services/"], [data-testid*="service"]'],
    ['service-name',     'a[href*="/services/"] h3, a[href*="/services/"] strong'],
    ['service-meta',     'a[href*="/services/"] p, a[href*="/services/"] span'],
    ['section-heading',  'h2'],
    ['page-header',      'header'],
    ['primary-action',   'button[type="submit"], [data-testid*="book"]'],
  ];
  const keys = ['height','paddingTop','paddingBottom','paddingLeft','paddingRight',
                'fontSize','fontWeight','lineHeight','letterSpacing','color',
                'backgroundColor','borderRadius','gap','marginBottom','width'];
  const out = [];
  for (const [name, sel] of specs) {
    const el = document.querySelector(sel);
    if (!el) { out.push({ name, found: false }); continue; }
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    const row = { name, found: true, rect: { w: Math.round(r.width), h: Math.round(r.height) } };
    for (const k of keys) row[k] = cs[k];
    out.push(row);
  }
  console.table(out);
  return JSON.stringify(out, null, 1);
})()
```

**Rules for reading it**

| Field | What matters |
|---|---|
| `height` | Round to the nearest **2 px** and snap to our scale (`space-*`, control heights in `04-spacing-layout-grid.md` §2) |
| `padding*` | Take the horizontal padding exactly if it is on the 4 px grid; otherwise snap down |
| `fontSize` | Snap to our scale: 11/12/13/14/15/16/18/20/24/28/32 |
| `lineHeight` | Express as a ratio to `fontSize`, then snap to `leading-*` |
| `borderRadius` | Snap to `radius-xs/sm/md/lg/xl` — a value between two steps is a decision, not a copy |
| `gap` | Snap to the 4 px scale |
| `color` | **Discard.** Compare only lightness/role (is it the primary or the secondary text?) |
| `backgroundColor` | **Discard the value**, keep the role (canvas, surface, subtle) |

The script measures the reference's *chrome*. The reference's brand colour, its font and its photography are not
measurements to copy; they are its identity.

### 3.1 Measuring a state, not a page

A measurement taken on a populated page misses the states. Measure the same element in each state the reference has,
and record the difference:

```
normal → hover → focus-visible → selected → disabled → invalid
```

Our states are specified in `05-components.md` and `06-interaction-and-motion.md`; the reference is only evidence for
the *size* of a state change, never for its colour.

---

## 4. The mapping table (per screen)

Every screen spec in `09-ui-screen-specs.md` has a mapping table, filled from the script. It is the record that a
number came from somewhere.

| Element | Property | Reference | Bookwise token / value | Deliberate difference |
|---|---|---|---|---|
| service row | height | 68 px | `64` (`--row-h-touch`) | −4: our type is 1 px smaller |
| service row | padding-inline | 16 px | `space-4` | — |
| service name | font-size | 17 px | `text-lg` 16 | −1: our scale |
| service meta | font-size | 14 px | `text-sm` 13 | −1: our scale |
| section heading | font-size | 12 px | `text-2xs` 11 uppercase | uppercase is ours |
| primary action | height | 52 px | `48` (`lg`) | −4: 48 is our touch minimum |
| page header | height | 60 px | `56` | −4 |

**Three kinds of row, and they must be labelled:**

1. **Same** — the value maps exactly to a token.
2. **Snapped** — the value was moved to the nearest token, with the delta recorded.
3. **Changed deliberately** — a different number, with a reason (`48 px, because iOS zoom and the 44 px target`).

A table with no third kind is a table that copied without thinking. A table with no second kind is a table that
invented a scale.

---

## 5. The diff

### 5.1 How to compare

```
1. Take our screen's picture at the same viewport as the reference's, in the same colour scheme.
2. Put them side by side at 100% and look at arm's length: can you tell which is which?
3. The answer must be "yes, by the brand, not by the layout".
4. Then compare the numbers: vertical position of the first row, the row height, the header height, the
   position of the primary action, the number of visible actions.
```

### 5.2 Thresholds

| Difference | Accepted? |
|---|---|
| Vertical position of a block off by ≤ 8 px | Yes |
| Row height off by ≤ 2 px | Yes |
| Font size off by ≤ 1 px | Yes |
| One element in a different order | **No** — fix it |
| An element present in one and absent in the other | **No** — decide which is right and record it |
| The primary action in a different position | **No** — the action's position is the design |
| A different number of visible actions | **No** |
| Any colour difference | Ignored: colour is ours |
| Any typeface difference | Ignored: type face is ours |

A 2 px tolerance is a tolerance. Two rejected diffs are never waived "because the reference does it oddly"; if the
reference is odd and we copy it, the spec says why.

### 5.3 What to do with a rejected diff

```
1. Decide which is right: our spec, or the reference.
2. If ours: record the deliberate difference in §4's table with the reason.
3. If the reference: change the spec (09-ui-screen-specs.md) in the same PR as the code.
4. Never change the code and leave the spec saying the old number.
```

---

## 6. What a clone must never produce

| Anti-pattern | Why it matters |
|---|---|
| A screen that differs from ours only by the accent colour | The layout is the design; a recoloured reference is a copy |
| A screenshot of the reference in a PR as "the design" | It is not our design, and it is not ours to ship |
| A component that exists only to mimic a reference's chrome | Add it to `05-components.md` or don't use it |
| A one-off spacing value copied from a reference | Arbitrary values are banned; snap or record |
| A copied paragraph of policy copy | Policy text is ours and legally load-bearing (`06-payments.md` §3.3) |
| A reference's dark theme as our default | Our default is light for the workspace (`02-tokens-color.md` §6) |
| A "pixel-perfect" claim without the pictures | The pictures are the evidence, and they are not committed |

---

## 7. Record of design cloning

The repository keeps no screenshots. It keeps the **measurements** (the mapping tables in
`09-ui-screen-specs.md`) and the **verification register**, because a screenshot rots and a number can be re-checked.

| Artefact | Where |
|---|---|
| Mapping table per screen | `09-ui-screen-specs.md`, in the screen's section |
| Verification register | `09-ui-screen-specs.md` §4 |
| Reference and capture list | `09-ui-screen-specs.md`, in the screen's section |
| The reference's URL and the date | The same row; an undated reference is a rumour (`02-research/technical-sources.md`) |
| Deliberate differences | The mapping table's last column |
| The agent-skill prompt used | A short note in the phase's `docs/phases/N.md`, so it can be repeated |
