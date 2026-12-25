# Test fixtures

Definitions that another test reads by slug: the pick test
(`npm run test:pick`), a perf scenario (`test/images/perf-scenarios.json`),
the headless equivalence tests (`test/recorded/`), or the corpus test's
check that a definition with `expectError` fails (ADR D23 amendment A2,
G1). The gallery in [`../examples/`](../examples/README.md) is for ideas
worth looking at; this directory is for definitions a test needs as
files.

**A fixture is not how a behavior is pinned in pixels.** How the plot
draws (lines, marks, fields, text, collections, sliders) is pinned by the
plot's test sheets: dense labeled grids of tiles, one picture each
([`packages/plot/test/sheets/`](../../plot/test/sheets/README.md), D23
A4). A behavior to pin is a variant in an existing tile there (T2), not a
fixture here. No fixture has a baseline, and none is added for a feature.

## Format

Exactly the example format: one markdown file per definition, with
frontmatter, prose and one fenced `json` block, loaded by the same
[`src/examples/load.ts`](../src/examples/load.ts). See
[`../examples/README.md`](../examples/README.md#format). Say in the
prose what the fixture is for, so whoever breaks it knows what they broke.

## How a fixture differs from an example

- **Listed with its reader.** `fixtures` in `test/images/cases.json`
  names every fixture with the test that reads it; the image-cases test
  fails on one it does not list. A fixture no test reads is deleted.
- **One namespace of slugs** (G2). A fixture's file name is its slug,
  unique across `examples/`, the guide's figure ids and `fixtures/` (the
  corpus test checks).
  `/examples/<slug>` opens it in the example page, with a note that it
  is a test fixture; the gallery does not list it.
- **Tested the same** (G3). Every docs test reads all three homes
  through [`test/corpus-files.ts`](../test/corpus-files.ts): the headless
  corpus test, the equivalence tests, the LaTeX and markdown checks, and
  the smoke run (`npm run test:smoke`, at merge), which draws every
  fixture and compares no picture.
- **No thumbnail.** Thumbnails are for the gallery only (ticket 0571).
- **Not reading material** (G6). The functions page's "Used in" lists
  gallery examples, not fixtures; the gallery should not link one.
- **Free to change** (G7). Rewrite or delete a fixture whenever what it
  is for is better done another way.

Moving a file between `examples/` and `fixtures/` with `git mv` keeps
its slug. An example moved to fixtures loses its thumbnails
(`npm run thumbnails` deletes them) and gets a line in `fixtures`.

`README.md` itself is not a fixture; the loaders skip it.
