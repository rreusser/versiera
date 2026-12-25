# Examples

Each example is one markdown file in this directory (ADR D23). The docs
site's gallery and example pages, and the headless example test, all
load these files through the same pure loader,
[`src/examples/load.ts`](../src/examples/load.ts).

This directory is the gallery: definitions worth looking at, each
around a mathematical or physical idea (D23 amendment A2), using
Versiera's features to show it. A few stay deliberately plain where the
point is the feature itself.

An example is written with the platform itself (ticket 1421): its prose
is note cells in the definition, each beside the cells it describes, so
a reader who opens it in the editor keeps the explanation next to the
code. The first note starts with the title, `# Sine wave`, which is also
the gallery card's and the browser tab's; the page prints no other.
The first paragraph after it is the gallery card's excerpt:
say what the plot shows, not which ADR or ticket it exercises.
`test/gallery-lint.test.ts` fails on an excerpt that names an ADR
(`D23`, "ADR") or a ticket ("ticket", `0837`).

**Earn the place.** An example has one purpose, which you can say in a
sentence: what the reader understands after dragging that they did not
before. One that repeats another's idea, or only shows a feature, is
merged or removed.

**Voice.** The rules in [`../guide/README.md`](../guide/README.md#voice)
hold here too. Open with about 60 words that say what the reader sees
and what to drag, in complete sentences. The derivation comes after. Do
not end on a moral, open on a question, or narrate helper cells.

**Write it to be read.** The definition is half of the page. Shorter is
not the aim: use a construct because the cell reads better with it.

- **A point is one value.** Name it (`B := (xB, yB)`, or a complex
  number) and write `abs(P - Q)`, `segment(P, Q)`, `P + 0.5 * d`, not its
  coordinates one by one. `abs` takes a point of the plane, not a triple.
- **One cell for a run of cells alike**, over a list: `{ C(k) : k in 0..5 }`,
  or a list of colors read by index (`hue := color([…])`, `hue[j]`). Points
  to be dragged are the exception: list them (`{ V(0), V(1) }`, or the name
  of an editable list), as a comprehension's points have no handles.
- **Machinery goes in a closed folder** named for what it holds
  (`Readouts`, `Axes of the graph`): `{ "folder": "Axes", "collapsed": true,
"cells": […] }`. What the example is about stays in the open.
- **Names say what they hold**, unless the field has a symbol for it. Do not
  name a cell after a library function (`re`, `gamma`): it hides that one.
- **Leave a handle its default look.** A point that can be dragged is 12 px
  with a white ring and a dark edge, and that is how a reader knows it can
  be. Set its `point-color` and nothing else, and not to white. A computed
  point that would be a handle but should not be dragged gets
  `"point-draggable": false` and is drawn plain.
- **No numbers left over from a session**: round a view to three digits, and
  take the size of a pixel from `@width`, never from a guess at it.

It is one of three homes, and writing a feature means choosing one:

- **The gallery** (here): an idea worth looking at. A feature never
  needs its own gallery entry.
- **The guide** ([`../guide/`](../guide/README.md)): concept pages
  with small live figures. The default for a feature that is not itself
  a picture.
- **Test fixtures** ([`../fixtures/`](../fixtures/README.md)):
  definitions another test reads by slug (the pick test, a perf
  scenario). Not in the gallery, no thumbnail.

All three share one namespace of slugs and are read by the same tests.
None of them gets an image baseline: the smoke run
(`npm run test:smoke`, at merge) draws every one and moves its sliders,
comparing no picture (D23 A4). A dozen gallery examples are kept whole
in the pixel suite as integration cases (`integration` in
`test/images/cases.json`), a fixed budget; a new example does not join
them. Behavior to pin in pixels is a variant in a tile of the plot's test
sheets ([`packages/plot/test/sheets/`](../../plot/test/sheets/README.md)),
not an example. Moving a definition between homes unchanged keeps its
slug, so its `cases.json` entries stay as they are.

## Format

````markdown
---
tags: [explicit, 2d]
order: 10
section: waves
see: [view]
---

```json
{
  "view": { "x-range": [-6.5, 6.5], "y-range": [-1.5, 1.5] },
  "cells": [
    {
      "text": "# Sine wave\n\nThe height of the curve at `x` is $\\sin x$. It repeats every $2\\pi$."
    },
    { "value": "y = sin(x)" }
  ]
}
```
````

- **File name** — `kebab-case.md`. The name without `.md` is the
  example's _slug_ (its URL and identity).
- **Frontmatter** — between `---` lines at the very top. A small YAML
  subset: `key: value` lines; values are bare or quoted strings,
  numbers, `[a, b]` lists, or block lists of `- item` lines. `#`
  starts a comment line.
  - `tags` — a list of strings; optional, defaults to none.
  - `order` — a number; optional. The gallery sorts by it, lower first,
    within a section.
  - `section` — the gallery section the example is listed under
    (ticket 2140), one of `covers` (Cover art), `geometry` (Curves
    and geometry), `waves` (Waves), `physics` (Motion
    and fields), `complex` (The complex plane), `mad-science` (Mad
    science: the expression language pushed past what it was meant for,
    such as a picture computed pixel by pixel in a shape's fill color)
    and `adversarial` (Adversarial: see below).
    The list is `GALLERY_SECTIONS` in
    `src/pages/gallery.ts`; the page shows the sections in that order.
    Required in this directory: `test/gallery-lint.test.ts` fails on an
    example with no section or one not in the list.
  - `see` — the guide pages a reader of the example would want next,
    by slug (`see: [points, drawings]`), at most three (ticket 2125).
    The example page lists them under "Read next", after the cells, and each page
    lists, under "Seen in", the first three examples by `order` that
    name it. Pick the how-tos and explanations for what the example
    does, not every feature it touches. The corpus test fails on a slug
    that is not a page in `../guide/`, naming the file and the slug.
  - `expectError` — `true` or `false`; optional, defaults to `false`.
    Set it on an example that demonstrates an error: the headless
    corpus test then requires at least one cell to fail instead of all
    passing.
  - `draft` — `true` or `false`; optional, defaults to `false`. A draft
    is kept out of the built site: no card, page, thumbnail or text in
    the bundle, and a link to it from another example or a guide page is
    plain text. `npm run dev` still shows it, with a "Draft" badge on its
    card, and the tests still cover it. `npm run dev:public` (port 5177,
    beside the dev server) shows the site without drafts; restart it after
    changing one. Marking one leaves its thumbnails as they are. An example
    on the front page's hero or linked from a blog post cannot be a draft
    (`test/drafts.test.ts`).
  - Any other key is an error, so typos fail loudly. `title` is one:
    an example's title is the first heading of its first note, and
    without one, its slug. (A fixture still writes `title`.)
- **Exactly one fenced `json` block** — the plot definition, the same
  pure JSON the viewer's `set()` takes (D24). Zero or more than one is
  an error. A `json` fence shown _inside_ another fenced block (as in
  the snippet above) does not count.
- **Cells** — every cell is an object. An `id` is optional (the D26
  amendment, ticket 0419): write one only where something refers to the
  cell by it, such as a `js` block calling `plot.describe`; the viewer
  assigns the rest. There is no bare-string shorthand. A cell has exactly one
  of a `value` (an expression), a `text` (a note the viewer ignores,
  D27; see the guide page `../guide/editor.md`) or a `shader` (WGSL, D31; see the guide page `../guide/shaders.md`).
- **At most one fenced `js` block** (ticket 0069) — code the example
  page runs once the plot exists, for what JSON cannot say
  (`plot.attachLayer` takes callbacks). It may start with single-line
  named imports from `versiera`, its only allowed module
  (`import { ZOrder } from 'versiera';`); the rest runs as the
  body of an async function with `plot` (the page's `Plot`) and `ui`
  (`ui.button(label, onClick)`, `ui.status(text)`: controls under the
  plot) in scope. It may `return` a cleanup function, which runs when
  the reader leaves the page, before the plot is destroyed. The page
  shows the block under a "Code" heading. Only `js` runs: to show code
  without running it, mark the fence `javascript`.
  See `custom-layer.md` and `src/examples/script.ts`.
- **No prose outside the blocks** (ticket 1421). Write it as note
  cells, `{ "text": "…" }`, in markdown: one note per stretch of prose,
  placed before the cells it describes (an introduction first, a remark
  on the last cell after it). A note is a JSON string, so a paragraph is
  one line, paragraphs are separated by `\n\n`, and every backslash in
  TeX is doubled (`"$\\frac{1}{2}$"`). Inline `$…$` and display
  `$$…$$` math render with KaTeX; `test/markdown.test.ts` checks every
  formula. The loader takes `{ prose: false }` for this directory and
  reports anything else in the body as an error at its line. (A fixture
  still has prose around its block; the loader returns it with the
  `json` and `js` blocks removed.)
- **The first cell is drawn on top.** Where drawings overlap, an
  earlier cell covers a later one (within one cell, a later member of
  a list covers an earlier one). So order the
  drawing cells from front to back: draggable handles and labels
  first, then markers and curves, and a field, shading or grid that
  fills the view last, after everything it would otherwise cover. A
  note goes before the cells it explains wherever they land.
- **Place sliders for how the page reads.** A slider draws nothing, so
  where it goes changes only the presentation. The one or two controls
  that are the point of the example (the order of a polynomial, a
  parameter that changes the picture's regime) belong where the reader
  sees them, near the top, next to the note that explains them.
  Sliders that only hold a handle's position, and long runs of minor
  settings, go to the bottom, out of the way. Look at the page once the
  cells are in place: whether the interesting control is visible
  without scrolling, and whether a handle drawn under a field (it
  still drags, but the reader cannot see it) is hidden.

`README.md` itself is not an example; loaders skip it.

## Adversarial examples

The `adversarial` section is the record of programs that once took the
compiler far longer than their size warrants, each fixed since. It is
the one section where an example need not be an idea worth looking at:
its purpose is that the program is kept, compiled by every test that
reads the gallery, and can be opened and timed again.

- **One example for each fault**, named `adversarial-<what-the-program-is>.md`,
  with `section: adversarial` and `adversarial` first in its `tags`.
- **Always a draft** (`draft: true`): the section is for whoever works on
  the compiler, so the built site leaves it out. The lint test checks it.
- **The program is the one that was slow**, at a size where the fault
  showed, and it still draws something a reader can follow. What is
  generated (a chain of 400 names) goes in a closed folder.
- **The first note** says what the picture is, as any example's does.
  **The last note** starts with "**What went wrong.**" and says what the
  compiler did, how the cost grew with the program (2ⁿ, n²), and what
  was measured before and after, at the example's size and at the size
  where it hurt. It stands on its own: no ticket, no ADR, nothing a
  reader would need this repository's history for.
- **Add one when you fix such a fault**, in the same change, next to the
  family you added to `test/bench-scaling.ts`: the family measures how
  the time grows, and the example keeps the case. The report of the
  measurements is `docs/analysis/compile-time.md`.

A program that is still slow is not an example yet: it is a family in
the benchmark and an entry under "What is left" in the report.

## Thumbnails

The gallery shows each example's picture (ticket 0571): it is the
gallery's visual record, as an example has no image baseline (the
integration cases aside). After adding or changing an example, write its
thumbnails:

```bash
npm run thumbnails
```

and commit the new files in `../thumbnails/`. A slider worth moving goes
in `smoke` in `test/images/cases.json`, and `npm run test:smoke -- <slug>`
draws it. `npm test` fails while an example has no current
thumbnail. See `docs/conventions.md`, "Gallery thumbnails".

## Testing

`test/corpus.test.ts` loads every `.md` file here, every figure in
`../guide/` and every file in `../fixtures/` (except the READMEs; every test reads the corpus through
`test/corpus-files.ts`) and validates the definition with `parsePlotSpec`. For a
guide figure or a fixture it also parses every expression cell and compiles the
whole program with `compileProgram`, as the plot does — no GPU, no DOM. A gallery
example is not planned there, to keep the test fast: an undefined name or a
`not-supported` cell in one shows only when it is drawn, so run
`npm run test:smoke -- <slug>` on a new or changed example. A `js` block must compile, import only names `versiera`
exports, and run to completion against a fake plot that records
`attachLayer` calls; its GPU callbacks (`init`, `frame`) are not called. Each example is one test case named by its slug. Adding a file is
all it takes to put it under test.

## Errors

Every problem throws an `ExampleFormatError` whose message starts with
`file:line:` — including invalid JSON, which is reported at the line
of _this file_ where the JSON goes wrong, not the line within the
block.
