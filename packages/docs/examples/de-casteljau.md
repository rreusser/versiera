---
tags: [parametric, lists, points, sliders, editable, 2d]
order: 154.65
section: geometry
see: [points, drawings]
---

```json
{
  "view": { "x-range": [-6, 6], "y-range": [-7.2, 7.2], "aspect": 1 },
  "style": { "grid-major-visible": false },
  "cells": [
    { "text": "# De Casteljau's construction\n\nDrawing programs and outline fonts are built from Bézier curves like this orange one. The dark handles are its control points. The curve starts at the first, ends at the last, and is pulled toward the others without passing through them. Drag them to bend the curve. Then drag the orange handle at the bottom to move the parameter `s` from 0 to 1, and watch the construction lines find the point of the curve there. Lower `n` to use fewer control points." },
    { "value": "n := 6", "slider": { "min": 1, "max": 6, "step": 1 } },
    { "text": "The construction is linear interpolation, repeated. Mark the point a fraction `s` of the way along each leg of the control polygon. That gives $n$ points, one fewer than the control points. Join them and do the same again, until a single point is left. That point is $B(s)$, on the curve. One level of the construction is\n\n$$L'_k = (1 - s)\\,L_k + s\\,L_{k+1}, \\qquad k = 0, \\dots, \\operatorname{length}(L) - 2,$$\n\nwhich is the function `step(L)`. `orbit` repeats it and lists every level, so `L[1]` is the first level and `L[5]` the last. Level `j` is drawn in the color `hue[j - 1]`." },
    { "value": "P := [ Q[k] : k in 0..n ]" },
    { "value": "step(L) := [ (1 - s) * L[k] + s * L[k + 1] : k in 0..length(L) - 2 ]" },
    { "value": "L := orbit(step, P, 5)" },
    { "value": "hue := color(['#2ca02c', '#1f77b4', '#9467bd', '#e377c2', '#8c564b'])" },
    { "text": "Written out, each point of the curve is a weighted average of the control points, with the Bernstein polynomials as weights:\n\n$$B(t) = \\sum_{k=0}^{n} \\binom{n}{k}\\, t^k (1 - t)^{n-k}\\, P_k.$$\n\nThe weights are never negative and add up to $(t + 1 - t)^n = 1$. So the whole curve lies inside the convex hull of its control points, the smallest convex region that holds them all." },
    { "value": "B(t) := sum(binomial(n, k) * t^k * (1 - t)^(n - k) * P[k], k in 0..n)" },
    {
      "value": "[ Q[k] : k in n + 1..6 ]",
      "display": { "point-size": 9, "point-color": "#a0a0a0", "point-draggable": false }
    },
    { "value": "Q", "display": { "point-color": "#2c3e50" } },
    { "value": "(-4 + 8 * s, -4)", "display": { "point-color": "#ff7f0e" } },
    { "value": "B(s)", "display": { "point-size": 12, "point-color": "#ff7f0e", "point-draggable": false } },
    {
      "value": "{ L[j][k] : j in 1..n - 1, k in 0..n - j }",
      "display": { "point-size": 7, "point-color": "hue[j - 1]", "point-draggable": false }
    },
    {
      "value": "{ line(L[j]) : j in 1..n - 1 }",
      "display": { "line-color": "hue[j - 1]", "line-width": 1.5 }
    },
    { "value": "{ B(t) : 0 <= t <= 1 }", "display": { "line-color": "#ff7f0e", "line-width": 3 } },
    { "value": "line(P)", "display": { "line-color": "#8a8a8a", "line-width": 1.2, "line-dash": "dashed" } },
    { "value": "segment((-4, -4), (4, -4))", "display": { "line-color": "#8a8a8a", "line-width": 1.5 } },
    { "text": "The curve leaves each end along the control polygon. Its tangent is $n\\,(P_1 - P_0)$ at $s = 0$ and $n\\,(P_n - P_{n-1})$ at $s = 1$. This makes pieces easy to join. Put the last control point of one piece on the first of the next, with the legs on either side in one line, and the joined curve has no corner. [A NURBS curve](/examples/nurbs-curve) blends many pieces smoothly and adds weights." },
    { "value": "s := 0.891", "slider": { "min": 0, "max": 1 } },
    {
      "value": "Q := [(0.18, 0.5), (-1.8, -0.66), (-4.5, 3.17), (0.07, 6.5), (5.1, 1.85), (1.39, -3.27), (-3.88, -1.52)]",
      "editable": true
    }
  ]
}
```
