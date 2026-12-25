---
tags: [explicit, 2d, special-functions, complex, tex, sliders]
order: 213
section: physics
see: [display]
draft: true
---

```json
{
  "view": { "x-range": [-5, 5], "y-range": [-0.7, 1.2] },
  "cells": [
    {
      "text": "# The Voigt line shape\n\nA spectral line in a gas is broadened twice. Collisions give each atom's line a Lorentzian shape, and the atoms' thermal motion spreads the lines into a Gaussian by the Doppler shift. The blue curve is how strongly the gas absorbs across the line, and the orange one how its refractive index changes there. Slide the collisional width `a` to 0, and both settle onto the dashed curves of a gas with no collisions.\n\nBoth curves come from one complex function, the Faddeeva function $w(z) = e^{-z^2}\\operatorname{erfc}(-iz)$. Measure the frequency $x$ from the line's center in Doppler widths, and $a$ in the same unit:\n\n$$\\text{absorption} = \\operatorname{Re} w(x + ia), \\qquad \\text{dispersion} = \\operatorname{Im} w(x + ia).$$\n\nThe absorption is the Voigt profile."
    },
    { "value": "a := 0.4", "slider": { "min": 0, "max": 2 } },
    {
      "value": "tex('\\text{absorption } \\operatorname{Re} w(x + ia)', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [12, 12],
        "text-size": 20,
        "text-color": "#3a86ff"
      }
    },
    {
      "value": "tex('\\text{dispersion } \\operatorname{Im} w(x + ia)', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [12, 46],
        "text-size": 20,
        "text-color": "#ff7f0e"
      }
    },
    {
      "value": "tex('a \\to 0\\text{: } e^{-x^2},\\ 2F(x)/\\sqrt{\\pi}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [12, 80],
        "text-size": 20,
        "text-color": "#8a8a8a"
      }
    },
    {
      "value": "y = re(faddeeva(x + a * i))",
      "display": { "line-color": "#3a86ff", "line-width": 2.5 }
    },
    {
      "value": "y = im(faddeeva(x + a * i))",
      "display": { "line-color": "#ff7f0e", "line-width": 2.5 }
    },
    {
      "text": "At $a = 0$ the absorption is the Gaussian $e^{-x^2}$ and the dispersion is $\\tfrac{2}{\\sqrt\\pi} F(x)$, where $F(x) = e^{-x^2}\\int_0^x e^{t^2}\\,dt$ is Dawson's integral. The two are a Hilbert-transform pair, as causality requires of absorption and dispersion.\n\nThe Gaussian dies faster than any power of $x$, but $F$ falls only like $1/(2x)$. So far from the line, where the gas no longer absorbs, its refractive index is still affected. As $a$ grows, the wings of the Lorentzian take over the absorption, and they fall like $a/(\\sqrt\\pi\\,x^2)$."
    },
    {
      "value": "y = exp(-x^2)",
      "display": { "line-color": "#8a8a8a", "line-width": 1.5, "line-dash": "dashed" }
    },
    {
      "value": "y = 2 / sqrt(pi) * dawson(x)",
      "display": { "line-color": "#8a8a8a", "line-width": 1.5, "line-dash": "dashed" }
    }
  ]
}
```
