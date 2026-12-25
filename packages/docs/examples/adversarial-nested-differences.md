---
tags: [adversarial, explicit, functions]
order: 480
section: adversarial
draft: true
---

```json
{
  "view": { "x-range": [-5,5], "y-range": [-1.3,1.3] },
  "cells": [
    { "text":"# A sine of a difference, twenty-two deep\n\nThe curve `sin(1 - x)`, then the same step applied to it, and again: `sin(1 - sin(1 - x))`. The pale curves are one, two and three steps deep, and the bright one is 22 deep. Each step pulls the curve toward the one number that is its own `sin(1 - u)`, about 0.489, which the thin line marks." },
    { "value":"y = sin(1 - sin(1 - sin(1 - sin(1 - sin(1 - sin(1 - sin(1 - sin(1 - sin(1 - sin(1 - sin(1 - sin(1 - sin(1 - sin(1 - sin(1 - sin(1 - sin(1 - sin(1 - sin(1 - sin(1 - sin(1 - sin(1 - x))))))))))))))))))))))","display":{"line-width":3} },
    { "value":"y = sin(1 - sin(1 - sin(1 - x)))","display":{"line-opacity":0.55} },
    { "value":"y = sin(1 - sin(1 - x))","display":{"line-opacity":0.4} },
    { "value":"y = sin(1 - x)","display":{"line-opacity":0.25} },
    { "value":"y = 0.489027","display":{"line-width":1,"line-opacity":0.5} },
    { "text":"**What went wrong.** `1 - u` is a sum whose second term is the product `-1 * u`. Writing the code for a product, the compiler asked what kind of number each factor is, and asked twice: once to see whether the product is real, and again when it was not sure. A factor answers by asking everything under it, so each level of nesting doubled the questions: $2^n$ for $n$ levels, under every kind of drawing. Sixteen levels took 30 ms, 22 took 1800 ms, and 30 would have taken minutes. Each answer is now kept, and 22 levels take 2 ms. This plot took 1810 ms before and 2.0 ms now." }
  ]
}
```
