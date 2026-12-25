---
tags: [complex, domain-coloring, parametric, points, text, sliders, editable, animation, 2d]
order: 96
section: complex
see: [complex-fields, points]
---

```json
{
  "view": { "x-range": [-3.2, 5.2], "y-range": [-2.6, 2.6], "aspect": 1 },
  "style": { "grid-major-visible": false },
  "cells": [
    { "text": "# The argument principle\n\nGo once around a closed curve and count how often the value of a function $f$ winds around 0. The count is the number of zeros inside the curve minus the number of poles. Here the curve is the white circle, the blue points are the three zeros of $f$ and the orange square is its pole. Drag any of them, or the circle's gray center. The image of the circle under $f$ is on the right, above the two counts, which always agree." },
    { "value": "R := 1.4", "slider": { "min": 0.1, "max": 3 } },
    { "value": "a := [-1.2 + 0.5i, 0.6 - 0.7i, 1.9 + 1.4i]", "editable": true },
    { "value": "b := -0.2 - 1.6i", "editable": true },
    { "value": "o := -0.3 + 0i", "editable": true },
    { "value": "a", "display": { "point-color": "#1f77b4" } },
    { "value": "b", "display": { "point-shape": "square", "point-color": "#e76f51" } },
    { "value": "o", "display": { "point-color": "#8a8a8a" } },
    { "value": "f(w) := prod(w - q, q in a) / (w - b)" },
    { "value": "C(s) := o + R * exp(i * s)" },
    { "text": "The argument principle says\n\n$$\\frac{1}{2\\pi i}\\oint_C \\frac{f'(z)}{f(z)}\\,dz = Z - P.$$\n\nSince $f'/f$ is the derivative of $\\log f$, the integral is the change of $\\log f$ around the curve. Its real part, $\\log|f|$, comes back to where it started. Its imaginary part, $\\arg f$, may have gained a whole number of turns, and that number is the winding. Near a zero $f \\approx k\\,(z - a)$, which turns once as $z$ goes around $a$, so each zero inside adds a turn. Each pole takes one away.\n\nThe readout needs no derivatives. It cuts the circle into `N` short steps, adds up the angle $\\arg\\big(f(z_{k+1})/f(z_k)\\big)$ over each step, and divides by $2\\pi$." },
    { "value": "N := 720" },
    { "value": "winding := sum(arg(f(C(2 * pi * (k + 1) / N)) / f(C(2 * pi * k / N))), k in 0..N - 1) / (2 * pi)" },
    { "value": "inside(w) := if(abs(w - o) < R, 1, 0)" },
    {
      "value": "text('winding  ${round(1000 * winding) / 1000}', (2.85, -0.75))",
      "display": { "text-anchor": "top-left", "text-size": 16, "text-digits": 4 }
    },
    {
      "value": "text('Z − P  ${sum(inside(q), q in a) - inside(b)}', (2.85, -1.15))",
      "display": { "text-anchor": "top-left", "text-size": 16, "text-color": "#3d8fd9" }
    },
    { "text": "The map $w \\mapsto w/(|w| + 2)$ squeezes the image into the disc on the right, so that large values still fit. It leaves every angle alone, so the curve winds around the cross exactly as $f(C)$ winds around 0. The two yellow points are a point `p` of the circle and its image." },
    { "value": "Q := 3.95 + 0.8i" },
    { "value": "K(w) := Q + 1.15 * w / (abs(w) + 2)" },
    { "value": "p := C(0.6 * @time)" },
    { "value": "[p, K(f(p))]", "display": { "point-size": 8, "point-color": "#f4b400", "point-draggable": false } },
    { "value": "segment(Q, K(f(p)))", "display": { "line-color": "#f4b400", "line-width": 1.5 } },
    { "value": "{ K(f(C(s))) : 0 <= s <= 2 * pi }", "display": { "line-color": "#2a9d8f", "line-width": 2 } },
    { "value": "Q", "display": { "point-size": 10, "point-shape": "plus", "point-color": "#8a8a8a" } },
    { "value": "circle(Q, 1.15)", "display": { "circle-line-color": "#8a8a8a", "circle-line-width": 1 } },
    {
      "value": "{ C(s) : 0 <= s <= 2 * pi }",
      "display": {
        "line-color": "#ffffff",
        "line-width": 2.5,
        "line-halo-width": 1,
        "line-halo-color": "#00000080",
        "omit": "x > 2.7"
      }
    },
    { "value": "f(z)", "display": { "omit": "x > 2.7" } },
    { "text": "Drag a zero onto the circle and the image passes through 0. The winding is not defined there, and the readout jumps by one as the zero crosses. Between such moments the count is a whole number that varies continuously, so it cannot change.\n\nRouché's theorem follows. If $|g| < |f|$ everywhere on $C$, then $f + g = f\\,(1 + g/f)$, and $1 + g/f$ stays within distance 1 of 1. It never winds around 0, so $f + g$ has as many zeros inside $C$ as $f$, counted with multiplicity, when neither has poles. With $f = z^n$ and $g$ the lower terms of a polynomial, a large circle gives the fundamental theorem of algebra. [Marden's theorem](/examples/marden-theorem) is about the zeros of $f'$, and colors the plane by $f'/f$." }
  ]
}
```
