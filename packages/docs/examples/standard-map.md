---
tags: [iterate, sets, points, sliders, 2d]
order: 143
section: physics
see: [iterate, color]
draft: true
---

```json
{
  "view": { "x-range": [0, 1], "y-range": [0, 1] },
  "style": {
    "grid-major-visible": false,
    "axis-label-x": "angle $q$",
    "axis-label-y": "momentum $p$"
  },
  "cells": [
    {
      "text": "# The standard map\n\nA rotor is kicked once per tick of a clock. Each kick changes its momentum $p$ by an amount that depends on its angle $q$, and then it turns by $p$. Each color is one rotor followed for 300 kicks. Drag the kick strength `K` up, and the smooth curves break into chaos. Near $K = 0.97$ the last curve that spans the picture goes.\n\nThis is Chirikov's standard map ([Chirikov 1979](https://doi.org/10.1016/0370-1573(79)90023-1)). [The Duffing oscillator](/examples/duffing-poincare-section) is also recorded once per push, but it has friction, so its motion settles onto an attractor."
    },
    { "value": "K := 0.6", "slider": { "min": 0, "max": 2.5 } },
    {
      "text": "The map is one function of the state $(q, p)$, with both taken modulo 1."
    },
    { "value": "kick(q) := K / (2 * pi) * sin(2 * pi * q)" },
    { "value": "F((q, p)) := (fract(q + p + kick(q)), fract(p + kick(q)))" },
    {
      "text": "The picture is 41 rotors that start at angle 0.5 with different momenta. The color is the starting momentum.\n\nA curve that crosses from left to right is a wall. No rotor can get from below it to above it, so its momentum stays bounded however long it is kicked. Kolmogorov, Arnold and Moser proved that such curves survive small kicks. The last to break, at $K \\approx 0.9716$, has the golden mean as its winding number ([Greene 1979](https://doi.org/10.1063/1.524170))."
    },
    {
      "value": "{ iterate(F, (0.5, s), k) : s in 0..1..0.025, k in 0..300 }",
      "display": {
        "point-size": 2,
        "point-color": "colormap(s, 'sinebow')",
        "point-draggable": false
      }
    }
  ]
}
```
