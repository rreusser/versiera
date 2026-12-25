---
tags: [complex, domain-coloring, special-functions, 2d]
order: 156.2
section: complex
see: [complex-fields]
draft: true
---

```json
{
  "view": { "x-range": [-5.5, 4.5], "aspect": 1 },
  "cells": [
    {
      "text": "# The gamma function\n\nThis is Euler's gamma function on the complex plane. The hue is the argument of $\\Gamma(z)$, and the shading steps with its modulus. On the positive integers it is the factorial, $\\Gamma(n + 1) = n!$. It extends the factorial to every complex number except $0, -1, -2, \\ldots$, the points on the left where all the hues meet.\n\nRunning the recurrence $\\Gamma(z + 1) = z\\,\\Gamma(z)$ backwards, as $\\Gamma(z) = \\Gamma(z + 1)/z$, gives a pole at $0$ and carries it to $-1, -2, -3, \\ldots$ The pole at $-n$ is simple and has residue $(-1)^n/n!$, so the poles weaken as they go left.\n\nThere are no zeros. Euler's reflection formula shows why:\n\n$$\\Gamma(z)\\,\\Gamma(1 - z) = \\frac{\\pi}{\\sin \\pi z}.$$\n\nThe right side is never 0, so neither factor can be."
    },
    {
      "value": "tex('\\Gamma(z)', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [12, 12],
        "text-size": 20,
        "text-halo-width": 3
      }
    },
    { "value": "gamma(z)" },
    {
      "text": "Along the positive real axis $\\Gamma$ grows as fast as the factorial, and the shading bands crowd together. By Stirling's formula $|\\Gamma(x)|$ grows like $\\sqrt{2\\pi/x}\\,(x/e)^x$. Up and down the imaginary direction it falls off like $e^{-\\pi |y| / 2}$, and the hues wind faster and faster."
    }
  ]
}
```
