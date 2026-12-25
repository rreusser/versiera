---
tags: [scalar-field, special-functions, parametric, points, sliders, editable, 2d]
order: 130
section: waves
see: [piecewise, color-fields]
draft: true
---

```json
{
  "view": { "x-range": [-6, 6], "y-range": [-5.5, 3.5], "aspect": 1 },
  "cells": [
    {
      "text": "# The fold caustic and the rainbow\n\nRays of light that all graze one curve, the dashed parabola, pile up along it. The curve is a caustic, of the simplest kind, a fold. No ray reaches the region inside it, and the light dies away there. Outside, the light breaks into bright and dark fringes. The blue curve is the brightness along the vertical line through the handle. Drag the handle, or change the wavelength `lambda`.\n\nA rainbow is this pattern. Sunlight leaving a raindrop after one reflection inside has a caustic, and its fold is the bow."
    },
    { "value": "lambda := 0.5", "slider": { "min": 0.2, "max": 1.5 } },
    {
      "text": "The faint lines are a few of the rays, all running left to right. Two of them pass through any point outside the curve, the white ones at the handle. One has already touched the caustic $y = c\\,x^2$ and the other is on its way to it. The difference in phase between them is\n\n$$\\Delta = k\\,\\big(\\ell_1 + \\ell_2 - \\text{arc}\\big), \\qquad k = 2\\pi/\\lambda,$$\n\nwhere $\\ell_1$ and $\\ell_2$ are the straight pieces from the point to the curve and \"arc\" is the length of the curve between them. It is zero on the caustic, where the two rays merge, and grows away from it."
    },
    { "value": "c := 0.15" },
    { "value": "k := 2 * pi / lambda" },
    { "value": "caustic(s) := (s, c * s^2)" },
    { "value": "w(s) := sqrt(1 + 4 * c^2 * s^2)" },
    { "value": "tangent(s) := (1, 2 * c * s) / w(s)" },
    {
      "value": "phase(s, p) := k * ((2 * c * s * w(s) + asinh(2 * c * s)) / (4 * c) + (p - s) * w(s))"
    },
    { "value": "q(p, r) := sqrt(p^2 - r / c)", "numbers": "real" },
    {
      "text": "Geometric optics gives two such rays the fringes $1 + \\sin\\Delta$, under a brightness that is infinite at the caustic. The uniform approximation of Chester, Friedman and Ursell removes the infinity by stretching the Airy function to fit. Choose $\\zeta$ with $\\tfrac23\\zeta^{3/2} = \\Delta/2$. Then the brightness is\n\n$$I = \\operatorname{Ai}(-\\zeta)^2.$$\n\nNear the curve, $\\zeta \\approx (2k^2/\\rho)^{1/3} n$, where $n$ is the distance from the curve and $\\rho$ its radius of curvature. So the fringes scale with the wavelength as $\\lambda^{2/3}$. Inside the curve $\\zeta < 0$, and $\\operatorname{Ai}$ decays."
    },
    {
      "value": "zeta(p, r) := if(r < c * p^2, (0.75 * abs(phase(p - q(p, r), p) - phase(p + q(p, r), p)))^(2 / 3), -(4 * c * k^2)^(1 / 3) * (r - c * p^2) / (1 + 4 * c^2 * p^2))"
    },
    { "value": "I(p, r) := airyai(-zeta(p, r))^2" },
    {
      "text": "The brightness peaks at $\\zeta = 1.02$, just outside the curve, and then falls in fringes that get closer and weaker. The dashed white curve is what geometric optics says, $1/(2\\pi\\sqrt\\zeta)$. It averages the fringes far out and runs off to infinity at the edge."
    },
    { "value": "(px, py) := (-2.5, -1.5)", "editable": true },
    { "value": "g := 5" },
    { "value": "s1 := px - q(px, py)" },
    { "value": "s2 := px + q(px, py)" },
    {
      "value": "tex('I = \\operatorname{Ai}(-\\zeta)^2', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [12, 12],
        "text-size": 20,
        "text-color": "#ffffff",
        "text-halo-color": "#000000"
      }
    },
    { "value": "(px, py)", "display": { "point-color": "#4cc9f0" } },
    {
      "value": "[segment(caustic(s1), (px, py)), segment((px, py), caustic(s2))]",
      "display": { "line-head": "end", "line-color": "#ffffff" }
    },
    {
      "value": "{ (px + g * I(px, t), t) : -6 <= t <= 4 }",
      "display": {
        "line-color": "#4cc9f0",
        "line-width": 2.5,
        "line-halo-width": 1.5,
        "line-halo-color": "#000000"
      }
    },
    {
      "value": "{ (px + min(g / (2 * pi * sqrt(zeta(px, t))), 30), t) : -6 <= t <= c * px^2 }",
      "display": {
        "line-color": "#ffffff",
        "line-width": 1.5,
        "line-dash": "dashed",
        "line-opacity": 0.85
      }
    },
    {
      "value": "segment((px, -6), (px, 4))",
      "display": { "line-color": "#ffffff", "line-width": 1, "line-opacity": 0.4 }
    },
    {
      "value": "y = c * x^2",
      "display": {
        "line-color": "#ffffff",
        "line-width": 1.5,
        "line-dash": "dashed",
        "line-opacity": 0.8
      }
    },
    {
      "value": "{ segment(caustic(s) - 12 * tangent(s), caustic(s) + 12 * tangent(s)) : s in -9..9..0.5 }",
      "display": { "line-color": "#ffffff", "line-width": 1, "line-opacity": 0.15 }
    },
    {
      "value": "I(x, y)",
      "display": {
        "scalar-field-color": "colormap(normalize(@value, 0, 0.3), 'inferno')",
        "scalar-field-contour-step": 0,
        "scalar-field-legend": false
      }
    },
    {
      "text": "Airy worked out this integral in 1838 to explain the supernumeraries, the faint extra bows inside the main rainbow. They are these fringes, and geometric optics cannot produce them. Where folds meet, the fringes are those of the [Pearcey integral](/examples/pearcey-integral) and [the swallowtail](/examples/swallowtail)."
    }
  ]
}
```
