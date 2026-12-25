---
title: Fields and a per-pixel curve the pick finds, each at a known place
tags: [2d, implicit, scalar-field, domain-coloring]
order: 348
---

Pins what `plot.pick` names where nothing has geometry (ticket 2312):
the pick test reads the plot at known points of this definition in
headless Chromium and checks the cell it returns.

- `sin(x y) = 0.5` is dense at this zoom, so it is drawn per pixel. It
  is found on the hyperbola `x y = π / 6`.
- The shader cell draws only its top-left corner: elsewhere its alpha
  is 0, and a pick there finds what is below it.
- The complex field is defined only right of `x = 8`, the scalar field
  everywhere: each is found where it is drawn and the curve is not.

```json
{
  "view": { "x-range": [-15, 15], "y-range": [-11, 11] },
  "cells": [
    { "value": "sin(x * y) = 0.5", "display": { "line-width": 2 } },
    {
      "shader": "fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f {\n  if (p.x > -8.0 || p.y < 6.0) { return vec4f(0.0); }\n  return vec4f(0.2, 0.3, 0.6, 1.0) * 0.8;\n}"
    },
    { "value": "if(re(z) > 8, z^2)" },
    { "value": "x + y" }
  ]
}
```
