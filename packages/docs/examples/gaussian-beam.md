---
tags: [scalar-field, complex, points, sliders, animation, 2d]
order: 126
section: waves
see: [color-fields, drawings]
---

```json
{
  "view": { "x-range": [-12, 12], "y-range": [-11.1, 11.1], "aspect": 1 },
  "cells": [
    { "text": "# A Gaussian beam through its focus\n\nA laser beam travels to the right through its focus. It narrows to a waist, never to a point, and spreads again. The red and blue bands are the crests and troughs of the light. Drag either handle at the waist to squeeze the beam, and see that a tighter waist makes it spread faster on both sides. The bar at the lower left is four wavelengths long. Drag its right end to change the wavelength." },
    { "value": "w0 := 1", "slider": { "min": 0.6, "max": 3.5 } },
    { "value": "lambda := 1", "slider": { "min": 0.6, "max": 2 } },
    { "text": "One length sets the shape, the Rayleigh range $z_R = \\pi w_0^2 / \\lambda$, marked by the dashed uprights. Within it the beam is nearly straight. Beyond it the beam widens along the dashed lines, at the angle $\\lambda / \\pi w_0$. The solid curves are its radius,\n\n$$w(x) = w_0\\sqrt{1 + x^2 / z_R^2}.$$\n\nThe whole field is one formula in the complex number $q = x - i z_R$, with the focus at the origin:\n\n$$E = \\frac{-i z_R}{q}\\,\\exp\\!\\left(i k x + \\frac{i k\\,y^2}{2q}\\right), \\qquad k = \\frac{2\\pi}{\\lambda}.$$\n\nThe imaginary part of $1/q$ gives the Gaussian profile, and its real part bends the wavefronts. They are flat at the waist, most curved at the uprights, and nearly circles about the focus far away." },
    { "value": "k := 2 * pi / lambda" },
    { "value": "zr := pi * w0^2 / lambda" },
    { "value": "q(p) := p - i * zr" },
    { "value": "E(p, s) := -i * zr / q(p) * exp(i * k * p + i * k * s^2 / (2 * q(p)))" },
    { "value": "w(p) := w0 * sqrt(1 + (p / zr)^2)" },
    { "value": "B := view(0.12, 0.07)" },
    { "value": "h := (view(1, 0)[0] - view(0, 0)[0]) / 100" },
    {
      "value": "tex('z_R = ${zr}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [12, 12],
        "text-size": 20,
        "text-digits": 3,
        "text-color": "@foreground",
        "text-halo-color": "@background"
      }
    },
    {
      "value": "tex('\\lambda = ${lambda}', B)",
      "display": {
        "text-anchor": "bottom-left",
        "text-offset": [0, -12],
        "text-size": 20,
        "text-digits": 3,
        "text-color": "@foreground",
        "text-halo-color": "@background"
      }
    },
    { "value": "(0, [1, -1] * w0)" },
    { "value": "B + (4 * lambda, 0)" },
    {
      "value": "segment(B, B + (4 * lambda, 0))",
      "display": {
        "line-color": "@foreground",
        "line-opacity": 0.65,
        "line-width": 1.5,
        "line-halo-width": 1.5,
        "line-halo-color": "withAlpha(@background, 0.53)"
      }
    },
    {
      "value": "{ segment(B + (n * lambda, -h / 2), B + (n * lambda, h / 2)) : n in 0..3 }",
      "display": { "line-color": "@foreground", "line-opacity": 0.65, "line-width": 1.5 }
    },
    { "text": "The factor in front, $-i z_R / q$, turns by the angle $-\\arctan(x/z_R)$, which is called the Gouy phase. To see it, watch the dots on the axis. They move at the speed of a plane wave of the same wavelength, and sit on a crest at the focus. Before the focus the crests are behind them, and after it the crests are ahead. From one side to the other the beam gains half a wavelength on the plane wave." },
    {
      "value": "{ (lambda * (n + mod(@time / pi, 1)), 0) : n in -30..30 }",
      "display": {
        "point-color": "@background",
        "point-line-color": "@foreground",
        "point-line-width": 1.5,
        "point-draggable": false
      }
    },
    {
      "value": "y = [1, -1] * w(x)",
      "display": {
        "line-color": "@foreground",
        "line-halo-width": 1.5,
        "line-halo-color": "withAlpha(@background, 0.55)"
      }
    },
    { "value": "uprights := [-zr, zr]" },
    {
      "value": "y = [1, -1] * x * lambda / (pi * w0)",
      "display": {
        "line-color": "@foreground",
        "line-width": 1.6,
        "line-opacity": 0.9,
        "line-dash": "dashed",
        "line-halo-width": 1.5,
        "line-halo-color": "withAlpha(@background, 0.45)"
      }
    },
    {
      "value": "segment((uprights, -1.5 * w0), (uprights, 1.5 * w0))",
      "display": {
        "line-color": "@foreground",
        "line-opacity": 0.9,
        "line-width": 1.6,
        "line-dash": "dashed",
        "line-halo-width": 1.5,
        "line-halo-color": "withAlpha(@background, 0.45)"
      }
    },
    { "text": "The colors show the wave divided by the square root of its size, so that the faint wavefronts far from the focus can still be seen." },
    {
      "value": "re(E(x, y) * exp(-2i * @time)) / sqrt(abs(E(x, y)) + 0.02)",
      "display": {
        "scalar-field-color": "colormap(normalize(@value, -1, 1), @diverging)",
        "scalar-field-contour-step": 0,
        "scalar-field-legend": false
      }
    }
  ]
}
```
