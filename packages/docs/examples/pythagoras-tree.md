---
tags: [complex, polygons, sets, points, sliders, 2d]
order: 156.12
section: geometry
see: [drawings, iterate]
draft: true
---

```json
{
  "view": { "x-range": [-3.3, 4.3], "y-range": [-0.35, 5], "aspect": 1 },
  "style": {
    "tick-visible": false,
    "grid-major-visible": false,
    "grid-minor-visible": false,
    "axis-visible": false,
    "label-visible": false
  },
  "cells": [
    {
      "text": "# A tree grown from the Pythagorean theorem\n\nDrag the orange handle to bend the tree. Every branch is a square with a right triangle on top, and two smaller squares grow from the triangle's short sides. The same step repeats on each of them. Drag `levels` to grow the tree one step at a time."
    },
    { "value": "levels := 10", "slider": { "min": 0, "max": 11, "step": 1 } },
    { "value": "lean := 0.92", "slider": { "min": 0.45, "max": 1.12 } },
    {
      "text": "A square is kept as two complex numbers: its lower left corner $z$ and its bottom side $w$. The next squares stand on the short sides of the triangle, which are $w\\cos\\theta$ and $w\\sin\\theta$ long, with $\\theta$ the angle `lean`."
    },
    { "value": "left := cos(lean) * exp(i * lean)" },
    { "value": "right := 1 - left" },
    { "value": "grow((z, w), b) := (z + i * w + b * w * left, w * if(b == 0, left, right))" },
    {
      "text": "Each square on a level is reached by a series of left and right turns. The digits of its number `m` in base 2 spell them out."
    },
    { "value": "branch(n, m) := fold(grow, (0, 1), [ floor(m / 2^k) % 2 : k in 0..n - 1 ])" },
    { "value": "i + left", "display": { "point-color": "#e76f51", "point-drags": ["lean"] } },
    { "value": "shape((z, w)) := polygon(z, z + w, z + w + i * w, z + i * w)" },
    {
      "value": "{ shape(branch(n, m)) : n in 0..levels, m in 0..2^n - 1 }",
      "display": {
        "polygon-fill-color": "interpolateSRGB(interpolateSRGB(color('#6b4226'), color('#5a8f3c'), clamp(n / 6, 0, 1)), color('#b5d654'), clamp((n - 6) / 5, 0, 1))",
        "polygon-fill-opacity": 1,
        "polygon-line-color": "#2d3a1f",
        "polygon-line-width": 0.5
      }
    },
    {
      "value": "y < 0",
      "display": {
        "region-fill-color": "#8a9a5b",
        "region-fill-opacity": 1,
        "region-line-width": 0
      }
    },
    {
      "text": "By Pythagoras' theorem, the two squares on the short sides have together the area of the square below them. So every level of the tree has the same total area as the trunk, however the tree leans. The branches get thinner exactly as fast as they multiply.\n\nLeonardo da Vinci noted a rule like this for real trees: all the branches at one height, put together, are as thick as the trunk. Albert Bosman, a Dutch teacher, drew this tree in 1942."
    }
  ]
}
```
