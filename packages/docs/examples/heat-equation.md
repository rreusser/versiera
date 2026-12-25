---
tags: [explicit, scalar-field, polygon, points, text, sliders, animation, 2d]
order: 113
section: waves
see: [drawings, display]
---

```json
{
  "view": { "x-range": [-0.5, 3.65], "y-range": [-2.6, 1.45] },
  "style": { "grid-major-visible": false, "grid-minor-visible": false, "label-visible": false },
  "cells": [
    { "text": "# The heat equation\n\nA rod starts with a block of heat in the middle, the shaded pulse, and its ends are held at temperature 0. The blue curve is the temperature as time runs, and the colored band below is the whole history, with the present at the white line. The corners round off at once, and then the bump spreads, sinks and drains out through the ends. Drag the handles at the corners of the pulse to move its ends.\n\nThe dashed gray curve starts from the same pulse and obeys the wave equation instead." },
    { "value": "N := 40", "slider": { "min": 1, "max": 100, "step": 1 } },
    { "value": "lo := min(l, r)" },
    { "value": "hi := max(l, r)" },
    { "text": "To solve $u_t = u_{xx}$, try $u = X(x)\\,T(t)$. Then $X''/X = T'/T$ must be a constant, since one side does not depend on $t$ and the other not on $x$. On a rod of length $\\pi$, $X = \\sin nx$ vanishes at both ends for whole $n$. The constant is then $-n^2$, so $T = e^{-n^2 t}$. Any sum of these modes is a solution, and the pulse's own sine series fixes the sum:\n\n$$u(x, t) = \\sum_{n=1}^{\\infty} b_n\\, e^{-n^2 t} \\sin nx, \\qquad b_n = \\frac{2}{\\pi}\\int_{\\ell}^{r} \\sin nx\\,dx = \\frac{2}{n\\pi}\\big(\\cos n\\ell - \\cos nr\\big).$$\n\nMode $n$ fades at the rate $n^2$. By $t = 0.05$ the tenth has less than 1% left, while the first has kept 95%. The high modes make the corners, so the corners go first, and what is left looks more and more like the first mode alone, a single shrinking arch." },
    { "value": "B(n) := 2 / (n * pi) * (cos(n * lo) - cos(n * hi))" },
    { "value": "U(x, s) := sum(B(n) * exp(-n^2 * s) * sin(n * x), n in 1..N)" },
    { "value": "V(x, s) := sum(B(n) * cos(n * s) * sin(n * x), n in 1..N)" },
    { "text": "Time runs from 0 to 1 and starts again, slowly at first so that the early rounding shows." },
    { "value": "t := mod(0.1 * @time, 1)^2" },
    { "value": "ty := -0.3 - 2 * t" },
    {
      "value": "text('t = ${t}', view(1, 1))",
      "display": { "text-anchor": "top-right", "text-offset": [-15, 6], "text-size": 16, "text-digits": 2 }
    },
    {
      "value": "tex('u(x, t)', view(0, 1))",
      "display": { "text-anchor": "top-left", "text-offset": [12, 12], "text-size": 20, "text-color": "#3a86ff" }
    },
    {
      "value": "{ text('t = ${s}', (-0.06, -0.3 - 2 * s)) : s in [0, 1] }",
      "display": { "text-anchor": "right", "text-size": 16 }
    },
    {
      "value": "[tex('0', (0, -2.36)), tex('\\pi', (pi, -2.36))]",
      "display": { "text-anchor": "top", "text-size": 16 }
    },
    { "value": "([l, r], 1)", "display": { "point-color": "#1f77b4" } },
    { "value": "segment((0, ty), (pi, ty))", "display": { "line-color": "#ffffff", "line-width": 2 } },
    { "value": "{ (u, U(u, t)) : 0 <= u <= pi }", "display": { "line-color": "#1f77b4", "line-width": 3 } },
    { "text": "`N` is the number of terms in the sum. At $t = 0$ the pulse has jumps, so $b_n$ shrinks only like $1/n$ and the sum overshoots each corner by 9% however many terms there are ([the Gibbs phenomenon](/examples/fourier-gibbs)). For any $t > 0$ the factor $e^{-n^2 t}$ makes the terms fall faster than any power of $n$, and the temperature is smooth the instant the rod is let go. Set `N` to 5, and the curve is wrong only for a moment.\n\nThe dashed curve is the same series with $\\cos nt$ in place of $e^{-n^2 t}$, which solves the wave equation $u_{tt} = u_{xx}$. Its modes keep their size ([standing waves](/examples/standing-waves)), so the corners stay sharp. The pulse splits into two halves that run apart at speed 1, and each turns upside down when it bounces off an end." },
    {
      "value": "{ (u, V(u, t)) : 0 <= u <= pi }",
      "display": { "line-color": "#8a8a8a", "line-width": 2, "line-dash": "dashed" }
    },
    {
      "value": "polygon((lo, 0), (lo, 1), (hi, 1), (hi, 0))",
      "display": {
        "polygon-fill-color": "#1f77b4",
        "polygon-opacity": 0.18,
        "polygon-line-width": 0
      }
    },
    { "value": "segment((0, 0), (pi, 0))", "display": { "line-color": "#8a8a8a", "line-width": 1.5 } },
    { "text": "The temperature is never higher than the largest of its starting values and the values held at the ends. At a hot spot $u_{xx} < 0$, so $u_t < 0$ and the spot cools. This is the maximum principle. Run the equation backward and each mode grows like $e^{n^2 t}$, so the smallest wiggle explodes, and the past cannot be recovered from the present." },
    {
      "value": "U(x, (-0.3 - y) / 2)",
      "display": {
        "scalar-field-color": "colormap(normalize(@value, 0, 1.1), 'inferno')",
        "scalar-field-contour-step": 0,
        "scalar-field-legend": false,
        "omit": "x < 0 || x > pi || y > -0.3 || y < -2.3"
      }
    },
    { "value": "l := 1.1", "slider": { "min": 0, "max": 3.1416 } },
    { "value": "r := 2.2", "slider": { "min": 0, "max": 3.1416 } }
  ]
}
```
