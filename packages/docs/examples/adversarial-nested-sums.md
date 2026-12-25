---
tags: [adversarial, explicit, sum]
order: 380
section: adversarial
draft: true
---

```json
{
  "view": { "x-range": [-0.4,0.4], "y-range": [-0.35,1.1] },
  "cells": [
    { "text":"# Eighteen sums, each inside the last\n\nThe average of `cos(m * x)` over the whole numbers `m` from 0 to 255, written as 8 sums of two terms each, one for each binary digit of `m`. The terms agree at `x = 0` and cancel almost everywhere else, which leaves one narrow peak. Ten more sums of a single term are wrapped around it and change nothing." },
    { "value":"y = sum(sum(sum(sum(sum(sum(sum(sum(sum(sum(sum(sum(sum(sum(sum(sum(sum(sum(cos((k0 + 2 * k1 + 4 * k2 + 8 * k3 + 16 * k4 + 32 * k5 + 64 * k6 + 128 * k7) * x) / 256, k0 in 0..1), k1 in 0..1), k2 in 0..1), k3 in 0..1), k4 in 0..1), k5 in 0..1), k6 in 0..1), k7 in 0..1), j0 in 1..1), j1 in 1..1), j2 in 1..1), j3 in 1..1), j4 in 1..1), j5 in 1..1), j6 in 1..1), j7 in 1..1), j8 in 1..1), j9 in 1..1)" },
    { "text":"**What went wrong.** A sum over a range read its body twice, once to see whether it is a sum of numbers or of points and once to add it up. The body of an outer sum is the inner sum, so each level doubled the work: $2^n$ for $n$ sums, whatever their ranges. Twelve took 49 ms and each level more nearly doubled that. The body is now read once. This plot took 4781 ms before and 1.9 ms now." }
  ]
}
```
