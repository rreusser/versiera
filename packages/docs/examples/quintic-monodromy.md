---
tags: [complex, points, sets, drawings, text, editable, sliders, 2d]
order: 216
section: complex
see: [points]
---

```json
{
  "view": { "x-range": [-1.45, 4.05], "y-range": [-1.42, 1.42], "aspect": 1 },
  "style": {
    "background": "#14161c",
    "grid-major-visible": false,
    "grid-minor-visible": false,
    "axis-visible": false,
    "tick-visible": false,
    "label-visible": false,
    "frame-visible": false
  },
  "cells": [
    { "text": "# Braiding the roots of a quintic\n\nThe five white points on the left are the roots of $z^5 - z + c$. On the right, $c$ runs around the orange circle. When it comes back to its start, the roots are back on the same five places, but some have traded with each other. This happens when the circle holds one of the four orange crosses. Drag the circle's center, or widen it with `rho`, to hold all four. The five blue trails then join into one loop, and each root moves on to the next." },
    { "value": "O := 2.75" },
    { "value": "s := 1.3" },
    { "value": "h := 3.556 + 0.065i", "editable": true },
    { "value": "c := (h - O) / s" },
    { "value": "q := c + rho * exp(2 * pi * i * @time / 8)" },
    { "value": "rho := 0.25", "slider": { "min": 0.02, "max": 0.8 } },
    {
      "value": "roots(z^5 - z + q)",
      "display": {
        "point-size": 12,
        "point-color": "#ffffff",
        "point-line-color": "#14161c",
        "point-line-width": 2,
        "point-draggable": false
      }
    },
    { "text": "The circle is centered on the handle `h` and has radius `rho`. The trails are the roots at 360 points of the circle." },
    {
      "value": "{ r : t in 0..1..1/360, r in roots(z^5 - z + c + rho * exp(2 * pi * i * t)) }",
      "display": { "point-size": 3, "point-color": "#8fb0e0", "point-draggable": false }
    },
    { "value": "circle(h, s * rho)", "display": { "circle-line-color": "#f29d38", "circle-line-width": 2 } },
    { "value": "h", "display": { "point-color": "#f29d38" } },
    {
      "value": "O + s * q",
      "display": {
        "point-size": 9,
        "point-color": "#ffd29a",
        "point-line-color": "#14161c",
        "point-line-width": 1.5,
        "point-draggable": false
      }
    },
    { "text": "Two roots meet where $p(z) = z^5 - z + c$ and $p'(z) = 5z^4 - 1$ vanish together. That is at the four points $w$ with $w^4 = 1/5$, where $c = w - w^5 = \\tfrac45 w$. Those four values of $c$, the branch points, are the crosses. A small loop around one of them swaps the two roots that collide there, as $\\sqrt{c - b}$ changes sign once around $b$. Every other root comes home." },
    { "value": "B := { 4 / 5 * w : w in roots(z^4 - 1/5) }" },
    {
      "value": "{ O + s * b : b in B }",
      "display": { "point-shape": "cross", "point-size": 13, "point-color": "#f29d38", "point-draggable": false }
    },
    { "value": "n := length({ b : b in B, abs(b - c) < rho })" },
    {
      "value": "text('the loop holds ${n} of the 4 branch points', (O, -1.2))",
      "display": {
        "text-anchor": "center",
        "text-size": 14,
        "text-color": "#e8e8e8",
        "text-halo-width": 3,
        "text-halo-color": "#14161c"
      }
    },
    {
      "folder": "Panels",
      "collapsed": true,
      "cells": [
        {
          "value": "text('roots z', (0, 1.25))",
          "display": { "text-anchor": "center", "text-size": 15, "text-color": "#8a909c", "text-halo-width": 0 }
        },
        {
          "value": "text('coefficient c', (O, 1.25))",
          "display": { "text-anchor": "center", "text-size": 15, "text-color": "#8a909c", "text-halo-width": 0 }
        },
        {
          "value": "polygon(-1.4 - 1.4i, 1.4 - 1.4i, 1.4 + 1.4i, -1.4 + 1.4i)",
          "display": {
            "polygon-fill-color": "#1b1e26",
            "polygon-line-color": "#2c313c",
            "polygon-line-width": 1.5
          }
        },
        {
          "value": "polygon(O - 1.25 - 1.4i, O + 1.25 - 1.4i, O + 1.25 + 1.4i, O - 1.25 + 1.4i)",
          "display": {
            "polygon-fill-color": "#1b1e26",
            "polygon-line-color": "#2c313c",
            "polygon-line-width": 1.5
          }
        },
        {
          "value": "{ segment((-1.4, 0), (1.4, 0)), segment((0, -1.4), (0, 1.4)), segment((O - 1.25, 0), (O + 1.25, 0)), segment((O, -1.4), (O, 1.4)) }",
          "display": { "line-color": "#2c313c", "line-width": 1 }
        }
      ]
    },
    { "text": "Each loop gives a permutation of the roots, and following one loop by another composes them. The permutations that loops can make form the monodromy group. Here the four crosses give four swaps, and together these make every one of the $5! = 120$ permutations, the whole symmetric group $S_5$.\n\nThat is why the quintic has no formula. A formula built from $+$, $-$, $\\times$, $\\div$ and $n$th roots would carry the roots around the same loops, and taking a loop only ever turns an $n$th root. Steps like that can only build a solvable group, and $S_5$ is not solvable. This is V. I. Arnold's topological proof of the Abel–Ruffini theorem. A cubic's group $S_3$ is solvable, and [the roots of a cubic](/examples/cubic-roots-triangle) do have a formula." }
  ]
}
```
