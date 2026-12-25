---
tags: [explicit, points, sets, sliders, animation, 2d]
order: 108
section: waves
see: [display, omit, points]
---

```json
{
  "view": { "x-range": [-0.06, 1.06], "y-range": [-2.4, 2.4] },
  "cells": [
    { "text": "# Standing waves on a string\n\nThe thick curve is a string fixed at both ends, vibrating in its `n`th mode. The dashed and dotted curves are two equal waves traveling in opposite directions, and the string is their sum. The sum does not travel. It swells and shrinks in place, and the red points, the nodes, never move. Drag the blue handle, the first node at `x = 1/n`, to change `n`." },
    { "value": "n := 3", "slider": { "min": 1, "max": 8, "step": 1 } },
    { "text": "The sum of the two waves is\n\n$$\\sin(kx - \\omega t) + \\sin(kx + \\omega t) = 2\\sin(kx)\\cos(\\omega t),$$\n\na shape `sin(kx)` that is fixed in space times an amplitude `cos(ωt)` that only changes in time. The ends of a string of length 1 cannot move, so `sin(k) = 0` and `k = nπ`. A whole number of half-wavelengths fits on the string, and the nodes are at `x = m/n`. The faint envelope `±2 sin(kx)` is the furthest the string ever reaches.\n\nEach wave moves at the same speed, so `ω = k/3` here. Mode `n` vibrates `n` times as fast as the fundamental, which is why a string's overtones are a harmonic series." },
    { "value": "k := n * pi" },
    { "value": "T := @time + 0.6" },
    { "value": "(1 / n, 0)", "display": { "point-color": "#1f77b4" } },
    {
      "value": "{ (m / n, 0) : m in 0..8..1 }",
      "display": { "point-size": 10, "point-color": "#c0392b", "omit": "x > 1.001", "point-draggable": false }
    },
    {
      "value": "y = sin(k * x - k * T / 3) + sin(k * x + k * T / 3)",
      "display": { "line-width": 4, "omit": "x < 0 || x > 1" }
    },
    {
      "value": "y = sin(k * x - k * T / 3)",
      "display": { "line-color": "#2a9d8f", "line-dash": "dashed", "omit": "x < 0 || x > 1" }
    },
    {
      "value": "y = sin(k * x + k * T / 3)",
      "display": { "line-color": "#9b5de5", "line-dash": "dotted", "omit": "x < 0 || x > 1" }
    },
    {
      "value": "y = [2, -2] * sin(k * x)",
      "display": { "line-color": "#8a8a8a", "line-width": 1, "omit": "x < 0 || x > 1" }
    }
  ]
}
```
