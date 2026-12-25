---
title: Set the view, the grid and the axes
kind: how-to
topic: drawing
label: View and axes
summary: Choose the window a plot opens on, keep circles round, set the grid's step and label the axes
order: 40
---

The plot's `view` sets the part of the plane it opens on, and its `style` sets how the
grid and axes look. This plot opens on two periods of the sine, with a grid line at every
multiple of $\pi/2$. Click **JSON** above a figure's cells to see both.

```json id=grid-step-pi
{
  "view": {
    "x-range": ["-2 * pi", "2 * pi"],
    "y-range": [-1.5, 1.5]
  },
  "style": { "grid-step-x": "pi/2" },
  "cells": [{ "value": "y = sin(x)" }]
}
```

In the [full editor](/editor), **Plot settings** :icon-plot-settings: at the top of the page
has the same settings ([Set the view and the plot's style](/guide/editor?s=set-the-view-and-the-plot-s-style)).

## Set the window

Give each range as `[low, high]`. A range you leave out is fitted to what the plot draws.

```json id=sine-wave size=small
{
  "view": { "x-range": [-6.5, 6.5], "y-range": [-1.5, 1.5] },
  "cells": [{ "value": "y = sin(x)" }]
}
```

This is only where the plot starts. The reader can drag to pan, scroll or pinch to zoom,
and double-click to come back. Dragging or scrolling over the tick labels moves that axis
alone.

## Keep circles round

Set `"aspect": 1` to make a unit the same length in both directions. Without it, the two
ranges fill the plot and a circle can look like an ellipse.

```json id=aspect-locked-circle
{
  "view": {
    "x-range": [-2.5, 2.5],
    "y-range": [-2.5, 2.5],
    "aspect": 1
  },
  "cells": [{ "value": "y = sqrt(4 - x * x)" }, { "value": "y = -sqrt(4 - x * x)" }]
}
```

When the plot's shape does not match the ranges, one of them is widened, so everything you
asked for stays in view.

## Write a range as an expression

A range end or `aspect` can be an expression of constants, in quotes.

```text
"view": { "x-range": ["-2 * pi", "2 * pi"] }
```

> **Limit** A view value cannot use a slider or a name from another cell.

## Set the grid's step

The grid chooses its own step as you zoom. To fix it, set `grid-step-x` or `grid-step-y`
in `style`. The lines then sit at multiples of the step, and a step such as `"pi/2"` labels
them `π/2`, `π`, `3π/2`.

```text
"style": { "grid-step-x": "pi/2" }
```

If you zoom far out, the plot skips lines to keep them apart.

## Fade grid lines in as you zoom

Set `"grid-fade": true` and grid lines fade in and out as the step changes, instead of
appearing at once. Zoom this plot slowly to see it.

```json id=grid-fade
{
  "view": {
    "x-range": [-16, 16],
    "y-range": [-6, 6]
  },
  "style": { "grid-fade": true },
  "cells": [{ "value": "y = 5 * sin(x / 3)" }]
}
```

## Label the axes

Name the axes in `view.axes`. Your cells then use those names, and the plot labels the
axes with them. To show other text, set `axis-label-x` or `axis-label-y`.

```json id=axis-labels
{
  "view": {
    "x-range": [0, 12],
    "y-range": [-1.2, 1.2],
    "axes": ["t", "u"]
  },
  "cells": [{ "value": "u = exp(-t / 4) * cos(2 * t)" }],
  "style": { "axis-label-x": "time (s)" }
}
```

With the [TeX typesetter](/api?s=plotcreateoptions) loaded, as on this site, a label can
be a formula such as `"$\\theta$"`. Set `"axis-label-visible": false` to hide the labels.

## Swap the axes of one cell

Set `"axes": ["y", "x"]` in a cell's `display` to turn that cell on its side. Both cells
below are `y = sin(k * x)`.

```json id=swapped-axes
{
  "view": {
    "x-range": [-4, 4],
    "y-range": [-4, 4],
    "aspect": 1
  },
  "cells": [
    { "value": "y = sin(k * x)" },
    {
      "value": "y = sin(k * x)",
      "display": {
        "axes": ["y", "x"]
      }
    },
    { "value": "k := 1.5", "slider": { "min": 0.2, "max": 3 } }
  ]
}
```

Drag `k`. The two curves stay reflections of each other in the line $y = x$.

## Give the plot a theme

A theme is a ready-made set of `style` values. Choose one in the editor under **Plot
settings ▸ Theme**, and its values are written into `style`, where you can change them.

```json id=plot-theme
{
  "view": { "x-range": [-4, 4], "y-range": [-1.6, 1.6] },
  "cells": [{ "value": "y = sin(x)" }, { "value": "y = cos(2 * x) / 2" }, { "value": "y = x / 4" }],
  "display": { "line-width": 3 },
  "style": {
    "background": "#8fc7ea",
    "grid-major-color": "#00000000",
    "grid-minor-color": "#00000000",
    "axis-color": "#1a1a1a",
    "frame-color": "#1a1a1a",
    "tick-color": "#1a1a1a",
    "label-color": "#1a1a1a",
    "label-halo-color": "#8fc7ea",
    "line-colors": ["#b0161e", "#8a4a00", "#1a1a1a", "#4b2a7a", "#1f5a30", "#7a1f5c"]
  }
}
```

The [style reference](/display?s=themes) lists the themes and their colors.

Reference: [`view`](/definition?s=view), [`aspect`](/definition?s=view-aspect) and
[`axes`](/definition?s=view-axes), and the grid and axis keys in the [style
properties](/display?s=style). Next: [Draw a piecewise function](/guide/piecewise).
