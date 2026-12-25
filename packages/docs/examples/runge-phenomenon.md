---
tags: [parametric, points, lists, tex, sliders, 2d]
order: 160
section: geometry
see: [points]
---

```json
{
  "view": { "x-range": [-1.2, 1.2], "y-range": [-0.75, 1.65] },
  "cells": [
    {
      "text": "# Runge's phenomenon\n\nBoth polynomials go through `n` points of the gray bump. The red one uses equally spaced points, and it swings wider near the ends as `n` grows. The blue one uses points bunched toward the ends, and it closes in on the bump everywhere. Raise `n` and watch the two errors at the top, the largest distances from the bump. Drag the gray handle to change the bump's width.\n\nThe bump is $f(x) = 1/(1 + (x/w)^2)$. With $w = 1/5$ it is Carl Runge's example of 1901."
    },
    { "value": "n := 11", "slider": { "min": 2, "max": 20, "step": 1 } },
    { "value": "(w, 0.5)", "display": { "point-color": "#5a5a5a" } },
    { "value": "f(u) := 1 / (1 + (u / w)^2)" },
    {
      "text": "The two rows of dots show where the points are. The blue ones are the Chebyshev points, the cosines of equally spaced angles, $x_k = -\\cos\\frac{(2k+1)\\pi}{2n}$."
    },
    { "value": "E := [ -1 + 2 * k / (n - 1) : k in 0..n - 1 ]" },
    { "value": "C := [ -cos((2 * k + 1) * pi / (2 * n)) : k in 0..n - 1 ]" },
    {
      "value": "(E, -0.45)",
      "display": { "point-size": 7, "point-color": "#e63946", "point-draggable": false }
    },
    {
      "value": "(C, -0.6)",
      "display": { "point-size": 7, "point-color": "#4ea8de", "point-draggable": false }
    },
    {
      "text": "Through any $n$ points with different $x$ passes exactly one polynomial of degree at most $n - 1$. Lagrange's form writes it down:\n\n$$p(x) = \\sum_{j=0}^{n-1} f(x_j) \\prod_{m \\ne j} \\frac{x - x_m}{x_j - x_m}.$$\n\nEach product is 1 at its own point and 0 at the others."
    },
    {
      "value": "lagrange(X, u) := sum(f(X[j]) * prod(if(m == j, 1, (u - X[m]) / (X[j] - X[m])), m in 0..n - 1), j in 0..n - 1)"
    },
    { "value": "errE := max([ abs(lagrange(E, u) - f(u)) : u in -1..1..0.005 ])" },
    { "value": "errC := max([ abs(lagrange(C, u) - f(u)) : u in -1..1..0.005 ])" },
    {
      "value": "tex('\\text{equally spaced: largest error } ${errE}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [12, 12],
        "text-size": 20,
        "text-digits": 3,
        "text-color": "#e63946"
      }
    },
    {
      "value": "tex('\\text{Chebyshev: largest error } ${errC}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [12, 44],
        "text-size": 20,
        "text-digits": 3,
        "text-color": "if(@colorScheme == 'dark', color('#4ea8de'), color('#1f6fa8'))"
      }
    },
    { "value": "{ (u, lagrange(E, u)) : -1 <= u <= 1 }", "display": { "line-color": "#e63946" } },
    { "value": "{ (u, lagrange(C, u)) : -1 <= u <= 1 }", "display": { "line-color": "#4ea8de" } },
    { "value": "y = f(x)", "display": { "line-color": "#9a9a9a", "line-width": 4 } },
    {
      "text": "The error of an interpolating polynomial is $f^{(n)}(\\xi)/n!$, at some point $\\xi$, times the node polynomial $\\prod_m (x - x_m)$. For 20 equally spaced points the node polynomial is over twenty thousand times larger near the ends than in the middle. The derivatives of this bump grow like $n!/w^n$, so past $|x| \\approx 0.73$ the error grows without bound. At the Chebyshev points the node polynomial rises equally high everywhere on $[-1, 1]$, and is as small as a polynomial of its degree can be.\n\nMake the bump wide, with $w$ near 1, and the red polynomial converges too. The trouble comes from the poles of $f$ at $\\pm i w$, which are close to the interval when $w$ is small. Fourier sums overshoot for a different reason, in [the Gibbs phenomenon](/examples/fourier-gibbs)."
    },
    { "value": "w := 0.2", "slider": { "min": 0.05, "max": 1 } }
  ]
}
```
