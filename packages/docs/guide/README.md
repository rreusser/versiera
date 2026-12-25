# The guide

Pages that each cover one area of Versiera with small live figures. Every
page is one of four kinds (ADR D23 G1, G8): a `tutorial` (a lesson for a
new reader), a `how-to` (a recipe for a goal), an `explanation` (why it
works the way it does) or a `reference` (a fact to look up). The site
shows them at `/guide` and in the sidebar grouped by topic (Start,
Drawing, Color, Motion, Sharing, Reference), and at `/guide/<page>`.

The guide is one of three homes for definitions. The gallery in
[`../examples/`](../examples/README.md) is for ideas worth looking at;
[`../fixtures/`](../fixtures/README.md) is for definitions another test
reads by slug. The default home for a feature that is not itself a
picture is a guide figure. A figure has no image baseline; behavior to
pin in pixels is a variant in a tile of the plot's test sheets
([`packages/plot/test/sheets/`](../../plot/test/sheets/README.md), D23
A4), never an image case for the figure.

## Format

One markdown file per page, loaded by the pure
[`src/examples/guide.ts`](../src/examples/guide.ts):

````markdown
---
title: Draw a Lissajous figure
kind: how-to
topic: drawing
label: Lissajous figures
summary: Draw a curve from two sines and change its frequencies with sliders
order: 20
---

Prose, in markdown.

```json id=lissajous-figure
{ "cells": [{ "value": "{ (sin(3 * t), sin(2 * t)) : 0 <= t <= 2 * pi }" }] }
```

More prose, and any number of figures.
````

- **File name**: `kebab-case.md`; without `.md` it is the page's slug,
  `/guide/<slug>`.
- **Frontmatter**: the example format's YAML subset (see
  [`../examples/README.md`](../examples/README.md#format)) with six
  keys. Any other key is an error.
  - `title` (required).
  - `kind` (required): `tutorial`, `how-to`, `explanation` or
    `reference`. A page is of one kind and says only what that kind
    says; a page that wants two is two pages.
  - `topic` (required): `start`, `drawing`, `color`, `motion`,
    `sharing` or `reference`: the group the sidebar and the index show
    the page in. A reader looks for a subject, not a kind of page.
  - `label` (required): the page's name in the sidebar, a word or two,
    at most 18 characters: "Points", not "Plot points and make them
    draggable". The title stays the goal; the label is how to find it.
  - `summary` (required): one sentence of plain text, at most 140
    characters, with no markdown and no full stop at the end. The index
    shows it under the title. It says what the reader gets, not what the
    page contains: "Make a point the reader can drag, and read where it
    is", not "This page covers points". It is reader copy, so it cites
    no ADR and no ticket.
  - `order` (optional): the sidebar sorts the pages of one topic by it,
    lower first, then by title. Pages without one come last.
  - `unlisted: true` (optional): the page stays and its address still
    opens, but the sidebar and the index leave it out. For a page about
    something that is not ready.
- **Figures**: each fenced `json` block is a figure: a plot with the
  site's editor under it, which the reader edits in place. Its info string names
  it, `id=<slug>`, and may add:
  - `expectError` for a figure that shows an error (the headless corpus
    test then requires a cell to fail);
  - `size=small`, `size=medium` (the default), `size=large` or `size=tall`: the
    plot's height. Each is the column's width at 16:9, at most 340px
    for `medium`, 240px for `small` (a figure whose point is the cells)
    and 480px for `large` (a domain coloring, a phase portrait).
    `tall` is 860px high at every width, for a list such as the color maps. The
    editor under it grows with its cells and never scrolls inside;
  - `show=cells` (the default) or `show=json`: the face of the editor
    the figure opens on. `json` is for a figure whose point is the JSON
    text itself (a definition to paste into a page); its
    sliders get a row under the plot, since the JSON has none. A
    definition the cell editor cannot show opens on the JSON anyway.

  A figure without an `id`, an id that is not a slug, an id used twice,
  an attribute given twice, a `size` or `show` value not listed here
  and any other attribute are errors. A `json` fence inside another
  fenced block is prose, as in an example.

- **An editor button's icon**: `:icon-style:` in prose draws the button's
  own icon in the line. The names are `DOC_ICONS` in
  [`icons.ts`](../../editor/src/icons.ts) of `@versiera/editor`: `style`, `slider`, `constant`,
  `checkbox`, `add-folder`, `folder`, `disclosure`, `ungroup`, `shown`,
  `hidden`, `delete`, `plot-settings`, `play`, `loop`, `record`, and `curve` and `point` for the icon
  at a row's left. It works in the reference pages too, not in a note.
- **No `js` block.** A figure is a definition only. Something that needs
  code to run on the page is an example. Code for the reader to copy is
  a `javascript` or `html` block; on the pages listed in
  [`test/guide-code.test.ts`](../test/guide-code.test.ts) every such block
  is type-checked against the library.
- **`%LIBRARY_URL%`** anywhere on a page is replaced by the address of the
  published library, and **`%LIBRARY_VERSION%`** by its version
  ([`src/guides/library-url.ts`](../src/guides/library-url.ts)). Write
  the tokens, never the address: the version is the one in
  `release/versiera/package/package.json`.
- **Prose**: everything else, as markdown. The paragraph before a figure
  is that figure's prose when it is opened on its own.

Every error is an `ExampleFormatError` whose message starts with
`file:line:`.

## A figure is an example

A figure's `id` is a slug in the one namespace that examples and
fixtures share (G2), checked unique by the corpus test. So:

- `/examples/<id>` opens the figure in the example page, with its
  editor, under the title "<page title>, figure <n>" and a link back to
  its page. The smoke run draws it there.
- Every docs test reads the figures through
  [`test/corpus-files.ts`](../test/corpus-files.ts) as it reads examples
  and fixtures: the headless corpus test, the equivalence tests, and the
  smoke run (`npm run test:smoke`), which draws a figure by its id and
  makes its `smoke` moves in `test/images/cases.json`, comparing no
  picture (D23 A4). Give a figure a `smoke` entry there if it has a
  slider worth moving.
- Moving a definition from `examples/` or `fixtures/` into a page as a
  figure with the same id (or back) keeps its `cases.json` entries.
- Figures have no gallery thumbnail. The functions page's "Used in"
  lists the guide pages whose figures call a function.

On the page, a figure's editor and plot are created when it scrolls
into view and destroyed when it leaves, so a page with many figures
holds only a few WebGPU devices at a time (G4). The reader's edits are
kept while it is away; once it is edited a Reset in its bar returns it
to the figure as written, and "Open in editor" takes the edits to the
editor page.

`README.md` itself is not a page; the loaders skip it.

## Writing a page

For authors, people and agents. The rules come from
<https://docs.divio.com/documentation-system/> and D23 G8–G12; what a
machine can check, [`test/guide-lint.test.ts`](../test/guide-lint.test.ts)
checks (below).

### Before writing: who is reading?

A reader usually arrives at an example, changes it in the editor, looks
up what they changed in a reference, and only then wants to understand
why it works (a tutorial is for the reader who has never seen Versiera).
Pick the step of that journey the page serves: that is its `kind`. Then
ask of every paragraph: _does the reader of this kind of page need this
now?_ If not, it belongs on a page of another kind; link it. Nothing is
said in full twice: a fact has one home and links from everywhere else.

### Voice

Write straightforwardly and with authority, as you would explain it to a
colleague. These rules hold on every page, and in the gallery
([`../examples/README.md`](../examples/README.md)).

- **Open with a complete sentence that says what the page or the plot
  does.** Not a noun phrase ("A quantum particle on a spring."), a list
  of topics, or a question.
- **One fact per sentence.** Use a colon only to introduce code, a
  formula or a list. Avoid semicolons: write two sentences.
- **No aphorisms.** Cut a sentence that sounds wise and adds nothing
  ("the heat equation forgets; the wave equation remembers"). Write "X,
  not Y" only where readers really do confuse the two.
- **Say what to do, then what happens.** "Drag `N` to sharpen the edge."
- **Leave the implementation out.** Shaders, uniforms and what is
  compiled again belong in a reference, unless the page is about them.
- **Do not narrate helper cells, the draw order or where a slider is.**
  Name the cell better, or put it in a closed folder.

| Instead of                                                                                          | Write                                                                                       |
| --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Apply one step again and again: Newton's method, an escape-time count, a map's orbit, a recurrence. | Use `iterate` to apply a function repeatedly. This plot uses it to draw the Mandelbrot set. |
| A function is a way of naming an idea, never a price paid in speed.                                 | Calling a function costs no more than writing its body out.                                 |
| It stands still and breathes.                                                                       | It stays in place while its height rises and falls.                                         |

**Every figure and section earns its place.** It shows something the
reader could not do or see before it. A figure that repeats the point of
another, on this page or a different one, is cut. Do not teach by
breaking things: a lesson never asks the reader to cause an error. A
message under a cell explains itself where it appears; the guide does
not list them.

**A figure shows one thing.** It has the fewest cells that show it, and
every cell is part of that one picture. A slider drives the idea, not one
of several unrelated shapes: a disk cut by a line whose slope you drag,
not a row of shapes of which one moves. To show several ways of writing
something, use a table or a code block. Set a display property only when
the figure is about it or cannot be read without it.

### Tutorial

- [ ] Title starts "Your first" ("Your first plot").
- [ ] The reader does; the page does not explain. Every step ends in
      something visible in the figure.
- [ ] One path: no "you could also", no options, no limits.
- [ ] Steps are numbered, and each fits on a screen with its figure.
- [ ] Each step says exactly what to type into the figure's editor, in a
      code span, and what the reader will then see.
- [ ] Ends with what they made and three links: a how-to, the gallery,
      a concept page.

```markdown
Draw a curve and change it. Nothing to read first.

1. The figure draws `y = sin(x)`. In its editor, change it to
   `y = sin(2 * x)`. The wave is twice as tight.

   <figure>

2. Add a cell `y = cos(x)`. A second curve appears beside the first.

You made a plot of two curves. Next: [Style a drawing](…), the
[gallery](/examples), [A plot is a program](…).
```

### How-to

- [ ] Title: the goal, imperative ("Leave part of a drawing out"), never
      "How to …", "The …", "A …" or "…ing".
- [ ] Opens by saying what the reader will do, then shows the result (a
      figure of the finished thing).
- [ ] One task per `##` section, usable alone: readers land on it from a
      search or a link. Every section has a figure or a code block.
- [ ] The shortest thing that works first, then the variations.
- [ ] A reason is one sentence and a link to the concept page.
- [ ] A `> **Limit**` callout where the reader will hit one, saying what
      to write instead.
- [ ] Ends with "Reference": a link for every key and function it used.

```markdown
You can let a reader drag a point to change the values it is computed from.
<figure: the finished thing>

## Drag a point

Write a point that reads sliders, such as `(a, b)`. <figure> Dragging it
moves `a` and `b`, and every cell that reads them follows.

## Keep a point fixed

…

> **Limit** A point that reads no slider cannot be dragged; give it one.

Reference: [`slider`](…), [`display.point-draggable`](…).
```

### Explanation

- [ ] Title: the idea, as a noun phrase or a claim ("Problems are data").
- [ ] Opens with the answer, stated plainly.
- [ ] Discusses the model, what follows from it and where it ends. It
      compares with an alternative only where a reader would expect the
      alternative.
- [ ] Figures show the idea, not a procedure. No numbered steps.
- [ ] Ends with the how-tos that use the idea and its reference entries.

```markdown
Versiera computes with complex numbers, and draws a curve only where its
value is real. <figure: the idea> `y = sqrt(x)` stops at 0 because …

Used by: [Draw a piecewise function](…). Reference: [`sqrt`](…).
```

### Reference

- [ ] Title: the name of the thing ("Editor keys").
- [ ] Structure follows the thing described (the grammar, the
      definition's keys, the API's members), not the order of learning.
- [ ] Opens on an overview table: every entry, one line each (at most
      120 characters), linking to its entry.
- [ ] Every entry has the same parts in the same order: name, form, type,
      default, one-line description, one minimal sample, limits, "see
      also". What is longer goes in the entry's detail.
- [ ] States; does not teach, argue or tell stories. Explanation is a
      link.
- [ ] A fact is one entry that lists where it applies, not a row per
      place: state the rule, show it with two or three samples, and leave
      every other combination to the tests.

```markdown
| Key               | What it does |
| ----------------- | ------------ |
| [`Ctrl-Enter`](…) | Run the cell |

## `Ctrl-Enter`

Form: … · Default: … · Runs the cell under the cursor.
Sample: … · Limits: … · See also: …
```

### For every page

- **Opening.** One or two sentences that say what the reader will be able
  to do or understand. Name a page to read first only when this one makes
  no sense without it.
- **No list of the page's sections.** The site builds "On this page" from
  the headings.
- **Figures.** Introduce each one (what to look at or change) and discuss
  it after (what happened and why); never two figures with nothing
  between them, never "here is a plot". The fewest cells that make the
  point. Open on the cells, also when the point is a key of the
  definition (`display`, `view`, `slider`): a cell's style panel shows
  its `display`, and **JSON** is a click away. Open on the JSON
  (`show=json`) only when the point is the JSON text itself, such as a
  definition to paste into a page. Default `size`; `size=large` only where detail needs it
  (a domain coloring, a phase portrait). A figure that differs from its
  neighbor by one argument is cut or becomes a slider.
- **Show the button.** Where the prose has the reader change a style, hide
  a drawing, make a slider or use any other control of the editor, say
  where it is and put its icon beside its name: "click the cell's style
  button :icon-style:, open **Drawing**, and untick **Draggable**". Never
  only "set `point-draggable`": the reader cannot guess that it is in the
  style panel. Name the panel's card and row as they read on screen. A key
  that has no button (`editable`) says so and sends the reader to **JSON**.
- **Words.** `docs/glossary.md` fixes words
  with two senses. Spelling is American throughout ("color", "center",
  "behavior", "-ize"). "You" is the reader in tutorials and how-tos.
- **No ADR or ticket numbers** in reader copy ("D39", "(ADR D18)",
  "ticket 0248"). A limit says what does not work yet and what to write
  instead.
- **Length.** A tutorial or a how-to: at most 1,200 words of prose and 8
  figures; an explanation: 1,500 words and 6 figures. A page over budget
  is two pages.
- **Leads on.** A page ends with where to go next: its reference
  entries, the concept behind it, the next page of its kind. Under
  that, the site adds "Seen in": the gallery examples whose `see` names
  the page (`../examples/README.md`). Write no list of examples by hand.
- **Moving a figure** keeps its `id`, so its `cases.json` entries move
  with it. A figure that is cut is deleted with its entries; if it
  pinned a behavior, that behavior becomes a variant in a test sheet's
  tile. A move
  never drops a feature's only figure.

### What the test checks

`npm test --workspace=packages/docs` runs the guide lint over every page
and reports `guide/<file>:<line>: <rule>: <detail>`:

| Rule               | Fails when                                                                                                                                                             |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `citation`         | prose (outside fences, code spans and HTML comments) has `ADR D<n>`, `(D<n>`, `D<n> §`, `D<n> G<n>`, `ticket <n>` or `#<n>`                                            |
| `adjacent-figures` | two figures have only blank lines between them                                                                                                                         |
| `title`            | a how-to's title starts "How", "A " or "The ", or its first word ends in "ing"; a tutorial's does not start "Your first"                                               |
| `empty-section`    | a `##` section of a how-to or a tutorial has no figure and no code block                                                                                               |
| `words`, `figures` | the page is over its kind's budget (reference pages have none)                                                                                                         |
| `link`             | an internal link (`/guide/<slug>`, `/examples/<slug>`, `/language`, …) opens no page, or its `?s=<id>` names no section                                                |
| `icon`             | a paragraph names the style button or panel, the slider, checkbox or folder button, or **Plot settings** without its icon, or writes an `:icon-…:` that does not exist |

A section id on a guide page is its `##` or `###` heading in lower case,
with each run of other characters as one `-`. The same `citation` check
runs over the reference pages' markdown (`reference/`, fenced code
exempt) and the strings of their sources (`language.ts`, `definition.ts`,
`functions.ts`, `libraries.ts`; comments are exempt).
A page or a reference section that breaks a rule today is in the test's
allowlist with the ticket that fixes it. Fixing it fails the test until
the entry is deleted, so an allowlist only shrinks; never add to it.
