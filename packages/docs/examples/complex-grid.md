---
tags: [complex, parametric, sets, sliders, 2d]
order: 214
section: complex
see: [points]
---

```json
{
  "view": { "x-range": [-15, 15], "aspect": 1 },
  "cells": [
    { "text": "# A grid bent by a power\n\nThe curves are a square grid after the map $w = z^n$. They still cross at right angles everywhere except the origin, because the map is conformal. Drag `n` to bend the grid, or drag the marked point, which is the image of $3i$ and sets `n` too. At $n = 2$ the straight lines have become two families of parabolas." },
    { "value": "n := 1.333", "slider": { "min": 0.25, "max": 2 } },
    { "value": "w(z) := z**n" },
    {
      "value": "tex('w = z^{${n}}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [12, 12],
        "text-size": 20,
        "text-halo-width": 3,
        "text-digits": 3
      }
    },
    { "value": "w(3i)" },
    { "text": "Each cell below is a family of curves. One parameter runs over an interval and draws a line, and the other steps through the integers and picks which line. The vertical lines are cut in two at the real axis, because a fractional power jumps across the negative reals.\n\nReplace $z^n$ with `exp(z / 3)` and the grid becomes polar. Vertical lines turn into circles and horizontal lines into rays." },
    { "value": "{ w(u + v*i) : -10 < u < 10, v in -10..10..1 }", "display": { "line-color": "#3b8fe6" } },
    {
      "value": "{ w(u + side*s*i) : 0 < s < 10, u in -10..10..1, side in [-1, 1] }",
      "display": { "line-color": "#3b8fe6" }
    }
  ]
}
```
