---
title: An implicit curve with a slider
tags: [implicit, 2d, sliders, discontinuities]
order: 87
---

`sin(x * y) = a` is a family of hyperbola-like curves; drag `a` and they
move. The slider is an argument of the compiled function, so each step
traces the curve again with the same code: nothing is recompiled.

`tan(x * y) = 1` changes sign across every pole of the tangent as well as
at its zeros. While a crossing is refined, the value shrinks toward a zero
and grows toward a pole, so the poles are recognized and no line is drawn
along them.

```json
{
  "view": { "x-range": [-4, 4], "y-range": [-3, 3] },
  "cells": [
    { "value": "a := 0.5", "slider": { "min": -1, "max": 1 } },
    { "value": "sin(x * y) = a" },
    { "value": "tan(x * y) = 1", "display": { "line-color": "#2ca02c" } }
  ]
}
```
