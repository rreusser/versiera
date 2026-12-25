---
tags: [implicit, drawings, sets, points, sliders, editable, 2d]
order: 154.4
section: physics
see: [trajectories, points, drawings]
draft: true
---

```json
{
  "view": { "x-range": [-7.6, 7.6], "y-range": [-3.8, 3.8] },
  "style": { "axis-label-x": "$\\theta$", "axis-label-y": "$\\omega$" },
  "cells": [
    {
      "text": "# The damped pendulum\n\nThe blue curve is the motion of a pendulum with friction, drawn in the plane of its angle θ and its angular velocity ω. It starts at the blue point, swings over the top once, and then rocks back and forth, each swing smaller, until it hangs at rest. Drag the blue point to start somewhere else, or drag `c` to change the friction.\n\nWith time scaled so that small swings take 2π, the motion follows\n\n$$\\dot\\theta = \\omega, \\qquad \\dot\\omega = -\\sin\\theta - c\\,\\omega.$$\n\nThe dashed stretch is the two time units before the start."
    },
    { "value": "c := 0.25", "slider": { "min": 0, "max": 1 } },
    { "value": "(a, b) := (-5, 2.5)", "editable": true },
    {
      "text": "The contours are lines of constant energy $E = \\omega^2/2 - \\cos\\theta$. Without friction the energy is conserved, and every motion follows one contour. Below $E = 1$ the contours are closed loops, and the pendulum swings back and forth. Above it, the pendulum goes over the top again and again. The orange curve is $E = 1$, which separates the two.\n\nFriction drains energy at the rate $dE/dt = -c\\omega^2$, so the motion crosses the contours toward lower energy. The gray arrows show the direction of motion from each point."
    },
    { "value": "E(p, q) := q^2 / 2 - cos(p)" },
    { "value": "f(p, q) := -sin(p) - c * q" },
    { "value": "speed(p, q) := sqrt(q^2 + f(p, q)^2)" },
    { "value": "step(p, q) := 0.32 * (q, f(p, q)) / speed(p, q)" },
    { "value": "motion(t) := flow((y, f(x, y)), (a, b), t)" },
    {
      "text": "The pendulum can be at rest in two positions. Hanging down, at θ = 0 and ±2π (green), is stable. Balanced upside down, at θ = ±π (red), is a saddle.\n\nWhere the pendulum ends up depends on where it starts. Drag the blue point a little lower, and the pendulum falls short of the top and stays in the well where it began. Drag it higher, and it crosses into the next one. Between the two is a start from which it would balance upside down for ever. Drag `c` to 0, and the pendulum goes over the top again and again at constant energy."
    },
    { "value": "(a, b)", "display": { "point-color": "#1f77b4" } },
    {
      "value": "{ ((2 * k + 1) * pi, 0) : k in -1..0..1 }",
      "display": {
        "point-size": 12,
        "point-line-color": "#e63946",
        "point-color": "#ffffff",
        "point-line-width": 3
      }
    },
    {
      "value": "{ (2 * pi * k, 0) : k in -1..1..1 }",
      "display": { "point-size": 11, "point-color": "#2a9d8f" }
    },
    {
      "value": "{ motion(t) : 0 <= t <= 80 }",
      "display": { "line-color": "#3a86ff", "line-width": 3 }
    },
    {
      "value": "{ motion(t) : -2 <= t <= 0 }",
      "display": { "line-color": "#3a86ff", "line-width": 2, "line-dash": "dashed" }
    },
    { "value": "E(x, y) = 1", "display": { "line-color": "#e76f51", "line-width": 3.5 } },
    {
      "value": "{ segment((m, n), (m, n) + step(m, n)) : m in -7.2..7.2..0.6, n in -3.6..3.6..0.45 }",
      "display": {
        "line-head": "end",
        "line-color": "#9a9a9a",
        "line-width": 1.5,
        "line-head-size": 7
      }
    },
    {
      "value": "E(x, y)",
      "display": {
        "scalar-field-color": "colormap(normalize(@value, -1, 3), @diverging)",
        "scalar-field-adaptive": false,
        "scalar-field-contour-step": 0.5,
        "scalar-field-legend": false,
        "scalar-field-opacity": 0.3
      }
    }
  ]
}
```
