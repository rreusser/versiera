---
tags: [complex, 2d, domain-coloring, special-functions]
order: 110
section: complex
see: [complex-fields]
---

```json
{
  "view": { "x-range": [-30, 23], "y-range": [-27, 28], "aspect": 1 },
  "cells": [
    { "text": "# The Riemann zeta function\n\nThe plot colors $\\zeta(z) = \\sum_{n \\ge 1} n^{-z}$, a sum that converges for $\\operatorname{Re} z > 1$ and is continued to the whole plane. The hues meet at each zero and at the one pole, $z = 1$. The trivial zeros run along the negative real axis at $-2, -4, -6, \\ldots$. The others here sit on the dashed critical line $\\operatorname{Re} z = \\tfrac12$, the first at $\\tfrac12 \\pm 14.13i$, then $\\pm 21.02i$ and $\\pm 25.01i$. Pan up the line to find more. The Riemann hypothesis says that every one of them lies on it.\n\nThe coloring is Fredrik Johansson's painted phase coloring from Arb, `phasePaint(@value)`, which lightens with the modulus." },
    {
      "value": "tex('\\zeta(z)', view(0, 1))",
      "display": { "text-anchor": "top-left", "text-offset": [12, 12], "text-size": 20, "text-halo-width": 3 }
    },
    { "value": "x = 1/2", "display": { "line-color": "#ffffff", "line-dash": "dashed", "line-opacity": 0.6 } },
    {
      "value": "riemannZeta(z)",
      "display": {
        "complex-field-color": "phasePaint(@value)",
        "complex-field-mag-contour-opacity": 0,
        "complex-field-phase-contour-opacity": 0,
        "complex-field-shading-strength": 0
      }
    }
  ]
}
```
