---
title: A slider on a complex field
tags: [complex, 2d, domain-coloring, sliders]
order: 105
---

The field $\dfrac{z^2 - bi}{z^2 + 1}$ has poles at $\pm i$ and zeros where
$z^2 = bi$, that is at $\pm\sqrt{b/2}\,(1 + i)$ on the diagonal. Drag `b`'s slider
and the two zeros slide along the diagonal: they meet at the origin when $b = 0$
and move out as `b` grows. The poles do not move.

The shader is compiled once. A slider is a real number, so the field reads `b`
from a uniform buffer instead of having its value written into the shader
text. Each step of the slider writes that buffer and redraws; nothing is
recompiled. Press **constant** on `b` and the value is folded into the shader
again, which recompiles it once.

```json
{
  "view": { "x-range": [-1.65, 1.65], "y-range": [-1.25, 1.25], "aspect": 1 },
  "cells": [
    {
      "value": "(z * z - b * i) / (z * z + 1)"
    },
    { "value": "b := 1.42", "slider": { "min": 0, "max": 2 } }
  ]
}
```
