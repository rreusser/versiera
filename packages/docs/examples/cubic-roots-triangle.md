---
tags: [explicit, drawings, points, sets, sliders, 2d]
order: 154.5
section: covers
see: [points, drawings]
---

```json
{
  "view": { "x-range": [-3.78, 3.82], "y-range": [-1.5, 6.35], "aspect": 1 },
  "style": {
    "background": "#2f7f99",
    "grid-major-visible": false,
    "grid-minor-visible": false,
    "frame-visible": true,
    "frame-color": "#ffffff",
    "frame-width": 2,
    "axis-color": "#ffffff",
    "axis-width": 2,
    "tick-color": "#ffffff",
    "label-color": "white",
    "tick-width": 2
  },
  "cells": [
    { "text": "# The roots of a cubic\n\nThe three real roots of a cubic are the shadow of an equilateral triangle. Drop a vertical line from each vertex to the axis, and it lands on a root. The turning points of the curve lie under the left and right edges of the triangle's inscribed circle, and the inflection point lies under its center. Drag any of the ringed points." },
    { "value": "R := 2.288", "slider": { "min": 0.4, "max": 2.7 } },
    { "value": "theta := -0.394", "slider": { "min": -3.1416, "max": 3.1416 } },
    {
      "value": "tex('\\textsf{The Roots of a Cubic}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [16, 14],
        "text-size": 23,
        "text-color": "#ffffff",
        "text-halo-width": 4,
        "text-halo-color": "#2f7f99"
      }
    },
    {
      "value": "tex('x^3 - \\tfrac34 R^2 x - \\tfrac14 R^3 \\cos 3\\theta', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [16, 52],
        "text-size": 27,
        "text-color": "#ffffff",
        "text-halo-width": 4,
        "text-halo-color": "#2f7f99"
      }
    },
    { "text": "The triangle has its center at height `h` above the origin, circumradius `R`, and one vertex at the angle `theta`. Its vertices are above\n\n$$x_k = R\\cos\\left(\\theta + \\tfrac{2\\pi k}{3}\\right),\\qquad k = 0, 1, 2.$$\n\nThe identity $4\\cos^3\\alpha - 3\\cos\\alpha = \\cos 3\\alpha$ holds at all three angles, and $\\cos 3\\alpha = \\cos 3\\theta$ for each of them. So the three $x_k$ are the roots of the cubic in the caption.\n\nRead backwards, this is Viète's trigonometric solution of $x^3 + px + q = 0$. Choose `R` to match `p` and `theta` to match `q`. Any cubic takes this form once it is shifted to put its inflection point over the origin. The factor `s` only flattens the curve to fit it under the triangle." },
    { "value": "h := 3.302", "slider": { "min": 0, "max": 7 } },
    { "value": "s := 0.25" },
    { "value": "f(x) := s * (x^3 - 3 * R^2 * x / 4 - R^3 * cos(3 * theta) / 4)" },
    { "value": "X(k) := R * cos(theta + 2 * pi * k / 3)" },
    { "value": "V(k) := (X(k), h + R * sin(theta + 2 * pi * k / 3))" },
    { "value": "lo := min([X(0), X(1), X(2)])" },
    { "value": "hi := max([X(0), X(1), X(2)])" },
    { "value": "u(k) := lo + (hi - lo) * k / 96" },
    { "text": "Each point you drag changes the size and the rotation of the triangle. The size sets the linear coefficient, and the rotation sets the constant term.\n\nThe derivative $f'(x) = 3s\\,(x^2 - R^2/4)$ vanishes at $x = \\pm R/2$, the edges of the inscribed circle, whatever the rotation. So turning the triangle only raises or lowers the curve. When a side of the triangle is vertical, its two vertices are above the same turning point. Two roots meet there, and the curve touches the axis." },
    { "value": "{ V(0), V(1), V(2) }", "display": { "point-color": "#0e2a35", "point-drags": ["R", "theta"] } },
    { "value": "{ (X(0), 0), (X(1), 0), (X(2), 0) }", "display": { "point-color": "#0e2a35" } },
    { "value": "{ (-R / 2, f(-R / 2)), (R / 2, f(R / 2)) }", "display": { "point-color": "#0e2a35" } },
    { "value": "(0, f(0))", "display": { "point-color": "#0e2a35" } },
    { "value": "(0, h)", "display": { "point-color": "#0e2a35" } },
    { "value": "y = f(x)", "display": { "line-color": "#ffffff", "line-width": 2.5 } },
    { "value": "y = 0", "display": { "line-color": "#ffffff", "line-width": 2.5 } },
    { "value": "{ segment(V(k), (X(k), 0)) : k in 0..2 }", "display": { "line-color": "#ffffff", "line-width": 2.5 } },
    { "value": "segment((0, h), (0, f(0)))", "display": { "line-color": "#ffffff", "line-width": 2.5 } },
    {
      "value": "circle((0, h), R / 2)",
      "display": {
        "circle-line-color": "#ffffff",
        "circle-line-width": 2.5,
        "circle-fill-color": "#b3c9cf",
        "circle-fill-opacity": 1
      }
    },
    {
      "value": "{ segment((j * R / 2, h), (j * R / 2, f(j * R / 2))) : j in -1..1..2 }",
      "display": { "line-color": "#ffffff", "line-width": 2.5 }
    },
    {
      "value": "polygon([ V(k) : k in 0..2 ])",
      "display": {
        "polygon-line-color": "#ffffff",
        "polygon-line-width": 2.5,
        "polygon-fill-color": "#87a7c5"
      }
    },
    {
      "value": "circle((0, h), R)",
      "display": {
        "circle-line-color": "#ffffff",
        "circle-line-width": 2.5,
        "circle-fill-color": "#51a6ad",
        "circle-fill-opacity": 1
      }
    },
    {
      "value": "polygon([ (u(k), max(f(u(k)), 0)) : k in 0..96 ])",
      "display": { "polygon-fill-color": "#6cb3b8", "polygon-line-width": 0 }
    },
    {
      "value": "polygon([ (u(k), min(f(u(k)), 0)) : k in 0..96 ])",
      "display": { "polygon-fill-color": "#87a7c5", "polygon-line-width": 0 }
    }
  ]
}
```
