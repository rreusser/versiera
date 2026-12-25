---
title: Color a drawing
kind: how-to
topic: color
label: Colors
summary: Give a drawing a color, color it by a number through a color map, and mix colors in an expression
order: 10
---

You can give a drawing one color, or a color that varies along it. In the plot below,
each line of a grid is colored by the parameter `u`, so you can follow one side of the
square as it bends. Drag `a` to straighten it.

```json id=grid-color-by-parameter
{
  "view": { "x-range": [-2.5, 2.5], "y-range": [-0.3, 4.7], "aspect": 1 },
  "cells": [
    { "value": "a := 2", "slider": { "min": 1, "max": 2 } },
    {
      "value": "{ (u + v*i)^a : u in 0..1.5..0.15, 0 <= v <= 1.5 }",
      "display": {
        "line-color": "colormap(normalize(u, -0.3, 1.9), 'plasma')",
        "line-width": 1.5
      }
    },
    {
      "value": "{ (u + v*i)^a : 0 <= u <= 1.5, v in 0..1.5..0.15 }",
      "display": {
        "line-color": "colormap(normalize(u, -0.3, 1.9), 'plasma')",
        "line-width": 1.5
      }
    }
  ]
}
```

For heatmaps and complex functions, see [Draw a heatmap](/guide/color-fields) and
[Draw a complex field](/guide/complex-fields).

## Give a drawing one color

Each drawing has a color property named for its type, such as `line-color`, `point-color`
and `text-color`. Shapes have one for the outline and one for the inside,
`circle-line-color` and `circle-fill-color`. Write any CSS color. In the editor, click the
cell's style button :icon-style: and pick one.

```json id=css-colors
{
  "view": { "x-range": [-6, 6], "y-range": [-2, 2] },
  "display": { "line-width": 4 },
  "cells": [
    { "value": "y = sin(x) + 0.6", "display": { "line-color": "oklch(0.65 0.15 30)" } },
    { "value": "y = sin(x)", "display": { "line-color": "oklch(0.65 0.15 150)" } },
    { "value": "y = sin(x) - 0.6", "display": { "line-color": "oklch(0.65 0.15 270)" } },
    { "value": "y = 0", "display": { "line-color": "hsl(0 0% 40% / 50%)", "line-dash": "dashed" } }
  ]
}
```

The three waves differ only in hue. `oklch()` is the easiest form to choose colors in,
because colors with the same lightness look equally bright. The dashed line's `/ 50%`
makes it half transparent.

## Color by a number

Call a color map on a number to color by it. In the style panel :icon-style:, click **ƒ**
beside the color to write an expression. The number can use `x` and `y` on a curve,
the parameter of a parametric curve, or `@value` on a field. A map takes 0 to 1, and
`normalize(y)` fits the number to that range over what is on screen.

```json id=curve-color-height
{
  "view": { "x-range": [-6, 6], "y-range": [-3, 2.4] },
  "display": { "line-width": 5 },
  "cells": [
    {
      "value": "y = sin(x) + 0.9",
      "display": { "line-color": "colormap(normalize(y), 'viridis')" }
    },
    {
      "value": "y = sin(x) - 1.5",
      "display": { "line-color": "colormap(1 - normalize(y), 'viridis')" }
    }
  ]
}
```

The upper wave is dark in its troughs and bright at its crests. The lower one uses
`1 - normalize(y)`, which reverses the map. To pin the range, write its ends:
`normalize(y, -1, 1)`.

When 0 is the natural middle of a value, use `centered(y)` with a diverging map. It keeps
0 at the middle of the map.

```json id=curve-color-centered
{
  "view": { "x-range": [-6, 6], "y-range": [-2.5, 2.5] },
  "cells": [
    { "value": "a := 1", "slider": { "min": 0.2, "max": 2 } },
    {
      "value": "y = a * cos(x)",
      "display": { "line-width": 5, "line-color": "colormap(centered(y), 'coolwarm')" }
    }
  ]
}
```

Drag `a`, and the wave stays white where it crosses the axis at every height.

> **Note** Where the color is undefined, the drawing takes its usual color.
> `fallback(c, d)` names another.

> **Limit** `normalize` and `centered` fit a range only in a color property. Elsewhere,
> write the range: `normalize(v, lo, hi)`. A drawing can have at most four fitted calls,
> and one cannot be inside another.

## Pick and reverse a color map

`colormap(t, 'viridis')` is the color of the map `viridis` at `t`, from 0 to 1. Choose a
map by the kind of number you have: one that runs from low to high, one with a middle, or
an angle. [Color maps](/guide/color-maps) shows every one.

```text
"display": { "line-color": "colormap(fract(x / 4), 'sinebow')" }
```

Maps hold their end color outside 0 to 1, so write `fract(t)` to repeat a cyclic one.
`colormap(t)` without a name uses the theme's map. To make your own, list the colors:
`gradient('oklab', t, color('navy'), color('white'), color('tomato'))`.

## Give each point and each drawing its own color

In a set such as `{ … : k in 1..5 }`, a color can use `k`, so each element gets its own.
In a list, use `@index`, the position of the element counted from 0.

```json id=set-color-drawings
{
  "view": { "x-range": [-0.5, 6.5], "y-range": [-4.6, 4.4], "aspect": 1 },
  "cells": [
    { "value": "a := 0", "slider": { "min": 0, "max": 1 } },
    {
      "value": "[(1, 3.6), (2, 3.6), (3, 3.6), (4, 3.6), (5, 3.6)]",
      "display": { "point-size": 16, "point-color": "themeColor(@index)" }
    },
    {
      "value": "{ circle((k, 2.2), 0.4) : k in 1..5..1 }",
      "display": {
        "circle-line-width": 4,
        "circle-line-color": "colormap(normalize(k), 'viridis')"
      }
    },
    {
      "value": "{ polygon((k, 0.4), (k + 0.8, 0.4), (k + 0.4, 1.2)) : k in 0.6..4.6..1 }",
      "display": {
        "polygon-line-color": "colormap(normalize(k, -1, 5), 'magma')",
        "polygon-fill-color": "colormap(normalize(k, -1, 5), 'magma')",
        "polygon-line-width": 0
      }
    },
    {
      "value": "{ segment((m + 1, -1.4), (m + 1, -0.2)) : m in 0..4..1 }",
      "display": {
        "line-head": "end",
        "line-width": 3,
        "line-color": "oklch(0.7, 0.15, 72 * m + 360 * a)"
      }
    },
    {
      "value": "{ text('Aa', (k + 0.5, -2.6)) : k in 0..5..1 }",
      "display": { "text-size": 18, "text-color": "colormap(normalize(k), 'plasma')" }
    },
    {
      "value": "{ (t + 0.5, -3.8 + 0.4 * sin(2*t)) : 0 <= t <= 5 }",
      "display": {
        "line-width": 5,
        "line-color": "colormap(normalize(t), 'sinebow')"
      }
    }
  ]
}
```

`themeColor(@index)` gives the dots the theme's colors in turn. Drag `a` to turn the hues
of the arrows.

## Shade across one circle or polygon

A fill's color or opacity may read `x` and `y`. It then changes across the drawing, pixel by
pixel. In a set it may use the set's names in the same expression.

```json id=fill-across
{
  "view": { "x-range": [-0.5, 8.5], "y-range": [-0.6, 3.4], "aspect": 1 },
  "cells": [
    { "value": "f(t) := 1.6 + sin(t)" },
    { "value": "a := 0.8", "slider": { "min": 0, "max": 1 } },
    {
      "value": "polygon(join([ (t, f(t)) : t in 0..5..0.1 ], [(5, 0), (0, 0)]))",
      "display": {
        "polygon-line-width": 0,
        "polygon-fill-color": "#3a86ff",
        "polygon-fill-opacity": "a * y / f(x)"
      }
    },
    { "value": "y = f(x)", "display": { "line-color": "#3a86ff", "omit": "x < 0 || x > 5" } },
    {
      "value": "{ circle((6 + k, 0.6 + k), 0.6) : k in 0..1.5..0.75 }",
      "display": {
        "circle-line-width": 0,
        "circle-fill-opacity": 1,
        "circle-fill-color": "colormap(normalize(y - k, 0, 1.2), 'viridis')"
      }
    }
  ]
}
```

Write both ends of the range, `normalize(v, lo, hi)`. The range of `normalize(v)` is measured over
the drawings of a set, not across one of them.

## Color every drawing at once

Put the color in the plot's top-level `display`. In the [full editor](/editor), it is under
**Defaults for drawings** in **Plot settings** :icon-plot-settings:. It applies to every cell that does not
set its own, and each cell reads it in its own variables.

```json id=plot-level-expression
{
  "cells": [
    { "value": "a := 0.8", "slider": { "min": 0, "max": 1 } },
    { "value": "y = sin(x)" },
    { "value": "y = 1.5 * cos(x / 2) - 1" },
    { "value": "y = exp(-x^2 / 2) + 0.5" },
    {
      "value": "y = 0",
      "display": { "line-color": "gray", "line-opacity": 1, "line-dash": "dashed" }
    }
  ],
  "view": {
    "x-range": [-6, 6],
    "y-range": [-3, 2]
  },
  "display": {
    "line-opacity": "a",
    "line-color": "colormap(normalize(y), 'viridis')",
    "line-width": 3
  }
}
```

Each curve is colored by its own height. Drag `a` to fade them together. The dashed line
sets its own color and opacity, so it stays as it is.

A cell that cannot read the expression keeps its default color, and the plot reports how
many cells that was.

## Mix or adjust a color

A color can be computed from other colors and from sliders. Drag `a` to turn the hue of
the points and mix the circle from white to crimson.

```json id=display-fill-expression
{
  "view": { "x-range": [-4, 4], "y-range": [-3, 3] },
  "cells": [
    { "id": "a", "value": "a := 0.55", "slider": { "min": 0, "max": 1 } },
    {
      "value": "{ (2 * cos(k), 2 * sin(k)) : k in 0..5 }",
      "display": {
        "point-size": 18,
        "point-line-color": "black",
        "point-color": "oklch(0.75, 0.15, 360 * a)",
        "point-line-width": 2
      }
    },
    {
      "value": "circle((0, 0), 1)",
      "display": {
        "circle-line-color": "black",
        "circle-fill-color": "interpolateOklab(color('white'), color('crimson'), a)",
        "circle-fill-opacity": 1
      }
    }
  ]
}
```

- `color('gold')` is any CSS color. `rgb(r, g, b)`, `hsl(h, s, l)` and `oklch(L, C, h)`
  build one from numbers.
- `interpolateOklab(a, b, t)` mixes two colors.
- `lighten(c, k)`, `darken(c, k)` and `withAlpha(c, a)` adjust one.

You can also name a color, or write a function that returns one
([color functions](/language/color?s=color-functions)). To choose by the page's light
or dark scheme, write `if(@colorScheme == 'dark', …, …)`.

Reference: the color properties in the [display reference](/display), [Color](/language/color)
for `normalize`, `centered` and every form of a color, and the
[function reference](/functions) for every map. Next: [Draw a heatmap](/guide/color-fields).
