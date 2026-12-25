---
tags: [2d, scalar-field, heatmap, special-functions, sliders, animation]
order: 114
section: waves
see: [color-fields]
---

```json
{
  "view": { "x-range": [-1.25, 1.25], "y-range": [-1.13, 1.13], "aspect": 1 },
  "style": {
    "axis-visible": false,
    "grid-major-visible": false,
    "frame-visible": false,
    "tick-visible": false,
    "label-visible": false
  },
  "cells": [
    { "text": "# A drum mode\n\nThis is a circular drum, clamped at its rim and vibrating in one of its normal modes. The color is the height of the membrane, warm above and cool below. `m` is the number of nodal diameters, the straight lines through the center that never move. `n` is the number of nodal circles, counting the rim. Change `m` and `n` to step through the modes." },
    { "value": "m := 3", "slider": { "min": 0, "max": 6, "step": 1 } },
    { "value": "n := 2", "slider": { "min": 1, "max": 4, "step": 1 } },
    { "text": "The membrane obeys the wave equation $u_{tt} = c^2 \\nabla^2 u$. A solution that keeps its shape while it oscillates has the form\n\n$$u = J_m(kr) \\cos(m\\theta) \\cos(c k t),$$\n\nwhere $J_m$ is the Bessel function of order $m$. The angular factor must come back to itself after a full turn, so $m$ is a whole number. The rim must not move, so $J_m(k) = 0$. The $n$-th zero of $J_m$, $k = j_{m,n}$, gives the mode with $n - 1$ nodal circles inside the rim.\n\nThe frequencies $c\\,j_{m,n}$ are not multiples of one another, as a string's are. The first few zeros are $j_{0,1} \\approx 2.405$, $j_{1,1} \\approx 3.832$, $j_{2,1} \\approx 5.136$ and $j_{0,2} \\approx 5.520$. A struck drum sounds many of these unrelated tones at once, so it has no clear pitch. Time is slowed down here, but the higher modes still swing visibly faster." },
    { "value": "j := besseljzero(m, n)" },
    { "value": "abs(z) = 1" },
    {
      "value": "besselj(m, j * abs(z)) * cos(m * arg(z)) * cos(0.4 * j * @time)",
      "display": {
        "scalar-field-color": "colormap(normalize(@value, -0.4, 0.4), @diverging)",
        "scalar-field-legend": false,
        "scalar-field-contour-color": "interpolateSRGB(@background, @foreground, if(abs(@value) < 0.01, 1, 0))",
        "omit": "x^2+y^2 > 1"
      }
    }
  ]
}
```
