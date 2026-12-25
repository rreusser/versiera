---
tags: [drawings, sets, points, sliders, editable, tex, 2d]
order: 154.47
section: physics
see: [trajectories, points]
draft: true
---

```json
{
  "view": { "x-range": [-31, 31], "y-range": [-4, 56], "aspect": 1 },
  "style": { "grid-major-visible": false, "label-visible": false },
  "cells": [
    {
      "text": "# The Lorenz attractor\n\nThe blue butterfly is one solution of Lorenz's equations, a path in three dimensions seen from the side. It loops round one wing a few times and crosses to the other, and the number of loops before each crossing follows no pattern. The orange solution starts a hundredth higher. Drag `T` to follow both in time, `turn` to walk round them, and the blue point to start elsewhere.\n\nIn 1963 Edward Lorenz (*Deterministic nonperiodic flow*, J. Atmos. Sci. 20) cut a model of a fluid heated from below down to three numbers. $x$ is how fast the fluid turns over, and $y$ and $z$ are how far its temperature is from a straight gradient across and up the layer:\n\n$$\\dot x = \\sigma (y - x), \\qquad \\dot y = x (\\rho - z) - y, \\qquad \\dot z = x y - \\beta z.$$\n\nWith $\\sigma = 10$, $\\rho = 28$ and $\\beta = 8/3$ the state never settles and never repeats."
    },
    { "value": "turn := 0", "slider": { "min": -3.1416, "max": 3.1416 } },
    { "value": "sigma := 10" },
    { "value": "bt := 8 / 3" },
    { "value": "L(p, q, r) := (sigma * (q - p), p * (rho - r) - q, p * q - bt * r)" },
    { "value": "ct := cos(turn)" },
    { "value": "st := sin(turn)" },
    { "value": "proj(s) := (s[0] * ct + s[1] * st, s[2])" },
    {
      "text": "The dots are where the two solutions are at time `T`. At first the orange one is hidden under the blue. Then the gap grows by a factor of about 2.5 every time unit, and by $t = 17$ they are on different wings. Two starts that agree to every digit we can measure part company after a short time, which is what made Lorenz doubt long-range weather forecasting.\n\nRounding errors grow in the same way. Past $t \\approx 15$ the blue curve is no longer the exact solution from the blue point, but it stays close to the solution from some other start, so the shape of the attractor is right."
    },
    { "value": "T := 25", "slider": { "min": 0, "max": 50 } },
    { "value": "starts := [(u0 * ct, u0 * st, w0 + 0.01), (u0 * ct, u0 * st, w0)]" },
    { "value": "pair(k) := gradient('oklab', k, color('#f77f00'), color('#1f77b4'))" },
    { "value": "(u0, w0)", "display": { "point-color": "#1f77b4" } },
    {
      "value": "{ proj(flow(L, starts[k], T)) : k in 0..1 }",
      "display": {
        "point-size": 11,
        "point-color": "pair(k)",
        "point-line-color": "#ffffff",
        "point-line-width": 1.5,
        "point-draggable": false
      }
    },
    {
      "value": "segment(proj(flow(L, starts[0], T)), proj(flow(L, starts[1], T)))",
      "display": { "line-color": "#8a8a8a", "line-width": 2 }
    },
    {
      "text": "The wings turn round two fixed points, where the fluid turns steadily one way or the other:\n\n$$C_\\pm = \\left(\\pm\\sqrt{\\beta(\\rho - 1)},\\ \\pm\\sqrt{\\beta(\\rho - 1)},\\ \\rho - 1\\right).$$\n\nAt $\\rho = 28$ both are unstable. Lower `rho` below about 24.06 and every solution, after wandering, spirals into $C_+$ or $C_-$, which is steady convection. Try `rho` at 22 and `T` at 50. Which one it settles on depends on the start just as sensitively."
    },
    { "value": "rho := 28", "slider": { "min": 10, "max": 40 } },
    { "value": "cr := sqrt(bt * (rho - 1))" },
    { "value": "C := [(cr, cr, rho - 1), (-cr, -cr, rho - 1)]" },
    {
      "value": "[tex('C_+', proj(C[0])), tex('C_-', proj(C[1]))]",
      "display": {
        "text-size": 16,
        "text-anchor": "bottom-left",
        "text-offset": [6, -6],
        "text-halo-width": 3
      }
    },
    {
      "value": "{ proj(C[0]), proj(C[1]), (0, 0) }",
      "display": { "point-size": 9, "point-color": "#e63946", "point-draggable": false }
    },
    {
      "value": "{ proj(s) : k in 0..1, 0 <= t <= T, s := flow(L, starts[k], t) }",
      "display": { "line-color": "pair(k)", "line-width": 1.25 }
    },
    {
      "text": "In the plane, as for [the Van der Pol oscillator](/examples/van-der-pol), a path cannot cross itself, so it settles or closes into a loop. In three dimensions the butterfly's path can pass over and under itself for ever."
    },
    { "value": "(u0, w0) := (1, 1)", "editable": true }
  ]
}
```
