---
tags: [scalar-field, implicit, animation, points, sliders, 2d]
order: 119
section: waves
see: [color-fields, points]
---

```json
{
  "view": { "x-range": [-6, 6], "y-range": [-5.6, 5.6], "aspect": 1 },
  "cells": [
    { "text": "# Two-source interference\n\nTwo point sources, the handles, send out circular waves of the same wavelength in step, like two fingers tapping a pond. Where crest meets crest the water rises twice as high. Where crest meets trough it stays still. The color is the height of the water, and the dashed curves are where it never moves. Drag `s`, half the distance between the sources, or either source." },
    { "value": "s := 2.128", "slider": { "min": 0.2, "max": 3 } },
    { "text": "A source at distance `r` contributes `sin(kr − ωt)`, with wavenumber `k = 4` (wavelength `λ = 2π/4`). The sum of the two is\n\n$$\\sin(kr_1 - \\omega t) + \\sin(kr_2 - \\omega t) = 2\\cos\\frac{k(r_1 - r_2)}{2}\\,\\sin\\!\\Big(\\frac{k(r_1 + r_2)}{2} - \\omega t\\Big).$$\n\nThis is a wave traveling outwards, times an amplitude that does not depend on time. The amplitude vanishes where the path difference $r_1 - r_2$ is an odd number of half wavelengths. Each such set of points is a branch of a hyperbola with the two sources as foci, called a nodal line." },
    { "value": "r1 := abs((x, y) - (0, s))" },
    { "value": "r2 := abs((x, y) - (0, -s))" },
    { "text": "Young's double slit is the same picture with slits for sources, and the dark fringes on a far screen are where the nodal lines meet it. Move the sources apart, and there are more nodal lines, closer together. Move them closer than half a wavelength, and there are none." },
    { "value": "(0, [1, -1] * s)" },
    {
      "value": "cos(2 * (r1 - r2)) = 0",
      "display": { "line-color": "withAlpha(@foreground, 0.9)", "line-width": 1.5, "line-dash": "dashed" }
    },
    {
      "value": "sin(4 * r1 - 3 * @time) + sin(4 * r2 - 3 * @time)",
      "display": {
        "scalar-field-color": "colormap(centered(@value), @diverging)",
        "scalar-field-contour-step": 0,
        "scalar-field-legend": false
      }
    }
  ]
}
```
