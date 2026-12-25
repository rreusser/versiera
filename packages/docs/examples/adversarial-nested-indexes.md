---
tags: [adversarial, lists, points, sliders]
order: 390
section: adversarial
draft: true
---

```json
{
  "view": { "x-range": [-0.5,17], "y-range": [-1,8] },
  "cells": [
    { "text":"# A list indexed by itself\n\n`L` holds the numbers 0 to 7 in another order, so `L[s]` sends each of them to another. The points follow `s` through 16 steps: `L[s]`, `L[L[s]]`, and so on. Drag `s` to start elsewhere. A start from 0 to 5 goes round all six of them before it repeats, and 6 and 7 swap." },
    { "value":"s := 2","slider":{"min":0,"max":7,"step":1} },
    { "value":"L := [3, 4, 5, 1, 2, 0, 7, 6]" },
    { "value":"{ (1, L[s]), (2, L[L[s]]), (3, L[L[L[s]]]), (4, L[L[L[L[s]]]]), (5, L[L[L[L[L[s]]]]]), (6, L[L[L[L[L[L[s]]]]]]), (7, L[L[L[L[L[L[L[s]]]]]]]), (8, L[L[L[L[L[L[L[L[s]]]]]]]]), (9, L[L[L[L[L[L[L[L[L[s]]]]]]]]]), (10, L[L[L[L[L[L[L[L[L[L[s]]]]]]]]]]), (11, L[L[L[L[L[L[L[L[L[L[L[s]]]]]]]]]]]), (12, L[L[L[L[L[L[L[L[L[L[L[L[s]]]]]]]]]]]]), (13, L[L[L[L[L[L[L[L[L[L[L[L[L[s]]]]]]]]]]]]]), (14, L[L[L[L[L[L[L[L[L[L[L[L[L[L[s]]]]]]]]]]]]]]), (15, L[L[L[L[L[L[L[L[L[L[L[L[L[L[L[s]]]]]]]]]]]]]]]), (16, L[L[L[L[L[L[L[L[L[L[L[L[L[L[L[L[s]]]]]]]]]]]]]]]]) }","display":{"point-size":8,"point-draggable":false} },
    { "text":"**What went wrong.** An index known only when the plot runs was built twice: once to see whether it is a constant, and again where it is used. An index that is itself such a read doubled the work at each level, $2^n$ for `L[L[…]]` $n$ deep. Fourteen levels took 67 ms and twenty-five took 109 s. The index is now built once, and two hundred levels take 9 ms. This plot took 178 ms before and 2.9 ms now." }
  ]
}
```
