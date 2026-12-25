---
title: Color maps
kind: reference
topic: color
label: Color maps
summary: See every built-in color map, and which kind suits a number that runs from low to high, an angle, or a value with a middle
order: 15
---

`colormap(t, 'viridis')` is the color of a map at `t`, from 0 at its left end to 1 at its
right end. These are all the built-in maps, each beside the name to write.

```json id=colormaps size=tall
{
  "view": { "x-range": [-0.04, 1.5], "y-range": [-29, 1] },
  "style": {
    "grid-major-visible": false,
    "grid-minor-visible": false,
    "axis-visible": false,
    "frame-visible": false,
    "tick-visible": false,
    "label-visible": false
  },
  "cells": [
    {
      "value": "names := ['viridis', 'magma', 'inferno', 'plasma', 'cividis', 'turbo', 'cubehelix', 'gray', 'glacier', 'wheel', 'sinebow', 'rainbow', 'ember', 'coolwarm', 'spectral', 'rdbu', 'frostfireLight', 'redshiftLight', 'lanternLight', 'irisLight', 'frostfire', 'redshift', 'lantern', 'iris']"
    },
    { "value": "row(k) := -1 - k - if(k >= 9, 2, 0) - if(k >= 13, 2, 0)" },
    {
      "value": "{ (t, row(k)) : 0 <= t <= 1, k in 0..23 }",
      "display": { "line-color": "colormap(t, names[k])", "line-width": 18, "line-cap": "butt" }
    },
    {
      "value": "{ text(names[k], (1.04, row(k))) : k in 0..23 }",
      "display": { "text-anchor": "left", "text-size": 14 }
    },
    {
      "value": "[text('Sequential', (0, 0)), text('Cyclic', (0, -11)), text('Diverging', (0, -17))]",
      "display": { "text-anchor": "left", "text-size": 14, "text-opacity": 0.7 }
    }
  ]
}
```

## Sequential

A sequential map is for a value that runs from low to high.

- `viridis`, `magma`, `inferno`, `plasma` and `cividis` are perceptually uniform: equal
  steps in the value look like equal steps in color. `cividis` also reads the same with the
  commonest color-vision deficiencies.
- `turbo` is a smooth rainbow, vivid but not uniform.
- `cubehelix` gets steadily lighter, so it survives printing in gray.
- `viridis` is the default on a dark page, and `glacier` on a light one.

```text
colormap(normalize(@value), 'magma')
```

## Cyclic

A cyclic map begins and ends on the same color, so an angle has no seam where it wraps from
π to −π.

- `sinebow` is saturated. `rainbow` is softer and more even in lightness.
- `wheel` is the one a complex field uses for its phase.
- `ember` is blue and orange.

```text
colormap(fract(arg(@value) / (2 * pi)), 'sinebow')
```

## Diverging

A diverging map is for a value with a meaningful middle. `centered` puts 0 there.

- `coolwarm`, `spectral`, `rdbu` and the four maps whose names end in `Light` have a light
  middle, for a light page.
- `frostfire`, `redshift`, `lantern` and `iris` have a dark one. On a dark page, the
  extremes stand out and zero sinks into the background.
- The two ends of `lantern` differ even to a reader with red-green color blindness.

```text
colormap(centered(@value), 'coolwarm')
```

To color a drawing with a map, or to reverse one, see [Color a
drawing](/guide/color?s=color-by-a-number). To make your own from a list of colors, see
[gradients](/language/color).
