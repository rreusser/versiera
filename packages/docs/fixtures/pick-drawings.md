---
title: Drawings the pick finds, each at a known place
tags: [2d, points, drawings, text, tex, scalar-field]
order: 347
---

Pins what `plot.pick` names (ticket 2312): the pick test reads the
plot at known points of this definition in headless Chromium and checks
the cell and member it returns.

- Three points, the middle one left out by `omit`: the right one is
  member 2, since a member counts the ones left out.
- A text label and a TeX label, found within a radius of their anchors.
- Three vertical segments of one set, members 0 to 2.
- Two filled discs that overlap: the first cell is drawn on top, so it wins
  where they overlap.
- A filled triangle, found at a point inside it, and with a hole near its
  right corner, where the field below is found.
- A filled region, found inside it and on its outline, and once by `pickAll`.
- A region with no fill, found on its outline alone.
- A thin line over the field: a pick on the field beside the line names
  the field, and the same pick with a radius of a few pixels names the
  line, since lines rank before fills.

```json
{
  "view": { "x-range": [-4, 4], "y-range": [-3, 3] },
  "cells": [
    {
      "value": "[(-3, 2), (-2.5, 2), (-2, 2)]",
      "display": { "point-size": 12, "omit": "abs(x + 2.5) < 0.1" }
    },
    { "value": "text('label', (2, 2))" },
    { "value": "tex('\\sum_{k=1}^n k^2', (2, 0.7))" },
    { "value": "{ (k - 3, t) : k in 0..2, -1 <= t <= 0.5 }", "display": { "line-width": 3 } },
    { "value": "circle((-2.5, -2), 0.5)", "display": { "circle-fill-color": "#2a9d8f", "circle-fill-opacity": 1 } },
    { "value": "circle((-2.1, -2), 0.5)", "display": { "circle-fill-color": "#e76f51", "circle-fill-opacity": 1 } },
    { "value": "polygon([(1, -2.6), (3, -2.6), (2, -1.4)], [(2.4, -2.5), (2.7, -2.5), (2.4, -2.2)])", "display": { "polygon-fill-opacity": 1 } },
    { "value": "y = 0.5 * x - 0.5", "display": { "line-width": 1 } },
    { "value": "{ (x, y) : -1 <= x <= 0.6, 1.8 <= y <= 2.6 }" },
    {
      "value": "{ (x, y) : -1 <= x <= 0.6, -2.6 <= y <= -1.8 }",
      "display": { "region-fill-opacity": 0 }
    },
    { "value": "x * y / 4" }
  ]
}
```
