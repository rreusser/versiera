---
tags: [parametric, sets, explicit, sliders, 2d]
order: 151
section: physics
see: [drawings]
---

```json
{
  "view": { "x-range": [-0.8, 11.2], "y-range": [-1.2, 7.6], "aspect": 1 },
  "cells": [
    { "text": "# The envelope of projectiles\n\nEleven shots are fired from the origin at the same speed `v`, at angles from 7.5° to 82.5°, with no air resistance. The dashed curve is their envelope, called the safety parabola. Nothing fired at speed `v` can reach a point above it, and every point below it can be hit. Slide `v`, or drag the dot where the 45° shot lands." },
    { "value": "v := 10", "slider": { "min": 4, "max": 10.4 } },
    { "value": "g := 9.81" },
    { "value": "shot(a, t) := (v * cos(a) * t, v * sin(a) * t - g * t^2 / 2)" },
    { "value": "T(a) := 2 * v * sin(a) / g" },
    { "text": "The 45° shot, in green, goes farthest, to $v^2/g$. Angles $a$ and $90° - a$ land at the same place, so the shots meet the ground two by two." },
    { "value": "(v^2 / g, 0)" },
    {
      "value": "text('45°', shot(pi / 4, T(pi / 4) / 2))",
      "display": { "text-anchor": "bottom", "text-offset": [0, -6], "text-size": 15, "text-color": "#2a9d8f" }
    },
    { "value": "{ shot(pi / 4, t) : 0 <= t <= T(pi / 4) }", "display": { "line-color": "#2a9d8f", "line-width": 3 } },
    {
      "value": "{ shot(a, t) : a in pi / 24..11 * pi / 24..pi / 24, 0 <= t <= T(a) }",
      "display": { "line-color": "#1f77b4" }
    },
    { "text": "To hit a target $(x, y)$, the angle must solve $y = x\\tan a - g x^2 (1 + \\tan^2 a) / (2v^2)$, a quadratic in $\\tan a$. Below the envelope it has two roots, a flat shot and a lob. Above the envelope it has none. On the envelope the two meet, and setting the discriminant to zero gives the parabola. Each shot steeper than 45° touches it once, on the way down. A flatter shot lands first." },
    {
      "value": "tex('y = \\frac{v^2}{2g} - \\frac{g x^2}{2v^2}', (v^2 / (2 * g), v^2 / (2 * g)))",
      "display": { "text-anchor": "bottom-left", "text-offset": [12, -12], "text-size": 20, "text-color": "#e76f51" }
    },
    {
      "value": "y = v^2 / (2 * g) - g * x^2 / (2 * v^2)",
      "display": { "line-color": "#e76f51", "line-width": 2.5, "line-dash": "dashed", "omit": "y < 0 || x < 0" }
    },
    { "value": "y = 0", "display": { "line-color": "#8a8a8a", "line-width": 1 } }
  ]
}
```
