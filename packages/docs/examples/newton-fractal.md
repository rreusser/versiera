---
tags: [complex, domain-coloring, definitions, sliders, 2d]
order: 212.5
section: complex
see: [complex-fields, iterate]
---

```json
{
  "view": { "x-range": [-2, 2], "y-range": [-1.6, 1.6], "aspect": 1 },
  "cells": [
    { "text": "# Newton's fractal\n\nEach starting point $z$ is colored by the root of $z^3 = 1$ that Newton's method reaches from it. Red is the root $1$, and the other two hues are $e^{\\pm 2\\pi i/3}$. The three points are the roots. One step of the method is\n\n$$N(w) = w - a\\,\\frac{w^3 - 1}{3w^2},$$\n\nand the plot takes `K` steps. With $a = 1$ this is Newton's method, which replaces $w$ by the root of the tangent line there. Drag `a` to shorten or overshoot each step, and `K` to take more or fewer." },
    { "value": "a := 1", "slider": { "min": 0.4, "max": 1.6 } },
    { "value": "K := 8", "slider": { "min": 1, "max": 30, "step": 1 } },
    { "value": "N(w) := w - a * (w^3 - 1) / (3 * w^2)" },
    {
      "value": "tex('N^{${K}}(z)', view(0, 1))",
      "display": { "text-anchor": "top-left", "text-offset": [12, 12], "text-size": 20, "text-halo-width": 3 }
    },
    { "value": "[1, exp(2i * pi / 3), exp(-2i * pi / 3)]", "display": { "point-size": 9, "point-color": "@foreground" } },
    { "text": "The plot draws the end point $w$ as\n\n$$C(w) = w\\,e^{-3\\,|w^3 - 1|},$$\n\nwhich keeps the hue of $w$, with modulus 1 at a root and near 0 away from it. So the color is bright where `K` steps were enough and dark where they were not." },
    { "value": "C(w) := w * exp(-3 * abs(w^3 - 1))" },
    {
      "value": "C(iterate(N, z, K))",
      "display": {
        "type": "complex-field",
        "complex-field-shading-strength": 0,
        "complex-field-mag-contour-opacity": 0,
        "complex-field-phase-contour-opacity": 0,
        "complex-field-color": "interpolateSRGB(colormap(fract(arg(@value) / (2 * pi)), @cyclic), @background, 2 / pi * atan((max(0, -1 - log2(abs(@value))) / 6)^2))",
        "complex-field-zero-fade-strength": 0,
        "complex-field-pole-fade-strength": 0
      }
    },
    { "text": "Near each root the method converges fast, and the color is even. The three regions never meet along a simple line. Wherever two of them touch, the third is there too, in smaller and smaller copies of the whole picture. This boundary is a fractal, the Julia set of $N$.\n\nStarts near the boundary take longer, so it is drawn as a chain of dark beads. The largest is at $0$, where the tangent is flat and the next step is thrown far away. The next largest are the three points that one step takes to $0$, where $w^3 = -\\tfrac12$. Raise `K` and the beads shrink toward the boundary. Lower `a` below 1 and they grow, because each step is shorter." }
  ]
}
```
