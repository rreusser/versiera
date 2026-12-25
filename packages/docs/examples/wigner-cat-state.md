---
tags: [scalar-field, parametric, points, sliders, 2d]
order: 156.35
section: physics
see: [color-fields, view]
draft: true
---

```json
{
  "view": { "axes": ["x", "p"], "x-range": [-6, 9], "y-range": [-6.6, 4.4], "aspect": 1 },
  "style": { "grid-major-visible": false },
  "cells": [
    {
      "text": "# The Wigner function of a Schrödinger cat state\n\nThis is one oscillator in a superposition of two states, as if it swung both left and right at once. Position $x$ runs across and momentum $p$ up. Its Wigner function $W(x, p)$ has a warm blob for each state, and stripes between them that go below zero, where it is blue. A coin toss between the two states would give the blobs and no stripes. Drag the point to pull the halves apart, and drag `D` down to let the environment wash the stripes out."
    },
    { "value": "theta := 0", "slider": { "min": 0, "max": 6.2832 } },
    { "value": "D := 1", "slider": { "min": 0, "max": 1 } },
    {
      "text": "The state is $|\\alpha\\rangle + e^{i\\theta}|{-\\alpha}\\rangle$. With $\\hbar = 1$, the ground state is the round blob $e^{-x^2 - p^2}/\\pi$, and $|\\alpha\\rangle$ is that blob moved to $x_0 = \\sqrt2\\,\\alpha$. The Wigner function of the superposition is\n\n$$W(x, p) = \\frac{e^{-(x - x_0)^2 - p^2} + e^{-(x + x_0)^2 - p^2} + 2D\\, e^{-x^2 - p^2} \\cos(2x_0 p + \\theta)}{\\pi N^2},$$\n\nwith $N^2 = 2\\big(1 + D \\cos\\theta\\; e^{-x_0^2}\\big)$. The third term is the interference. Its stripes are $\\pi/x_0$ apart, so they get finer as the halves separate, and `theta` slides them. At $D = 0$ it is the coin toss. The colors run from $-1/\\pi$ to $1/\\pi$, the bounds on $W$ for any state."
    },
    { "value": "x0 := sqrt(2) * alpha" },
    { "value": "N2 := 2 * (1 + D * cos(theta) * exp(-x0^2))" },
    {
      "value": "W(u, v) := (exp(-(u - x0)^2 - v^2) + exp(-(u + x0)^2 - v^2) + 2 * D * exp(-u^2 - v^2) * cos(2 * x0 * v + theta)) / (pi * N2)"
    },
    {
      "text": "The readout $\\delta$ measures how negative $W$ is. It is the volume below zero, $\\tfrac12\\big(\\iint |W|\\,dx\\,dp - 1\\big)$ ([Kenfack and Życzkowski, 2004](https://doi.org/10.1088/1464-4266/6/10/003)), and it is zero for the coin toss and for any coherent state. At $\\theta = \\pi$, $W(0, 0) = -1/\\pi$ however far apart the halves are."
    },
    {
      "value": "delta := (0.01 * sum(sum(abs(W(u, v)), v in -5..5..0.1), u in -7.5..7.5..0.1) - 1) / 2"
    },
    {
      "value": "tex('W(0, 0) = ${W(0, 0)}, \\quad \\delta = ${delta}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [12, 12],
        "text-size": 20,
        "text-digits": 3,
        "text-color": "@foreground"
      }
    },
    { "value": "(x0, 0)", "display": { "point-color": "#1d3557" } },
    {
      "text": "Integrating $W$ over one variable gives the true probability of the other. The position distribution, below, shows two humps and no stripes, so in $x$ the cat and the coin toss look nearly alike. The momentum distribution, at the right, carries the stripes as fringes, and the dashed curve is the coin toss's plain Gaussian. Measuring momentum tells the two apart."
    },
    { "value": "Px(u) := 0.05 * sum(W(u, v), v in -6..6..0.05)" },
    { "value": "Pp(v) := 0.05 * sum(W(u, v), u in -6..6..0.05)" },
    {
      "value": "{ (u, -6.4 + 4 * Px(u)) : -5.8 <= u <= 5.8 }",
      "display": { "line-color": "@foreground", "line-width": 2 }
    },
    {
      "value": "{ (5.9 + 2.5 * Pp(v), v) : -4 <= v <= 4 }",
      "display": { "line-color": "@foreground", "line-width": 2 }
    },
    {
      "value": "{ (5.9 + 2.5 * exp(-v^2) / sqrt(pi), v) : -4 <= v <= 4 }",
      "display": { "line-color": "@foreground", "line-width": 1.5, "line-dash": "dashed" }
    },
    {
      "value": "W(x, p)",
      "display": {
        "scalar-field-color": "colormap(normalize(@value, -1 / pi, 1 / pi), @diverging)",
        "scalar-field-contour-step": 0,
        "scalar-field-legend": false
      }
    },
    {
      "text": "In a real cavity that loses photons at the rate $\\kappa$, the stripes fade as $D \\approx e^{-2\\alpha^2 \\kappa t}$, which is $2\\alpha^2$ times faster than the light itself. Larger cat states therefore decohere faster. Haroche's group watched this with cats of a few photons ([Deléglise et al., 2008](https://doi.org/10.1038/nature07288))."
    },
    { "value": "alpha := 1.5", "slider": { "min": 0.25, "max": 2.2 } }
  ]
}
```
