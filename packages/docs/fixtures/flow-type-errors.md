---
title: A flow that has no meaning is a type error
tags: [flow, 2d]
order: 261
expectError: true
---

`flow(F, p, t)` is a function (ADR D52 §8, ticket 1347), so a call that
has no meaning is a `type` error and draws nothing: a start whose length
differs from what `F` takes, a field that returns one number for a start
of two, and two arguments instead of three. The blue trajectory draws, so
the picture is not blank.

This pins that these stay `type` errors, never `not-supported` limits.

```json
{
  "view": { "x-range": [-2.5, 2.5], "y-range": [-2, 2], "aspect": 1 },
  "cells": [
    { "value": "F(u, v) := (v, -sin(u))" },
    { "value": "{ flow(F, (1, 0), t) : 0 <= t <= 7 }", "display": { "line-color": "#3a86ff", "line-width": 2 } },
    { "value": "flow(F, (1, 0, 0), 1)" },
    { "value": "flow(sin, (1, 0), 1)" },
    { "value": "flow(F, (1, 0))" }
  ]
}
```
