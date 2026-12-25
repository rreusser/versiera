---
tags: [complex, 2d, domain-coloring, special-functions, sliders]
order: 212
section: complex
see: [complex-fields]
draft: true
---

```json
{
  "view": { "x-range": [-6.5, 2.5], "aspect": 1 },
  "cells": [
    {
      "text": "# Poles and zeros of the beta function\n\nThis is the beta function $\\mathrm{B}(z, b) = \\Gamma(z)\\,\\Gamma(b)/\\Gamma(z + b)$ of a complex `z`. Its poles are at $0, -1, -2, \\ldots$, where $\\Gamma(z)$ has them, and the hues circle one way around each. Its zeros are at $-b, -b - 1, \\ldots$, where $\\Gamma(z + b)$ has poles, and there the hues circle the other way. Drag `b` to slide the row of zeros along the row of poles.\n\nWhen `b` is a whole number $n$, every zero lands on a pole and the two cancel, from $-n$ leftward. What is left is a rational function with just $n$ poles, $\\mathrm{B}(z, n) = (n - 1)!/\\bigl(z (z + 1) \\cdots (z + n - 1)\\bigr)$."
    },
    { "value": "b := 2.4", "slider": { "min": 0.5, "max": 4 } },
    {
      "value": "tex('\\mathrm{B}(z, ${b})', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [12, 12],
        "text-size": 20,
        "text-halo-width": 3,
        "text-digits": 3
      }
    },
    { "value": "beta(z, b)" }
  ]
}
```
