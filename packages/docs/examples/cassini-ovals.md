---
tags: [implicit, scalar-field, heatmap, points, 2d]
order: 86
section: geometry
see: [color-fields, points]
draft: true
---

```json
{
  "view": {
    "x-range": [-2.366914103923648, 2.366914103923648],
    "y-range": [-1.9987075821845175, 2.0012924178154825],
    "aspect": 1
  },
  "cells": [
    {
      "text": "# The ovals of Cassini\n\nAn ellipse is the set of points whose distances to two foci *add* to a constant. On an oval of Cassini the distances *multiply* to a constant. Drag the blue point `P` anywhere, and the thick oval is the one through it: every point on it has the same product of distances `d₁ d₂` as `P`. With foci at `±1` the curve is\n\n$$\\sqrt{(x - 1)^2 + y^2}\\,\\sqrt{(x + 1)^2 + y^2} = b^2.$$\n\nGiovanni Domenico Cassini studied these curves in 1680, and took one of them, rather than Kepler's ellipse, for the Sun's path round the Earth."
    },
    { "value": "P := (1.002, 0.64)", "editable": true },
    { "value": "d1(x, y) := sqrt((x - 1)^2 + y^2)" },
    { "value": "d2(x, y) := sqrt((x + 1)^2 + y^2)" },
    { "value": "b := sqrt(d1(P[0], P[1]) * d2(P[0], P[1]))" },
    {
      "value": "tex('d_1 d_2 = b^2, \\quad b = ${b}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [12, 12],
        "text-size": 24,
        "text-halo-width": 2,
        "text-digits": 3,
        "text-halo-color": "#000000b3",
        "text-color": "white"
      }
    },
    {
      "text": "The oval changes its shape as well as its size. As `P` moves in toward a focus and `b` falls:\n\n- `b > √2`: one convex oval, nearly a circle when `b` is large.\n- `1 < b < √2`: still one curve, but pinched in at the waist.\n- `b = 1`: the waist closes and the curve crosses itself at the origin. This is the lemniscate of Bernoulli, `(x² + y²)² = 2(x² − y²)`, the figure of eight.\n- `b < 1`: two separate ovals, one round each focus, shrinking onto the foci as `b` falls to 0.\n\nThe change happens at the origin because the origin is a saddle of the product: along the x axis it rises from 0 at a focus to 1 in the middle, while up the y axis it grows. The level `b² = 1` passes exactly through the saddle, so it is the one that crosses."
    },
    {
      "folder": "Labels",
      "cells": [
        {
          "text": "Each label sits beside the middle of its segment, on the side away from the other focus, at a distance that is a fixed part of the view's width `w`."
        },
        { "value": "w := view(1, 0)[0] - view(0, 0)[0]" },
        {
          "value": "beside(F) := (P + F) / 2 + w * F[0] * sign(P[1]) / abs(P - F) * (0.08 * P[1], 0.03 * (F[0] - P[0]))"
        },
        {
          "value": "[tex('d_1 = ${d1(P[0], P[1])}', beside((1, 0))), tex('d_2 = ${d2(P[0], P[1])}', beside((-1, 0)))]",
          "display": {
            "text-size": 20,
            "text-digits": 3,
            "text-halo-width": 2,
            "text-halo-color": "#dededecc",
            "text-color": "black"
          }
        }
      ]
    },
    { "value": "P", "display": { "point-color": "black" } },
    {
      "value": "{ (1, 0), (-1, 0) }",
      "display": {
        "point-size": 12,
        "point-line-color": "white",
        "point-color": "black",
        "point-line-width": 2
      }
    },
    {
      "value": "{ segment((1, 0), P), segment((-1, 0), P) }",
      "display": {
        "line-color": "white",
        "line-width": 2,
        "line-halo-width": 1,
        "line-halo-color": "black",
        "line-dash": "dashed"
      }
    },
    {
      "value": "d1(x, y) * d2(x, y) = b^2",
      "display": {
        "line-color": "black",
        "line-width": 5,
        "line-halo-width": 1.5,
        "line-halo-color": "#ffffffb3"
      }
    },
    {
      "text": "The heatmap shows, at each point, the `b` of the oval through it, `√(d₁ d₂)`. Each contour line is another oval of the family, a step of 0.2 in `b` apart."
    },
    {
      "value": "sqrt(d1(x, y) * d2(x, y))",
      "display": {
        "scalar-field-color": "colormap(normalize(@value), 'glacier')",
        "scalar-field-contour-color": "#16181d",
        "scalar-field-adaptive": false,
        "scalar-field-contour-step": 0.2,
        "scalar-field-contour-opacity": 0.3
      }
    }
  ]
}
```
