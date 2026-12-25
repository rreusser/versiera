---
tags: [parametric, drawings, sets, points, polygons, sliders, tex, 2d]
order: 155.25
section: covers
see: [drawings]
---

```json
{
  "view": { "x-range": [-1.11, 1.11], "y-range": [-1.12, 1.12], "aspect": 1 },
  "style": {
    "background": "#2b4c7e",
    "grid-major-visible": false,
    "grid-minor-visible": false,
    "frame-visible": true,
    "frame-color": "#f6ecd6",
    "frame-width": 3,
    "axis-color": "#f6ecd6",
    "axis-width": 3,
    "tick-color": "#f6ecd6",
    "label-color": "#f6ecd6",
    "label-visible": true
  },
  "cells": [
    { "text": "# Pursuit curves\n\nA bug stands at each corner of a regular polygon. All at once, each starts walking straight at the next bug, anticlockwise, at the same speed. The bugs always stand at the corners of a regular polygon, which shrinks and turns until they meet at the center. The whirl of orange shapes traces their paths, and the cream polygon shows where they are at time `T`. Drag the top bug, or `T`, to walk them in. Drag `n` for another polygon." },
    {
      "value": "tex('\\textsf{Pursuit Curves}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [16, 14],
        "text-size": 23,
        "text-color": "#f6ecd6",
        "text-halo-width": 4,
        "text-halo-color": "#2b4c7e"
      }
    },
    {
      "value": "tex('r = R\\,e^{-(\\theta - \\theta_0)\\tan(\\pi/n)}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [16, 52],
        "text-size": 27,
        "text-color": "#f6ecd6",
        "text-halo-width": 4,
        "text-halo-color": "#2b4c7e"
      }
    },
    { "value": "n := 4", "slider": { "min": 3, "max": 8, "step": 1 } },
    { "value": "T := 0.624", "slider": { "min": 0, "max": 3.5 } },
    { "value": "a := pi / n" },
    { "value": "C(k) := R * (cos(2 * k * a + pi / 2), sin(2 * k * a + pi / 2))" },
    { "value": "Tm := R / sin(a)" },
    { "value": "Tc := min(T, 0.9999 * Tm)" },
    { "text": "Each path is a logarithmic spiral. The line from a bug to the next always makes the angle $\\pi/2 - \\pi/n$ with the line to the center. At unit speed, the bug approaches the center at the steady rate $\\sin(\\pi/n)$ and circles it at $\\cos(\\pi/n)$. So at distance $r$ from the center\n\n$$\\frac{dr}{d\\theta} = -r \\tan\\frac{\\pi}{n}, \\qquad r = R\\,e^{-(\\theta - \\theta_0) \\tan(\\pi/n)},$$\n\nwith $R$ the polygon's circumradius. The spiral turns around the center infinitely often, yet its length is finite. The bug reaches the center at time $R / \\sin(\\pi/n)$." },
    { "value": "S(k, v) := R * exp(-v) * (cos(2 * k * a + pi / 2 + v / tan(a)), sin(2 * k * a + pi / 2 + v / tan(a)))" },
    { "value": "Pt(k, s) := S(k, -log(1 - s / Tm))" },
    { "text": "The bugs themselves are not placed with that formula. Each one moves in a field, the unit vector from $p$ towards $p$ turned by $2\\pi/n$, and `flow` follows that field from the corners. The bugs stay on the spirals." },
    { "value": "cw := cos(2 * a)" },
    { "value": "sw := sin(2 * a)" },
    { "value": "F(p, q) := ((cw - 1) * p - sw * q, sw * p + (cw - 1) * q) / sqrt(((cw - 1) * p - sw * q)^2 + (sw * p + (cw - 1) * q)^2)" },
    { "value": "B := [ flow(F, C(k), Tc) : k in 0..n - 1 ]" },
    { "text": "There is a shorter way to the time they meet. A bug walks straight at its target at speed 1. The target walks at speed 1 too, in a direction turned from that line by $2\\pi/n$, so it moves away at $\\cos(2\\pi/n)$. The gap closes at the constant rate $1 - \\cos(2\\pi/n)$, and a polygon of side $s$ closes in the time $s / (1 - \\cos(2\\pi/n))$.\n\nIn the classic puzzle of four bugs on a square, $\\cos(\\pi/2) = 0$, and each bug walks exactly one side's length. Three bugs walk two thirds of a side, and eight walk $1/(1 - \\cos 45°) \\approx 3.41$ sides." },
    {
      "value": "tex('\\\\text{meet at } t = \\\\frac{s}{1 - \\\\cos(2\\\\pi/n)} = ${Tm}', view(0, 0))",
      "display": {
        "text-anchor": "bottom-left",
        "text-offset": [12, -12],
        "text-size": 20,
        "text-halo-width": 4,
        "text-digits": 3,
        "text-color": "#f6ecd6",
        "text-halo-color": "#2b4c7e"
      }
    },
    { "value": "B[0]", "display": { "point-color": "#1f1c2c", "point-drags": ["T"] } },
    {
      "value": "polygon(B)",
      "display": { "polygon-line-color": "#282828", "polygon-fill-opacity": 0, "polygon-line-width": 8 }
    },
    {
      "value": "polygon([C(k) : k in 0..n - 1])",
      "display": { "polygon-line-color": "#282828", "polygon-fill-opacity": 0, "polygon-line-width": 4 }
    },
    {
      "value": "{ polygon(V(j, k), V(j, k + 1), V(j + 1, k + 1), V(j + 1, k)) : j in 0..119, k in 0..n - 1 }",
      "display": {
        "polygon-fill-color": "interpolateSRGB(color('#f2b33d'), color('#e2702f'), mod(j, 2))",
        "polygon-line-color": "#282828",
        "polygon-line-width": 1.25
      }
    },
    { "value": "R := 1", "slider": { "min": 0.3, "max": 1.2 } },
    { "text": "The whirl is the polygon of bugs drawn again and again as it closes in. Each copy is smaller by the factor `rho` and turned by $\\ln(1/\\rho)/\\tan(\\pi/n)$, as the spiral above turns while it shrinks by that much. So every corner lies on a bug's path." },
    { "value": "rho := 0.89" },
    { "value": "turn := -log(rho) / tan(a)" },
    { "value": "V(j, k) := R * rho^j * (cos(2 * k * a + pi / 2 + j * turn), sin(2 * k * a + pi / 2 + j * turn))" }
  ]
}
```
