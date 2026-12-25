---
tags: [adversarial, explicit, derivative, sliders]
order: 550
section: adversarial
draft: true
---

```json
{
  "view": { "x-range": [-3.2,3.2], "y-range": [-2.2,2.2] },
  "cells": [
    { "text":"# Eleven derivatives, each of the one before\n\nThe curve `sin(x^2)` and three polynomials that match it at the point `a`: one agrees in its first 3 derivatives there, one in 7 and the bright one in all 11. Each derivative is `diff` of the one before. Drag the point along the curve, and the polynomials follow it and hold on for a little further each way as their degree goes up." },
    { "value":"a := 1","slider":{"min":-2.5,"max":2.5} },
    { "value":"y = f0(x)","display":{"line-width":1.5,"line-opacity":0.8} },
    { "value":"y = f0(a) + f1(a) * (x - a) + f2(a) * (x - a)^2 / 2 + f3(a) * (x - a)^3 / 6 + f4(a) * (x - a)^4 / 24 + f5(a) * (x - a)^5 / 120 + f6(a) * (x - a)^6 / 720 + f7(a) * (x - a)^7 / 5040 + f8(a) * (x - a)^8 / 40320 + f9(a) * (x - a)^9 / 362880 + f10(a) * (x - a)^10 / 3628800 + f11(a) * (x - a)^11 / 39916800","display":{"line-width":3} },
    { "value":"y = f0(a) + f1(a) * (x - a) + f2(a) * (x - a)^2 / 2 + f3(a) * (x - a)^3 / 6 + f4(a) * (x - a)^4 / 24 + f5(a) * (x - a)^5 / 120 + f6(a) * (x - a)^6 / 720 + f7(a) * (x - a)^7 / 5040","display":{"line-opacity":0.5} },
    { "value":"y = f0(a) + f1(a) * (x - a) + f2(a) * (x - a)^2 / 2 + f3(a) * (x - a)^3 / 6","display":{"line-opacity":0.3} },
    { "value":"(a, f0(a))","display":{"point-size":10} },
    {
      "folder": "The 11 derivatives",
      "collapsed": true,
      "cells": [
        { "value":"f0(x) := sin(x^2)" },
        { "value":"f1 := diff(f0)" },
        { "value":"f2 := diff(f1)" },
        { "value":"f3 := diff(f2)" },
        { "value":"f4 := diff(f3)" },
        { "value":"f5 := diff(f4)" },
        { "value":"f6 := diff(f5)" },
        { "value":"f7 := diff(f6)" },
        { "value":"f8 := diff(f7)" },
        { "value":"f9 := diff(f8)" },
        { "value":"f10 := diff(f9)" },
        { "value":"f11 := diff(f10)" }
      ]
    },
    { "text":"**What went wrong.** A derivative is worked out as an expression, by the product and chain rules, and comes out a small multiple of the function's size. The derivative of that result is a multiple again, so the $n$-th was about $2^n$ times the function. Written out by hand it has $n + 1$ terms, because the product rule gives the same term from more than one factor, but nothing added the copies together until the simplifier ran, after every earlier step had walked them all. Each `diff` took 3.8 times as long as the one before: ten took 440 ms and eleven 1700 ms. A derivative now adds its like terms as it is built, in whatever order their factors come, and eleven take 6 ms and 48 take 200 ms. This plot took 2232 ms before and 24 ms now." }
  ]
}
```
