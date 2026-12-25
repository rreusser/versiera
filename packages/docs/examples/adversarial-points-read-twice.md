---
tags: [adversarial, points, tuples, sliders]
order: 310
section: adversarial
draft: true
---

```json
{
  "view": { "x-range": [-1.6,1.6], "y-range": [-1.6,1.6], "aspect": 1 },
  "cells": [
    { "text":"# A spiral of points that each read the one before twice\n\nEach point is the one before it, shrunk a little and turned: `p * 0.9` plus a third of `p` turned a quarter of the way round. The points wind in toward the origin. Drag `a` to move the first point, and the whole spiral follows it." },
    { "value":"a := 0.5","slider":{"min":0,"max":1} },
    { "value":"{ p0, p1, p2, p3, p4, p5, p6, p7, p8, p9, p10, p11, p12, p13, p14, p15, p16, p17, p18, p19, p20, p21, p22 }","display":{"point-size":7} },
    { "value":"{ segment(p0, p1), segment(p1, p2), segment(p2, p3), segment(p3, p4), segment(p4, p5), segment(p5, p6), segment(p6, p7), segment(p7, p8), segment(p8, p9), segment(p9, p10), segment(p10, p11), segment(p11, p12), segment(p12, p13), segment(p13, p14), segment(p14, p15), segment(p15, p16), segment(p16, p17), segment(p17, p18), segment(p18, p19), segment(p19, p20), segment(p20, p21), segment(p21, p22) }" },
    {
      "folder": "The 23 points",
      "collapsed": true,
      "cells": [
        { "value":"p0 := (a, 1)" },
        { "value":"p1 := p0 * 0.9 + (p0[1], -p0[0]) / 3" },
        { "value":"p2 := p1 * 0.9 + (p1[1], -p1[0]) / 3" },
        { "value":"p3 := p2 * 0.9 + (p2[1], -p2[0]) / 3" },
        { "value":"p4 := p3 * 0.9 + (p3[1], -p3[0]) / 3" },
        { "value":"p5 := p4 * 0.9 + (p4[1], -p4[0]) / 3" },
        { "value":"p6 := p5 * 0.9 + (p5[1], -p5[0]) / 3" },
        { "value":"p7 := p6 * 0.9 + (p6[1], -p6[0]) / 3" },
        { "value":"p8 := p7 * 0.9 + (p7[1], -p7[0]) / 3" },
        { "value":"p9 := p8 * 0.9 + (p8[1], -p8[0]) / 3" },
        { "value":"p10 := p9 * 0.9 + (p9[1], -p9[0]) / 3" },
        { "value":"p11 := p10 * 0.9 + (p10[1], -p10[0]) / 3" },
        { "value":"p12 := p11 * 0.9 + (p11[1], -p11[0]) / 3" },
        { "value":"p13 := p12 * 0.9 + (p12[1], -p12[0]) / 3" },
        { "value":"p14 := p13 * 0.9 + (p13[1], -p13[0]) / 3" },
        { "value":"p15 := p14 * 0.9 + (p14[1], -p14[0]) / 3" },
        { "value":"p16 := p15 * 0.9 + (p15[1], -p15[0]) / 3" },
        { "value":"p17 := p16 * 0.9 + (p16[1], -p16[0]) / 3" },
        { "value":"p18 := p17 * 0.9 + (p17[1], -p17[0]) / 3" },
        { "value":"p19 := p18 * 0.9 + (p18[1], -p18[0]) / 3" },
        { "value":"p20 := p19 * 0.9 + (p19[1], -p19[0]) / 3" },
        { "value":"p21 := p20 * 0.9 + (p20[1], -p20[0]) / 3" },
        { "value":"p22 := p21 * 0.9 + (p21[1], -p21[0]) / 3" }
      ]
    },
    { "text":"**What went wrong.** A named number is one node that every use refers to. A named point was built again from its definition wherever its name appeared, so a point that reads another twice built it twice, and that one built its own twice: $2^n$ bodies for $n$ points. Ten points took 922 ms, thirteen took 21 s, and each point more doubled it. A point is now built once and shared, and thirteen take 5 ms." }
  ]
}
```
