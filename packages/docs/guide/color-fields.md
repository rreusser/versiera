---
title: Draw a heatmap
kind: how-to
topic: color
label: Heatmaps
summary: Draw a function of x and y as color, choose the color map and its range, and place and style the level lines
order: 20
---

Write an expression in `x` and `y`, and it draws as a heatmap: a color at every point, with
level lines over it. You choose the color with an expression that reads `@value`, the
number at the point. This one uses a color map with a light middle, so you can see where
the number changes sign.

```json id=field-color-theme
{
  "view": { "x-range": [-4, 4], "y-range": [-3, 3] },
  "cells": [
    {
      "value": "sin(x) * cos(y) + x / 4",
      "display": { "scalar-field-color": "colormap(centered(@value), @diverging)" }
    }
  ]
}
```

`centered(@value)` fits a range around 0 to what is in view, and the legend shows the
range it found. [Color a drawing](/guide/color) covers color maps and `normalize`.

## Color a heatmap

Write the color in `scalar-field-color`. In the editor, click the cell's style button
:icon-style:, and click **ƒ** beside **Color**. Without one, a field draws
`colormap(normalize(@value))`, the theme's default map fitted to the view. The names
`@sequential`, `@diverging` and `@cyclic` pick the theme's map of each kind. To use one
palette in every theme, name one of the [color maps](/guide/color-maps), such as
`'magma'`.

To pin the range, write both ends in `normalize`. To reverse a map, subtract from 1.

```json id=field-color-reversed
{
  "view": { "x-range": [-4, 4], "y-range": [-3, 3] },
  "cells": [
    {
      "value": "sin(x) * cos(y)",
      "display": {
        "scalar-field-color": "colormap(1 - normalize(@value, -1, 1), 'magma')",
        "scalar-field-contour-color": "colormap(if(@value > 0.7, 1, 0), 'gray')"
      }
    }
  ]
}
```

Magma now runs from bright at −1 to dark at 1. The color of the level lines is an
expression too, and here they turn white where the fill is darkest.

A legend is drawn when the color is a map of one `normalize` or `centered` of `@value`.

> **Note** Where the color is undefined, the pixel is not drawn and what lies under the
> field shows through.

A function of `x` alone is drawn as a curve. Set `"type": "scalar-field"` to draw it as a
heatmap instead, in vertical stripes.

## Style the level lines

The lines have a color, a width, an opacity and a halo, in the properties that start
with `scalar-field-contour-`, or under **Contours** in the style panel :icon-style:. They are black at half opacity until you set them.

```json id=field-contour-style
{
  "view": { "x-range": [-4, 4], "y-range": [-3, 3] },
  "cells": [
    { "value": "o := 1", "slider": { "min": 0, "max": 1 } },
    {
      "value": "sin(x) * cos(y)",
      "display": {
        "scalar-field-color": "colormap(normalize(@value), 'cividis')",
        "scalar-field-contour-color": "crimson",
        "scalar-field-contour-width": 2,
        "scalar-field-contour-opacity": "o",
        "scalar-field-contour-halo-width": 1.5
      }
    }
  ]
}
```

Drag `o` to fade the lines. At 0 they are gone.

## Choose where the level lines fall

By default the lines follow the zoom. They sit at round values, and finer ones appear as
you zoom in. To keep the same lines at every zoom, turn `scalar-field-adaptive` off. The
lines are then the multiples of `scalar-field-contour-step`, shifted by
`scalar-field-contour-offset`.

```json id=field-contour-step
{
  "view": { "x-range": [-4, 4], "y-range": [-3, 3], "aspect": 1 },
  "cells": [
    {
      "value": "x^2 + y^2",
      "display": {
        "scalar-field-color": "colormap(normalize(@value, 0, 25))",
        "scalar-field-adaptive": false,
        "scalar-field-contour-step": 1,
        "scalar-field-contour-offset": "h"
      }
    },
    { "value": "h := 0.5", "slider": { "min": 0, "max": 1 } }
  ]
}
```

Drag `h`, the offset, and the rings move outward from one whole number to the next.

To draw lines at particular values, list them in `scalar-field-contour-levels`. With a
step of 0 the listed lines are the only ones.

```json id=field-contour-levels
{
  "view": { "x-range": [-4, 4], "y-range": [-3, 3] },
  "cells": [
    { "value": "a := 0.5", "slider": { "min": -1, "max": 1 } },
    {
      "value": "sin(x) * cos(y)",
      "display": {
        "scalar-field-color": "colormap(normalize(@value, -1, 1), @diverging)",
        "scalar-field-contour-step": 0,
        "scalar-field-contour-levels": "[0, a]",
        "scalar-field-contour-color": "white",
        "scalar-field-contour-width": 2,
        "scalar-field-contour-opacity": 1
      }
    }
  ]
}
```

Drag `a` and its line moves. The list may be an expression of any length, such as
`"[ k / 10 : k in 1..9 ]"`.

## Draw only the level lines

Set the fill to `"none"`, and give the lines a color and full opacity. If the color is an
expression of `@value`, each line takes the color of its level.

```text
"display": {
  "scalar-field-color": "none",
  "scalar-field-contour-color": "colormap(centered(@value), 'coolwarm')",
  "scalar-field-contour-opacity": 1
}
```

## Shade a heatmap in bands

Set `scalar-field-shading-strength` above 0 to lighten and darken the fill between level
lines. `scalar-field-shading-exponent` sets how sharp the edge of each band is.

```text
"display": { "scalar-field-shading-strength": 0.75 }
```

Reference: the [scalar field properties](/display?drawing=scalar-field). `normalize`,
`centered` and legends are in [Color](/language/color). A heatmap is computed on the GPU,
and [Where a drawing is computed](/guide/cpu-and-gpu?s=a-heatmap-or-a-complex-field) says
how far to trust its picture. Next: [Draw a complex field](/guide/complex-fields).
