# The reference pages

The words of the docs site's references, in markdown (ticket 2747). Each page's
loader in `src/pages/` reads its file into the entries the page draws and the
docs test checks: `definition.md` is `/definition` (`loadDefinitionReference`),
`api.md` is `/api` (`loadApiReference`), and `language.md` with the files in
`language/` is `/language` (`loadLanguageReference`, ticket 2789).

A page is a `# title`, a lede paragraph and an optional sample, then its
entries. An entry is a heading whose text is its name in backticks, then, each
optional but the summary, in this order:

````md
### `view.x-range`

- **Type:** [min, max]
- **Default:** fitted

```ts signature
plot.set(definition: unknown): void
```

One sentence, at most 120 characters: the summary.

```json
{ "view": { "x-range": [-4, 4] }, "cells": [{ "value": "y = sin(x)" }] }
```

The detail: any markdown, as long as it needs.

See also: [The editor](/guide/editor), [`setStyle`](/api?s=setstyle).
````

- **`/definition`.** A `##` entry is a top-level key and starts a section; the
  `###` entries after it are its keys. Every entry gives its Type and Default,
  and a complete definition as its `json` sample, which the docs test parses.
- **`/api`.** A `## Title {#plot}` heading opens a group (`#plot`, `#exports`,
  `#types`). An entry's heading names its id and what it documents in braces:
  `{#create member=create static}` (a `Plot` member: `static`, `getter`), or
  `{#themes exports=THEMES,themeStyle}` (exports of `@versiera/plot`). The test
  checks that every member exists and every export has an entry.

Links to the site are paths, `/guide/editor` or `/api?s=setstyle`; the site
adds its base. Reader copy cites no ADR or ticket.

## The language reference

`language.md` is the overview: its `# title`, its lede, and the numbered list of
sections in order, `1. [Definitions and equations](/language/statements)`. Each
section is a file of that name in `language/`, which is one page; a file the
list does not name, or a title that differs from the list's, is an error.

A section is a `# title` and a one-line summary, then any prose, then its
entries. An entry is, in this order, each optional after the rule:

````md
## Definition {#define}

- **Form:** `a := e`
- **In short:** name a value

`a := e` defines the name `a`, which any other cell can use. (The rule: one paragraph.)

The detail: any markdown, as long as it needs.

```samples
source: y = a * f(x)
with: a := 2
reads as: y = a * f(x)
status: draws
note: Uses a definition from another cell.

source: a := b := 2
status: error
error: a cell makes one definition
```

```samples hidden
source: a := 3
reads as: a := 3
status: defines
```

Limits:

- What does not run yet, and what to write instead ([Limits today](/language/limits?s=limit-some-id))

See also: [Functions and constants](/functions) · [Draw a piecewise function](/guide/piecewise)
````

- **Samples.** One per paragraph, a line per key: `source` (the cell as
  typed), `with` (another cell of the plot, as many as needed), `reads as`
  (the parser's normalized form), `status` (`draws`, `defines`, `not-drawn`
  or `error`), `error` (a substring of the message), `note` (one line). The
  docs test parses and plans every one, and `hidden` ones are checked and
  not shown.
- **A limit** that is a row of "Limits today" ends with that link; the row's
  id is the engine's `LIMITS` key.
- **A live plot** ends a section: a `json live` block holding
  `{ "title", "definition" }`.
- `<!-- the system names, from math -->` is where the `@` names table goes;
  the loader prints it from math's list.
