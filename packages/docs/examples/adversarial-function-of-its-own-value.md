---
tags: [adversarial, explicit, functions]
order: 300
section: adversarial
draft: true
---

```json
{
  "view": {"x-range": [-0.35, 1.35], "y-range": [-0.2, 1.0]},
  "cells": [
    {"text": "# A function of its own value, 24 deep\n\nThe curve is $f(f(\\dots f(x)))$, 24 calls of `f(t) := 3 * t * (1 - t)`. Every start between 0 and 1 is drawn slowly toward $2/3$, so the curve is nearly flat there, in waves that crowd together toward 0 and 1. The vertical lines are the values of $x$ that the 24 calls give back unchanged, and the circles sit at the height that 0.3 is taken to."},
    {"value": "f(t) := 3 * t * (1 - t)"},
    {"value": "y = f(f(f(f(f(f(f(f(f(f(f(f(f(f(f(f(f(f(f(f(f(f(f(f(x))))))))))))))))))))))))", "display": {"line-width": 2}},
    {"value": "q := x"},
    {"value": "x = f(f(f(f(f(f(f(f(f(f(f(f(f(f(f(f(f(f(f(f(f(f(f(f(q))))))))))))))))))))))))", "display": {"line-opacity": 0.5}},
    {"value": "g(p) := { circle((k / 3, p), 0.04) : k in 0..3 }"},
    {"value": "g(f(f(f(f(f(f(f(f(f(f(f(f(f(f(f(f(f(f(f(f(f(f(f(f(0.3)))))))))))))))))))))))))"},
    {"text": "**What went wrong.** The compiler keeps one copy of a value that is used twice, so 24 calls are 24 small steps. But $2^{24}$ paths lead down through them to the innermost value, and three of its questions followed every path: is this a straight line, does this side of an equation read the other axis, and does this argument change from one member of a set to the next. The time doubled with each call: the curve alone took 3 ms at 8 calls, 125 ms at 20 and 1.9 s at 24. Each question is now asked once of each step. This plot took 6600 ms to compile before and takes 18 ms now."}
  ]
}
```
