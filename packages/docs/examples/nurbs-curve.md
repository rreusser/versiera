---
tags: [parametric, drawings, lists, points, sliders, editable, 2d]
order: 154.7
section: covers
see: [points]
---

```json
{
  "view": { "x-range": [-0.75, 10.75], "y-range": [-7.35, 9.75], "aspect": 1 },
  "style": {
    "background": "#dde5d8",
    "grid-major-visible": false,
    "grid-minor-visible": false,
    "frame-visible": true,
    "frame-color": "#1f1c2c",
    "frame-width": 3,
    "axis-color": "#1f1c2c",
    "axis-width": 3,
    "tick-color": "#1f1c2c",
    "label-color": "#1f1c2c"
  },
  "cells": [
    { "text": "# A NURBS curve\n\nDrawing programs and car designers use curves like this one. The six points off the curve are its control points. They pull the curve toward them, and it does not pass through them. Drag them to shape it. You can also drag the three knots on the line below, and the stems at the bottom, which are the weights. The red point slides along the curve and shows one value of the parameter." },
    {
      "value": "tex('\\textsf{A NURBS Curve}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [16, 14],
        "text-size": 23,
        "text-color": "#1f1c2c",
        "text-halo-width": 4,
        "text-halo-color": "#dde5d8"
      }
    },
    {
      "value": "tex('C(u) = \\frac{\\sum_j N_j(u)\\,w_j\\,P_j}{\\sum_j N_j(u)\\,w_j}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [16, 52],
        "text-size": 27,
        "text-color": "#1f1c2c",
        "text-halo-width": 4,
        "text-halo-color": "#dde5d8"
      }
    },
    { "text": "Each point of the curve is an average of the control points `P`. The parameter `u` runs from 0 to 10 along the knot line. The colored humps above the line say how much each control point counts at that `u`. Hump `j` is the share of point `j`. Only three humps are ever above zero at once, so moving one control point changes only a part of the curve.\n\nThe humps are built from the knots `K`, one degree at a time. `N0` is a box, 1 between two knots. `N1` blends two neighboring boxes into a tent, and `N2` blends two tents into a hump. Where two knots coincide the space between them is zero, and `ratio` makes that term 0." },
    { "value": "W := [w0, w1, w2, w3, w4, w5]" },
    { "value": "lo := min([k1, k2, k3])" },
    { "value": "hi := max([k1, k2, k3])" },
    { "value": "K := [0, 0, 0, lo, k1 + k2 + k3 - lo - hi, hi, 10, 10, 10]" },
    { "value": "ratio(p, q) := if(abs(q) < 0.000001, 0, p / q)" },
    { "value": "N0(j, u) := if(K[j] <= u, if(u < K[j + 1], 1, 0), 0)" },
    { "value": "N1(j, u) := ratio((u - K[j]) * N0(j, u), K[j + 1] - K[j]) + ratio((K[j + 2] - u) * N0(j + 1, u), K[j + 2] - K[j + 1])" },
    { "value": "N2(j, u) := ratio((u - K[j]) * N1(j, u), K[j + 2] - K[j]) + ratio((K[j + 3] - u) * N1(j + 1, u), K[j + 3] - K[j + 1])" },
    { "text": "The curve is the weighted average in the caption. `D(u)` is its denominator and `share(j, u)` the part of point `j`, so the shares always add up to 1." },
    { "value": "D(u) := sum(N2(j, u) * W[j], j in 0..5)" },
    { "value": "share(j, u) := N2(j, u) * W[j] / D(u)" },
    { "value": "C(u) := sum(share(j, u) * P[j], j in 0..5)" },
    { "text": "The hump of point `j` is its share, drawn twice as tall above the knot line. Each point, with its hump and its weight, has the color `hue[j]`." },
    { "value": "hump(j, u) := -3 + 2 * share(j, u)" },
    { "value": "hue := color(['#e0402a', '#f2a541', '#f6d33c', '#5f9e3f', '#3aa6e0', '#6b4fa3'])" },
    { "text": "The vertical line marks the parameter `s`, and the dots on it are the shares there. The red point on the curve is `C(s)`." },
    { "value": "(s, -0.7)", "display": { "point-color": "#d8402c" } },
    { "value": "C(s)", "display": { "point-color": "#d8402c", "point-drags": ["s"] } },
    {
      "value": "{ (s, hump(j, s)) : j in 0..5 }",
      "display": {
        "point-size": 8,
        "point-color": "hue[j]",
        "point-line-width": 1.5,
        "point-line-color": "#1f1c2c",
        "point-draggable": false
      }
    },
    { "value": "segment((s, -3), (s, -0.7))", "display": { "line-color": "#d8402c", "line-width": 2.5 } },
    { "text": "One hump ends and another begins at a knot. Drag two knots together, and the curve goes through a control point and turns a corner there.\n\nA weight makes its control point count for more. Raise a stem and its hump grows at the others' expense, and the curve is pulled toward that point. With all the weights equal this is an ordinary B-spline. The weights are the R in NURBS, for rational, and they let such a curve be an exact circle or ellipse." },
    { "value": "{ P[j] : j in 0..5 }", "display": { "point-color": "hue[j]", "point-size": 10 } },
    { "value": "P" },
    { "value": "{ (k1, -3), (k2, -3), (k3, -3) }", "display": { "point-color": "#1f1c2c" } },
    {
      "value": "{ (0, -7 + w0), (2, -7 + w1), (4, -7 + w2), (6, -7 + w3), (8, -7 + w4), (10, -7 + w5) }",
      "display": { "point-color": "#1f1c2c" }
    },
    { "value": "{ C(u) : 0 <= u <= 9.9999 }", "display": { "line-color": "#1f1c2c", "line-width": 5 } },
    {
      "value": "line(P)",
      "display": { "line-color": "#1f1c2c", "line-width": 1.5, "line-dash": "dashed" }
    },
    {
      "value": "{ (u, hump(j, u)) : 0 <= u <= 9.9999, j in 0..5 }",
      "display": { "line-color": "hue[j]", "line-width": 4 }
    },
    {
      "value": "{ polygon([ (clamp(m / 10, 0, 10), if(m < 0 || m > 100, -3, hump(j, clamp(m / 10, 0, 9.9999)))) : m in -1..101 ]) : j in 0..5 }",
      "display": { "polygon-fill-color": "hue[j]", "polygon-fill-opacity": 0.3, "polygon-line-width": 0 }
    },
    { "value": "segment((0, -3), (10, -3))", "display": { "line-color": "#1f1c2c", "line-width": 3 } },
    {
      "value": "{ segment((2 * j, -7), (2 * j, -7 + W[j])) : j in 0..5 }",
      "display": { "line-color": "hue[j]", "line-width": 12, "line-cap": "butt" }
    },
    {
      "value": "segment((-0.5, -6), (10.5, -6))",
      "display": { "line-color": "#1f1c2c", "line-width": 1.5, "line-dash": "dashed" }
    },
    { "value": "segment((-0.5, -7), (10.5, -7))", "display": { "line-color": "#1f1c2c", "line-width": 3 } },
    { "value": "P := [(0.6, 1.2), (1.2, 5.8), (4.2, 6.8), (5.6, 2.2), (8.4, 1.2), (9.6, 5.6)]", "editable": true },
    {
      "folder": "Knots",
      "collapsed": true,
      "cells": [
        { "value": "k1 := 2.5", "slider": { "min": 0, "max": 10 } },
        { "value": "k2 := 5", "slider": { "min": 0, "max": 10 } },
        { "value": "k3 := 7.5", "slider": { "min": 0, "max": 10 } }
      ]
    },
    { "value": "s := 3.6", "slider": { "min": 0, "max": 9.999 } },
    {
      "folder": "Weights",
      "collapsed": true,
      "cells": [
        { "value": "w0 := 1", "slider": { "min": 0.05, "max": 3 } },
        { "value": "w1 := 1", "slider": { "min": 0.05, "max": 3 } },
        { "value": "w2 := 2", "slider": { "min": 0.05, "max": 3 } },
        { "value": "w3 := 1", "slider": { "min": 0.05, "max": 3 } },
        { "value": "w4 := 1", "slider": { "min": 0.05, "max": 3 } },
        { "value": "w5 := 1", "slider": { "min": 0.05, "max": 3 } }
      ]
    }
  ]
}
```
