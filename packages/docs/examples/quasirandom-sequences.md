---
tags: [points, sets, sliders, 2d]
order: 87
section: geometry
see: [points]
---

```json
{
  "view": {
    "x-range": [-0.23841733504335672, 2.5184173350433565],
    "y-range": [-0.16983193277310926, 2.549831932773109],
    "aspect": 1
  },
  "cells": [
    { "text": "# Quasirandom points\n\nOne of my go-to tricks for distributing things pleasantly is a nice quasirandom sequence from Martin Roberts' post, [The Unreasonable Effectiveness of Quasirandom Sequences](https://extremelearning.com.au/unreasonable-effectiveness-of-quasirandom-sequences/) (site is down, see retrievable via [archive.org](https://web.archive.org/web/20260000000000*/https://extremelearning.com.au/unreasonable-effectiveness-of-quasirandom-sequences/)). Instead of random points which cluster or some other easy tricks which don't a achieve a pleasant low-discrepancy distribution, Martin Roberts' quasirandom sequences are extremely easy to implement and most of the time match what I'm actually looking for.\n\nThe $R_2$ sequence ([Roberts 2018](https://extremelearning.com.au/unreasonable-effectiveness-of-quasirandom-sequences/)) is the two-dimensional form of the golden-ratio sequence $\\{n/\\varphi\\}$. Its $n$-th point is\n\n$$\\left(\\left\\{\\tfrac12 + \\frac{n}{g}\\right\\},\\ \\left\\{\\tfrac12 + \\frac{n}{g^2}\\right\\}\\right),$$\n\nwhere $\\{\\cdot\\}$ is the fractional part and $g \\approx 1.3247$ is the *plastic number*, the real root of $g^3 = g + 1$. Each step adds the same vector and wraps around the square. Because $g$ is hard to approximate by fractions, the steps never line up into a lattice, and a point never lands close to an earlier one.\n\nYou can add more points and the earlier ones stay where they were, still evenly spread. This makes such sequences better than random sampling for averaging a function over a region. The error falls roughly like $1/N$ instead of $1/\\sqrt N$." },
    { "value": "N := 1500", "slider": { "min": 1, "max": 10000, "step": 1, "transform": "log" } },
    { "text": "Code for these sequences in 1D, 2D, and 3D are is provided below.\n\n```js\ng = 1.6180339887498948482\na1 = 1.0/g\nx[n] = (0.5+a1*n) % 1\n```\n\nIn two dimensions, with the plastic number:\n\n```js\ng = 1.32471795724474602596\na1 = 1.0/g\na2 = 1.0/(g*g)\nx[n] = (0.5+a1*n) % 1\ny[n] = (0.5+a2*n) % 1\n```\n\nIn three dimensions:\n\n```js\ng = 1.22074408460575947536\na1 = 1.0/g\na2 = 1.0/(g*g)\na3 = 1.0/(g*g*g)\nx[n] = (0.5+a1*n) % 1\ny[n] = (0.5+a2*n) % 1\nz[n] = (0.5+a3*n) % 1\n```\n\nDrag the slider and compare other patterns with Roberts' $R_2$ sequence." },
    { "value": "dot := clamp(110 / sqrt(N), 2.5, 8)" },
    { "value": "noise(s) := fract(sin(s) * 43758.5453)" },
    { "value": "W(k) := (noise(12.9898 * k), noise(78.233 * k))" },
    {
      "value": "{ W(k) + (0, 1.3) : k in 1..N }",
      "display": { "point-size": "dot", "point-color": "colormap(0.25 + 0.6 * k / N)", "point-draggable": false }
    },
    { "text": "The Halton sequence writes `k` in two bases and reflects the digits about the decimal point, which `vdc` does for one base. In bases 11 and 13 the first hundreds of points march along diagonal lines, because consecutive `k` step both digits nearly in lockstep." },
    { "value": "vdc(k, b) := sum(floor(k / b^j) % b / b^(j + 1), j in 0..12)" },
    { "value": "H(k, p, q) := (vdc(k, p), vdc(k, q))" },
    {
      "value": "{ H(k, 2, 3) + (1.25, 1.3) : k in 1..N }",
      "display": { "point-size": "dot", "point-color": "colormap(0.25 + 0.6 * k / N)", "point-draggable": false }
    },
    {
      "value": "{ H(k, 11, 13) : k in 1..N }",
      "display": { "point-size": "dot", "point-color": "colormap(0.25 + 0.6 * k / N)", "point-draggable": false }
    },
    { "value": "g := 1.32471795724474602596" },
    { "value": "R2(k) := ((0.5 + k / g) % 1, (0.5 + k / g^2) % 1)" },
    {
      "value": "{ R2(k) + (1.25, 0) : k in 1..N }",
      "display": { "point-size": "dot", "point-color": "colormap(0.25 + 0.6 * k / N)", "point-draggable": false }
    },
    {
      "folder": "Frames and titles",
      "collapsed": true,
      "cells": [
        {
          "value": "{ polygon((c, r), (c + 1, r), (c + 1, r + 1), (c, r + 1)) : c in [0, 1.25], r in [0, 1.3] }",
          "display": { "polygon-fill-opacity": 0, "polygon-line-color": "#8a8a8a", "polygon-line-width": 1 }
        },
        {
          "value": "tex('\\text{random}', (0.5, 2.3))",
          "display": { "text-anchor": "bottom", "text-offset": [0, -6], "text-size": 24 }
        },
        {
          "value": "tex('\\text{Halton } (2, 3)', (1.75, 2.3))",
          "display": { "text-anchor": "bottom", "text-offset": [0, -6], "text-size": 24 }
        },
        {
          "value": "tex('\\text{Halton } (11, 13)', (0.5, 1))",
          "display": { "text-anchor": "bottom", "text-offset": [0, -6], "text-size": 24 }
        },
        {
          "value": "tex('R_2', (1.75, 1))",
          "display": { "text-anchor": "bottom", "text-offset": [0, -6], "text-size": 24 }
        }
      ]
    }
  ],
  "style": { "grid-major-visible": false, "tick-visible": false, "label-visible": false, "frame-visible": false }
}
```
