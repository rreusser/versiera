---
tags: [complex, drawings, points, sets, sliders, 2d]
order: 155.0
section: geometry
see: [drawings, points]
draft: true
---

```json
{
  "view": { "x-range": [-2.6, 2.6], "y-range": [-2.3, 2.3], "aspect": 1 },
  "style": { "grid-major-visible": false },
  "cells": [
    {
      "text": "# Poncelet's porism\n\nOne circle lies inside another. From a point on the outer circle, draw the tangent to the inner one, follow it to where it meets the outer circle again, and repeat. The path closes into a triangle here, and Poncelet's porism says that it then closes from *every* starting point. Drag the red handle around the outer circle, and the triangle turns but never opens. Drag the blue handle to move or resize the inner circle, and the path opens into a chain of chords that does not close. `n` is the number of steps drawn."
    },
    { "value": "n := 3", "slider": { "min": 1, "max": 30, "step": 1 } },
    {
      "text": "Whether the path closes depends only on the two circles. For a triangle the condition is Euler's relation between its circumradius, its inradius and the distance between their centers,\n\n$$R^2 - 2Rr = d^2,$$\n\nwhich the starting values meet, with $R = 2$, $r = 0.8$ and $d = \\sqrt{0.8}$. For a quadrilateral it is Fuss's relation,\n\n$$(R^2 - d^2)^2 = 2r^2(R^2 + d^2).$$\n\nSet $n = 4$, $d = 0.8$ and $r = 1.102974$ (`d` and `r` are at the bottom), and the path closes into a quadrilateral from every start. With `n` larger than the number of sides the path goes around again on top of itself."
    },
    { "value": "R := 2" },
    {
      "text": "A step is a function of a point $P$ on the outer circle, which has radius $R$ and is centered at the origin. The inner circle has radius `r` and center `d` on the real axis. The tangent from $P$ leaves at the angle $\\arcsin(r/|d - P|)$ to the line from $P$ to the center, always on the same side, so it runs in the direction\n\n$$u = \\frac{d - P}{|d - P|}\\, e^{i \\arcsin(r / |d - P|)}.$$\n\nThe line $P + s u$ meets the circle $|z| = R$ again at $s = -2\\,\\mathrm{Re}(\\bar P u)$. `orbit(step, P0, n)` is the list of `P0` and the `n` points that follow it."
    },
    { "value": "u(P) := (d - P) / abs(d - P) * exp(i * asin(r / abs(d - P)))" },
    { "value": "step(P) := P - 2 * re(conj(P) * u(P)) * u(P)" },
    { "value": "P0 := R * exp(i * t0)" },
    { "value": "Q := orbit(step, P0, n)" },
    { "value": "P0", "display": { "point-color": "#c0392b" } },
    { "value": "(d, r)", "display": { "point-color": "#2e86c1" } },
    {
      "value": "{ Q[k] : k in 1..n }",
      "display": { "point-size": 7, "point-color": "#c0392b", "point-draggable": false }
    },
    {
      "value": "{ segment(Q[k], Q[k + 1]) : k in 0..n - 1 }",
      "display": { "line-color": "#c0392b", "line-width": 2 }
    },
    {
      "value": "circle((d, 0), r)",
      "display": { "circle-line-color": "#2e86c1", "circle-line-width": 2 }
    },
    {
      "value": "circle((0, 0), R)",
      "display": { "circle-line-color": "#8a8a8a", "circle-line-width": 2 }
    },
    {
      "text": "In the right coordinate on the outer circle, an elliptic integral, each step is a rotation by a fixed amount that depends only on the circles. A rotation that comes back after `n` steps does so from every starting point. [The Steiner chain](/examples/steiner-chain) is a similar theorem, with circles in place of chords."
    },
    { "value": "t0 := 1.9", "slider": { "min": -3.1416, "max": 3.1416 } },
    { "value": "d := 0.894427191", "slider": { "min": -1.5, "max": 1.5 } },
    { "value": "r := 0.8", "slider": { "min": 0.1, "max": 1.6 } }
  ]
}
```
