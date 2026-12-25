# Test sheets

The plot's pixel tests (D23 amendment A4, T1–T7). A sheet covers one
area of rendering (lines, marks, fields, …) and is **one picture**: a
grid of small plots, each under its caption, compared tile by tile with
`images/<name>.png`. A failure names the tile and says what it pins.

The sheets are most of the pixel suite; the rest is a dozen gallery
examples kept whole as integration cases (`packages/docs/test/images/`).
`npm run test:images` runs both, and while working
`npm run test:images -- --changed` runs what a change can move. A
behavior to pin is a variant in an existing tile (T2); a new tile when
none fits; a new sheet only for a new renderer or area. The sheets and
their tiles have a budget, a little above today's count (14 sheets, 16
tiles a sheet, 150 in all), that `packages/docs/test/image-cases.test.ts`
enforces (T3): past it, consolidate before adding.

## Curating

Sheets are living material, maintained rather than appended to. When you
touch an area, leave its sheet no bigger than it needs to be: fold your
variant into the closest tile, merge near-duplicate tiles, and delete what
no longer pins anything. A pull request that adds a tile or a sheet says
in its description why no existing tile could take the variant.

Some tiles pin a regression that was hard to find and is not obvious from
the picture. Such a tile carries `"guard": "<ticket>"`, the ticket that
fixed it, and its `pins` says what broke. `guards.json` lists every guard
with a sentence of what it protects, and `sheet.test.ts` checks that each
is on exactly one tile. A guarded tile may be moved, merged into another
or reworded freely; dropping its guard means removing it from
`guards.json`, which is the owner's call. Guard only such regressions,
not ordinary feature coverage, and where you can, check that the tile
fails with the fix reverted.

```bash
npm run test:sheets -- lines        # the sheets whose name contains a word
npm run test:sheets -- --changed    # the sheets covering files changed against main
npm run test:sheets -- --update lines   # rewrite the baseline after an intended change
npm run test:sheets -- --phases lines   # where the time went
npm run test:sheets -- --serve lines    # look at it in a browser
```

It needs `npm run build:libs` once (for `@versiera/core`, the standard
library and `@versiera/tex`) and `npx playwright install chromium` once
per machine. The plot itself is bundled from `src/`, so a change to the
plot needs no rebuild. Failures write
`test-output/sheets/<name>.actual.png` and `<name>.diff.png`, with the
failed tiles framed in red. Look at them.

## Format

`<name>.json` in this directory; `sheet.ts` is the reference.

```json
{
  "title": "Lines",
  "about": "What the sheet pins, in a sentence or two.",
  "covers": ["packages/plot/src/render/webgpu/data-lines.ts", "packages/core/src/evaluator/"],
  "theme": "dark",
  "tiles": [
    {
      "caption": "Dash patterns",
      "pins": "line-dash keywords and lists; the pattern runs on along a curve.",
      "definition": { "view": { … }, "cells": [ … ] }
    },
    {
      "caption": "omit edges; r → 2.2",
      "pins": "…; moving r re-clips on the CPU and builds nothing.",
      "moves": { "r": 2.2 },
      "definition": { … }
    }
  ]
}
```

- `covers`: source files, or directories ending in `/`, from the
  repository root. `--changed` runs the sheet when one of them, the
  sheet itself or its baseline changed (T7); a change to the harness
  runs every sheet. List what the sheet would catch a change to, no
  more: a sheet that covers everything runs on every change.
- `theme`: `dark` (the default), `light`, or `both` for a sheet that
  tests theming, drawn twice, `<name>.png` and `<name>.light.png` (T5).
- `columns` (3) and `size` (`[400, 300]`, CSS pixels) set the grid.
- A tile's `definition` is an ordinary definition (`#/definition` on the
  docs site): paste it into the editor to work on it. Every tile has
  the extended math library and a TeX typesetter, as the docs site does, so
  `besselj0(x)` and `tex(…)` draw; KaTeX loads on a sheet's first
  formula only.
- `moves`: values to set after the first paint, as a drag would, in
  `steps` (2) steps. The moves must build no shader module or pipeline
  (`maxCreates`, default 0), and the sheet's picture shows the final
  state (T4). A tile has no other picture of its own.
- `pointer`: `[x, y]`, where the mouse rests last, for a `readout`.
- `maxDiffPixels` (20) loosens one tile; prefer fixing the tile.
- `guard: "2432"` marks a hard-earned regression the tile pins (see
  Curating); `pins` then says what broke.
- `select: { "cell": "<id>", "member": 1 }` selects a drawing after the
  moves, as a host's `plot.select` does, for display expressions that
  read `selected`; it counts against `maxCreates` with the moves.
- `halo: true`, with `select`, gives the plot a `selectionHalo`, as the
  editor does.
- `dpr: 2` draws the tile at device pixel ratio 2, in a page of its own:
  its plot is half the tile's size in CSS pixels, so its canvas fills the
  tile pixel for pixel (`axes.json` and `shaders.json` have one each).
- `pick: true` on the sheet builds every renderer's pick variant by
  picking each tile once (ticket 2312), so an invalid one is a console
  error. Off by default; it costs about a fifth of the sheet's time.
  `lines.json` turns it on, as the line fixtures it replaced were picked.

## Writing a sheet

`lines.json` is the model. A good tile:

- **Is dense.** It draws one family of configurations side by side
  (every width, every dash pattern, every way of writing a line), not
  one thing. A test that draws one thing is not written (T1). A new
  feature adds a variant to a tile, or a tile to a sheet (T2).
- **Labels every configuration in the plot**, with `text(…)` cells next
  to what they name (`"12 px"`, `"dashed, 5 px"`, `"k = 5 undefined"`), so
  a diff shows at a glance which one moved. The labels are drawn by the
  plot and compared like everything else; the caption above the tile is
  page text, not compared, so it says the theme of the tile and the
  moves (`"Breaks; a → −0.5"`).
- **Says what it pins** in `pins`: the rule a reader needs when the tile
  fails ("a line stops where its value is undefined…"). The failure
  prints it.
- **Strips what it does not test.** `lines.json` turns the grid, axes,
  ticks and tick labels off (`"style"`) so the lines are the picture,
  and gives each configuration its own band of the view so nothing
  overlaps a label.
- **Moves a slider** when the behavior is that a value changes without
  a rebuild: one tile with `moves` both checks that and shows the moved
  state.
- **Stays inside the tile.** A label that runs off the plot's edge is
  cut; shorten it.

Keep a sheet to about a dozen tiles (16 at most). Tiles of one sheet draw in one page
on one shared GPU device, which hands back the shader or pipeline it
already compiled for another tile (`initSharedDevice` in `shared-device.ts`): most of
a plot's time on SwiftShader is compiling shaders that every plot
shares, so a tile costs a fraction of a standalone plot. For the same
reason a tile whose shader is meant to fail to compile does not belong
in a sheet: give it a guide figure or fixture with `expectError`, which
the smoke run draws in a page of its own.

Fields cost more than lines: each field cell compiles a module of its own
unless another cell's is identical. Numbers the renderer holds (spacings,
widths, opacities, a written color range) are uniforms, so bands of one
field that differ only in those share a module. An `omit` condition is
the module's text, its numbers included, so bands with different `omit`s
do not. A fitted range (`normalize(value)`, `centered(value)`, and the
scalar field's default fill) adds a range pass, one more module per field,
about 1.5 s on SwiftShader; identical fitted cells share both (ticket
2455). In a tile of bands that is not about fitting, a fixed range
(`normalize(value, -1, 1)`) is the cheaper choice. `--phases` says when
each tile went idle and how many shader modules and pipelines the sheet
compiled.
