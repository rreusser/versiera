---
tags: [scalar-field, complex, special-functions, waves, sliders, 2d]
order: 124
section: waves
see: [color-fields]
---

```json
{
  "view": { "x-range": [-4.5, 6.5], "y-range": [-0.5, 8], "aspect": 1 },
  "cells": [
    { "text": "# Diffraction at a straight edge\n\nLight passing a straight edge, such as a razor blade, does not cast a sharp shadow. The gray bar is the edge, lit from below, and the color is the intensity behind it. Bright and dark fringes curve away from the edge of the shadow, and a little light leaks into the shadow and fades without fringes. The blue curve is the intensity across a screen, the white line. Drag the blue dot to move the screen, and `lambda` to change the wavelength." },
    { "value": "lambda := 0.4", "slider": { "min": 0.1, "max": 1 } },
    { "value": "d := 6", "slider": { "min": 1, "max": 7.5 } },
    { "text": "By the Huygens–Fresnel principle, the field at a point is the sum of wavelets from every point of the opening. For a wavelength $\\lambda$ and a distance $y$ behind the edge, the sum is a complex error function:\n\n$$I = \\tfrac14\\left|\\operatorname{erfc}\\!\\left((i - 1)\\,x\\sqrt{\\frac{\\pi}{2\\lambda y}}\\right)\\right|^2.$$\n\nIt depends only on $x / \\sqrt{\\lambda y}$, so each fringe is a parabola $x^2 \\propto \\lambda y$, and a longer wavelength spreads them. The first bright fringe reaches 1.37 times the open intensity. At the edge of the shadow, where the blue dot is, the intensity is exactly ¼ for every `lambda` and `d`.\n\nThe same intensity is the squared length of a chord of the [Cornu spiral](/examples/cornu-spiral)." },
    { "value": "I(p, q) := abs(erfc((i - 1) * p * sqrt(pi / (2 * lambda * q))))^2 / 4" },
    { "value": "(0, d + 1 / 4)", "display": { "point-color": "#4cc9f0" } },
    {
      "value": "y = d + I(x, d)",
      "display": { "line-color": "#4cc9f0", "line-width": 2.5, "line-halo-width": 1.5, "line-halo-color": "#000000" }
    },
    {
      "value": "tex('I = \\tfrac14\\left|\\operatorname{erfc}\\!\\left((i - 1)\\,x\\sqrt{\\pi / 2\\lambda d}\\right)\\right|^2', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [12, 12],
        "text-size": 20,
        "text-color": "#ffffff",
        "text-halo-color": "#000000"
      }
    },
    { "value": "y = d", "display": { "line-color": "#ffffff", "line-width": 1, "line-opacity": 0.4 } },
    { "value": "segment((-5, 0), (0, 0))", "display": { "line-color": "#9a9a9a", "line-width": 6, "line-cap": "butt" } },
    {
      "value": "I(x, y)",
      "display": {
        "omit": "y < 0",
        "scalar-field-color": "colormap(normalize(@value, 0, 1.4), 'inferno')",
        "scalar-field-contour-step": 0,
        "scalar-field-legend": false
      }
    }
  ]
}
```
