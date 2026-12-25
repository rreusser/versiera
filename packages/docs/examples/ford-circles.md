---
tags: [sets, drawings, sliders, 2d]
order: 155.15
section: covers
see: [drawings, color]
---

```json
{
  "view": { "x-range": [-0.02, 1.02], "y-range": [-0.27, 0.79], "aspect": 1 },
  "style": {
    "background": "#5d4384",
    "grid-major-visible": false,
    "grid-minor-visible": false,
    "frame-visible": true,
    "frame-color": "#f6ecd6",
    "frame-width": 3,
    "axis-color": "#f6ecd6",
    "axis-width": 3,
    "tick-color": "#f6ecd6",
    "label-color": "#f6ecd6"
  },
  "cells": [
    { "text": "# Ford circles\n\nOver every fraction $p/q$ in lowest terms sits a circle of diameter $1/q^2$, resting on the number line. No two overlap, and two touch exactly when $|p\\,q' - p'q| = 1$. Raise `N`, the largest denominator, and zoom in. The gaps keep filling with smaller circles." },
    {
      "value": "tex('\\textsf{Ford Circles}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [16, 14],
        "text-size": 23,
        "text-color": "#ffffff",
        "text-halo-width": 0,
        "text-halo-color": "#efe3c8"
      }
    },
    {
      "value": "tex('d_{p/q} = \\frac{1}{q^2}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [16, 52],
        "text-size": 27,
        "text-color": "#ffffff",
        "text-halo-width": 0,
        "text-halo-color": "#efe3c8"
      }
    },
    {
      "value": "{ tex('\\frac{${p}}{${q}}', (p / q, 0)) : q in 1..4, p in 0..q, gcd(p, q) == 1 }",
      "display": {
        "text-anchor": "top",
        "text-offset": [0, 10],
        "text-size": 20,
        "text-color": "#efe3c8",
        "text-halo-width": 0
      }
    },
    { "value": "N := 20", "slider": { "min": 1, "max": 40, "step": 1 } },
    { "text": "Between two touching circles over $a/b$ and $c/d$, the largest that fits sits over $(a + c)/(b + d)$, the fraction with the smallest denominator between them ([Ford 1938](https://doi.org/10.2307/2302799)).\n\nThe set below takes each pair `p`, `q` up to `N` and keeps those with no common factor, so that each fraction is counted once. The color goes by the denominator." },
    { "value": "ford(p, q) := circle((p / q, 1 / (2 * q^2)), 1 / (2 * q^2))" },
    { "value": "paint := color(['#386ca3', '#369290', '#399354', '#8ab94c', '#e1c22d', '#db7e33', '#c83c3c', '#df96bb'])" },
    {
      "value": "{ ford(p, q) : q in 1..N, p in 0..q, gcd(p, q) == 1 }",
      "display": {
        "circle-fill-color": "paint[mod(q - 1, 8)]",
        "circle-fill-opacity": 1,
        "circle-line-color": "#dddddd",
        "circle-line-width": "min(2.5, 75 / q^2)"
      }
    },
    { "text": "[The Steiner chain](/examples/steiner-chain) is another packing of tangent circles." },
    { "value": "y = 0", "display": { "line-color": "#dddddd", "line-width": 2 } },
    {
      "value": "polygon((-2, 0), (3, 0), (3, -3), (-2, -3))",
      "display": { "polygon-fill-color": "#3d2a5c", "polygon-line-width": 0 }
    }
  ]
}
```
