---
tags: [adversarial, lists, points, sliders, sum]
order: 370
section: adversarial
draft: true
---

```json
{
  "view": { "x-range": [-5,205], "y-range": [-1,15] },
  "cells": [
    { "text":"# A list convolved with itself\n\nThe small points are a bump, 200 samples of a Gaussian centered on sample 40. The large ones are the bump convolved with itself: term $k$ is the sum of every product `L[j] * L[k - j]`. The result is a wider bump centered on 80. Drag `a` to narrow the bump, and the result narrows and falls with it." },
    { "value":"a := 1","slider":{"min":0.5,"max":3} },
    { "value":"{ (k, P[k]) : k in 0..199 }","display":{"point-size":5,"point-draggable":false} },
    { "value":"{ (k, L[k]) : k in 0..199 }","display":{"point-size":2.5,"point-opacity":0.6,"point-draggable":false} },
    { "value":"L := [ exp(-((k - 40) * a / 10)^2) : k in 0..199 ]" },
    { "value":"P := [ sum(L[j] * L[k - j], j in 0..k) : k in 0..199 ]" },
    { "text":"**What went wrong.** Each of the $n$ terms reads `L[k - j]` with its own `k`, so the $n$ reads are different, and each held all $n$ members of the list: $n^2$ references. The compiler does about two microseconds of work for a reference, as everywhere; there were simply too many. The reads now refer to one node that is the whole list. A convolution of 400 values took 340 ms and takes 85 ms, and the same list read at 400 computed positions, `L[floor(k * a)]`, went from 290 ms to 40 ms." }
  ]
}
```
