---
tags: [complex, 2d, domain-coloring, points, editable, drawings]
order: 90
section: complex
see: [complex-fields, points, drawings]
---

```json
{
  "view": { "x-range": [-7, 11.3], "y-range": [-11.6, 9.7], "aspect": 1 },
  "cells": [
    { "text": "# Möbius transformation\n\nThe plot colors the Möbius transformation that sends the point $A$ to 0, $B$ to ∞ and $M$ to 1. The hue is the argument of the value, and the grid follows its modulus and argument. Drag $A$ and the zero moves with it, where the hues meet in order going once around. Drag $B$ and the pole moves, where they meet in the opposite order. Drag $M$ and both stay put while the picture turns and rescales." },
    { "value": "A := -1.77 + 3.27i", "editable": true },
    { "value": "B := 7.52 - 2.99i", "editable": true },
    { "value": "M := 2.99 + 1.34i", "editable": true },
    { "text": "A Möbius transformation $w = \\dfrac{az + b}{cz + d}$, with $ad - bc \\ne 0$, has three degrees of freedom once the common scale of $a, b, c, d$ is set aside, so it is fixed by where it sends three points. With $A \\mapsto 0$, $B \\mapsto \\infty$ and $M \\mapsto 1$ it is\n\n$$F(z) = \\frac{z - A}{z - B} \\cdot \\frac{M - B}{M - A}.$$\n\nThe numerator puts the zero at $A$ and the denominator puts the pole at $B$. The constant factor scales and turns the result so that $M$ lands on 1." },
    { "value": "F(z) := (z - A) / (z - B) * (M - B) / (M - A)" },
    { "value": "[A, B, M]", "display": { "point-color": "#1f77b4" } },
    {
      "value": "tex(['A \\mapsto 0', 'B \\mapsto \\infty', 'M \\mapsto 1'], [A, B, M])",
      "display": {
        "text-anchor": "bottom-left",
        "text-offset": [12, -12],
        "text-size": 24,
        "text-halo-width": 2,
        "text-halo-color": "#00000099",
        "text-color": "white"
      }
    },
    { "text": "A Möbius map sends circles to circles, where a line counts as a circle through ∞. The lines of constant modulus are the circles of Apollonius, on which the distances to $A$ and to $B$ keep a fixed ratio. The lines of constant argument are arcs of circles from $A$ to $B$. The two families cross at right angles, because the map is conformal.\n\nThe solid white circle is where $|F| = 1$, and it passes through $M$. The dashed circle is where $F$ is real, and it passes through all three points." },
    {
      "folder": "The unit circle and the real line",
      "cells": [
        {
          "value": "abs(F(z)) = 1",
          "display": { "line-color": "white", "line-width": 2, "line-halo-color": "#00000080", "line-halo-width": 1 }
        },
        {
          "value": "im(F(z)) = 0",
          "display": {
            "line-color": "white",
            "line-dash": "dashed",
            "line-width": 3,
            "line-halo-color": "#00000080",
            "line-halo-width": 1
          }
        }
      ]
    },
    { "value": "i * F(z)" }
  ]
}
```
