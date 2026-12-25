---
tags: [implicit, explicit, scalar-field, drawings, tex, points, sliders, 2d]
order: 137
section: waves
see: [points, omit]
draft: true
---

```json
{
  "view": { "x-range": [-4.4, 8], "y-range": [-1.3, 11.3] },
  "style": { "grid-major-visible": false },
  "cells": [
    {
      "text": "# Bands and gaps in a crystal\n\nAn electron moves through a one-dimensional crystal, a row of thin barriers one lattice spacing `a` apart. Only energies in the shaded bands are allowed. In the gaps between them, no wave can travel. Drag the red handle beside the wave to choose an energy, and the gray one along the bottom to make the barriers stronger. At `P = 0` the gaps close and the electron is free. For large `P` the bands shrink to thin lines."
    },
    {
      "text": "Each barrier is a delta function. Between barriers the wave is a sum of sines of wavenumber $\\alpha$, with energy $E = \\alpha^2$, and at a barrier its slope jumps in proportion to its value. By Bloch's theorem, a bounded wave is multiplied by a phase $e^{ika}$ from one cell to the next. Matching across a barrier gives the Kronig–Penney condition\n\n$$\\cos ka = f(E) = \\cos \\alpha a + P\\,\\frac{\\sin \\alpha a}{\\alpha a},$$\n\nwhich has a real $k$ only where $|f(E)| \\le 1$. Energies here are in units of $\\pi^2/a^2$, so $\\alpha a = \\pi\\sqrt E$."
    },
    { "value": "alpha(E) := pi * sqrt(E)" },
    { "value": "f(E) := cos(alpha(E)) + P * sin(alpha(E)) / alpha(E)" },
    {
      "text": "The three panels share the energy axis. The red dots mark the chosen energy `E0` on each."
    },
    { "value": "X0 := -2.9" },
    { "value": "X1 := 1.7" },
    { "value": "(X1 - 0.3, E0)", "display": { "point-color": "#c0392b" } },
    { "value": "(X1 + P / 2, -0.8)", "display": { "point-color": "#6c757d" } },
    {
      "value": "([1, -1] * th / pi, E0)",
      "display": {
        "point-size": 8,
        "point-color": "#c0392b",
        "point-draggable": false,
        "omit": "abs(f(E0)) > 1"
      }
    },
    {
      "value": "(X0 + 0.5 * clamp(f(E0), -2.4, 2.4), E0)",
      "display": { "point-size": 8, "point-color": "#c0392b", "point-draggable": false }
    },
    {
      "text": "On the left is $f(E)$, drawn sideways. The bands are where it lies between the dashed lines at $\\pm 1$. In the middle is the band structure, the energies against $k$ from $-\\pi/a$ to $\\pi/a$. The dashed parabolas are the free electron's energies, folded into the same range. The bands follow them except at the edges, where the crystal opens a gap."
    },
    {
      "value": "x = X0 + 0.5 * clamp(f(y), -2.4, 2.4)",
      "display": { "line-color": "#1f77b4", "line-width": 2.5 }
    },
    {
      "value": "{ segment((X0 + 0.5 * s, -0.2), (X0 + 0.5 * s, 10.6)) : s in -1..1..2 }",
      "display": { "line-color": "#8a8a8a", "line-width": 1.2, "line-dash": "dashed" }
    },
    {
      "value": "abs(x) = acos(f(y)) / pi",
      "display": { "line-color": "#1f77b4", "line-width": 3 }
    },
    {
      "value": "{ (t, (t + 2 * m)^2) : m in -2..2, -1 <= t <= 1 }",
      "display": { "line-color": "#8a8a8a", "line-width": 1.5, "line-dash": "dashed" }
    },
    {
      "folder": "Labels",
      "collapsed": true,
      "cells": [
        {
          "value": "[tex('f(E)', (X0, 10.9)), tex('E(k)', (0, 10.9)), tex('\\psi(x)', (X1 + 3, 10.9))]",
          "display": { "text-anchor": "center", "text-size": 16 }
        },
        {
          "value": "[tex('-\\pi/a', (-1, -0.2)), tex('\\pi/a', (1, -0.2)), tex('\\pm 1', (X0 + 0.5, -0.2))]",
          "display": { "text-anchor": "top", "text-size": 16 }
        }
      ]
    },
    {
      "text": "On the right is the wave across six cells, with its real part in blue and its imaginary part in orange. From each cell to the next it is multiplied by $\\lambda$, a root of $\\lambda + 1/\\lambda = 2f(E)$. In a band, $\\lambda = e^{\\pm ika}$ and the wave keeps its size. In a gap $\\lambda$ is real, so every solution grows without bound in one direction or the other. The growing one is drawn, scaled so that the last cell fits."
    },
    { "value": "th := acos(clamp(f(E0), -1, 1))" },
    { "value": "rho := max(1, abs(f(E0)) + sqrt(max(f(E0)^2 - 1, 0)))" },
    { "value": "al := alpha(E0)" },
    {
      "value": "I := (1 + rho^2) * (1 / 2 - sin(2 * al) / (4 * al)) + rho * cos(th) * (sin(al) / al - cos(al))"
    },
    { "text": "`th` and `rho` are the phase and size of $\\lambda$." },
    { "value": "amp(s) := rho^(floor(s) - 5) / sqrt(I)" },
    {
      "value": "psi(s) := amp(s) * (exp(i * floor(s) * th) * sin(al * (1 - fract(s))) + rho * exp(i * (floor(s) + 1) * th) * sin(al * fract(s)))"
    },
    { "value": "h := 0.45" },
    {
      "value": "{ segment((X1 + n, -0.2), (X1 + n, 10.6)) : n in 0..6 }",
      "display": {
        "line-color": "#8a8a8a",
        "line-width": "0.5 + P / 3",
        "line-cap": "butt",
        "line-opacity": 0.5
      }
    },
    {
      "value": "{ (X1 + s, E0 + h * im(psi(s))) : 0 <= s <= 6 }",
      "display": { "line-color": "#ff7f0e", "line-width": 2 }
    },
    {
      "value": "{ (X1 + s, E0 + h * re(psi(s))) : 0 <= s <= 6 }",
      "display": { "line-color": "#1f77b4", "line-width": 2.5 }
    },
    {
      "value": "segment((-4.4, E0), (X1 + 6, E0))",
      "display": { "line-color": "#c0392b", "line-width": 1, "line-dash": "dashed" }
    },
    {
      "value": "segment((X1, -0.8), (X1 + 6, -0.8))",
      "display": { "line-color": "#8a8a8a", "line-width": 1.5 }
    },
    {
      "value": "tex('P', (X1 + 6, -0.8))",
      "display": { "text-anchor": "bottom", "text-offset": [0, -6], "text-size": 16 }
    },
    {
      "value": "f(y) + 0 * x",
      "display": {
        "scalar-field-color": "#2a9d8f",
        "scalar-field-opacity": 0.14,
        "scalar-field-legend": false,
        "scalar-field-contour-step": 0,
        "omit": "abs(f(y)) > 1"
      }
    },
    {
      "text": "The gaps open where the electron's wave fits the lattice exactly, at $ka = \\pm\\pi$. Every barrier then reflects in step, and the waves running left and right combine into two standing waves with different energies. One has a node on every barrier and does not feel them, so its energy is the free level $E = n^2$ at the top of each band.\n\nThe model is Kronig and Penney's (1931). In [graphene](/examples/graphene-dirac-cones) the electrons move in two dimensions, and the bands touch at points."
    },
    { "value": "E0 := 2.2", "slider": { "min": 0.02, "max": 10.4 } },
    { "value": "P := 3", "slider": { "min": 0, "max": 12 } }
  ]
}
```
