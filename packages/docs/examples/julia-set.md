---
tags: [scalar-field, complex, iterate, sliders, points, editable, 2d]
order: 213
section: complex
see: [iterate, color-fields, points]
---

```json
{
  "view": { "x-range": [-1.9, 1.9], "y-range": [-1.25, 1.25], "aspect": 1 },
  "cells": [
    { "text": "# A Julia set\n\nThe blue region is the filled Julia set of $z \\mapsto z^2 + c$. It holds the starting points $z$ whose orbit $z, z^2 + c, (z^2 + c)^2 + c, \\ldots$ stays bounded. Outside it, the color shows how many steps the orbit takes to escape, and is brightest at the edge, where escape takes longest. Drag the blue handle, which is $c$." },
    { "value": "c := -0.123 + 0.745i", "editable": true },
    { "value": "c", "display": { "point-color": "#1f77b4" } },
    {
      "value": "tex('c = ${c}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [12, 12],
        "text-size": 20,
        "text-halo-width": 3,
        "text-digits": 3
      }
    },
    { "text": "The shape depends on where $c$ lies in the Mandelbrot set, and the two faint curves are the two largest parts of that set.\n\n- With $c$ inside the cardioid $c = \\tfrac{1}{2}e^{it} - \\tfrac{1}{4}e^{2it}$, the map has an attracting fixed point, and the Julia set is a deformed circle.\n- With $c$ inside the disc $|c + 1| \\le \\tfrac14$, the attracting cycle has period 2, and the lobes meet in pairs.\n- The starting $c$ lies in a smaller bulb on top of the cardioid, where the period is 3. This is Douady's rabbit, whose lobes meet three at a time.\n\nDrag $c$ well away from the curves, out of the Mandelbrot set, and the Julia set breaks into a dust of points with no area." },
    {
      "value": "{ exp(i * t) / 2 - exp(2i * t) / 4 : 0 <= t <= 2 * pi }",
      "display": { "line-color": "#9a9a9a", "line-width": 1.5, "line-dash": "dashed" }
    },
    {
      "value": "circle(-1, 1 / 4)",
      "display": { "circle-line-color": "#9a9a9a", "circle-line-width": 1.5, "circle-line-dash": "dashed" }
    },
    { "text": "Once $|z| > 2$ and $|z| \\ge |c|$, the next point has $|z^2 + c| \\ge |z|\\,(|z| - 1) > |z|$, so the orbit moves outward and never comes back. Each pixel iterates its own point until it passes $|z| = 16$ or has taken `N` steps. A point still inside after `N` steps is counted as part of the set." },
    { "value": "N := 200", "slider": { "min": 1, "max": 400, "step": 1 } },
    { "value": "F((w, n)) := (w^2 + c, n + 1)" },
    { "value": "out((w, n)) := abs(w) > 16" },
    { "value": "(w, n) := iterate(F, (z, 0), N, out)" },
    { "text": "A whole number of steps would draw bands. The smoothed count $n + 1 - \\log_2 \\log_2 |w|$ removes them." },
    { "value": "smooth := n + 1 - log2(log2(abs(w)))" },
    { "value": "inside := rgb(0.21, 0.45, 0.75)" },
    { "value": "outside(t) := withAlpha(interpolateSRGB(rgb(0.3, 0.5, 0.95), rgb(1, 0.8, 0.35), t), sqrt(t))" },
    {
      "value": "if(abs(w) > 16, clamp(smooth / 80, 0, 1), -1)",
      "display": {
        "scalar-field-color": "interpolateSRGB(outside(max(@value, 0)), inside, if(@value < 0, 1, 0))",
        "scalar-field-contour-opacity": 0
      }
    }
  ]
}
```
