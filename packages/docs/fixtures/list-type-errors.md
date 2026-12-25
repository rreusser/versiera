---
title: Lists and sets that have no meaning are type errors
tags: [sets, 2d]
order: 250
expectError: true
---

Each red cell has no meaning (ADR D53, ticket 1342), so each is a `type`
error and draws nothing: members of two types, an index into a set, a list
built from a set, an index past the end, a product of points, `join` of a
set, and `min` of a list and a number. The blue cell is a list of points
and draws its five points, so the picture is not blank and one bad cell
never blanks the plot.

This pins that these stay `type` errors, never `not-supported` limits.

```json
{
  "view": { "x-range": [0, 6], "y-range": [-1, 6] },
  "cells": [
    { "value": "L := [1, 4, 9]" },
    { "value": "S := {1, 2, 3}" },
    { "value": "P := [ (k, k) : k in 1..5 ]" },
    { "value": "P", "display": { "point-color": "#3a86ff", "point-size": 10 } },
    { "value": "[1, (2, 3)]" },
    { "value": "S[0]" },
    { "value": "[ v : v in S ]" },
    { "value": "L[3]" },
    { "value": "prod(P)" },
    { "value": "join(L, S)" },
    { "value": "min(L, 3)" }
  ]
}
```
