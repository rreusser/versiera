---
title: Leave part of a drawing out
kind: how-to
topic: drawing
label: Hiding parts
summary: Hide the part of a curve, field or shape where a condition holds, switch a drawing on a slider, or clip it to a polygon
order: 60
---

Use `omit` to hide the part of a drawing where a condition holds. Below, each curve leaves
out the inside of the unit circle.

```json id=omit-curve
{
  "cells": [
    {
      "value": "y = sin(x)",
      "display": {
        "omit": "x^2 + y^2 < 1",
        "line-color": "#1f77b4",
        "line-width": 3
      }
    },
    {
      "value": "x^2 - y^2 = 0.25",
      "display": {
        "omit": "x^2 + y^2 < 1",
        "line-color": "#d62728"
      }
    },
    {
      "value": "{ (t*cos(t)/5, t*sin(t)/5) : 0 <= t <= 15 }",
      "display": {
        "omit": "x^2 + y^2 < 1",
        "line-color": "#2ca02c"
      }
    },
    {
      "value": "{ (cos(s), sin(s)) : s in 0..2*pi..pi/24 }",
      "display": {
        "point-color": "#999999",
        "point-size": 3
      }
    }
  ],
  "view": {
    "x-range": [-3, 3],
    "y-range": [-3, 3],
    "aspect": 1
  }
}
```

`omit` changes the picture and leaves the value alone. If other cells should see the gap
too, write `if` in the value ([Draw a piecewise function](/guide/piecewise)).

## Hide part of a curve

Write the condition in the cell's `display`. In the editor, click the cell's style button
:icon-style:, open **Drawing**, and write it in **Leave out where**. `x` and `y` are the position on the plot,
whatever variables the curve uses. The condition can also use sliders, definitions, `z`
and the curve's own parameter.

```text
"display": { "omit": "x^2 + y^2 < 1" }
```

The curve ends exactly where the condition changes.

## Hide a drawing on a slider's condition

A condition that uses only sliders hides the whole drawing or none of it. Below, drag
`show` under one half to hide the curve. Drag `a` to move the point into the circle, where
it disappears.

```json id=omit-slider
{
  "cells": [
    { "value": "show := 1", "slider": { "min": 0, "max": 1 } },
    { "value": "a := 1.5", "slider": { "min": -3, "max": 3 } },
    {
      "value": "y = sin(x)",
      "display": {
        "omit": "show < 0.5",
        "line-color": "#1f77b4"
      }
    },
    {
      "value": "(a, sin(a))",
      "display": {
        "omit": "x^2 + y^2 < 1",
        "point-color": "#d62728",
        "point-size": 12
      }
    },
    {
      "value": "{ (cos(s), sin(s)) : s in 0..2*pi..pi/24 }",
      "display": {
        "point-color": "#999999",
        "point-size": 3
      }
    }
  ],
  "view": {
    "x-range": [-3.5, 3.5],
    "y-range": [-2, 2],
    "aspect": 1
  }
}
```

To show or hide a whole drawing you can also use `visible`, which says when to show it:
`"visible": "show >= 0.5"`. It is **Visible** in the same card of the style panel :icon-style:
([Show a drawing on a condition](/guide/editor?s=show-a-drawing-on-a-condition)).

## Clip shapes, arrows and labels

A shape is shown whole or not at all. In a set of shapes, the condition can use the set's
parameter to leave some of them out.

```text
{
  "value": "{ circle((k, 0), 0.3) : k in 1..5 }",
  "display": { "omit": "k == 3" }
}
```

> **Limit** A shape cannot be cut by a condition on `x` and `y`. To shade part of a region,
> write the region as a set ([Region](/guide/drawings?s=region)).

## Clip a field

On a field, the condition is tested at every pixel, and what lies behind shows through.

```json id=omit-field
{
  "cells": [
    { "value": "r := 1", "slider": { "min": 0.2, "max": 2.5 } },
    {
      "value": "sin(2 * x) * cos(2 * y)",
      "display": {
        "omit": "x > 0 || (x + 3)^2 + y^2 < r^2",
        "scalar-field-contour-step": 0
      }
    },
    {
      "value": "1 / (z - 3)",
      "display": {
        "omit": "x < 0 || abs(z - 3) < r"
      }
    }
  ],
  "view": {
    "x-range": [-6, 6],
    "y-range": [-3, 3],
    "aspect": 1
  }
}
```

Drag `r` to resize both holes. The heatmap's colors are fitted to the part that is left.

## Clip a field to a polygon

`inpolygon(z, v1, …, vn)` is true inside the polygon with those corners. Below, the field
is drawn in full inside the polygon and faintly outside it.

```json id=omit-polygon
{
  "cells": [
    { "value": "a := 0.2", "slider": { "min": -1, "max": 1.9 } },
    { "value": "v1 := -2 - 1.5i" },
    { "value": "v2 := 2 - 1.5i" },
    { "value": "v3 := 2 + 1.5i" },
    { "value": "v4 := a * i" },
    { "value": "v5 := -2 + 1.5i" },
    {
      "value": "polygon(v1, v2, v3, v4, v5)",
      "display": { "polygon-fill-opacity": 0 }
    },
    {
      "value": "(z^2 - 1) / (z^2 + 1)",
      "display": {
        "omit": "!inpolygon(z, v1, v2, v3, v4, v5)"
      }
    },
    {
      "value": "(z^2 - 1) / (z^2 + 1)",
      "display": {
        "omit": "inpolygon(z, v1, v2, v3, v4, v5)",
        "complex-field-opacity": 0.25
      }
    }
  ],
  "view": {
    "x-range": [-3, 3],
    "y-range": [-2, 2],
    "aspect": 1
  }
}
```

Drag `a` to cut a notch in the polygon.

## Soften the edge

`polydist(z, v1, …, vn)` is the distance to the polygon's edge, negative inside. Use it in
an opacity to fade across the edge instead of cutting.

```json id=polygon-distance
{
  "cells": [
    { "value": "a := 0.2", "slider": { "min": -1, "max": 1.9 } },
    { "value": "v1 := -2 - 1.5i" },
    { "value": "v2 := 2 - 1.5i" },
    { "value": "v3 := 2 + 1.5i" },
    { "value": "v4 := a * i" },
    { "value": "v5 := -2 + 1.5i" },
    {
      "value": "(z^2 - 1) / (z^2 + 1)",
      "display": {
        "complex-field-opacity": "clamp(0.6 - 2 * polydist(z, v1, v2, v3, v4, v5), 0.15, 1)"
      }
    },
    {
      "value": "polygon(v1, v2, v3, v4, v5)",
      "display": { "polygon-fill-opacity": 0 }
    },
    {
      "value": "polydist(z, v1, v2, v3, v4, v5) = 0.5",
      "display": {
        "line-color": "#d62728"
      }
    }
  ],
  "view": {
    "x-range": [-3.5, 3.5],
    "y-range": [-2.5, 2.5],
    "aspect": 1
  }
}
```

The red curve joins the points half a unit outside the polygon.

Reference: [`omit`](/display?s=omit), [`visible`](/display?s=visible),
[comparisons](/language/operators?s=comparison), and `inpolygon` and `polydist` in the
[function reference](/functions). Next: [Style a drawing](/guide/display).
