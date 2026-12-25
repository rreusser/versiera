---
tags: [complex, domain-coloring, implicit, drawings, points, editable, lists, 2d]
order: 95
section: complex
see: [points, complex-fields]
draft: true
---

```json
{
  "view": { "x-range": [-3.17, 3.23], "y-range": [-3.91, 3.57], "aspect": 1 },
  "style": { "grid-major-visible": false },
  "cells": [
    {
      "text": "# Marden's theorem\n\nThe corners of the triangle are the three roots of a cubic $p$ in the complex plane. Exactly one ellipse touches all three sides at their midpoints, and its foci are the two roots of the derivative $p'$. Drag any corner. The ellipse is drawn from its foci alone, and it keeps touching the sides at their midpoints. Its center, the root of $p''$, stays at the centroid.\n\n[The roots of a cubic](/examples/cubic-roots-triangle) shows the real version, where the triangle stands above the axis."
    },
    { "value": "a := -1.683 - 1.69i", "editable": true },
    { "value": "b := 1.774 - 1.069i", "editable": true },
    { "value": "c := -0.004 + 1.969i", "editable": true },
    { "value": "[a, b, c]", "display": { "point-color": "#2e86c1" } },
    {
      "text": "With $p(z) = (z - a)(z - b)(z - c) = z^3 - s_1 z^2 + s_2 z - abc$, where $s_1 = a + b + c$ and $s_2 = ab + bc + ca$, the derivative is the quadratic $3z^2 - 2 s_1 z + s_2$. Its roots are\n\n$$f_\\pm = \\frac{s_1 \\pm \\sqrt{s_1^2 - 3 s_2}}{3},$$\n\nand their midpoint $s_1/3$ is the centroid. The foci, the three midpoints and the centroid are drawn in gold."
    },
    { "value": "s1 := a + b + c" },
    { "value": "s2 := a * b + b * c + c * a" },
    { "value": "fp := (s1 + sqrt(s1^2 - 3 * s2)) / 3" },
    { "value": "fm := (s1 - sqrt(s1^2 - 3 * s2)) / 3" },
    { "value": "mids := ([a, b, c] + [b, c, a]) / 2" },
    {
      "value": "[fp, fm]",
      "display": {
        "point-size": 10,
        "point-color": "#f4b400",
        "point-line-color": "#1e1e1e",
        "point-line-width": 1.5,
        "point-draggable": false
      }
    },
    {
      "value": "mids",
      "display": {
        "point-size": 9,
        "point-color": "#f4b400",
        "point-line-color": "#1e1e1e",
        "point-line-width": 1.5,
        "point-draggable": false
      }
    },
    {
      "value": "s1 / 3",
      "display": {
        "point-size": 7,
        "point-color": "#f4b400",
        "point-line-color": "#1e1e1e",
        "point-line-width": 1.5,
        "point-draggable": false
      }
    },
    {
      "text": "An ellipse is the set of points whose distances to its two foci add up to a constant. Here the constant is taken from one midpoint, and the curve passes through the other two as well, touching each side instead of crossing it. When the triangle is equilateral the foci meet at the center and the ellipse is the inscribed circle. As a corner moves onto the opposite side, the ellipse closes to a segment."
    },
    { "value": "L := abs(mids[0] - fp) + abs(mids[0] - fm)" },
    {
      "value": "abs(z - fp) + abs(z - fm) = L",
      "display": {
        "line-color": "#1e1e1e",
        "line-width": 2.5,
        "line-halo-width": 2,
        "line-halo-color": "#ffffff80"
      }
    },
    {
      "value": "polygon(a, b, c)",
      "display": {
        "polygon-fill-opacity": 0,
        "polygon-line-color": "#ffffff",
        "polygon-line-width": 2
      }
    },
    {
      "text": "The colors behind the triangle show the logarithmic derivative\n\n$$\\frac{p'(z)}{p(z)} = \\frac{1}{z - a} + \\frac{1}{z - b} + \\frac{1}{z - c}.$$\n\nIts poles (light) are the roots, and its zeros (dark) are the foci. You can read it as the force of three equal charges at the corners, pushing as $1/r$ in the plane. The foci are the two places where the force cancels. Every such point lies inside the triangle, which is the Gauss–Lucas theorem for a cubic."
    },
    { "value": "1 / (z - a) + 1 / (z - b) + 1 / (z - c)" }
  ]
}
```
