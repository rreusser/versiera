---
tags: [complex, drawings, polygons, points, sets, sliders, 2d]
order: 156.19
section: geometry
see: [drawings, points]
---

```json
{
  "view": {
    "x-range": [-13.598581414473683, 13.61194490131579],
    "y-range": [-8.99671052631579, 9.00328947368421],
    "aspect": 1
  },
  "cells": [
    { "text": "# An engine with a triangle for a piston\n\nDrag a corner of the rotor around the housing. All three corners stay on the wall the whole way, so they seal off three chambers, and each chamber swells and shrinks as it goes round. It takes in fuel and air (blue), squeezes them (violet), is pushed by the burning gas (red) and lets out the exhaust (gray). This is the Wankel engine." },
    { "value": "turn := 0.9", "slider": { "min": 0, "max": 6.2832 } },
    { "text": "The rotor's center goes around a small circle of radius `ecc`, the crank of the output shaft, while the rotor turns a third as fast. A corner at the distance $R$ from that center is at\n\n$$\\varepsilon\\,e^{3it} + R\\,e^{it},$$\n\nand the wall is the curve this traces. The other two corners are a third of a turn ahead and behind. That adds a whole turn to $3t$, so they trace the same curve." },
    { "value": "ecc := 1", "slider": { "min": 0.3, "max": 1.2 } },
    { "value": "R := 6.8" },
    { "value": "wall(t) := ecc * exp(3i * t) + R * exp(i * t)" },
    { "value": "C := ecc * exp(3i * turn)" },
    { "value": "corner(k) := wall(turn + 2 * pi * k / 3)" },
    {
      "value": "{ corner(0), corner(1), corner(2) }",
      "display": { "point-color": "#f4b942", "point-drags": ["turn"] }
    },
    {
      "folder": "Labels",
      "collapsed": true,
      "cells": [
        {
          "value": "{ tex(['\\\\text{squeeze}', '\\\\text{burn}', '\\\\text{exhaust}', '\\\\text{intake}'][k], [6.9 + 6.9i, -6.9 + 6.9i, -6.9 - 6.9i, 6.9 - 6.9i][k]) : k in 0..3 }",
          "display": { "text-size": 20 }
        },
        { "value": "tex('\\\\text{spark}', 7.9i)", "display": { "text-size": 16, "text-color": "#e63946" } }
      ]
    },
    { "text": "Each side of the rotor is an arc through two corners. It bulges as far as it can and still pass the narrow waist of the housing." },
    { "value": "bulge := R / 2 - 2 * ecc" },
    { "value": "arc := (0.75 * R^2 + bulge^2) / (2 * bulge)" },
    { "value": "open := asin(sqrt(0.75) * R / arc)" },
    { "value": "side(k, s) := C + exp(i * (turn + 2 * pi * k / 3 + pi / 3)) * (R - 2 * ecc - arc + arc * exp(i * open * s))" },
    { "text": "A ring gear in the rotor (dashed) rolls on a fixed gear two thirds its size, and this keeps the rotor turning at the right rate. The shaft goes around three times for each turn of the rotor, so there is one burn for each turn of the shaft." },
    { "value": "C", "display": { "point-size": 9, "point-color": "#264653", "point-drags": ["turn"] } },
    { "value": "(0, 2*ecc)" },
    { "value": "segment(0, C)", "display": { "line-color": "#e76f51", "line-width": 7 } },
    {
      "value": "circle((0, 0), 2 * ecc)",
      "display": {
        "circle-line-color": "#264653",
        "circle-line-width": 3,
        "circle-fill-color": "#e9ecef",
        "circle-fill-opacity": 1
      }
    },
    {
      "value": "circle(C, 3 * ecc)",
      "display": {
        "circle-line-color": "#264653",
        "circle-line-width": 3,
        "circle-line-dash": "dashed",
        "circle-fill-color": "#ffffff",
        "circle-fill-opacity": 0.5
      }
    },
    {
      "value": "polygon([ side(floor(j / 24), (j % 24) / 12 - 1) : j in 0..71 ])",
      "display": {
        "polygon-fill-color": "#8ecae6",
        "polygon-fill-opacity": 1,
        "polygon-line-color": "#264653",
        "polygon-line-width": 3
      }
    },
    { "text": "The color of a chamber depends on where its middle is. It is smallest at the top and bottom of the housing and largest at the two sides." },
    { "value": "stroke := color(['#8b6fd6', '#e4572e', '#8d99a6', '#4aa8e0'])" },
    { "value": "middle(k) := turn + 2 * pi * k / 3 + pi / 3" },
    {
      "value": "{ polygon(join([ wall(turn + 2 * pi * (k + j / 40) / 3) : j in 0..40 ], [ side(k, 1 - j / 12) : j in 0..24 ])) : k in 0..2 }",
      "display": {
        "polygon-fill-color": "stroke[floor(mod(middle(k), 2 * pi) / (pi / 2))]",
        "polygon-fill-opacity": 1,
        "polygon-line-width": 0
      }
    },
    {
      "value": "polygon([ 1.12 * wall(2 * pi * j / 160) : j in 0..159 ])",
      "display": {
        "polygon-fill-color": "#adb5bd",
        "polygon-fill-opacity": 1,
        "polygon-line-color": "#495057",
        "polygon-line-width": 2
      }
    },
    { "text": "A piston stops and turns back twice in every turn of the crank. Nothing here ever turns back, so the engine runs smoothly at high speed. Its weak point is the long, thin chamber, which burns fuel poorly, and the seals at the three corners. Felix Wankel's design first ran in 1957, and Mazda built it into sports cars for decades." }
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
