---
title: Plot points and make them draggable
kind: how-to
topic: drawing
label: Points
summary: Plot a point or many, name points and compute with them, and let the reader drag them
order: 10
---

A pair of numbers is a point, and a point that uses a slider can be dragged. Drag the red
dot below along the curve, and the slider `a` moves with it.

```json id=point-tracer
{
  "view": { "x-range": [-3.5, 3.5], "y-range": [-1.5, 1.5] },
  "cells": [
    { "value": "a := 1", "slider": { "min": -3, "max": 3 } },
    {
      "value": "(a, sin(a))",
      "display": { "point-size": 10, "point-color": "#c0392b" }
    },
    { "value": "y = sin(x)" }
  ]
}
```

## Plot a point

Write the pair as a cell. It can use sliders and definitions.

```versiera
(1, 2)
(a, sin(a))
```

> **Limit** A pair that reads `x` or `y`, such as `(x, 1)`, does not draw yet. For a curve
> through such points, write `{ (t, 1) : 0 <= t <= 2 }`.

## Plot many points

Write a set over a range, `{ … : k in a..b }`, for one point per member. `1..5` counts by
1, and `0..1..0.25` by a quarter. Two ranges make a lattice. You can also list the points
themselves.

```json id=point-sets
{
  "view": { "x-range": [-1.5, 6], "y-range": [-1.5, 6], "aspect": 1 },
  "cells": [
    { "value": "[(0, 1), (1, 3), (2, 2), (3, 5), (4, 4)]" },
    { "value": "{ exp(2*pi*i*k/7) : k in 0..6..1 }", "display": { "point-size": 9 } },
    {
      "value": "{ (m, n) : m in 1..5..1, n in 1..5..0.5 }",
      "display": { "point-color": "#7f7f7f", "point-size": 5 }
    }
  ]
}
```

The seven points on a circle are the seventh roots of unity, written as complex numbers. The
five others are a list, in square brackets. To join a list's points in order, put it in
[`line`](/guide/drawings?s=line). A set, in braces, has no order, so it cannot be
joined.

A range gives separate points. An interval such as `0 <= t <= 1` gives a curve.

## Name a point and read its coordinates

Points add and scale, so you can compute with them. `p[0]` and `p[1]` are the coordinates
of `p`. Below, `mid` returns the midpoint of two points, and `G` is the average of the
three corners.

```json id=triangle-centroid
{
  "view": { "x-range": [-3.5, 3.5], "y-range": [-2.5, 2.5], "aspect": 1 },
  "cells": [
    { "value": "A := (-2.2, -1.5)", "editable": true },
    { "value": "B := (2.4, -0.8)", "editable": true },
    { "value": "C := (-0.4, 1.9)", "editable": true },
    { "value": "[A, B, C]", "display": { "point-size": 14, "point-color": "#222222" } },
    { "value": "mid(p, q) := (p + q) / 2" },
    { "value": "G := (A + B + C) / 3" },
    {
      "value": "G",
      "display": { "point-size": 10, "point-color": "#c0392b", "point-draggable": false }
    },
    {
      "value": "[segment(A, mid(B, C)), segment(B, mid(C, A)), segment(C, mid(A, B))]",
      "display": { "line-color": "#888888", "line-dash": "dashed" }
    },
    { "value": "polygon(A, B, C)", "display": { "polygon-fill-opacity": 0 } }
  ]
}
```

Drag the corners. `G` stays where the three medians cross, because the average of the
corners is the centroid.

## Make a point draggable, or keep it fixed

Set `"editable": true` on the cell that defines a point or a list of points. Each one
becomes a handle, and a drag writes its new position into the cell. In the editor, click the cell's settings
button :icon-style: and check **Editable**. Below, `L` is an
editable list of four corners and `P` an editable point.

```json id=editable-points
{
  "view": { "x-range": [-4, 4], "y-range": [-3, 3], "aspect": 1 },
  "cells": [
    { "value": "L := [(-2.5, -1.5), (1.5, -2), (2.5, 1), (-1, 2)]", "editable": true },
    { "value": "P := (0.2, -0.6)", "editable": true },
    { "value": "P", "display": { "point-size": 12, "point-color": "#c0392b" } },
    { "value": "L", "display": { "point-size": 12 } },
    {
      "value": "{ segment(P, q) : q in L }",
      "display": { "line-color": "#888888", "line-dash": "dashed" }
    },
    {
      "value": "polygon(L)",
      "display": {
        "polygon-fill-color": "#3a86ff33",
        "polygon-line-color": "#3a86ff"
      }
    }
  ]
}
```

A point computed from sliders can be dragged too, and the drag moves the sliders. This is
how you constrain a point. Drag the dark dot, `(r*cos(t), r*sin(t))`, and it changes both
`r` and `t`. The small red dot has a fixed second coordinate, so it only slides sideways.

```json id=draggable-computed-points
{
  "view": { "x-range": [-4, 4], "y-range": [-3, 3], "aspect": 1 },
  "cells": [
    { "value": "r := 1.5", "slider": { "min": 0, "max": 2.5 } },
    { "value": "t := 0.8", "slider": { "min": -3.2, "max": 3.2 } },
    { "value": "a := -0.75", "slider": { "min": -1.5, "max": 1.5 } },
    { "value": "b := -1", "slider": { "min": -2.5, "max": 2.5, "step": 0.25 } },
    {
      "value": "(r*cos(t), r*sin(t))",
      "display": { "point-size": 14, "point-color": "#222222" }
    },
    {
      "value": "(2*a, b)",
      "display": { "point-size": 12, "point-color": "#c0392b" }
    },
    {
      "value": "(2*a, -2.5)",
      "display": { "point-size": 10, "point-color": "#c0392b" }
    },
    { "value": "x^2 + y^2 = r^2", "display": { "line-color": "#888888", "line-dash": "dashed" } },
    { "value": "y = (x - 2*a)^2 / 2 + b", "display": { "line-color": "#c0392b" } }
  ]
}
```

The sliders stay in their ranges, so the dark dot stops when `r` reaches its maximum.

If a point does not drag, open **Drawing** in its cell's style panel :icon-style:. The reason
is under **Draggable**. Points computed one by one from a list, such as `[L[j] : j in 0..2]`,
do not drag yet, so draw `L` itself.

To keep a point fixed, click its cell's style button :icon-style:, open **Drawing**, and
untick **Draggable**. This writes `"point-draggable": false` in the cell's `display`.

`point-draggable` also takes a condition, which is one answer for all the points of the
cell. `"point-draggable": "mode == 1"` follows a slider, and `"point-draggable": "!@playing"`
keeps the points of an animated plot fixed while it plays and turns them into handles when
it is paused.

## Choose which values a drag moves

A drag moves every slider the point uses. To move only some of them, list them in
`point-drags`, which is **Drags** under **Drawing** in the cell's style panel :icon-style:. Both dots below are on the parabola $y = cx^2$.

```json id=point-drags
{
  "view": { "x-range": [-3, 3], "y-range": [-0.5, 3.5] },
  "cells": [
    { "value": "c := 0.5", "slider": { "min": 0.1, "max": 2 } },
    { "value": "t := -1.5", "slider": { "min": -2.5, "max": 2.5 } },
    { "value": "s := 1.5", "slider": { "min": -2.5, "max": 2.5 } },
    { "value": "(t, c * t^2)", "display": { "point-size": 12 } },
    { "value": "(s, c * s^2)", "display": { "point-size": 12, "point-drags": ["s"] } },
    { "value": "y = c * x^2" }
  ]
}
```

Drag the left dot. It uses `c` as well as `t`, so it goes wherever you drag it and bends
the parabola. The right dot lists only `s`, so it slides along the curve.

## Plot a complex number as a point

A complex number $a + bi$ is drawn as the point $(a, b)$, and a real number $a$ as $(a, 0)$. Below, the dark dot is $w$ and
the red one is $w^2$.

```json id=complex-point-square
{
  "view": { "x-range": [-3, 3], "y-range": [-2.5, 2.5], "aspect": 1 },
  "cells": [
    { "value": "w := 1.1 + 0.55i", "editable": true },
    {
      "value": "{ w }",
      "display": { "point-size": 14, "point-color": "#222222" }
    },
    {
      "value": "{ w^2 }",
      "display": { "point-size": 12, "point-color": "#c0392b" }
    },
    { "value": "x^2 + y^2 = 1", "display": { "line-color": "#888888", "line-dash": "dashed" } }
  ]
}
```

Drag the dark dot once around the dashed unit circle, and the red one goes around twice.

## Style the marker

Click the cell's style button :icon-style: to change these. `point-size` is the diameter in pixels. `point-shape` is one of `"circle"`, `"square"`,
`"diamond"`, `"triangle"`, `"triangle-down"`, `"cross"`, `"plus"` and `"star"`. The border
has its own color and width. Set the inside to `"none"` for a ring.

```text
"display": { "point-size": 12, "point-color": "none", "point-line-color": "#c0392b", "point-line-width": 2 }
```

A point you can drag is drawn with a white border and a thin dark halo. Change
`point-line-color`, `point-line-width` and `point-halo-width` to restyle them. To treat
the draggable points of a list differently from the fixed ones, use `draggable`, as in
`"point-size": "if(draggable, 14, 7)"`.

Reference: the [point properties](/display?drawing=point) and
[a draggable point](/display?s=a-draggable-point), [`editable`](/definition?s=cells-editable),
[points](/language/sets?s=point), [ranges](/language/ranges?s=range) and
[tuples](/language/tuples?s=component). Next: [Label a point, a value or
the plot](/guide/labels).
