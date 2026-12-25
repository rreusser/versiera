---
tags: [2d, scalar-field, heatmap, special-functions, sliders, animation]
order: 118
section: waves
see: [color-fields]
---

```json
{
  "view": { "x-range": [-12, 12], "y-range": [-11.1, 11.1], "aspect": 1 },
  "cells": [
    { "text": "# Waves from a rotating source\n\nA source at the center turns like a lighthouse beam and sends out spiral waves, with `m` arms that wind outward and rotate. The color is the pressure, scaled by $\\sqrt r$ so that the far waves stay visible. The field inside the dashed circle hardly radiates, and is left out. Drag `m` to change the number of arms and `k` to change how tightly they wind." },
    { "value": "m := 3", "slider": { "min": 0, "max": 8, "step": 1 } },
    { "value": "k := 1.5", "slider": { "min": 0.5, "max": 3 } },
    { "text": "In two dimensions a wave $u(r, \\theta)\\,e^{-i\\omega t}$ of wavenumber $k$ satisfies Helmholtz's equation $\\nabla^2 u + k^2 u = 0$. Its solutions with angular pattern $e^{im\\theta}$ are Bessel functions of $kr$. The one that carries energy away from the source is the Hankel function $H_m^{(1)} = J_m + iY_m$, which for large $r$ is the outgoing wave $\\sqrt{2/\\pi kr}\\,e^{i(kr - m\\pi/2 - \\pi/4)}$. Far out, the real part of\n\n$$H_m^{(1)}(kr)\\,e^{i(m\\theta - \\omega t)}$$\n\nis constant along Archimedean spirals $r = (\\text{const} - m\\theta)/k$, and the whole pattern turns at the angular speed $\\omega/m$." },
    { "text": "On the dashed circle, $r = m/k$, a point turning with the pattern moves at the speed of the waves. For a pulsar this is the light cylinder, and for a propeller tip the sonic circle. Inside it the field turns with the source, and $|H_m^{(1)}(kr)|$ grows like $r^{-m}$ toward the center. Outside, the waves travel away. Drag `m` up and the quiet region grows. At `m = 0` the source pulsates, there is no quiet region, and the waves are rings." },
    {
      "value": "circle((0, 0), m / k)",
      "display": {
        "circle-line-color": "@background",
        "circle-line-dash": "dashed",
        "circle-line-halo-width": 1.5,
        "circle-line-halo-color": "withAlpha(@foreground, 0.7)",
        "circle-fill-color": "#303030",
        "circle-fill-opacity": 1
      }
    },
    {
      "value": "sqrt(k * abs(z)) * re(hankel1(m, k * abs(z)) * exp(i * (m * arg(z) - 5*@time)))",
      "display": {
        "scalar-field-color": "colormap(normalize(@value, -1, 1), @diverging)",
        "scalar-field-contour-step": 0,
        "scalar-field-legend": false,
        "omit": "|z| < m/k"
      }
    }
  ]
}
```
