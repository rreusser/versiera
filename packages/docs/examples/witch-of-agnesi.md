---
tags: [explicit, implicit, drawings, points, sliders, animation, 2d]
order: 154
section: covers
see: [animate, points, drawings]
---

```json
{
  "view": { "x-range": [-5.9, 5.9], "y-range": [-6.7, 11.3], "aspect": 1 },
  "style": {
    "background": "#f3e2a9",
    "grid-major-visible": false,
    "grid-minor-visible": false,
    "frame-visible": true,
    "axis-color": "#33281f",
    "axis-width": 4,
    "tick-color": "#33281f",
    "label-color": "#33281f",
    "grid-step-x": 2,
    "grid-step-y": 2,
    "frame-color": "#33281f",
    "frame-width": 4
  },
  "cells": [
    { "text": "# The Witch of Agnesi\n\nThis is the witch of Agnesi, built the way Maria Agnesi described it in 1748. Take the circle of diameter `OM = 2a` resting on the origin `O`, and the line `y = 2a` that touches it at `M`. A ray from `O` meets the circle at `A` and the line at `N`. The point `P`, with the `x` of `N` and the `y` of `A`, lies on the curve. Drag `theta` to turn the ray, and `P` traces the curve out." },
    { "value": "theta := 1.43", "slider": { "min": 0, "max": 6.28318530718 } },
    { "value": "a := 2" },
    { "value": "(q, r) := a * (sin(theta), 1 - cos(theta))" },
    { "value": "h := 2 * a * q / r" },
    { "value": "A := (q, r)" },
    { "value": "N := (h, 2 * a)" },
    { "value": "P := (h, r)" },
    { "value": "witch(x) := 8 * a^3 / (x^2 + 4 * a^2)" },
    { "value": "ray(x) := 2 * a * x / h" },
    { "text": "If `A = (q, r)`, similar triangles put `N` at `x = 2a·q/r`. The triangle `A P N` has its right angle at `P`. When the ray passes the top and points left, the triangle turns over to the other side." },
    {
      "value": "tex('\\textsf{The Witch of Agnesi}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [16, 14],
        "text-size": 23,
        "text-color": "#33281f",
        "text-halo-width": 4,
        "text-halo-color": "#f3e2a9"
      }
    },
    {
      "value": "tex('y = \\frac{8a^3}{x^2 + 4a^2}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [16, 52],
        "text-size": 27,
        "text-color": "#33281f",
        "text-halo-width": 4,
        "text-halo-color": "#f3e2a9"
      }
    },
    {
      "value": "{ tex('O', (0, 0)), tex('A', A) }",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [6, 6],
        "text-size": 18,
        "text-color": "#33281f",
        "text-halo-width": 3,
        "text-halo-color": "#f3e2a9b3"
      }
    },
    {
      "value": "{ tex('N', N), tex('M', (0, 2 * a)) }",
      "display": {
        "text-anchor": "bottom-left",
        "text-offset": [6, -6],
        "text-size": 18,
        "text-color": "#33281f",
        "text-halo-width": 3,
        "text-halo-color": "#f3e2a9b3"
      }
    },
    {
      "value": "tex('P', P)",
      "display": {
        "text-anchor": "bottom-left",
        "text-offset": [8, -6],
        "text-size": 18,
        "text-color": "#33281f",
        "text-halo-width": 3,
        "text-halo-color": "#f3e2a9b3"
      }
    },
    { "value": "{ A, N, P }", "display": { "point-color": "#33281f" } },
    { "value": "{ (0, 0), (0, 2 * a) }", "display": { "point-size": 11, "point-color": "#33281f" } },
    { "value": "y = witch(x)", "display": { "line-width": 4, "line-color": "#33281f" } },
    { "value": "x^2 + (y - a)^2 = a^2", "display": { "line-width": 4, "line-color": "#33281f" } },
    { "value": "y = 2 * a", "display": { "line-width": 4, "line-color": "#33281f" } },
    { "value": "y = 0", "display": { "line-width": 4, "line-color": "#33281f" } },
    { "value": "segment((0, 0), N)", "display": { "line-width": 4, "line-color": "#33281f" } },
    { "value": "x = h", "display": { "line-width": 4, "line-color": "#33281f" } },
    {
      "value": "polygon(A, P, N)",
      "display": { "polygon-fill-opacity": 0, "polygon-line-color": "#33281f", "polygon-line-width": 4 }
    },
    { "text": "Each region of the picture has a number, which picks its color from `paint`." },
    { "value": "paint := color(['#6f7d2c', '#e0482b', '#6cc3e0', '#f5b82e', '#2e5e8c', '#6f7d2c'])" },
    {
      "value": "if(y <= 2 * a, if(x^2 + (y - a)^2 <= a^2, 3, if(y < 0, 0, if(x >= min(q, h) && x <= max(q, h) && y >= r && y <= ray(x), if(y <= witch(x), 4, 5), if(y <= witch(x), 1, 2)))))",
      "display": { "scalar-field-color": "paint[@value]", "scalar-field-contour-step": 0, "scalar-field-legend": false }
    }
  ]
}
```
