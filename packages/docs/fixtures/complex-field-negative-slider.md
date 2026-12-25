---
title: A slider squared in a complex field
tags: [complex, 2d, domain-coloring, sliders]
order: 106
---

The field `z^2 - a^2` has its zeros at $z = \pm a$ on the real axis. Drag `a`
through zero: the two zeros meet at the origin and pass through each other,
and the picture is the same for $a$ and $-a$, because only $a^2$ appears.

`a` is a slider, so the shader reads it from a uniform and squares it on the
GPU. A shader's `pow(a, 2.0)` is `exp2(2.0 * log2(a))`, which is undefined for
a negative $a$, so an integer power of a real is compiled to multiplication,
`a * a`, and the left half of the slider's range draws as well as the right.

```json
{
  "view": { "x-range": [-2, 2], "y-range": [-1.5, 1.5], "aspect": 1 },
  "cells": [
    { "value": "z * z - a * a" },
    { "value": "a := -0.8", "slider": { "min": -1.5, "max": 1.5 } }
  ]
}
```
