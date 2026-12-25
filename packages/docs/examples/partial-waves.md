---
tags: [2d, scalar-field, heatmap, special-functions, sliders, animation]
order: 121
section: waves
see: [color-fields]
---

```json
{
  "view": { "x-range": [-24, 24], "y-range": [-22.2, 22.2], "aspect": 1 },
  "cells": [
    { "text": "# A plane wave in partial waves\n\nThis is a plane wave running to the right, rebuilt from the first `L + 1` spherical waves centered on the origin. Inside the dashed circle the wavefronts are already straight. Outside it there are too few terms, and the fronts bend and break up into a spherical wave. Drag `L` up, or drag the handle on the circle outward, and the region where the sum is right grows with it." },
    { "value": "L := 8", "slider": { "min": 0, "max": 16, "step": 1 } },
    { "value": "(L, 0)", "display": { "point-color": "teal" } },
    {
      "value": "tex('L = ${L}', (L, 0))",
      "display": {
        "text-anchor": "top-left",
        "text-size": 16,
        "text-offset": [12, 4],
        "text-color": "@foreground",
        "text-halo-width": 2,
        "text-halo-color": "@background"
      }
    },
    {
      "value": "circle((0, 0), L)",
      "display": { "circle-line-color": "@foreground", "circle-line-dash": "dashed", "circle-line-width": 3 }
    },
    { "text": "Scattering by an atom, a nucleus or a droplet is worked out in spherical coordinates around the scatterer. There the regular solutions of Helmholtz's equation $\\nabla^2 u + k^2 u = 0$ are $j_l(kr)\\,P_l(\\cos\\theta)$, a spherical Bessel function times a Legendre polynomial. The plane wave $e^{ikz}$ is their sum (Rayleigh's formula):\n\n$$e^{ikr\\cos\\theta} = \\sum_{l=0}^{\\infty} (2l+1)\\, i^l\\, j_l(kr)\\, P_l(\\cos\\theta).$$\n\nThe picture is a slice through the axis, with $k = 1$. The function $j_l(kr)$ stays near zero until $kr \\approx l$, so the terms up to $L$ build the wave inside $kr \\approx L$ and nothing beyond.\n\nEach term $l$ is a partial wave of angular momentum $\\hbar l$. A classical particle with that angular momentum passes the origin at the distance $l/k$. This is why a target of radius $a$ scatters only the partial waves with $l \\lesssim ka$." },
    {
      "value": "sum((2 * l + 1) * sphericalbesselj(l, abs(z)) * legendrep(l, re(z) / abs(z)) * cos(l * pi / 2 - @time*4), l in 0..L)",
      "display": {
        "scalar-field-color": "colormap(normalize(@value, -1.5, 1.5), @diverging)",
        "scalar-field-contour-step": 0,
        "scalar-field-legend": false
      }
    }
  ]
}
```
