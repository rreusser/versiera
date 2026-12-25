---
tags: [explicit, drawings, tex, points, sliders, 2d]
order: 154.8
section: geometry
see: [display, drawings]
---

```json
{
  "view": { "x-range": [-2.2, 2.2], "y-range": [-1.25, 2.05] },
  "cells": [
    { "text": "# Taylor polynomials and the radius of convergence\n\nThe function `1/(1 + x²)` (thick gray) is smooth on the whole real line, and its Taylor series at 0 is the geometric series in `−x²`:\n\n$$\\frac{1}{1+x^2} = 1 - x^2 + x^4 - x^6 + \\cdots = \\sum_{k=0}^{\\infty} (-1)^k x^{2k}.$$\n\nDrag `n` to raise the degree `2n` of the Taylor polynomial (blue; the dashed curve is the one before it). Inside `|x| < 1` (shaded) the polynomials close in on the function. Outside, they swing away, up and down by turns, however many terms are taken. At `x = ±1` itself (the white points) the partial sums are `1 − 1 + 1 − ⋯`, which flip between 1 and 0 and never settle." },
    { "value": "n := 4", "slider": { "min": 0, "max": 15, "step": 1 } },
    {
      "value": "tex('T_{${2 * n}}(x) = \\sum_{k=0}^{${n}} (-1)^k x^{2k}', view(0.5, 1))",
      "display": { "text-anchor": "top", "text-offset": [0, 12], "text-size": 20, "text-halo-width": 4 }
    },
    { "value": "T(t, m) := sum((-1)^k * t^(2 * k), k in 0..m)" },
    {
      "value": "{ (k, T(k, n)) : k in -1..1..2 }",
      "display": {
        "point-size": 12,
        "point-line-color": "#3a86ff",
        "point-color": "#ffffff",
        "point-line-width": 2.5,
        "point-draggable": false
      }
    },
    { "value": "y = T(x, n)", "display": { "line-color": "#3a86ff", "line-width": 3 } },
    { "value": "y = T(x, n - 1)", "display": { "line-color": "#3a86ff", "line-dash": "dashed", "line-opacity": 0.6 } },
    { "value": "y = 1 / (1 + x^2)", "display": { "line-color": "#8a8a8a", "line-width": 6, "line-opacity": 0.7 } },
    { "text": "Nothing on the real line explains the wall at `|x| = 1`, because the function has no singularity there. The reason is in the complex plane. A power series converges on a disc, and the disc grows until it meets a singularity. `1/(1 + z²)` has poles at `z = ±i`, a distance 1 from the origin, so the radius of convergence is 1 in every direction, including along the real line.\n\nThe closed form of the partial sum, `(1 − (−x²)ⁿ⁺¹)/(1 + x²)`, shows the wall directly. The error is `(−x²)ⁿ⁺¹/(1 + x²)`, and it shrinks as `n` grows exactly when `x² < 1`." },
    {
      "value": "tex('\\text{radius of convergence 1}', view(1, 0))",
      "display": { "text-anchor": "bottom-right", "text-offset": [-15, -15], "text-size": 24, "text-halo-width": 3 }
    },
    { "value": "x = [-1, 1]", "display": { "line-color": "#2a9d8f", "line-width": 1.5, "line-dash": "dashed" } },
    {
      "value": "polygon((-1, -10), (1, -10), (1, 10), (-1, 10))",
      "display": {
        "polygon-line-width": 0,
        "polygon-fill-color": "#2a9d8f",
        "polygon-opacity": 0.12
      }
    }
  ]
}
```
