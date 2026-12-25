---
tags: [implicit, drawings, sets, points, sliders, editable, 2d]
order: 154.2
section: physics
see: [trajectories, points]
draft: true
---

```json
{
  "view": { "x-range": [-0.6, 9.4], "y-range": [-0.45, 6.25] },
  "style": { "axis-label-x": "prey x", "axis-label-y": "predators y" },
  "cells": [
    {
      "text": "# Predator and prey\n\nThis is the Lotka–Volterra model of prey `x` (hares) and predators `y` (lynxes). The blue curve follows the two populations for 60 time units from the blue point. It runs anticlockwise around the same loop: the prey boom, the predators follow, the prey crash, and the predators starve. Drag the blue point to start somewhere else, or change a rate."
    },
    { "value": "alpha := 1", "slider": { "min": 0, "max": 2 } },
    { "value": "beta := 0.5", "slider": { "min": 0.2, "max": 1.5 } },
    { "value": "gamma := 0.75", "slider": { "min": 0.2, "max": 2 } },
    { "value": "delta := 0.25", "slider": { "min": 0.1, "max": 1 } },
    {
      "text": "Prey breed at rate α and are eaten at rate βxy. Predators grow by eating, at rate δxy, and die at rate γ:\n\n$$\\dot x = \\alpha x - \\beta x y, \\qquad \\dot y = \\delta x y - \\gamma y.$$\n\nThe number of prey stops changing on the dashed horizontal line, and the number of predators on the dashed vertical one. At the red point, where they cross, both populations hold still. The gray arrows are the direction of `(ẋ, ẏ)`."
    },
    { "value": "u(p, q) := alpha * p * (1 - r * p) - beta * p * q" },
    { "value": "v(p, q) := delta * p * q - gamma * q" },
    { "value": "dir(p, q) := (u(p, q), v(p, q)) / abs((u(p, q), v(p, q)))" },
    { "value": "ystar := alpha * (1 - r * gamma / delta) / beta" },
    {
      "text": "The orbit closes because the system conserves\n\n$$V(x, y) = \\delta x - \\gamma \\ln x + \\beta y - \\alpha \\ln y,$$\n\nwhose derivative along a solution is zero. So the orbit through the blue point is the level curve `V(x, y) = V(x₀, y₀)`, drawn in orange. The faint contours are other levels of `V`, and every orbit is one of them."
    },
    { "value": "V(p, q) := delta * p - gamma * log(p) + beta * q - alpha * log(q)" },
    {
      "value": "tex('(x_0, y_0)', (x0, y0))",
      "display": { "text-size": 20, "text-anchor": "bottom-right", "text-offset": [-12, -12] }
    },
    { "value": "(x0, y0)", "display": { "point-color": "#1f77b4" } },
    { "value": "(gamma / delta, ystar)", "display": { "point-color": "#c0392b" } },
    {
      "value": "{ flow((u(x, y), v(x, y)), (x0, y0), t) : 0 <= t <= 60 }",
      "display": { "line-color": "#1f77b4", "line-width": 1.75 }
    },
    {
      "value": "V(x, y) = V(x0, y0)",
      "numbers": "real",
      "display": { "line-color": "#e76f51", "line-width": 4 }
    },
    {
      "value": "y = alpha * (1 - r * x) / beta",
      "display": { "line-color": "#2a9d8f", "line-width": 2, "line-dash": "dashed" }
    },
    {
      "value": "x = gamma / delta",
      "display": { "line-color": "#9b5de5", "line-width": 2, "line-dash": "dashed" }
    },
    {
      "value": "{ segment((m, n), (m, n) + 0.28 * dir(m, n)) : m in 0.5..9..0.5, n in 0.5..6..0.5 }",
      "display": {
        "line-head": "end",
        "line-width": 1,
        "line-opacity": 0.8,
        "line-color": "#5e5e5e",
        "line-head-size": 5
      }
    },
    {
      "value": "V(x, y)",
      "numbers": "real",
      "display": {
        "scalar-field-legend": false,
        "scalar-field-color": "colormap(normalize(@value, 0, 5))",
        "scalar-field-contour-width": 1,
        "scalar-field-opacity": 0.4,
        "scalar-field-adaptive": false,
        "scalar-field-contour-step": 0.5
      }
    },
    {
      "text": "The closed cycles are fragile. With logistic growth, `αx(1 − rx)`, the prey level off at a carrying capacity `1/r` even with no predators. Raise `r` a little. The horizontal line tilts down, `V` is no longer conserved, and the blue solution leaves the orange curve and spirals in to the red point."
    },
    { "value": "r := 0", "slider": { "min": 0, "max": 0.15 } },
    { "value": "(x0, y0) := (1.804, 3.481)", "editable": true }
  ]
}
```
