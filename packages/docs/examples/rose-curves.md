---
tags: [parametric, tex, sliders, 2d]
order: 156.5
section: geometry
draft: true
---

```json
{
  "view": { "x-range": [-1.25, 1.25], "y-range": [-1.25, 1.25], "aspect": 1 },
  "cells": [
    {
      "text": "# Rose curves\n\nThe rose is the curve `r = cos(kθ)` in polar coordinates, with `k = n/d`. The distance from the origin follows a cosine as the angle turns, and each arch of the cosine draws a petal. Drag `n` and `d` to change the number of petals.\n\nWhen `k` is a whole number, the rose has `k` petals if `k` is odd and `2k` if it is even. For odd `k` each petal is traced twice. Half a turn on, the cosine has changed sign, and a negative `r` points back to the same petal. For even `k` the second half turn draws new petals."
    },
    { "value": "n := 5", "slider": { "min": 1, "max": 9, "step": 1 } },
    { "value": "d := 4", "slider": { "min": 1, "max": 9, "step": 1 } },
    {
      "value": "tex('r = \\cos\\left(\\tfrac{${n}}{${d}}\\,\\theta\\right)', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [12, 12],
        "text-size": 20,
        "text-halo-width": 4
      }
    },
    {
      "text": "When `k = n/d` is a fraction in lowest terms there are two cases. If `n` and `d` are both odd, the curve closes after `d/2` turns and has `n` petals. Otherwise it closes after `d` turns and has `2n` petals. So `7/3` gives seven petals in one and a half turns. With `n = d` the curve is a circle of diameter 1. An irrational `k` would never close, and would fill the disc."
    },
    { "value": "{ cos(n/d*t) * (cos(t), sin(t)) : 0 <= t <= 2*pi*d }" },
    {
      "value": "circle((0, 0), 1)",
      "display": {
        "circle-line-color": "#8a8a8a",
        "circle-line-dash": "dashed",
        "circle-line-width": 1
      }
    }
  ]
}
```
