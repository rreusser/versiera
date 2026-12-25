---
title: A conditional that has no meaning is a type error
tags: [2d]
order: 293
expectError: true
---

Pins the errors of the conditional (ADR D45 B1, B3, B9; ticket 1061):
a number where the condition goes (`if(x, 1, 2)`), a boolean value beside
a number (`if(x > 0, 1, x < -1)`, often a slip in the count of
arguments), a call with fewer than two arguments (`if(x > 0)`), and a
term of a sum with no value (`sum(if(k > 2, k), k in 1..5)`, which would
leave the whole sum without one). Each is a `type` error, never a
`not-supported` limit, and draws nothing.

The blue curve draws, so the picture is not blank: a conditional on the
index of a sum, the odd harmonics of a square wave
(`sum(if(k % 2 == 1, sin(k * x) / k, 0), k in 1..9)`, D45 example 20),
which runs as a loop.

```json
{
  "view": { "x-range": [-3.5, 3.5], "y-range": [-1.5, 1.5], "aspect": 1 },
  "cells": [
    {
      "value": "y = sum(if(k % 2 == 1, sin(k * x) / k, 0), k in 1..9)",
      "display": { "line-width": 2 }
    },
    { "value": "y = if(x, 1, 2)" },
    { "value": "y = if(x > 0, 1, x < -1)" },
    { "value": "y = if(x > 0)" },
    { "value": "y = sum(if(k > 2, k), k in 1..5)" }
  ]
}
```
