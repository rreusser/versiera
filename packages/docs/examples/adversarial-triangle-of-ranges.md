---
tags: [adversarial, points, sets]
order: 320
section: adversarial
draft: true
---

```json
{
  "view": { "x-range": [-10,250], "y-range": [-10,250], "aspect": 1 },
  "cells": [
    { "text":"# A range that ends where another has got to\n\nEvery pair of whole numbers `(u, v)` with `v` no larger than `u`, where the product `u * v` leaves a remainder of 1 when divided by 12. The second range, `v in 1..u`, has a different length for each `u`, and the points that pass the test fall on lines through the triangle." },
    { "value":"{ (u, v) : u in 1..240, v in 1..u, mod(u * v, 12) == 1 }","display":{"point-size":3,"point-draggable":false} },
    { "text":"**What went wrong.** To size the picture the compiler needs the length of the longest inner range. It found it by making the list of values for every `u` and taking each list's length: $n^2 / 2$ values made and thrown away, 3.4 s for `u in 1..3200`. It now computes each length from the range's ends and step, and that case takes 5.5 ms. A cell that is a set of points was also counted twice, once to learn that it is not a set of shapes; the second count now reuses the first." }
  ]
}
```
