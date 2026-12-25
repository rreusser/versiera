---
tags: [complex, 2d, domain-coloring, sliders]
order: 131
section: complex
see: [complex-fields]
draft: true
---

```json
{
  "view": { "x-range": [-2, 2], "aspect": 1 },
  "cells": [
    {
      "text": "# A complex power and its branch cut\n\nThis is $z^p$ in the complex plane. The hue is the argument of the value, and the shading follows its modulus. Drag `p`. When `p` is a whole number, the colors close up around the origin. Otherwise they jump along the negative real axis, which is the branch cut."
    },
    { "value": "p := 2.5", "slider": { "min": 0.25, "max": 4 } },
    {
      "text": "The principal power is $z^p = e^{p \\log z}$, where $\\log z = \\ln|z| + i\\arg z$ and $\\arg z$ is taken in $(-\\pi, \\pi]$. Going once around the origin, $\\arg z$ grows by $2\\pi$, so the hues of $z^p$ turn $p$ times. If $p$ is an integer, the value comes back to where it started. If not, it has to jump somewhere, and it does so where $\\arg z$ jumps from $\\pi$ to $-\\pi$.\n\nAt $p = \\tfrac12$ this is the square root. The hues make half a turn around the origin, and the value changes sign across the cut, from close to $+i\\sqrt{|x|}$ just above the axis to $-i\\sqrt{|x|}$ just below it."
    },
    {
      "value": "tex('z^{${p}}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [12, 12],
        "text-size": 20,
        "text-halo-width": 3,
        "text-digits": 3
      }
    },
    { "value": "z^p" }
  ]
}
```
