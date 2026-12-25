---
tags: [adversarial, points, lists, sliders, dragging]
order: 330
section: adversarial
draft: true
---

```json
{
  "view": { "x-range": [-0.5,6.8], "y-range": [-2.2,2.2] },
  "cells": [
    { "text":"# A point that depends on everything\n\nThe curve is 80 terms of the Fourier series of a sawtooth, and the point sits on it at `x = a`. Its height is the sum of a list of 80 numbers that all follow `a`. Drag the point along the curve: the plot solves for the `a` that puts it under the pointer." },
    { "value":"a := 1","slider":{"min":0.1,"max":6.2} },
    { "value":"(a, S)" },
    { "value":"y = sum(sin(k * x) / k, k in 1..80)" },
    {
      "folder": "The sum at a",
      "collapsed": true,
      "cells": [
        { "value":"L := [ sin(k * a) / k : k in 1..80 ]" },
        { "value":"S := sum(L[k], k in 0..79)" }
      ]
    },
    { "text":"**What went wrong.** While a point is dragged the plot tries several positions, and for each it computes only the values the point depends on. For this the compiler wrote a second version of the code with a block for each value, and each block repeated whatever the values share. Here the point depends on nearly every value, so the second version was many times the size of the first; across the gallery it was half of all the code generated, 3.7 MB of 7.5 MB. Blocks are now written only for values a point that can be dragged depends on, and a point that depends on most of a plot runs the ordinary code. The second version is 0.2 MB for the whole gallery." }
  ]
}
```
