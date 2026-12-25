---
tags: [complex, points, sets, drawings, text, sliders, animation, 2d]
order: 217
section: complex
see: [animate]
---

```json
{
  "view": { "x-range": [-0.62, 2.38], "y-range": [-1.22, 1.22], "aspect": 1, "complex": "s" },
  "style": {
    "background": "#10151c",
    "grid-major-visible": false,
    "grid-minor-visible": false,
    "axis-visible": false,
    "tick-visible": false,
    "label-visible": false,
    "frame-visible": false
  },
  "cells": [
    { "text": "# Wing flutter\n\nA wing section is held by two springs. One lets it rise and fall and the other lets it twist. On the left are its vibrations, each a pair of roots in the plane of growth rate and frequency. Raise the airspeed `V` and the two frequencies draw together. At the flutter speed one pair of roots crosses into the right half-plane, where every disturbance grows. On the right is that motion, slowed down.\n\nThe trail shows the roots at airspeeds from 0 to 2.6, drawn bright up to `V`." },
    { "value": "V := 1.2", "slider": { "min": 0, "max": 2.6 } },
    { "value": "zeta := 0.02", "slider": { "min": 0, "max": 0.1 } },
    { "text": "This is the typical section of aeroelasticity, with lengths in half-chords $b$. The section rises by $\\xi$ and twists nose up by $\\theta$ about an axis at $a = -0.2$, ahead of mid-chord. Its center of mass is $x_\\theta = 0.1$ behind that axis, and its radius of gyration is $r = 0.5$. The frequency of rise and fall is $\\sigma = 0.4$ times that of the twist. The wing is $\\mu = 20$ times as heavy as the air in the circle around its chord, and each spring has the damping ratio `zeta`. The lift is $2\\pi$ per radian of twist, acting at the quarter chord:\n\n$$\\begin{aligned} \\xi'' + x_\\theta\\,\\theta'' + 2\\zeta\\sigma\\,\\xi' + \\sigma^2 \\xi + \\tfrac{2V^2}{\\mu}\\,\\theta &= 0, \\\\ x_\\theta\\,\\xi'' + r^2\\theta'' + 2\\zeta r^2\\theta' + \\left(r^2 - \\tfrac{2V^2}{\\mu}\\left(\\tfrac12 + a\\right)\\right)\\theta &= 0. \\end{aligned}$$\n\nA motion $\\xi, \\theta \\propto e^{st}$ solves these when the determinant of the coefficients is zero. That is a quartic in $s$, and `roots` finds its four solutions." },
    { "value": "sigma := 0.4" },
    { "value": "r := 0.5" },
    { "value": "xt := 0.1" },
    { "value": "mu := 20" },
    { "value": "a := -0.2" },
    { "value": "k(U) := 2 * U^2 / mu" },
    { "value": "D(s, U) := (s^2 + 2*zeta*sigma*s + sigma^2) * (r^2*s^2 + 2*zeta*r^2*s + r^2 - k(U) * (1/2 + a)) - (xt*s^2 + k(U)) * xt*s^2" },
    { "value": "R := roots(D(s, V))" },
    {
      "value": "{ p : U in 0..2.6..0.01, p in roots(D(s, U)), U > V }",
      "display": { "point-size": 2.5, "point-color": "#5b6b80", "point-draggable": false }
    },
    {
      "value": "{ p : U in 0..2.6..0.01, p in roots(D(s, U)), U <= V }",
      "display": { "point-size": 3, "point-color": "#7fc4ff", "point-draggable": false }
    },
    {
      "value": "{ p : p in R, re(p) <= 0 }",
      "display": {
        "point-size": 12,
        "point-color": "#ffffff",
        "point-line-color": "#10151c",
        "point-line-width": 2,
        "point-draggable": false
      }
    },
    {
      "value": "{ p : p in R, re(p) > 0 }",
      "display": {
        "point-size": 12,
        "point-color": "#ff6b4a",
        "point-line-color": "#10151c",
        "point-line-width": 2,
        "point-draggable": false
      }
    },
    { "text": "The motion grows when a root has a positive real part. Without damping, the roots stay on the imaginary axis until two frequencies meet, at $V \\approx 1.88$. Past that speed they leave the axis as a mirrored pair, one growing and one decaying. The twist spring alone would not give way until $V = 2.89$. Damping turns the meeting into a near miss and moves the crossing only a little." },
    { "value": "g := max({ re(p) : p in R })" },
    {
      "value": "text(if(g > 0, 'V = ${round(100 * V) / 100}   flutter: grows by e every ${round(10 / g) / 10}', 'V = ${round(100 * V) / 100}   stable: decays by e every ${round(-10 / g) / 10}'), (-0.56, 1.12))",
      "display": {
        "text-anchor": "left",
        "text-size": 14,
        "text-color": "#e8edf3",
        "text-halo-width": 3,
        "text-halo-color": "#10151c"
      }
    },
    {
      "value": "polygon(0 - 1.15i, 0.55 - 1.15i, 0.55 + 1.15i, 0 + 1.15i)",
      "display": { "polygon-fill-color": "#ff6b4a", "polygon-fill-opacity": 0.07, "polygon-line-width": 0 }
    },
    {
      "value": "text('growth rate', 0.54 - 0.04i)",
      "display": { "text-anchor": "top-right", "text-size": 12, "text-color": "#6f7d8e", "text-halo-width": 0 }
    },
    {
      "value": "text('frequency', 0.02 + 1.0i)",
      "display": { "text-anchor": "left", "text-size": 12, "text-color": "#6f7d8e", "text-halo-width": 0 }
    },
    {
      "value": "{ segment((-0.55, 0), (0.55, 0)), segment((0, -1.15), (0, 1.15)) }",
      "display": { "line-color": "#2d3846", "line-width": 1 }
    },
    { "text": "The motion on the right is that of the root with the largest real part. Its shape is the ratio $\\xi/\\theta = -\\left(x_\\theta s^2 + 2V^2/\\mu\\right) / \\left(s^2 + 2\\zeta\\sigma s + \\sigma^2\\right)$, a complex number. Its size is how far the section rises for each radian of twist, and its angle is the delay between them. Near the flutter speed the lift, which follows the twist, pushes in step with the velocity of the rise. The air then does work on the wing in every cycle." },
    { "value": "top := sum({ p : p in R, re(p) >= g, im(p) > 0 })" },
    { "value": "ratio := -(xt * top^2 + k(V)) / (top^2 + 2 * zeta * sigma * top + sigma^2)" },
    { "value": "A := min(0.25, 0.5 / abs(ratio))" },
    { "value": "phase := 2 * pi * @time / 2.5" },
    { "value": "th := A * cos(phase)" },
    { "value": "xi := A * re(ratio * exp(i * phase))" },
    { "value": "O := 1.5 + 0i" },
    { "value": "half(u) := 0.6 * (0.2969 * sqrt(u) - 0.126 * u - 0.3516 * u^2 + 0.2843 * u^3 - 0.1015 * u^4)" },
    { "value": "place(u, h) := O - 0.5i * xi + (u - (1 + a) / 2 + i * h) * exp(-i * th)" },
    {
      "value": "O - 0.5i * xi",
      "display": { "point-size": 7, "point-color": "#ff6b4a", "point-line-width": 0, "point-draggable": false }
    },
    {
      "value": "polygon(join([ place((k / 40)^2, half((k / 40)^2)) : k in 0..40 ], [ place((1 - k / 40)^2, -half((1 - k / 40)^2)) : k in 0..40 ]))",
      "display": {
        "polygon-fill-color": "#cfd8e3",
        "polygon-line-color": "#10151c",
        "polygon-line-width": 1.5
      }
    },
    { "value": "segment(O - 0.55, O + 0.55)", "display": { "line-color": "#2d3846", "line-width": 1 } },
    {
      "value": "text('rise ${round(100 * abs(ratio)) / 100} half-chords per radian, lagging the twist by ${round(mod(-arg(ratio) * 180 / pi, 360))}°', O - 1.05i)",
      "display": { "text-anchor": "center", "text-size": 13, "text-color": "#aab6c4", "text-halo-width": 0 }
    },
    { "text": "In unsteady aerodynamics the lift lags the motion. The steady lift used here is the simplest model that flutters. A picture of roots over a parameter is called a root locus. [Braiding the roots of a quintic](/examples/quintic-monodromy) follows roots around a loop instead of along a line." }
  ]
}
```
