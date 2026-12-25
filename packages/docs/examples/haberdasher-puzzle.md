---
tags: [complex, drawings, polygons, points, sliders, 2d]
order: 156.21
section: geometry
see: [drawings, points]
draft: true
---

```json
{
  "view": { "x-range": [-2, 2], "y-range": [-2, 2], "aspect": 1 },
  "style": {
    "tick-visible": false,
    "grid-major-visible": false,
    "grid-minor-visible": false,
    "axis-visible": false,
    "label-visible": false
  },
  "cells": [
    {
      "text": "# Swing a triangle into a square\n\nDrag the orange handle. A triangle with equal sides, cut into four pieces and hinged at three corners, swings around and closes up again as a perfect square. Nothing is stretched, and no piece ever passes through another. The puzzle is Henry Dudeney's, from 1902, and the haberdasher in it was asked to cut a piece of cloth this way."
    },
    { "value": "swing := 0.9", "slider": { "min": 0, "max": 3.1416 } },
    {
      "value": "place(left(0))",
      "display": { "point-color": "#e76f51", "point-drags": ["swing"] }
    },
    {
      "value": "{ place(left(D)), place(E), place(right(K)) }",
      "display": { "point-color": "#264653", "point-size": 9, "point-draggable": false }
    },
    {
      "value": "polygon(place(left(0)), place(left(H)), place(left(P)), place(D))",
      "display": {
        "polygon-fill-color": "#e9c46a",
        "polygon-fill-opacity": 1,
        "polygon-line-color": "#264653",
        "polygon-line-width": 2.5
      }
    },
    {
      "value": "polygon(place(D), place(P), place(E), place(B))",
      "display": {
        "polygon-fill-color": "#2a9d8f",
        "polygon-fill-opacity": 1,
        "polygon-line-color": "#264653",
        "polygon-line-width": 2.5
      }
    },
    {
      "value": "polygon(place(E), place(right(Q)), place(right(K)), place(right(2)))",
      "display": {
        "polygon-fill-color": "#f4a261",
        "polygon-fill-opacity": 1,
        "polygon-line-color": "#264653",
        "polygon-line-width": 2.5
      }
    },
    {
      "value": "polygon(place(last(H)), place(right(K)), place(last(Q)))",
      "display": {
        "polygon-fill-color": "#8ecae6",
        "polygon-fill-opacity": 1,
        "polygon-line-color": "#264653",
        "polygon-line-width": 2.5
      }
    },
    {
      "text": "**Where to cut.** Let the sides have length 2. `D` and `E` are the middles of the two upper sides. The triangle has area $\\sqrt3$, so the square needs a side of $s = \\sqrt[4]{3} \\approx 1.316$. The first cut goes from `E` to the point `H` on the base that is exactly $s$ away."
    },
    { "value": "B := 1 + sqrt(3) * i" },
    { "value": "D := B / 2" },
    { "value": "E := (B + 2) / 2" },
    { "value": "s := 3^(1 / 4)" },
    { "value": "H := re(E) - sqrt(s^2 - im(E)^2)" },
    {
      "text": "`K` is one unit farther along the base, half a side. The other two cuts run from `D` and `K` and meet the first at right angles. Those four right angles become the corners of the square."
    },
    { "value": "K := H + 1" },
    { "value": "u := (E - H) / s" },
    { "value": "foot(p) := H + u * re((p - H) * conj(u))" },
    { "value": "P := foot(D)" },
    { "value": "Q := foot(K)" },
    {
      "text": "**Why it closes.** Each hinge turns by half a turn. `D` is the middle of its side, so half a turn about it lays the lower half of that side along the upper half. The same happens at `E`, and `K` halves what is left of the base. Every edge of the triangle ends up inside the square, against its other half, and the cuts end up outside."
    },
    {
      "folder": "Hinges",
      "collapsed": true,
      "cells": [
        { "value": "about(z, c, a) := c + (z - c) * exp(i * a)" },
        { "value": "left(z) := about(z, D, -swing)" },
        { "value": "right(z) := about(z, E, swing)" },
        { "value": "last(z) := right(about(z, K, swing))" },
        {
          "value": "place(z) := (z - (D + E + right(K)) / 3) * exp(i * swing / pi * (pi / 2 - arg(u)))"
        }
      ]
    }
  ]
}
```
