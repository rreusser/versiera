---
tags: [parametric, points, drawings, lists, tex, sliders, 2d]
order: 161
section: geometry
see: [drawings, points]
---

```json
{
  "view": { "x-range": [-0.17, 2.76], "y-range": [-0.12, 1.1] },
  "style": { "grid-major-visible": false, "label-visible": false, "tick-visible": false },
  "cells": [
    {
      "text": "# The logistic map\n\nStart with a number $x_0$ between 0 and 1 and apply $g(x) = r\\,x(1 - x)$ to it repeatedly. This is a model of a population that grows at the rate $r$ until it crowds itself out. The red cobweb on the left follows `n` steps from the red handle. The diagram on the right shows, for every $r$ from 2.5 to 4, the values the map settles on. Drag the orange handle to change $r$, and watch one value split into two, then four, then chaos."
    },
    { "value": "r := 3.631", "slider": { "min": 2.5, "max": 4 } },
    { "value": "(r - 1.3, 1.04)", "display": { "point-color": "#ff9f1c" } },
    { "value": "(a, 0)", "display": { "point-color": "#e63946" } },
    {
      "value": "tex('r = ${r}', (r - 1.3, 1.04))",
      "display": {
        "text-anchor": "left",
        "text-offset": [10, 0],
        "text-size": 16,
        "text-digits": 4
      }
    },
    {
      "text": "To read the cobweb, go up from $x_0$ to the blue parabola to find $x_1 = g(x_0)$, then across to the gray diagonal to make it the next input, and repeat.\n\nBelow $r = 3$ the cobweb settles at the green point, $x^* = 1 - 1/r$, where the parabola meets the diagonal. It is attracting because the parabola is shallower than the diagonal there, $|g'(x^*)| = |2 - r| < 1$. Past 3 the parabola is too steep, and the cobweb settles on a square, two values in turn.\n\nThe period doubles again to four at $1 + \\sqrt 6 \\approx 3.449$, then to eight and sixteen. Each doubling comes sooner than the last, by a factor that tends to Feigenbaum's constant $\\delta = 4.669\\ldots$, which is the same for every map with a rounded hump. The doublings pile up at $r \\approx 3.5699$. Beyond that most $r$ give chaos, broken by windows of order such as the cycle of three at $1 + \\sqrt 8 \\approx 3.828$."
    },
    {
      "value": "(1 - 1 / r, 1 - 1 / r)",
      "display": { "point-size": 8, "point-color": "#2a9d8f", "point-draggable": false }
    },
    {
      "text": "`after(u, k, q)` is the population after `k` steps from `u` at the growth rate `q`."
    },
    { "value": "g(u, q) := q * u * (1 - u)" },
    { "value": "G((u, q)) := (g(u, q), q)" },
    { "value": "after(u, k, q) := iterate(G, (u, q), k)[0]" },
    {
      "text": "Each column of the diagram shows 64 values of the map, after 256 steps that let it settle. The column at the current $r$ is drawn in red."
    },
    {
      "value": "P := join([(a, 0)], [ (after(a, floor((j + 1) / 2), r), after(a, floor(j / 2) + 1, r)) : j in 0..2 * n - 1 ])"
    },
    {
      "value": "{ segment(P[j], P[j + 1]) : j in 0..2 * n - 1 }",
      "display": { "line-width": 1.5, "line-opacity": "0.25 + 0.75 * j / (2 * n - 1)" }
    },
    {
      "value": "{ (r - 1.3, after(0.3, 256 + j, r)) : j in 0..63 }",
      "display": { "point-draggable": false, "point-size": 8 }
    },
    { "value": "{ (u, g(u, r)) : 0 <= u <= 1 }", "display": { "line-width": 2.5 } },
    { "value": "segment((0, 0), (1, 1))", "display": { "line-width": 1.5 } },
    {
      "value": "segment((r - 1.3, 0), (r - 1.3, 1))",
      "display": { "line-width": 1.5, "line-opacity": 0.8 }
    },
    {
      "value": "{ (q - 1.3, after(0.3, 256 + j, q)) : q in 2.5..4..0.005, j in 0..63 }",
      "display": { "point-size": 1.5, "point-draggable": false }
    },
    { "value": "box(x0, x1) := polygon((x0, 0), (x1, 0), (x1, 1), (x0, 1))" },
    {
      "value": "[box(0, 1), box(1.2, 2.7)]",
      "display": {
        "polygon-line-width": 2,
        "polygon-opacity": 0.6,
        "polygon-line-color": "black",
        "polygon-fill-opacity": 0.2,
        "polygon-fill-color": "white"
      }
    },
    {
      "folder": "Axes",
      "collapsed": true,
      "cells": [
        {
          "value": "{ tex('${k / 2}', (k / 2 - 1.3, -0.02)) : k in 5..8 }",
          "display": { "text-anchor": "top", "text-size": 16 }
        },
        {
          "value": "{ tex('${k / 2}', (k / 2, -0.02)) : k in 0..2 }",
          "display": { "text-anchor": "top", "text-size": 16 }
        },
        {
          "value": "{ tex('${k / 2}', (-0.02, k / 2)) : k in 0..2 }",
          "display": { "text-anchor": "right", "text-size": 16 }
        },
        {
          "value": "tex('r', (2.7, -0.08))",
          "display": { "text-anchor": "left", "text-offset": [8, 0], "text-size": 16 }
        }
      ]
    },
    {
      "text": "At $r = 4$ the substitution $x = \\sin^2\\theta$ turns the map into $\\theta \\mapsto 2\\theta$, which doubles an angle. Past 4 the top of the parabola leaves the square, and almost every start ends up going to $-\\infty$. The [Julia set](/examples/julia-set) comes from the same kind of iteration, for $z^2 + c$ in the complex plane."
    },
    { "value": "a := 0.135", "slider": { "min": 0, "max": 1 } },
    { "value": "n := 50", "slider": { "min": 1, "max": 63, "step": 1 } }
  ]
}
```
