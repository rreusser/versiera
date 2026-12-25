---
title: Comprehension clauses that have no meaning are errors; the unbuilt ones are limits
tags: [sets, 2d]
order: 251
expectError: true
---

A comprehension's clauses (ADR D53 §3, ticket 1344). The red cells:

- a cycle among definition clauses, which has no order;
- a condition that is a number;
- `length` of a curve, which has no count (D53 §4);
- `polygon` of a path, which needs a finite list (D52 §7);
- `last` of a path whose interval is open at its end.

Each is an error and draws nothing. Two meaningful cells are
`not-supported` limits: an equality kept over an interval (design ticket
1352) and a family over a listed collection (ticket 1376). (The length
of a list whose condition reads a slider was a third until ticket 1383;
`filtered-by-slider` reads it now.) The blue
cell keeps the members its condition allows and draws four points, so
the picture is not blank and one bad cell never blanks the plot.

```json
{
  "view": { "x-range": [0, 11], "y-range": [-1, 2] },
  "cells": [
    { "value": "a := 4", "slider": { "min": 0, "max": 10 } },
    { "value": "{ (k, 0) : k in 1..10, 2 <= k <= 5 }", "display": { "point-color": "#3a86ff", "point-size": 10 } },
    { "value": "{ (k, 1) : k in 1..3, b := c, c := b }" },
    { "value": "n := length({ k : k in 1..5, k + 1 })" },
    { "value": "C := { (cos(t), sin(t)) : 0 <= t <= 2*pi }" },
    { "value": "m := length(C)" },
    { "value": "polygon([ (cos(t), sin(t)) : 0 <= t <= pi ])" },
    { "value": "last([ (t, t) : 0 <= t < 1 ])" },
    { "value": "{ (t, 0) : 0 <= t <= 10, sin(t) == 0 }" },
    { "value": "{ (r * cos(t), r * sin(t)) : r in [1, 2], 0 <= t <= 1 }" }
  ]
}
```
