---
tags: [implicit, scalar-field, heatmap, sliders, 2d]
order: 115
section: waves
see: [color-fields, omit]
---

```json
{
  "view": { "x-range": [-1.23, 1.23], "y-range": [-1.11, 1.11], "aspect": 1 },
  "style": { "grid-major-visible": false, "frame-visible": false, "tick-visible": false, "label-visible": false },
  "cells": [
    { "text": "# Chladni figures\n\nSand sprinkled on a vibrating metal plate gathers along the nodal lines, which do not move, and draws a Chladni figure. The thin curves are the nodal lines of a square plate vibrating in mode `(n, m)`. The shading is the plate's displacement at one instant, warm where it is up and cool where it is down. Change `n` and `m` to step through the figures." },
    { "value": "n := 5", "slider": { "min": 1, "max": 9, "step": 1 } },
    { "value": "m := 2", "slider": { "min": 1, "max": 9, "step": 1 } },
    { "text": "Ernst Chladni bowed brass plates and published these patterns in 1787. A good approximation for a square plate of side 2 adds two standing waves with the wave numbers swapped,\n\n$$u(x, y) = \\cos(n\\pi x)\\cos(m\\pi y) - \\cos(m\\pi x)\\cos(n\\pi y).$$\n\nThe plate is square, so swapping `n` and `m` does not change the frequency, and any mixture of the two waves is also a mode. This one changes sign when `x` and `y` are swapped, so both diagonals are always nodal lines. The more wavelengths fit on the plate, the higher the note and the finer the pattern. When `n = m` the two terms cancel and nothing is drawn." },
    { "value": "u(p, q) := cos(n * pi * p) * cos(m * pi * q) - cos(m * pi * p) * cos(n * pi * q)" },
    {
      "value": "u(x, y) = 0",
      "display": { "line-width": 1, "omit": "abs(x) > 1 || abs(y) > 1", "line-color": "withAlpha(@foreground, 0.6)" }
    },
    {
      "value": "polygon((-1, -1), (1, -1), (1, 1), (-1, 1))",
      "display": { "polygon-fill-opacity": 0, "polygon-line-color": "#8a8a8a", "polygon-line-width": 2 }
    },
    {
      "value": "u(x, y)",
      "display": {
        "scalar-field-color": "colormap(normalize(@value, -2, 2), @diverging)",
        "scalar-field-contour-step": 0,
        "scalar-field-legend": false,
        "omit": "abs(x) > 1 || abs(y) > 1"
      }
    }
  ]
}
```
