---
tags: [scalar-field, complex, special-functions, points, sliders, 2d]
order: 125
section: waves
see: [color-fields]
---

```json
{
  "view": { "x-range": [-6, 6], "y-range": [-0.6, 8.4], "aspect": 1 },
  "cells": [
    { "text": "# Diffraction by a slit\n\nLight comes up from below and passes a slit in a wall, the gap between the gray bars. Just behind the slit it is a beam with sharp sides. Farther on the beam ripples, then spreads, and at last settles into one bright band with faint ones beside it. Drag the two dark handles to widen or narrow the slit, and the blue handle to move the screen. The blue curve is the brightness along the screen, and `lambda` is the wavelength." },
    { "value": "lambda := 0.4", "slider": { "min": 0.1, "max": 1 } },
    { "text": "Each point of the opening sends out a wavelet, and the light at a point behind the wall is their sum. For a single straight edge at $x = e$ that sum is a complex error function, as in [Diffraction at a straight edge](/examples/knife-edge-diffraction):\n\n$$E(x - e, y) = \\tfrac12\\operatorname{erfc}\\!\\left((i - 1)\\,(x - e)\\sqrt{\\frac{\\pi}{2\\lambda y}}\\right).$$\n\nA slit is everything beyond its left edge, less everything beyond its right edge. So its light is the difference of two of these, and the brightness is the square of its size." },
    { "value": "E(p, q) := erfc((i - 1) * p * sqrt(pi / (2 * lambda * q))) / 2" },
    { "value": "I(p, q) := abs(E(p - a, q) - E(p - b, q))^2" },
    { "value": "w := abs(b - a)" },
    { "value": "nf := w^2 / (4 * lambda * d)" },
    { "text": "What the screen shows depends on one number, the Fresnel number $N_F = w^2 / 4\\lambda d$, for a slit of width $w$ at distance $d$. It counts how many half-wavelengths the path from the slit's edge is longer than the path from its middle. When it is large, the beam keeps the slit's width and ripples, with about $N_F$ bumps. When it is below 1, the wavelets arrive nearly in step and the pattern is the far-field one, the dashed white curve,\n\n$$I_\\infty = \\frac{w^2}{\\lambda d}\\,\\operatorname{sinc}^2\\!\\left(\\frac{w\\,(x - c)}{\\lambda d}\\right),$$\n\nwith $c$ the middle of the slit. It gets wider as the slit gets narrower. Drag the screen toward the wall, or widen the slit, and the blue curve leaves the dashed one." },
    {
      "value": "tex('N_F = ${nf}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [12, 12],
        "text-size": 20,
        "text-digits": 3,
        "text-color": "#ffffff",
        "text-halo-color": "#000000"
      }
    },
    { "value": "([a, b], 0)", "display": { "point-color": "#333333" } },
    { "value": "(-5.5, d)", "display": { "point-color": "#4cc9f0" } },
    {
      "value": "y = d + I(x, d)",
      "display": { "line-color": "#4cc9f0", "line-width": 2.5, "line-halo-width": 1.5, "line-halo-color": "#000000" }
    },
    {
      "value": "y = d + w^2 / (lambda * d) * sinc(w * (x - (a + b) / 2) / (lambda * d))^2",
      "display": { "line-color": "#ffffff", "line-width": 1.5, "line-dash": "dashed", "line-opacity": 0.85 }
    },
    { "value": "y = d", "display": { "line-color": "#ffffff", "line-width": 1, "line-opacity": 0.4 } },
    {
      "value": "{ segment((-9, 0), (min(a, b), 0)), segment((max(a, b), 0), (9, 0)) }",
      "display": { "line-color": "#9a9a9a", "line-width": 6, "line-cap": "butt" }
    },
    {
      "value": "I(x, y)",
      "display": {
        "omit": "y < 0",
        "scalar-field-color": "colormap(normalize(@value, 0, 1.6), 'inferno')",
        "scalar-field-contour-step": 0,
        "scalar-field-legend": false
      }
    },
    { "value": "a := -1", "slider": { "min": -5, "max": 5 } },
    { "value": "b := 1", "slider": { "min": -5, "max": 5 } },
    { "value": "d := 6.5", "slider": { "min": 0.5, "max": 7.4 } }
  ]
}
```
