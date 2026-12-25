---
title: Draw points, lines, shapes, labels and fields
kind: how-to
topic: drawing
label: What you can draw
summary: See every kind of thing a cell draws, what to write for each one, and which display properties style it
order: 5
---

A cell draws what its value is. A pair of numbers is a point, an equation is a curve, and
`circle(c, r)` is a circle. Nothing in the cell names its kind.

Points, lines and areas can each be made in three ways. The last two columns all make the
same circle:

|            | From points you give               | Where something is true | As a parameter runs                                      |
| ---------- | ---------------------------------- | ----------------------- | -------------------------------------------------------- |
| **Points** | `(1, 2)`, `[(0, 0), (1, 1)]`       |                         | `{ (cos(t), sin(t)) : t in 0..6 }`                       |
| **Lines**  | `line(p, q, …)`, `segment(p, q)`   | `x^2 + y^2 = 1`         | `{ (cos(t), sin(t)) : 0 <= t <= 2*pi }`                  |
| **Areas**  | `polygon(p, q, …)`, `circle(c, r)` | `x^2 + y^2 < 1`         | `{ (s*cos(t), s*sin(t)) : 0 <= t <= 2*pi, 0 <= s <= 1 }` |

An equation is a line, and an inequality is a filled region. A parameter that takes steps gives
points, one that runs over an interval gives a line, and two intervals give a region.

The rest are **labels**, `text(s, p)` and `tex(s, p)`, and **fields**, a value at every place in
the plot, such as `sin(x) * cos(y)` or `z^2 - 1`.

Display properties go by what is drawn, however it was made. Every line has `line-width` and
`line-color`, and every point `point-size`. The other names start with `circle-`, `polygon-`,
`region-`, `text-`, `scalar-field-` or `complex-field-`.

Positions are in the plot's coordinates and move as you pan and zoom. Widths, marker sizes,
arrowheads and text sizes are in pixels and stay the same.

## Points

A pair of numbers is a point, and so is a complex number. A list or a set of points draws
each of them. There is no `point(…)` function.

Points are data that other functions can take. Here one list `P` is drawn as it is, then
with `line` and with `polygon`.

```json id=points-line-polygon
{
  "view": { "x-range": [-1.6, 7.6], "y-range": [-1.9, 1.5], "aspect": 1 },
  "cells": [
    { "value": "n := 7", "slider": { "min": 3, "max": 16, "step": 1 } },
    { "value": "P := [ (cos(2*pi*k/n), sin(2*pi*k/n)) : k in 1..n ]" },
    { "value": "P" },
    { "value": "line(P + (3, 0))" },
    { "value": "polygon(P + (6, 0))" },
    { "value": "[text('P', (0, -1.5)), text('line(P)', (3, -1.5)), text('polygon(P)', (6, -1.5))]" }
  ]
}
```

Drag `n` to change the number of points. A list computed with `flow` works the same way
([Draw the trajectories of a vector field](/guide/trajectories)).

[Plot points and make them draggable](/guide/points) has the rest.

## Line

`line` joins points in order. Give it lists of points and each list is a line. It does not
take points and lists together.

```versiera
line((0, 0), (1, 1), (2, 0))
line([(0, 0), (1, 1), (2, 0)])
```

These two are the same. With two lists there are two lines, one along each:

```json id=line-lists
{
  "view": { "x-range": [-1, 4], "y-range": [-0.6, 2.4], "aspect": 1 },
  "cells": [
    { "value": "A := [(0, 0), (1, 0.4), (2, 0), (3, 0.4)]", "editable": true },
    { "value": "B := [(0, 1.4), (1, 1.8), (2, 1.4), (3, 1.8)]", "editable": true },
    { "value": "A" },
    { "value": "B" },
    { "value": "line(A, B)" }
  ]
}
```

For a line without ends, write its equation, such as `y = 2*x + 1`.

## Segment

`segment(p, q)` goes straight from `p` to `q`. With two lists it pairs them: the first point of
`A` with the first of `B`, the second with the second, and so on. Only the last cell differs from
the plot above.

```json id=segment-lists
{
  "view": { "x-range": [-1, 4], "y-range": [-0.6, 2.4], "aspect": 1 },
  "cells": [
    { "value": "A := [(0, 0), (1, 0.4), (2, 0), (3, 0.4)]", "editable": true },
    { "value": "B := [(0, 1.4), (1, 1.8), (2, 1.4), (3, 1.8)]", "editable": true },
    { "value": "A" },
    { "value": "B" },
    { "value": "segment(A, B)" }
  ]
}
```

## Arrow

An arrow is a line with `"line-head": "end"` in its `display`. In the editor, click the
cell's style button :icon-style: and choose **Placement** under **Heads**.

```json id=slider-arrow
{
  "view": { "x-range": [-1, 4], "y-range": [-2.6, 2.6], "aspect": 1 },
  "cells": [
    { "value": "a := 1.5", "slider": { "min": -2, "max": 2 } },
    { "value": "segment((0, 0), (3, a))", "display": { "line-head": "end", "line-width": 3 } },
    { "value": "segment((0, 0), (3, 0))", "display": { "line-dash": "dashed" } },
    { "value": "segment((3, 0), (3, a))", "display": { "line-dash": "dashed" } }
  ]
}
```

Drag `a` to change the vector's vertical component. `line-head` can also be `"start"` or
`"both"`, and `line-head-size` is the length of the head in pixels.

A head works on any line with ends, so `line` and a parametric curve take one too. It has no effect on a graph or a closed curve.

## Curve

A curve is styled as a line is. There are three ways to write one:

```versiera
y = sin(x)
x^2 + y^2 = 1
{ (cos(t), sin(t)) : 0 <= t <= 2*pi }
```

- **A graph** is `y = f(x)` or `x = f(y)`. A cell that reads only `x`, such as `sin(x)`,
  means `y = sin(x)`.
- **An implicit curve** is an equation between `x` and `y` that is solved for neither.
- **A parametric curve** is a set of points over an interval.

## Circle

`circle(c, r)` has its center at the point `c` and the radius `r`.

```json id=circle-radius
{
  "view": { "x-range": [-3, 3], "y-range": [-2.2, 2.2], "aspect": 1 },
  "cells": [
    { "value": "r := 1.5", "slider": { "min": 0.2, "max": 2 } },
    { "value": "circle((0, 0), r)" }
  ]
}
```

A circle starts as an outline. To fill it, set `circle-fill-opacity`: **Opacity** under
**Fill** in the cell's style panel :icon-style:. Set `"aspect": 1` in the view so that it
looks round ([Keep circles round](/guide/view?s=keep-circles-round)). There is no `ellipse`:
write it as a parametric curve, or as a region to fill it.

## Polygon

`polygon` takes its corners written out or in a list, as `line` does, and closes itself. It
starts filled.

```versiera
polygon((0, 0), (4, 0), (0, 3))
polygon([(0, 0), (4, 0), (0, 3)])
```

Give it several lists and each is a ring of one shape. A ring inside another is a hole.

```json id=polygon-with-a-hole
{
  "view": { "x-range": [-3.2, 3.2], "y-range": [-2.4, 2.4], "aspect": 1 },
  "cells": [
    { "value": "r := 1", "slider": { "min": 0.1, "max": 1.9 } },
    { "value": "ring(s) := [ (s * cos(t), s * sin(t)) : t in 0..2*pi..pi/50 ]" },
    { "value": "polygon(ring(2), ring(r))" }
  ]
}
```

Drag `r` to change the hole. Where rings overlap, the shape is empty. For separate shapes,
write a list, `[polygon(…), polygon(…)]`.

There is no `rectangle`: give `polygon` four corners. `join` puts lists of
corners end to end.

## Region

An inequality is a region: the cell fills every point where it holds. Combine inequalities
with `&&` (and), `||` (or) and `!` (not), or chain them, and the result is still one region
with one outline.

```json id=region-condition
{
  "view": { "x-range": [-4, 4], "y-range": [-2.5, 2.5], "aspect": 1 },
  "cells": [
    { "value": "m := 0.5", "slider": { "min": -2, "max": 2 } },
    { "value": "x^2 + y^2 < 4 && y > m * x" }
  ]
}
```

Drag `m` to turn the line.

`<` and `<=` draw the same boundary. To show that it is left out, dash it with
`"region-line-dash": "dashed"`.

The equation and the inequality look alike and are drawn in different ways:

- **`x^2 + y^2 < 1`** is tested on the GPU at every pixel, each time the plot draws, in 32-bit
  numbers. No part as large as a pixel is missed.
- **`x^2 + y^2 = 1`** is traced on the CPU, over a grid of 4-pixel cells, into a line made of
  points, in 64-bit numbers. A loop smaller than a cell can be missed.
  A curve that crowds the view, such as `sin(x * y) = 0` zoomed out, is drawn on the GPU
  instead.

A dashed boundary is traced on the CPU too, since a dash is measured along the line.
[Where a drawing is computed](/guide/cpu-and-gpu) covers every drawing.

### Region over two intervals

A set of points over two intervals fills everywhere the two parameters reach. Here `s` runs
from 0 to 1 to go from the sine to the cosine, so the region fills the space between them.

```json id=region-between
{
  "view": { "x-range": [-0.6, 6.9], "y-range": [-1.6, 1.6] },
  "cells": [
    { "value": "b := 4.5", "slider": { "min": 0, "max": 6.28 } },
    { "value": "y = sin(x)" },
    { "value": "y = cos(x)" },
    { "value": "{ (x, sin(x) + s * (cos(x) - sin(x))) : 0 <= x <= b, 0 <= s <= 1 }" }
  ]
}
```

Written with ranges for `x` and `y` themselves, `{ (x, y) : 0 <= x <= b, 0 <= y <= sin(x) }`
is the area under the sine. It fills only where the sine is positive, because an interval
from 0 up to a negative number is empty.

## Label

`text(s, p)` puts the string `s` at the point `p`, and `tex(s, p)` typesets TeX there.
Both are styled by the `text-` properties.

```versiera
text('peak', (2, sin(2)))
tex('e^{i\pi} + 1 = 0', (0, 1))
```

[Label a point, a value or the plot](/guide/labels) has the rest.

## Field

A field colors every pixel of the plot. A cell that reads both `x` and `y` and is not an
equation is a heatmap. A cell that reads the complex variable `z` is a complex field,
colored by its phase.

```versiera
sin(x) * cos(y)
z^2 - 1
```

[Draw a heatmap](/guide/color-fields) and [Draw a complex field](/guide/complex-fields) have
the rest.

## Several in one cell

Put points, lines, circles and labels in a list or a set, and the cell draws each member.

```versiera
{ circle((k, -1), 0.2*k) : k in 1..5 }
[(1, 2), text('peak', (1, 2))]
```

The second is a labeled point. The members share the cell's `display`, and `point-color` colors
the point where `text-color` colors the label.

A later member is drawn over an earlier one, a kind at a time: with a circle first, every
label is over every circle. Cells go the other way: the first in the editor is on top.

> **Limit** A set of shapes or labels over an interval,
> `{ circle((t, 0), 0.2) : 0 <= t <= 1 }`, does not draw yet. Use a range: `t in 0..1..0.1`.

Reference: [`line` and `segment`](/language/drawings?s=line), [`circle`](/language/drawings?s=circle),
[`polygon`](/language/drawings?s=polygon), [`text`](/language/drawings?s=text), the
[display properties](/display) and [how their names are built](/display?s=how-names-are-built).
Next: [Plot points and make them draggable](/guide/points).
