---
tags: [2d, scalar-field, heatmap, special-functions, sliders]
order: 120
section: waves
see: [color-fields, drawings]
---

```json
{
  "view": {
    "x-range": [-3.738872243528284, 3.461127756471716],
    "y-range": [-3.2223483940556092, 3.2114004074784277],
    "aspect": 1
  },
  "cells": [
    { "text": "# The Airy disc and the Rayleigh criterion\n\nThis is how two stars look through a telescope with a circular aperture. Diffraction spreads each star into a bright disc ringed by faint circles. The curve over the picture is the brightness along the line through both stars, from zero on the lower line to the peak of one star, $I_0$, on the stars' own row. Drag `d`, or either dot on the lower line, to see when the two stars can be told apart." },
    { "value": "d := 1.297", "slider": { "min": 0, "max": 3 } },
    { "text": "Light from a distant point, passing an aperture of diameter $D$, lands at an angle $\\theta$ from the axis with intensity\n\n$$I(\\theta) = I_0 \\left(\\frac{2 J_1(x)}{x}\\right)^2, \\qquad x = \\frac{\\pi D \\sin\\theta}{\\lambda},$$\n\nwhere $J_1$ is the Bessel function of order one and $\\lambda$ the wavelength. The axes are in units of $\\lambda/D$, so $x = \\pi r$. The central disc is called the Airy disc. It ends at the first zero of $J_1$, $x = 3.8317\\ldots$, which is $r = 1.22$. The first ring beyond it is under 2% as bright as the peak, and the next 0.4%." },
    { "value": "s(r) := max(pi * r, 1e-6)" },
    { "value": "A(r) := (2 * besselj1(s(r)) / s(r))^2" },
    { "text": "Two stars of equal brightness add their intensities. Lord Rayleigh's criterion calls them resolved when the peak of one sits on the first dark ring of the other, $d = 1.22\\,\\lambda/D$. There the profile dips to about 74% of its peaks between them. Closer than that, the dip fills in and the two blur into one elongated blob. A larger aperture shrinks $\\lambda/D$, which is why telescopes are built wide." },
    { "value": "I(p, q) := A(sqrt((p - d / 2)^2 + q^2)) + A(sqrt((p + d / 2)^2 + q^2))" },
    { "value": "profile(p) := 2.4 * (I(p, 0) - 1)" },
    { "value": "stars := [-d / 2, d / 2]" },
    {
      "value": "[tex('I = I_0', (view(1, 0)[0], 0)), tex('I = 0', (view(1, 0)[0], -2.4))]",
      "display": {
        "text-anchor": "bottom-right",
        "text-offset": [-8, -4],
        "text-size": 16,
        "text-color": "@foreground",
        "text-halo-color": "@background"
      }
    },
    { "value": "(stars, -2.4)", "display": { "point-color": "if(@colorScheme == 'dark', '#4cc9f0', '#0072b2')" } },
    {
      "value": "y = profile(x)",
      "display": {
        "line-color": "if(@colorScheme == 'dark', '#4cc9f0', '#0072b2')",
        "line-width": 2.5,
        "line-halo-width": 1.5,
        "line-halo-color": "@background"
      }
    },
    { "value": "y = [0, -2.4]", "display": { "line-color": "@foreground", "line-width": 1, "line-opacity": 0.4 } },
    { "text": "The colors follow $\\log_{10} I$ from $-3$ to 0. On a linear scale only the discs would show." },
    {
      "value": "log10(I(x, y))",
      "display": {
        "scalar-field-color": "colormap(normalize(@value, -3, 0))",
        "scalar-field-contour-step": 0,
        "scalar-field-legend": false
      }
    }
  ]
}
```
