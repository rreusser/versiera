---
tags: [scalar-field, field, points, lists, 2d]
order: 156
section: physics
see: [color-fields, points]
---

```json
{
  "view": { "x-range": [-3.4, 3.4], "y-range": [-2.2, 2.2], "aspect": 1 },
  "cells": [
    { "text": "# Field lines of a solenoid\n\nA coil of wire is cut along its axis, so each turn shows as two dots. The current comes out of the page at the blue dots and goes back in at the orange ones. The curves are the magnetic field lines. Inside the coil they run straight and even along its axis, then they spread out at the ends and loop round the outside. Drag any wire to see what it adds: pull one away from its row and the lines leak out through the gap." },
    { "value": "Out := [(0.3*k - 1.65, 0.6) : k in 1..10]", "editable": true },
    { "value": "In := [(0.3*k - 1.65, -0.6) : k in 1..10]", "editable": true },
    { "value": "Out", "display": { "point-color": "#3d8fd9" } },
    { "value": "In", "display": { "point-color": "#d9803d" } },
    { "text": "Around one long straight wire the field lines are circles, the contours of `log r`, where `r` is the distance to the wire. Fields add, and a current the other way counts with the opposite sign, so the lines of the whole coil are the contours of one sum:\n\n$$A(x, y) = \\sum_{\\text{in}} \\log r \\;-\\; \\sum_{\\text{out}} \\log r.$$\n\nThe color is `A` itself. The field is strong where the color changes quickly, as it does between the rows, and weak where it hardly changes, as it does far from the coil." },
    { "value": "L(x, y, p) := log((x - p[0])^2 + (y - p[1])^2) / 2" },
    {
      "value": "sum(L(x, y, p), p in In) - sum(L(x, y, p), p in Out)",
      "display": {
        "scalar-field-color": "colormap(1 - normalize(@value, -16, 16), @diverging)",
        "scalar-field-contour-color": "@foreground",
        "scalar-field-contour-opacity": 0.5,
        "scalar-field-contour-width": 1.5,
        "scalar-field-octave-steps": 6,
        "scalar-field-octave-count": 4,
        "scalar-field-legend": false
      }
    },
    { "text": "The wires here are straight and endless, which makes this the cross-section of a long flat coil. A round one looks much the same: strong and even inside, weak and spread out outside.\n\nEach row is a series: change its `10` to change the number of turns. Once you drag a wire, its row reads as a list of points, one per wire. With one wire left in each row, every field line is a circle." }
  ]
}
```
