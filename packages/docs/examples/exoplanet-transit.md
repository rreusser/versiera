---
tags: [scalar-field, sums, drawings, points, sliders, 2d]
order: 156.34
section: physics
see: [drawings, points]
---

```json
{
  "view": { "x-range": [-2.18, 2.01], "y-range": [-2.98, 1.9], "aspect": 1 },
  "style": { "grid-major-visible": false, "background": "black" },
  "cells": [
    { "text": "# An exoplanet transit\n\nA planet passing in front of its star blocks some of the light, and the star dims. Kepler and TESS found most known exoplanets by watching for these dips. Drag the planet across the star. The teal curve is the light we receive along its path, with the depth exaggerated ten times. Drag the point at the left to move the path up or down, and drag `p` to resize the planet. The dashed gray curve is the dip for a star of even brightness." },
    { "value": "p := 0.15", "slider": { "min": 0.02, "max": 0.3 } },
    { "text": "Lengths are in units of the star's radius, so `p` is $R_p/R_\\star$. The star is darker toward its edge, because there we look in at a slant and see only the higher, cooler layers. With $\\mu = \\sqrt{1 - r^2}$ at distance $r$ from the center, the quadratic law\n\n$$I(\\mu) = 1 - u_1(1 - \\mu) - u_2(1 - \\mu)^2$$\n\nfits real stars well. The starting values are close to a Sun-like star in Kepler's band. Set both to 0 for even brightness." },
    { "value": "u1 := 0.4", "slider": { "min": 0, "max": 1 } },
    { "value": "u2 := 0.26", "slider": { "min": -0.5, "max": 0.5 } },
    { "value": "I(r) := 1 - u1 * (1 - sqrt(1 - r^2)) - u2 * (1 - sqrt(1 - r^2))^2" },
    { "value": "(X, b)", "display": { "point-color": "#2a9d8f", "point-drags": ["X"] } },
    { "value": "(-1.8, b)", "display": { "point-color": "#2a9d8f", "point-drags": ["b"] } },
    { "value": "(X, L(F(X)))", "display": { "point-size": 8, "point-color": "#2a9d8f", "point-draggable": false } },
    {
      "value": "tex('\\text{depth} = ${100 * (1 - F(0))}\\%', (1.15, -1.05))",
      "display": { "text-color": "#2a9d8f", "text-digits": 3, "text-size": 20 }
    },
    {
      "value": "tex('p^2 = ${100 * p^2}\\%', (1.15, -1.25))",
      "display": { "text-color": "#8a8a8a", "text-digits": 3, "text-size": 20 }
    },
    {
      "value": "circle((X, b), p)",
      "display": {
        "circle-line-color": "#8a8a8a",
        "circle-fill-color": "#111111",
        "circle-fill-opacity": 1,
        "circle-line-width": 1
      }
    },
    { "value": "y = b", "display": { "line-color": "#ffffff80", "line-dash": "dashed" } },
    {
      "value": "segment((X, b - p), (X, L(F(X))))",
      "display": { "line-color": "#8a8a8a", "line-width": 1.25, "line-opacity": 0.8 }
    },
    { "text": "The hidden light is the star's brightness added up over the part of the disk the planet covers. When the planet's center is at distance $d$, its overlap with a disk of radius $r$ has the area\n\n$$A = r^2 \\arccos\\frac{d^2 + r^2 - p^2}{2dr} + p^2 \\arccos\\frac{d^2 + p^2 - r^2}{2dp} - \\tfrac12\\sqrt{(p + r - d)(d + r - p)(d - r + p)(d + r + p)}.$$\n\nCut the star into thin rings of one brightness each. The ring between $r_{k-1}$ and $r_k$ loses the area $A(r_k) - A(r_{k-1})$, and `blocked` adds up the light of 40 such rings. `F` divides by the star's whole light, $\\pi(1 - u_1/3 - u_2/6)$. [Mandel and Agol (2002)](https://arxiv.org/abs/astro-ph/0210099) give the same number in closed form with elliptic integrals." },
    { "value": "N := 40" },
    { "value": "A(r, d) := r^2 * acos(clamp((d^2 + r^2 - p^2) / (2 * d * r), -1, 1)) + p^2 * acos(clamp((d^2 + p^2 - r^2) / (2 * d * p), -1, 1)) - sqrt(max(0, (p + r - d) * (d + r - p) * (d - r + p) * (d + r + p))) / 2" },
    { "value": "blocked(d, lo, w) := sum(I(lo + w * (k - 0.5)) * (A(lo + w * k, d) - A(lo + w * (k - 1), d)), k in 1..N)" },
    { "value": "D(s) := max(abs((s, b)), 0.000001)" },
    { "value": "lo(s) := max(0.000001, D(s) - p)" },
    { "value": "F(s) := if(D(s) < 1 + p, 1 - blocked(D(s), lo(s), (min(1, D(s) + p) - lo(s)) / N) / (pi * (1 - u1 / 3 - u2 / 6)), 1)" },
    { "value": "U(s) := 1 - A(1, D(s)) / pi" },
    { "text": "A star of even brightness gives a flat bottom of depth exactly $p^2$. With a darker edge the bottom is round. In the middle of a central transit the dip is about $1.19\\,p^2$, because the planet hides the brightest part of the star, and near the edge it is shallower. Drag the path up, and the planet takes longer to enter and leave. Above $b = 1 - p$ the curve is a V.\n\nAstronomers read the curve the other way. The depth gives the planet's size, the length of the entry gives $b$, and the curvature of the bottom gives the darkening of a star nobody can resolve ([Winn's review](https://arxiv.org/abs/1001.2010))." },
    { "value": "L(f) := -1.4 - 10 * (1 - f)" },
    { "value": "{ (s, L(F(s))) : -1.8 <= s <= 1.8 }", "display": { "line-color": "#2a9d8f", "line-width": 2.5 } },
    {
      "value": "{ (s, L(U(s))) : -1.8 <= s <= 1.8 }",
      "display": { "line-color": "#8a8a8a", "line-width": 1.5, "line-dash": "dashed" }
    },
    {
      "value": "if(abs((x, y)) < 1, I(abs((x, y))))",
      "display": {
        "scalar-field-color": "colormap(normalize(@value, 0, 1.15), 'inferno')",
        "scalar-field-contour-step": 0,
        "scalar-field-legend": false
      }
    },
    { "value": "X := 0.052", "slider": { "min": -1.8, "max": 1.8 } },
    { "value": "b := 0.532", "slider": { "min": -1.3, "max": 1.3 } }
  ]
}
```
