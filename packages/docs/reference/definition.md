# The definition format

A definition is the JSON a plot is drawn from: every key is optional, and a
problem in one is reported, never thrown. The class that shows one is the
[`Plot` API](/api).

```json
{ "view": { "x-range": [-4, 4] }, "cells": [{ "value": "y = sin(x)" }] }
```

## `view`

- **Type:** object
- **Default:** fitted to the data

The window the plot opens with and returns to on reset, and the names of its axes.

```json
{ "view": { "x-range": [-2, 2] }, "cells": [{ "value": "y = sin(x)" }] }
```

After that the viewer owns the live view: pan and zoom change it,
`plot.getView()` reads it, and a `set` with an unchanged `view` keeps it. A
direction with no range is fitted to the data. With an `aspect` and neither
range, the data are fitted and one side widened to the aspect; with an `aspect`
and one range, the other follows from them. A bounded implicit curve is fitted
too, where it lies within 1000 of 0 or a little more. An unbounded one is not,
and leaves the default, 2 wide about 0. Near a pole a curve's values do not
count. Data more than 1e300 apart are not fitted, and a `warning` says so.

A range is fitted when the definition is set and again when a slider, a drag or
a resize changes what is drawn. It does not follow `@time`: an animated
drawing moves in the view it was last fitted in, and can leave it, so give an
animated plot its ranges. A color range that is fitted to the values, such as
`normalize(v)`, holds in the same way while only the clock runs.

A range end or `aspect` is a number or an expression of constants, such as
`"-pi"`. One that does not fold to a real number is a `schema` error, and its
range takes its default (an `aspect` is left free). A view value cannot read a
slider or another cell. Reading the plot's own values (`@width`, `@height`,
`@pixelRatio`, `@time`) is meaningful and not built yet: it is reported as
`not-supported` (see "Limits today" in the [language reference](/language)).

The view was once a center and two widths; those keys are unknown keys now, and
their diagnostic names the range that replaced them.

A view goes as far as a number's 16 digits do. The narrowest range is 1e-12 of
its distance from 0 (1e-300 at 0 itself), and the widest is 1e300. A gesture
stops there, and an `info` diagnostic says so until the view moves off the
limit. A written range past a limit is a `schema` error, and the nearest range
within it is shown.

A view key from an earlier version (`xRange`, `yRange`) is a `schema` error that names
its replacement, and is not applied.

See also: [`getView`](/api?s=getview).

### `view.x-range`

- **Type:** [min, max]
- **Default:** fitted (`[-1, 1]` before any data)

The horizontal range in data units, with min < max; an entry may be an expression, such as `"pi"`.

```json
{
  "view": { "x-range": ["-pi", "pi"] },
  "cells": [{ "value": "y = sin(x)" }]
}
```

Named for the direction, not the axis: with `axes: ["t", "y"]` it is still
`x-range`. With `aspect`, it is a minimum to show.

### `view.y-range`

- **Type:** [min, max]
- **Default:** fitted, or from `x-range` and the canvas shape, centered on 0

The vertical range in data units, as `x-range`.

```json
{ "view": { "y-range": [-1.5, 1.5] }, "cells": [{ "value": "y = sin(x)" }] }
```

### `view.aspect`

- **Type:** number or expression string
- **Default:** free

Pixels per vertical unit over pixels per horizontal unit: `1` makes the data units square.

```json
{
  "view": { "x-range": [-2, 2], "y-range": [-1, 1], "aspect": 1 },
  "cells": [{ "value": "y = sin(x)" }]
}
```

With `aspect` the ranges are a minimum to show: the plot fits the canvas by
widening whichever range is too tight, about its center, and neither range
shrinks. With one range given, the other follows from the canvas shape, centered
on 0. It must be above 0, and may be an expression of constants, such as
`"sqrt(3)"`. While it is set, a gesture in an axis band scales both axes, so the
scales stay equal (see [`interactions`](/definition?s=interactions)).

### `view.axes`

- **Type:** [string, string]
- **Default:** `["x", "y"]`

The axis names, horizontal first: the free variables a cell may use, and the axis labels.

```json
{ "view": { "axes": ["t", "u"] }, "cells": [{ "value": "u = cos(t)" }] }
```

Any other name must be defined by a cell or a library, or the cell reports a
`resolve` error. Written, the names are also drawn as axis labels: `t →` below
the right end of the horizontal axis and `↑ u` above the vertical one.
The style keys `axis-label-x`, `axis-label-y` and
`axis-label-visible` set other text or hide them; with `axes` left out, no
labels are drawn. One cell can have its own names with `display.axes`.

See also: [Display properties](/display).

### `view.complex`

- **Type:** string or null
- **Default:** `"z"`

The complex variable, standing for `x + i*y` in the axis names; `null` removes it.

```json
{ "view": { "complex": "w" }, "cells": [{ "value": "w ** 2" }] }
```

A cell that defines the same name takes precedence, with an `info` note.

See also: [Drawn where real](/language/numbers?s=real-where-real).

### `view.time-range`

- **Type:** [min, max]
- **Default:** none

The stretch of `@time` the plot is about, in seconds: two numbers with min < max.

```json
{
  "view": { "time-range": [-2, 2] },
  "cells": [{ "value": "y = sin(x - @time)" }]
}
```

The start may be below 0. The clock starts at min, and moves there when a new definition gives
another min. A time bar shows this stretch and edits both ends, and `time-loop` repeats it.
Without `time-loop` it limits nothing: the clock runs on past max.

### `view.time-loop`

- **Type:** boolean
- **Default:** `false`

Whether the clock starts again from the start of `time-range` when it reaches its end.

```json
{
  "view": { "time-range": [0, 4], "time-loop": true },
  "cells": [{ "value": "(3 * sin(2 * pi * @time / 4), 0)" }]
}
```

Without a `time-range` the stretch is `[0, 10]`. Setting `currentTime` past the end is not wrapped
until the clock next moves.

See also: [`currentTime`](/api?s=currenttime).

## `cells`

- **Type:** array of cells and folders
- **Default:** `[]`

The cells, in order: statements, notes and shaders, and folders of them. The first is drawn in front.

```json
{ "cells": [{ "value": "y = sin(x)" }, { "text": "A sine wave." }] }
```

A cell is one of three kinds, told apart by its key, and has exactly one of
them: a statement (`value`) in the expression language, a note (`text`) in
markdown, or a shader (`shader`) in WGSL. A slider is a key of a statement, not
a kind. There is no cell `type`: what a cell draws is inferred from its value,
and `plot.describe(id)` says what and why. A cell with `type` is a `schema`
error that points at `display.type`.

An entry with the key `folder` is not a cell but a folder of them
([`cells[].folder`](#cells-folder)). The plot reads its cells as if they were
written in its place, so everything here, the order included, is about that flat
list.

The order is also the stacking: the first cell is drawn on top and the last at
the back, so to put a drawing in front, move it earlier. Grid lines stay under
every cell, and the frame and tick labels over them.

A cell may read the host values: `@time` (seconds the plot has been animating),
`@width` and `@height` (the plot area in CSS pixels), `@pixelRatio`
(device pixels per CSS pixel: the screen's, or less in a plot too large for the
GPU to draw at that, which an `info` diagnostic says),
`@pointer` (the point under the pointer), `@pointerOver`, `@pressed`, and
`@colorScheme`, `'light'` or `'dark'`. A plot whose cells read `@time`
redraws on every animation frame, and one that reads the pointer when it moves.
Any other plot draws only when something changes. No cell can define a name that
starts with `@`.

See also: [The expression language](/language), [`describe`](/api?s=describe).

### `cells[].value`

- **Type:** string
- **Default:** required for a statement

A statement in the expression language: what the cell draws or defines.

```json
{ "cells": [{ "value": "k := 3" }, { "value": "y = sin(k * x)" }] }
```

A definition (`k := 3`, `f(t) := t^2`) draws nothing. An empty value (`""`, or
only spaces) is a cell waiting for input: it draws, defines and reports nothing,
and `describe` says "empty cell". A line break (`\n` in JSON) and indentation mean
no more than a space, so a long statement can be written over several lines. Only a string has to stay on one.

See also: [The expression language](/language).

### `cells[].text`

- **Type:** string
- **Default:** required for a note

A note: markdown prose beside the cells, never parsed, planned or drawn.

```json
{ "cells": [{ "text": "Try changing k." }, { "value": "y = sin(x)" }] }
```

A note has only `text` and an optional `id`.

### `cells[].shader`

- **Type:** string
- **Default:** required for a shader

A shader cell: WGSL that colors each pixel of the plot area, drawn behind the cells before it.

```json
{
  "cells": [
    { "value": "k := 4", "slider": { "min": 1, "max": 12 } },
    {
      "shader": "fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f {\n  let a = 0.5 + 0.5 * cos(u.k * p.x);\n  return vec4f(0.1, 0.3, 0.8, 1.0) * (0.3 * a);\n}"
    },
    { "value": "y = sin(x)" }
  ]
}
```

The WGSL declares `fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f`, with any
helper functions beside it; a text without it is a `schema` error and draws
nothing. `fragCoord` is the pixel's position in the plot area in device pixels,
from its bottom left corner, as in Shadertoy, so `fragCoord / view.resolution` runs
from 0 to 1 across it. `p` is the same pixel in data space; `view.min`, `view.max`,
`view.resolution`, `view.dataToClip` and `view.clipToData` give the geometry;
and `u.<name>` reads any name a statement could: a slider, a definition, `pi`,
or a host value (`u.time` in seconds, `u.width` and `u.height` of the plot area
in CSS pixels, `u.pixelRatio`, `u.pointer`, `u.pointerOver`, `u.pressed`). A
point such as `u.pointer` is a `vec2f`. A shader that reads `u.time` redraws on every
frame. It returns premultiplied RGBA.

A shader cell defines no name. Its keys are `shader`, `display` (`opacity`,
`visible`) and an optional `id`. A newline in the WGSL is `\n` in JSON. A host
can turn shader cells off (`Plot.create`'s `shaders` option).

See also: [`PlotCreateOptions`](/api?s=plotcreateoptions).

### `cells[].folder`

- **Type:** string
- **Default:** required for a folder

Makes the entry a folder: a title over some of the cells, which keeps a long list tidy.

```json
{
  "cells": [
    { "value": "y = sin(x)" },
    {
      "folder": "Labels",
      "collapsed": true,
      "cells": [{ "value": "text('peak', (pi / 2, 1))" }, { "value": "text('zero', (0, 0))" }]
    }
  ]
}
```

The title may be empty. A folder has only `folder`, `cells`, `collapsed`,
`visible` and an optional `id`, and it holds no folder. Unless it is hidden with
`visible`, it changes how the list is written and shown and nothing about the plot: its cells define and read names, stack and get
their ids as if they were written in its place. So it is not a scope, it takes no
`display`, and putting cells in one or taking them out rebuilds nothing.

A folder is not a cell: `plot.cellIds()` does not list it and nothing addresses
it. A written `id` is kept and must differ from every other cell's and folder's.
`snapshot()` returns folders as written, and a diagnostic's `path` goes into
them: `['cells', 1, 'cells', 0, 'value']`. A key a folder does not have, a value
of the wrong type or a folder in a folder is a `schema` error at that place, and
the rest applies.

See also: [Put cells in a folder](/guide/editor?s=put-cells-in-a-folder).

### `cells[].cells`

- **Type:** array of cells
- **Default:** `[]`

The cells a folder holds, in order: statements, notes and shaders.

```json
{ "cells": [{ "folder": "Curves", "cells": [{ "value": "y = sin(x)" }] }] }
```

### `cells[].collapsed`

- **Type:** boolean
- **Default:** `false`

Whether an editor shows a folder closed, as its title alone.

```json
{
  "cells": [
    {
      "folder": "Curves",
      "collapsed": true,
      "cells": [{ "value": "y = sin(x)" }]
    }
  ]
}
```

The plot does not read it: the cells of a closed folder are drawn.

### `cells[].visible`

- **Type:** boolean
- **Default:** `true`

On a folder, `false` hides every drawing in it.

```json
{
  "cells": [
    {
      "folder": "Curves",
      "visible": false,
      "cells": [{ "value": "y = sin(x)" }]
    }
  ]
}
```

It overrides the cells' own [`visible`](/display?s=visible) and does not change
it: shown again, a folder has the drawings it had, and one hidden by itself is
still hidden. The cells still define names and compute their values. It is
`true` or `false`; a condition belongs on a cell.

### `cells[].id`

- **Type:** string
- **Default:** assigned: `cell-1`, `cell-2`, …

An optional handle for tools; a cell without one is assigned `cell-1`, `cell-2` and so on.

```json
{ "cells": [{ "id": "wave", "value": "y = sin(x)" }] }
```

Nothing in a definition refers to a cell by id: cells refer to the names they
define, and `setValue` takes the name an editable cell defines (`k`). Layer reuse,
`plot.describe(id)` and a diagnostic's `cellId` use the id, written or
assigned, never the position; a diagnostic's message does not quote it.

- A written id is kept as written and must be unique: a duplicate is reported
  at its second use and dropped.
- An assigned id is `cell-N`, numbered over the viewer's life, never reused
  and never one a written id takes.
- A cell keeps its assigned id across `set` while its text or its position is
  unchanged, so typing in a cell or reordering keeps its slider value.
- `snapshot()` leaves assigned ids out, and `plot.cellIds()` lists them.
  Headless code numbers cells the same way with `identifyCells`.

Write an id only where a program needs a handle that outlives the viewer.

See also: [`cellIds`](/api?s=cellids).

### `cells[].slider`

- **Type:** object
- **Default:** none

Makes the name a cell defines with a real literal (`k := 3`) a slider that `setValue` moves.

```json
{
  "cells": [{ "value": "k := 3", "slider": { "min": 0, "max": 10 } }, { "value": "y = sin(k * x)" }]
}
```

The literal is the slider's default. Without `slider` or `editable`, `k := 3`
is a constant and is folded into the cells that read it. A cell with `slider` is
editable unless it says `"editable": false`, which shows the slider inactive. In
the editor, the settings button :icon-style: at the right of a constant's row
writes this key: set **Type** to **Slider**.

See also: [`setValue`](/api?s=setvalue), [Use the editor](/guide/editor), [Animate a plot with time](/guide/animate).

### `cells[].slider.min`

- **Type:** number
- **Default:** `0` (`-1` for a zero default), or a tenth of the default with `"transform": "log"`

The lower end of the slider’s range.

```json
{ "cells": [{ "value": "k := 3", "slider": { "min": -5 } }] }
```

### `cells[].slider.max`

- **Type:** number
- **Default:** twice the default (`1` for a zero default), or ten times it with `"transform": "log"`

The upper end of the slider’s range, above `min`.

```json
{ "cells": [{ "value": "k := 3", "slider": { "max": 20 } }] }
```

### `cells[].slider.step`

- **Type:** positive number
- **Default:** continuous

The increment of an editor’s slider control.

```json
{ "cells": [{ "value": "k := 3", "slider": { "step": 0.5 } }] }
```

### `cells[].slider.transform`

- **Type:** string
- **Default:** none, a linear slider

The function an editor’s slider is even in, such as `"log"`.

```json
{
  "cells": [
    { "value": "k := 1", "slider": { "min": 0.01, "max": 100, "transform": "log" } },
    { "value": "y = x^2 / (k + x^2)" }
  ]
}
```

It is the name of a function of one number, such as `"log"` or `"sqrt"`, or an
expression in the slider's own name, such as `"k^3"`. It reads no other cell.
With `"log"`, equal travel multiplies the value by equal factors, for a value
that covers several powers of ten: the middle of 0.01 to 100 is 1. `min` and
`max` must then both be above zero, or both below, and without them the range
is a tenth of the default to ten times it.

It changes only where the slider's thumb sits. The value, the range and `step`
stay in the value’s own units, and `setValue` is not affected. Any other
function must be a real number and go one way, up or down, over the whole
range; otherwise the cell gets a warning and the slider is linear. A function
with no known inverse is inverted numerically.

See also: [`sliderScale`](/api?s=sliderscale).

### `cells[].checkbox`

- **Type:** `true`
- **Default:** none

Makes the name a cell defines as `true` or `false` (`on := false`) a checkbox that `setValue` sets.

```json
{
  "cells": [
    { "value": "on := false", "checkbox": true },
    { "value": "y = if(on, abs(sin(x)), sin(x))" }
  ]
}
```

The literal is the checkbox's default. The name is a boolean: read it as a
condition, `if(on, a, b)`, or in `visible` and `omit`. Ticking it rebuilds
nothing. In the editor, the settings button :icon-style: at the right of a
`true` or `false` constant's row writes this key: set **Type** to **Checkbox**. `"editable": true` makes the same checkbox. Without `checkbox` or
`editable`, `on := false` is a constant and is folded into the cells that read
it. A cell has `slider` or `checkbox`, not both.

See also: [`setValue`](/api?s=setvalue), [Use the editor](/guide/editor).

### `cells[].editable`

- **Type:** `true`, `false` or a condition
- **Default:** `true` with `slider` or `checkbox`; otherwise none

Lets the viewer rewrite the literal a cell defines (`P := (1, 2)`), so `setValue` sets it.

```json
{
  "cells": [
    { "value": "P := (1, 2)", "editable": true },
    { "value": "P" },
    {
      "value": "k := 3",
      "slider": { "min": 0, "max": 10 },
      "editable": "P[0] > 0"
    },
    { "value": "s := 'peak'", "editable": true },
    { "value": "text(s, P)" }
  ]
}
```

The cell's value is worked out from numbers alone and reads no other cell: a number (`a := 1.5`),
`true` or `false`, a complex number (`w := 2 + 3i`), a point or another
tuple (`P := (1, 2)`), a string (`s := 'peak'`), or a list or set of those
(`L := [(0, 0), (1, 2)]`).
It may use the library's constants and functions of real numbers, as in
`P := (cos(1), sin(1))`, and a list or a set may be written as a series,
`L := [(k, 0) : k in 1..5]`: each member is editable, and the cell keeps its
formula until one of them changes, when it reads as all of them written out.
A destructure, `(a, b) := (1, 2)`, makes each name editable: `a` is its
part of the tuple, and `(a, b)` names the whole tuple. Anything else marked
editable is an error at the cell, and the cell is read as written.

An editable value is never folded: the cells that read it follow it, and
changing it rebuilds nothing. It is held in the definition itself, so
`snapshot()` writes the current literal into the cell's `value`
(`P := (1.3, 2.4)`) and keeps `editable` as written. A list keeps its length.
In the editor, **Editable** in the cell's settings :icon-style: writes this key.

- `true`: the value is editable. A cell with `slider` or `checkbox` is
  editable without it.
- `false`: beside `slider` or `checkbox`, the control is shown inactive and
  no control or drag changes the value; `setValue` from the host still does.
  Without them, the cell is a constant, as it is with no `editable`.
- A condition, such as `"mode == 1"`: the value is live, and the controls are
  off while the condition is false. It may read sliders, editable values and the
  plot's own values, not the cell's axes. Switching it rebuilds nothing.

A drawn point that is an editable value, or a member of an editable list of
points, is a handle the pointer drags; the drag writes the value. A drawn point
computed from editable values (`(P + Q) / 2`) drags too, moving the values it
reads as little as it can to follow the pointer. A value whose controls are off
holds still. `display.point-draggable` and `display.point-drags` say which
points drag and what they move. A drag writes each number to the precision the
screen shows: where neighboring pixels are 1.002 and 1.003, it writes three
decimals, and zoomed in, more. A slider with a `step` keeps its step.

`plot.describe(id).editable` says what `setValue` takes, the control that edits
the value and whether it is on now. An editable number has a range and a slider
control only with `slider`; without one, a drag can move it anywhere.

See also: [`setValue`](/api?s=setvalue), [`describe`](/api?s=describe), [Use the editor](/guide/editor).

### `cells[].numbers`

- **Type:** `"complex"` or `"real"`
- **Default:** `"complex"`

The number system the cell computes in: `"complex"`, the default, or `"real"`.

```json
{ "cells": [{ "value": "y = sqrt(x)^2", "numbers": "real" }] }
```

By default every function gives its value over ℂ: `sqrt(-1)` is `i`, and
`y = sqrt(x)^2` is the whole line y = x. With `"real"` every operation
computes in ℝ, so a value outside a function's real domain is `NaN` and is not
drawn: `y = sqrt(x)^2` is drawn for x ≥ 0 only.

A real cell cannot use `i`, an imaginary literal, the view's complex variable
or a function with no real signature (each a `type` error); a complex
definition it reads counts where it is real. On a definition cell it holds
wherever the definition is used; on a drawing it covers the cell's text, any
function of yours inlined into it, and its display expressions. It has no effect
on a slider. Any other value is a `schema` error, and the cell computes over ℂ.
There is no plot-level default: the number system shows only on the cell that
asks for it.

See also: [Drawn where real](/language/numbers?s=real-where-real).

### `cells[].display`

- **Type:** object
- **Default:** `{}`

How the cell is drawn, over the plot-level `display`: see [Display properties](/display).

```json
{
  "cells": [
    {
      "value": "y = sin(x)",
      "display": { "line-color": "crimson", "line-width": 1 }
    }
  ]
}
```

See also: [Display properties](/display), [Style a cell](/guide/editor?s=style-a-cell).

## `interactions`

- **Type:** array of `"pan"`, `"zoom"`, `"reset"`
- **Default:** all three

The gestures the plot answers: any of `"pan"`, `"zoom"` and `"reset"`; `[]` makes a static figure.

```json
{ "interactions": ["pan", "zoom"], "cells": [{ "value": "y = sin(x)" }] }
```

- `pan`: drag to pan, with a mouse or one finger.
- `zoom`: the wheel zooms about the pointer, and a two-finger pinch zooms about
  its midpoint and pans with it.
- `reset`: a double-click returns to the definition's `view`.

The gutters below and left of the plot, where the tick labels are, are **axis
bands**: a drag there pans that axis only (part of `pan`), and a shift-drag, the
wheel or a pinch that starts there scales that axis only (part of `zoom`; right
or up zooms in). With `view.aspect` set, one-axis scaling is off so the scales
stay equal: a shift-drag in a band pans, and the wheel and a pinch zoom both.

A later `set` that omits the key keeps the gestures attached; to return to the
default, send `DEFAULT_INTERACTIONS`.

See also: [`DEFAULT_INTERACTIONS`](/api?s=default-interactions).

## `style`

- **Type:** object
- **Default:** `{}`: the default theme

Overrides of the plot’s style, one flat object: background, grid, axes, frame, ticks, labels and line colors.

```json
{
  "style": { "grid-minor-visible": true },
  "cells": [{ "value": "y = sin(x)" }]
}
```

A later `set` that omits the key keeps the style; `{}` clears it. Every
property, and how overrides combine, is under
[the plot's style](/display?s=style). A style color may be
an expression of constants and the host value `@colorScheme`, `'light'` or
`'dark'`, as a cell's color may:
`"background": "if(@colorScheme == 'dark', '#16181d', 'white')"`.

A plot that writes none draws the `default` theme, which follows the page's
light or dark. The built-in themes, `default`, `topology`, `calculus`,
`geometry` and `fourier`, are sets of these values, listed with their colors
under [Themes](/display?s=themes); the editor's Plot
settings writes a theme's values here, where each can be changed.

See also: [`setStyle`](/api?s=setstyle), [`setColorScheme`](/api?s=setcolorscheme).

## `display`

- **Type:** object
- **Default:** `{}`

Defaults for every drawing of a property’s type, under its own settings: `line-width` for every line.

```json
{ "display": { "line-width": 3 }, "cells": [{ "value": "y = sin(x)" }] }
```

A property here means exactly that property written on every cell that does not
set it; a cell's own `display` wins over it. A number or a color may be an
expression: one of constants (`"sqrt(2)"`) is folded when the definition is
set, and any other is read on each cell, with whatever that cell could read: a
slider, a definition, the curve's variable, `@value`. `"line-opacity": "a"`
fades every line with the slider `a`. Where it cannot apply to a cell (it
reads a name the cell does not have), that cell takes the default, and the plot
reports one `warning` at `["display", name]` that names the property and how
many cells it missed. `type` and `axes` are per cell and are an error here.
Every property, and how its value is read, is on
[Display properties](/display).

See also: [Display properties](/display), [Style a cell](/guide/editor?s=style-a-cell).

## `version`

- **Type:** whole number from 1
- **Default:** the current format

The format the definition was written in, so a saved plot still opens after the format changes.

```json
{ "version": 3, "cells": [{ "value": "y = sin(x)" }] }
```

The current format is [`DEFINITION_VERSION`](/api?s=definition-version). It
goes up only when a change would make an older definition mean something else
or stop working, and each step comes with a migration: `set` brings a
definition written in an older format up to date and reports each change it
made as an `info` diagnostic. `snapshot()` always writes the current version,
so a definition you store says which format it is in.

Leave it out of a definition you write by hand: it is then read as the current
format. A version newer than the library reads, or one that is not a whole
number, is a `schema` error, and the rest is read as the current format.

See also: [`snapshot`](/api?s=snapshot), [`DEFINITION_VERSION`](/api?s=definition-version).
