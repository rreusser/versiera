---
tags: [implicit, drawings, points, sets, parametric, sliders, 2d]
order: 156.15
section: geometry
see: [points, drawings]
---

```json
{
  "view": { "x-range": [-2.6, 2.6], "y-range": [-2.3, 2.3], "aspect": 1 },
  "style": { "grid-major-visible": false },
  "cells": [
    { "text": "# The sliding ladder and the astroid\n\nA ladder slides down a wall, with its foot on the floor and its top against the wall. Drag either blue handle. The floor and the wall are taken as whole lines, so the ladder goes on past the corner into all four quadrants. The gray segments are the ladder at many positions. Each of them touches the red curve with four cusps, the *astroid*, which is their envelope. The red point is where the ladder touches it now, and it runs from the top of the ladder to its foot as the ladder falls." },
    {
      "value": "tex('x^{2/3} + y^{2/3} = L^{2/3}', view(0, 1))",
      "display": { "text-anchor": "top-left", "text-offset": [12, 12], "text-size": 20, "text-halo-width": 4 }
    },
    { "text": "At angle $\\theta$ to the floor, the foot is at $a = L\\cos\\theta$ and the top is at $b = L\\sin\\theta$." },
    { "value": "L := 2" },
    { "value": "theta := 0.863", "editable": true },
    { "value": "a := L * cos(theta)" },
    { "value": "b := L * sin(theta)" },
    { "value": "ladder(c, s) := segment((c, 0), (0, s))" },
    { "value": "(a, 0)", "display": { "point-color": "#2e86c1" } },
    { "value": "(0, b)", "display": { "point-color": "#2e86c1" } },
    {
      "value": "(a^3 / L^2, b^3 / L^2)",
      "display": { "point-size": 9, "point-color": "#e63946", "point-draggable": false }
    },
    { "value": "(a / 2, b / 2)", "display": { "point-size": 9, "point-color": "#2a9d8f", "point-draggable": false } },
    {
      "value": "((1 - f) * a, f * b)",
      "display": { "point-size": 9, "point-color": "#e67e22", "point-draggable": false }
    },
    { "value": "ladder(a, b)", "display": { "line-color": "#2e86c1", "line-width": 4 } },
    { "text": "The ladder is on the line $x/\\cos\\theta + y/\\sin\\theta = L$. The envelope of a family of lines is where each line meets its neighbor. Solve the line together with its derivative in $\\theta$, $x\\sin\\theta/\\cos^2\\theta = y\\cos\\theta/\\sin^2\\theta$, and the touching point is $(L\\cos^3\\theta, L\\sin^3\\theta)$. Eliminating $\\theta$ gives $x^{2/3} + y^{2/3} = L^{2/3}$.\n\nThe cell below writes this with the real cube root `cbrt`, which is defined for negative numbers. With `x^(2/3)`, only the arc in the first quadrant would be drawn. The astroid is also a hypocycloid with four cusps, as in [the spirograph](/examples/spirograph). [The coffee-cup caustic](/examples/cardioid-caustic) is another envelope of lines." },
    { "value": "cbrt(x)^2 + cbrt(y)^2 = cbrt(L)^2", "display": { "line-color": "#e63946", "line-width": 2.5 } },
    { "text": "Points fixed on the ladder trace ellipses. The midpoint (green) is always $L/2$ from the corner, so it goes around a circle. The point a fraction `f` of the way up the ladder (orange) is at $((1 - f)L\\cos\\theta,\\ f L\\sin\\theta)$, on an ellipse with semi-axes $(1 - f)L$ and $fL$. The *trammel of Archimedes* draws ellipses this way, with two pins sliding in crossed slots and a pencil on the rod that joins them." },
    { "value": "f := 0.25", "slider": { "min": 0, "max": 1 } },
    {
      "value": "{ ((1 - f) * L * cos(s), f * L * sin(s)) : 0 <= s <= 2 * pi }",
      "display": { "line-color": "#e67e22", "line-width": 2 }
    },
    { "value": "circle((0, 0), L / 2)", "display": { "circle-line-color": "#2a9d8f", "circle-line-width": 2 } },
    {
      "value": "{ ladder(L * cos((k + 0.5) * pi / 36), L * sin((k + 0.5) * pi / 36)) : k in 0..71 }",
      "display": { "line-color": "#8a8a8a", "line-width": 1, "line-opacity": 0.6 }
    }
  ]
}
```
