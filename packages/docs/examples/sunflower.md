---
tags: [sets, points, sliders, 2d]
order: 67
section: geometry
see: [points, color]
---

```json
{
  "view": {"x-range": [-34, 34], "y-range": [-25.5, 25.5], "aspect": 1},
  "style": {"grid-major-visible": false, "axis-visible": false, "tick-visible": false, "label-visible": false, "frame-visible": false},
  "cells": [
    {"text": "# A sunflower head\n\nA sunflower grows its seeds one at a time from the center, each turned from the last by the same fraction of a circle, $1/\\varphi$, where $\\varphi$ is the golden number:\n\n$$\\varphi = \\frac{1 + \\sqrt 5}{2} = 1.6180339887\\ldots$$\n\nThe seeds pack evenly and the eye finds spirals, 55 one way and 89 the other near the rim. Slide `N` down to about 120 and the rim has 21 and 34."},
    {"value": "N := 900", "slider": {"min": 1, "max": 1500, "step": 1}},
    {"text": "Seed $n$ sits at the angle $\\theta = 2\\pi n/\\varphi$ and the distance $\\sqrt n$ from the center, so that every seed has the same area to itself. That is the whole model, [Vogel's of 1979](https://doi.org/10.1016/0025-5564(79)90080-4). $\\varphi$ is built in, as `phi`."},
    {"value": "theta(n) := 2 * pi * n / phi"},
    {"value": "{ sqrt(n) * (cos(theta(n)), sin(theta(n))) : n in 1..N }", "display": {"point-size": "4 + 6 * n / N", "point-color": "interpolateOklab(color('#f4d35e'), color('#9c6b30'), 1 - n / N)", "point-draggable": false}},
    {"text": "Any fraction would line the seeds up in spokes with gaps between them. Edit `theta` and write 1.6 for `phi`, which is 8/5, and there are eight spokes. 1.625, which is 13/8, gives thirteen. The golden number is the one furthest from every fraction. The fractions closest to it are ratios of neighboring Fibonacci numbers, and those are the spiral counts. [Douady and Couder 1992](https://doi.org/10.1103/PhysRevLett.68.2098) explains how plants find it, and [quasirandom points](/examples/quasirandom-sequences) uses the same idea to sample evenly."}
  ]
}
```
