---
tags: [adversarial, parametric, sum, lists]
order: 560
section: adversarial
draft: true
---

```json
{
  "view": { "x-range": [-1.15, 1.15], "y-range": [-0.4, 3.6] },
  "cells": [
    { "text": "# The largest value of a sum of products\n\nThe polynomial through 24 points changes when the values there do. The curve says by how much at most: at each `u`, how many times larger the change can be than the largest change at a point. It is 1 at each of the points, which are bunched toward the ends, and its largest value is the height of the dashed line." },
    { "value": "n := 24" },
    { "value": "C := [ -cos((2 * k + 1) * pi / (2 * n)) : k in 0..n - 1 ]" },
    { "value": "g(u) := sum(abs(prod(if(m == j, 1, (u - C[m]) / (C[j] - C[m])), m in 0..n - 1)), j in 0..n - 1)" },
    { "value": "largest := max([ g(u) : u in -1..1..0.005 ])" },
    { "value": "y = largest", "display": { "line-color": "#9a9a9a", "line-dash": [6, 6] } },
    { "value": "{ (u, g(u)) : -1 <= u <= 1 }", "display": { "line-color": "#4ea8de", "line-width": 2.5 } },
    { "value": "(C, 1)", "display": { "point-size": 6, "point-color": "#e63946", "point-draggable": false } },
    { "text": "**What went wrong.** A loop's term was computed whole at each step. `C[m]` reads only `m`, but it was worked out again, its place in the list checked and all, for each `u` and each `j`: 24 points gave it 230,976 times, not 24. And `C[j] - C[m]` below the fraction bar, which has no value where a list has no such member, had its formula read again from the start at each one. A part of a loop's term is now computed once for each value of the indices it reads. This plot took 412 ms before and 38 ms now, and with 48 points 1655 ms before and 140 ms now." }
  ]
}
```
