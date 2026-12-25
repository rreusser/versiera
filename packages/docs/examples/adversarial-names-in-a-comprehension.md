---
tags: [adversarial, points, sets, comprehension]
order: 490
section: adversarial
draft: true
---

```json
{
  "view": { "x-range": [-3.3,3.3], "y-range": [-2.6,2.6] },
  "cells": [
    { "text":"# Names inside a set, each from the one before\n\nSixty starting numbers `t`, and for each of them 13 steps of Heron's rule for $\\sqrt 2$, `w / 2 + 1 / w`. Every step is a name defined inside the set's braces from the name before it. The pale points are one, two and three steps along, and the bright ones are the last, which sit at $\\pm\\sqrt 2$." },
    { "value":"{ (t, w13) : k in -30..30, k != 0, t := k / 10, w0 := t, w1 := w0 / 2 + 1 / w0, w2 := w1 / 2 + 1 / w1, w3 := w2 / 2 + 1 / w2, w4 := w3 / 2 + 1 / w3, w5 := w4 / 2 + 1 / w4, w6 := w5 / 2 + 1 / w5, w7 := w6 / 2 + 1 / w6, w8 := w7 / 2 + 1 / w7, w9 := w8 / 2 + 1 / w8, w10 := w9 / 2 + 1 / w9, w11 := w10 / 2 + 1 / w10, w12 := w11 / 2 + 1 / w11, w13 := w12 / 2 + 1 / w12 }","display":{"point-size":7} },
    { "value":"{ (t, w3) : k in -30..30, k != 0, t := k / 10, w0 := t, w1 := w0 / 2 + 1 / w0, w2 := w1 / 2 + 1 / w1, w3 := w2 / 2 + 1 / w2 }","display":{"point-opacity":0.55} },
    { "value":"{ (t, w2) : k in -30..30, k != 0, t := k / 10, w0 := t, w1 := w0 / 2 + 1 / w0, w2 := w1 / 2 + 1 / w1 }","display":{"point-opacity":0.4} },
    { "value":"{ (t, w1) : k in -30..30, k != 0, t := k / 10, w0 := t, w1 := w0 / 2 + 1 / w0 }","display":{"point-opacity":0.25} },
    { "text":"**What went wrong.** A name defined inside a set or a list is written into each place that reads it. Each step here reads the step before twice, and the compiler built that step again for each read, so the first was built $2^n$ times for $n$ names. Each name more doubled the time: ten names in a set of five points took 170 ms and thirteen took 1300 ms. A pair, `(u, v) := e`, also built `e` once for `u` and once more for `v`, so pairs took four times as long for each one more: ten took 12 seconds. A name is now built once for all its reads in one place, and 80 names take 22 ms. This plot, with 13 names, took 1140 ms before and 4.0 ms now." }
  ]
}
```
