---
tags: [implicit, drawings, points, sliders, 2d]
order: 85
section: geometry
see: [drawings, points]
---

```json
{
  "view": { "x-range": [-6.5, 7.5], "y-range": [-8.2, 8.2], "aspect": 1 },
  "cells": [
    {
      "text": "# Conic sections by eccentricity\n\nEvery conic section is the set of points whose distance to a fixed point, the *focus* `F`, is a fixed multiple `e` of their distance to a fixed line, the *directrix*. Here the focus is the origin and the directrix is the dashed line. Drag `ecc` through 1 and the curve passes from an ellipse through a parabola to a hyperbola.\n\nA point `P = (x, y)` is on the curve when `PF = e · PD`. With the directrix at `x = 2`, squaring both sides gives\n\n$$x^2 + y^2 = e^2\\,(x - 2)^2.$$\n\n- `e < 1` gives an ellipse. The points stay on the focus's side of the directrix and the curve closes. As `e` falls to 0 it shrinks into a circle round the focus.\n- `e = 1` gives the parabola `x = 1 − y²/4`, open to the left.\n- `e > 1` gives the two branches of a hyperbola, one on each side of the directrix."
    },
    { "value": "ecc := 1.665", "slider": { "min": 0.05, "max": 4 } },
    {
      "value": "tex('e = ${ecc} \\qquad PF / PD = ${abs(r) / abs(2 - P[0])}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [12, 12],
        "text-size": 20,
        "text-halo-width": 4,
        "text-digits": 3
      }
    },
    {
      "text": "Drag `P` along the curve, and the ratio `PF / PD` in the caption stays equal to `e`. `D` is the foot of the perpendicular from `P` to the directrix. Seen from the focus, `P` is at the angle `theta` and the distance `r = 2e / (1 + e cos θ)`, which is the conic in polar form. Dragging `P` off the curve changes `ecc` too. On a hyperbola, an angle past the asymptote's sends `P` off to infinity."
    },
    { "value": "theta := 1.469", "slider": { "min": -3.141, "max": 3.141 } },
    { "value": "r := 2 * ecc / (1 + ecc * cos(theta))" },
    { "value": "P := r * (cos(theta), sin(theta))" },
    { "value": "D := (2, P[1])" },
    {
      "folder": "Labels",
      "collapsed": true,
      "cells": [
        {
          "value": "text('P', P)",
          "display": {
            "text-anchor": "bottom-left",
            "text-offset": [6, -6],
            "text-size": 16,
            "text-color": "#3d8fd9",
            "text-halo-width": 3
          }
        },
        {
          "value": "text('F', (0, 0))",
          "display": {
            "text-anchor": "top-right",
            "text-offset": [-6, 6],
            "text-size": 16,
            "text-halo-width": 3
          }
        },
        {
          "value": "text('D', D)",
          "display": {
            "text-anchor": "left",
            "text-offset": [8, 0],
            "text-size": 16,
            "text-halo-width": 3
          }
        },
        {
          "value": "text('directrix', (2, view(0, 0)[1]))",
          "display": {
            "text-anchor": "bottom-left",
            "text-offset": [6, -11],
            "text-size": 16,
            "text-color": "#8a8a8a"
          }
        }
      ]
    },
    { "value": "P", "display": { "point-color": "#3d8fd9" } },
    {
      "value": "{ (0, 0), D }",
      "display": { "point-size": 8, "point-color": "#2a9d8f", "point-draggable": false }
    },
    { "value": "segment((0, 0), P)", "display": { "line-color": "#2a9d8f" } },
    { "value": "segment(P, D)", "display": { "line-color": "#2a9d8f", "line-dash": "dashed" } },
    { "value": "x^2 + y^2 = ecc^2 * (x - 2)^2", "display": { "line-width": 3 } },
    {
      "value": "x = 2",
      "display": { "line-color": "#8a8a8a", "line-width": 1.5, "line-dash": "dashed" }
    }
  ]
}
```
