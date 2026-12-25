---
title: Drawings and strings that have no meaning are type errors
tags: [drawings, 2d]
order: 260
expectError: true
---

Each red cell has no meaning (ADR D52 §6–§7, ticket 1343), so each is a
`type` error and draws nothing: arithmetic on a drawing, a polygon of a
set (a set has no order), a polygon with a string for a corner,
a string added to a number, an order on strings, a product of a string,
and a string where a position goes. The blue circle draws, so the
picture is not blank.

This pins that these stay `type` errors, never `not-supported` limits.

```json
{
  "view": { "x-range": [-2, 2], "y-range": [-2, 2], "aspect": 1 },
  "cells": [
    { "value": "circle((0, 0), 1)", "display": { "circle-line-color": "#3a86ff", "circle-line-width": 2 } },
    { "value": "circle((0, 0), 1) + 1" },
    { "value": "polygon({ (0, 0), (1, 0), (0, 1) })" },
    { "value": "polygon((0, 0), (1, 0), 'a')" },
    { "value": "'a' + 1" },
    { "value": "'a' < 'b'" },
    { "value": "'a' * 2" },
    { "value": "circle('a', 1)" }
  ]
}
```
