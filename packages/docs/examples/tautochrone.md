---
tags: [parametric, points, sets, definitions, sliders, animation, 2d]
order: 155.4
section: geometry
see: [animate, points]
draft: true
---

```json
{
  "view": { "x-range": [-0.3, 6.6], "y-range": [-2.3, 0.3], "aspect": 1 },
  "cells": [
    {
      "text": "# The tautochrone\n\nFour beads slide without friction down a bowl shaped like an upside-down cycloid. They are released from rest at different heights, and all of them reach the bottom at the same moment. Christiaan Huygens found this \"same-time\" curve, the tautochrone, in 1659. The hollow beads start from the same points but slide down straight ramps, and they arrive later, and not together. Drag `A`, or the blue handle, to start the beads higher or lower."
    },
    { "value": "A := 0.95", "slider": { "min": 0.1, "max": 1 } },
    { "value": "t := mod(@time, 4 * pi)" },
    {
      "value": "tex('t = ${t}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [12, 12],
        "text-size": 20,
        "text-halo-width": 4,
        "text-digits": 3
      }
    },
    {
      "text": "The bowl is the cycloid `(θ − sin θ, cos θ − 1)`, traced by a point on the rim of a wheel of radius 1, with its bottom at `θ = π`. Measured along the curve from the bottom, the arc length is `s = 4 sin(φ/2)` with `φ = θ − π`, and the height above the bottom is `s²/8`. A spring's potential energy is also proportional to the square of the distance. So every bead moves along the curve in simple harmonic motion,\n\n$$s(t) = s_0 \\cos\\left(\\tfrac{t}{2}\\right)\\qquad(g = 1),$$\n\nwhose period does not depend on the starting distance `s₀`. Each bead reaches `s = 0` at `t = π`."
    },
    { "value": "cyc(th) := (th - sin(th), cos(th) - 1)" },
    { "value": "start(a) := pi + 2 * asin(a)" },
    { "value": "bead(a, u) := pi + 2 * asin(a * cos(u / 2))" },
    {
      "text": "A bead on a straight ramp of length `L` that drops a height `h` needs the time `L·√(2/h)`, which is longer for every one of these ramps."
    },
    { "value": "drop(a) := cyc(start(a))[1] + 2" },
    { "value": "L(a) := sqrt((cyc(start(a))[0] - pi)^2 + drop(a)^2)" },
    { "value": "ramp(a, u) := min(u^2 * drop(a) / (2 * L(a)^2), 1)" },
    {
      "text": "The small dots show where each cycloid bead is at `t = π/6, 2π/6, …, π`. Every bead's last dot is at the bottom."
    },
    { "value": "cyc(start(A))", "display": { "point-color": "#1f77b4" } },
    {
      "value": "{ cyc(bead(q * A, t)) : q in 0.25..1..0.25 }",
      "display": {
        "point-size": 13,
        "point-color": "colormap(normalize(q, 0, 1.3))",
        "point-draggable": false
      }
    },
    {
      "value": "{ cyc(start(q * A)) + ramp(q * A, t) * ((pi, -2) - cyc(start(q * A))) : q in 0.25..1..0.25 }",
      "display": {
        "point-size": 13,
        "point-color": "transparent",
        "point-line-color": "colormap(normalize(q, 0, 1.3))",
        "point-line-width": 2,
        "point-draggable": false
      }
    },
    {
      "value": "{ cyc(bead(q * A, k * pi / 6)) : q in 0.25..1..0.25, k in 1..6..1 }",
      "display": {
        "point-size": 8,
        "point-color": "colormap(normalize(q, 0, 1.3))",
        "point-opacity": 0.7,
        "point-draggable": false
      }
    },
    {
      "value": "{ segment(cyc(start(q * A)), (pi, -2)) : q in 0.25..1..0.25 }",
      "display": { "line-color": "#8a8a8a", "line-width": 1, "line-dash": "dashed" }
    },
    { "value": "{ cyc(th) : 0 <= th <= 2*pi }", "display": { "line-color": "#8a8a8a" } }
  ]
}
```
