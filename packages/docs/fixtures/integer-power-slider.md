---
title: An integer power of a negative number
tags: [complex, 2d, domain-coloring, sliders]
order: 107
---

The field `re(z)^n + i·im(z)` raises the real part $x$ to the power $n$
and keeps the imaginary part $y$. `n` is a slider that steps through the
integers, so $x^n$ is defined for negative $x$ too: for odd $n$ it is
negative there, and the hues turn once around the origin; for even $n$ it
is positive on both sides, the left half mirrors the right, and the hues
only sweep half the wheel.

`n` is read from a uniform, so the compiler cannot prove it is an
integer. Values are complex (ADR D30), and for a negative $x$ and an
exponent that might not be an integer, $x^n$ may not be real. So the
shader computes the complex power, $x^n = |x|^n e^{i n \pi}$. For an
integer $n$, that is $\pm|x|^n$ up to rounding, the same value the real
`pow` gives with `Math.pow`'s sign rules (ticket 0304). Drag `n` and the
left half follows the right. Between the integers, the left half would
be the complex value, not a blank (ticket 0211).

```json
{
  "view": { "x-range": [-1.5, 1.5], "aspect": 1 },
  "cells": [
    { "value": "re(z)^n + i * im(z)" },
    { "value": "n := 3", "slider": { "min": 0, "max": 7, "step": 1 } }
  ]
}
```
