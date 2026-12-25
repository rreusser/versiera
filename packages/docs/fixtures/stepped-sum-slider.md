---
title: A sum over a stepped range on the GPU
tags: [complex, 2d, domain-coloring, sliders]
order: 271
---

With the step `h` at 2 the sum runs over the odd powers only, $k = 1, 3, 5,
\dots, 25$, and inside the unit disc its partial sums approach
$\operatorname{artanh} z = \sum z^{2j+1} / (2j + 1)$. The sum is $z$ times a
function of $z^2$, so half a turn of the plane only flips its sign and its
zeros repeat every half turn. At `h = 3` the powers are $1, 4, 7, \dots, 25$,
$z$ times a function of $z^3$, and the zeros repeat every third of a turn.

This pins a complex `sum` whose range has a step (D53 §2, ticket 1369),
computed in the field's shader as a loop over the members `1 + i*h` up to
`n`. The loop reads `h` and `n` from the uniform buffer, so dragging either
rebuilds no shader module and no pipeline; `drag-h-3` checks the image after
a drag of the step.

```json
{
  "view": { "x-range": [-1.65, 1.65], "y-range": [-1.25, 1.25], "aspect": 1 },
  "cells": [
    { "value": "sum(z^k / k, k in 1..n..h)" },
    { "value": "n := 25", "slider": { "min": 1, "max": 60, "step": 1 } },
    { "value": "h := 2", "slider": { "min": 1, "max": 4, "step": 1 } }
  ]
}
```
