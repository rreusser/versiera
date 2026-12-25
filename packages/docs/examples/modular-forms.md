---
tags: [complex, domain-coloring, special-functions, sets, points, text, sliders, 2d]
order: 111.5
section: complex
see: [complex-fields]
draft: true
---

```json
{
  "view": { "x-range": [-1.5, 1.5], "y-range": [0, 2.1], "aspect": 1 },
  "style": { "grid-major-visible": false },
  "cells": [
    {
      "text": "# The modular j-invariant\n\nThis is Klein's $j$-invariant over the upper half-plane, drawn by domain coloring. The bold outline is the fundamental domain, and each of the thin tiles holds the same picture, bent to fit. Drag the blue handle $\\tau$. The gold point is the matching point of the fundamental domain, and the readout shows that $j$ has the same value at both.\n\nThe tiles repeat because $j$ does not change under $\\tau \\mapsto \\tau + 1$ or $\\tau \\mapsto -1/\\tau$. Together these generate every map $\\tau \\mapsto (a\\tau + b)/(c\\tau + d)$ with integers $ad - bc = 1$, the modular group $\\mathrm{SL}(2, \\mathbb{Z})$."
    },
    {
      "text": "A modular form of weight $k$ satisfies $f\\big(\\tfrac{a\\tau + b}{c\\tau + d}\\big) = (c\\tau + d)^k f(\\tau)$. It has period 1, so it is a power series in $q = e^{2\\pi i \\tau}$, which is small high up in the half-plane. Two of them build $j$, the Eisenstein series of weight 4 and the discriminant of weight 12:\n\n$$E_4 = 1 + 240 \\sum_{n \\ge 1} \\frac{n^3 q^n}{1 - q^n}, \\qquad \\Delta = q \\prod_{n \\ge 1} (1 - q^n)^{24}.$$\n\nTheir weights cancel in the quotient\n\n$$j(\\tau) = \\frac{E_4^3}{\\Delta} = \\frac{1}{q} + 744 + 196884\\, q + 21493760\\, q^2 + \\cdots.$$\n\nThe formula makes the symmetry under $\\tau \\mapsto \\tau + 1$ obvious. The symmetry under $\\tau \\mapsto -1/\\tau$ is a theorem, and the colors show that it holds."
    },
    { "value": "N := 30" },
    { "value": "qn(w, n) := exp(2 * pi * i * n * w)" },
    { "value": "E4(w) := 1 + 240 * sum(n^3 * qn(w, n) / (1 - qn(w, n)), n in 1..N)" },
    { "value": "Delta(w) := qn(w, 1) * prod(1 - qn(w, n), n in 1..N)^24" },
    { "value": "j(w) := E4(w)^3 / Delta(w)" },
    {
      "text": "To carry $\\tau$ into the fundamental domain, shift it by a whole number until $|\\operatorname{Re}\\tau| \\le \\tfrac12$. If it is then inside the unit circle, replace it by $-1/\\tau$, which raises it, and repeat. This is Gauss's reduction of binary quadratic forms. The white dots are the steps on the way."
    },
    { "value": "tau := tx + ty * i" },
    { "value": "shift(w) := w - round(re(w))" },
    { "value": "step(w) := if(abs(shift(w)) < 1, -1 / shift(w), shift(w))" },
    { "value": "O := orbit(step, tau, 5)" },
    { "value": "reduced := O[5]" },
    { "value": "tau", "display": { "point-color": "#1f77b4" } },
    {
      "value": "reduced",
      "display": { "point-size": 11, "point-color": "#e9c46a", "point-draggable": false }
    },
    {
      "value": "[O[1], O[2], O[3], O[4]]",
      "display": {
        "point-size": 6,
        "point-color": "#ffffff",
        "point-opacity": 0.8,
        "point-draggable": false
      }
    },
    {
      "value": "text('j(τ) = ${j(tau)}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [12, 12],
        "text-size": 16,
        "text-digits": 7,
        "text-color": "if(@colorScheme == 'dark', color('#4ea1ff'), color('#1f6fc4'))",
        "text-halo-width": 3
      }
    },
    {
      "value": "text('j(reduced) = ${j(reduced)}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [12, 38],
        "text-size": 16,
        "text-digits": 7,
        "text-color": "if(@colorScheme == 'dark', color('#e0b030'), color('#8a6400'))",
        "text-halo-width": 3
      }
    },
    {
      "text": "Two points of the fundamental domain are special. At $\\tau = i$, which $-1/\\tau$ fixes, $j = 1728$ and $j'(i) = 0$, so the bands cross in a saddle. At $\\rho = e^{2\\pi i/3}$ six tiles meet, and $j$ has a triple zero, where the hues turn three times. $j$ takes every other value exactly once in the fundamental domain."
    },
    {
      "value": "tex('j = 1728', 1i)",
      "display": {
        "text-anchor": "top",
        "text-offset": [0, 6],
        "text-size": 16,
        "text-halo-width": 3
      }
    },
    {
      "value": "tex('j = 0', exp(2i * pi / 3))",
      "display": {
        "text-anchor": "right",
        "text-offset": [-6, 0],
        "text-size": 16,
        "text-halo-width": 3
      }
    },
    {
      "value": "{ exp(i * s) : pi / 3 <= s <= 2 * pi / 3 }",
      "display": { "line-color": "#ffffff", "line-width": 3 }
    },
    {
      "value": "{ m - 0.5 + s * i : m in 0..1, sqrt(3) / 2 <= s <= 2.2 }",
      "display": { "line-color": "#ffffff", "line-width": 3 }
    },
    {
      "text": "The tiles are the images of the fundamental domain under the 80 matrices $\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}$ below. There are infinitely many more, smaller and smaller toward the real axis. Each is a hyperbolic triangle with angles $\\pi/3$, $\\pi/3$ and $0$, so in the hyperbolic metric they all have the same area, $\\pi/3$."
    },
    {
      "folder": "The 80 matrices",
      "collapsed": true,
      "cells": [
        {
          "value": "A := [1, 1, 1, -2, -2, -2, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 2, 2, -3, -3, -3, -3, -1, -1, -1, -1, 1, 1, 1, 1, 3, 3, 3, 3, -5, -5, -4, -4, -2, -2, -1, -1, 1, 1, 2, 2, 4, 4, 5, 5, -5, -3, -1, 1, 3, 5]"
        },
        {
          "value": "B := [0, 1, -1, 1, 3, 5, -1, -2, 0, -3, 1, -4, 2, -5, 3, -6, 4, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, 0, -2, 1, -3, 2, -4, 3, -5, 4, -6, 1, 3, 5, 1, -2, 4, -5, 0, -1, 1, -2, 0, -1, 1, -2, 1, 4, -2, -5, -2, 3, 1, -3, -1, 1, 0, -1, 0, -1, -1, 1, 1, -3, -2, 3, 1, -1, 0, 0, -1, 1]"
        },
        {
          "value": "C := [0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 4, 4, 4, 4, 4, 4]"
        },
        {
          "value": "D := [1, 1, 1, -1, -2, -3, 0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 1, 2, 3, -1, 1, -3, 3, -1, 1, -3, 3, 1, -1, 3, -3, 1, 3, -1, -3, 1, -2, -1, 2, 1, -2, -1, 2, 1, -2, -1, 2, 1, -2, -1, 2, -1, 1, -1, 1, -1, 1]"
        }
      ]
    },
    { "value": "tile(k, w) := (A[k] * w + B[k]) / (C[k] * w + D[k])" },
    {
      "value": "{ tile(k, exp(i * s)) : k in 0..79, pi / 3 <= s <= 2 * pi / 3 }",
      "display": { "line-color": "#ffffff", "line-width": 1, "line-opacity": 0.55 }
    },
    {
      "value": "{ tile(k, m - 0.5 + i * sqrt(3) / (2 * s)) : k in 0..79, m in 0..1, 0.02 <= s <= 1 }",
      "display": { "line-color": "#ffffff", "line-width": 1, "line-opacity": 0.55 }
    },
    {
      "value": "y = 0.1",
      "display": { "line-color": "#8a8a8a", "line-width": 1.5, "line-dash": "dashed" }
    },
    { "value": "j(z)", "display": { "omit": "y < 0.1" } },
    {
      "text": "The sums stop at $N = 30$ terms, which is enough above the dashed line. Nothing is drawn below it, where the terms shrink too slowly.\n\nMcKay noticed that the coefficient 196884 is $1 + 196883$, and that 196883 is the dimension of the smallest faithful representation of the Monster, the largest sporadic finite simple group. Every coefficient of $j$ is a sum of such dimensions. Conway and Norton's conjecture about this, called monstrous moonshine, was proved by [Borcherds](https://doi.org/10.1007/BF01232032) in 1992.\n\nFor more, read D. Zagier, [Elliptic modular forms and their applications](https://doi.org/10.1007/978-3-540-74119-0_1) (2008). The ratio of the periods in [the lattice of Jacobi's sn](/examples/jacobi-lattice) is a $\\tau$, and lattices with the same $j$ are the same up to scale and rotation."
    },
    { "value": "tx := 0.3", "slider": { "min": -1.45, "max": 1.45 } },
    { "value": "ty := 0.35", "slider": { "min": 0.15, "max": 2.05 } }
  ]
}
```
