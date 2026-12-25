---
tags: [explicit, drawings, points, sets, sliders, 2d]
order: 156.16
section: geometry
see: [points, drawings]
---

```json
{
  "view": { "x-range": [-3.7, 3.7], "y-range": [-4.61, 4.01], "aspect": 1 },
  "cells": [
    { "text": "# A square wheel rolls smoothly\n\nDrag the wheel along the road by its axle or its yellow corner. It rolls over the bumps, and the axle stays exactly level. The road is a row of upside-down catenaries, the shape of a hanging chain. Drag `n` for a wheel with more sides. Its road has shorter, flatter bumps, on the way to a round wheel on a flat road." },
    { "value": "n := 4", "slider": { "min": 3, "max": 10, "step": 1 } },
    { "text": "The axle runs along $y = 0$, and the middle of each side is 1 from it. The wheel touches the road straight below the axle. When it has turned by $\\theta$, the side meets that vertical line at the depth $1/\\cos\\theta$, and the road there must have the slope of the side:\n\n$$y = -\\frac{1}{\\cos\\theta}, \\qquad y' = -\\tan\\theta.$$\n\nSo $y'^2 = y^2 - 1$, which gives $y = -\\cosh x$ and $\\tan\\theta = \\sinh x$." },
    { "text": "One side covers the bump from $-w$ to $w$. At its ends the wheel has turned by $\\pi/n$, half the angle between corners, and the next bump begins." },
    { "value": "w := asinh(tan(pi / n))" },
    { "value": "bump(x) := round(x / (2 * w))" },
    { "value": "road(x) := -cosh(x - 2 * w * bump(x))" },
    { "value": "timeOffset := 0", "editable": true },
    { "value": "X := 3 * sin(@time + timeOffset)" },
    { "value": "theta := 2 * pi * bump(X) / n + atan(sinh(X - 2 * w * bump(X)))" },
    { "value": "corner(k) := X + exp(i * (pi * (2 * k + 1) / n - pi / 2 - theta)) / cos(pi / n)" },
    {
      "value": "(X, 0)",
      "display": {
        "point-size": 12,
        "point-color": "#e76f51",
        "point-drags": ["timeOffset"],
        "point-draggable": "!@playing"
      }
    },
    {
      "value": "(X, road(X))",
      "display": {
        "point-size": 9,
        "point-color": "#e63946",
        "point-drags": ["timeOffset"],
        "point-draggable": "!@playing"
      }
    },
    {
      "value": "corner(0)",
      "display": {
        "point-size": 11,
        "point-color": "#f4b942",
        "point-drags": ["timeOffset"],
        "point-draggable": "!@playing",
        "visible": "!@playing"
      }
    },
    { "value": "{ segment(X, corner(k)) : k in 0..n - 1 }", "display": { "line-color": "#264653", "line-width": 3 } },
    {
      "value": "polygon([ corner(k) : k in 0..n - 1 ])",
      "display": {
        "polygon-line-color": "#264653",
        "polygon-line-width": 5,
        "polygon-fill-color": "#8ecae6",
        "polygon-fill-opacity": 0.55
      }
    },
    {
      "value": "segment((X, 0), (X, road(X)))",
      "display": { "line-color": "#e63946", "line-width": 1.5, "line-dash": "dashed" }
    },
    { "value": "y = 0", "display": { "line-color": "#e76f51", "line-width": 1.5, "line-dash": "dashed" } },
    {
      "value": "y < road(x)",
      "display": {
        "region-fill-color": "#b08968",
        "region-fill-opacity": 1,
        "region-line-color": "#7f5539",
        "region-line-width": 3
      }
    },
    { "text": "The red point touches the road without slipping: each bump is exactly as long as a side of the wheel. Two bumps meet at the angle of the wheel's corner, $90°$ for the square, so the corner fits the dip.\n\nSet `n` to 3 and the wheel fails. The triangle's corner cuts into the next bump before it reaches the dip. Stan Wagon built a tricycle with square wheels that rides on such a road at Macalester College." }
  ],
  "style": {
    "tick-visible": false,
    "grid-major-visible": false,
    "grid-minor-visible": false,
    "axis-visible": false,
    "label-visible": false
  }
}
```
