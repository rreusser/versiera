---
tags: [complex, points, sets, domain-coloring, 2d]
order: 95.6
section: complex
---

```json
{
  "view": { "x-range": [-8.2, 9.8], "y-range": [-9.4, 12], "aspect": 1 },
  "cells": [
    { "text": "# Zeros and poles\n\n`zeros(f(z), Z)` and `poles(f(z), Z)` sample `f` at the points `Z` and give the zeros (black) and poles (white) of a rational function fitted to the samples. Here $f(z) = \\sin(z - c) / (z^2 - c)$, sampled on the dotted circle of radius 5. Its zeros are at $c + k\\pi$ and its poles at $\\pm\\sqrt{c}$. Drag the handle `c`, which is itself one of the zeros, to move them all. Where a zero lands on a pole, the two cancel." },
    { "value": "c := -1.53 + 0.87i", "editable": true },
    { "value": "c", "display": { "point-color": "black" } },
    { "value": "f(w) := sin(w - c) / (w^2 - c)" },
    { "value": "Z := [ 5 * exp(2 * pi * i * k / 100) : k in 0..99 ]" },
    {
      "value": "zeros(f(z), Z)",
      "display": {
        "point-size": 10,
        "point-color": "#000000",
        "point-line-color": "white",
        "point-line-width": 1.5,
        "point-draggable": false
      }
    },
    {
      "value": "poles(f(z), Z)",
      "display": {
        "point-size": 10,
        "point-color": "white",
        "point-line-color": "black",
        "point-line-width": 1.5,
        "point-draggable": false
      }
    },
    { "value": "Z", "display": { "point-size": 3, "point-color": "#2a4d93" } },
    {
      "value": "f(z)",
      "display": {
        "complex-field-shading-strength": 0.5,
        "complex-field-mag-contour-opacity": 0.1,
        "complex-field-phase-contour-opacity": 0.1
      }
    }
  ]
}
```
