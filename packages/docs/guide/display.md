---
title: Style a drawing
kind: how-to
topic: drawing
label: Style
summary: Set a drawing's width, size, opacity and dashes, make them follow a slider, and vary them along a curve or across a set
order: 30
---

Change how a drawing looks with the cell's `display`. Each property is named for the kind
of drawing it applies to, such as `line-width` or `point-size`. In the plot below, the
red wave gets thicker as you drag `a`. To see or change a cell's `display` in the editor,
click its style button :icon-style: at the right of the row.

```json id=display-expressions
{
  "cells": [
    { "value": "a := 1", "slider": { "min": 0.1, "max": 2 } },
    { "value": "base := 3" },
    {
      "value": "y = a * sin(x)",
      "display": {
        "line-width": "1 + 4 * a",
        "line-color": "crimson"
      }
    },
    {
      "value": "y = cos(x)",
      "display": { "line-color": "slategray" }
    },
    {
      "value": "y = a * sin(2 * x) / 2",
      "display": {
        "line-width": "base / 6 + a / 2",
        "line-color": "#e0a0a0"
      }
    }
  ],
  "view": {
    "x-range": [-6, 6],
    "y-range": [-2.5, 2.5]
  },
  "display": { "line-width": "sqrt(2)" }
}
```

The style panel :icon-style: writes the same properties for you, and pointing at a name in it shows which
one ([Style a cell](/guide/editor?s=style-a-cell)).

## Set a width, a size, an opacity

Widths and sizes are in CSS pixels and stay the same when you zoom. Opacity runs from 0 to
1, and every kind of drawing has one.

```text
{ "value": "y = sin(x)", "display": { "line-width": 4, "line-opacity": 0.4 } }
```

An opacity fades the line as a whole, so it is no darker where it crosses itself. To let
the crossings build up, leave the opacity at 1 and give the color an alpha, as in
`"line-color": "#1f77b466"`. The crossings also build up where the color or the opacity
varies along the line.

## Make a property follow a slider

Write a number as an expression, in quotes. It can use sliders and definitions. In the style
panel :icon-style:, click **ƒ** beside the property first.

```text
"display": { "line-width": "1 + 4 * a", "line-opacity": "1 - a / 2" }
```

A color name such as `"slategray"` is always a color, never a variable. To make a color
follow a number, use a color map ([Color by a number](/guide/color?s=color-by-a-number)).

## Vary a property along a curve

An expression can use the curve's own variables, and then it has a value at every point.
On `y = f(x)` you can use `x` and `y`. On a parametric curve or a family, use its
parameters. Below, the wave is colored by its slope and swells at its crests, and the
bell fades toward its ends.

```json id=per-sample-display
{
  "cells": [
    { "value": "a := 1", "slider": { "min": 0.2, "max": 1.6 } },
    {
      "value": "y = a * sin(x)",
      "display": {
        "line-color": "colormap(centered(a * cos(x)), @diverging)",
        "line-width": "1 + 4 * abs(sin(x))"
      }
    },
    {
      "value": "y = 1.5 * exp(-x^2 / 4) - 2.5",
      "display": {
        "line-color": "colormap(normalize(x, -6, 6))",
        "line-width": 4,
        "line-opacity": "exp(-x^2 / 16)"
      }
    }
  ],
  "view": {
    "x-range": [-6, 6],
    "y-range": [-3, 2]
  }
}
```

Where a width or an opacity is not a real number, that part is not drawn.

## Vary a property across a field

The opacity of a field can use `x`, `y` and `z`, and is computed at every pixel. On the
left, the heatmap fades away from the origin and shows the curve under it. On the right,
the complex field is clear where its modulus is near 1.

```json id=field-opacity
{
  "cells": [
    { "value": "r := 1.5", "slider": { "min": 0.3, "max": 4 } },
    {
      "value": "(z - 5) / (z - 3 - i)",
      "display": {
        "complex-field-opacity": "min(1, log(abs(@value))^2)"
      }
    },
    {
      "value": "sin(2 * x) * cos(2 * y)",
      "display": {
        "scalar-field-opacity": "exp(-(x^2 + y^2) / r^2)",
        "scalar-field-color": "colormap(centered(@value), @diverging)"
      }
    },
    {
      "value": "y = 2 * sin(3 * x)",
      "display": {
        "line-width": 3,
        "line-color": "#d62728"
      }
    }
  ],
  "view": {
    "x-range": [-4, 8],
    "y-range": [-3, 3]
  }
}
```

Drag `r` to widen the window.

## Read the drawn value

`@value` is the number the cell draws, so you do not have to write its expression again.
On a field it is the number at the pixel, and on `y = f(x)` it is the height. The complex
field above uses it. On a complex field, take `abs(@value)` or `arg(@value)`.

```text
{ "value": "y = 2 * sin(x)", "display": { "line-width": "1 + 2 * abs(@value)" } }
```

## Give each point or each drawing its own style

In a set such as `{ … : k in 0..20 }`, an expression can use `k`, so each element gets its
own value. Here the spiral's points grow with `k`, and dragging `a` makes them grow faster.

```json id=per-point-display
{
  "cells": [
    { "value": "a := 1", "slider": { "min": 0, "max": 2 } },
    {
      "value": "{ (k/7 * cos(k/3), k/7 * sin(k/3) + 0.6) : k in 0..20..1 }",
      "display": {
        "point-size": "4 + a*k/2",
        "point-color": "colormap(normalize(k))"
      }
    },
    {
      "value": "{ (k/2 - 5, -2.6) : k in 0..20..1 }",
      "display": {
        "point-shape": "square",
        "point-size": 12,
        "point-color": "colormap(normalize(sin(a*k/3), -1, 1), @diverging)"
      }
    },
    {
      "value": "{ (k/2 - 5, -3.6) : k in 0..20..1 }",
      "display": {
        "point-shape": "diamond",
        "point-size": 12,
        "point-color": "fallback(colormap(normalize(sqrt(k - 10))), color('#999999'))"
      }
    }
  ],
  "view": {
    "x-range": [-5.5, 5.5],
    "y-range": [-4.3, 4]
  }
}
```

The first diamonds are gray because their color is undefined for $k < 10$, and `fallback`
names the color to use instead. Circles, polygons, arrows and labels in a set take their
own sizes, widths and colors in the same way.

## Show a value under the pointer

Set `readout` to `true` and a label follows the pointer over the drawing. In the editor, click
the cell's style button :icon-style:, open **Drawing** and tick **Readout**. On a curve it shows
the coordinates of the nearest point, marked with a dot. On a field it shows the field's value.
On a touch screen, tap the drawing. Move the pointer over the plot below.

```json id=readout
{
  "display": { "readout": true },
  "view": { "x-range": [-4, 4], "y-range": [-3, 3] },
  "cells": [
    {
      "value": "{ (2.4 * cos(t), 1.6 * sin(2 * t)) : 0 <= t <= 2 * pi }",
      "display": { "line-width": 3 }
    },
    { "value": "[(-3, 2), (0, 2.4), (3, 2)]", "display": { "point-size": 12 } },
    { "value": "sin(x) * cos(y)", "display": { "scalar-field-opacity": 0.6 } }
  ]
}
```

In a list or a set, the label also gives the index of the member, counted from 0. Write
`"readout": "selected"` to show the label for the drawing the reader clicked only. The selected
drawing, clicked in the plot or its row in the cells, also gets a dashed crosshair through the
point the label reads.

## Dash a line

Set `line-dash` to `"dashed"`, `"dotted"`, or a list of lengths in pixels that alternates
dash and gap. Shapes take `circle-line-dash` and `polygon-line-dash`. Below, dashes mark
the two asymptotes of the curve.

```json id=line-dashes
{
  "cells": [
    { "value": "a := 1", "slider": { "min": -1.5, "max": 2 } },
    {
      "value": "y = (x^2 + 1) / (x - a)",
      "display": { "line-width": 3, "line-halo-width": 4 }
    },
    { "value": "x = a", "display": { "line-color": "#8a8a8a", "line-dash": "dashed" } },
    { "value": "y = x + a", "display": { "line-color": "#8a8a8a", "line-dash": [12, 4, 2, 4] } }
  ],
  "view": {
    "x-range": [-6, 8],
    "y-range": [-6, 10]
  }
}
```

The curve also has a halo, set by `line-halo-width`, which separates it from the lines it
crosses. Points, shapes and labels take one too.

## Shape the corners and ends of a line

`line-join` sets how corners are drawn, and `line-cap` how ends are. The white lines show
the three points that each thick line joins.

```json id=line-corners
{
  "view": {
    "x-range": [-1, 9],
    "y-range": [-1.5, 7]
  },
  "cells": [
    {
      "value": "h := 2",
      "slider": {
        "min": 0.2,
        "max": 6
      }
    },
    {
      "value": "{ segment((3*k + 1, h), (3*k + 1 + s, 0)) : k in 0..2, s in -1..1..2 }",
      "display": {
        "line-color": "white",
        "line-width": 1
      }
    },
    {
      "value": "{ text('round', (1, -0.9)), text('miter, butt', (4, -0.9)), text('bevel, square', (7, -0.9)) }"
    },
    {
      "value": "line((0, 0), (1, h), (2, 0))",
      "display": {
        "line-width": 18,
        "line-color": "#1f77b4",
        "line-join": "round",
        "line-cap": "round"
      }
    },
    {
      "value": "line((3, 0), (4, h), (5, 0))",
      "display": {
        "line-width": 18,
        "line-color": "#e76f51",
        "line-join": "miter",
        "line-cap": "butt"
      }
    },
    {
      "value": "line((6, 0), (7, h), (8, 0))",
      "display": {
        "line-width": 18,
        "line-color": "#2a9d8f",
        "line-join": "bevel",
        "line-cap": "square"
      }
    }
  ]
}
```

Drag `h` up. The sharp corner in the middle grows until it passes `line-miter-limit`, and
then it is cut off.

## Set the plot's defaults

Put a property in the plot's top-level `display` to apply it to every cell that does not
set its own. The plot's `style` sets everything that is not a cell, such as the grid, the
axes, the labels and the colors that curves take in turn. In the [full editor](/editor),
both are in **Plot settings** :icon-plot-settings: at the top of the page.

```json id=plot-style
{
  "cells": [
    { "value": "y = sin(x)" },
    { "value": "y = exp(-x / 4) * cos(2 * x)" },
    {
      "value": "y = exp(-x / 4)",
      "display": {
        "line-color": "#888888",
        "line-width": 1
      }
    }
  ],
  "view": {
    "x-range": [-6, 6],
    "y-range": [-1.75, 1.75]
  },
  "display": { "line-width": 3 },
  "style": {
    "grid-minor-visible": true,
    "grid-minor-subdivisions": 4,
    "axis-visible": true,
    "axis-width": 1.5,
    "tick-length": 4,
    "label-halo-width": 3,
    "line-colors": [
      "if(@colorScheme == 'dark', '#c2a5cf', '#7b3294')",
      "if(@colorScheme == 'dark', '#fdb863', '#e66101')"
    ]
  }
}
```

A color that should differ between a light and a dark page is a condition on
`@colorScheme`, as the two line colors are here. Switch the site between light and dark to
see them change. A drawing's default color already follows the page.

## Color a drawing

Write a CSS color, or an expression that varies over the drawing.

```text
"display": { "line-color": "colormap(normalize(y))" }
```

[Color a drawing](/guide/color) covers the rest.

Reference: the [display properties](/display), the [style properties](/display?s=style),
and [a number as an expression](/display?s=a-number-as-an-expression). Next: [Set the view,
the grid and the axes](/guide/view).
